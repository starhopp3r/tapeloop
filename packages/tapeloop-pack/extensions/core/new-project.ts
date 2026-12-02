// /new-project: choose a template and create a project. `tapeloop new` opens the TUI on this
// command when flags are missing. Pi's built-in /new starts a new session, and in the TUI a bare
// "/new" always reaches it, so TapeLoop's command has its own name.
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import {
  type CreatedProject,
  choiceFromAnswers,
  commitAuthors,
  createdSummary,
  createProject,
  type GithubUser,
  githubUserWithin,
  isFull,
  liveNow,
  loadTemplates,
  missingFlags,
  type NewArgs,
  newUsage,
  openShuttlesBrief,
  PINS_PUSH_WARNING,
  ProjectError,
  ProjectForm,
  type ProjectRequest,
  PUSH_COMMAND,
  parseNewArgs,
  projectShuttle,
  pushProject,
  type Runner,
  readinessShuttleWords,
  requestFromArgs,
  runWizard,
  sessionGithubUser,
  shellPath,
  shuttleWords,
  splitArgs,
  type Template,
  templateLive,
  topModuleSuggestion,
  type WizardUI,
} from "@tapeloop/shared";
import { confirmDialog, inputDialog, selectDialog } from "../ui/dialogs.ts";
import { hostedOverlay, openPanel } from "../ui/panel-host.ts";
import { creationCover, formSizing, projectFormComponent } from "../ui/project-form.ts";
import { cardFrame, settingsCaps } from "../ui/template-card.ts";
import { LIVE_CHANGED, type LiveInfoController } from "./live-info.ts";
import { hasConversation, openProject, resumeCommand } from "./open-project.ts";

const STATUS_KEY = "tapeloop-new";

/** The option text ctx.ui.select shows for a template outside the TUI. */
export function templateOption(t: Template, now: Date = liveNow()): string {
  const live = templateLive(t, now);
  return `${t.id}: ${t.label} (PDK ${t.pin.pdk}, ${t.kind}; ${openShuttlesBrief(t, live, now)}). ${t.summary}`;
}

/** ctx.ui adapted to the dialog wizard, which RPC mode uses: one dialog per question. */
export function wizardUI(ctx: ExtensionCommandContext): WizardUI {
  return {
    async chooseTemplate(templates) {
      const options = templates.map((t) => templateOption(t));
      const picked = await ctx.ui.select("Choose a Tiny Tapeout template", options);
      return picked === undefined ? undefined : templates[options.indexOf(picked)];
    },
    input: (title, placeholder) => inputDialog(ctx, title, placeholder),
    select: (title, options) => selectDialog(ctx, title, options),
    confirm: (title, message) => confirmDialog(ctx, title, message),
    notify: (message, level) => ctx.ui.notify(message, level),
  };
}

/** Print and JSON modes keep stdout for Pi; extension output goes to stderr (see core/index.ts). */
function writeStderr(lines: string[]): Promise<void> {
  return new Promise((resolve) => process.stderr.write(`${lines.join("\n")}\n`, () => resolve()));
}

/** Test seams: the registry and the program runner (git, gh). Both default to the real ones. */
export interface NewProjectDeps {
  templates?: Template[];
  run?: Runner;
  /** The GitHub username lookup for the suggested top module (github-user.ts); tests replace it. */
  githubUser?: (cwd: string) => Promise<GithubUser | undefined>;
  /** Shows the live notices for creating a project, once per session (live-info.ts). */
  liveNotices?: (ctx: ExtensionCommandContext) => void;
  /** Subscribes to fresh live information, so the open form redraws its cards in place. */
  onLiveChanged?: (redraw: () => void) => () => void;
}

/** How long print and JSON modes wait for the GitHub username before going without. */
export const USER_WAIT_MS = 3000;

/**
 * The TUI's form: one overlay panel for every step, open until the user creates or cancels
 * (ADR 0006, Amendments, 2026-11-26). Same steps and validation as the dialog wizard.
 */
