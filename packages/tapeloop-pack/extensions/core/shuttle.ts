// /shuttle and tt_shuttle_choice (ADR 0011, Amendments, 2026-11-27): an existing project's
// shuttle and tile, recorded in .tapeloop/project.json as the user's intention, as the new-project
// form's Shuttle and Tile steps record them. A project with no choice behaves as before, with the
// template's own shuttle. Nothing here changes a template file or workflow reference.
//
// /shuttle in the TUI opens a panel (ui/shuttle-panel.ts); in RPC it asks with two dialogs; in
// print and JSON it takes `/shuttle <id|later> [none|workshop|prepurchase]` and, without
// arguments, says what is recorded. tt_shuttle_choice is how the agent records what the user said
// (the setup-tapeloop skill uses it); sub-agents never run it (guard, subagentBlockedTool).
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  choiceFromAnswers,
  liveNow,
  type ProjectStatus,
  projectShuttle,
  projectShuttleLine,
  type ShuttleChoice,
  shuttleChoicesFor,
  shuttleHelp,
  shuttleStepHeading,
  TILE_CHOICES,
  TILE_HOLDS,
  type TileHold,
  writeShuttleChoice,
} from "@tapeloop/shared";
import { Type } from "typebox";
import { detectCaps } from "../ui/caps.ts";
import { selectDialog } from "../ui/dialogs.ts";
import { ink } from "../ui/ink.ts";
import { openPanel } from "../ui/panel-host.ts";
import {
  SHUTTLE_SIZING,
  type ShuttlePanelInput,
  shuttlePanel,
  shuttlePanelInput,
  startState,
} from "../ui/shuttle-panel.ts";
import { PROJECT_CHANGED, type ProjectChangedEvent, type ProjectModel } from "./project.ts";

export const SHUTTLE_USAGE =
  "Usage: /shuttle [<shuttle id>|later] [none|workshop|prepurchase]. Without arguments in the TUI, choose in a panel.";

/** The project's choice in words, for messages: "ttgf26d, workshop tile". */
export function choiceWords(c: Pick<ShuttleChoice, "shuttle" | "tile">): string {
  const shuttle = c.shuttle === "later" ? "decide later" : c.shuttle;
  const tile = TILE_CHOICES.find((x) => x.value === c.tile)?.value;
  const tileText =
    tile === "workshop"
      ? "workshop tile"
      : tile === "prepurchase"
        ? "prepurchased tile"
        : "no tile yet";
  return `${shuttle}, ${tileText}`;
}

/**
 * Validates and records a choice in the project at `cwd`, then announces the project's status so
 * the card and the prompt follow at once. Returns what to tell the user, or why it was refused.
 */
export function recordChoice(
  model: ProjectModel,
  events: Pick<ExtensionAPI["events"], "emit">,
  cwd: string,
  shuttle: string | undefined,
  tile: string | undefined,
  now: Date = liveNow(),
): { ok: boolean; message: string } {
  const status = model.status(cwd);
  const template = status.identity.template;
  if (!template || status.identity.source !== "project.json")
    return {
      ok: false,
      message:
        "/shuttle needs a project TapeLoop created or set up (.tapeloop/project.json): none here. Start one with /new-project.",
    };
  const picked = choiceFromAnswers(template, shuttle, tile);
  if (!picked.choice) return { ok: false, message: picked.problems.join(" ") || SHUTTLE_USAGE };
  const choice: ShuttleChoice = { ...picked.choice, chosen: now.toISOString().slice(0, 10) };
  try {
    writeShuttleChoice(status.identity.root, choice);
  } catch (e) {
    return { ok: false, message: `Could not record the choice: ${(e as Error).message}` };
  }
  const after = model.status(cwd);
  announce(events, after);
  const ps = projectShuttle(template, choice, now);
  return {
    ok: true,
    message: `Recorded in .tapeloop/project.json: ${choiceWords(choice)}. ${projectShuttleLine(ps, now, { short: true })}. Commit project.json with the project; no template file changed.`,
  };
}

function announce(events: Pick<ExtensionAPI["events"], "emit">, status: ProjectStatus): void {
  const event: ProjectChangedEvent = {
    root: status.identity.root,
    reason: "refreshed",
    status,
  } as ProjectChangedEvent;
  events.emit(PROJECT_CHANGED, event);
}

/** What /shuttle says without arguments outside the TUI: the recorded choice and the open shuttles. */
export function currentWords(status: ProjectStatus, now: Date = liveNow()): string {
  const t = status.identity.template;
  if (!t) return SHUTTLE_USAGE;
  const choice = status.identity.manifest?.shuttleChoice;
  const ps = projectShuttle(t, choice, now);
  const open = shuttleChoicesFor(t, now)
    .map((c) => c.label)
    .join("; ");
  const heading = shuttleStepHeading(t, now);
  return [
    choice
      ? `Recorded: ${choiceWords(choice)}${choice.chosen ? ` (chosen ${choice.chosen})` : ""}.`
      : `Nothing recorded: TapeLoop uses the template's shuttle, ${t.pin.shuttle}.`,
    `${projectShuttleLine(ps, now)}.`,
    ...(heading ? [heading] : []),
    `Choices: ${open}.`,
    SHUTTLE_USAGE,
  ].join("\n");
}

