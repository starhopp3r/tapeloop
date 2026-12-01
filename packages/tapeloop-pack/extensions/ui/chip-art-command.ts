// The /chip-art command (ADR 0013).
//
// TUI: the art panel. First, what it needs, each offered with its commands shown before anything
// runs: the picture reader (Pillow, required to read a picture), and, the first time only, the
// optional precheck tools image and the project's PDK at precheck's version for the real check.
// Declining the image is remembered (~/.tapeloop/tapeloop.json, art.checkImage): the instant check
// still runs and the panel says the real check has not run.
// Print, JSON and RPC: the art's state in words, as tt_art gives it; the panel needs the TUI.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve } from "node:path";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { isViewportTUI } from "@earendil-works/pi-tui";
import {
  analogArgv,
  analogFiles,
  artTarget,
  canShow,
  checkPdkRoot,
  chipLayout,
  chooseAnalogRunners,
  decodePicture,
  defaultRunner,
  ensureIgnoredDir,
  fileHash,
  type GraphicsSupport,
  imagePresent,
  loadArtData,
  loadFreeSpace,
  loadPins,
  magUnitNm,
  type OpenedLayout,
  type ProjectStatus,
  pillowSetup,
  precheckBuildCommands,
  precheckImage,
  precheckOfferWords,
  RenderServer,
  readAppliedArt,
  readDraft,
  runIn,
  runStep,
  shellQuote,
  type Template,
  toolDirs,
  toolEnv,
  venvBin,
  writePrecheckRecipe,
} from "@tapeloop/shared";
import { artTiming } from "./art-timing.ts";
import { card } from "./box.ts";
import type { UiCaps } from "./caps.ts";
import { type ArtWork, type CheckOffer, chipArtComponent } from "./chip-art.ts";
import { CHIP_ART_SIZING } from "./chip-art-panel.ts";
import { artStateWords } from "./chip-art-state.ts";
import { probeTerminal, type TuiLike } from "./chip-view.ts";
import { confirmDialog } from "./dialogs.ts";
import { ink } from "./ink.ts";
import { PANEL_PAD_Y, panel } from "./panel.ts";
import { openPanel, type Size } from "./panel-host.ts";
import { prepareRenderer, provenanceFor } from "./view-chip-command.ts";

interface ModelLike {
  status(cwd: string): ProjectStatus;
  refresh?(cwd: string): void;
}

type Say = (text: string, level?: "info" | "warning" | "error") => void;

/** ~/.tapeloop/tapeloop.json's art section. */
function artSettingsPath(home: string = homedir()): string {
  return join(home, ".tapeloop", "tapeloop.json");
}
export function checkImageDeclined(home?: string): boolean {
  try {
    const j = JSON.parse(readFileSync(artSettingsPath(home), "utf8")) as {
      art?: { checkImage?: unknown };
    };
    return j.art?.checkImage === "declined";
  } catch {
    return false;
  }
}
export function rememberCheckImage(choice: "declined" | "built", home?: string): void {
  const p = artSettingsPath(home);
  let j: Record<string, unknown> = {};
  try {
    j = JSON.parse(readFileSync(p, "utf8")) as Record<string, unknown>;
  } catch {
    j = {};
  }
  const art = typeof j.art === "object" && j.art !== null ? (j.art as Record<string, unknown>) : {};
  j.art = { ...art, checkImage: choice };
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, `${JSON.stringify(j, null, 2)}\n`);
}

