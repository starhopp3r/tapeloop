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
  ART_VIEWS,
  type ArtView,
  appliedArtRects,
  artTarget,
  type ChipLayout,
  canShow,
  chipLayout,
  composeArt,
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
  type NmBox,
  type OpenedLayout,
  type PixelSize,
  type ProjectStatus,
  type Provenance,
  picturePath,
  presentRendererImage,
  pruneCache,
  type RenderLaunch,
  RenderServer,
  readAppliedArt,
  regionOf,
  runStep,
  shellQuote,
  type Template,
  toolEnv,
  viewerSetup,
} from "@tapeloop/shared";
import { openLayoutWindow } from "../eda/klayout-window.ts";
import { card } from "./box.ts";
import type { UiCaps } from "./caps.ts";
import { CHIP_SIZING, KEYS_LONG, KEYS_SHORT, KEYS_TINY } from "./chip-panel.ts";
import {
  type ChipHooks,
  cacheDir,
  chipViewComponent,
  probeTerminal,
  type TuiLike,
} from "./chip-view.ts";
import { confirmDialog, selectDialog } from "./dialogs.ts";
import { type Ink, ink } from "./ink.ts";
import { PANEL_PAD_Y, panel } from "./panel.ts";
import { openPanel, type Size } from "./panel-host.ts";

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
      else if (n.endsWith(".mag"))
        out.push({ rel: relative(root, p).replace(/\\/g, "/"), modified: st.mtime });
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
export async function prepareRenderer(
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
  return { path, size, umPerPx: view.scale };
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

    // Art the project has applied: /view-chip offers it as TapeLoop's overlay (v), labelled.
    const applied = readAppliedArt(root)[0];
    const target = applied ? artTarget(root, template) : undefined;
    const art = applied && target?.ok ? appliedArtRects(root, applied, target.target) : undefined;
    const refused = await showPanel(
      ctx,
      caps,
      art ? { rects: art, cell: applied?.cell ?? "" } : undefined,
      {
        root,
        layout,
        provenance,
        server,
        renderer: renderer.label,
        opened,
        gdsHash: hashes.gds,
        lypHash: hashes.lyp,
      },
    );
    if (!refused) return;

    const SAVE = "Save the whole chip as an image and open it in the image viewer";
    const KLAYOUT = "Open the layout in KLayout";
    const CLOSE = "Close";
    const choice = await selectDialog(ctx, cannotShowMessage(refused), [SAVE, KLAYOUT, CLOSE]);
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
  art: { rects: NmBox[]; cell: string } | undefined,
  base: Omit<Parameters<typeof chipViewComponent>[0], "support" | "mouse">,
): Promise<GraphicsSupport | undefined> {
  let refused: GraphicsSupport | undefined;
  await openPanel<void>(
    ctx,
    "view-chip",
    CHIP_SIZING,
    (tui, theme, _keys, done) => {
      const t = tui as unknown as TuiLike;
      const k = () => ink(theme, caps);
      let inner: ReturnType<typeof chipViewComponent> | undefined;
      let support: GraphicsSupport | undefined;
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        inner?.close();
        base.server.stop();
        done();
      };
      // Until the terminal has answered, the panel is drawn in its box with a note.
      const waiting = (box: Size): string[] =>
        panel({ width: box.width, maxRows: box.height, fill: k().fill }, (w) =>
          card(
            k(),
            w,
            `Chip · ${base.opened.top}`,
            base.layout.pdk,
            Array.from({ length: box.height - 2 * PANEL_PAD_Y - 2 }, (_, i) =>
              i === Math.floor((box.height - 2 * PANEL_PAD_Y - 2) / 2)
                ? k().fg("dim", "  Asking the terminal about images…")
                : "",
            ),
          ),
        );
      void probeTerminal(t).then((s) => {
        if (finished) return;
        if (!canShow(s)) {
          refused = s;
          finished = true;
          done();
          return;
        }
        support = s;
        tui.requestRender();
      });
      return {
        render(box: Size): string[] {
          if (!inner && support)
            inner = chipViewComponent(
              { ...base, support, mouse: isViewportTUI(tui as never) },
              t,
              k,
              finish,
              box,
              art ? artViewHooks(art, base.opened.top, base.layout.pdk, k, () => inner) : {},
            );
          return inner ? inner.render(box) : waiting(box);
        },
        handleInput(data: string): void {
          if (inner) inner.handleInput(data);
          else if (data === "q" || data === "\x1b") finish();
        },
        handleMouse(e: never) {
          return inner?.handleMouse(e);
        },
        dispose: finish,
      };
    },
    { caps },
  );
  return refused;
}

/** /view-chip's views when the project has art: the layout as drawn (the default), then the art. */
export type ViewChipMode = "layout" | ArtView;
export const VIEW_CHIP_MODES: readonly ViewChipMode[] = ["layout", ...ART_VIEWS];

/**
 * The art view in /view-chip (ADR 0012, Amendments, 2026-11-30): the faithful drawing stays the
 * default; v cycles to TapeLoop's overlay of the applied art (over the layout dimmed, over it as
 * drawn, alone), labelled on screen as TapeLoop's drawing.
 */
export function artViewHooks(
  art: { rects: NmBox[]; cell: string },
  top: string,
  pdk: string,
  k: () => Ink,
  inner: () => { refresh(): void } | undefined,
): ChipHooks {
  let mode: ViewChipMode = "layout";
  const words: Record<ViewChipMode, string> = {
    layout: "the layout as drawn with the PDK's layer file",
    dimmed: "art view: the art drawn by TapeLoop over the layout, dimmed",
    full: "art view: the art drawn by TapeLoop over the layout",
    alone: "art view: the art drawn by TapeLoop, alone",
  };
  return {
    compose: () => {
      if (mode === "layout") return undefined;
      const appearance = k().appearance;
      const m = mode;
      return {
        key: JSON.stringify(["art", art.cell, m, appearance]),
        layout: m !== "alone",
        draw: (layout, region) =>
          composeArt(layout, region, { rects: art.rects }, m, appearance).image,
      };
    },
    onKey: (data, m) => {
      if (m !== "picture" || data !== "v") return false;
      mode = VIEW_CHIP_MODES[
        (VIEW_CHIP_MODES.indexOf(mode) + 1) % VIEW_CHIP_MODES.length
      ] as ViewChipMode;
      inner()?.refresh();
      return true;
    },
    extra: () => ({
      title: `Chip · ${top}`,
      hint: [`${pdk} · ${mode === "layout" ? "layout" : "art view"}`, pdk],
      rows: [
        k().fg(
          mode === "layout" ? "muted" : "accent",
          mode === "layout"
            ? `This project has art (${art.cell}): v shows it as TapeLoop draws it.`
            : `${words[mode].replace(/^./, (c) => c.toUpperCase())}, not the PDK's colours. v: next view.`,
        ),
      ],
      keys: [`v art view · ${KEYS_LONG}`, `v art · ${KEYS_SHORT}`, `v ${KEYS_TINY}`],
    }),
  };
}