async function formRequest(
  ctx: ExtensionCommandContext,
  templates: Template[],
  args: NewArgs,
  user: Promise<GithubUser | undefined>,
  onLiveChanged?: NewProjectDeps["onLiveChanged"],
): Promise<{ request: ProjectRequest | undefined; cover?: Cover }> {
  const form = new ProjectForm(templates, args, { cwd: ctx.cwd });
  let shown: Cover | undefined;
  let off: (() => void) | undefined;
  const request = await openPanel<ProjectRequest | undefined>(
    ctx,
    "new-project",
    formSizing(form),
    (tui, theme, keybindings, done) => {
      const t = tui as unknown as Parameters<
        Parameters<ExtensionCommandContext["ui"]["custom"]>[0]
      >[0];
      const comp = projectFormComponent(
        form,
        theme as never,
        keybindings as never,
        (r) => {
          // Create: the cover takes the panel's place before the form closes, so the screen
          // behind it is not seen again (creationCover).
          if (r && typeof t.showOverlay === "function") shown = showCover(t, form, theme as never);
          done(r);
        },
        () => tui.requestRender(),
        {
          rows: () => tui.terminal.rows ?? 30,
          frame: cardFrame(),
          caps: settingsCaps(),
          githubUser: user,
        },
      );
      off = onLiveChanged?.(() => {
        comp.invalidate();
        tui.requestRender();
      });
      return comp;
    },
    { blocked: { kind: "question", message: "New project" }, caps: settingsCaps() },
  );
  off?.();
  return { request, ...(shown ? { cover: shown } : {}) };
}

/** The creation cover on the TUI, with what the steps say as they run. */
interface Cover {
  log(line: string): void;
  hide(): void;
}

function showCover(
  tui: Parameters<Parameters<ExtensionCommandContext["ui"]["custom"]>[0]>[0],
  form: ProjectForm,
  theme: Parameters<Parameters<ExtensionCommandContext["ui"]["custom"]>[0]>[1],
): Cover {
  const cover = creationCover(form, theme, {
    rows: () => tui.terminal.rows ?? 30,
    caps: settingsCaps(),
  });
  const handle = hostedOverlay(
    "creation-cover",
    formSizing(form),
    cover,
    tui as unknown as Parameters<typeof hostedOverlay>[3],
    theme,
    settingsCaps(),
  );
  const lines: string[] = [];
  return {
    log(line) {
      lines.push(line);
      cover.setLines(lines.slice(-8));
      tui.requestRender();
    },
    hide() {
      handle.hide();
      tui.requestRender();
    },
  };
}

