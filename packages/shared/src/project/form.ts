/**
 * The new-project form: every question of the wizard as steps of one form that a single panel
 * shows (ADR 0006, Amendments, 2026-11-26), with the same validation as the dialog wizard
 * (wizard.ts), which RPC mode still uses. Pure state, no drawing: the TUI component in the pack's
 * ui extension renders it and feeds it keys.
 *
 * Steps: template, shuttle, tile, title, author, description, tiles, top module, pins (plan them
 * later, the default, or name them now, which adds the pin names step), directory, where the
 * project lives, (for GitHub) repository name and visibility, then the summary with Create and
 * Cancel. The shuttle and tile steps record the user's intention (ADR 0002, Amendments,
 * 2026-11-27): the shuttle they aim for among those open for the template's PDK, or "Decide
 * later", and whether they already hold a tile. The pins choice is ADR 0002's later amendment of
 * the same day. Values given as flags are filled in, and the form starts at the first step without a
 * valid value. Going back keeps every later answer; one that no longer fits (a tile size the new
 * template does not offer) is cleared and asked again.
 */
import { basename } from "node:path";
import { liveNow, templateLive } from "../live/live.js";
import { openShuttleWords } from "../live/words.js";
import { type Template, templateNames } from "../templates.js";
import type { NewArgs } from "./args.js";
import type { GithubTarget, ProjectRequest } from "./create.js";
import { type GithubUser, topModuleHint } from "./github-user.js";
import {
  checkLocation,
  type LocationCheck,
  type LocationContext,
  parentsQuestion,
  repoQuestion,
  resolveLocation,
  shownLocation,
} from "./location.js";
import type { TileHold } from "./manifest.js";
import {
  githubRepoProblems,
  suggestDirName,
  suggestTopModule,
  textFieldProblems,
  topModuleProblems,
} from "./naming.js";
import { type InfoDoc, pinHelp, shuttleHelp, shuttleHelpLink } from "./pin-help.js";
import {
  formatPinList,
  PIN_PLAN_CHOICES,
  parsePinList,
  pinNames,
  pinoutProblems,
} from "./pinout.js";
import {
  shuttleChoicesFor,
  shuttleDetail,
  shuttleProblems,
  shuttleStepHeading,
  TILE_CHOICES,
  TILE_SHOWN,
  tileNote,
} from "./shuttle-choice.js";
import { describeRequest, GITHUB_CHOICE, LOCAL_CHOICE, tileOption } from "./wizard.js";

export type StepId =
  | "template"
  | "shuttle"
  | "tile"
  | "title"
  | "author"
  | "description"
  | "tiles"
  | "topModule"
  | "pinPlan"
  | "pins"
  | "dir"
  | "where"
  | "repo"
  | "visibility"
  | "create";

export interface Choice {
  value: string;
  label: string;
  /** One line shown under the choice. */
  note?: string;
  /**
   * The label's shorter whole forms, longest first, each saying the same choice: where the choices
   * do not all fit, they are shown at a shorter form before any is left out of view (ADR 0006,
   * Amendments, 2026-12-05, the third).
   */
  forms?: readonly string[];
}

export interface Step {
  id: StepId;
  /** The field's name, as the summary of answers shows it. */
  label: string;
  /** One line on what is expected. */
  hint: string;
  kind: "text" | "choice";
  /** For a choice step. */
  choices?: Choice[];
  /**
   * What the step's information view explains (i or F1 in the TUI form): any step can have one.
   * The shuttle, tile and both pins steps do.
   */
  info?: InfoDoc;
}

/** A question the directory step raises before it is accepted, answered in the same panel. */
export interface FormAsk {
  kind: "parents" | "repo";
  title: string;
  message: string;
}

/** What a submitted value did. */
export type SubmitResult = "next" | "error" | "ask" | "create" | "cancel";