/** The /chip-art steps this person has reached before (art.stepsSeen): the purpose line shows once. */
export function stepsSeen(home?: string): Set<string> {
  try {
    const j = JSON.parse(readFileSync(artSettingsPath(home), "utf8")) as {
      art?: { stepsSeen?: unknown };
    };
    const v = j.art?.stepsSeen;
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}
export function markStepSeen(step: string, home?: string): void {
  const p = artSettingsPath(home);
  let j: Record<string, unknown> = {};
  try {
    j = JSON.parse(readFileSync(p, "utf8")) as Record<string, unknown>;
  } catch {
    j = {};
  }
  const art = typeof j.art === "object" && j.art !== null ? (j.art as Record<string, unknown>) : {};
  const seen = stepsSeen(home);
  if (seen.has(step)) return;
  seen.add(step);
  j.art = { ...art, stepsSeen: [...seen] };
  try {
    mkdirSync(join(p, ".."), { recursive: true });
    writeFileSync(p, `${JSON.stringify(j, null, 2)}\n`);
  } catch {
    // Then the line is shown again next time.
  }
}

/** Runs setup commands one after another, logging to .tapeloop/art/setup.log. */
async function runCommands(
  ctx: ExtensionCommandContext,
  root: string,
  argvs: string[][],
  what: string,
): Promise<string | undefined> {
  const log = join(ensureIgnoredDir(root, "art"), "setup.log");
  for (const argv of argvs) {
    const [command, ...args] = argv as [string, ...string[]];
    ctx.ui.notify(`${what}: ${shellQuote(argv)}`, "info");
    const r = await runStep({ label: what, command, args, cwd: root, env: process.env, log });
    if (r.code !== 0)
      return `${shellQuote(argv)} failed (exit ${r.code}); log: ${relative(root, log)}\n${r.tail.slice(-3).join("\n")}`;
  }
  return undefined;
}

export function registerChipArt(pi: ExtensionAPI, model: ModelLike, caps: UiCaps): void {
  pi.registerCommand("chip-art", {
    description:
      "Put a picture on your chip as silicon art: convert it to legal squares, place it in the free space, and write it into the design (print, JSON and RPC: the art's state)",
    handler: async (_args, ctx) => chipArt(ctx, model, caps),
  });
}

async function chipArt(ctx: ExtensionCommandContext, model: ModelLike, caps: UiCaps) {
  const say: Say = (text, level = "info") => {
    if (ctx.hasUI) ctx.ui.notify(text, level);
    else process.stderr.write(`${text}\n`);
  };
  const status = model.status(ctx.cwd);
  const { root, template } = status.identity;
  if (!template) {
    say("/chip-art needs a TapeLoop project: none here. Start one with /new-project.", "warning");
    return;
  }
  if (!existsSync(join(root, ".tapeloop", "project.json"))) {
    say(
      "/chip-art records the art's settings in .tapeloop/project.json, which this project does not have. Create projects with /new-project.",
      "warning",
    );
    return;
  }
  const t = artTarget(root, template);
  if (!t.ok) {
    say(t.why, "warning");
    return;
  }
  if (ctx.mode !== "tui") {
    say(
      `${artStateWords(status).join("\n")}\nThe /chip-art panel needs TapeLoop's terminal interface.`,
    );
    return;
  }
  const pins = loadPins();
  const dirs = toolDirs();
  const run = defaultRunner;

  // The picture reader.
  let decoder: { python: string; pillow: string } | undefined;
  let pil = await pillowSetup(run, root, pins);
  if (!pil.ready && pil.commands.length > 0) {
    const shown = pil.commands.map((c) => `$ ${shellQuote(c.argv)}`).join("\n");
    const ok = await confirmDialog(
      ctx,
      "TapeLoop needs Pillow to read your picture",
      `${pil.why}.\n\nIt will run these commands (into ~/.tapeloop/toolchain; nothing else on this computer changes):\n\n${shown}`,
    );
    if (ok) {
      const failed = await runCommands(
        ctx,
        root,
        pil.commands.map((c) => c.argv),
        "Setting up the picture reader",
      );
      if (failed) say(failed, "error");
      pil = await pillowSetup(run, root, pins);
    }
  }
  if (pil.ready) decoder = { python: pil.python, pillow: pil.pillow };
  else
    say(
      `/chip-art cannot read pictures yet: ${pil.why}. It can still show and remove the art.`,
      "warning",
    );

  // The real check: ready when its image and the PDK at precheck's version are here. Otherwise its
  // setup is offered inside the panel when the first real check is needed (ADR 0013, Amendments,
  // 2026-11-30); declining is remembered only so it is not offered by itself again: R offers it.
  const img = precheckImage(pins.precheck, dirs);
  let image: string | undefined;
  let pdkRoot: string | undefined;
  let checkWhy: string | undefined;
  if (await imagePresent(run, root, img.tag)) image = img.tag;
  const pdkNeed = checkPdkRoot(dirs, template.pin);
  if (pdkNeed.ready) pdkRoot = pdkNeed.root;
  const te = toolEnv(template.pin);
  const ciel = venvBin(te.venv, "ciel");
  const pdkCmd = [
    ciel,
    "enable",
    "--pdk-root",
    pdkNeed.root,
    "--pdk",
    template.pin.pdk,
    pdkNeed.version,
  ];
  const pdkSize = loadArtData().pdks[template.pin.pdk]?.checkPdkSize ?? "several GB";
  let offer: CheckOffer | undefined;
  if (!image || !pdkRoot) {
    const nixPresent = image ? true : await imagePresent(run, root, pins.precheck.nixImage);
    const imageCmds = image ? [] : precheckBuildCommands(pins.precheck, img, !nixPresent);
    const cielReady = existsSync(ciel);
    const pdkCmds = pdkRoot || !cielReady ? [] : [pdkCmd];
    if (!pdkRoot && !cielReady)
      checkWhy = `the ${template.pin.pdk} PDK at precheck's version is not installed, and ciel is not set up yet: run /doctor first`;
    const cmds = [...imageCmds, ...pdkCmds];
    if (cmds.length > 0)
      offer = {
        title: "Check the art with CI's own precheck rules?",
        text: [
          ...(image ? [] : [precheckOfferWords(pins, img)]),
          ...(pdkRoot
            ? []
            : cielReady
              ? [
                  `The real check also uses ${template.pin.pdk} at the version CI's precheck installs (${pdkNeed.version.slice(0, 12)}), about ${pdkSize} on disk, into ~/.tapeloop/toolchain.`,
                ]
              : [
                  `The real check also needs ${template.pin.pdk} at the version CI's precheck installs (about ${pdkSize}); downloading it needs ciel, which /doctor sets up. After that, R offers the download here.`,
                ]),
        ],
        commands: cmds.map((c) => shellQuote(c)),
        declined: checkImageDeclined(),
        decline: () => rememberCheckImage("declined"),
        run: async () => {
          if (!image) writePrecheckRecipe(img);
          const log = join(ensureIgnoredDir(root, "art"), "setup.log");
          for (const argv of cmds) {
            const [command, ...args] = argv as [string, ...string[]];
            const r = await runStep({
              label: "Setting up the real check",
              command,
              args,
              cwd: root,
              env: process.env,
              log,
            });
            if (r.code !== 0)
              return {
                ok: false,
                line: `${shellQuote(argv)} failed (exit ${r.code}); log: ${relative(root, log)}`,
              };
          }
          rememberCheckImage("built");
          const again = checkPdkRoot(dirs, template.pin);
          return {
            ok: true,
            line: again.ready
              ? "The real check is set up: it runs when the art stops changing."
              : `The check image is built; the ${template.pin.pdk} PDK at precheck's version is still missing: run /doctor, then R.`,
            image: img.tag,
            ...(again.ready ? { pdkRoot: again.root } : {}),
          };
        },
      };
    if (!checkWhy)
      checkWhy = image
        ? `the ${template.pin.pdk} PDK at precheck's version (${pdkSize}) is not installed`
        : "its tools image is not installed";
  }

  // The renderer and the layout (or the tile's outline before a harden).
  const renderer = await prepareRenderer(ctx, root, say);
  if ("missing" in renderer) {
    say(renderer.missing.replace("/view-chip", "/chip-art"), "error");
    return;
  }
  const space = loadFreeSpace(root, t.target);
  const layout = chipLayout(root, template);
  const lyp = layout.found ? layout.lyp : undefined;
  const fallbackLyp = (() => {
    if (lyp) return lyp;
    const probe = chipLayout(root, template, {
      exists: (p) => p.endsWith(".lyp") || existsSync(p),
    });
    return probe.found ? probe.lyp : undefined;
  })();
  if (!fallbackLyp) {
    say(
      `The ${template.pin.pdk} PDK's KLayout layer file is not installed: run /doctor, then /chip-art again.`,
      "error",
    );
    return;
  }
  const outline = !space.known ? space.outline : undefined;
  if (!layout.found && !outline) {
    say(
      "/chip-art needs the tile's size: run /doctor to fetch tt-support-tools, then /chip-art again.",
      "warning",
    );
    return;
  }
  const env = toolEnv(template.pin).env;
  const server = new RenderServer({ launch: renderer.launch, cwd: root, env });
  let opened: OpenedLayout;
  let gdsHash = "blank";
  let lypHash = "";
  try {
    await server.started();
    if (layout.found) {
      opened = await server.open(layout.gds, layout.lyp, { editable: true });
      gdsHash = await fileHash(layout.gds);
    } else {
      const o = outline as NonNullable<typeof outline>;
      opened = await server.open("", fallbackLyp, {
        editable: true,
        blank: { left: o.x0 / 1000, bottom: o.y0 / 1000, right: o.x1 / 1000, top: o.y1 / 1000 },
        blankLayer: t.target.pdk.boundary.gds,
        top: t.target.top,
      });
    }
    lypHash = await fileHash(fallbackLyp);
  } catch (e) {
    server.stop();
    say(
      `/chip-art could not open the layout: ${e instanceof Error ? e.message : String(e)}`,
      "error",
    );
    return;
  }
  const provenance = layout.found
    ? provenanceFor(status, template, layout, root)
    : { origin: "no layout yet: the tile's outline", unknown: "There is no layout yet." };

  // The grid: the PDK's, or for analog the top Magic cell's unit when it is coarser.
  let gridNm = Math.round(t.target.pdk.grid * 1000);
  if (t.target.kind === "analog" && t.target.mag && existsSync(join(root, t.target.mag)))
    gridNm = Math.max(gridNm, magUnitNm(readFileSync(join(root, t.target.mag), "utf8")));

  // The art as it was left: the draft (not yet applied), else the applied art, with its picture.
  const applied = readAppliedArt(root)[0];
  const draft = readDraft(root);
  let initial: ArtWork | undefined;
  let initialWhy: string | undefined;
  const decode = decoder
    ? (p: string) =>
        decodePicture(
          run,
          root,
          (decoder as { python: string }).python,
          (decoder as { pillow: string }).pillow,
          p,
          join(ensureIgnoredDir(root, "art"), "cache"),
        )
    : undefined;
  const candidates = [
    ...(draft && existsSync(draft.imagePath)
      ? [{ path: draft.imagePath, s: draft.settings, keep: draft.keepCopy }]
      : []),
    ...(applied?.image.kept && existsSync(join(root, applied.image.kept))
      ? [{ path: join(root, applied.image.kept), s: applied, keep: true }]
      : []),
  ];
  for (const c of candidates) {
    if (!decode) {
      initialWhy =
        "The picture reader (Pillow) is not set up, so the art cannot be opened for changes.";
      break;
    }
    const d = await decode(c.path);
    if (d.ok) {
      initial = {
        imagePath: c.path,
        imageName: c.s.image.name,
        sha256: d.sha256,
        keepCopy: c.keep,
        raster: d.raster,
        conversion: c.s.conversion,
        placement: c.s.placement,
      };
      if (d.sha256 !== c.s.image.sha256)
        initialWhy = `${c.s.image.name} has changed since the art was made from it: the squares are made from the picture as it is now.`;
      break;
    }
    initialWhy = d.why;
  }

  const exportCommands =
    t.target.kind === "analog" ? await analogExport(root, template, t.target.top, ctx) : undefined;
  const seenSteps = stepsSeen();

  try {
    await openPanel<void>(
      ctx,
      "chip-art",
      CHIP_ART_SIZING,
      (tui, theme, _keys, done) => {
        const tt = tui as unknown as TuiLike;
        const k = () => ink(theme, caps);
        const timingFile = process.env.TAPELOOP_ART_TIMING;
        const timing = artTiming(timingFile ? resolve(root, timingFile) : undefined);
        const unwrap = timing.wrapWrite(tt.terminal);
        let inner: ReturnType<typeof chipArtComponent> | undefined;
        let support: GraphicsSupport | undefined;
        let finished = false;
        const finish = () => {
          if (finished) return;
          finished = true;
          timing.flush();
          unwrap();
          inner?.dispose();
          server.stop();
          done();
        };
        const waiting = (box: Size): string[] =>
          panel({ width: box.width, maxRows: box.height, fill: k().fill }, (w) =>
            card(
              k(),
              w,
              `Chip art · ${t.target.top}`,
              template.pin.pdk,
              Array.from({ length: Math.max(0, box.height - 2 * PANEL_PAD_Y - 2) }, (_, i) =>
                i === Math.floor((box.height - 2 * PANEL_PAD_Y - 2) / 2)
                  ? k().fg("dim", "  Asking the terminal about images…")
                  : "",
              ),
            ),
          );
        void probeTerminal(tt).then((s) => {
          if (finished) return;
          support = s;
          tui.requestRender();
        });
        return {
          render(box: Size): string[] {
            if (!inner && support) {
              const pictures = canShow(support);
              inner = chipArtComponent(
                {
                  root,
                  layout: layout.found
                    ? layout
                    : {
                        found: true,
                        gds: "",
                        rel: "(no layout yet)",
                        top: t.target.top,
                        pdk: template.pin.pdk,
                        lyp: fallbackLyp,
                        written: new Date(),
                      },
                  provenance,
                  server,
                  renderer: renderer.label,
                  opened,
                  gdsHash,
                  lypHash,
                  support,
                  mouse: isViewportTUI(tui as never),
                  target: t.target,
                  cell: t.cell,
                  instance: t.instance,
                  pdk: t.target.pdk,
                  ...(space.known ? { space: space.space } : { spaceWhy: space.why }),
                  ...(outline ? { outline } : {}),
                  gridNm,
                  pictures,
                  ...(decode ? { decode } : {}),
                  pillow: decoder?.pillow ?? pins.art.pillow,
                  run,
                  check: {
                    ...(image ? { image } : {}),
                    ...(pdkRoot ? { pdkRoot } : {}),
                    ...(checkWhy ? { why: checkWhy } : {}),
                    ...(offer ? { offer } : {}),
                  },
                  ...(applied ? { applied } : {}),
                  ...(draft ? { draft } : {}),
                  ...(initial ? { initial } : {}),
                  ...(initialWhy ? { initialWhy } : {}),
                  ...(exportCommands ? { exportCommands } : {}),
                  changed: () => model.refresh?.(root),
                  ...(timing.on ? { timing } : {}),
                  seen: {
                    has: (step: string) => seenSteps.has(step),
                    mark: (step: string) => {
                      seenSteps.add(step);
                      markStepSeen(step);
                    },
                  },
                } as Parameters<typeof chipArtComponent>[0],
                tt,
                k,
                finish,
                box,
              );
            }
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
  } finally {
    server.stop();
  }
}

/** The analog spec's two export commands, run with Magic where TapeLoop's analog tools run it. */
async function analogExport(
  root: string,
  template: Template,
  top: string,
  ctx: ExtensionCommandContext,
) {
  const f = analogFiles(root);
  const magicDir = f.magicDir ?? "mag";
  const te = toolEnv(template.pin);
  const rc = join(te.pdkRoot, te.pdk, "libs.tech", "magic", `${te.pdk}.magicrc`);
  const script = join(ensureIgnoredDir(root, "art"), "export.tcl");
  const shown = [
    `cd ${magicDir}`,
    `magic -dnull -noconsole -rcfile ${rc} ${relative(join(root, magicDir), script)}`,
    `  (load ${top}; gds write ../gds/${top}.gds; lef write ../lef/${top}.lef -pinonly)`,
  ];
  return {
    shown,
    run: async () => {
      writeFileSync(
        script,
        `crashbackups disable\nlocking disable\nload ${top}\ngds write ../gds/${top}.gds\nlef write ../lef/${top}.lef -pinonly\nquit -noprompt\n`,
      );
      const choice = await chooseAnalogRunners(
        runIn(defaultRunner, root),
        loadPins().analog,
        process.env,
        ["magic"],
      );
      const runner = choice.runners.magic;
      if (!runner)
        return {
          ok: false,
          line: "Magic is not installed and TapeLoop's analog image is not built: run an analog tool once (or /doctor) to set it up.",
        };
      const argv = analogArgv(runner, ["magic", "-dnull", "-noconsole", "-rcfile", rc, script], {
        name: "tapeloop-art-export",
        cwd: join(root, magicDir),
        root,
        env: { PDK_ROOT: te.pdkRoot, PDK: te.pdk },
      });
      const [command, ...args] = argv as [string, ...string[]];
      ctx.ui.notify(`Exporting: ${shellQuote(argv)}`, "info");
      const r = await runStep({
        label: "export",
        command,
        args,
        cwd: join(root, magicDir),
        env: { ...process.env, PDK_ROOT: te.pdkRoot, PDK: te.pdk },
        log: join(ensureIgnoredDir(root, "art"), "export.log"),
      });
      const ok = r.code === 0 && existsSync(join(root, "gds", `${top}.gds`));
      return {
        ok,
        line: ok
          ? `Exported gds/${top}.gds and lef/${top}.lef with the art.`
          : `The export failed (exit ${r.code}); log: .tapeloop/art/export.log`,
      };
    },
  };
}
