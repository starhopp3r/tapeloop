// /chip-art in a real terminal (ADR 0013), with the stand-in renderer and picture reader
// (fixtures/fake-klayout.cjs) and a docker that has no images: the first-use offer of the check
// image is declined and remembered; the picture is given as a path dropped onto the terminal; every
// key of the conversion and placing steps; typed values; applying writes the files and edits;
// /chip-art reopens the art as it was left; removing restores every edited file. Every frame keeps
// the panel wholly on screen, through a series of sizes too. A terminal without pictures gets the
// same controls with the numbers. The real tools are in packages/shared/test/integration/art.test.ts.
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createdFixture } from "../../../shared/test/helpers.ts";
import { makeSandbox, type Sandbox } from "../helpers.ts";
import { answerKitty, answerPlain, kittyTerminal, PLACEHOLDER } from "../kitty-terminal.ts";
import { PtySession } from "../pty.ts";
import { frames, LiveScreen, type Screen } from "../screen.ts";

const FAKE = new URL("../fixtures/fake-klayout.cjs", import.meta.url);
const SKY_DEF = new URL("../../../shared/test/fixtures/art/def/sky.def", import.meta.url);
const TOP = "tt_um_octocat_adder";
const CELL = `${TOP}_art`;
const settle = (ms = 400) => new Promise((r) => setTimeout(r, ms));

interface Project {
  dir: string;
  log: string;
  picture: string;
  env: Record<string, string>;
}

/** A hardened sky project (its GDS and DEF), the stand-in Pythons, a PDK layer file, a picture. */
function project(sb: Sandbox): Project {
  const dir = createdFixture("sky", sb.cwd);
  mkdirSync(join(dir, "runs/wokwi/final/gds"), { recursive: true });
  mkdirSync(join(dir, "runs/wokwi/final/def"), { recursive: true });
  writeFileSync(join(dir, `runs/wokwi/final/gds/${TOP}.gds`), "not really a GDS");
  copyFileSync(SKY_DEF, join(dir, `runs/wokwi/final/def/${TOP}.def`));
  const tools = join(sb.home, ".tapeloop", "toolchain");
  for (const venv of ["klayout-0.30.8", "pillow-13.0.0"]) {
    const bin = join(tools, "venvs", venv, "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "python"), `#!${process.execPath}\n${readFileSync(FAKE, "utf8")}`);
    chmodSync(join(bin, "python"), 0o755);
  }
  const tech = join(tools, "pdk", "librelane-3.0.14", "sky130A", "libs.tech", "klayout", "tech");
  mkdirSync(tech, { recursive: true });
  writeFileSync(join(tech, "sky130A.lyp"), "<layer-properties/>\n");
  // A docker that has no images, so the check image is offered and nothing real runs.
  const bin = join(sb.root, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "docker"), "#!/bin/sh\necho 'Error: No such image' >&2\nexit 1\n");
  chmodSync(join(bin, "docker"), 0o755);
  const pics = join(sb.root, "My Pictures");
  mkdirSync(pics, { recursive: true });
  const picture = join(pics, "logo (1).png");
  writeFileSync(picture, Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"));
  return {
    dir,
    log: join(sb.root, "fake-klayout.log"),
    picture,
    env: {
      FAKE_KLAYOUT_LOG: join(sb.root, "fake-klayout.log"),
      PATH: `${bin}:${process.env.PATH ?? ""}`,
    },
  };
}

/** The panel in one frame: its border rows and columns. */
function panelIn(s: Screen) {
  const title = s.rows.findIndex((r) => r.includes("╭─ Chip art · "));
  if (title < 0) return undefined;
  const bottom = s.rows.findIndex((r, i) => i > title && r.includes("╰"));
  const row = s.rows[title] ?? "";
  return { title, bottom, left: [...row].indexOf("╭"), right: [...row].lastIndexOf("╮") };
}

/** Waits for text that appears after this point of the session. */
async function fresh(s: PtySession, needle: string, timeoutMs = 20_000): Promise<void> {
  const from = s.text().length;
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (s.text().slice(from).includes(needle)) return;
    await settle(50);
  }
  throw new Error(`"${needle}" did not appear`);
}

