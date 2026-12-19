/**
 * The launcher sets PI_SKIP_VERSION_CHECK for Pi itself (ADR 0001). Pi reads them
 * while it runs, so they stay in TapeLoop's own environment, but the processes the agent starts
 * get the values the user had before TapeLoop started: a `pi` the agent runs is the user's own Pi
 * and should behave as the user set it up. This is the same reasoning that keeps PI_PACKAGE_DIR
 * out of child processes.
 *
 * The launcher records the user's values here, in the process, rather than in another
 * environment variable that would itself leak.
 */

/** Variables the launcher sets for Pi that child processes should not inherit. */
export const LAUNCH_ENV_VARS = ["PI_SKIP_VERSION_CHECK"] as const;

/**
 * Secrets no child process inherits: the agent's shell and every tool TapeLoop runs (ADR 0014). The
 * launcher already takes FIRECRAWL_API_KEY out of the process's environment (takeEnvKey); this is
 * the second line, for the pack run without it. The key is read in-process by tt_web_search and
 * tt_web_read; a researcher sub-agent gets one from the environment back explicitly
 * (agents/index.ts), so a command the model writes can never print it.
 */
export const SECRET_ENV_VARS = ["FIRECRAWL_API_KEY"] as const;

const KEY = Symbol.for("tapeloop.launch-env");

type Originals = Partial<Record<(typeof LAUNCH_ENV_VARS)[number], string | undefined>>;

function store(): { originals?: Originals } {
  const g = globalThis as unknown as Record<symbol, { originals?: Originals } | undefined>;
  g[KEY] ??= {};
  return g[KEY] as { originals?: Originals };
}

/** Records the user's values before the launcher overrides them. Call once, first. */
export function recordLaunchEnv(env: Record<string, string | undefined>): void {
  const s = store();
  if (s.originals) return;
  const originals: Originals = {};
  for (const name of LAUNCH_ENV_VARS) originals[name] = env[name];
  s.originals = originals;
}

/** Whether the launcher recorded the user's values (false when the pack runs without it). */
export function launchEnvRecorded(): boolean {
  return store().originals !== undefined;
}

/**
 * The environment for a child process: the launcher's values replaced by the user's own, or
 * removed when the user had none, and the secrets removed. Without a record (the pack loaded by
 * plain Pi) only the secrets are removed.
 */
export function childEnv<E extends Record<string, string | undefined>>(env: E): E {
  const originals = store().originals;
  const out: Record<string, string | undefined> = { ...env };
  const secretUpper = new Set(SECRET_ENV_VARS.map((n) => n.toUpperCase()));
  for (const key of Object.keys(out)) {
    if (secretUpper.has(key.toUpperCase())) delete out[key];
  }
  if (!originals) return out as E;
  for (const name of LAUNCH_ENV_VARS) {
    const value = originals[name];
    if (value === undefined) delete out[name];
    else out[name] = value;
  }
  return out as E;
}

/** Forgets the record. For tests. */
export function resetLaunchEnv(): void {
  delete store().originals;
}
