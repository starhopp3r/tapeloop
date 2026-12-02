// Running one sub-agent: a TapeLoop process in JSON print mode (ADR 0009), adapted from Pi's
// examples/extensions/subagent (MIT). Its JSON events give the progress the user sees (the last
// tool call, turns, tokens) and its final report.
import { type ChildProcess, spawn } from "node:child_process";
import { createWriteStream, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Role } from "./roles.ts";
import type { WorkingCopy } from "./worktrees.ts";

export interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cost: number;
  turns: number;
}

export type TaskStatus = "pending" | "running" | "done" | "failed" | "cancelled";

export interface TaskState {
  n: number;
  role: string;
  title: string;
  status: TaskStatus;
  cwd: string;
  workingCopy?: WorkingCopy;
  pid?: number;
  startedAt?: number;
  endedAt?: number;
  /** The tool call in progress, or the last one with a short result. */
  lastTool?: string;
  usage: Usage;
  model?: string;
  /** The last assistant text: the report. */
  output: string;
  /**
   * Every assistant text, in order. A researcher writes what it verified as it goes, so a track that
   * is cancelled or stopped still returns its findings (ADR 0014).
   */
  notes?: string[];
  error?: string;
  stderr: string;
  /** Where its JSON events were saved, project-relative. */
  log?: string;
}

export function emptyUsage(): Usage {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, turns: 0 };
}

export interface ArgsOptions {
  bin: string;
  role: Role;
  model?: string | undefined;
  thinking?: string | undefined;
  /** Guard actions granted to this sub-agent: at most git-commit (ADR 0009). */
  allow: readonly string[];
  task: string;
}

/** The TapeLoop command line for a sub-agent, after process.execPath. */
export function buildArgs(o: ArgsOptions): string[] {
  return [
    o.bin,
    "--mode",
    "json",
    "-p",
    "--no-session",
    "--tools",
    o.role.tools.join(","),
    ...(o.model ? ["--model", o.model] : []),
    ...(o.thinking ? ["--thinking", o.thinking] : []),
    ...(o.allow.length > 0 ? ["--tapeloop-allow", o.allow.join(",")] : []),
    "--append-system-prompt",
    o.role.prompt,
    o.task,
  ];
}

function oneLine(text: string, max = 80): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((c) => c && typeof c === "object" && (c as { type?: string }).type === "text")
    .map((c) => String((c as { text?: unknown }).text ?? ""))
    .join("\n");
}

/** A tool call in a few words: `$ make -B`, `edit src/pwm.v`, `tt_test`. */
export function describeCall(name: string, args: Record<string, unknown> = {}): string {
  if (name === "bash") return `$ ${oneLine(String(args.command ?? ""), 60)}`;
  const path = args.path ?? args.file_path;
  if (typeof path === "string") return `${name} ${path}`;
  return name;
}

/** Applies one JSON event to the task's state; true when something shown changed. */
export function applyEvent(state: TaskState, event: Record<string, unknown>): boolean {
  switch (event.type) {
    case "tool_execution_start":
      state.lastTool = `${describeCall(String(event.toolName), (event.args ?? {}) as Record<string, unknown>)} …`;
      return true;
    case "tool_execution_end": {
      const result = event.result as { content?: unknown } | undefined;
      const first =
        textOf(result?.content)
          .split("\n")
          .find((l) => l.trim()) ?? "";
      state.lastTool = `${String(event.toolName)}${event.isError ? " (error)" : ""}: ${oneLine(first, 70)}`;
      return true;
    }
    case "message_end": {
      const m = event.message as Record<string, unknown> | undefined;
      if (m?.role !== "assistant") return false;
      const u = (m.usage ?? {}) as Record<string, unknown>;
      const num = (v: unknown) => (typeof v === "number" ? v : 0);
      state.usage.turns++;
      state.usage.input += num(u.input);
      state.usage.output += num(u.output);
      state.usage.cacheRead += num(u.cacheRead);
      state.usage.cacheWrite += num(u.cacheWrite);
      state.usage.cost += num((u.cost as Record<string, unknown> | undefined)?.total);
      if (typeof m.model === "string") state.model ??= m.model;
      const text = textOf(m.content);
      if (text.trim()) {
        state.output = text;
        state.notes ??= [];
        state.notes.push(text);
        if (state.notes.length > 40) state.notes.shift();
      }
      if (m.stopReason === "error" && typeof m.errorMessage === "string") {
        state.error = m.errorMessage;
      }
      return true;
    }
    default:
      return false;
  }
}

