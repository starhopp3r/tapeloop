// The pins steps' information views in a real terminal (ADR 0006, Amendments, 2026-11-26; the
// Pins choice's own view, ADR 0002, Amendments, 2026-11-27): i opens
// it while the field is empty, F1 at any time, both inside the same panel at the same position and
// size, and closing it leaves what was typed.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeSandbox, type Sandbox } from "../helpers.ts";
import { PtySession } from "../pty.ts";
import { frames, panelAround } from "../screen.ts";

const HEADER = /New project · step \d+ of \d+/;
const F1 = "\x1bOP";
const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("the pins information view in a terminal", () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = makeSandbox();
  });
  afterEach(() => sb.cleanup());

  for (const cols of [100, 60]) {
    it(`opens and closes in the same panel, keeping the typed text, at ${cols} columns`, async () => {
      const s = new PtySession(sb, [], { GIT_CONFIG_NOSYSTEM: "1" }, { cols, rows: 40 });
      const shot = async () => {
        await settle(400);
        const all = await frames(s.raw, cols, 40);
        const last = all.at(-1);
        if (!last) throw new Error("no frame");
        return { rect: panelAround(last, HEADER), text: last.rows.join("\n") };
      };
      try {
        await s.waitForText("Chip design harness for Tiny Tapeout");
        await s.command(
          "/new-project --template sky --shuttle later --tile none --title A --author B --description C",
        );
        await s.waitForText("step 7 of 12");
        s.write("\r");
        await s.waitForText("step 8 of 12");
        s.write("\r");
        await s.waitForText("step 9 of 12");
        // The Pins choice has its own view, in the same panel (ADR 0002, Amendments, 2026-11-27).
        const choice = await shot();
        expect(choice.text).toContain("› Plan pins later");
        expect(choice.text).toContain("i info");
        s.write("i");
        await s.waitForText("Pins: now or later");
        const plan = await shot();
        expect(plan.rect).toEqual(choice.rect);
        expect(plan.text).toContain("Nothing is lost by waiting.");
        s.write("\x1b");
        await settle(300);
        s.write("\x1b[B"); // Name pins now
        await settle(200);
        s.write("\r");
        await s.waitForText("step 10 of 13");
        const step = await shot();
        expect(step.text).toContain("i info");
        expect(step.rect).toEqual(choice.rect);

        s.write("i");
        await s.waitForText("Pins: what this step asks");
        const view = await shot();
        expect(view.rect).toEqual(step.rect);
        expect(view.text).toMatch(/lines 1–\d+ of \d+/);

        s.write("\x1b");
        await settle(300);
        s.write("ui[0]=in");
        await settle(300);
        const typed = await shot();
        expect(typed.text).toContain("> ui[0]=in");
        expect(typed.text).toContain("F1 info");
        expect(typed.text).not.toContain("Pins: what this step asks");

        s.write(F1);
        await settle(300);
        const again = await shot();
        expect(again.text).toContain("Pins: what this step asks");
        expect(again.rect).toEqual(step.rect);
        s.write(F1);
        const back = await shot();
        expect(back.text).toContain("> ui[0]=in");
        expect(back.rect).toEqual(step.rect);

        s.write("\x1b");
        await s.waitForText("Discard what you entered?");
        s.write("\r");
        await s.waitForText("No project created.");
      } finally {
        await s.quit();
      }
    });
  }
});
