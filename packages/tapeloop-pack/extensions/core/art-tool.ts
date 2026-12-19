// tt_art (ADR 0013): the agent reads the silicon art's state and runs its check. It never places,
// changes or removes art: the person does that with /chip-art, and the edits it makes are theirs
// to confirm.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  artPdk,
  artStateOf,
  artTarget,
  checkArt,
  checkPdkRoot,
  convert,
  decodePicture,
  defaultRunner,
  ensureIgnoredDir,
  imagePresent,
  loadFreeSpace,
  loadPins,
  magUnitNm,
  PRECHECK_TECH_LEF,
  pillowSetup,
  precheckImage,
  readDraft,
  runRealCheck,
  slotLimit,
  squareRules,
  styleLabel,
  toolDirs,
} from "@tapeloop/shared";
import { Type } from "typebox";
import type { ProjectModel } from "./project.ts";

export function registerArtTool(pi: ExtensionAPI, model: ProjectModel): void {
  pi.registerTool({
    name: "tt_art",
    label: "Silicon art",
    description:
      'The project\'s silicon art (placed by the person with /chip-art): action "status" says whether there is art, where it is, which files it wrote and whether it has been hardened (or, analog, exported) since; action "check" runs its checks: the instant check from the recorded settings, and the real check (CI precheck\'s own Magic and KLayout rules on the art alone) when its tools image is installed. It never places, changes or removes art.',
    promptSnippet: "Read the silicon art's state, or check it",
    promptGuidelines: [
      "Art is placed, changed and removed only by the person with /chip-art; suggest it, never edit the art's files or its lines in src/config.json, the Verilog or test/Makefile yourself.",
    ],
    parameters: Type.Object({
      action: Type.Optional(
        Type.Union([Type.Literal("status"), Type.Literal("check")], {
          description: '"status" (the default) or "check"',
        }),
      ),
    }),
    async execute(_id, params, signal, _onUpdate, ctx) {
      const status = model.refresh(ctx.cwd);
      const state = artStateOf(status);
      const text = (lines: string[]) => ({
        content: [{ type: "text" as const, text: lines.join("\n") }],
        details: { has: Boolean(state?.has) },
      });
      if (!state?.has || !state.art)
        return text(["This project has no silicon art. The person can add some with /chip-art."]);
      const a = state.art;
      const lines = [
        `Art: ${state.line}.`,
        `Picture ${a.image.name}${a.image.kept ? ` (copy at ${a.image.kept})` : " (no copy in the project)"}; style ${a.conversion.pixel ? "Pixel art" : styleLabel(a.conversion)}; cut-off ${a.conversion.threshold}; ${a.conversion.invert ? "light" : "dark"} parts are metal${a.conversion.keepLines ? `; keep lines on, line weight ${a.conversion.weight ?? 0}` : ""}; squares ${a.conversion.square} µm; ${a.placement.columns} squares wide at (${a.placement.x}, ${a.placement.y}) µm; angle ${a.placement.angle}° clockwise${a.placement.mirror ? ", mirrored" : ""}.`,
        `Files written: ${a.files.map((f) => f.path).join(", ")}.`,
        ...(a.manual.length > 0
          ? [
              `Edits left to the person: ${a.manual.map((m) => `${m.path}: ${m.where}`).join("; ")}.`,
            ]
          : []),
      ];
      if (params.action !== "check") return text(lines);

      const template = status.identity.template;
      if (!template) return text(lines);
      const root = status.identity.root;
      const t = artTarget(root, template);
      const pdk = artPdk(template.pin.pdk);
      if (!t.ok || !pdk) return text([...lines, t.ok ? "No art rules for this PDK." : t.why]);

      // The instant check, from the recorded settings and the picture (kept copy, or this computer's).
      const pins = loadPins();
      const space = loadFreeSpace(root, t.target);
      const draft = readDraft(root);
      const picture =
        a.image.kept && existsSync(join(root, a.image.kept))
          ? join(root, a.image.kept)
          : draft?.settings.image.sha256 === a.image.sha256 && existsSync(draft.imagePath)
            ? draft.imagePath
            : undefined;
      const pil = await pillowSetup(defaultRunner, root, pins);
      if (!picture)
        lines.push("Instant check not run: the picture is not in the project or on this computer.");
      else if (!pil.ready)
        lines.push(
          "Instant check not run: the picture reader (Pillow) is not set up; /chip-art sets it up.",
        );
      else {
        const d = await decodePicture(
          defaultRunner,
          root,
          pil.python,
          pil.pillow,
          picture,
          join(ensureIgnoredDir(root, "art"), "cache"),
        );
        if (!d.ok) lines.push(`Instant check not run: ${d.why}`);
        else {
          const limit = slotLimit(pdk);
          const shapes = convert(d.raster, a.conversion, a.placement, {
            keepouts: space.known ? space.space.keepouts : [],
            ...(limit !== undefined ? { slotLimit: limit } : {}),
            rules: squareRules(pdk, a.conversion.square),
          });
          let gridNm = Math.round(pdk.grid * 1000);
          if (t.target.kind === "analog" && t.target.mag && existsSync(join(root, t.target.mag))) {
            gridNm = Math.max(gridNm, magUnitNm(readFileSync(join(root, t.target.mag), "utf8")));
          }
          const st = checkArt(shapes, pdk, space.known ? space.space : undefined, gridNm);
          lines.push(`Instant check: ${st.line}`);
          for (const p of st.problems) lines.push(`  ${p.rule}: ${p.words}`);
        }
      }

      // The real check, on the art's own GDS.
      const img = precheckImage(pins.precheck, toolDirs());
      const gds = t.target.kind === "digital" ? join(root, "macros", `${t.cell}.gds`) : undefined;
      const lef = join(root, "macros", `${t.cell}.lef`);
      const pdkRoot = checkPdkRoot(toolDirs(), template.pin);
      if (!gds || !existsSync(gds))
        lines.push(
          "Real check not run: it reads macros/<cell>.gds, which the analog art does not have (its export is checked by CI's precheck).",
        );
      else if (PRECHECK_TECH_LEF[template.pin.pdk] && !existsSync(lef))
        lines.push(
          `Real check not run: macros/${t.cell}.lef is missing, and CI's precheck reads the LEF on ${template.pin.pdk}; /chip-art writes it again.`,
        );
      else if (!(await imagePresent(defaultRunner, root, img.tag)))
        lines.push(
          "Real check not run: its tools image is not installed (the person can install it from /chip-art).",
        );
      else if (!pdkRoot.ready)
        lines.push(
          `Real check not run: the ${template.pin.pdk} PDK at precheck's version is not installed (/chip-art offers it).`,
        );
      else {
        const r = await runRealCheck({
          run: defaultRunner,
          image: img.tag,
          pdk: template.pin.pdk,
          pdkRoot: pdkRoot.root,
          gds,
          cell: t.cell,
          out: join(ensureIgnoredDir(root, "art"), "check", "reports"),
          lef: { file: lef },
          root,
          ...(signal ? { signal } : {}),
        });
        lines.push(r.line);
        for (const f of r.findings.slice(0, 10)) lines.push(`  ${f.check}: ${f.rule} ×${f.count}`);
      }
      lines.push("The harden and CI's precheck are the final judges.");
      return text(lines);
    },
  });
}
