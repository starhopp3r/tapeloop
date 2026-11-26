// /new-project: choose a template and create a project. `tapeloop new` opens the TUI on this
// command when flags are missing. Pi's built-in /new starts a new session, and in the TUI a bare
// "/new" always reaches it, so TapeLoop's command has its own name.
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import {
  commitAuthors,
  createdSummary,
  createProject,
  loadTemplates,
  missingFlags,
  type NewArgs,
  newUsage,
  ProjectError,
  ProjectForm,
  type ProjectRequest,
  PUSH_COMMAND,
  parseNewArgs,
  pushProject,
  type Runner,
  requestFromArgs,
  runWizard,
  shuttleBadge,
  splitArgs,
  type Template,
  type WizardUI,
} from "@tapeloop/shared";
import { confirmDialog, inputDialog, selectDialog } from "../ui/dialogs.ts";
import { live } from "../ui/exit.ts";
import { formNeed, projectFormComponent } from "../ui/project-form.ts";
import { chooserFrame } from "../ui/template-chooser.ts";

const STATUS_KEY = "tapeloop-new";

/** The option text ctx.ui.select shows for a template outside the TUI. */
export function templateOption(t: Template): string {
  return `${t.id}: ${t.label} (PDK ${t.pin.pdk}, ${t.kind}; shuttle ${t.pin.shuttle} ${shuttleBadge(t.pin.shuttleStatus)}). ${t.summary}`;
}

/** ctx.ui adapted to the dialog wizard, which RPC mode uses: one dialog per question. */
export function wizardUI(ctx: ExtensionCommandContext): WizardUI {
  return {
    async chooseTemplate(templates) {
      const options = templates.map(templateOption);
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
}

/**
 * The TUI's form: one overlay panel for every step, open until the user creates or cancels
 * (ADR 0006, Amendments, 2026-11-26). Same steps and validation as the dialog wizard.
 */
async function formRequest(
  ctx: ExtensionCommandContext,
  templates: Template[],
  args: NewArgs,
): Promise<ProjectRequest | undefined> {
  const form = new ProjectForm(templates, args, { cwd: ctx.cwd });
  return ctx.ui.custom<ProjectRequest | undefined>(
    (tui, theme, keybindings, done) =>
      live(
        projectFormComponent(form, theme, keybindings, done, () => tui.requestRender(), {
          rows: () => tui.terminal.rows ?? 30,
          frame: chooserFrame(),
        }),
      ),
    {
      overlay: true,
      overlayOptions: {
        anchor: "center",
        width: "80%",
        // Wide enough for a template card plus the panel's padding, when the terminal is.
        minWidth: formNeed(form) + 4,
        maxHeight: "90%",
      },
      blocked: { kind: "question", message: "New project" },
    },
  );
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

  let request: Awaited<ReturnType<typeof runWizard>>;
  if (ctx.mode === "tui") {
    request = await formRequest(ctx, templates, args);
  } else if (ctx.hasUI) {
    request = await runWizard(wizardUI(ctx), templates, args, ctx.cwd);
  } else {
    const missing = missingFlags(args);
    if (missing.length > 0) {
      report(
        `/new-project cannot ask questions in ${ctx.mode} mode. Missing ${missing.join(", ")}.`,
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
      log: (line) => (ctx.hasUI ? ctx.ui.setStatus(STATUS_KEY, line) : undefined),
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
      const push = await confirmDialog(
        ctx,
        "Push the first commit?",
        `${what} This runs ${PUSH_COMMAND} in ${created.dir}.${authorLine}`,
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
    // In a session that goes on, it stays where it started: say how to work on the project.
    const inSession = ctx.hasUI && !args.exitWhenDone;
    for (const line of createdSummary(created, ctx.cwd, pushed, inSession)) {
      report(line, line.startsWith("Warning:") ? "warning" : "info");
    }
  } catch (err) {
    if (ctx.hasUI) ctx.ui.setStatus(STATUS_KEY, undefined);
    report(
      err instanceof ProjectError ? err.message : `Creating the project failed: ${String(err)}`,
      "error",
    );
  }
  return finish();
}

export function registerNewProject(pi: ExtensionAPI): void {
  pi.registerCommand("new-project", {
    description: "Create a Tiny Tapeout project from a template",
    handler: (args, ctx) => handleNewProject(args, ctx),
  });
}
