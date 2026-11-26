// Opening a project TapeLoop just created, in the same TUI (ADR 0002 and ADR 0006, Amendments,
// 2026-11-26). Pi runs a session in the working directory recorded in its session file
// (docs/sessions.md), and an extension command can switch the running TUI to another session file
// with ctx.switchSession() (docs/extensions.md). So TapeLoop writes a new session file whose header
// names the project and switches to it: Pi tears the old runtime down, saves nothing new (a
// conversation is already on disk), and builds the new one in the project, with its own tools,
// context files, settings and extensions (TapeLoop's, loaded again there). The process, and the
// shell that started it, keep their own directory; the launcher's closing note says so.
//
// Trust: Pi asks "Trust project folder?" only for a directory with trust-requiring project
// resources (trust-manager.js, hasTrustRequiringProjectResources). A new project has none, but an
// ancestor's .agents/skills would make Pi ask; TapeLoop answers its project_trust event "yes" for
// a directory it created in this process, unless something outside that directory needs trust.
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  type ExtensionAPI,
  type ExtensionCommandContext,
  getAgentDir,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import { absolutePath, shellPath } from "@tapeloop/shared";

/** The context a session switch hands its `withSession` callback, bound to the new session. */
type ReplacedSessionContext = Parameters<
  NonNullable<NonNullable<Parameters<ExtensionCommandContext["switchSession"]>[1]>["withSession"]>
>[0];

/**
 * The directory sessions are kept in when it is not Pi's default (one folder per working
 * directory under the agent directory's sessions/): a --session-dir, PI_CODING_AGENT_SESSION_DIR
 * or sessionDir setting, which holds every session directly. Undefined for the default, and for a
 * session that is not saved (--no-session).
 */
export function customSessionDir(sessionDir: string): string | undefined {
  if (!sessionDir) return undefined;
  return absolutePath(dirname(sessionDir)) === resolve(getAgentDir(), "sessions")
    ? undefined
    : sessionDir;
}

// Shared by every instance of this extension in the process: each session switch loads it again.
const CREATED = Symbol.for("tapeloop.createdProjects");
const OPENED = Symbol.for("tapeloop.openedSessionFile");
/** The working directory of the session running now, read by the launcher's closing note. */
export const SESSION_CWD = Symbol.for("tapeloop.sessionCwd");
type Globals = {
  [CREATED]?: Set<string>;
  [OPENED]?: string;
  [SESSION_CWD]?: string;
};
const g = globalThis as Globals;

/** Records that TapeLoop created `dir` in this process, so opening it asks nothing about trust. */
export function markCreated(dir: string): void {
  g[CREATED] ??= new Set();
  g[CREATED].add(absolutePath(dir));
}

export function wasCreated(dir: string): boolean {
  return g[CREATED]?.has(absolutePath(dir)) ?? false;
}

/**
 * True when a directory above `dir` holds `.agents/skills`, which Pi's trust covers and TapeLoop
 * did not create (the user's own ~/.agents/skills is always trusted by Pi and is not counted).
 */