export class ProjectForm {
  private readonly answers = new Map<StepId, string>();
  /** Steps the user answered in this form, not filled in from flags. */
  private readonly fromUser = new Set<StepId>();
  private dirCheck: LocationCheck | undefined;
  private accepted = { parents: false, insideRepo: false };
  /** The index of the current step in steps(). */
  index = 0;
  /** Why the last value was refused, shown under the field. */
  error: string | undefined;
  /** Questions the directory raised that are still open, first one shown. */
  asks: FormAsk[] = [];
  /** The GitHub username the top module suggestion includes, once the lookup answered. */
  private user: GithubUser | undefined;
  /**
   * True while the top module answer is the suggestion the user accepted without editing it: it
   * then follows the title. A name the user typed, or one from a flag, is never replaced.
   */
  private topFollows = false;

  readonly templates: readonly Template[];
  private readonly preset: NewArgs;
  private readonly where: LocationContext;

  constructor(templates: readonly Template[], preset: NewArgs, where: LocationContext) {
    this.templates = templates;
    this.preset = preset;
    this.where = where;
    this.fillFromFlags();
  }

  /**
   * The steps for the answers so far: the pin names only when the user names them now, the GitHub
   * ones only when the project goes to GitHub.
   */
  steps(): StepId[] {
    const github = this.answers.get("where") === "github";
    const namePins = this.answers.get("pinPlan") === "now";
    return [
      "template",
      "shuttle",
      "tile",
      "title",
      "author",
      "description",
      "tiles",
      "topModule",
      "pinPlan",
      ...(namePins ? (["pins"] as const) : []),
      "dir",
      "where",
      ...(github ? (["repo", "visibility"] as const) : []),
      "create",
    ];
  }

  current(): StepId {
    return this.steps()[Math.min(this.index, this.steps().length - 1)] as StepId;
  }

  /** "step 2 of 11". */
  progress(): { step: number; total: number } {
    return { step: this.index + 1, total: this.steps().length };
  }

  template(): Template | undefined {
    const id = this.answers.get("template");
    return this.templates.find((t) => t.id === id);
  }

  step(id: StepId = this.current()): Step {
    const t = this.template();
    const pinExample = t ? `${pinNames(t.pinout)[0]}=start, uo[0]=done` : "ui[0]=start, uo[0]=done";
    switch (id) {
      case "template":
        return {
          id,
          label: "Template",
          hint: "The Tiny Tapeout template the project starts from. Its card lists the shuttles open for its PDK.",
          kind: "choice",
          choices: this.templates.map((x) => ({
            value: x.id,
            label: x.label,
            forms: templateNames(x).slice(1),
          })),
        };
      case "shuttle":
        return {
          id,
          label: "Shuttle",
          hint: `The shuttle you aim for, among those open on ${t?.pin.pdk ?? "the template's PDK"}; recorded as your intention only.`,
          kind: "choice",
          choices: this.shuttleChoices(),
          ...(t ? { info: shuttleHelp(t, "form") } : {}),
        };
      case "tile":
        return {
          id,
          label: "Your tile",
          hint: `Do you already have a tile, through a workshop or a prepurchase? Tiles can be prepurchased at ${shuttleHelpLink("prepurchase").replace(/^https:\/\//, "")}.`,
          kind: "choice",
          choices: TILE_CHOICES.map((c) => ({ ...c })),
          ...(t ? { info: shuttleHelp(t, "form") } : {}),
        };
      case "title":
        return {
          id,
          label: "Project title",
          hint: "The title in info.yaml and on the datasheet.",
          kind: "text",
        };
      case "author":
        return {
          id,
          label: "Author",
          hint: "Your name, as info.yaml and the datasheet show it.",
          kind: "text",
        };
      case "description":
        return {
          id,
          label: "Description",
          hint: "One line on what the project does.",
          kind: "text",
        };
      case "tiles":
        return {
          id,
          label: "Tile size",
          hint: "The area the design gets; each extra tile costs more.",
          kind: "choice",
          choices: (t?.tiles.allowed ?? []).map((size) => ({
            value: size,
            label: t ? tileOption(t, size) : size,
            forms: [size],
          })),
        };
      case "topModule":
        return {
          id,
          label: "Top module",
          hint: topModuleHint(this.user),
          kind: "text",
        };
      case "pinPlan":
        return {
          id,
          label: "Pins",
          hint: "Name the pins your design uses now, or plan them later; nothing is lost by waiting.",
          kind: "choice",
          choices: PIN_PLAN_CHOICES.map((c) => ({ ...c })),
          ...(t ? { info: pinHelp(t, "plan") } : {}),
        };
      case "pins":
        return {
          id,
          label: "Pins",
          hint: `At least one, as pin=label pairs separated by commas: ${pinExample}.`,
          kind: "text",
          ...(t ? { info: pinHelp(t, "form") } : {}),
        };
      case "dir":
        return {
          id,
          label: "Directory",
          hint: "Where to create it: ~ is your home directory; a relative path is taken from the folder TapeLoop is working in.",
          kind: "text",
        };
      case "where":
        return {
          id,
          label: "Where it lives",
          hint: "A local git repository, or a new GitHub repository as well.",
          kind: "choice",
          choices: [
            { value: "local", label: LOCAL_CHOICE, forms: ["Local project"] },
            { value: "github", label: GITHUB_CHOICE, forms: ["New GitHub repository"] },
          ],
        };
      case "repo":
        return { id, label: "GitHub repository", hint: "A name, or owner/name.", kind: "text" };
      case "visibility":
        return {
          id,
          label: "Visibility",
          hint: "Who can see the GitHub repository.",
          kind: "choice",
          choices: [
            { value: "private", label: "private" },
            { value: "public", label: "public" },
          ],
        };
      case "create":
        return {
          id,
          label: "Create this project?",
          hint: "Nothing is created until you choose Create.",
          kind: "choice",
          choices: [
            { value: "create", label: "Create" },
            { value: "cancel", label: "Cancel" },
          ],
        };
    }
  }

