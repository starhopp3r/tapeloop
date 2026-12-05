import { basename } from "node:path";
import { liveNow, projectShuttle, templateLive } from "../live/live.js";
import {
  isFull,
  isReservedNow,
  noPublicTiles,
  releaseAt,
  reservedFor,
  shuttleWords,
  tilesWords,
} from "../live/words.js";
import type { Template } from "../templates.js";
import type { NewArgs } from "./args.js";
import { type GithubTarget, type ProjectRequest, TEMPLATE_MODE_WARNINGS } from "./create.js";
import { type GithubUser, topModuleHint } from "./github-user.js";
import {
  checkLocation,
  type LocationCheck,
  parentsQuestion,
  repoQuestion,
  resolveLocation,
  shownLocation,
} from "./location.js";
import type { ShuttleChoice, TileHold } from "./manifest.js";
import {
  githubRepoProblems,
  suggestDirName,
  suggestTopModule,
  textFieldProblems,
  topModuleProblems,
} from "./naming.js";
import { shuttleHelpLink } from "./pin-help.js";
import {
  formatPinList,
  PIN_PLAN_CHOICES,
  type PinLabels,
  parsePinList,
  pinNames,
  pinoutProblems,
} from "./pinout.js";
import {
  releaseWhen,
  shortStatus,
  shuttleStepHeading,
  TILE_CHOICES,
  TILE_SHOWN,
} from "./shuttle-choice.js";

/** The prompts the wizard needs. The Pi pack adapts ctx.ui to this; tests script it. */
export interface WizardUI {
  /** Returns undefined when the user cancels. */
  chooseTemplate(templates: readonly Template[]): Promise<Template | undefined>;
  input(title: string, placeholder?: string): Promise<string | undefined>;
  select(title: string, options: string[]): Promise<string | undefined>;
  confirm(title: string, message: string): Promise<boolean>;
  notify(message: string, level: "info" | "warning" | "error"): void;
}

export const LOCAL_CHOICE = "Local project at the pinned template commit";
export const GITHUB_CHOICE = "New GitHub repository, also at the pinned template commit";

/**
 * Asks for an input until it passes check. An empty answer takes the fallback when there is one.
 * A preset value (from a flag) is used without asking when it is valid.
 */
async function ask(
  ui: WizardUI,
  title: string,
  check: (value: string) => string[],
  options: { preset?: string | undefined; fallback?: string; placeholder?: string } = {},
): Promise<string | undefined> {
  if (options.preset !== undefined) {
    const problems = check(options.preset);
    if (problems.length === 0) return options.preset;
    ui.notify(problems.join(" "), "error");
  }
  for (;;) {
    const raw = await ui.input(title, options.placeholder ?? options.fallback);
    if (raw === undefined) return undefined;
    const value =
      raw.trim() === "" && options.fallback !== undefined ? options.fallback : raw.trim();
    const problems = check(value);
    if (problems.length === 0) return value;
    ui.notify(problems.join(" "), "error");
  }
}

/** A tile size as a choice: the template default marked. */
export function tileOption(t: Template, size: string): string {
  return size === t.tiles.default ? `${size} (template default)` : size;
}

/**
 * On the summary, the shuttle the project aims for and what matters about it, said before anything
 * is created (ADR 0011): closed; for someone without a tile, full or reserved (with its release);
 * with a tile held, only the tile.
 */
