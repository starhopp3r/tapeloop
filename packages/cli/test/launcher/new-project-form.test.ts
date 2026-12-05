// The new-project form in a real terminal (ADR 0006, Amendments, 2026-11-26): one panel that
// stays on screen, at the same position and size, through every step, a validation error and
// going back; cancelled at the end, so nothing is fetched.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BANNER_DRAWN, makeSandbox, type Sandbox } from "../helpers.ts";
import { PtySession } from "../pty.ts";
import { frames, panelAround, type Rect } from "../screen.ts";

const SHIFT_TAB = "\x1b[Z";
const DOWN = "\x1b[B";
const HEADER = /New project · step \d+ of \d+/;
const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("the new-project form in a terminal", () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = makeSandbox();
  });
  afterEach(() => sb.cleanup());

  for (const [cols, rows] of [
    [100, 40],
    [60, 40],
  ] as const) {
    it(`keeps one panel, never absent, never moved or resized, at ${cols} columns`, async () => {
      const s = new PtySession(sb, [], {}, { cols, rows });
      let openedAt = 0;
      let lastFrame = 0;
      try {
        await s.waitForMatch(BANNER_DRAWN);
        await s.command("/new-project");
        await s.waitForText("New project · step 1 of 12");
        openedAt = s.raw.length;
        const send = async (keys: string, wait?: string) => {
          s.write(keys);
          if (wait) await s.waitForText(wait);
          else await settle(500);
        };
        await send(DOWN);
        await send("\r", "step 2 of 12"); // the shuttle step
        await send("\r", "step 3 of 12"); // the tile step
        await send("\r", "step 4 of 12");
        await send("\r", "Title cannot be empty."); // validation in place
        await send("Adder\r", "step 5 of 12");
        await send(SHIFT_TAB); // back to the title
        await send("\r"); // keep it
        await send("Octo Cat\r", "step 6 of 12");
        await send("Adds numbers\r", "step 7 of 12");
        await send("\r", "step 8 of 12");
        await send("\r", "step 9 of 12");
        await send(DOWN); // Pins: name them now, which adds the names step
        await send("\r", "step 10 of 13");
        await send("ui[0]=a, uo[0]=sum\r", "step 11 of 13");
        await send("\r", "step 12 of 13");
        await send("\r", "step 13 of 13");
        await send(DOWN);
        await send("\r", "Discard what you entered?");
        await settle(300);
        lastFrame = s.raw.length;
        await send("\r", "No project created.");
      } finally {
        await s.quit();
      }

      // Every frame from the panel's first until the last before it closes.
      const all = await frames(s.raw.slice(0, lastFrame), cols, rows);
      const before = (await frames(s.raw.slice(0, openedAt), cols, rows)).length;
      const during = all.slice(before - 1);
      expect(during.length).toBeGreaterThan(10);
      const rects: (Rect | undefined)[] = during.map((f) => panelAround(f, HEADER));
      const first = rects[0];
      expect(first, "the panel on its first frame").toBeDefined();
      rects.forEach((r, i) => {
        expect(r, `frame ${i}: the panel is on screen`).toEqual(first);
      });
      // The steps really changed in place: the header went through every step, and back.
      const headers = during.map((f) => f.rows.find((r) => HEADER.test(r))?.match(HEADER)?.[0]);
      const seen = headers.filter((h, i) => h !== headers[i - 1]);
      expect(seen).toEqual([
        "New project · step 1 of 12",
        "New project · step 2 of 12",
        "New project · step 3 of 12",
        "New project · step 4 of 12",
        "New project · step 5 of 12",
        "New project · step 4 of 12",
        "New project · step 5 of 12",
        "New project · step 6 of 12",
        "New project · step 7 of 12",
        "New project · step 8 of 12",
        "New project · step 9 of 12",
        "New project · step 10 of 13",
        "New project · step 11 of 13",
        "New project · step 12 of 13",
        "New project · step 13 of 13",
      ]);
      // The host's rule (panel-host.ts): what the form wants, inside a one-cell margin.
      expect(first?.width).toBe(Math.min(cols - 2, Math.max(Math.floor(cols * 0.8), 62)));
      // Nine tenths of 40 rows: the form wants 41 (ADR 0006, Amendments, 2026-12-05).
      expect(first?.height).toBe(36);
    }, 90_000);
  }
});
