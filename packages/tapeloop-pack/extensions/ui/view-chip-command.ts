// The /view-chip command (ADR 0012). Prototype: the TUI panel on a Kitty-protocol terminal.
//
// It records no stage evidence and changes no project file: pictures and the setup log go to the
// git-ignored .tapeloop/views/.
import { join } from "node:path";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import {
  canShow,
  chipLayout,
  defaultRunner,
  ensureIgnoredDir,
  type GraphicsSupport,
  loadPins,
  RenderServer,
  runStep,
  shellQuote,
  type Template,
  toolEnv,
  viewerSetup,
} from "@tapeloop/shared";
import { card } from "./box.ts";
import type { UiCaps } from "./caps.ts";
import {
  type ChipViewSession,
  chipGeometry,
  chipViewComponent,
  fileHash,
  probeTerminal,
  type TuiLike,
} from "./chip-view.ts";
import { confirmDialog } from "./dialogs.ts";
import { live } from "./exit.ts";
import { ink } from "./ink.ts";
import { panel } from "./panel.ts";

interface ModelLike {
  status(cwd: string): { identity: { root: string; template?: Template | undefined } };
}

/** The message for a terminal that did not answer Kitty's graphics query. */
export function cannotShowMessage(support: GraphicsSupport): string {
  const why = support.error
    ? `it answered Kitty's graphics query with "${support.error}"`
    : support.graphics && support.placeholders === false
      ? "it answered Kitty's graphics query but does not support Unicode placeholders"
      : "it did not answer Kitty's graphics query";
  return [
    `This terminal cannot display images: ${why}.`,
    "Terminals that implement Kitty's graphics protocol can (docs/terminal-checklist.md lists the ones confirmed so far).",
    "Saving the picture to a file and opening the layout in KLayout come in the full /view-chip; this prototype only shows the panel.",
  ].join("\n");
}

export function registerViewChip(pi: ExtensionAPI, model: ModelLike, caps: UiCaps): void {
  pi.registerCommand("view-chip", {
    description:
      "Show the project's GDS layout in a panel, drawn by KLayout with the PDK's colours",
    handler: async (_args, ctx) => viewChip(ctx, model, caps),
  });
}

async function viewChip(ctx: ExtensionCommandContext, model: ModelLike, caps: UiCaps) {
  const say = (text: string, level: "info" | "warning" | "error" = "info") => {
    if (ctx.hasUI) ctx.ui.notify(text, level);
    else process.stderr.write(`${text}\n`);
  };
  const { root, template } = model.status(ctx.cwd).identity;
  if (!template) {
    say("/view-chip needs a TapeLoop project: none here. Start one with /new-project.", "warning");
    return;
  }
  const layout = chipLayout(root, template);
  if (!layout.found) {
    say(`${layout.why}\n${layout.how}`, "warning");
    return;
  }
  if (ctx.mode !== "tui") {
    say("This /view-chip prototype runs in the TUI only.", "warning");
    return;
  }

  // The renderer's environment: shown, agreed, then made (ADR 0012).
  const pins = loadPins();
  let setup = await viewerSetup(defaultRunner, root, pins);
  if (!setup.ready) {
    if (setup.commands.length === 0) {
      say(`/view-chip cannot render: ${setup.why}.`, "error");
      return;
    }
    const shown = setup.commands.map((c) => `$ ${shellQuote(c.argv)}`).join("\n");
    const ok = await confirmDialog(
      ctx,
      "TapeLoop needs KLayout's Python module to draw the layout",
      `${setup.why}.\n\nIt will run these commands (downloads go to ~/.tapeloop/toolchain):\n\n${shown}`,
    );
    if (!ok) {
      say(`/view-chip did not open: the setup was declined.\n${shown}`, "info");
      return;
    }
    const log = join(ensureIgnoredDir(root, "views"), "setup.log");
    for (const c of setup.commands) {
      const [command, ...args] = c.argv as [string, ...string[]];
      ctx.ui.notify(`Setting up the renderer: ${shellQuote(c.argv)}`, "info");
      const r = await runStep({
        label: "viewer setup",
        command,
        args,
        cwd: root,
        env: process.env,
        log,
      });
      if (r.code !== 0) {
        say(
          `Setting up the renderer failed (exit ${r.code}): ${shellQuote(c.argv)}\nLog: .tapeloop/views/setup.log\n${r.tail.slice(-5).join("\n")}`,
          "error",
        );
        return;
      }
    }
    setup = await viewerSetup(defaultRunner, root, pins);
    if (!setup.ready) {
      say(`/view-chip cannot render: ${setup.why}.`, "error");
      return;
    }
  }

  const env = toolEnv(template.pin).env;
  const server = new RenderServer({ python: setup.python, cwd: root, env });
  let session: ChipViewSession;
  try {
    await server.started();
    const [opened, gdsHash] = await Promise.all([
      server.open(layout.gds, layout.lyp),
      fileHash(layout.gds),
    ]);
    const lypHash = await fileHash(layout.lyp);
    session = {
      root,
      layout,
      server,
      opened,
      gdsHash,
      lypHash,
      support: { graphics: false, placeholders: undefined, complete: false },
    };
  } catch (e) {
    server.stop();
    say(
      `/view-chip could not open ${layout.rel}: ${e instanceof Error ? e.message : String(e)}`,
      "error",
    );
    return;
  }

  let refused: GraphicsSupport | undefined;
  let geo: ReturnType<typeof chipGeometry> | undefined;
  try {
    await ctx.ui.custom<void>(
      (tui, theme, _keys, done) => {
        const t = tui as unknown as TuiLike;
        const k = () => ink(theme, caps);
        const g = chipGeometry(t.terminal.columns, t.terminal.rows);
        geo = g;
        let inner: ReturnType<typeof chipViewComponent> | undefined;
        let finished = false;
        const finish = () => {
          if (finished) return;
          finished = true;
          inner?.close();
          server.stop();
          done();
        };
        // Until the terminal has answered, the panel is drawn at its final size with a note.
        const waiting = (): string[] =>
          panel({ width: g.width, maxRows: g.height, fill: k().fill }, (w) =>
            card(k(), w, `Chip · ${session.opened.top}`, session.layout.pdk, [
              ...Array.from({ length: g.height - 6 }, (_, i) =>
                i === Math.floor((g.height - 6) / 2)
                  ? k().fg("dim", "Asking the terminal about images…")
                  : "",
              ),
            ]),
          );
        void probeTerminal(t).then((support) => {
          if (finished) return;
          if (!canShow(support)) {
            refused = support;
            finish();
            return;
          }
          inner = chipViewComponent({ ...session, support }, t, k, finish);
          t.requestRender();
        });
        return live({
          render(width: number): string[] {
            return inner ? inner.render(width) : waiting();
          },
          handleInput(data: string): void {
            if (inner) inner.handleInput(data);
            else if (data === "q" || data === "\x1b") finish();
          },
          invalidate() {},
          dispose: finish,
        });
      },
      {
        overlay: true,
        // The panel's size is fixed when it opens: it never changes while it is open.
        overlayOptions: () =>
          geo
            ? { anchor: "center", width: geo.width, minWidth: geo.width, maxHeight: geo.height }
            : { anchor: "center", width: "90%", maxHeight: "90%" },
      },
    );
  } finally {
    server.stop();
  }
  if (refused) say(cannotShowMessage(refused), "warning");
}
