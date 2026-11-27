// TapeLoop's terminal UI: the text-only welcome banner, the compact header and flow rail above
// the editor, the footer, the dashboard (/dash) and pin planner (/pins) overlays, renderers for every
// tt_ tool, the question tool, a working indicator that names the chip tool step, skill aliases, and
// TapeLoop's wording where Pi's would mislead.
//
// Every TUI-only call is behind ctx.mode === "tui". RPC mode gets dialogs and notifications; print
// and JSON modes get text on stderr. Components subscribe to FLOW_CHANGED and invalidate; nothing
// polls the project. Nothing animates except Pi's working indicator and a running tool's row.
import type {
  ExtensionAPI,
  ExtensionCommandContext,
  ExtensionContext,
  Theme,
} from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, Text, type TUI } from "@earendil-works/pi-tui";
import { formatProjectStatus, isNoModelsMessage, rewriteNoModels } from "@tapeloop/shared";
import {
  emptyTotals,
  SUBAGENTS_RUNNING,
  type SubagentTotals,
  subagentTotals,
  sumTotals,
} from "../agents/usage.ts";
import { projectModel } from "../core/project.ts";
import {
  CLOSE_COMMAND,
  describeTool,
  elapsed,
  type LiveState,
  OPEN_ALL_ARGUMENT,
  OPEN_COMMAND,
  registerActivityFold,
} from "./activity.ts";
import { registerSkillAliases } from "./aliases.ts";
import { compactHeader, renderBanner } from "./banner.ts";
import { detectCaps, type UiCaps } from "./caps.ts";
import { type DashState, dashboardNeed, dashboardPanel } from "./dashboard.ts";
import { eraseDocument, isExiting, live, watchExit } from "./exit.ts";
import { FLOW_CHANGED, FlowStore, type FlowView } from "./flow.ts";
import { type PiFooterInfo, renderFooter } from "./footer.ts";
import { ink } from "./ink.ts";
import {
  labelProblems,
  NO_NAMES_LINE,
  type PinCursor,
  pinEdits,
  pinInput,
  pinsNeed,
  pinsPanel,
  readPinPlan,
  saveMessage,
} from "./pins.ts";
import { registerQuestionTool } from "./question.ts";
import { renderRail } from "./rail.ts";
import { isTapeloopTool, parseProgress, registerToolRenderers } from "./renderers.ts";
import { readUiSettings, type UiSettings } from "./settings.ts";
import { registerViewChip } from "./view-chip-command.ts";

export const FLOW_WIDGET = "tapeloop-flow";

/** Text for print and JSON modes, which send extension output to stderr. */
async function toStderr(text: string): Promise<void> {
  await new Promise<void>((resolve) => process.stderr.write(`${text}\n`, () => resolve()));
}

interface Component {
  render(width: number): readonly string[];
  invalidate(): void;
  children?: Component[];
}

/**
 * Finds Pi's messages about a missing model or API key in the chat and rewords their login help
 * (see packages/shared/src/wording.ts). Pi gives extensions no hook for them, so TapeLoop looks for
 * them among the newest entries of the component tree. Returns true when it replaced one. A Pi
 * change that moves them makes this a no-op; a launcher test catches that.
 */
export function rewordNoModels(root: unknown, theme: Theme, depth = 0): boolean {
  try {
    return reword(root, theme, depth);
  } catch {
    // Pi's tree is not ours: if it is not shaped as expected, do nothing.
    return false;
  }
}

function reword(root: unknown, theme: Theme, depth: number): boolean {
  const children = (root as { children?: unknown })?.children;
  if (!Array.isArray(children)) return false;
  let replaced = false;
  for (let i = Math.max(0, children.length - 8); i < children.length; i++) {
    const child = children[i] as Component | undefined;
    if (!child || typeof child !== "object") continue;
    if (Array.isArray(child.children)) {
      if (depth < 3 && reword(child, theme, depth + 1)) replaced = true;
      continue;
    }
    if (typeof child.render !== "function") continue;
    let text = "";
    try {
      text = child
        .render(300)
        .map((l) => stripTerminalSequences(l).trimEnd())
        .join("\n");
    } catch {
      continue;
    }
    if (!isNoModelsMessage(text)) continue;
    const warning = text.trimStart().startsWith("Warning:");
    const reworded = rewriteNoModels(text.trim(), "tui");
    children[i] = new Text(theme.fg(warning ? "warning" : "error", reworded), 1, 0);
    replaced = true;
  }
  return replaced;
}

