import { spawn } from "node:child_process";

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface RunOptions {
  cwd?: string;
}

/** Runs a program without a shell. Tests replace it to fake git and gh. */
export type Runner = (command: string, args: string[], options?: RunOptions) => Promise<RunResult>;

/**
 * The default runner. Git and gh never prompt: a missing credential fails the command instead of
 * waiting on a terminal the user cannot see.
 */
export const defaultRunner: Runner = (command, args, options = {}) =>
  new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GH_PROMPT_DISABLED: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d: Buffer) => {
      stdout += d.toString();
    });
    child.stderr.on("data", (d: Buffer) => {
      stderr += d.toString();
    });
    child.on("error", (err: NodeJS.ErrnoException) => {
      const missing = err.code === "ENOENT";
      resolve({
        code: missing ? 127 : 1,
        stdout,
        stderr: missing ? `${command}: command not found` : err.message,
      });
    });
    child.on("close", (code, signal) => {
      resolve({ code: code ?? (signal ? 128 : 1), stdout, stderr });
    });
  });
