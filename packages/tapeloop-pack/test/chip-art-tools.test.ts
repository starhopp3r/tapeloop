// Silicon art in the project's status (ADR 0013): tt_status's line, the dashboard's row, whether
// the art has been hardened since it was applied, and the agent's tt_art, which reads and checks
// but never places art.
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  createEventBus,
  type ExtensionAPI,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import {
  type AppliedArt,
  applyPlan,
  artState,
  artTarget,
  convert,
  detectProject,
  digitalSpace,
  loadTemplates,
  parseDefLayer,
  planApply,
  projectStatus,
  writeAppliedArt,
  writtenFiles,
} from "@tapeloop/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createdFixture, isolateGit, tempDir } from "../../shared/test/helpers.ts";
import { registerArtTool } from "../extensions/core/art-tool.ts";
import { projectModel } from "../extensions/core/project.ts";
import { statusText } from "../extensions/core/tt-status.ts";
import { artStateWords } from "../extensions/ui/chip-art-state.ts";
import { dashboardPanel } from "../extensions/ui/dashboard.ts";
import { flowView } from "../extensions/ui/flow.ts";
import { ink } from "../extensions/ui/ink.ts";
import { loadTheme } from "../extensions/ui/themes.ts";
import { SKY_DEF, testRaster } from "./chip-art-helpers.ts";

const templates = loadTemplates();
const tmp = tempDir("tapeloop-art-tools-");
let restore: () => void;
let n = 0;
beforeAll(() => {
  restore = isolateGit(tmp.path);
});
afterAll(() => {
  restore();
  tmp.cleanup();
});

/** A sky project with art applied as /chip-art applies it. */
function withArt(): { dir: string; applied: AppliedArt } {
  const dir = createdFixture("sky", join(tmp.path, `p${n++}`));
  const template = templates.find((t) => t.id === "sky");
  if (!template) throw new Error("no sky");
  const t = artTarget(dir, template);
  if (!t.ok) throw new Error(t.why);
  const space = digitalSpace(parseDefLayer(readFileSync(SKY_DEF, "utf8"), "met4"), {
    spacingNm: 400,
    marginNm: 200,
    pinBandNm: 10000,
    source: "def",
  });
  const settings = {
    cell: t.cell,
    instance: t.instance,
    image: { name: "logo.png", sha256: "e".repeat(64) },
    conversion: { threshold: 128, invert: false, dither: false, square: 0.49 },
    placement: { x: 24.2, y: 30, columns: 32, angle: 0, fit: "gap" as const },
    pillow: "13.0.0",
  };
  const shapes = convert(testRaster(), settings.conversion, settings.placement, {
    keepouts: space.keepouts,
  });
  const plan = planApply(t.target, settings, shapes, space.keepouts);
  applyPlan(dir, plan);
  const applied: AppliedArt = {
    ...settings,
    applied: "2026-11-28T10:00:00.000Z",
    files: writtenFiles(plan),
    insertions: plan.insertions,
    manual: plan.manual,
  };
  writeAppliedArt(dir, [applied]);
  return { dir, applied };
}

const status = (dir: string) => projectStatus(detectProject(dir, templates));

