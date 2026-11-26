// The agent's activity, folded (ADR 0006, Amendments, 2026-11-26). A run of tool calls between the
// agent's own text (shell commands, reads and searches, edits and writes, skill loads, chip tools,
// sub-agents and the rest) is drawn as one dim line of counts:
//
//   + 1 command, 1 edit, 1 read, 4 tools, 1 failed
//
// and clicking the line opens that group alone ("-" while open): its blocks, drawn as Pi draws them
// expanded, directly under the line; clicking again closes it. Each group's state is TapeLoop's,
// held for the session; Pi's expand key (app.tools.expand) does not reach the groups. Without a
// mouse, /open-activity and /close-activity open and close every group. Folding only changes
// what is drawn: the session holds everything, and the groups are worked out from its history (the
// branch) plus what is streaming now, so a resumed session, another branch and a resize show the
// same lines.
//
// How it is drawn, with Pi's tool renderer API (docs/extensions.md, registerToolRenderer and
// Custom Rendering): every tool row gets renderers whose renderShell is read on each update. While
// folded it is "self": the first row of a group draws the line, the others draw nothing, and a
// "self" row with nothing to draw takes no rows at all (tool-execution.js, render). In an open
// group the other rows are drawn in their own shell by their own renderers, told `expanded` (Pi's
// own value is the global expand state), and the first row draws the line above its own block: a
// Box with Pi's padding and background, as Pi's default shell draws it. A row starts in its own
// shell, because Pi chooses its container from the first read (in the constructor). The
// pi-upgrade-gate suite checks these.
//
// Never folded: the agent's text and thinking (drawn by Pi's assistant message, which no extension
// renders), questions (the question tool), guard messages (a blocked call's result, and the
// evidence check's messages, which are not tool rows), and a tool that failed as the last thing of
// a run that stopped. These show as before and end a group. A chip tool or sub-agents keep their
// live progress row while they run, and fold into the count when they finish.
import type {
  ExtensionAPI,
  ExtensionContext,
  Theme,
  ToolRenderers,
} from "@earendil-works/pi-coding-agent";
import {
  Box,
  type Component,
  Container,
  Spacer,
  type TuiMouseEvent,
  type TuiMouseEventResult,
  visibleWidth,
} from "@earendil-works/pi-tui";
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
  options: { indent?: number; hint?: string; open?: boolean } = {},
): string {
  const { text, failed } = countsText(counts);
  // "+" closed, "-" open.
  const sign = options.open ? "-" : "+";
  const indent = " ".repeat(Math.max(0, options.indent ?? 1));
  const hint = options.hint ? ` · ${options.hint}` : "";
  const room = Math.max(1, width - indent.length);
  const plain = `${sign} ${text}${failed}${hint}`;
  if (visibleWidth(plain) <= room) {
    return `${indent}${style.dim(`${sign} ${text}`)}${failed ? style.warning(failed) : ""}${hint ? style.dim(hint) : ""}`;
  }
  // Too long: the hint goes first, then whole counts from the end, marked "…"; a failure is kept
  // when it can be. The counts are ASCII, so their width is their length.
  const keep = failed && failed.length + 6 < room ? failed : "";
  const parts = text.split(", ");
  for (let n = parts.length; n >= 1; n--) {
    const shown = `${sign} ${parts.slice(0, n).join(", ")}${n < parts.length ? ", …" : ""}`;
    if (shown.length + keep.length <= room)
      return `${indent}${style.dim(shown)}${keep ? style.warning(keep) : ""}`;
  }
  // Not even one count fits: cut it.
  const space = Math.max(1, room - keep.length);
  const head = `${sign} ${text}`;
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
  /**
   * Tools that cannot be drawn open on their own (no renderers of their own, so Pi's fallback
   * follows the global expand state): never folded.
   */
  unfoldable?: Set<string>;
}