export async function handleNewProject(
  argsLine: string,
  ctx: ExtensionCommandContext,
  deps: NewProjectDeps = {},
): Promise<void> {
  const templates = deps.templates ?? loadTemplates();
  const { args, errors } = parseNewArgs(splitArgs(argsLine));
  const usage = newUsage(
    templates.map((t) => t.id),
    templates,
  ).replace("tapeloop new", "/new-project");

  // Lines to print after the TUI has closed, when `tapeloop new` started this session.
  const finalLines: string[] = [];
  const report = (message: string, level: "info" | "warning" | "error") => {
    if (ctx.hasUI) ctx.ui.notify(message, level);
    finalLines.push(message);
  };
  const finish = async () => {
    if (!ctx.hasUI) await writeStderr(finalLines);
    if (args.exitWhenDone) {
      process.once("exit", () => {
        if (finalLines.length > 0) process.stdout.write(`${finalLines.join("\n")}\n`);
      });
      ctx.shutdown();
    }
  };

  if (args.help || errors.length > 0) {
    for (const e of errors) report(e, "error");
    report(usage, "info");
    return finish();
  }

  // Before anything is chosen: a template that moved upstream is said in one line (ADR 0011). The
  // shuttles are on the cards and the Shuttle step, so no warning line per template. Print and
  // JSON modes say the shuttle's state for the template and shuttle they were given, when a
  // person without a tile needs it: closed, full, or reserved (calmly, as information).
  if (ctx.hasUI) deps.liveNotices?.(ctx);
  else if (args.template) {
    const t = templates.find((x) => x.id === args.template);
    const note = t ? creationShuttleNote(t, args) : undefined;
    if (note) report(note.text, note.level);
  }

  // The GitHub username for the suggested top module, looked up once per session; nothing
  // waits for it except an error that names the missing top module.
  const lookup = () => (deps.githubUser ?? sessionGithubUser)(ctx.cwd).catch(() => undefined);
  let request: Awaited<ReturnType<typeof runWizard>>;
  let cover: Cover | undefined;
  if (ctx.mode === "tui") {
    const user = args.topModule === undefined ? lookup() : Promise.resolve(undefined);
    const fromForm = await formRequest(ctx, templates, args, user, deps.onLiveChanged);
    request = fromForm.request;
    cover = fromForm.cover;
  } else if (ctx.hasUI) {
    let found: GithubUser | undefined;
    if (args.topModule === undefined) void lookup().then((u) => (found = u));
    request = await runWizard(wizardUI(ctx), templates, args, ctx.cwd, undefined, {
      githubUser: () => found,
    });
  } else {
    const missing = missingFlags(args);
    if (missing.length > 0) {
      const user =
        args.topModule === undefined && args.title !== undefined
          ? await githubUserWithin(lookup(), USER_WAIT_MS)
          : undefined;
      report(
        `/new-project cannot ask questions in ${ctx.mode} mode. Missing ${missing.join(", ")}.${topModuleSuggestion(args, user?.login)}`,
        "error",
      );
      return finish();
    }
    const built = requestFromArgs(args, templates, ctx.cwd);
    for (const e of built.errors) report(e, "error");
    request = built.request;
  }
  if (!request) {
    if (ctx.hasUI) report("No project created.", "info");
    return finish();
  }

  try {
    const created = await createProject(request, {
      log: (line) => {
        if (cover) cover.log(line);
        else if (ctx.hasUI) ctx.ui.setStatus(STATUS_KEY, line);
      },
      ...(deps.run ? { run: deps.run } : {}),
    });
    if (ctx.hasUI) ctx.ui.setStatus(STATUS_KEY, undefined);
    let pushed = false;
    if (created.githubUrl && created.committed && ctx.hasUI) {
      const what = created.upstreamMoved
        ? `The template has changed since TapeLoop pinned it, so ${created.githubUrl} was created empty. Push the project, at the pinned commit, to it now?`
        : created.githubMode === "empty"
          ? `${created.githubUrl} was created empty. Push the project's first commit to it now?`
          : `Push the project's first commit to ${created.githubUrl} now?`;
      const authors =
        request.github?.visibility === "public"
          ? await commitAuthors(created.dir, "HEAD", deps.run)
          : [];
      const authorLine =
        authors.length > 0
          ? `\nAuthor email on the commit, which the public repository will show: ${authors.join(", ")}.`
          : "";
      const pinsLine = created.pinsLater ? `\n${PINS_PUSH_WARNING}` : "";
      const push = await confirmDialog(
        ctx,
        "Push the first commit?",
        `${what} This runs ${PUSH_COMMAND} in ${created.dir}.${authorLine}${pinsLine}`,
      );
      if (push) {
        try {
          await pushProject(created.dir, deps.run);
          pushed = true;
        } catch (err) {
          // The project exists either way; say why the push failed, then show the usual summary.
          report(err instanceof Error ? err.message : String(err), "warning");
        }
      }
    }
    // In the TUI, open the project unless asked not to (ADR 0002, Amendments, 2026-11-26).
    if (ctx.mode === "tui" && !args.noOpen) {
      const opened = await openCreated(ctx, created, pushed, cover);
      if (opened === "opened") return;
      if (opened !== "stayed") {
        // The project is there either way: say so first, then how to open it by hand.
        report(
          `The project is ready in ${created.dir}, and nothing in it changed, but TapeLoop could not open it here: ${opened}.`,
          "warning",
        );
      }
    }
    cover?.hide();
    // In a session that goes on, it stays where it started: say how to work on the project.
    const inSession = ctx.hasUI && !args.exitWhenDone;
    for (const line of createdSummary(created, ctx.cwd, pushed, inSession)) {
      report(line, line.startsWith("Warning:") ? "warning" : "info");
    }
  } catch (err) {
    if (ctx.hasUI) ctx.ui.setStatus(STATUS_KEY, undefined);
    cover?.hide();
    report(
      err instanceof ProjectError ? err.message : `Creating the project failed: ${String(err)}`,
      "error",
    );
  }
  return finish();
}

