import { spawn } from "node:child_process";
import { childEnv } from "../guard/env.js";

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface RunOptions {
  /**
   * Where the program runs. Required: after /new-project opens a project the process's own
   * directory is still where TapeLoop started, so a program must be told where to run (the
   * session's project, or another absolute directory).
   */
  cwd: string;
  /** Replaces the environment (git and gh prompts stay off). */
  env?: Record<string, string | undefined>;
  /** Kills the program after this many milliseconds; the result's code is then 124. */
  timeoutMs?: number;
  /** Cancels the program when aborted; the result's code is then 130. */
  signal?: AbortSignal;
}

/** Runs a program without a shell. Tests replace it to fake git and gh. */
export type Runner = (command: string, args: string[], options: RunOptions) => Promise<RunResult>;

/**
 * The default runner. Git and gh never prompt: a missing credential fails the command instead of
 * waiting on a terminal the user cannot see.
 */
export const defaultRunner: Runner = (command, args, options) =>
  new Promise((resolve) => {
    if (options.signal?.aborted) {
      resolve({ code: 130, stdout: "", stderr: `${command}: cancelled` });
      return;
    }
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: {
        ...childEnv(options.env ?? process.env),
        GIT_TERMINAL_PROMPT: "0",
        GH_PROMPT_DISABLED: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let timedOut = false;
    let aborted = false;
    const onAbort = () => {
      aborted = true;
      child.kill("SIGKILL");
    };
    options.signal?.addEventListener("abort", onAbort, { once: true });
    const timer =
      options.timeoutMs === undefined
        ? undefined
        : setTimeout(() => {
            timedOut = true;
            child.kill("SIGKILL");
          }, options.timeoutMs);
    timer?.unref();
    const cleanup = () => {
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
    };
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d: Buffer) => {
      stdout += d.toString();
    });
    child.stderr.on("data", (d: Buffer) => {
      stderr += d.toString();
    });
    child.on("error", (err: NodeJS.ErrnoException) => {
      cleanup();
      const missing = err.code === "ENOENT";
      resolve({
        code: missing ? 127 : 1,
        stdout,
        stderr: missing ? `${command}: command not found` : err.message,
      });
    });
    child.on("close", (code, signal) => {
      cleanup();
      if (aborted) {
        resolve({ code: 130, stdout, stderr: `${stderr}${command}: cancelled` });
        return;
      }
      if (timedOut) {
        resolve({ code: 124, stdout, stderr: `${stderr}${command}: timed out` });
        return;
      }
      resolve({ code: code ?? (signal ? 128 : 1), stdout, stderr });
    });
  });

/** A runner bound to one directory: a call runs there unless it names another `cwd`. */
export type BoundRunner = (
  command: string,
  args: string[],
  options?: Partial<RunOptions>,
) => Promise<RunResult>;

/** `run` bound to `cwd`, for code that runs many programs in one directory (the doctor). */
export function runIn(run: Runner, cwd: string): BoundRunner {
  return (command, args, options = {}) =>
    run(command, args, { ...options, cwd: options.cwd ?? cwd });
}