export type Role =
  /** The group's first row, which draws its line; members are every row of the group, in order. */
  | { kind: "host"; counts: Counts; first: boolean; members: string[] }
  | { kind: "hidden"; host: string }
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
      if (
        stopped ||
        live ||
        call.name === QUESTION_TOOL ||
        liveState.unfoldable?.has(call.name) ||
        result?.text.includes(GUARD)
      ) {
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
  let group: { host: string; counts: Counts; members: string[] } | undefined;
  let first = true;
  const close = () => {
    if (group) {
      out.set(group.host, { kind: "host", counts: group.counts, first, members: group.members });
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
    if (!group) group = { host: it.id, counts: {}, members: [it.id] };
    else {
      group.members.push(it.id);
      out.set(it.id, { kind: "hidden", host: group.host });
    }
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
  /** The session's context, for the branch; undefined outside the TUI. */
  ctx(): ExtensionContext | undefined;
  live: LiveState;
  /**
   * Whether a click reaches the chat: Pi's fullscreen mode routes mouse events to components;
   * regular mode leaves the mouse to the terminal (docs/tui.md, Handle mouse input).
   */
  clicks(): boolean;
}

export interface Fold {
  /** Redraws every row: at the end of a run, when a tool that failed last becomes the shown error. */
  refresh(): void;
  /** Opens every group in the conversation now, and returns how many there are. */
  openAll(): number;
  /** Closes every group, and returns how many were open. */
  closeAll(): number;
  /** Every group closed: a new, resumed or switched session. */
  reset(): void;
}

/** The commands that open and close every group, for terminals that pass no clicks. */
export const OPEN_COMMAND = "open-activity";
export const CLOSE_COMMAND = "close-activity";

/** The first line's hint: what opens or closes it. */
export function foldHint(open: boolean, clicks: boolean): string {
  if (clicks) return open ? "click to collapse" : "click to expand";
  return open ? `/${CLOSE_COMMAND} to collapse` : `/${OPEN_COMMAND} to expand`;
}

interface FoldLineState {
  role(id: string): Role | undefined;
  isOpen(id: string): boolean;
  toggle(id: string): void;
  hint(open: boolean): string;
}

/** A group's line, drawn at render time so it stays current; a click toggles that group alone. */
class FoldLine implements Component {
  private readonly id: string;
  private readonly fold: FoldLineState;
  private readonly style: LineStyle;
  private readonly indent: number;
  constructor(id: string, fold: FoldLineState, style: LineStyle, indent: number) {
    this.id = id;
    this.fold = fold;
    this.style = style;
    this.indent = indent;
  }
  render(width: number): string[] {
    const r = this.fold.role(this.id);
    if (r?.kind !== "host") return [];
    const open = this.fold.isOpen(this.id);
    return [
      summaryLine(r.counts, width, this.style, {
        indent: this.indent,
        open,
        ...(r.first ? { hint: this.fold.hint(open) } : {}),
      }),
    ];
  }
  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.type !== "click" || event.button !== "left") return undefined;
    if (this.fold.role(this.id)?.kind !== "host") return undefined;
    this.fold.toggle(this.id);
    // Handled here, so Pi's own click on a tool row (which flips that row's expand state) is not run.
    return { handled: true };
  }
  invalidate(): void {}
}

const EMPTY: Component = { render: () => [], invalidate() {} };

/** How a row is drawn now. */
type Mode = "own" | "closed" | "openHost" | "openMember";

/** Pi's background for a tool row's box, by its state (tool-execution.js, updateDisplay). */
function rowBackground(theme: Theme, context: { isPartial: boolean; isError: boolean }) {
  const token = context.isPartial
    ? "toolPendingBg"
    : context.isError
      ? "toolErrorBg"
      : "toolSuccessBg";
  return (text: string) => theme.bg(token, text);
}

/**
 * Registers the fold around every tool's renderers (register it before other tool renderers, so
 * theirs are the ones an open group draws).
 */