/**
 * Print and JSON modes' one line about the shuttle a project is created for (the one given with
 * --shuttle, else the template's): closed, or, without a tile, full or reserved. Nothing with a
 * tile held on an open shuttle.
 */
export function creationShuttleNote(
  t: Template,
  args: Pick<NewArgs, "shuttle" | "tile">,
  now: Date = liveNow(),
): { text: string; level: "warning" | "info" } | undefined {
  const picked = choiceFromAnswers(t, args.shuttle, args.tile);
  const choice = picked.choice ? { ...picked.choice, chosen: "" } : undefined;
  const ps = projectShuttle(t, choice, now);
  const s = ps.live.value;
  if (ps.live.source === "none") return undefined;
  if (s.state === "closed")
    return {
      level: "warning",
      text: `Shuttle ${ps.id} ${shuttleWords(s, now)}: a project made now cannot be submitted to it.`,
    };
  const note = readinessShuttleWords(ps, now);
  if (!note) return undefined;
  return { level: isFull(s) ? "warning" : "info", text: `Shuttle ${note}.` };
}

/**
 * Opens the created project in this TUI: asks first when the session has a conversation (which is
 * saved, and can be resumed from its own directory), then switches. Returns "opened", "stayed"
 * (the user chose to stay) or why it could not open.
 */
async function openCreated(
  ctx: ExtensionCommandContext,
  created: CreatedProject,
  pushed: boolean,
  cover: Cover | undefined,
): Promise<"opened" | "stayed" | string> {
  if (hasConversation(ctx)) {
    const OPEN = "Open the project";
    const STAY = "Stay here";
    const picked = await selectDialog(
      ctx,
      `Open the new project?\nTapeLoop would continue in ${created.dir}. This conversation is saved; to come back to it later, run ${resumeCommand(ctx)} in ${shellPath(ctx.cwd)}.`,
      [OPEN, STAY],
    );
    if (picked !== OPEN) {
      cover?.hide();
      return "stayed";
    }
  }
  cover?.log(`Opening ${created.dir}`);
  // What the old session would have said, said again in the new one (the switch clears the chat).
  const said = createdSummary(created, created.dir, pushed, false).filter(
    (l) => !l.startsWith("Next:"),
  );
  const result = await openProject(ctx, created.dir);
  if (!result.opened) {
    cover?.hide();
    return result.reason;
  }
  const first = `Opened ${created.dir}: a new project from ${created.templateId}.`;
  // An info note replaces Pi's own "Resumed session" line in place.
  result.ctx.ui.notify(
    [first, ...said.filter((l) => !l.startsWith("Created ") && !l.startsWith("Warning:"))].join(
      "\n",
    ),
    "info",
  );
  for (const w of said.filter((l) => l.startsWith("Warning:"))) result.ctx.ui.notify(w, "warning");
  // The new project's screen is ready under the cover, with this note in place of Pi's.
  cover?.hide();
  return "opened";
}

export function registerNewProject(pi: ExtensionAPI, live?: LiveInfoController): void {
  pi.registerCommand("new-project", {
    description: "Create a Tiny Tapeout project from a template",
    handler: (args, ctx) =>
      handleNewProject(args, ctx, {
        ...(live ? { liveNotices: (c) => live.showNewProjectNotices(c) } : {}),
        onLiveChanged: (redraw) => pi.events.on(LIVE_CHANGED, redraw),
      }),
  });
}