describe("the art in the project's status", () => {
  it("tt_status says there is art and that it has not been hardened since", () => {
    const { dir } = withArt();
    const text = statusText(status(dir));
    expect(text).toMatch(
      /Art: art tt_um_octocat_adder_art, 32 squares wide at \(24\.2, 30\) µm: not hardened since it was applied/,
    );
    const plain = createdFixture("sky", join(tmp.path, `p${n++}`));
    expect(statusText(status(plain))).not.toMatch(/Art:/);
  });

  it("is hardened since only after a passed, current harden that started after the art", () => {
    const { dir } = withArt();
    expect(
      artState(dir, "digital", "tt_um_octocat_adder", {
        status: "passed",
        startedAt: "2026-11-28T09:00:00Z",
      }).hardenedSince,
    ).toBe(false);
    expect(
      artState(dir, "digital", "tt_um_octocat_adder", {
        status: "stale",
        startedAt: "2026-11-28T11:00:00Z",
      }).hardenedSince,
    ).toBe(false);
    const s = artState(dir, "digital", "tt_um_octocat_adder", {
      status: "passed",
      startedAt: "2026-11-28T11:00:00Z",
    });
    expect(s.hardenedSince).toBe(true);
    expect(s.line).toMatch(/hardened since it was applied/);
  });

  it("applying the art makes a passed harden stale: macros/** is one of its inputs", () => {
    const template = templates.find((t) => t.id === "sky");
    const harden = template?.stages.find((s) => s.id === "harden");
    expect(harden?.inputs).toContain("macros/**");
    for (const id of ["precheck", "viewer"])
      expect(template?.stages.find((s) => s.id === id)?.inputs).toContain("macros/**");
  });

  it("says when a file the art wrote is missing", () => {
    const { dir, applied } = withArt();
    writeFileSync(join(dir, "macros", "keep"), "");
    const lef = applied.files.find((f) => f.path.endsWith(".lef"))?.path ?? "";
    require("node:fs").rmSync(join(dir, lef));
    expect(artState(dir, "digital", "tt_um_octocat_adder").line).toMatch(
      /\.lef missing; run \/chip-art to apply it again/,
    );
  });

  it("the dashboard has an Art row", () => {
    const { dir } = withArt();
    const theme = loadTheme("tapeloop-dark") as never;
    const k = ink(theme, { color: "truecolor", glyphs: "unicode", corners: "round" } as never);
    const view = flowView(status(dir));
    expect(view.art?.done).toBe(false);
    const text = dashboardPanel(view, 140, 50, { selected: 0, detail: false, scroll: 0 }, k)
      .lines.map((l) => stripTerminalSequences(l))
      .join("\n");
    expect(text).toMatch(/Art\s+tt_um_octocat_adder_art/);
  });

  it("artStateWords names the style from STYLES rather than old 'dithering on/off'", () => {
    const { dir } = withArt();
    const text = artStateWords(status(dir)).join("\n");
    expect(text).toMatch(
      /; style (Brightness|Colour counts as dark|Outline|Shaded \(clustered dots\)|Shaded \(old dithering\)|Pixel art);/,
    );
    expect(text).not.toMatch(/dithering (on|off)/);
  });
});

describe("tt_art", () => {
  function fakePi() {
    const events = createEventBus();
    const tools = new Map<
      string,
      { execute: (...a: unknown[]) => Promise<{ content: { text: string }[] }> }
    >();
    const pi = { events, registerTool: (t: { name: string }) => tools.set(t.name, t as never) };
    return { pi: pi as unknown as ExtensionAPI, tools, events };
  }

  it("reads the art's state, and says plainly that it has no art when there is none", async () => {
    const { dir } = withArt();
    const f = fakePi();
    registerArtTool(f.pi, projectModel(f.events));
    const r = await f.tools
      .get("tt_art")
      ?.execute("1", { action: "status" }, undefined, undefined, { cwd: dir } as ExtensionContext);
    const text = r?.content[0]?.text ?? "";
    expect(text).toMatch(/Art: art tt_um_octocat_adder_art/);
    expect(text).toMatch(/Files written: macros\/tt_um_octocat_adder_art\.gds/);
    // The style by its one name (styles.ts), never "dithering on/off".
    expect(text).toMatch(
      /; style (Brightness|Colour counts as dark|Outline|Shaded \(clustered dots\)|Shaded \(old dithering\)|Pixel art);/,
    );
    expect(text).not.toMatch(/dithering (on|off)/);
    const plain = createdFixture("sky", join(tmp.path, `p${n++}`));
    const r2 = await f.tools
      .get("tt_art")
      ?.execute("2", { action: "status" }, undefined, undefined, {
        cwd: plain,
      } as ExtensionContext);
    expect(r2?.content[0]?.text).toMatch(/no silicon art.*\/chip-art/);
  });

  it("does not run the real check without the macro LEF where CI's precheck reads the LEF", async () => {
    const { dir } = withArt();
    rmSync(join(dir, "macros", "tt_um_octocat_adder_art.lef"));
    const f = fakePi();
    registerArtTool(f.pi, projectModel(f.events));
    const r = await f.tools
      .get("tt_art")
      ?.execute("1", { action: "check" }, undefined, undefined, { cwd: dir } as ExtensionContext);
    expect(r?.content[0]?.text).toMatch(
      /Real check not run: macros\/tt_um_octocat_adder_art\.lef is missing, and CI's precheck reads the LEF on sky130A/,
    );
  });

  it("offers only status and check: it cannot place, change or remove art", () => {
    const f = fakePi();
    registerArtTool(f.pi, projectModel(f.events));
    const tool = f.tools.get("tt_art") as unknown as {
      parameters: { properties: { action: { anyOf: { const: string }[] } } };
      description: string;
    };
    expect(tool.parameters.properties.action.anyOf.map((a) => a.const)).toEqual([
      "status",
      "check",
    ]);
    expect(tool.description).toMatch(/never places, changes or removes art/);
  });
});