export interface RunOptions {
  /** Arguments after process.execPath (buildArgs). */
  args: string[];
  env: NodeJS.ProcessEnv;
  signal?: AbortSignal | undefined;
  /** Absolute path to save the JSON events to. */
  logPath?: string;
  onChange: () => void;
  /** Called with a function that cancels this sub-agent, while it runs. */
  onStart?: (cancel: () => void, child: ChildProcess) => void;
  spawnFn?: typeof spawn;
  /** Grace before SIGKILL after SIGTERM. Default 5 s, as in Pi's example. */
  killAfterMs?: number;
}

/** Runs the sub-agent to its end, updating `state`. Never rejects. */
export function runTask(state: TaskState, o: RunOptions): Promise<void> {
  if (o.signal?.aborted) {
    state.status = "cancelled";
    state.error = "Cancelled before it started.";
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let child: ChildProcess;
    let cancelled = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    let buffer = "";
    let log: ReturnType<typeof createWriteStream> | undefined;
    if (o.logPath) {
      try {
        mkdirSync(dirname(o.logPath), { recursive: true });
        log = createWriteStream(o.logPath);
        log.on("error", () => {
          log = undefined;
        });
      } catch (err) {
        state.status = "failed";
        state.error = `Could not open the sub-agent log: ${err instanceof Error ? err.message : String(err)}`;
        o.onChange();
        resolve();
        return;
      }
    }
    const cancel = () => {
      if (cancelled || child.exitCode !== null || child.signalCode !== null) return;
      cancelled = true;
      child.kill("SIGTERM");
      killTimer = setTimeout(() => child.kill("SIGKILL"), o.killAfterMs ?? 5_000);
    };
    const line = (raw: string) => {
      const text = raw.replace(/\r$/, "");
      if (!text.trim()) return;
      log?.write(`${text}\n`);
      try {
        if (applyEvent(state, JSON.parse(text) as Record<string, unknown>)) o.onChange();
      } catch {
        // Not a JSON record: Pi keeps stdout for JSONL, so ignore it.
      }
    };
    try {
      child = (o.spawnFn ?? spawn)(process.execPath, o.args, {
        cwd: state.cwd,
        env: o.env,
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (err) {
      state.status = "failed";
      state.error = `Could not start the sub-agent: ${err instanceof Error ? err.message : String(err)}`;
      log?.end();
      resolve();
      return;
    }
    state.status = "running";
    state.startedAt = Date.now();
    if (child.pid !== undefined) state.pid = child.pid;
    o.onStart?.(cancel, child);
    o.onChange();
    child.stdout?.on("data", (d: Buffer) => {
      buffer += d.toString("utf8");
      const parts = buffer.split("\n");
      buffer = parts.pop() ?? "";
      for (const p of parts) line(p);
    });
    child.stderr?.on("data", (d: Buffer) => {
      state.stderr = (state.stderr + d.toString("utf8")).slice(-8_000);
    });
    const abort = () => cancel();
    o.signal?.addEventListener("abort", abort, { once: true });
    let settled = false;
    const finish = (code: number | null, sig: NodeJS.Signals | null, error?: Error) => {
      if (settled) return;
      settled = true;
      if (buffer.trim()) line(buffer);
      if (killTimer) clearTimeout(killTimer);
      o.signal?.removeEventListener("abort", abort);
      log?.end();
      state.endedAt = Date.now();
      if (cancelled) {
        state.status = "cancelled";
        state.error ??= "Cancelled.";
      } else if (error) {
        state.status = "failed";
        state.error = `Could not start the sub-agent: ${error.message}`;
      } else if (code !== 0 || sig) {
        state.status = "failed";
        state.error ??= sig ? `Ended by signal ${sig}.` : `Exited with code ${code}.`;
      } else if (state.error) {
        state.status = "failed";
      } else {
        state.status = "done";
      }
      o.onChange();
      resolve();
    };
    child.on("close", (code, sig) => finish(code, sig));
    child.on("error", (err) => finish(null, null, err));
  });
}

/** Runs `fn` over `items` with at most `limit` running at once, keeping order in the result. */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i] as T, i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

/**
 * "3 turns · 12k in + 40k cached · 2.1k out · $0.0420", or "" before the first turn. Cached input
 * is the context re-sent each turn and read from the provider's cache, billed apart from new input.
 */
export function usageLine(u: Usage): string {
  if (u.turns === 0) return "";
  const parts = [
    `${u.turns} turn${u.turns === 1 ? "" : "s"}`,
    `${formatTokens(u.input)} in${u.cacheRead > 0 ? ` + ${formatTokens(u.cacheRead)} cached` : ""}`,
    `${formatTokens(u.output)} out`,
  ];
  if (u.cost > 0) parts.push(`$${u.cost.toFixed(4)}`);
  return parts.join(" · ");
}