export function registerShuttle(pi: ExtensionAPI, model: ProjectModel): void {
  pi.registerCommand("shuttle", {
    description:
      "Choose the shuttle this project aims for and say whether you already hold a tile (recorded in .tapeloop/project.json)",
    getArgumentCompletions: (prefix) => {
      const words = ["later", ...TILE_HOLDS];
      const p = prefix.trim();
      const hits = words.filter((w) => w.startsWith(p));
      return hits.length ? hits.map((w) => ({ value: w, label: w })) : null;
    },
    handler: async (args, ctx) => {
      const say = (message: string, level: "info" | "warning" | "error") => {
        if (ctx.hasUI) ctx.ui.notify(message, level);
        else process.stderr.write(`${message}\n`);
      };
      const words = args.trim().split(/\s+/).filter(Boolean);
      if (words.length > 0) {
        const r = recordChoice(model, pi.events, ctx.cwd, words[0], words[1]);
        say(r.message, r.ok ? "info" : "error");
        return;
      }
      const status = model.status(ctx.cwd);
      const template = status.identity.template;
      if (!template || status.identity.source !== "project.json") {
        const r = recordChoice(model, pi.events, ctx.cwd, undefined, undefined);
        say(r.message, "warning");
        return;
      }
      if (!ctx.hasUI) {
        say(currentWords(status), "info");
        return;
      }
      const current = status.identity.manifest?.shuttleChoice;
      const picked =
        ctx.mode === "tui"
          ? await panelChoice(ctx, {
              template,
              ...(current ? { current } : {}),
              info: shuttleHelp(template, "shuttle"),
            })
          : await dialogChoice(ctx, template, current);
      if (!picked) return;
      const r = recordChoice(model, pi.events, ctx.cwd, picked.shuttle, picked.tile);
      say(r.message, r.ok ? "info" : "error");
    },
  });

  pi.registerTool({
    name: "tt_shuttle_choice",
    label: "Record shuttle choice",
    description:
      "Records, in the project's .tapeloop/project.json, the shuttle the user says they are aiming for and whether they already hold a tile (through a workshop coupon or a prepurchase). shuttle: an id tt_status lists as open for the project's PDK, or \"later\". tile: none, workshop or prepurchase. Record only what the user said; never choose for them. Changes no template file or workflow.",
    promptSnippet: "Record the user's shuttle and tile answers in project.json",
    parameters: Type.Object({
      shuttle: Type.String({ description: 'A shuttle id tt_status lists as open, or "later"' }),
      tile: Type.Union([
        Type.Literal("none"),
        Type.Literal("workshop"),
        Type.Literal("prepurchase"),
      ]),
    }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      const r = recordChoice(model, pi.events, ctx.cwd, params.shuttle, params.tile);
      return {
        content: [{ type: "text", text: r.message }],
        details: { ok: r.ok },
        ...(r.ok ? {} : { isError: true }),
      };
    },
  });
}

async function panelChoice(
  ctx: ExtensionContext,
  input: ShuttlePanelInput,
): Promise<{ shuttle: string; tile: TileHold } | undefined> {
  const caps = detectCaps();
  return openPanel<{ shuttle: string; tile: TileHold } | undefined>(
    ctx,
    "shuttle",
    SHUTTLE_SIZING,
    (tui, theme, _keys, done) => {
      const state = startState(input);
      // The height the panel was last drawn at, for scrolling by a page.
      let height = 20;
      return {
        render(box) {
          height = box.height;
          return shuttlePanel(input, state, box.width, box.height, ink(theme, caps));
        },
        handleInput(data: string): void {
          const action = shuttlePanelInput(input, state, data, height);
          if (action.kind === "close") done(undefined);
          else if (action.kind === "save") done(action.choice);
          else tui.requestRender();
        },
      };
    },
    { caps },
  );
}

async function dialogChoice(
  ctx: ExtensionContext,
  template: ShuttlePanelInput["template"],
  current: ShuttleChoice | undefined,
): Promise<{ shuttle: string; tile: TileHold } | undefined> {
  const choices = shuttleChoicesFor(template);
  const heading = shuttleStepHeading(template);
  const shuttleLabel = await selectDialog(
    ctx,
    `Shuttle you are aiming for (open on ${template.pin.pdk})${current ? `; recorded: ${choiceWords(current)}` : ""}${heading ? `. ${heading}` : ""}`,
    choices.map((c) => c.label),
  );
  if (shuttleLabel === undefined) return undefined;
  const shuttle = choices.find((c) => c.label === shuttleLabel)?.value ?? "later";
  const tileLabel = await selectDialog(
    ctx,
    "Do you already have a tile, through a workshop or a prepurchase?",
    TILE_CHOICES.map((c) => c.label),
  );
  if (tileLabel === undefined) return undefined;
  return { shuttle, tile: TILE_CHOICES.find((c) => c.label === tileLabel)?.value ?? "none" };
}
