// The agent's activity, folded (ADR 0006, Amendments, 2026-11-26). A run of tool calls between the
// agent's own text (shell commands, reads and searches, edits and writes, skill loads, chip tools,
// sub-agents and the rest) is drawn as one dim line of counts:
//
//   + 1 command, 1 edit, 1 read, 4 tools, 1 failed
//
// Three levels, each opened and closed by a click and held by TapeLoop for the session (Pi's expand
// key, app.tools.expand, reaches none of them): the line alone; the group open ("-"), one row per
// item saying in one line what it was and how it ended; and an item open, its block under its row as
// Pi draws it expanded. A running chip tool or sub-agents hold their group and item open, with their
// live progress, until they end. Without a mouse, /open-activity (with "all", every item too) and
// /close-activity. Folding only changes what is drawn: the session holds everything, and the groups
// are worked out from its history (the branch) plus what is streaming now, so a resumed session,
// another branch and a resize show the same lines.
//
// How it is drawn, with Pi's tool renderer API (docs/extensions.md, registerToolRenderer and
// Custom Rendering): every tool row gets renderers whose renderShell is read on each update. In a
// group it is "self": the group's first row draws the whole group (its line, its rows, and each
// opened item's block), and every other row draws nothing, so it takes no rows at all
// (tool-execution.js, render). An opened item's block is still made by that item's own row: its own
// renderers, told `expanded`, in a Box with Pi's padding and background as Pi's default shell draws
// it (or in its own frame, for a tool that draws one); the row keeps the block for its group's first
// row to draw, which draws every child again on each frame. A row starts in its own shell, because
// Pi chooses its container from the first read (in the constructor). The pi-upgrade-gate suite
// checks these.
//
// Never folded: the agent's text and thinking (drawn by Pi's assistant message, which no extension
// renders), questions (the question tool), guard messages (a blocked call's result, and the
// evidence check's messages, which are not tool rows), a tool with no renderers of its own, and a
// tool that failed as the last thing of a run that stopped. These show as before and end a group.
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
  type TuiMouseEvent,
  type TuiMouseEventResult,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import type { UiCaps } from "./caps.ts";
import { ink } from "./ink.ts";
import { QUESTION_TOOL } from "./question.ts";
import { outcomeText } from "./renderers.ts";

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
  /** How long the tool ran (the result message's durationMs, or tool_execution_end's). */
  durationMs?: number | undefined;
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

/** One item of a group: a tool call, what it was called with and how it ended (if it has). */
export interface ActivityItem {
  id: string;
  name: string;
  args: unknown;
  result?: ResultInfo;
  /** Still running and streaming progress (a chip tool, sub-agents): shown open until it ends. */
  live: boolean;
}

export type Role =
  /**
   * The group's first row, which draws the group: its line and, open, a row per item. Members are
   * every row of the group, in order, and items what each was.
   */
  | {
      kind: "host";
      counts: Counts;
      first: boolean;
      members: string[];
      items: ActivityItem[];
    }
  | { kind: "hidden"; host: string }
  | { kind: "shown" };

