// The agent's activity, folded (ADR 0006, Amendments, 2026-11-26). A run of tool calls between the
// agent's own text (shell commands, reads and searches, edits and writes, skill loads, chip tools,
// sub-agents and the rest) is drawn as one dim line of counts:
//
//   + 1 command, 1 edit, 1 read, 4 tools, 1 failed
//
// and the expand key (Pi's app.tools.expand) draws every block as Pi does. Folding only changes
// what is drawn: the session holds everything, and the groups are worked out from its history (the
// branch) plus what is streaming now, so a resumed session, another branch and a resize show the
// same lines.
//
// How it is drawn, with Pi's tool renderer API (docs/extensions.md, registerToolRenderer and
// Custom Rendering): every tool row gets renderers whose renderShell is read on each update. While
// folded it is "self": the first row of a group draws the line, the others draw nothing, and a
// "self" row with nothing to draw takes no rows at all (tool-execution.js, render). Opened, the
// row's own renderers in Pi's default shell, exactly as before. A row starts in the default shell,
// because Pi chooses its container from the first read (in the constructor). The pi-upgrade-gate
// suite checks these.
//
// Never folded: the agent's text and thinking (drawn by Pi's assistant message, which no extension
// renders), questions (the question tool), guard messages (a blocked call's result, and the
// evidence check's messages, which are not tool rows), and a tool that failed as the last thing of
// a run that stopped. These show as before and end a group. A chip tool or sub-agents keep their
// live progress row while they run, and fold into the count when they finish.
import type {
  ExtensionAPI,
  ExtensionContext,
  ToolRenderers,
} from "@earendil-works/pi-coding-agent";
import { type Component, visibleWidth } from "@earendil-works/pi-tui";
import { QUESTION_TOOL } from "./question.ts";

export type Category = "command" | "edit" | "thought" | "read" | "skill" | "tool";
/** The order the line lists them in. */
export const CATEGORY_ORDER: readonly Category[] = [
  "command",
  "edit",
  "thought",
  "read",
  "skill",
  "tool",
];
const NAMES: Record<Category, [string, string]> = {
  command: ["command", "commands"],
  edit: ["edit", "edits"],
  thought: ["thought", "thoughts"],
  read: ["read", "reads"],
  skill: ["skill", "skills"],
  tool: ["tool", "tools"],
};

/** What a tool call counts as. */
export function categoryOf(toolName: string, args: unknown): Category {
  const a = (args ?? {}) as { path?: unknown; file_path?: unknown };
  switch (toolName) {
    case "bash":
      return "command";
    case "read": {
      const path = String(a.path ?? a.file_path ?? "");
      return /(^|[/\\])SKILL\.md$/.test(path) ? "skill" : "read";
    }
    case "grep":
    case "find":
    case "ls":
      return "read";
    case "edit":
    case "write":
      return "edit";
    default:
      return "tool";
  }
}

export type Counts = Partial<Record<Category, number>> & { failed?: number };

/** "1 command, 2 edits, 4 tools" and, apart, ", 1 failed" (empty when nothing failed). */
export function countsText(counts: Counts): { text: string; failed: string } {
  const parts = CATEGORY_ORDER.flatMap((c) => {
    const n = counts[c] ?? 0;
    if (n <= 0) return [];
    const [one, many] = NAMES[c];
    return [`${n} ${n === 1 ? one : many}`];
  });
  return {
    text: parts.join(", "),
    failed: (counts.failed ?? 0) > 0 ? `, ${counts.failed} failed` : "",
  };
}

export interface LineStyle {
  dim(text: string): string;
  warning(text: string): string;
}

/**
 * The folded line: "+ ", the counts, "N failed" in the warning colour, then the hint (only on the
 * session's first line), indented like the agent's text. Exactly one row: cut with "…" when it does
 * not fit, never wrapped.
 */
