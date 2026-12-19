import { type ChildProcess, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { launchedTemp, TEMP_ENV } from "../../../scripts/test/temp-guard.ts";

export const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
export const LAUNCHER = join(REPO_ROOT, "packages/cli/dist/bin.js");
export const PACK_ROOT = join(REPO_ROOT, "packages/tapeloop-pack");

/**
 * TapeLoop's banner is on screen: its command hints, the last thing it draws, which both the
 * project's and the start screen's hints have. Not the wordmark: in fullscreen mode on Linux, Pi's
 * lines about downloading fd and ripgrep push the banner's top rows off a short screen before they
 * are drawn. (Until 2026-12-04 the tests waited for the subtitle under the wordmark, which is gone;
 * ADR 0006, Amendments.)
 */
export const BANNER_DRAWN = /\/doctor +check the to/;
const FIXTURES = fileURLToPath(new URL("./fixtures/", import.meta.url));
export const FAUX_EXTENSION = join(FIXTURES, "faux-model.ts");
const FETCH_RECORDER = join(FIXTURES, "fetch-recorder.mjs");

/** Arguments that load the offline test model. */
export const FAUX_ARGS = [
  "-e",
  FAUX_EXTENSION,
  "--provider",
  "tapeloop-test-faux",
  "--model",
  "echo",
];

export interface Sandbox {
  root: string;
  home: string;
  cwd: string;
  fetchLog: string;
  testLog: string;
  /** A user's own Pi directory, which TapeLoop must never write to. */
  piDir: string;
  cleanup(): void;
}

/**
 * Where a test's sandbox goes when it must not be inside a temporary directory, which the guard
 * lets the agent write to (/tmp, /var/tmp, $TMPDIR), nor inside a git repository, which the form
 * asks about: the user's cache directory.
 */
export const OUTSIDE_TEMP = join(homedir(), ".cache", "tapeloop-tests");

/**
 * A throwaway HOME with a fake ~/.pi, so a real ~/.pi or ~/.tapeloop is never touched. In the
 * system's temporary directory unless `base` names another.
 */
export function makeSandbox(base: string = tmpdir()): Sandbox {
  mkdirSync(base, { recursive: true });
  const root = mkdtempSync(join(base, "tapeloop-test-"));
  const home = join(root, "home");
  const cwd = join(root, "work");
  const piDir = join(home, ".pi");
  mkdirSync(join(piDir, "agent"), { recursive: true });
  mkdirSync(cwd, { recursive: true });
  writeFileSync(join(piDir, "agent", "settings.json"), '{ "theme": "dark" }\n');
  return {
    root,
    home,
    cwd,
    piDir,
    fetchLog: join(root, "fetch.log"),
    testLog: join(root, "test.log"),
    // Retried, should anything a stopped launcher started still be writing under HOME
    // (sandboxEnv turns off what gh itself writes there).
    cleanup: () => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }),
  };
}

/**
 * A minimal, hermetic environment: none of the developer's keys or PI_* variables leak in. Its
 * temporary folder is the test run's `launched/` (scripts/test/temp-guard.ts), never /tmp: beside the
 * sandboxes, not around them, so the guard still asks before writes to a sandbox's folders.
 */
export function sandboxEnv(
  sb: Sandbox,
  extra: Record<string, string> = {},
): Record<string, string> {
  const winEnv: Record<string, string> = {};
  if (process.platform === "win32") {
    winEnv.USERPROFILE = sb.home;
    for (const k of ["SystemRoot", "COMSPEC", "PATHEXT", "APPDATA", "LOCALAPPDATA", "WINDIR"]) {
      const v = process.env[k];
      if (v) winEnv[k] = v;
    }
  }
  return {
    ...winEnv,
    HOME: sb.home,
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    TERM: "xterm-256color",
    NODE_OPTIONS: `--import=${pathToFileURL(FETCH_RECORDER).href}`,
    TAPELOOP_TEST_FETCH_LOG: sb.fetchLog,
    TAPELOOP_TEST_LOG: sb.testLog,
    // A gh started by the GitHub username lookup can outlive the launcher a test stops. Without
    // these it writes its telemetry device id and update-check state under HOME
    // (~/.local/state/gh), which raced the sandbox's removal on CI (ENOTEMPTY, 2026-11-27).
    GH_TELEMETRY: "0",
    GH_NO_UPDATE_NOTIFIER: "1",
    ...Object.fromEntries(TEMP_ENV.map((k) => [k, launchedTemp()])),
    ...extra,
  };
}

export function readLines(file: string): string[] {
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
}

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Runs the launcher with stdin closed and waits for it to exit. */
export function runLauncher(
  sb: Sandbox,
  args: string[],
  extraEnv: Record<string, string> = {},
  launcher: string = LAUNCHER,
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [launcher, ...args], {
      cwd: sb.cwd,
      env: sandboxEnv(sb, extraEnv),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => {
      stdout += d;
    });
    child.stderr.on("data", (d) => {
      stderr += d;
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

/** Snapshot of every file under a directory: path, size, mtime and content hash. */
export function snapshotTree(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      const st = statSync(p);
      if (st.isDirectory()) {
        out[`${p}/`] = String(st.mtimeMs);
        walk(p);
      } else {
        const hash = createHash("sha256").update(readFileSync(p)).digest("hex");
        out[p] = `${st.size}:${st.mtimeMs}:${hash}`;
      }
    }
  };
  if (existsSync(dir)) walk(dir);
  return out;
}

export function listFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(p);
    }
  };
  if (existsSync(dir)) walk(dir);
  return out;
}

/** Drives `--mode rpc`: one JSON object per line in each direction. */
export class RpcSession {
  readonly messages: Record<string, unknown>[] = [];
  private buffer = "";
  private readonly child: ChildProcess;
  private waiters: (() => void)[] = [];

  constructor(sb: Sandbox, args: string[]) {
    this.child = spawn(process.execPath, [LAUNCHER, ...args, "--mode", "rpc"], {
      cwd: sb.cwd,
      env: sandboxEnv(sb),
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.child.stdout?.on("data", (d: Buffer) => {
      this.buffer += d.toString();
      let i = this.buffer.indexOf("\n");
      while (i >= 0) {
        const line = this.buffer.slice(0, i);
        this.buffer = this.buffer.slice(i + 1);
        try {
          this.messages.push(JSON.parse(line) as Record<string, unknown>);
        } catch {
          // not a protocol line
        }
        i = this.buffer.indexOf("\n");
      }
      for (const w of this.waiters.splice(0)) w();
    });
  }

  send(command: Record<string, unknown>): void {
    this.child.stdin?.write(`${JSON.stringify(command)}\n`);
  }

  async waitFor(
    predicate: (m: Record<string, unknown>) => boolean,
    timeoutMs = 20_000,
  ): Promise<Record<string, unknown>> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const hit = this.messages.find(predicate);
      if (hit) return hit;
      const left = deadline - Date.now();
      if (left <= 0) throw new Error(`RPC wait timed out; got ${JSON.stringify(this.messages)}`);
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, left);
        this.waiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }

  async close(): Promise<void> {
    if (this.child.exitCode !== null) return;
    const exited = new Promise((resolve) => this.child.on("close", resolve));
    this.child.stdin?.end();
    this.child.kill();
    await exited;
  }
}
