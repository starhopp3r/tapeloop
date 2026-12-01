// /chip-art in a real terminal (ADR 0013; ADR 0006 and ADR 0013, Amendments, 2026-12-01), with the
// stand-in renderer and picture reader (fixtures/fake-klayout.cjs) and a docker that has no images,
// on sky130A, ihp-sg13cmos5l, gf180mcuD and SKY analog:
// - the whole flow with the arrow keys, Enter and Esc only: a picture from the project's list, a
//   style, adjusted, placed, written; the step bar; going back keeps the settings; the Place step's
//   two kinds of focus said on screen;
// - the four style previews named at several screen sizes, and the panel wholly on screen at every
//   size, every frame;
// - the hints never hold a bare letter, and no line under the picture is cut with "…";
// - reopening as left and removing exactly; a terminal without pictures.
// The real tools are in packages/shared/test/integration/art.test.ts and chip-art-live.test.ts.
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { loadPins, pdkRootFor, STYLES, toolDirs } from "@tapeloop/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createdFixture } from "../../../shared/test/helpers.ts";
import { makeSandbox, type Sandbox } from "../helpers.ts";
import { answerPlain, kittyTerminal, PLACEHOLDER } from "../kitty-terminal.ts";
import { PtySession } from "../pty.ts";
import { frames, LiveScreen, type Screen } from "../screen.ts";

const FAKE = new URL("../fixtures/fake-klayout.cjs", import.meta.url);
const FIX = new URL("../../../shared/test/fixtures/", import.meta.url).pathname;
const settle = (ms = 400) => new Promise((r) => setTimeout(r, ms));

const UP = "\x1b[A";
const DOWN = "\x1b[B";
const RIGHT = "\x1b[C";
const LEFT = "\x1b[D";
const ENTER = "\r";
const ESC = "\x1b";

const CASES = [
  { template: "sky", pdk: "sky130A", def: "sky", top: "tt_um_octocat_adder" },
  { template: "ihp", pdk: "ihp-sg13cmos5l", def: "ihp", top: "tt_um_octocat_adder" },
  { template: "gf", pdk: "gf180mcuD", def: "gf", top: "tt_um_octocat_adder" },
  { template: "sky-analog", pdk: "sky130A", def: undefined, top: "tt_um_tapeloop_analog" },
] as const;
type Case = (typeof CASES)[number];

interface Project {
  dir: string;
  env: Record<string, string>;
  cell: string;
}