export function summaryLine(
  counts: Counts,
  width: number,
  style: LineStyle,
  options: { indent?: number; hint?: string } = {},
): string {
  const { text, failed } = countsText(counts);
  const indent = " ".repeat(Math.max(0, options.indent ?? 1));
  const hint = options.hint ? ` · ${options.hint}` : "";
  const room = Math.max(1, width - indent.length);
  const plain = `+ ${text}${failed}${hint}`;
  if (visibleWidth(plain) <= room) {
    return `${indent}${style.dim(`+ ${text}`)}${failed ? style.warning(failed) : ""}${hint ? style.dim(hint) : ""}`;
  }
  // Too long: the hint goes first, then whole counts from the end, marked "…"; a failure is kept
  // when it can be. The counts are ASCII, so their width is their length.
  const keep = failed && failed.length + 6 < room ? failed : "";
  const parts = text.split(", ");
  for (let n = parts.length; n >= 1; n--) {
    const shown = `+ ${parts.slice(0, n).join(", ")}${n < parts.length ? ", …" : ""}`;
    if (shown.length + keep.length <= room)
      return `${indent}${style.dim(shown)}${keep ? style.warning(keep) : ""}`;
  }
  // Not even one count fits: cut it.
  const space = Math.max(1, room - keep.length);
  const head = `+ ${text}`;
  const cut = head.length <= space ? head : `${head.slice(0, space - 1).trimEnd()}…`;
  return `${indent}${style.dim(cut)}${keep ? style.warning(keep) : ""}`;
}

// ---------------------------------------------------------------------------------------------
// Groups, from the session's history and what is streaming now

interface ToolCallPart {
  type: "toolCall";
  id: string;
  name: string;
  arguments?: unknown;
}
interface AssistantLike {
  role: "assistant";
  content: ({ type: string; text?: string; thinking?: string } | ToolCallPart)[];
  stopReason?: string;
}
interface ToolResultLike {
  role: "toolResult";
  toolCallId: string;
  toolName?: string;
  isError?: boolean;
  content?: { type: string; text?: string }[];
  details?: unknown;
}
type EntryLike = { type: string; message?: { role?: string } };

export interface ResultInfo {
  isError: boolean;
  text: string;
  details?: unknown;
}

/** What the extension knows beyond the stored history: the message and tools still running. */
export interface LiveState {
  /** The assistant message being streamed, not yet in the session. */
  assistant?: AssistantLike | undefined;
  /** Results seen at tool_execution_end, before their message is stored. */
  results: Map<string, ResultInfo>;
  /** True between agent_start and agent_end. */
  running: boolean;
  /** Tool calls that streamed a chip tool's progress (details.tool "tt_…"), by id. */
  progressing?: Set<string>;
}

export type Role =
  | { kind: "host"; counts: Counts; first: boolean }
  | { kind: "hidden" }
  | { kind: "shown" };

type Item =
  | { kind: "boundary" }
  | { kind: "shown"; id: string }
  | { kind: "tool"; id: string; name: string; category: Category; result?: ResultInfo };

function textOf(content: { type: string; text?: string }[] | undefined): string {
  return (content ?? [])
    .filter((c) => c.type === "text")
    .map((c) => c.text ?? "")
    .join("\n");
}

/** A guard message in a tool's result (extensions/guard): shown, never folded. */
const GUARD = "TapeLoop guard:";

/** Whether a finished tool counts as failed in its group's line. */
export function failed(name: string, result: ResultInfo | undefined): boolean {
  if (!result) return false;
  // A command that exits non-zero is not a failure worth flagging; one that stops the run is shown.
  if (name === "bash") return false;
  const status = (result.details as { status?: unknown } | undefined)?.status;
  return result.isError || status === "failed";
}

/** The items in drawing order: each assistant message's text and thinking, then its tool rows. */
function items(entries: readonly EntryLike[], live: LiveState): Item[] {
  const liveState = live;
  const results = new Map<string, ResultInfo>(live.results);
  const messages: { role?: string }[] = [];
  for (const e of entries) {
    if (e.type === "message" && e.message) {
      messages.push(e.message);
      if (e.message.role === "toolResult") {
        const r = e.message as ToolResultLike;
        results.set(r.toolCallId, {
          isError: r.isError === true,
          text: textOf(r.content),
          details: r.details,
        });
      }
    } else if (
      e.type === "custom_message" ||
      e.type === "branch_summary" ||
      e.type === "compaction"
    ) {
      messages.push({ role: "boundary" });
    }
  }
  if (live.assistant) messages.push(live.assistant);
  const out: Item[] = [];
  for (const m of messages) {
    if (m.role !== "assistant") {
      if (m.role !== "toolResult") out.push({ kind: "boundary" });
      continue;
    }
    const a = m as AssistantLike;
    const visible = a.content.some(
      (c) =>
        (c.type === "text" && (c as { text?: string }).text?.trim()) ||
        (c.type === "thinking" && (c as { thinking?: string }).thinking?.trim()),
    );
    const stopped = a.stopReason === "aborted" || a.stopReason === "error";
    if (visible || stopped) out.push({ kind: "boundary" });
    for (const c of a.content) {
      if (c.type !== "toolCall") continue;
      const call = c as ToolCallPart;
      const result = results.get(call.id);
      // A chip tool or sub-agents still running keep their live progress on screen until done.
      const live =
        !result &&
        (/^tt_[a-z_]+$/.test(call.name) ||
          call.name === "subagent" ||
          (liveState.progressing?.has(call.id) ?? false));
      if (stopped || live || call.name === QUESTION_TOOL || result?.text.includes(GUARD)) {
        out.push({ kind: "shown", id: call.id });
        continue;
      }
      out.push({
        kind: "tool",
        id: call.id,
        name: call.name,
        category: categoryOf(call.name, call.arguments),
        ...(result ? { result } : {}),
      });
    }
  }
  // A run that stopped on a failed tool: that tool is the error that ended it, and stays shown.
  if (!live.running) {
    for (let i = out.length - 1; i >= 0; i--) {
      const it = out[i] as Item;
      if (it.kind === "boundary") break;
      if (it.kind === "tool" && it.result?.isError) {
        out[i] = { kind: "shown", id: it.id };
        break;
      }
      if (it.kind === "tool") break;
    }
  }
  return out;
}

