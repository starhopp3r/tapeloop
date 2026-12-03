/**
 * Runs one step of a long tool run: a program, its full output streamed to a log file, its lines
 * passed to a callback for progress, and cancellation through an AbortSignal.
 *
 * The program runs in its own process group, so cancelling stops everything it started (tt_tool.py
 * starts LibreLane, which starts `docker run`). SIGTERM goes first; SIGKILL follows after a grace
 * period. `docker run` without `-t` forwards SIGTERM to the container, and LibreLane passes `--rm`,
 * so a cancelled harden leaves no container behind in the normal case.
 */
import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync } from "node:fs";
import { dirname } from "node:path";

export interface StepSpec {
  /** What the step does, for progress: "Harden with LibreLane". */
  label: string;
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string | undefined>;
  /** Absolute path of the log file. Output is appended, so steps can share one. */
  log: string;
}

export interface StepResult {
  /** Exit code; 128 + signal number when a signal ended it, 127 when the program is missing. */
  code: number;
  cancelled: boolean;
  log: string;
  /** Lines written to the log by this step (stdout and stderr, in arrival order). */
  lines: number;
  /** The log's line number of this step's first output line, 1-based. */
  firstLine: number;
  /** The last lines of output, for an error message. */
  tail: string[];
}

export interface StepOptions {
  signal?: AbortSignal;
  /** Called for every complete output line, with ANSI codes removed. */
  onLine?: (line: string) => void;
  /** Lines already in the log before this step (for firstLine), when steps share a log. */
  logOffset?: number;
  /** Milliseconds between SIGTERM and SIGKILL on cancel. */
  killGraceMs?: number;
  tailLines?: number;
}

const SIGNALS: Record<string, number> = { SIGHUP: 1, SIGINT: 2, SIGKILL: 9, SIGTERM: 15 };

// biome-ignore lint/suspicious/noControlCharactersInRegex: ANSI escape sequences start with ESC.
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*\u0007/g;

/** Removes terminal colour and cursor codes from a line of tool output. */
export function stripAnsi(text: string): string {
  return text.replace(ANSI, "");
}

/** The shell form of a command, for logs and for the user to run again. */
export function shellQuote(args: readonly string[]): string {
  return args
    .map((a) =>
      a === "" ? "''" : /^[A-Za-z0-9_@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`,
    )
    .join(" ");
}

export function runStep(spec: StepSpec, options: StepOptions = {}): Promise<StepResult> {
  const tailMax = options.tailLines ?? 40;
  const grace = options.killGraceMs ?? 10_000;
  mkdirSync(dirname(spec.log), { recursive: true });
  const out = createWriteStream(spec.log, { flags: "a" });
  out.on("error", () => {
    // Log stream errors must not crash the process with an uncaught 'error' event.
  });
  const firstLine = (options.logOffset ?? 0) + 2; // the header line comes first
  out.write(`$ (cd ${shellQuote([spec.cwd])} && ${shellQuote([spec.command, ...spec.args])})\n`);

  return new Promise((resolve) => {
    let lines = 0;
    const tail: string[] = [];
    // One partial line per stream, so interleaved stdout and stderr never merge.
    const pending = { out: "", err: "" };
    let cancelled = false;
    let killTimer: NodeJS.Timeout | undefined;

    const emit = (raw: string) => {
      // Progress bars rewrite one line with \r; keep only what the line ends as,
      // without letting CRLF (\r\n) wipe the whole line.
      const line = stripAnsi(raw.replace(/\r+$/, "").split("\r").at(-1) ?? "");
      lines++;
      out.write(`${line}\n`);
      tail.push(line);
      if (tail.length > tailMax) tail.shift();
      options.onLine?.(line);
    };
    const onData = (stream: "out" | "err") => (chunk: Buffer) => {
      pending[stream] += chunk.toString("utf8");
      let nl = pending[stream].indexOf("\n");
      while (nl !== -1) {
        emit(pending[stream].slice(0, nl));
        pending[stream] = pending[stream].slice(nl + 1);
        nl = pending[stream].indexOf("\n");
      }
    };

    if (options.signal?.aborted) {
      out.end(`TapeLoop: cancelled before start\n`, () =>
        resolve({ code: 130, cancelled: true, log: spec.log, lines: 0, firstLine, tail }),
      );
      return;
    }

    const child = spawn(spec.command, spec.args, {
      cwd: spec.cwd,
      env: spec.env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
    });
    child.stdout.on("data", onData("out"));
    child.stderr.on("data", onData("err"));

    const killGroup = (sig: NodeJS.Signals) => {
      if (child.pid === undefined) return;
      try {
        if (process.platform === "win32") child.kill(sig);
        else process.kill(-child.pid, sig);
      } catch {
        // Already gone.
      }
    };
    const onAbort = () => {
      cancelled = true;
      out.write(`TapeLoop: cancelled; sending SIGTERM\n`);
      killGroup("SIGTERM");
      killTimer = setTimeout(() => killGroup("SIGKILL"), grace);
      killTimer.unref();
    };
    options.signal?.addEventListener("abort", onAbort, { once: true });

    let done = false;
    const finish = (code: number) => {
      if (done) return;
      done = true;
      for (const stream of ["out", "err"] as const)
        if (pending[stream] !== "") emit(pending[stream]);
      if (killTimer) clearTimeout(killTimer);
      options.signal?.removeEventListener("abort", onAbort);
      out.end(`TapeLoop: exit ${code}${cancelled ? " (cancelled)" : ""}\n`, () =>
        resolve({ code, cancelled, log: spec.log, lines, firstLine, tail }),
      );
    };
    child.on("error", (err: NodeJS.ErrnoException) => {
      emit(err.code === "ENOENT" ? `${spec.command}: command not found` : err.message);
      finish(err.code === "ENOENT" ? 127 : 1);
    });
    child.on("close", (code, sig) => {
      finish(code ?? (sig ? 128 + (SIGNALS[sig] ?? 0) : 1));
    });
  });
}