  /** The value a step starts with: its answer, else a suggestion, else empty. */
  initial(id: StepId = this.current()): string {
    const given = this.answers.get(id);
    if (given !== undefined) return given;
    const title = this.answers.get("title") ?? "";
    switch (id) {
      case "template":
        return this.templates[0]?.id ?? "";
      case "shuttle":
        return this.shuttleChoices()[0]?.value ?? "later";
      case "tile":
        return "none";
      case "pinPlan":
        return "later";
      case "tiles":
        return this.template()?.tiles.default ?? "";
      case "topModule":
        return title ? this.suggestedTopModule() : "";
      case "dir":
        return title ? suggestDirName(title) : "";
      case "where":
        return "local";
      case "repo":
        return basename(this.dirCheck?.path ?? (title ? suggestDirName(title) : ""));
      case "visibility":
        return "private";
      case "create":
        return "create";
      default:
        return "";
    }
  }

  /** The shuttle step's choices: the open shuttles, most useful first, then "Decide later". */
  shuttleChoices(): Choice[] {
    const t = this.template();
    return t ? shuttleChoicesFor(t) : [{ value: "later", label: "Decide later" }];
  }

  /**
   * What the shuttle step shows under its choices for the highlighted one (shuttleDetail).
   */
  shuttleDetail(value: string, now: Date = liveNow()): string[] {
    const t = this.template();
    return t ? shuttleDetail(t, value, now) : [];
  }

  /** The line above the shuttle step's list, when no open shuttle has public tiles. */
  shuttleHeading(now: Date = liveNow()): string | undefined {
    const t = this.template();
    return t ? shuttleStepHeading(t, now) : undefined;
  }

  /** What the tile step says for an answer, given the shuttle chosen (tileNote). */
  tileNote(tile: string, now: Date = liveNow()): string[] {
    const t = this.template();
    return t ? tileNote(t, this.answers.get("shuttle"), tile, now) : [];
  }

  /** The open shuttles as the template card says them, for the template step. */
  openWords(t: Template, now: Date = liveNow()) {
    return openShuttleWords(t.pin.pdk, templateLive(t, now), now);
  }

  /** The suggested top module name for the current title and username. */
  suggestedTopModule(): string {
    return suggestTopModule(this.answers.get("title") ?? "", this.user?.login);
  }

