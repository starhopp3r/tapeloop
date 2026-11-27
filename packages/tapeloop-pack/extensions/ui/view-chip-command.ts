// The /view-chip command (ADR 0012).
//
// - TUI: the layout panel, when the terminal answers Kitty's graphics query; otherwise a message
//   naming what it lacks and two alternatives (save the picture and open it in the system's image
//   viewer, or open the layout in KLayout).
// - RPC, print and JSON: the whole chip rendered to a file, and its path.
//
// It records no stage evidence and changes no project file: pictures, saved views and logs go to
// the git-ignored .tapeloop/views/.
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { isViewportTUI } from "@earendil-works/pi-tui";
import {
  type ChipLayout,
  canShow,
  chipLayout,
  containerLaunch,
  defaultRunner,
  ensureIgnoredDir,
  exportProvenance,
  fileHash,
  fitView,
  formatPixel,
  type GraphicsSupport,
  hardenProvenance,
  loadPins,
  localLaunch,
  type OpenedLayout,
  type PixelSize,
  type ProjectStatus,
  type Provenance,
  picturePath,
  presentRendererImage,
  pruneCache,
  type RenderLaunch,
  RenderServer,
  regionOf,
  runStep,
  scaleAt,
  shellQuote,
  type Template,
  toolEnv,
  viewerSetup,
} from "@tapeloop/shared";
import { openLayoutWindow } from "../eda/klayout-window.ts";
import { card } from "./box.ts";
import type { UiCaps } from "./caps.ts";
import { type ChipGeometry, chipGeometry, MIN_TERMINAL, tooSmallPanel } from "./chip-panel.ts";
import { cacheDir, chipViewComponent, probeTerminal, type TuiLike } from "./chip-view.ts";
import { confirmDialog } from "./dialogs.ts";
import { live } from "./exit.ts";
import { ink } from "./ink.ts";
import { PANEL_PAD_Y, panel } from "./panel.ts";

interface ModelLike {
  status(cwd: string): ProjectStatus;
}

/** Terminals someone has seen show the panel (docs/terminal-checklist.md). */
export const CONFIRMED_TERMINALS = ["Ghostty 1.4.0"];

/** The message for a terminal that did not answer Kitty's graphics query. */
export function cannotShowMessage(support: GraphicsSupport): string {
  const why = support.error
    ? `it answered Kitty's graphics query with "${support.error}"`
    : support.graphics && support.placeholders === false
      ? "it answered Kitty's graphics query but does not support Unicode placeholders"
      : "it did not answer Kitty's graphics query";
  return [
    `This terminal cannot display images: ${why}.`,
    `Terminals that implement Kitty's graphics protocol with Unicode placeholders can; seen working so far: ${CONFIRMED_TERMINALS.join(", ")}. Inside tmux or screen, images do not reach the terminal.`,
  ].join("\n");
}

/** The whole chip's picture size for a file: 2048 pixels on the die's long side. */
export function wholeChipSize(die: OpenedLayout["die"], long = 2048): PixelSize {
  const w = die.right - die.left;
  const h = die.top - die.bottom;
  if (!(w > 0 && h > 0)) return { width: long, height: long };
  return w >= h
    ? { width: long, height: Math.max(1, Math.round((long * h) / w)) }
    : { width: Math.max(1, Math.round((long * w) / h)), height: long };
}

/** Where the layout came from, and whether the design changed since. */
export function provenanceFor(
  status: ProjectStatus,
  template: Pick<Template, "kind">,
  layout: Extract<ChipLayout, { found: true }>,
  root: string,
): Provenance {
  if (template.kind === "analog") return exportProvenance(layout.written, magFiles(root));
  const harden = status.stages.find((s) => s.id === "harden")?.sources.local;
  return hardenProvenance(
    layout.written,
    harden
      ? {
          result: harden.record.result,
          startedAt: harden.record.startedAt,
          ...(harden.record.finishedAt ? { finishedAt: harden.record.finishedAt } : {}),
          ...(harden.record.evidence.log ? { log: harden.record.evidence.log } : {}),
          status: harden.status,
          reasons: harden.reasons,
        }
      : undefined,
  );
}