type Item =
  | { kind: "boundary" }
  | { kind: "shown"; id: string }
  | {
      kind: "tool";
      id: string;
      name: string;
      args: unknown;
      category: Category;
      result?: ResultInfo;
      live: boolean;
    };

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
          durationMs: (r as { durationMs?: number }).durationMs,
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
      // A chip tool or sub-agents still running show their live progress until done.
      const live =
        !result &&
        (/^tt_[a-z_]+$/.test(call.name) ||
          call.name === "subagent" ||
          (liveState.progressing?.has(call.id) ?? false));
      if (
        stopped ||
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
        args: call.arguments,
        category: categoryOf(call.name, call.arguments),
        ...(result ? { result } : {}),
        live,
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
  let group: { host: string; counts: Counts; members: string[]; items: ActivityItem[] } | undefined;
  let first = true;
  const close = () => {
    if (group) {
      out.set(group.host, {
        kind: "host",
        counts: group.counts,
        first,
        members: group.members,
        items: group.items,
      });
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
    if (!group) group = { host: it.id, counts: {}, members: [], items: [] };
    group.items.push({
      id: it.id,
      name: it.name,
      args: it.args,
      ...(it.result ? { result: it.result } : {}),
      live: it.live,
    });
    if (group.members.length === 0) group.members.push(it.id);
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
  /** The terminal's colours and glyphs, for the rows. */
  caps: UiCaps;
}

export interface Fold {
  /** Redraws every row: at the end of a run, when a tool that failed last becomes the shown error. */
  refresh(): void;
  /**
   * Opens every group in the conversation now to its rows and, with `items`, every item's output
   * too. Returns how many groups there are.
   */
  openAll(items?: boolean): number;
  /** Closes every group and item, and returns how many groups were open. */
  closeAll(): number;
  /** Every group and item closed: a new, resumed or switched session. */
  reset(): void;
}

/** The commands that open and close every group, for terminals that pass no clicks. */
export const OPEN_COMMAND = "open-activity";
export const CLOSE_COMMAND = "close-activity";
/** /open-activity's argument that opens every item's output as well. */
export const OPEN_ALL_ARGUMENT = "all";

/** The first line's hint: what opens or closes it. */
export function foldHint(open: boolean, clicks: boolean): string {
  if (clicks) return open ? "click to collapse" : "click to expand";
  return open ? `/${CLOSE_COMMAND} to collapse` : `/${OPEN_COMMAND} to expand`;
}

/** Columns, beyond the row's own padding: an item's row, and an opened item's output. */
const ROW_INDENT = 2;
const OUTPUT_INDENT = 4;

export interface RowStyle extends LineStyle {
  text(t: string): string;
  /** The item's marker: it can be opened ("▸"), or is open ("▾"). */
  marker(open: boolean): string;
}

/** What a row says about an item, before it is fitted to the width. */
interface RowParts {
  label: string;
  /** What it was about: the file, the command, the argument; shortened first when too wide. */
  main: string;
  /** Already coloured (a chip tool's result); otherwise drawn dim. */
  coloured?: boolean;
  /** How it ended, kept whole: exit code, lines changed, time; a failure in the warning colour. */
  notes: { text: string; warn?: boolean }[];
  failed: boolean;
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** "4.1 s", "1:05": shown when a tool took a second or more. */
function took(ms: number | undefined): string | undefined {
  if (ms === undefined || ms < 1000) return undefined;
  return ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : elapsed(ms);
}

/** A row's parts for one item (chip: a chip tool's one-line result, as its collapsed view says). */
export function rowParts(
  item: ActivityItem,
  chip?: (name: string, details: unknown) => string,
): RowParts {
  const a = (item.args ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  const r = item.result;
  const notes: RowParts["notes"] = [];
  let label = item.name;
  let main = "";
  let coloured = false;
  let isFailed = failed(item.name, r);
  const path = str(a.path ?? a.file_path);
  if (item.name === "bash") {
    label = "$";
    main = oneLine(str(a.command));
    if (r?.isError) {
      const code = /Command exited with code (\d+)/.exec(r.text)?.[1];
      notes.push({ text: code ? `exit ${code}` : "failed", warn: true });
      isFailed = true;
    }
  } else if (categoryOf(item.name, item.args) === "skill") {
    label = "skill";
    main = path.split(/[/\\]/).at(-2) ?? path;
  } else if (item.name === "read") {
    const from = num(a.offset);
    const count = num(a.limit);
    const range =
      from !== undefined && count !== undefined
        ? `:${from}-${from + count - 1}`
        : from !== undefined
          ? `:${from}-`
          : count !== undefined
            ? `:1-${count}`
            : "";
    main = `${path}${range}`;
  } else if (item.name === "edit") {
    main = path;
    const patch = (r?.details as { patch?: unknown } | undefined)?.patch;
    if (typeof patch === "string") {
      const lines = patch.split("\n");
      const added = lines.filter((l) => l.startsWith("+") && !l.startsWith("+++")).length;
      const removed = lines.filter((l) => l.startsWith("-") && !l.startsWith("---")).length;
      notes.push({ text: `+${added} -${removed}` });
    }
  } else if (item.name === "write") {
    main = path;
    const content = str(a.content);
    if (content && !r?.isError)
      notes.push({ text: `+${content.replace(/\n$/, "").split("\n").length}` });
  } else if (/^tt_[a-z_]+$/.test(item.name) && chip) {
    coloured = true;
    main = item.live || !r ? "" : chip(item.name, r.details);
  } else {
    const keys = ["path", "pattern", "command", "query", "task", "url", "name"];
    const key = keys.find((k) => str(a[k])) ?? Object.keys(a).find((k) => str(a[k]));
    main = key ? oneLine(str(a[key])) : "";
  }
  if (isFailed && item.name !== "bash" && !coloured) notes.push({ text: "failed", warn: true });
  if (item.live) notes.push({ text: "running" });
  const time = took(r?.durationMs);
  if (time) notes.push({ text: time });
  return { label, main, coloured, notes, failed: isFailed };
}

/** One item's row: exactly one line, never wider than `width`; the main part shortens first. */
export function itemRow(
  item: ActivityItem,
  width: number,
  style: RowStyle,
  options: { indent: number; open: boolean; chip?: (name: string, details: unknown) => string },
): string {
  const p = rowParts(item, options.chip);
  const marker = p.failed
    ? style.warning(style.marker(options.open))
    : style.dim(style.marker(options.open));
  const head = `${" ".repeat(Math.max(0, options.indent))}${marker} ${style.text(p.label)}`;
  const tail = p.notes.map((n) => (n.warn ? style.warning : style.dim)(` · ${n.text}`)).join("");
  const room = width - visibleWidth(head) - (p.main ? 2 : 0) - visibleWidth(tail);
  let main = p.main;
  if (main && visibleWidth(main) > room) {
    if (room < 2) main = "";
    else if (p.coloured) main = truncateToWidth(main, room, "…");
    else {
      // Plain text: cut by characters, then colour it, so no reset lands inside the row.
      let cut = main;
      while (cut && visibleWidth(cut) > room - 1) cut = cut.slice(0, -1);
      main = `${cut.trimEnd()}…`;
    }
  }
  if (main && !p.coloured) main = style.dim(main);
  const line = `${head}${main ? `  ${main}` : ""}${tail}`;
  return visibleWidth(line) > width ? truncateToWidth(line, width, "…") : line;
}

interface GroupState {
  role(id: string): Role | undefined;
  /** Whether the group is drawn open: opened by the user, or holding an item still running. */
  groupShown(id: string): boolean;
  /** Whether an item's output is drawn: opened by the user, or still running. */
  itemShown(item: ActivityItem): boolean;
  toggleGroup(id: string): void;
  toggleItem(item: ActivityItem): void;
  /** An opened item's block, drawn by its own row's renderers. */
  block(id: string): Component | undefined;
  hint(open: boolean): string;
  chip(name: string, details: unknown): string;
}

/**
 * A group, drawn by its first row: the line and, open, one row per item, each opened item's output
 * under its row. Clicking the line toggles the group; clicking a row toggles that item.
 */
class GroupView implements Component {
  private readonly id: string;
  private readonly fold: GroupState;
  private readonly style: RowStyle;
  private readonly pad: number;
  private layout: { from: number; to: number; item?: ActivityItem }[] = [];
  constructor(id: string, fold: GroupState, style: RowStyle, pad: number) {
    this.id = id;
    this.fold = fold;
    this.style = style;
    this.pad = pad;
  }
  render(width: number): string[] {
    const r = this.fold.role(this.id);
    this.layout = [];
    if (r?.kind !== "host") return [];
    const open = this.fold.groupShown(this.id);
    const lines = [
      summaryLine(r.counts, width, this.style, {
        indent: this.pad,
        open,
        ...(r.first ? { hint: this.fold.hint(open) } : {}),
      }),
    ];
    this.layout.push({ from: 0, to: 1 });
    if (!open) return lines;
    const indent = " ".repeat(this.pad + OUTPUT_INDENT);
    const inner = Math.max(1, width - indent.length);
    for (const item of r.items) {
      const itemOpen = this.fold.itemShown(item);
      this.layout.push({ from: lines.length, to: lines.length + 1, item });
      lines.push(
        itemRow(item, width, this.style, {
          indent: this.pad + ROW_INDENT,
          open: itemOpen,
          chip: (n, d) => this.fold.chip(n, d),
        }),
      );
      if (!itemOpen) continue;
      for (const l of this.fold.block(item.id)?.render(inner) ?? []) lines.push(`${indent}${l}`);
    }
    return lines;
  }
  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.type !== "click" || event.button !== "left") return undefined;
    const hit = this.layout.find((l) => event.y >= l.from && event.y < l.to);
    if (!hit) return undefined;
    if (hit.item) this.fold.toggleItem(hit.item);
    else this.fold.toggleGroup(this.id);
    // Handled here, so Pi's own click on a tool row (which flips that row's expand state) is not run.
    return { handled: true };
  }
  invalidate(): void {}
}

const EMPTY: Component = { render: () => [], invalidate() {} };

/** How a row is drawn now: by Pi as before, folded into its group, or as an opened item's block. */
type Mode = "own" | "folded" | "item";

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
 * theirs are the ones an opened item draws).
 */
export function registerActivityFold(pi: ExtensionAPI, deps: FoldDeps): Fold {
  /** Each row's way to ask Pi to update it, by tool call id. */
  const updates = new Map<string, () => void>();
  /** TapeLoop's state, for this session only: the rows of every open group, and the open items. */
  const openGroups = new Set<string>();
  const openItems = new Set<string>();
  /** Each opened item's block, made by its own row's renderers, drawn by its group's first row. */
  const blocks = new Map<string, Component>();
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
  /** The group a row belongs to: its first row's role. */
  const groupOf = (id: string): (Role & { kind: "host" }) | undefined => {
    const r = roleOf(id);
    if (r?.kind === "host") return r;
    if (r?.kind === "hidden") {
      const h = roleOf(r.host);
      if (h?.kind === "host") return h;
    }
    return undefined;
  };
  const redraw = (ids: Iterable<string>) => {
    for (const id of ids) updates.get(id)?.();
  };
  const groupShown = (id: string) => {
    const g = groupOf(id);
    if (!g) return false;
    // A group that grows while open stays open: any of its rows marks it.
    return g.members.some((m) => openGroups.has(m)) || g.items.some((i) => i.live);
  };
  const itemShown = (item: ActivityItem) => item.live || openItems.has(item.id);
  const toggleGroup = (id: string) => {
    const g = groupOf(id);
    if (!g) return;
    const was = g.members.some((m) => openGroups.has(m));
    for (const m of g.members) {
      if (was) openGroups.delete(m);
      else openGroups.add(m);
    }
    // After the mouse event, not inside it: redrawing rebuilds the row that is handling it.
    queueMicrotask(() => redraw(g.members));
  };
  const toggleItem = (item: ActivityItem) => {
    // A running item stays open until it ends.
    if (item.live) return;
    if (openItems.has(item.id)) openItems.delete(item.id);
    else openItems.add(item.id);
    const g = groupOf(item.id);
    queueMicrotask(() => redraw([item.id, ...(g ? [g.members[0] as string] : [])]));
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
  const modeOf = (id: string | undefined): Mode => {
    if (!folding()) return "own";
    // Not learnt yet (the row's first update): drawn as nothing until its role is known.
    if (id === undefined) return "folded";
    const r = roleOf(id);
    if (r?.kind === "shown") return "own";
    const g = groupOf(id);
    if (!g) return "folded";
    const item = g.items.find((i) => i.id === id);
    return item && groupShown(id) && itemShown(item) ? "item" : "folded";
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
    // group's view, so they get their own.
    let lastCall: Component | undefined;
    let lastResult: Component | undefined;
    let wasPartial = false;
    // This row's block while it is an opened item: Pi's default shell (a Box) or its own (self).
    let block: (Component & { addChild(c: Component): void }) | undefined;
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
      wasPartial = options.isPartial;
      const c = ownResult(result, expanded ? { ...options, expanded: true } : options, theme, {
        ...context,
        lastComponent: lastResult,
        ...(expanded ? { expanded: true } : {}),
      });
      lastResult = c;
      return c;
    };
    /** The group's view, drawn by its first row; the other rows draw nothing. */
    const groupView = (theme: Theme, context: { outputPad: number }) => {
      const id = rowId as string;
      if (roleOf(id)?.kind !== "host") return EMPTY;
      const k = ink(theme, deps.caps);
      const ascii = deps.caps.glyphs === "ascii";
      const state: GroupState = {
        role: roleOf,
        groupShown,
        itemShown,
        toggleGroup,
        toggleItem,
        block: (i) => blocks.get(i),
        hint,
        chip: (name, details) => {
          try {
            return outcomeText(name, (details ?? {}) as never, k);
          } catch {
            return "";
          }
        },
      };
      return new GroupView(
        id,
        state,
        {
          dim: (t) => theme.fg("dim", t),
          warning: (t) => theme.fg("warning", t),
          text: (t) => theme.fg("text", t),
          marker: (open) => (ascii ? (open ? "v" : ">") : open ? "▾" : "▸"),
        },
        context.outputPad,
      );
    };
    const call: Call = (args, theme, context) => {
      const m = modeOf(rowId ?? context.toolCallId);
      learn(context, m);
      if (m === "own") {
        block = undefined;
        return callOwn(false, args, theme, context);
      }
      if (m === "item") {
        // The row's block as the full view draws it, expanded; its group's first row draws it.
        const own = callOwn(true, args, theme, context);
        const made =
          ownShell === "self"
            ? new Container()
            : new Box(context.outputPad, 1, rowBackground(theme, context));
        made.addChild(own);
        block = made;
        blocks.set(context.toolCallId, made);
      } else {
        block = undefined;
        blocks.delete(context.toolCallId);
      }
      return groupView(theme, context);
    };
    const result: Result = (...a) => {
      const m = modeOf(rowId);
      if (m === "own") return resultOwn(false, ...a);
      if (m === "item" && block) {
        block.addChild(resultOwn(true, ...a));
        return EMPTY;
      }
      if (wasPartial && !a[1].isPartial) resultOwn(false, ...a);
      return EMPTY;
    };
    return {
      // Read by Pi on every update of the row; the first read is its constructor's, which picks the
      // container, so it is the row's own shell.
      get renderShell() {
        shellReads++;
        if (shellReads === 1) return ownShell;
        try {
          return modeOf(rowId) === "own" ? ownShell : "self";
        } catch {
          return ownShell;
        }
      },
      // A consumer that never reads renderShell (the HTML export) gets the row's own renderers.
      get renderCall() {
        return shellReads > 0 ? call : ownCall;
      },
      get renderResult() {
        return shellReads > 0 ? result : ownResult;
      },
    } as ToolRenderers;
  });

  const all = () => [...updates.keys()];
  return {
    refresh() {
      cache = undefined;
      redraw(all());
    },
    openAll(items = false) {
      let n = 0;
      for (const r of currentRoles().values()) {
        if (r.kind !== "host") continue;
        n++;
        for (const m of r.members) openGroups.add(m);
        if (items) for (const i of r.items) openItems.add(i.id);
      }
      redraw(all());
      return n;
    },
    closeAll() {
      let n = 0;
      for (const r of currentRoles().values())
        if (r.kind === "host" && r.members.some((m) => openGroups.has(m))) n++;
      openGroups.clear();
      openItems.clear();
      blocks.clear();
      redraw(all());
      return n;
    },
    reset() {
      openGroups.clear();
      openItems.clear();
      blocks.clear();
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
