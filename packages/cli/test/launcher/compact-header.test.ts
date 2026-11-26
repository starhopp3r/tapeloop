// The compact header above the flow rail, in a real terminal (ADR 0006, Amendments, 2026-11-24, note
// of 2026-11-26): once work starts, a project's line starts with its title at the margin, and
// outside a project there is no line. The rail, the input box and the footer stay where they were.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isolateGit } from "../../../shared/test/helpers.ts";
import { buildState } from "../../../tapeloop-pack/test/ui-states.ts";
import { FAUX_ARGS, makeSandbox, type Sandbox } from "../helpers.ts";
import { PtySession } from "../pty.ts";
import { frames } from "../screen.ts";

const ROWS = 40;
const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

let sb: Sandbox;
let restoreGit: () => void;
beforeAll(() => {
  sb = makeSandbox();
  restoreGit = isolateGit(sb.root);
});
afterAll(() => {
  restoreGit();
  sb.cleanup();
});

/** The screen's rows before and after the first prompt has run. */
async function beforeAndAfter(cwd: string, cols: number) {
  const s = new PtySession({ ...sb, cwd }, FAUX_ARGS, {}, { raw: true, cols, rows: ROWS });
  try {
    await s.waitForText("Chip design harness for Tiny Tapeout");
    await settle(800);
    const before = (await frames(s.raw, cols, ROWS)).at(-1)?.rows ?? [];
    s.write("go\r");
    await s.waitForText("pong from faux model");
    await settle(800);
    const after = (await frames(s.raw, cols, ROWS)).at(-1)?.rows ?? [];
    return { before, after };
  } finally {
    await s.quit();
  }
}

/** Where the input box's rules and the footer are, by row: they must not move. */
const bottom = (rows: string[]) => ({
  rules: rows.flatMap((r, i) => (/^─{20,}/.test(r) ? [i] : [])),
  footer: rows.findLastIndex((r) => r.trim() !== ""),
});

describe("the compact header", () => {
  for (const cols of [100, 60, 50]) {
    it(`starts with the project's title at ${cols} columns, and nothing below it moves`, async () => {
      const cwd = buildState("sky", "fresh", join(sb.root, `in-${cols}`), Date.now() - 60_000);
      const { before, after } = await beforeAndAfter(cwd, cols);
      const header = after.find((r) => r.includes(" · sky130A · "));
      expect(header?.trimEnd()).toBe(" Adder · tt_um_octocat_adder · sky130A · 1x1");
      // The old header began " TapeLoop · "; Pi's own notes may wrap a line onto "TapeLoop …".
      expect(after.join("\n")).not.toMatch(/^ TapeLoop · /m);
      // The rail is directly under it, and the rail, input box and footer keep their rows.
      const at = after.indexOf(header as string);
      expect(after[at + 1]).toMatch(/[●○◇□]/);
      const railBefore = before.findIndex((r) => /[●○◇□]┄/.test(r));
      expect(after.findIndex((r) => /[●○◇□]┄/.test(r))).toBe(railBefore);
      expect(bottom(after)).toEqual(bottom(before));
    });
  }

  it("is not drawn outside a project, where the footer says there is none", async () => {
    const cwd = join(sb.root, "nowhere");
    mkdirSync(cwd, { recursive: true });
    const { before, after } = await beforeAndAfter(cwd, 100);
    expect(after.some((r) => r.trim() === "TapeLoop")).toBe(false);
    // The row above the input box's rule is empty, as before work started.
    const rule = after.findIndex((r, i) => i > 20 && /^─{20,}/.test(r));
    expect(after[rule - 1]?.trim()).toBe("");
    expect(bottom(after)).toEqual(bottom(before));
    expect(after[bottom(after).footer]).toContain("no project");
  });
});