/** Magic files in the project, outside tt/, .git and .tapeloop. */
export function magFiles(root: string): { rel: string; modified: Date }[] {
  const out: { rel: string; modified: Date }[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 6) return;
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const n of names) {
      if (n === ".git" || n === ".tapeloop" || n === "tt" || n === "node_modules") continue;
      const p = join(dir, n);
      let st: ReturnType<typeof statSync>;
      try {
        st = statSync(p);
      } catch {
        continue;
      }
      if (st.isDirectory()) walk(p, depth + 1);
      else if (n.endsWith(".mag")) out.push({ rel: relative(root, p), modified: st.mtime });
    }
  };
  walk(root, 0);
  return out;
}

export function registerViewChip(pi: ExtensionAPI, model: ModelLike, caps: UiCaps): void {
  pi.registerCommand("view-chip", {
    description:
      "Show the project's GDS layout in a panel, drawn by KLayout with the PDK's colours (print, JSON and RPC: write the whole chip to a PNG)",
    handler: async (_args, ctx) => viewChip(ctx, model, caps),
  });
}

type Say = (text: string, level?: "info" | "warning" | "error") => void;

/** The renderer to start, or what is missing. */
type Renderer = { launch: RenderLaunch; label: string; note?: string } | { missing: string };

/**
 * KLayout's Python module in the managed environment, made on the user's agreement with the
 * commands shown; when that cannot be done (the install failed, the machine is offline, or there is
 * no UI to ask in), the pinned LibreLane image if Docker already has it.
 */