async function keys(s: PtySession, list: string[], ms = 120): Promise<void> {
  for (const k of list) {
    s.write(k);
    await settle(ms);
  }
}

describe("/chip-art in a terminal", () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = makeSandbox();
  });
  afterEach(() => sb.cleanup());

  it("takes a dropped path, offers the check image only when the first real check is needed, every key, typed values, shows the art before writing, applies, reopens as left and removes exactly", async () => {
    const p = project(sb);
    const original = ["src/config.json", "src/project.v", "test/Makefile"].map((f) =>
      readFileSync(join(p.dir, f), "utf8"),
    );
    const cols = 120;
    const rows = 40;
    const s = new PtySession({ ...sb, cwd: p.dir }, [], p.env, { cols, rows });
    const stop = answerKitty(s);
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      await s.command("/chip-art");
      await s.waitForText("Chip art · tt_um_octocat_adder", 30_000);
      await s.waitForText("The picture");
      // Nothing is offered before there is a picture.
      expect(s.text()).not.toContain("Check the art with CI's own precheck rules?");
      expect(s.text()).toContain("strokes at least two squares thick");
      // A path as a terminal pastes a dropped file: spaces and brackets escaped.
      const dropped = p.picture.replace(/([ ()])/g, "\\$1");
      s.write(dropped);
      await settle();
      await keys(s, ["\r"]);
      await s.waitForText("pixel art · cut-off 128");
      expect(readFileSync(p.log, "utf8")).toContain(`decode ${p.picture}`);
      expect(s.text()).toContain("Taken for pixel art");
      // The first real check is needed once the art is still: its setup is offered now.
      await s.waitForText("Check the art with CI's own precheck rules?", 10_000);
      expect(s.text()).toContain("about 1.5 GB once built");
      await keys(s, ["n"]);
      await settle(300);
      expect(
        JSON.parse(readFileSync(join(sb.home, ".tapeloop", "tapeloop.json"), "utf8")).art
          .checkImage,
      ).toBe("declined");
      await keys(s, ["\x1b[C", "\x1b[1;2C"]);
      await s.waitForText("cut-off 139");
      // Pixel art off: the styles, keep lines and its weight, square size.
      await keys(s, ["P"]);
      await s.waitForText("keep lines");
      await keys(s, ["t", "t", "t", "t", "k", "k", ")", "(", "n", "n", "d", "d", "]", "["]);
      await keys(s, ["b", "b", "v", "v", "v"]);
      // Not offered by itself again; R offers it.
      await settle(1500);
      const offered = fresh(s, "Check the art with CI's own precheck rules?");
      await keys(s, ["R"]);
      await offered;
      await keys(s, ["\x1b"]);
      await keys(s, ["\r"]);
      await s.waitForText("squares of 0.49 µm");
      // Moving, resizing, turning, fitting, resetting, panning, the least power-line cost.
      await keys(s, [
        "\x1b[C",
        "\x1b[1;2C",
        "\x1b[A",
        "\x1b[1;2B",
        "]",
        "[",
        "}",
        "{",
        ".",
        ",",
        ">",
        "<",
      ]);
      const toGap = fresh(s, "(fit: largest gap)");
      await keys(s, ["p"]);
      await toGap;
      const back = fresh(s, "(fit: whole free space)");
      await keys(s, ["p", "r"]);
      await back;
      expect(s.text()).toMatch(/Power lines clear \d+% of the picture/);
      await keys(s, ["g", "\t", "\x1b[C", "\t"]);
      // r started again as pixel art (the picture's own start): off again for any angle.
      await keys(s, ["c", "P", "\r"]);
      await s.waitForText("keep lines");
      // Drawings: a blank sheet and the art at one pixel per square.
      const sheet = fresh(s, "Saved .tapeloop/art/");
      await keys(s, ["w"]);
      await sheet;
      await keys(s, ["W"]);
      // Every key, in the drawing area.
      await keys(s, ["?"]);
      await s.waitForText("All keys");
      await keys(s, ["\x1b"]);
      // Exact values: x, y, width and angle.
      await keys(s, ["e"]);
      await s.waitForText("Exact values");
      const clear = Array.from({ length: 10 }, () => "\x7f");
      await keys(
        s,
        [
          ...clear,
          ..."30",
          "\t",
          ...clear,
          ..."40",
          "\t",
          ...clear,
          ..."20",
          "\t",
          ...clear,
          ..."-15",
        ],
        30,
      );
      const typed = fresh(s, "x 30.00 y 40.00 µm");
      await keys(s, ["\r"]);
      await typed;
      expect(s.text()).toContain("15° anticlockwise");
      // Apply: the art itself and the copy question first, then the changes, then writing.
      await keys(s, ["\r"]);
      await s.waitForText("This is what will be written");
      await keys(s, ["y"]);
      await s.waitForText("Apply the art: these changes");
      expect(s.text()).toContain("macros/tt_um_octocat_adder_art.gds");
      expect(s.text()).toContain("real check has not run");
      const applied = fresh(s, "Applied.");
      await keys(s, ["\r"]);
      await applied;
      expect(s.text()).toContain("Nothing was committed");
      expect(s.text()).toContain("will not show the art");
      const docs = fresh(s, "Saved docs/tt_um_octocat_adder_art.png");
      await keys(s, ["y"]);
      await docs;
      await keys(s, ["\r", "q"]);
      await settle(800);
      for (const f of [
        `macros/${CELL}.gds`,
        `macros/${CELL}.lef`,
        `macros/${CELL}.source.png`,
        `test/${CELL}_blackbox.v`,
        `docs/${CELL}.png`,
      ])
        expect(existsSync(join(p.dir, f)), f).toBe(true);
      expect(readFileSync(join(p.dir, "src/config.json"), "utf8")).toMatch(
        /"location": \[30, 40\]/,
      );
      const art = JSON.parse(readFileSync(join(p.dir, ".tapeloop/project.json"), "utf8")).art;
      expect(art[0].placement).toMatchObject({ x: 30, y: 40, angle: -15 });
      expect(JSON.stringify(art)).not.toContain(sb.root); // no path from this computer in the project

      // Reopened as left; then removed, the docs picture too.
      await s.command("/chip-art");
      await fresh(s, "x 30.00 y 40.00 µm", 30_000);
      await keys(s, ["x"]);
      await s.waitForText("Remove the art: these changes");
      const removed = fresh(s, "Removed:");
      await keys(s, ["\r"]);
      await removed;
      await keys(s, ["\r", "\x1b"]);
      await settle(800);
      expect(
        ["src/config.json", "src/project.v", "test/Makefile"].map((f) =>
          readFileSync(join(p.dir, f), "utf8"),
        ),
      ).toEqual(original);
      expect(existsSync(join(p.dir, "macros"))).toBe(false);
      expect(existsSync(join(p.dir, `docs/${CELL}.png`))).toBe(false);
      expect(
        JSON.parse(readFileSync(join(p.dir, ".tapeloop/project.json"), "utf8")).art,
      ).toBeUndefined();

      // Every frame: the panel wholly on screen.
      for (const sc of await frames(s.raw, cols, rows)) {
        const f = panelIn(sc);
        if (!f) continue;
        expect(f.title).toBeGreaterThanOrEqual(0);
        expect(f.bottom).toBeLessThan(rows);
        expect(f.left).toBeGreaterThanOrEqual(0);
        expect(f.right).toBeLessThan(cols);
      }
    } finally {
      stop();
      await s.quit();
    }
  }, 180_000);

  it("keeps the key hints whole in a narrow terminal: the way out and ? for every key", async () => {
    const p = project(sb);
    mkdirSync(join(sb.home, ".tapeloop"), { recursive: true });
    writeFileSync(
      join(sb.home, ".tapeloop", "tapeloop.json"),
      JSON.stringify({ art: { checkImage: "declined" } }),
    );
    const s = new PtySession({ ...sb, cwd: p.dir }, [], p.env, { cols: 70, rows: 34 });
    const stop = answerKitty(s);
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      await s.command("/chip-art");
      await s.waitForText("The picture", 30_000);
      s.write(p.picture);
      await keys(s, ["\r"]);
      await s.waitForText("cut-off 128");
      await keys(s, ["\r"]);
      await s.waitForText("squares of 0.49 µm");
      await settle(400);
      const sc = (await frames(s.raw, 70, 34)).at(-1);
      const keysRow = sc?.rows.find((r) => r.includes("? ")) ?? "";
      expect(keysRow).toMatch(/\? (all )?keys/);
      expect(keysRow).toMatch(/q( close)?/);
      await keys(s, ["?"]);
      await s.waitForText("All keys");
      await keys(s, ["\x1b", "q"]);
    } finally {
      stop();
      await s.quit();
    }
  }, 120_000);

  it("stays wholly on screen through a series of sizes and keeps the art as it was", async () => {
    const p = project(sb);
    mkdirSync(join(sb.home, ".tapeloop"), { recursive: true });
    writeFileSync(
      join(sb.home, ".tapeloop", "tapeloop.json"),
      JSON.stringify({ art: { checkImage: "declined" } }),
    );
    const s = new PtySession({ ...sb, cwd: p.dir }, ["--tui-mode", "fullscreen"], p.env, {
      cols: 120,
      rows: 40,
      raw: true,
    });
    const term = kittyTerminal(s, { width: 10, height: 20 });
    const live = new LiveScreen(120, 40);
    const problems: string[] = [];
    let last: Screen | undefined;
    const check = async (at: string) => {
      const all = await live.feed(s.raw);
      last = all.at(-1) ?? last;
      for (const [i, sc] of all.entries()) {
        const f = panelIn(sc);
        if (!f) continue;
        if (f.title < 0 || f.bottom < 0 || f.bottom >= live.rows)
          problems.push(`${at} ${i}: rows ${f.title}–${f.bottom} of ${live.rows}`);
        if (f.left < 0 || f.right >= live.cols)
          problems.push(`${at} ${i}: columns ${f.left}–${f.right} of ${live.cols}`);
        for (const [y, r] of sc.rows.entries())
          if (r.includes(PLACEHOLDER) && (y <= f.title || y >= f.bottom))
            problems.push(`${at} ${i}: picture outside the panel at row ${y}`);
      }
    };
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      await s.command("/chip-art");
      await s.waitForText("The picture", 30_000);
      s.write(p.picture);
      await keys(s, ["\r"]);
      await s.waitForText("cut-off 128");
      await keys(s, ["\r"]);
      await s.waitForText("squares of 0.49 µm");
      await keys(s, ["\x1b[1;2C", "]"]);
      await check("opened");
      for (const [c, r] of [
        [100, 34],
        [80, 26],
        [70, 22],
        [60, 20],
        [40, 14],
        [140, 44],
        [120, 40],
      ] as const) {
        // What was drawn for the old size is read at the old size first (a slow runner may still be
        // sending the last sharp picture), as view-chip.test.ts does.
        await settle(400);
        await check(`before ${c}×${r}`);
        live.resize(c, r);
        term.resize(c, r);
        await settle(900);
        await check(`${c}×${r}`);
      }
      expect(problems).toEqual([]);
      const text = last?.rows.join("\n") ?? "";
      expect(text).toMatch(/squares of 0\.49 µm/);
      await keys(s, ["q"]);
    } finally {
      term.stop();
      await s.quit();
    }
  }, 120_000);

  it("in a terminal without pictures gives the numbers and the same keys, and s saves a picture", async () => {
    const p = project(sb);
    mkdirSync(join(sb.home, ".tapeloop"), { recursive: true });
    writeFileSync(
      join(sb.home, ".tapeloop", "tapeloop.json"),
      JSON.stringify({ art: { checkImage: "declined" } }),
    );
    const s = new PtySession({ ...sb, cwd: p.dir }, [], p.env, { cols: 120, rows: 40 });
    const stop = answerPlain(s);
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      await s.command("/chip-art");
      await s.waitForText("The picture", 30_000);
      s.write(p.picture);
      await keys(s, ["\r"]);
      await s.waitForText("cut-off 128");
      await keys(s, ["\r"]);
      await s.waitForText("cannot show pictures");
      await keys(s, ["\x1b[C"]);
      const saved = fresh(s, "Saved .tapeloop/views/saved/");
      await keys(s, ["s"]);
      await saved;
      expect(s.raw).not.toContain(PLACEHOLDER);
      await keys(s, ["q"]);
    } finally {
      stop();
      await s.quit();
    }
  }, 120_000);
});