/** A project of a template (hardened, or analog exported), the stand-in tools, a picture in it. */
function project(sb: Sandbox, c: Case = CASES[0]): Project {
  let dir: string;
  if (c.def) {
    dir = createdFixture(c.template, sb.cwd);
    mkdirSync(join(dir, "runs/wokwi/final/gds"), { recursive: true });
    mkdirSync(join(dir, "runs/wokwi/final/def"), { recursive: true });
    writeFileSync(join(dir, `runs/wokwi/final/gds/${c.top}.gds`), "not really a GDS");
    copyFileSync(
      join(FIX, "art", "def", `${c.def}.def`),
      join(dir, `runs/wokwi/final/def/${c.top}.def`),
    );
  } else {
    dir = join(sb.cwd, "analog");
    cpSync(join(FIX, "analog", "project"), dir, { recursive: true });
    mkdirSync(join(dir, ".tapeloop"), { recursive: true });
    writeFileSync(
      join(dir, ".tapeloop/project.json"),
      `${JSON.stringify({ schemaVersion: 1, template: "sky-analog", pdk: "sky130A" }, null, 2)}\n`,
    );
  }
  const dirs = toolDirs(sb.home);
  for (const venv of ["klayout-0.30.8", "pillow-13.0.0"]) {
    const bin = join(dirs.venvs, venv, "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "python"), `#!${process.execPath}\n${readFileSync(FAKE, "utf8")}`);
    chmodSync(join(bin, "python"), 0o755);
  }
  const pin = loadPins().templates[c.template];
  if (!pin) throw new Error(c.template);
  const tech = join(pdkRootFor(dirs, pin), c.pdk, "libs.tech", "klayout", "tech");
  mkdirSync(tech, { recursive: true });
  writeFileSync(join(tech, `${c.pdk}.lyp`), "<layer-properties/>\n");
  // A docker that has no images, so nothing real runs; the check image is declined.
  const bin = join(sb.root, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "docker"), "#!/bin/sh\necho 'Error: No such image' >&2\nexit 1\n");
  chmodSync(join(bin, "docker"), 0o755);
  mkdirSync(join(sb.home, ".tapeloop"), { recursive: true });
  writeFileSync(
    join(sb.home, ".tapeloop", "tapeloop.json"),
    JSON.stringify({ art: { checkImage: "declined" } }),
  );
  // A picture in the project, so the Picture step lists it.
  writeFileSync(join(dir, "logo.png"), Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"));
  return {
    dir,
    cell: `${c.top}_art`,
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

/** The hints row (the last text row inside the panel). */
function hintsRow(s: Screen): string {
  const f = panelIn(s);
  if (!f || f.bottom < 1) return "";
  return (s.rows[f.bottom - 1] ?? "").replace(/^[\s│]+|[\s│]+$/g, "").replace(/\s+rendering…$/, "");
}

/** A bare letter: a single letter that is not "q" with "close". */
function bare(hint: string): boolean {
  return hint.split(" · ").some((part) => {
    const t = part.trim().split(/\s+/);
    return t.some(
      (tok, i) =>
        /^[A-Za-z]$/.test(tok) && !(tok === "q" && t[i + 1] === "close") && !(tok === "a" && i > 0),
    );
  });
}

/** Waits for text that appears after this point of the session. */
async function fresh(s: PtySession, needle: string, timeoutMs = 30_000): Promise<void> {
  const from = s.text().length;
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (s.text().slice(from).includes(needle)) return;
    await settle(50);
  }
  throw new Error(`"${needle}" did not appear`);
}

async function keys(s: PtySession, list: readonly string[], ms = 150): Promise<void> {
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

  for (const c of CASES)
    it(`${c.template} (${c.pdk}): the whole flow with the arrows, Enter and Esc alone; the step bar; back keeps the settings; the four previews at several sizes; Place's focus; wholly on screen at every size`, async () => {
      const p = project(sb, c);
      const cols = 150;
      const rows = 46;
      const s = new PtySession({ ...sb, cwd: p.dir }, ["--tui-mode", "fullscreen"], p.env, {
        cols,
        rows,
        raw: true,
      });
      const term = kittyTerminal(s);
      const live = new LiveScreen(cols, rows);
      const problems: string[] = [];
      let last: Screen | undefined;
      const look = async (at: string) => {
        const all = await live.feed(s.raw);
        last = all.at(-1) ?? last;
        for (const [i, sc] of all.entries()) {
          const f = panelIn(sc);
          if (!f) continue;
          if (f.title < 0 || f.bottom < 0 || f.bottom >= live.rows)
            problems.push(`${at} ${i}: rows ${f.title}–${f.bottom}`);
          if (f.left < 0 || f.right >= live.cols)
            problems.push(`${at} ${i}: columns ${f.left}–${f.right}`);
          for (const [y, r] of sc.rows.entries())
            if (r.includes(PLACEHOLDER) && (y <= f.title || y >= f.bottom))
              problems.push(`${at} ${i}: picture outside at ${y}`);
          const h = hintsRow(sc);
          if (bare(h)) problems.push(`${at} ${i}: a bare letter in "${h}"`);
          for (const r of sc.rows.slice(Math.max(0, f.bottom - 4), f.bottom))
            if (r.replace(/rendering…/g, "").includes("…"))
              problems.push(`${at} ${i}: cut "${r.trim()}"`);
        }
        return (last?.rows ?? []).join("\n");
      };
      const until = async (re: RegExp, at: string, ms = 20_000) => {
        const end = Date.now() + ms;
        while (Date.now() < end) {
          if (re.test(await look(at))) return;
          await settle(100);
        }
        throw new Error(`${at}: ${re} not on screen:\n${(last?.rows ?? []).join("\n")}`);
      };
      const sent: string[] = [];
      const press = async (...ks: string[]) => {
        for (const k of ks) sent.push(k);
        await keys(s, ks);
      };
      try {
        await s.waitForText("Chip design harness for Tiny Tapeout");
        await s.command("/chip-art");
        await until(/● 1 Picture/, "opened", 60_000);
        // The picture found in the project, chosen with ↓ and opened with Enter.
        await until(/logo\.png/, "listed");
        await press(DOWN, ENTER);
        await until(/● 2 Style/, "style");
        for (const st of STYLES)
          await until(new RegExp(st.name.replace(/[()]/g, "\\$&")), `named ${st.id}`);
        // The four previews at several sizes: named, and the panel in view.
        for (const [w, h] of [
          [200, 50],
          [110, 36],
          [80, 30],
          [150, 46],
        ] as const) {
          live.resize(w, h);
          term.resize(w, h);
          await settle(900);
          await until(
            /› (Brightness|Colour counts as dark|Outline|Shaded \(clustered dots\))/,
            `style at ${w}×${h}`,
          );
        }
        await press(RIGHT, ENTER);
        await until(/● 3 Adjust/, "adjust");
        const cutoff = async () =>
          Number((await look("cut-off")).match(/Cut-off\s+‹?\s*(\d+)/)?.[1]);
        const before = await cutoff();
        await press(RIGHT);
        await until(new RegExp(`Cut-off\\s+‹ ${before + 1}`), "cut-off changed");
        // Back to the picture and forward again: the setting is kept.
        await press(ESC, ESC);
        await until(/● 1 Picture/, "back to the picture");
        await press(ENTER, ENTER);
        await until(/● 3 Adjust/, "forward to adjust");
        await until(new RegExp(`Cut-off\\s+‹ ${before + 1}`), "cut-off kept");
        await press(ENTER);
        await until(/● 4 Place/, "place");
        await until(/Arrows move the art\. Enter: its settings\./, "moving");
        const left = async () => (await look("left edge")).match(/Left edge\s+(-?[\d.]+) µm/)?.[1];
        const x0 = await left();
        expect(x0).toBeDefined();
        await press(LEFT);
        const end = Date.now() + 10_000;
        while ((await left()) === x0 && Date.now() < end) await settle(100);
        expect(await left()).not.toBe(x0);
        await press(ENTER);
        await until(/Arrows choose a setting\./, "the settings");
        await press(DOWN, UP, ESC);
        await until(/Arrows move the art\./, "moving again");
        // Through Place's settings to Apply, and the one confirmation.
        await press(ENTER, ENTER);
        await until(/● 5 Apply/, "apply");
        await until(/Keep a copy of the picture/, "the copy asked");
        // Resizes in Place and Apply: still wholly on screen.
        for (const [w, h] of [
          [100, 34],
          [70, 26],
          [150, 46],
        ] as const) {
          live.resize(w, h);
          term.resize(w, h);
          await settle(900);
          await look(`apply at ${w}×${h}`);
        }
        await press(ENTER);
        await until(/Applied\.|Export the layout now\?/, "applied");
        await press(ESC);
        await settle(500);
        if (c.def) expect(existsSync(join(p.dir, `macros/${p.cell}.gds`))).toBe(true);
        else expect(existsSync(join(p.dir, `mag/${p.cell}.mag`))).toBe(true);
        const art = JSON.parse(readFileSync(join(p.dir, ".tapeloop/project.json"), "utf8")).art;
        expect(art[0].conversion.threshold).toBe(before + 1);
        expect(JSON.stringify(art)).not.toContain(sb.root);
        for (const k of sent) expect([UP, DOWN, LEFT, RIGHT, ENTER, ESC]).toContain(k);
        expect(problems.slice(0, 5).join("\n")).toBe("");
      } finally {
        term.stop();
        await s.quit();
      }
    }, 240_000);

  it("reopens the art as it was left, and removes it exactly with the arrows and Enter", async () => {
    const p = project(sb);
    const original = ["src/config.json", "src/project.v", "test/Makefile"].map((f) =>
      readFileSync(join(p.dir, f), "utf8"),
    );
    const s = new PtySession({ ...sb, cwd: p.dir }, [], p.env, { cols: 150, rows: 46 });
    const term = kittyTerminal(s);
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      await s.command("/chip-art");
      await s.waitForText("● 1 Picture", 60_000);
      await keys(s, [DOWN, ENTER]);
      await s.waitForText("● 2 Style");
      await keys(s, [ENTER, ENTER, ENTER, ENTER]);
      await s.waitForText("● 5 Apply");
      await keys(s, [ENTER]);
      await s.waitForText("Applied.");
      await keys(s, [ESC, "q"]);
      await settle(800);
      expect(existsSync(join(p.dir, `macros/${p.cell}.gds`))).toBe(true);
      const reopened = fresh(s, "● 4 Place", 60_000);
      await s.command("/chip-art");
      await reopened;
      await settle(600);
      const listed = fresh(s, "Remove the art from this project");
      await keys(s, [ESC, ESC, ESC]);
      await listed;
      // ↑ from the first row wraps to the last: the removal.
      await keys(s, [UP]);
      const shown = fresh(s, "Remove the art: these changes");
      await keys(s, [ENTER]);
      await shown;
      const removed = fresh(s, "Removed:");
      await keys(s, [ENTER]);
      await removed;
      await keys(s, [ESC, ESC]);
      await settle(800);
      expect(
        ["src/config.json", "src/project.v", "test/Makefile"].map((f) =>
          readFileSync(join(p.dir, f), "utf8"),
        ),
      ).toEqual(original);
      expect(existsSync(join(p.dir, "macros"))).toBe(false);
      expect(
        JSON.parse(readFileSync(join(p.dir, ".tapeloop/project.json"), "utf8")).art,
      ).toBeUndefined();
    } finally {
      term.stop();
      await s.quit();
    }
  }, 180_000);

  it("in a narrow terminal the hints keep the way out, never a bare letter; ? lists every key", async () => {
    const p = project(sb);
    const s = new PtySession({ ...sb, cwd: p.dir }, [], p.env, { cols: 70, rows: 34 });
    const term = kittyTerminal(s);
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      await s.command("/chip-art");
      await s.waitForText("Picture", 60_000);
      await keys(s, [DOWN, ENTER]);
      await s.waitForText("Style");
      await keys(s, [ENTER, ENTER]);
      await settle(600);
      const sc = (await frames(s.raw, 70, 34)).at(-1);
      const h = sc ? hintsRow(sc) : "";
      expect(h).toMatch(/q close|esc back/);
      expect(bare(h)).toBe(false);
      await keys(s, ["?"]);
      await s.waitForText("All keys");
      await keys(s, [ESC, "q"]);
    } finally {
      term.stop();
      await s.quit();
    }
  }, 120_000);

  it("in a terminal without pictures gives the numbers and the same steps, and s saves a picture", async () => {
    const p = project(sb);
    const s = new PtySession({ ...sb, cwd: p.dir }, [], p.env, { cols: 120, rows: 40 });
    const stop = answerPlain(s);
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      await s.command("/chip-art");
      await s.waitForText("Picture", 30_000);
      await keys(s, [DOWN, ENTER]);
      await s.waitForText("cannot show pictures");
      await keys(s, [ENTER, ENTER]);
      const saved = fresh(s, "Saved ");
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