  /** The username the lookup found, if any. */
  githubUser(): GithubUser | undefined {
    return this.user;
  }

  /**
   * The lookup's answer, whenever it comes. It changes the suggestion for a top module not yet
   * answered; an answer already given is left as it is until the title changes.
   */
  setGithubUser(user: GithubUser | undefined): void {
    this.user = user;
  }

  /** Why `value` is refused at a step; empty when it is accepted. */
  problems(id: StepId, value: string): string[] {
    const t = this.template();
    switch (id) {
      case "template":
        return this.templates.some((x) => x.id === value) ? [] : [`Unknown template "${value}".`];
      case "shuttle":
        return shuttleProblems(t, value);
      case "tile":
        return TILE_CHOICES.some((c) => c.value === value)
          ? []
          : [`Unknown tile answer "${value}": use ${TILE_CHOICES.map((c) => c.value).join(", ")}.`];
      case "title":
        return textFieldProblems("Title", value);
      case "author":
        return textFieldProblems("Author", value);
      case "description":
        return textFieldProblems("Description", value);
      case "tiles":
        return t && !t.tiles.allowed.includes(value)
          ? [`${t.label} does not allow ${value} tiles.`]
          : [];
      case "topModule":
        return topModuleProblems(value, t?.placeholderTopModule);
      case "pinPlan":
        return PIN_PLAN_CHOICES.some((c) => c.value === value)
          ? []
          : [`Unknown pins answer "${value}": use later or now.`];
      case "pins": {
        const parsed = parsePinList(value);
        return [...parsed.problems, ...(t ? pinoutProblems(parsed.pins, t.pinout) : [])];
      }
      case "dir": {
        const r = resolveLocation(value, this.where);
        if (!r.ok) return [r.problem];
        return checkLocation(r.path, this.where).problems;
      }
      case "repo":
        return githubRepoProblems(value);
      case "where":
        return value === "local" || value === "github" ? [] : [`Unknown choice "${value}".`];
      case "visibility":
        return value === "private" || value === "public" ? [] : [`Unknown visibility "${value}".`];
      case "create":
        return [];
    }
  }

  /**
   * Takes the value for the current step. Refused: the reason is in `error` and the step stays.
   * The directory may raise questions first (`asks`, answered with answerAsk). Accepted: the form
   * moves on, or, at the summary, ends with "create" or "cancel".
   */
  submit(raw: string): SubmitResult {
    const id = this.current();
    const value = this.step(id).kind === "text" ? raw.trim() : raw;
    const problems = this.problems(id, value);
    if (problems.length > 0) {
      this.error = problems.join(" ");
      return "error";
    }
    this.error = undefined;
    if (id === "create") return value === "create" ? "create" : "cancel";
    if (id === "dir") {
      const r = resolveLocation(value, this.where);
      if (!r.ok) return "error";
      const check = checkLocation(r.path, this.where);
      const pending: FormAsk[] = [];
      if (check.parents.length > 0 && !this.preset.parents)
        pending.push({
          kind: "parents",
          title: "Create these directories?",
          message: `${parentsQuestion(check.parents)} The project goes in ${check.path}.`,
        });
      if (check.repo && !this.preset.insideRepo)
        pending.push({
          kind: "repo",
          title: "Create the project inside a git repository?",
          message: repoQuestion(check.path, check.repo),
        });
      this.dirCheck = check;
      this.accepted = { parents: false, insideRepo: false };
      if (pending.length > 0) {
        this.asks = pending;
        this.answers.set("dir", value);
        return "ask";
      }
    }
    this.accept(id, value);
    return "next";
  }

  /** Answers the first open question: yes moves on when none is left, no stays to edit the path. */
  answerAsk(yes: boolean): SubmitResult {
    const ask = this.asks[0];
    if (!ask) return "next";
    if (!yes) {
      this.asks = [];
      return "error";
    }
    if (ask.kind === "parents") this.accepted.parents = true;
    else this.accepted.insideRepo = true;
    this.asks = this.asks.slice(1);
    if (this.asks.length > 0) return "ask";
    this.accept("dir", this.answers.get("dir") ?? "");
    return "next";
  }