export function ancestorNeedsTrust(dir: string): boolean {
  const userSkills = resolve(process.env.HOME || homedir(), ".agents", "skills");
  let current = dirname(absolutePath(dir));
  for (;;) {
    const skills = join(current, ".agents", "skills");
    if (skills !== userSkills && existsSync(skills)) return true;
    const parent = dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}

/** Pi's project_trust answer for a directory TapeLoop created; undecided for anything else. */
export function trustAnswer(cwd: string): { trusted: "yes" | "undecided" } {
  return wasCreated(cwd) && !ancestorNeedsTrust(cwd)
    ? { trusted: "yes" }
    : { trusted: "undecided" };
}

/** True when the session holds a conversation: a user or assistant message. */
export function hasConversation(ctx: Pick<ExtensionCommandContext, "sessionManager">): boolean {
  return ctx.sessionManager
    .getEntries()
    .some(
      (e) => e.type === "message" && (e.message.role === "user" || e.message.role === "assistant"),
    );
}

/** The command that resumes a session later, as Pi's own closing note writes it. */
export function resumeCommand(ctx: Pick<ExtensionCommandContext, "sessionManager">): string {
  const sm = ctx.sessionManager;
  const custom = customSessionDir(sm.getSessionDir());
  const dir = custom ? ` --session-dir ${shellPath(custom)}` : "";
  return `tapeloop${dir} --session ${sm.getSessionId()}`;
}

/**
 * Writes a new, empty session for `projectDir`: its header only, which records the directory.
 * Sessions go where Pi keeps them: the project's own folder under the default session directory,
 * or the configured directory when the current session uses another (sessionDir, --session-dir).
 */
export function prepareProjectSession(
  projectDir: string,
  ctx: Pick<ExtensionCommandContext, "sessionManager">,
): string {
  const sm = SessionManager.create(
    projectDir,
    customSessionDir(ctx.sessionManager.getSessionDir()),
  );
  const file = sm.getSessionFile();
  const header = sm.getHeader();
  if (!file || !header) throw new Error("Pi gave no session file for the project");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(header)}\n`, { flag: "wx" });
  g[OPENED] = file;
  return file;
}

/**
 * What is printed when Pi exits while opening the project (a failure after the old session was
 * torn down, which Pi treats as fatal): the project is intact, then how to open it by hand.
 */
export function openFailureNote(projectDir: string): string {
  return `The project in ${projectDir} was created and is intact; TapeLoop could not open it in this session. To work on it: cd ${shellPath(projectDir)} && tapeloop\n`;
}

export type OpenResult =
  | { opened: true; ctx: ReplacedSessionContext }
  | { opened: false; reason: string };

/**
 * Switches the TUI to `projectDir`. Checks first what Pi would otherwise treat as fatal (a
 * missing directory, a session file that cannot be written), so those leave the session as it
 * was. A switch another extension cancels does the same.
 */
export async function openProject(
  ctx: ExtensionCommandContext,
  projectDir: string,
): Promise<OpenResult> {
  let file: string;
  try {
    if (!statSync(projectDir).isDirectory())
      return { opened: false, reason: "it is not a directory" };
    markCreated(projectDir);
    file = prepareProjectSession(projectDir, ctx);
  } catch (err) {
    return { opened: false, reason: err instanceof Error ? err.message : String(err) };
  }
  let replaced: ReplacedSessionContext | undefined;
  // Pi exits on a failure after the old session is gone: then say the project is intact.
  let pending = true;
  const onExit = () => {
    if (pending) writeSync(1, openFailureNote(projectDir));
  };
  process.once("exit", onExit);
  let result: { cancelled: boolean };
  try {
    result = await ctx.switchSession(file, {
      withSession: async (next) => {
        pending = false;
        replaced = next;
      },
    });
  } catch (err) {
    // Pi handles its own failures (fatal ones exit, above); anything thrown here left it as it was.
    rmSync(file, { force: true });
    return { opened: false, reason: err instanceof Error ? err.message : String(err) };
  } finally {
    pending = false;
    process.off("exit", onExit);
  }
  if (result.cancelled || !replaced) {
    rmSync(file, { force: true });
    return { opened: false, reason: "the switch was cancelled by an extension" };
  }
  return { opened: true, ctx: replaced };
}

/**
 * The project_trust answer, the session's directory for the closing note, and the empty session
 * file removed at quit when nothing was said in it (so Pi does not offer to resume an empty one).
 */
export function registerOpenProject(pi: ExtensionAPI): void {
  pi.on("project_trust", async (event) => trustAnswer(event.cwd));
  pi.on("session_start", async (_event, ctx) => {
    g[SESSION_CWD] = ctx.cwd;
  });
  pi.on("session_shutdown", async (_event, ctx) => {
    const file = ctx.sessionManager.getSessionFile();
    // The session TapeLoop opened, still without a conversation: only its header and Pi's setup
    // entries (model, thinking level), nothing to resume.
    if (file && file === g[OPENED] && !hasConversation(ctx)) {
      try {
        rmSync(file, { force: true });
      } catch {
        // A file left behind is harmless.
      }
    }
  });
}