/** Each tool row's role: the first of a group draws its line, the others nothing. */
export function roles(entries: readonly EntryLike[], live: LiveState): Map<string, Role> {
  const out = new Map<string, Role>();
  let group: { host: string; counts: Counts } | undefined;
  let first = true;
  const close = () => {
    if (group) {
      out.set(group.host, { kind: "host", counts: group.counts, first });
      first = false;
    }
    group = undefined;
  };
  for (const it of items(entries, live)) {
    if (it.kind === "boundary") {
      close();
      continue;
    }
    if (it.kind === "shown") {
      close();
      out.set(it.id, { kind: "shown" });
      continue;
    }
    if (!group) group = { host: it.id, counts: {} };
    else out.set(it.id, { kind: "hidden" });
    group.counts[it.category] = (group.counts[it.category] ?? 0) + 1;
    if (failed(it.name, it.result)) group.counts.failed = (group.counts.failed ?? 0) + 1;
  }
  close();
  return out;
}

// ---------------------------------------------------------------------------------------------
// The renderers

export interface FoldDeps {
  /** "summary" folds; "full" leaves every row as Pi draws it. */
  activity(): "summary" | "full";
  /** The session's context, for the branch and the expand state; undefined outside the TUI. */
  ctx(): ExtensionContext | undefined;
  live: LiveState;
}

/** A component that draws a row's part of the fold at render time, so the line stays current. */
class FoldLine implements Component {
  private readonly role: () => Role | undefined;
  private readonly style: LineStyle;
  private readonly indent: number;
  private readonly hint: string;
  constructor(role: () => Role | undefined, style: LineStyle, indent: number, hint: string) {
    this.role = role;
    this.style = style;
    this.indent = indent;
    this.hint = hint;
  }
  render(width: number): string[] {
    const r = this.role();
    if (r?.kind !== "host") return [];
    return [
      summaryLine(r.counts, width, this.style, {
        indent: this.indent,
        ...(r.first && this.hint ? { hint: this.hint } : {}),
      }),
    ];
  }
  invalidate(): void {}
}

const EMPTY: Component = { render: () => [], invalidate() {} };

/**
 * Registers the fold around every tool's renderers (register it before other tool renderers, so
 * theirs are the ones it opens to). `refresh()` redraws the folded rows: at the end of a run, when
 * a tool that failed last becomes the shown error.
 */