export function shuttleSummary(
  t: Template,
  choice: Omit<ShuttleChoice, "chosen"> | undefined,
  now: Date = liveNow(),
): string {
  const ps = projectShuttle(t, choice ? { ...choice, chosen: "" } : undefined, now);
  const s = ps.live.value;
  const later = choice?.shuttle === "later";
  const name = later ? "decide later" : ps.id;
  // One parenthesis, its parts joined (ADR 0006, Amendments, 2026-12-05): "decide later (the
  // template's ttsky26d stands in; it closed on 1 December, 04:00 SGT: a project made now cannot be
  // submitted to it)".
  const remarks = later ? [`the template's ${t.pin.shuttle} stands in`] : [];
  const tile = choice && choice.tile !== "none" ? ` · ${TILE_SHOWN[choice.tile]}` : "";
  if (s.state === "closed") {
    remarks.push(
      `${later ? "it " : ""}${shuttleWords(s, now, { short: true })}: a project made now cannot be submitted to it`,
    );
  } else if (s.state === "open" && !ps.tileHeld) {
    if (isFull(s))
      remarks.push(
        `full: all ${s.tilesTotal} tiles taken; without a tile, a project cannot be added to it`,
      );
    else if (isReservedNow(s) && !(s.tilesLeft === 0 && (s.tilesHeld ?? 0) > 0)) {
      const who = reservedFor(s);
      const release = releaseAt(s);
      remarks.push(
        `reserved${who ? ` for ${who}` : ""}${release ? `; unused tiles released ${releaseWhen(release, now)}` : ""}`,
      );
    } else {
      // With the API's counts: "no tiles for the public; 90 held for workshops" (ADR 0011,
      // Amendments, 2026-12-05).
      const words = tilesWords(s, now, { short: true });
      if (words) remarks.push(words);
    }
  }
  return `${name}${remarks.length ? ` (${remarks.join("; ")})` : ""}${tile}`;
}

/**
 * Whether the summary's shuttle line is a warning (ADR 0006, Amendments, 2026-12-05): the shuttle
 * has closed, or, without a tile, the public can get no tile on it now.
 */
export function shuttleSummaryWarns(
  t: Template,
  choice: Omit<ShuttleChoice, "chosen"> | undefined,
  now: Date = liveNow(),
): boolean {
  const ps = projectShuttle(t, choice ? { ...choice, chosen: "" } : undefined, now);
  const s = ps.live.value;
  if (ps.live.source === "none") return false;
  if (s.state === "closed") return true;
  return s.state === "open" && !ps.tileHeld && noPublicTiles(s);
}

/** Summary shown before anything is created. */
export function describeRequest(req: ProjectRequest): string {
  const t = req.template;
  const lines = [
    `Template: ${t.label} (${t.id}), ${t.githubRepo} at ${t.pin.commit.slice(0, 12)}`,
    `PDK: ${t.pin.pdk}, the template's workflows name ${t.pin.shuttle}`,
    `Shuttle: ${shuttleSummary(t, req.shuttleChoice)}`,
    `Title: ${req.fields.title}`,
    `Author: ${req.fields.author}`,
    `Description: ${req.fields.description}`,
    `Tiles: ${req.fields.tiles}`,
    `Top module: ${req.fields.topModule}`,
    `Pins: ${Object.keys(req.fields.pins).length === 0 ? "plan later" : formatPinList(req.fields.pins)}`,
    `Directory: ${shownLocation(req.typedDir, req.targetDir)}`,
  ];
  const where = checkLocation(req.targetDir);
  if (where.parents.length > 0) lines.push(`Also creates: ${where.parents.join(", ")}`);
  if (where.repo) lines.push(`Inside the git repository: ${where.repo}`);
  if (req.github?.mode === "template") {
    lines.push(
      `GitHub: creates ${req.github.visibility} repository ${req.github.repo} from ${t.githubRepo} (template mode), or an empty one if the template has changed since the pin. Nothing of yours is pushed until you confirm.`,
      ...TEMPLATE_MODE_WARNINGS.map((w) => `  ${w}`),
    );
  } else if (req.github) {
    lines.push(
      `GitHub: creates ${req.github.visibility} repository ${req.github.repo}, empty; the project's first commit is pushed to it only after you confirm.`,
    );
  } else {
    lines.push("GitHub: none, a local git repository only");
  }
  return lines.join("\n");
}

export interface WizardOptions {
  /**
   * The GitHub username lookup's answer so far (github-user.ts), read when the top module is
   * asked: the wizard never waits for it.
   */
  githubUser?: () => GithubUser | undefined;
}

/**
 * Walks the user through choosing a template and naming the project. Values already given as
 * flags are used without asking, unless they are invalid. Returns undefined when the user cancels.
 */