export function registerActivityFold(pi: ExtensionAPI, deps: FoldDeps): Fold {
  /** Each row's way to ask Pi to update it, by tool call id. */
  const updates = new Map<string, () => void>();
  /** The rows of every open group (TapeLoop's state, for this session only). */
  const open = new Set<string>();
  // Roles are worked out once per change of the history or the live state.
  let cache: { key: string; roles: Map<string, Role> } | undefined;
  const currentRoles = (): Map<string, Role> => {
    const ctx = deps.ctx();
    if (!ctx) return new Map();
    const entries = ctx.sessionManager.getBranch() as unknown as EntryLike[];
    const live = deps.live;
    const key = `${entries.length}:${live.running}:${live.results.size}:${live.progressing?.size ?? 0}:${live.unfoldable?.size ?? 0}:${JSON.stringify(
      live.assistant?.content.map((c) =>
        c.type === "toolCall" ? (c as ToolCallPart).id : c.type,
      ) ?? [],
    )}`;
    if (cache?.key !== key) cache = { key, roles: roles(entries, live) };
    return cache.roles;
  };
  // Pi reads the renderers outside its own error handling: nothing here may throw.
  const roleOf = (id: string): Role | undefined => {
    try {
      return currentRoles().get(id);
    } catch {
      return undefined;
    }
  };
  const membersOf = (id: string): string[] => {
    const r = roleOf(id);
    if (r?.kind === "host") return r.members;
    if (r?.kind === "hidden") {
      const h = roleOf(r.host);
      if (h?.kind === "host") return h.members;
    }
    return [id];
  };
  // A group that grows while open stays open: any of its rows marks it.
  const isOpen = (id: string) => membersOf(id).some((m) => open.has(m));
  const redraw = (ids: Iterable<string>) => {
    for (const id of ids) updates.get(id)?.();
  };
  const toggle = (id: string) => {
    const members = membersOf(id);
    const was = isOpen(id);
    for (const m of members) {
      if (was) open.delete(m);
      else open.add(m);
    }
    // After the mouse event, not inside it: redrawing rebuilds the row that is handling it.
    queueMicrotask(() => redraw(members));
  };
  const folding = (): boolean => {
    try {
      const ctx = deps.ctx();
      return deps.activity() === "summary" && ctx?.mode === "tui" && ctx.hasUI;
    } catch {
      return false;
    }
  };
  const hint = (o: boolean) => {
    try {
      return foldHint(o, deps.clicks());
    } catch {
      return foldHint(o, true);
    }
  };
  const lineState: FoldLineState = { role: roleOf, isOpen, toggle, hint };
  const modeOf = (id: string | undefined): Mode => {
    if (!folding()) return "own";
    // Not learnt yet (the row's first update): drawn as nothing until its role is known.
    if (id === undefined) return "closed";
    const r = roleOf(id);
    if (r?.kind === "shown") return "own";
    if (!r || !isOpen(id)) return "closed";
    return r.kind === "host" ? "openHost" : "openMember";
  };
  /** A tool that cannot be drawn open on its own is never folded (see LiveState.unfoldable). */
  const unfoldable = (toolName: string) => {
    deps.live.unfoldable ??= new Set();
    if (deps.live.unfoldable.has(toolName)) return;
    deps.live.unfoldable.add(toolName);
    queueMicrotask(() => redraw([...updates.keys()]));
  };

  pi.registerToolRenderer((toolName, next) => {
    const base = next();
    // Questions are never folded.
    if (toolName === QUESTION_TOOL) return base;
    const ownCall = base?.renderCall;
    const ownResult = base?.renderResult;
    if (!base || !ownCall || !ownResult) {
      unfoldable(toolName);
      return base;
    }
    const ownShell = base.renderShell ?? "default";
    let shellReads = 0;
    let rowId: string | undefined;
    // The own renderers' last components: Pi hands back whatever was drawn last, which may be the
    // fold's line, so they get their own.
    let lastCall: Component | undefined;
    let lastResult: Component | undefined;
    let box: Box | undefined;
    const learn = (context: { toolCallId: string; invalidate(): void }, drawn: Mode) => {
      rowId = context.toolCallId;
      updates.set(rowId, context.invalidate);
      // Its role is known only now: draw it as it should be on the next update.
      if (modeOf(rowId) !== drawn) queueMicrotask(() => context.invalidate());
    };
    type Call = NonNullable<ToolRenderers["renderCall"]>;
    type Result = NonNullable<ToolRenderers["renderResult"]>;
    const callOwn = (expanded: boolean, ...[args, theme, context]: Parameters<Call>) => {
      const c = ownCall(args, theme, {
        ...context,
        lastComponent: lastCall,
        ...(expanded ? { expanded: true } : {}),
      });
      lastCall = c;
      return c;
    };
    const resultOwn = (
      expanded: boolean,
      ...[result, options, theme, context]: Parameters<Result>
    ) => {
      const c = ownResult(result, expanded ? { ...options, expanded: true } : options, theme, {
        ...context,
        lastComponent: lastResult,
        ...(expanded ? { expanded: true } : {}),
      });
      lastResult = c;
      return c;
    };
    const line = (theme: Theme, context: { outputPad: number }) =>
      new FoldLine(
        rowId as string,
        lineState,
        { dim: (t) => theme.fg("dim", t), warning: (t) => theme.fg("warning", t) },
        context.outputPad,
      );
    const calls: Record<Mode, Call> = {
      own: (args, theme, context) => {
        learn(context, "own");
        return callOwn(false, args, theme, context);
      },
      closed: (_args, theme, context) => {
        learn(context, "closed");
        return line(theme, context);
      },
      openMember: (args, theme, context) => {
        learn(context, "openMember");
        return callOwn(true, args, theme, context);
      },
      // The line, a blank row as between rows, then the row's block as its own shell draws it.
      openHost: (args, theme, context) => {
        learn(context, "openHost");
        const block = callOwn(true, args, theme, context);
        const out = new Container();
        out.addChild(line(theme, context));
        out.addChild(new Spacer(1));
        if (ownShell === "self") {
          box = undefined;
          out.addChild(block);
        } else {
          // Pi's default shell: Box(outputPad, 1) with the row's background, call then result.
          box = new Box(context.outputPad, 1, rowBackground(theme, context));
          box.addChild(block);
          out.addChild(box);
        }
        return out;
      },
    };
    const results: Record<Mode, Result> = {
      own: (...a) => resultOwn(false, ...a),
      closed: () => EMPTY,
      openMember: (...a) => resultOwn(true, ...a),
      openHost: (...a) => {
        const c = resultOwn(true, ...a);
        if (ownShell === "self") return c;
        box?.addChild(c);
        return EMPTY;
      },
    };
    const mode = (): Mode => {
      try {
        return modeOf(rowId);
      } catch {
        return "own";
      }
    };
    return {
      // Read by Pi on every update of the row; the first read is its constructor's, which picks the
      // container, so it is the row's own shell.
      get renderShell() {
        shellReads++;
        if (shellReads === 1) return ownShell;
        const m = mode();
        return m === "own" || m === "openMember" ? ownShell : "self";
      },
      // A consumer that never reads renderShell (the HTML export) gets the row's own renderers.
      get renderCall() {
        return shellReads > 0 ? calls[mode()] : ownCall;
      },
      get renderResult() {
        return shellReads > 0 ? results[mode()] : ownResult;
      },
    } as ToolRenderers;
  });

  const all = () => [...updates.keys()];
  return {
    refresh() {
      cache = undefined;
      redraw(all());
    },
    openAll() {
      let n = 0;
      for (const r of currentRoles().values()) {
        if (r.kind !== "host") continue;
        n++;
        for (const m of r.members) open.add(m);
      }
      redraw(all());
      return n;
    },
    closeAll() {
      let n = 0;
      for (const r of currentRoles().values())
        if (r.kind === "host" && r.members.some((m) => open.has(m))) n++;
      open.clear();
      redraw(all());
      return n;
    },
    reset() {
      open.clear();
      updates.clear();
      cache = undefined;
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