/**
 * Whether a real model is selected. Without one, Pi's agent keeps pi-agent-core's placeholder
 * (DEFAULT_MODEL in its agent.js: id and provider "unknown"), not undefined.
 */
export function hasModel(model: { id?: string; provider?: string } | undefined): boolean {
  return Boolean(model) && model?.provider !== "unknown";
}

export interface UiDeps {
  caps?: UiCaps;
  settings?: UiSettings;
}

export default function ui(pi: ExtensionAPI, deps: UiDeps = {}) {
  const model = projectModel(pi.events);
  const store = new FlowStore(pi.events, (cwd) => model.status(cwd));
  const settings = deps.settings ?? readUiSettings();
  const detected = deps.caps ?? detectCaps();
  const caps: UiCaps = { ...detected, corners: detected.corners ?? settings.corners };
  let workStarted = false;
  let pendingNoModels = false;
  /** No model is set up: the welcome card says how to log in. */
  let noModel = false;
  let walking = false;
  let nextWalk = 0;
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;

  // The agent's activity, folded into one line per run (activity.ts); outside the chip tools'
  // renderers, so opening a row shows theirs.
  const activityLive: LiveState = { results: new Map(), running: false, progressing: new Set() };
  let foldCtx: ExtensionContext | undefined;
  const fold = registerActivityFold(pi, {
    activity: () => settings.activity,
    ctx: () => foldCtx,
    live: activityLive,
    clicks: () => currentTui?.mode !== "regular",
    caps,
  });
  registerToolRenderers(pi, caps);
  registerQuestionTool(pi, caps);
  registerSkillAliases(pi);

  const view = () => store.view;

  /** The TUI the components were last given, for the exit (exit.ts). */
  let currentTui: TUI | undefined;

  /** The header. In regular mode it freezes once work starts, since it may have scrolled away. */
  const header = (tui: TUI, theme: Theme) => {
    currentTui = tui;
    let cache: { key: string; lines: string[] } | undefined;
    let frozen: { view: FlowView | undefined } | undefined;
    const offFlow = pi.events.on(FLOW_CHANGED, () => {
      if (!frozen) cache = undefined;
      tui.requestRender();
    });
    return {
      render(width: number): string[] {
        if (pendingNoModels && !walking && Date.now() >= nextWalk) {
          // Look after this frame, not inside it: the walk renders other components. While no
          // model is set up, look at most once a second, since a prompt can add another message.
          walking = true;
          nextWalk = Date.now() + 1000;
          setTimeout(() => {
            if (rewordNoModels((tui as { children?: unknown[] }).children?.[0], theme))
              tui.requestRender();
            walking = false;
          }, 0);
        }
        if (!frozen && workStarted && tui.mode === "regular") frozen = { view: view() };
        const key = `${width}|${noModel}`;
        if (cache?.key !== key) {
          cache = {
            key,
            lines: renderBanner(frozen ? frozen.view : view(), width, ink(theme, caps), {
              noModel,
            }),
          };
        }
        return cache.lines;
      },
      invalidate() {
        cache = undefined;
      },
      dispose() {
        offFlow();
      },
    };
  };

  /** The compact header (once work starts) and the flow rail, above the editor. */
  const widget = (tui: TUI, theme: Theme) => {
    currentTui = tui;
    let cache: { key: string; lines: string[] } | undefined;
    const offFlow = pi.events.on(FLOW_CHANGED, () => {
      cache = undefined;
      tui.requestRender();
    });
    // Live: nothing once the TUI is exiting (exit.ts).
    return live({
      render(width: number): string[] {
        const key = `${width}|${workStarted}`;
        if (cache?.key !== key) {
          const k = ink(theme, caps);
          // The project's line once work starts; none outside a project.
          const head = workStarted ? compactHeader(view(), width, k) : undefined;
          const lines = head === undefined ? [] : [head];
          lines.push(...renderRail(view(), width, k));
          cache = { key, lines };
        }
        return cache.lines;
      },
      invalidate() {
        cache = undefined;
      },
      dispose() {
        offFlow();
      },
    });
  };

  let unwatchExit: (() => void) | undefined;
  // After Pi stopped the TUI on a quit, before it prints how to resume (exit.ts).
  pi.on("session_shutdown", async () => {
    if (isExiting() && settings.exit === "clear") eraseDocument(currentTui);
  });
  pi.on("session_start", async (_event, ctx) => {
    foldCtx = ctx;
    // A restart, a resume or another session: every group starts closed.
    fold.reset();
    activityLive.assistant = undefined;
    activityLive.results.clear();
    activityLive.progressing?.clear();
    activityLive.running = false;
    workStarted = false;
    store.load(ctx.cwd);
    if (ctx.mode !== "tui") return;
    noModel = !hasModel(ctx.model);
    pendingNoModels = noModel;
    ctx.ui.setHeader(header);
    ctx.ui.setWidget(FLOW_WIDGET, widget);
    // At exit, nothing live stays on screen (exit.ts).
    unwatchExit?.();
    unwatchExit = watchExit({ mode: settings.exit, tui: () => currentTui });
    ctx.ui.setFooter((tui, theme, footerData) => {
      let running = emptyTotals();
      const offFlow = pi.events.on(FLOW_CHANGED, () => tui.requestRender());
      const offBranch = footerData.onBranchChange(() => tui.requestRender());
      const offSub = pi.events.on(SUBAGENTS_RUNNING, (data) => {
        running = data as SubagentTotals;
        tui.requestRender();
      });
      const info = (): PiFooterInfo => {
        let tokensIn = 0;
        let tokensOut = 0;
        for (const e of ctx.sessionManager.getBranch()) {
          if (e.type === "message" && e.message.role === "assistant") {
            tokensIn += e.message.usage.input;
            tokensOut += e.message.usage.output;
          }
        }
        const usage = ctx.getContextUsage();
        const branch = footerData.getGitBranch();
        const sub = sumTotals(subagentTotals(ctx.sessionManager.getBranch()), running);
        return {
          ...(ctx.model && hasModel(ctx.model) ? { model: ctx.model.id } : {}),
          ...(ctx.model?.reasoning ? { thinking: pi.getThinkingLevel() } : {}),
          tokensIn,
          tokensOut,
          ...(usage?.percent != null ? { contextPercent: usage.percent } : {}),
          ...(branch ? { branch } : {}),
          ...(sub.count > 0
            ? { subagents: { tokensIn: sub.input, tokensOut: sub.output, cost: sub.cost } }
            : {}),
          statuses: [...footerData.getExtensionStatuses().values()].filter(Boolean),
        };
      };
      return live({
        render(width: number): string[] {
          return renderFooter(view(), width, ink(theme, caps), info());
        },
        invalidate() {},
        dispose() {
          offFlow();
          offBranch();
          offSub();
        },
      });
    });
  });

  pi.on("model_select", async (_event, ctx) => {
    noModel = !hasModel(ctx.model);
    pendingNoModels = noModel;
  });

  pi.on("agent_start", async () => {
    activityLive.running = true;
    if (workStarted) return;
    workStarted = true;
    store.republish();
  });

  pi.on("agent_end", async () => {
    activityLive.running = false;
    // A tool that failed last, when the run stopped, is shown rather than folded.
    fold.refresh();
  });

  pi.on("session_tree", async () => {
    fold.refresh();
  });

  // What is streaming now, which the session stores only when each message ends (activity.ts).
  pi.on("message_start", async (event) => {
    if (event.message.role === "assistant")
      activityLive.assistant = event.message as LiveState["assistant"];
  });
  pi.on("message_update", async (event) => {
    if (event.message.role === "assistant")
      activityLive.assistant = event.message as LiveState["assistant"];
  });
  pi.on("message_end", async (event) => {
    if (event.message.role === "assistant") activityLive.assistant = undefined;
  });

  // The working indicator's line says what is running now: every tool when activity is folded
  // (with its elapsed time), the chip tools as before when it is not.
  const running = new Map<string, { desc: string; startedAt: number }>();
  let ticker: ReturnType<typeof setInterval> | undefined;
  const folded = () => settings.activity === "summary";
  const showRunning = (ctx: ExtensionContext) => {
    if (ctx.mode !== "tui") return;
    const now = [...running.values()].at(-1);
    if (!now) {
      ctx.ui.setWorkingMessage();
      return;
    }
    const took = Date.now() - now.startedAt;
    ctx.ui.setWorkingMessage(
      folded() && took >= 1000 ? `${now.desc} · ${elapsed(took)}` : now.desc,
    );
  };

  pi.on("tool_execution_start", async (event, ctx) => {
    const chip = isTapeloopTool(event.toolName);
    if (!chip && !folded()) return;
    running.set(event.toolCallId, {
      desc: chip ? `${event.toolName} starting` : describeTool(event.toolName, event.args),
      startedAt: Date.now(),
    });
    if (folded() && !ticker && ctx.mode === "tui") {
      ticker = setInterval(() => showRunning(ctx), 1000);
      ticker.unref?.();
    }
    showRunning(ctx);
    if (!chip) return;
    store.setRunning({ tool: event.toolName, startedAt: Date.now() });
    if (ctx.mode === "tui") {
      ctx.ui.setWorkingIndicator({
        frames: (caps.glyphs === "ascii" ? ["-", "\\", "|", "/"] : ["▖", "▘", "▝", "▗"]).map((f) =>
          ctx.ui.theme.fg("warning", f),
        ),
        intervalMs: 140,
      });
    }
  });

  pi.on("tool_execution_update", async (event, ctx) => {
    const details = (
      event.partialResult as { details?: { tool?: string; stage?: string; progress?: string } }
    )?.details;
    const tool = details?.tool?.startsWith("tt_") ? details.tool : event.toolName;
    if (!isTapeloopTool(tool)) return;
    // Streams a chip tool's progress: its row stays on screen until it finishes (activity.ts).
    if (!activityLive.progressing?.has(event.toolCallId)) {
      activityLive.progressing ??= new Set();
      activityLive.progressing.add(event.toolCallId);
    }
    const before = store.running;
    store.setRunning({
      tool,
      ...(details?.stage ? { stage: details.stage } : {}),
      ...(details?.progress ? { progress: details.progress } : {}),
      startedAt: before?.tool === tool ? before.startedAt : Date.now(),
    });
    if (ctx.mode === "tui" && details?.progress) {
      const p = parseProgress(details.progress);
      const step = p?.step ? `step ${p.step}${p.total ? ` of ${p.total}` : ""} · ` : "";
      const entry = running.get(event.toolCallId);
      const desc = `${tool} · ${step}${p?.what ?? ""}`;
      if (entry) entry.desc = desc;
      else running.set(event.toolCallId, { desc, startedAt: Date.now() });
      showRunning(ctx);
    }
  });

  pi.on("tool_execution_end", async (event, ctx) => {
    const r = event.result as
      | { content?: { type: string; text?: string }[]; details?: unknown }
      | undefined;
    activityLive.results.set(event.toolCallId, {
      isError: event.isError,
      text: (r?.content ?? [])
        .filter((c) => c.type === "text")
        .map((c) => c.text ?? "")
        .join("\n"),
      details: r?.details,
      durationMs: (event as { durationMs?: number }).durationMs,
    });
    running.delete(event.toolCallId);
    if (running.size === 0 && ticker) {
      clearInterval(ticker);
      ticker = undefined;
    }
    if (isTapeloopTool(event.toolName) || store.running) {
      store.setRunning(undefined);
      if (ctx.mode === "tui") ctx.ui.setWorkingIndicator();
    }
    showRunning(ctx);
    // A tool may have changed project files: re-read status soon, announcing only real changes.
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => model.refresh(ctx.cwd), 250);
    refreshTimer.unref?.();
  });

  pi.on("session_shutdown", async () => {
    if (refreshTimer) clearTimeout(refreshTimer);
  });

  const openDashboard = async (ctx: ExtensionContext) => {
    store.load(ctx.cwd);
    if (ctx.mode !== "tui") {
      const text = model.summary(ctx.cwd);
      if (ctx.hasUI) ctx.ui.notify(text, "info");
      else await toStderr(text);
      return;
    }
    const state: DashState = { selected: 0, detail: false, scroll: 0 };
    // Wide enough for the content plus the panel's padding, when the terminal is (panel.ts).
    const minWidth = dashboardNeed(view(), state, ink(ctx.ui.theme, caps)) + 4;
    await ctx.ui.custom<void>(
      (tui, theme, keys, done) => {
        const off = pi.events.on(FLOW_CHANGED, () => tui.requestRender());
        let last: { bodyLength: number } = { bodyLength: 0 };
        const rows = () => Math.max(8, Math.floor((tui.terminal.rows ?? 30) * 0.9));
        return live({
          render(width: number): string[] {
            const frame = dashboardPanel(view(), width, rows(), state, ink(theme, caps));
            last = frame;
            return frame.lines;
          },
          handleInput(data: string): void {
            const count = view()?.stages.length ?? 0;
            if (keys.matches(data, "tui.select.cancel")) {
              if (state.detail) {
                state.detail = false;
                state.scroll = 0;
              } else {
                off();
                done();
                return;
              }
            } else if (keys.matches(data, "tui.select.up"))
              state.selected = Math.max(0, state.selected - 1);
            else if (keys.matches(data, "tui.select.down"))
              state.selected = Math.min(count - 1, state.selected + 1);
            else if (keys.matches(data, "tui.select.confirm")) state.detail = !state.detail;
            else if (keys.matches(data, "tui.select.pageUp"))
              state.scroll = Math.max(0, state.scroll - 5);
            else if (keys.matches(data, "tui.select.pageDown"))
              state.scroll = Math.min(last.bodyLength, state.scroll + 5);
            else return;
            tui.requestRender();
          },
          invalidate() {},
          dispose: off,
        });
      },
      {
        overlay: true,
        overlayOptions: { anchor: "center", width: "94%", minWidth, maxHeight: "92%" },
      },
    );
  };

  pi.registerCommand("dash", {
    description:
      "Open the TapeLoop dashboard: utilisation, timing, DRC, tests, CI and each stage's evidence",
    handler: async (_args, ctx) => openDashboard(ctx),
  });
  if (settings.dashboardKey) {
    pi.registerShortcut(settings.dashboardKey as Parameters<ExtensionAPI["registerShortcut"]>[0], {
      description: "Open the TapeLoop dashboard",
      handler: async (ctx) => openDashboard(ctx),
    });
  }

  // Every folded group at once, for terminals that pass no clicks (ADR 0006, Amendments, 2026-11-26).
  const activityCommand = async (
    ctx: ExtensionCommandContext,
    action: "open" | "close",
    args = "",
  ) => {
    if (!ctx.hasUI || ctx.mode !== "tui") return;
    if (settings.activity === "full") {
      ctx.ui.notify('ui.activity is "full": every block is already drawn.', "info");
      return;
    }
    const items = args.trim() === OPEN_ALL_ARGUMENT;
    const n = action === "open" ? fold.openAll(items) : fold.closeAll();
    const groups = `${n} activity group${n === 1 ? "" : "s"}`;
    ctx.ui.notify(
      n === 0
        ? `No activity to ${action}.`
        : action === "open"
          ? `Opened ${groups}${items ? " and every item in them" : ""}.`
          : `Closed ${groups}.`,
      "info",
    );
  };
  pi.registerCommand(OPEN_COMMAND, {
    description: `Open every group of the agent's activity to its items; "/${OPEN_COMMAND} ${OPEN_ALL_ARGUMENT}" opens every item's output too`,
    handler: async (args, ctx) => activityCommand(ctx, "open", args),
  });
  pi.registerCommand(CLOSE_COMMAND, {
    description: "Close every group and item of the agent's activity",
    handler: async (_args, ctx) => activityCommand(ctx, "close"),
  });

  registerViewChip(pi, model, caps);

  pi.registerCommand("pins", {
    description: "Plan the project's pins: label them in a table that writes back to info.yaml",
    handler: async (_args, ctx) => openPins(ctx),
  });

  const openPins = async (ctx: ExtensionCommandContext) => {
    const status = model.status(ctx.cwd);
    const template = status.identity.template;
    if (!template) {
      const msg = "/pins needs a TapeLoop project: none here. Start one with /new-project.";
      if (ctx.hasUI) ctx.ui.notify(msg, "warning");
      else await toStderr(msg);
      return;
    }
    const root = status.identity.root;
    const plan = readPinPlan(root, template);
    const save = (): string => {
      const edits = pinEdits(plan);
      const count = Object.keys(edits).length;
      if (count === 0) return "Nothing to save: info.yaml already has these labels.";
      const result = model.editInfo(ctx.cwd, { pinout: edits });
      if (result.written) Object.assign(plan.original, edits);
      const info = result.written
        ? model.status(ctx.cwd).stages.find((s) => s.id === "info")
        : undefined;
      // Naming the first pin passes the info stage of a project whose pins were planned later.
      return `${saveMessage(result, count)}${info?.status === "passed" ? " The info stage passes." : ""}`;
    };
    if (ctx.mode === "tui") {
      const said = await ctx.ui.custom<string | undefined>(
        (tui, theme, _keys, done) => {
          const cursor: PinCursor = { group: 0, index: 0 };
          return live({
            render(width: number): string[] {
              const rows = tui.terminal.rows ?? 30;
              return pinsPanel(
                plan,
                cursor,
                width,
                Math.max(10, Math.min(rows - 4, Math.floor(rows * 0.9))),
                ink(theme, caps),
              );
            },
            handleInput(data: string): void {
              const action = pinInput(plan, cursor, data);
              if (action === "close") {
                done(undefined);
                return;
              }
              if (action === "save") {
                const message = save();
                const ok = message.startsWith("Saved") || message.startsWith("Nothing");
                cursor.message = { text: message, level: ok ? "info" : "error" };
                if (ok) delete cursor.confirmDiscard;
              }
              tui.requestRender();
            },
            invalidate() {},
          });
        },
        {
          overlay: true,
          overlayOptions: {
            anchor: "center",
            width: "90%",
            minWidth: pinsNeed(plan) + 4,
            maxHeight: "90%",
          },
        },
      );
      if (said) ctx.ui.notify(said, "info");
      return;
    }
    if (!ctx.hasUI) {
      await toStderr(
        `/pins needs a UI (the TUI or RPC mode). The project's pins:\n${formatProjectStatus(status).split("\n")[0]}`,
      );
      return;
    }
    // RPC: choose a pin, type its label, repeat; then save.
    if (!Object.values(plan.original).some((l) => l !== ""))
      ctx.ui.notify(NO_NAMES_LINE.replace("; i says what they are for", ""), "info");
    const SAVE = "Save to info.yaml";
    const CANCEL = "Cancel";
    for (;;) {
      const options = [
        ...plan.groups.flatMap((g) => g.pins.map((p) => `${p} = ${plan.labels[p] || "(unused)"}`)),
        SAVE,
        CANCEL,
      ];
      const picked = await ctx.ui.select("Pin planner: choose a pin to label", options);
      if (picked === undefined || picked === CANCEL) return;
      if (picked === SAVE) {
        ctx.ui.notify(save(), "info");
        return;
      }
      const pin = picked.split(" = ")[0] as string;
      const label = await ctx.ui.input(`Label for ${pin} (empty: unused)`, plan.labels[pin] ?? "");
      if (label === undefined) continue;
      const problems = labelProblems(plan, pin, label.trim());
      if (problems.length > 0) ctx.ui.notify(problems[0] as string, "warning");
      else plan.labels[pin] = label.trim();
    }
  };
}