export async function runWizard(
  ui: WizardUI,
  templates: readonly Template[],
  preset: NewArgs,
  cwd: string,
  home?: string,
  options: WizardOptions = {},
): Promise<ProjectRequest | undefined> {
  let template = templates.find((t) => t.id === preset.template);
  if (preset.template !== undefined && !template) {
    ui.notify(`Unknown template "${preset.template}".`, "error");
  }
  template ??= await ui.chooseTemplate(templates);
  if (!template) return undefined;

  // The shuttle the user aims for and whether they hold a tile: their intention (ADR 0002,
  // Amendments, 2026-11-27). Flags answer without asking when valid.
  let shuttleChoice: Omit<ShuttleChoice, "chosen"> | undefined;
  {
    const now = liveNow();
    const open = templateLive(template, now).open;
    const options = [...open.map((s) => `${s.id} · ${shortStatus(s)}`), "Decide later"];
    const ids = [...open.map((s) => s.id), "later"];
    let shuttle =
      preset.shuttle !== undefined && ids.includes(preset.shuttle) ? preset.shuttle : undefined;
    if (preset.shuttle !== undefined && shuttle === undefined)
      ui.notify(
        `${preset.shuttle} is not shown as open on tinytapeout.com/chips for ${template.pin.pdk}.`,
        "error",
      );
    if (shuttle === undefined) {
      const heading = shuttleStepHeading(template, now);
      const picked = await ui.select(
        // With the newcomer's heading when none has a tile for the public (ADR 0011, Amendments,
        // 2026-12-05).
        `Shuttle you are aiming for (open on ${template.pin.pdk})${heading ? `. ${heading}` : ""}`,
        options,
      );
      if (picked === undefined) return undefined;
      shuttle = ids[options.indexOf(picked)] ?? "later";
    }
    const tiles = TILE_CHOICES.map((c) => c.value as string);
    let tile =
      preset.tile !== undefined && tiles.includes(preset.tile)
        ? (preset.tile as TileHold)
        : undefined;
    if (tile === undefined) {
      const labels = TILE_CHOICES.map((c) => c.label);
      const picked = await ui.select(
        `Do you already have a tile, through a workshop or a prepurchase? (Tiles can be prepurchased at ${shuttleHelpLink("prepurchase").replace(/^https:\/\//, "")}.)`,
        labels,
      );
      if (picked === undefined) return undefined;
      tile = TILE_CHOICES[labels.indexOf(picked)]?.value ?? "none";
    }
    shuttleChoice = { shuttle, tile };
  }

  const title = await ask(ui, "Project title", (v) => textFieldProblems("Title", v), {
    preset: preset.title,
  });
  if (title === undefined) return undefined;
  const author = await ask(ui, "Author", (v) => textFieldProblems("Author", v), {
    preset: preset.author,
  });
  if (author === undefined) return undefined;
  const description = await ask(
    ui,
    "One-line description of what the project does",
    (v) => textFieldProblems("Description", v),
    { preset: preset.description },
  );
  if (description === undefined) return undefined;

  let tiles = preset.tiles;
  if (tiles !== undefined && !template.tiles.allowed.includes(tiles)) {
    ui.notify(`${template.label} does not allow ${tiles} tiles.`, "error");
    tiles = undefined;
  }
  if (tiles === undefined) {
    const options = template.tiles.allowed.map((size) => tileOption(template, size));
    const picked = await ui.select("Tile size", options);
    if (picked === undefined) return undefined;
    tiles = template.tiles.allowed[options.indexOf(picked)];
    if (tiles === undefined) return undefined;
  }

  const user = options.githubUser?.();
  const topModule = await ask(
    ui,
    `Top module name. ${topModuleHint(user)}`,
    (v) => topModuleProblems(v, template.placeholderTopModule),
    { preset: preset.topModule, fallback: suggestTopModule(title, user?.login) },
  );
  if (topModule === undefined) return undefined;

  // Pins: planned later (the default; nothing is written) or named now (ADR 0002, Amendments,
  // 2026-11-27). --pins names them without asking.
  const pinExample = `${pinNames(template.pinout)[0]}=start`;
  let pins: PinLabels = {};
  let namePins = preset.pins !== undefined;
  if (!namePins) {
    const options = PIN_PLAN_CHOICES.map((c) => ("note" in c ? `${c.label}. ${c.note}` : c.label));
    const picked = await ui.select("Pins: plan them later, or name them now?", options);
    if (picked === undefined) return undefined;
    namePins = PIN_PLAN_CHOICES[options.indexOf(picked)]?.value === "now";
  }
  if (namePins) {
    const pinText = await ask(
      ui,
      `Pins for the datasheet, at least one, as pin=label pairs separated by commas (for example ${pinExample}, uo[0]=done)`,
      (v) => {
        const parsed = parsePinList(v);
        pins = parsed.pins;
        return [...parsed.problems, ...pinoutProblems(parsed.pins, template.pinout)];
      },
      { preset: preset.pins, placeholder: `${pinExample}, uo[0]=done` },
    );
    if (pinText === undefined) return undefined;
  }

  // The directory: resolved and checked (location.ts), then the two questions it may raise.
  const dirFallback = suggestDirName(title);
  const ctx = { cwd, ...(home === undefined ? {} : { home }) };
  let presetDir = preset.dir;
  let targetDir: string;
  let typedDir: string;
  const allow: NonNullable<ProjectRequest["allow"]> = {};
  for (;;) {
    let check: LocationCheck | undefined;
    const dir = await ask(
      ui,
      "Project directory (~ is your home directory; a relative path is taken from the folder TapeLoop is working in)",
      (v) => {
        const r = resolveLocation(v, ctx);
        if (!r.ok) return [r.problem];
        check = checkLocation(r.path, ctx);
        return check.problems;
      },
      { preset: presetDir, fallback: dirFallback },
    );
    presetDir = undefined;
    if (dir === undefined || !check) return undefined;
    const found: LocationCheck = check;
    if (found.parents.length > 0 && !preset.parents) {
      const ok = await ui.confirm(
        "Create these directories?",
        `${parentsQuestion(found.parents)} The project goes in ${found.path}.`,
      );
      if (!ok) continue;
    }
    if (found.repo && !preset.insideRepo) {
      const ok = await ui.confirm(
        "Create the project inside a git repository?",
        repoQuestion(found.path, found.repo),
      );
      if (!ok) continue;
    }
    if (found.parents.length > 0) allow.parents = true;
    if (found.repo) allow.insideRepo = true;
    targetDir = found.path;
    typedDir = dir;
    break;
  }

  let github: GithubTarget | undefined;
  let repo = preset.github;
  if (repo === undefined) {
    const where = await ui.select("Where should the project live?", [LOCAL_CHOICE, GITHUB_CHOICE]);
    if (where === undefined) return undefined;
    if (where === GITHUB_CHOICE) {
      repo = await ask(ui, "GitHub repository name (name or owner/name)", githubRepoProblems, {
        fallback: basename(targetDir),
      });
      if (repo === undefined) return undefined;
    }
  } else {
    repo = await ask(ui, "GitHub repository name (name or owner/name)", githubRepoProblems, {
      preset: repo,
      fallback: basename(targetDir),
    });
    if (repo === undefined) return undefined;
  }
  if (repo !== undefined) {
    let visibility = preset.visibility;
    if (visibility === undefined) {
      const picked = await ui.select("Repository visibility", ["private", "public"]);
      if (picked === undefined) return undefined;
      visibility = picked === "public" ? "public" : "private";
    }
    github = { repo, visibility, ...(preset.githubTemplate ? { mode: "template" as const } : {}) };
  }

  const request: ProjectRequest = {
    template,
    fields: { title, author, description, tiles, topModule, pins },
    targetDir,
    typedDir,
    ...(Object.keys(allow).length > 0 ? { allow } : {}),
    shuttleChoice,
  };
  if (github) request.github = github;
  const ok = await ui.confirm("Create this project?", describeRequest(request));
  return ok ? request : undefined;
}