  private accept(id: StepId, value: string): void {
    const changed = this.answers.get(id) !== value;
    if (id === "topModule") this.topFollows = value === this.suggestedTopModule();
    this.answers.set(id, value);
    if (id === "title" && changed && this.topFollows && this.answers.has("topModule"))
      this.answers.set("topModule", this.suggestedTopModule());
    this.invalid.delete(id);
    this.typed.delete(id);
    this.fromUser.add(id);
    if (changed) this.dropStale(id);
    this.index = Math.min(this.index + 1, this.steps().length - 1);
    this.skipAnswered();
  }

  /** After a change, clears later answers that no longer pass, so they are asked again. */
  private dropStale(changed: StepId): void {
    const steps = this.steps();
    for (const id of steps.slice(steps.indexOf(changed) + 1)) {
      const v = this.answers.get(id);
      if (v !== undefined && this.problems(id, v).length > 0) this.answers.delete(id);
    }
  }

  /** Moves on past steps already answered from flags, so the form starts where input is needed. */
  private skipAnswered(): void {
    const steps = this.steps();
    while (
      this.index < steps.length - 1 &&
      this.answers.has(steps[this.index] as StepId) &&
      !this.fromUser.has(steps[this.index] as StepId) &&
      !this.needsAsk(steps[this.index] as StepId)
    )
      this.index++;
  }

  private needsAsk(id: StepId): boolean {
    if (id !== "dir") return false;
    const c = this.dirCheck;
    return Boolean(
      c &&
        ((c.parents.length > 0 && !this.preset.parents && !this.accepted.parents) ||
          (c.repo && !this.preset.insideRepo && !this.accepted.insideRepo)),
    );
  }

  /**
   * One step back, keeping every answer. `typed` is the text in the step being left, kept for when
   * the user returns to it.
   */
  back(typed?: string): boolean {
    // Text left as the step started is not an edit: the step keeps following its suggestion.
    if (typed !== undefined && this.step().kind === "text") {
      if (typed.trim() === this.initial().trim()) this.typed.delete(this.current());
      else this.typed.set(this.current(), typed);
    }
    this.asks = [];
    this.error = undefined;
    if (this.index === 0) return false;
    this.index--;
    return true;
  }

  /** True when cancelling would lose something the user entered in this form. */
  hasUserValues(): boolean {
    return this.fromUser.size > 0;
  }

  /** The answers before the current step, as label and shown value. */
  shown(): { label: string; value: string; forms: string[] }[] {
    return this.steps()
      .slice(0, this.index)
      .flatMap((id) => {
        const v = this.answers.get(id);
        if (v === undefined) return [];
        // "Name pins now" shows as the names themselves, on the next row.
        if (id === "pinPlan" && v === "now") return [];
        const value = this.display(id, v);
        return [{ label: this.step(id).label, value, forms: this.displayForms(id, v, value) }];
      });
  }

  /**
   * An answer's shorter whole forms, longest first, for a row too short for it: the template's
   * names, a directory as typed without its absolute path; otherwise the value alone.
   */
  private displayForms(id: StepId, value: string, shown: string): string[] {
    if (id === "template") {
      const t = this.templates.find((x) => x.id === value);
      return t ? templateNames(t) : [shown];
    }
    if (id === "dir") {
      const typed = shown.split(" → ")[0] ?? shown;
      return typed !== shown ? [shown, typed] : [shown];
    }
    return [shown];
  }

  /** An answer as the user would recognise it. */
  display(id: StepId, value: string): string {
    switch (id) {
      case "template":
        return this.templates.find((t) => t.id === value)?.label ?? value;
      case "shuttle":
        return value === "later" ? "Decide later" : value;
      case "tile":
        return TILE_SHOWN[value as TileHold] ?? value;
      case "where":
        return value === "github" ? "GitHub repository too" : "local git repository";
      case "dir": {
        const r = resolveLocation(value, this.where);
        return r.ok ? shownLocation(value, r.path) : value;
      }
      case "pinPlan":
        return value === "later" ? "plan later" : "name now";
      case "pins":
        return formatPinList(parsePinList(value).pins);
      default:
        return value;
    }
  }