export function registerActivityFold(pi: ExtensionAPI, deps: FoldDeps): { refresh(): void } {
  /** Each folded row's way to ask Pi to update it, by tool call id. */
  const updates = new Map<string, () => void>();
  // Roles are worked out once per change of the history or the live state.
  let cache: { key: string; roles: Map<string, Role> } | undefined;
  const roleOf = (id: string): Role | undefined => {
    try {
      return roleOfUnsafe(id);
    } catch {
      return undefined;
    }
  };
  const roleOfUnsafe = (id: string): Role | undefined => {
    const ctx = deps.ctx();
    if (!ctx) return undefined;
    const entries = ctx.sessionManager.getBranch() as unknown as EntryLike[];
    const live = deps.live;
    const key = `${entries.length}:${live.running}:${live.results.size}:${live.progressing?.size ?? 0}:${JSON.stringify(
      live.assistant?.content.map((c) =>
        c.type === "toolCall" ? (c as ToolCallPart).id : c.type,
      ) ?? [],
    )}`;
    if (cache?.key !== key) cache = { key, roles: roles(entries, live) };
    return cache.roles.get(id);
  };
  // Pi reads the renderers outside its own error handling: nothing here may throw.
  const folding = (): boolean => {
    try {
      const ctx = deps.ctx();
      return (
        deps.activity() === "summary" &&
        ctx?.mode === "tui" &&
        ctx.hasUI &&
        !ctx.ui.getToolsExpanded()
      );
    } catch {
      return false;
    }
  };

  pi.registerToolRenderer((toolName, next) => {
    const base = next();
    // Questions are never folded; without renderers at all, Pi's own drawing stays.
    if (toolName === QUESTION_TOOL || !base) return base;
    let shellReads = 0;
    let rowId: string | undefined;
    const folded = () => folding() && (rowId === undefined || roleOf(rowId)?.kind !== "shown");
    const call: NonNullable<ToolRenderers["renderCall"]> = (_args, theme, context) => {
      rowId = context.toolCallId;
      updates.set(rowId, context.invalidate);
      if (roleOf(rowId)?.kind === "shown")
        // Learnt only now: draw it in Pi's shell on the next update.
        queueMicrotask(() => context.invalidate());
      // Clicking the line opens everything, as the expand key does.
      if (context.expanded && deps.ctx()?.ui.getToolsExpanded() === false)
        queueMicrotask(() => deps.ctx()?.ui.setToolsExpanded(true));
      const id = rowId;
      return new FoldLine(
        () => roleOf(id),
        { dim: (t) => theme.fg("dim", t), warning: (t) => theme.fg("warning", t) },
        context.outputPad,
        context.keyHint("app.tools.expand", "to expand"),
      );
    };
    const result: NonNullable<ToolRenderers["renderResult"]> = () => EMPTY;
    if (base.renderShell === "self") return foldSelf(base);
    return {
      // Read by Pi on every update of the row; the first read is its constructor's, which picks the
      // container, so it is the row's own shell.
      get renderShell() {
        shellReads++;
        if (shellReads === 1) return base.renderShell ?? "default";
        return folded() ? "self" : (base.renderShell ?? "default");
      },
      // A consumer that never reads renderShell (the HTML export) gets the row's own renderers.
      get renderCall() {
        return shellReads > 0 && folded() ? call : base.renderCall;
      },
      get renderResult() {
        return shellReads > 0 && folded() ? result : base.renderResult;
      },
    } as ToolRenderers;

    /** A tool that draws its own shell: it keeps it; only what it draws changes. */
    function foldSelf(own: ToolRenderers): ToolRenderers {
      let reads = 0;
      let id: string | undefined;
      const isFolded = () => folding() && (id === undefined || roleOf(id)?.kind !== "shown");
      return {
        renderShell: "self",
        get renderCall() {
          reads++;
          if (reads === 1 || !isFolded()) return own.renderCall;
          return ((args, theme, context) => {
            id = context.toolCallId;
            return call(args, theme, context);
          }) as ToolRenderers["renderCall"];
        },
        get renderResult() {
          return reads > 1 && isFolded() ? result : own.renderResult;
        },
      } as ToolRenderers;
    }
  });

  return {
    refresh() {
      cache = undefined;
      for (const update of updates.values()) update();
    },
  };
}

// ---------------------------------------------------------------------------------------------
// The live line

/** What a running tool is doing, in a few words, for the working indicator's line. */
export function describeTool(toolName: string, args: unknown): string {
  const a = (args ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const oneLine = (s: string, max = 60) => {
    const t = s.replace(/\s+/g, " ").trim();
    return t.length > max ? `${t.slice(0, max - 1)}…` : t;
  };
  switch (toolName) {
    case "bash":
      return `$ ${oneLine(str(a.command))}`;
    case "read": {
      const path = str(a.path ?? a.file_path);
      return categoryOf(toolName, args) === "skill"
        ? `loading skill ${path.split(/[/\\]/).at(-2) ?? path}`
        : `reading ${path}`;
    }
    case "grep":
      return `searching for ${oneLine(str(a.pattern), 40)}`;
    case "find":
      return `finding ${oneLine(str(a.pattern), 40)}`;
    case "ls":
      return `listing ${str(a.path) || "."}`;
    case "edit":
      return `editing ${str(a.path ?? a.file_path)}`;
    case "write":
      return `writing ${str(a.path ?? a.file_path)}`;
    default:
      return toolName;
  }
}

/** "12s", "1:05", "1:02:03". */
export function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}
