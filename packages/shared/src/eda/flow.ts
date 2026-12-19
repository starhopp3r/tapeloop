/**
 * Shared machinery for TapeLoop's tool runs: the context a run gets, how steps are run and logged,
 * and the result every tool returns. The digital (digital.ts) and analog (analog.ts) tools build on
 * it. Nothing here imports Pi; the eda extension adapts it to Pi's tool API.
 */
import { join } from "node:path";
import type { Template } from "../templates.js";
import type { AnalogRunner, ContainerTool } from "./analog-container.js";
import {
  runStep,
  type StepOptions,
  type StepResult,
  type StepSpec,
  shellQuote,
} from "./process.js";
import { projectPath, type RunDir } from "./runs.js";
import type { Simulator } from "./sim.js";
import type { ToolEnv } from "./toolenv.js";

export type StepRunner = (spec: StepSpec, options?: StepOptions) => Promise<StepResult>;

export interface ToolContext {
  root: string;
  template: Template;
  env: ToolEnv;
  run: RunDir;
  signal?: AbortSignal;
  /** Short progress text, throttled by the caller. */
  progress?: (text: string) => void;
  /** Replaced in tests. */
  exec?: StepRunner;
  /** Where cocotb tests run (eda/sim.ts). Local when omitted. */
  simulator?: Simulator;
  /** Where Magic, netgen and ngspice run (eda/analog-container.ts). Local when omitted. */
  analog?: Partial<Record<ContainerTool, AnalogRunner>>;
  now?: () => Date;
}

/** Where a summary item points: a project-relative log path and a 1-based line. */
export interface Cite {
  path: string;
  line: number;
}

export interface CitedMessage {
  message: string;
  count?: number;
  at?: Cite;
  /**
   * The lines the tool printed right after the message, where it names what the message is about
   * (the nets of "found 2 floating nets"). Only for LibreLane flow warnings cited in a step log.
   */
  details?: string[];
}

export interface StepRecord {
  label: string;
  command: string;
  exitCode: number;
  log: string;
}

/** What every tool returns. `summary` is the structured part the model sees as JSON. */
export interface ToolResult<S = unknown> {
  tool: string;
  passed: boolean;
  cancelled: boolean;
  /** One line for stage evidence and the UI. */
  headline: string;
  /** The main command, as the user could run it again from the project root. */
  command: string;
  /** Project-relative path of the main log. */
  log: string;
  exitCode: number;
  steps: StepRecord[];
  summary: S;
  /**
   * The run finished but nothing judged it (an analog simulation with no declared limits): recorded
   * as "ran, not judged", which never passes a stage and is not a failure.
   */
  unjudged?: boolean;
  /**
   * The run never exercised the design: it was refused because a precondition was not met (a
   * gate-level test with no netlist, DRC with no layout). Cancelled runs and runs whose container
   * runtime went away are found by the tool runner. A void run is not recorded as evidence.
   */
  void?: "precondition";
}

/**
 * Lines a run's log ends with when the container runtime went away under it: the client lost the
 * daemon, or the daemon was not there. Named for what they say, not for any one Docker product.
 */
const RUNTIME_LOST = [
  /Cannot connect to the Docker daemon/i,
  /Error waiting for container/i,
  /error during connect/i,
  /Is the docker daemon running\?/i,
  /docker\.sock.*(connection refused|no such file or directory)/i,
  /the client connection is closing/i,
];

/** The 1-based line, in the last 80 of a log, that says the container runtime went away. */
export function runtimeLostLine(log: string): { line: number; text: string } | undefined {
  const lines = log.split("\n");
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - 80); i--) {
    const text = lines[i] ?? "";
    if (RUNTIME_LOST.some((re) => re.test(text))) return { line: i + 1, text: text.trim() };
  }
  return undefined;
}

export function cite(path: string, line: number): Cite {
  return { path, line };
}

/** Runs one step of a tool, logging to `<run>/<NN>-<name>.log`. */
export async function step(
  ctx: ToolContext,
  steps: StepRecord[],
  name: string,
  label: string,
  argv: string[],
  options: {
    cwd?: string;
    env?: Record<string, string | undefined>;
    onLine?: (line: string) => void;
  } = {},
): Promise<StepResult> {
  const exec = ctx.exec ?? runStep;
  const log = join(ctx.run.dir, `${String(steps.length + 1).padStart(2, "0")}-${name}.log`);
  ctx.progress?.(label);
  const [command, ...args] = argv as [string, ...string[]];
  const res = await exec(
    { label, command, args, cwd: options.cwd ?? ctx.root, env: options.env ?? ctx.env.env, log },
    {
      ...(ctx.signal ? { signal: ctx.signal } : {}),
      ...(options.onLine ? { onLine: options.onLine } : {}),
    },
  );
  steps.push({
    label,
    command: displayCommand(ctx, argv, options.cwd),
    exitCode: res.code,
    log: projectPath(ctx.root, res.log),
  });
  return res;
}

/** A command as the user would type it in the project: paths shortened, python named as such. */
export function displayCommand(ctx: ToolContext, argv: readonly string[], cwd?: string): string {
  // A container command line keeps its paths: `-w` and the command inside need them absolute.
  const container = argv[0] === "docker";
  const stripRoot = (p: string) =>
    p.startsWith(`${ctx.root}/`) || p.startsWith(`${ctx.root}\\`)
      ? p.slice(ctx.root.length + 1).replace(/\\/g, "/")
      : p;
  const shown = argv.map((a, i) => {
    if (i === 0 && a === ctx.env.python) return "python";
    if (!container) return stripRoot(a);
    return a;
  });
  const cmd = shellQuote(shown);
  if (cwd && cwd !== ctx.root) {
    const rel = stripRoot(cwd);
    return `(cd ${shellQuote([rel])} && ${cmd})`;
  }
  return cmd;
}

/** A failed or cancelled step's result, with the tail of its log cited. */
export function stepFailure(ctx: ToolContext, res: StepResult, label: string): CitedMessage {
  const rel = projectPath(ctx.root, res.log);
  if (res.cancelled)
    return {
      message: `${label}: cancelled`,
      at: cite(rel, res.firstLine + Math.max(res.lines - 1, 0)),
    };
  if (res.code === 127)
    return { message: `${label}: command not found`, at: cite(rel, res.firstLine) };
  const last = [...res.tail].reverse().find((l) => l.trim() !== "");
  return {
    message: `${label} exited with ${res.code}${last ? `: ${last.trim().slice(0, 200)}` : ""}`,
    at: cite(rel, res.firstLine + Math.max(res.lines - 1, 0)),
  };
}

export type ThrottledFn = ((text: string) => void) & { cancel(): void };

/** Throttles progress so the UI is not flooded by tools that print thousands of lines. */
export function throttle(fn: (text: string) => void, ms = 500): ThrottledFn {
  let last = 0;
  let pending: string | undefined;
  let timer: NodeJS.Timeout | undefined;
  const emit = ((text: string) => {
    const now = Date.now();
    if (now - last >= ms) {
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
      pending = undefined;
      last = now;
      fn(text);
      return;
    }
    pending = text;
    if (!timer) {
      timer = setTimeout(
        () => {
          timer = undefined;
          last = Date.now();
          if (pending !== undefined) fn(pending);
          pending = undefined;
        },
        ms - (now - last),
      );
      timer.unref();
    }
  }) as ThrottledFn;
  emit.cancel = () => {
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }
    pending = undefined;
  };
  return emit;
}