  /** The request the answers make; undefined until every step before the summary is answered. */
  request(): ProjectRequest | undefined {
    const t = this.template();
    const get = (id: StepId) => this.answers.get(id);
    const steps = this.steps().filter((s) => s !== "create");
    if (!t || steps.some((s) => get(s) === undefined)) return undefined;
    const r = resolveLocation(get("dir") as string, this.where);
    if (!r.ok) return undefined;
    const check =
      this.dirCheck?.path === r.path ? this.dirCheck : checkLocation(r.path, this.where);
    const allow: NonNullable<ProjectRequest["allow"]> = {};
    if (check.parents.length > 0) allow.parents = true;
    if (check.repo) allow.insideRepo = true;
    const request: ProjectRequest = {
      template: t,
      fields: {
        title: get("title") as string,
        author: get("author") as string,
        description: get("description") as string,
        tiles: get("tiles") as string,
        topModule: get("topModule") as string,
        // Planned later: no label at all, so info.yaml's pinout stays as the template ships it.
        pins: get("pinPlan") === "now" ? parsePinList(get("pins") as string).pins : {},
      },
      targetDir: r.path,
      typedDir: get("dir") as string,
      ...(Object.keys(allow).length > 0 ? { allow } : {}),
      shuttleChoice: { shuttle: get("shuttle") as string, tile: get("tile") as TileHold },
    };
    if (get("where") === "github") {
      const github: GithubTarget = {
        repo: get("repo") as string,
        visibility: get("visibility") === "public" ? "public" : "private",
        ...(this.preset.githubTemplate ? { mode: "template" as const } : {}),
      };
      request.github = github;
    }
    return request;
  }

  /** The summary the last step shows: the same text as the dialog wizard's confirmation. */
  summary(): string[] {
    const r = this.request();
    return r ? describeRequest(r).split("\n") : [];
  }

  /** Values from flags: used when valid; an invalid one is kept as the step's starting text. */
  private fillFromFlags(): void {
    const p = this.preset;
    const fill: [StepId, string | undefined][] = [
      ["template", p.template],
      ["shuttle", p.shuttle],
      ["tile", p.tile],
      ["title", p.title],
      ["author", p.author],
      ["description", p.description],
      ["tiles", p.tiles],
      ["topModule", p.topModule],
      ["pinPlan", p.pins === undefined ? undefined : "now"],
      ["pins", p.pins],
      ["dir", p.dir],
      ["where", p.github === undefined ? undefined : "github"],
      ["repo", p.github],
      ["visibility", p.visibility],
    ];
    for (const [id, v] of fill) {
      if (v === undefined) continue;
      const problems = this.problems(id, v);
      if (problems.length > 0) {
        this.invalid.set(id, { value: v, error: problems.join(" ") });
        continue;
      }
      this.answers.set(id, v);
      if (id === "dir") {
        const r = resolveLocation(v, this.where);
        if (r.ok) this.dirCheck = checkLocation(r.path, this.where);
      }
    }
    this.skipAnswered();
    this.showInvalid();
  }

  /** Flag values that did not pass, by step: shown once, as the step's text and error. */
  private readonly invalid = new Map<StepId, { value: string; error: string }>();

  /** Text typed into a step and left with back(), not yet submitted. */
  private readonly typed = new Map<StepId, string>();

  /**
   * The text a step's input starts with: what was typed there before going back, a refused flag
   * value, then initial().
   */
  draft(id: StepId = this.current()): string {
    return this.typed.get(id) ?? this.invalid.get(id)?.value ?? this.initial(id);
  }

  private showInvalid(): void {
    const bad = this.invalid.get(this.current());
    if (bad) this.error = bad.error;
  }

  /** Call after moving to a step, so a refused flag value shows its reason there. */
  entered(): void {
    if (!this.error) this.showInvalid();
  }
}