async function prepareRenderer(
  ctx: ExtensionCommandContext,
  root: string,
  say: Say,
): Promise<Renderer> {
  const pins = loadPins();
  let setup = await viewerSetup(defaultRunner, root, pins);
  let failure: string | undefined;
  const shown = (s: typeof setup) =>
    s.ready ? "" : s.commands.map((c) => `$ ${shellQuote(c.argv)}`).join("\n");
  if (!setup.ready && setup.commands.length > 0 && ctx.hasUI) {
    const ok = await confirmDialog(
      ctx,
      "TapeLoop needs KLayout's Python module to draw the layout",
      `${setup.why}.\n\nIt will run these commands (downloads go to ~/.tapeloop/toolchain):\n\n${shown(setup)}`,
    );
    if (!ok)
      return { missing: `/view-chip did not open: the setup was declined.\n${shown(setup)}` };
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
        failure = `${shellQuote(c.argv)} failed (exit ${r.code}); log: .tapeloop/views/setup.log\n${r.tail.slice(-3).join("\n")}`;
        break;
      }
    }
    setup = await viewerSetup(defaultRunner, root, pins);
  }
  if (setup.ready) return { launch: localLaunch(setup.python), label: `KLayout ${setup.klayout}` };
  const image = await presentRendererImage(defaultRunner, root, pins);
  const local = failure ?? `${setup.why}.`;
  if (image) {
    const note = `KLayout's Python module is not ready here (${local.split("\n")[0]}); using ${image.image}, which has KLayout ${image.klayout}.`;
    say(note, "warning");
    return {
      launch: containerLaunch(image.image, root),
      label: `KLayout ${image.klayout} in ${image.image.replace(/^ghcr\.io\//, "")}`,
      note,
    };
  }
  return {
    missing: [
      "/view-chip cannot render the layout.",
      `KLayout's Python module: ${local}`,
      ...(setup.ready || setup.commands.length === 0
        ? []
        : [
            ctx.hasUI
              ? ""
              : "These commands would set it up (TapeLoop runs them only after you agree, in the TUI):",
            shown(setup),
          ]),
      `No pinned LibreLane image is in Docker for the fallback (${pins.templates.sky?.librelane ? `ghcr.io/librelane/librelane:${pins.templates.sky.librelane}` : "the LibreLane image"}); TapeLoop does not pull one just to draw a picture.`,
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

/** Renders the whole chip to .tapeloop/views/<top>.png (via the cache) and returns its path. */
async function renderWholeChip(
  server: RenderServer,
  root: string,
  opened: OpenedLayout,
  hashes: { gds: string; lyp: string },
  label: string,
): Promise<{ path: string; size: PixelSize; umPerPx: number }> {
  const size = wholeChipSize(opened.die);
  const view = fitView(opened.die, size);
  const box = regionOf(opened.die, size, view);
  const dir = cacheDir(root);
  const cached = picturePath(dir, {
    gds: hashes.gds,
    lyp: hashes.lyp,
    klayout: label,
    box,
    size,
    hidden: [],
  });
  if (!existsSync(cached)) {
    await server.render({ box, ...size, hidden: [], out: cached });
    pruneCache(dir);
  }
  const path = join(ensureIgnoredDir(root, "views"), `${opened.top}.png`);
  copyFileSync(cached, path);
  return { path, size, umPerPx: scaleAt(opened.die, size, view.level) };
}

/** The system's command to open a file in its default application. */
export function openCommand(path: string, platform: string = process.platform): string[] {
  if (platform === "darwin") return ["open", path];
  if (platform === "win32") return ["cmd", "/c", "start", "", path];
  return ["xdg-open", path];
}

async function viewChip(ctx: ExtensionCommandContext, model: ModelLike, caps: UiCaps) {
  const say: Say = (text, level = "info") => {
    if (ctx.hasUI) ctx.ui.notify(text, level);
    else process.stderr.write(`${text}\n`);
  };
  const status = model.status(ctx.cwd);
  const { root, template } = status.identity;
  if (!template) {
    say("/view-chip needs a TapeLoop project: none here. Start one with /new-project.", "warning");
    return;
  }
  const layout = chipLayout(root, template);
  if (!layout.found) {
    say(`${layout.why}\n${layout.how}`, "warning");
    return;
  }
  const provenance = provenanceFor(status, template, layout, root);

  const renderer = await prepareRenderer(ctx, root, say);
  if ("missing" in renderer) {
    say(renderer.missing, "error");
    return;
  }
  const env = toolEnv(template.pin).env;
  const server = new RenderServer({ launch: renderer.launch, cwd: root, env });
  try {
    let opened: OpenedLayout;
    let hashes: { gds: string; lyp: string };
    try {
      await server.started();
      const [o, gds, lyp] = await Promise.all([
        server.open(layout.gds, layout.lyp),
        fileHash(layout.gds),
        fileHash(layout.lyp),
      ]);
      opened = o;
      hashes = { gds, lyp };
    } catch (e) {
      say(
        `/view-chip could not open ${layout.rel}: ${e instanceof Error ? e.message : String(e)}`,
        "error",
      );
      return;
    }
    const where = `${layout.rel} (${provenance.origin})${provenance.stale ? `\n${provenance.stale}` : provenance.unknown ? `\n${provenance.unknown}` : ""}`;

    if (ctx.mode !== "tui") {
      const r = await renderWholeChip(server, root, opened, hashes, renderer.label);
      say(
        `Rendered the whole chip of ${where}\nto ${relative(root, r.path)} (${r.size.width}×${r.size.height} px, 1 px = ${formatPixel(r.umPerPx)}, ${renderer.label}, ${layout.pdk} layer colours).`,
        provenance.stale ? "warning" : "info",
      );
      return;
    }

    const refused = await showPanel(ctx, caps, {
      root,
      layout,
      provenance,
      server,
      renderer: renderer.label,
      opened,
      gdsHash: hashes.gds,
      lypHash: hashes.lyp,
    });
    if (!refused) return;

    const SAVE = "Save the whole chip as an image and open it in the image viewer";
    const KLAYOUT = "Open the layout in KLayout";
    const CLOSE = "Close";
    const choice = await ctx.ui.select(cannotShowMessage(refused), [SAVE, KLAYOUT, CLOSE]);
    if (choice === SAVE) {
      const r = await renderWholeChip(server, root, opened, hashes, renderer.label);
      const argv = openCommand(r.path);
      const child = spawn(argv[0] as string, argv.slice(1), {
        cwd: root,
        detached: true,
        stdio: "ignore",
      });
      child.on("error", () => undefined);
      child.unref();
      say(
        `Saved ${relative(root, r.path)} (${r.size.width}×${r.size.height} px, 1 px = ${formatPixel(r.umPerPx)}) and opened it: ${shellQuote(argv)}`,
      );
    } else if (choice === KLAYOUT) {
      const te = toolEnv(template.pin);
      const res = await openLayoutWindow({
        root,
        gds: layout.gds,
        lyp: layout.lyp,
        env: te.env,
        python: te.python,
        pdk: layout.pdk,
        digital: template.kind === "digital",
        log: join(ensureIgnoredDir(root, "views"), "klayout.log"),
      });
      say(
        res.opened
          ? `Opened ${layout.rel} in KLayout: ${res.command}`
          : `${res.why} Choose "${SAVE}" instead, or install KLayout (https://www.klayout.de/build.html).`,
        res.opened ? "info" : "warning",
      );
    }
  } finally {
    server.stop();
  }
}

/** Opens the panel; returns the probe's answer when the terminal cannot show the picture. */
async function showPanel(
  ctx: ExtensionCommandContext,
  caps: UiCaps,
  base: Omit<Parameters<typeof chipViewComponent>[0], "support" | "mouse">,
): Promise<GraphicsSupport | undefined> {
  let refused: GraphicsSupport | undefined;
  let current: () => ChipGeometry | undefined = () => undefined;
  let terminal = { columns: 100, rows: 30 };
  await ctx.ui.custom<void>(
    (tui, theme, _keys, done) => {
      const t = tui as unknown as TuiLike;
      const k = () => ink(theme, caps);
      terminal = t.terminal;
      const first = chipGeometry(t.terminal.columns, t.terminal.rows);
      current = () => chipGeometry(t.terminal.columns, t.terminal.rows) ?? first;
      let inner: ReturnType<typeof chipViewComponent> | undefined;
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        inner?.close();
        base.server.stop();
        done();
      };
      // Until the terminal has answered, the panel is drawn at its final size with a note.
      const waiting = (): string[] => {
        const g = chipGeometry(t.terminal.columns, t.terminal.rows);
        if (!g) return tooSmallPanel(t.terminal.columns, t.terminal.rows, k());
        return panel({ width: g.width, maxRows: g.height, fill: k().fill }, (w) =>
          card(
            k(),
            w,
            `Chip · ${base.opened.top}`,
            base.layout.pdk,
            // The card fills the panel exactly as the picture's will: no jump when it arrives.
            Array.from({ length: g.height - 2 * PANEL_PAD_Y - 2 }, (_, i) =>
              i === Math.floor((g.height - 2 * PANEL_PAD_Y - 2) / 2)
                ? k().fg("dim", "  Asking the terminal about images…")
                : "",
            ),
          ),
        );
      };
      void probeTerminal(t).then((support) => {
        if (finished) return;
        if (!canShow(support)) {
          refused = support;
          finished = true;
          done();
          return;
        }
        const g =
          chipGeometry(t.terminal.columns, t.terminal.rows) ??
          (chipGeometry(MIN_TERMINAL.columns, MIN_TERMINAL.rows) as ChipGeometry);
        inner = chipViewComponent({ ...base, support, mouse: isViewportTUI(tui) }, t, k, finish, g);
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
        handleMouse(
          e: Parameters<NonNullable<ReturnType<typeof chipViewComponent>["handleMouse"]>>[0],
        ) {
          return inner?.handleMouse(e);
        },
        invalidate() {},
        dispose: finish,
      });
    },
    {
      overlay: true,
      // The panel's size follows the terminal and nothing else: it never changes while it is open
      // unless the terminal is resized.
      overlayOptions: () => {
        const g = current();
        return g
          ? { anchor: "center", width: g.width, minWidth: g.width, maxHeight: g.height }
          : {
              anchor: "center",
              width: Math.max(1, terminal.columns - 2),
              maxHeight: Math.max(1, terminal.rows - 2),
            };
      },
    },
  );
  return refused;
}
