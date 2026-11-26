import {
  type CreateDeps,
  createdSummary,
  createProject,
  type GithubUser,
  githubUserWithin,
  joinArgs,
  loadTemplates,
  missingFlags,
  newUsage,
  ProjectError,
  parseNewArgs,
  requestFromArgs,
  sessionGithubUser,
  type Template,
  topModuleSuggestion,
} from "@tapeloop/shared";

/** How long a run that prints and exits waits for the GitHub username before going without. */
export const USER_WAIT_MS = 3000;

export interface NewEnv {
  cwd: string;
  /** True when stdin and stdout are terminals, so the wizard can ask questions. */
  interactive: boolean;
  out: (line: string) => void;
  err: (line: string) => void;
  /** Starts Pi's TUI with these arguments (after the pack's -e). */
  launch: (piArgs: string[]) => Promise<void>;
  templates?: Template[];
  deps?: CreateDeps;
  /** The GitHub username lookup (github-user.ts); tests replace it. */
  githubUser?: (cwd: string) => Promise<GithubUser | undefined>;
}

/**
 * `tapeloop new [dir]`. With every required flag it creates the project directly, without Pi.
 * Otherwise, in a terminal, it opens Pi's TUI on the `/new-project` wizard, which asks for the
 * rest and exits when done. Without a terminal it lists what is missing.
 */
export async function runNew(argv: string[], env: NewEnv): Promise<number> {
  const templates = env.templates ?? loadTemplates();
  const usage = newUsage(
    templates.map((t) => t.id),
    templates,
  );
  const { args, errors } = parseNewArgs(argv);
  if (args.help) {
    env.out(usage);
    return 0;
  }
  if (errors.length > 0 || args.exitWhenDone) {
    for (const e of errors) env.err(`tapeloop new: ${e}`);
    if (args.exitWhenDone) env.err("tapeloop new: --exit-when-done is internal to /new-project.");
    env.err("Run `tapeloop new --help` for usage.");
    return 2;
  }

  const missing = missingFlags(args);
  if (missing.length > 0) {
    if (env.interactive) {
      // --no-session: the wizard needs no saved conversation.
      await env.launch([
        "--no-session",
        `/new-project ${joinArgs([...argv, "--exit-when-done"])}`.trimEnd(),
      ]);
      return 0;
    }
    // The top module the form would suggest, when one can be built: worth a short wait.
    const user =
      args.topModule === undefined && args.title !== undefined
        ? await githubUserWithin((env.githubUser ?? sessionGithubUser)(env.cwd), USER_WAIT_MS)
        : undefined;
    env.err(
      `tapeloop new: missing ${missing.join(", ")}. Run it in a terminal to be asked, or pass them as flags.${topModuleSuggestion(args, user?.login)}`,
    );
    env.err(usage);
    return 2;
  }

  const { request, errors: requestErrors } = requestFromArgs(args, templates, env.cwd);
  if (!request) {
    for (const e of requestErrors) env.err(`tapeloop new: ${e}`);
    return 2;
  }
  try {
    const created = await createProject(request, { ...env.deps, log: env.deps?.log ?? env.out });
    for (const line of createdSummary(created, env.cwd)) env.out(line);
    return 0;
  } catch (err) {
    if (err instanceof ProjectError) {
      env.err(`tapeloop new: ${err.message}`);
      return 1;
    }
    throw err;
  }
}
