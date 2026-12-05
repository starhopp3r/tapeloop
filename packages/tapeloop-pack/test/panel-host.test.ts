// The panel host (ADR 0006, Amendments, 2026-11-27): boxes from the screen as it is, live overlay
// options, the one scrolling rule, the one hint rule and the "needs more room" panel.
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";
import { ink } from "../extensions/ui/ink.ts";
import {
  boxPlace,
  fitBlocks,
  hostOverlayOptions,
  MORE_POINTER,
  needsRoomPanel,
  type PanelSizing,
  panelBox,
  SCREEN_MARGIN_X,
  SCREEN_MARGIN_Y,
  shortenHint,
} from "../extensions/ui/panel-host.ts";
import { loadTheme } from "../extensions/ui/themes.ts";

const k = ink(loadTheme("tapeloop-dark"), { color: "truecolor", glyphs: "unicode" });
const sizing: PanelSizing = {
  want: (s) => ({ width: Math.floor(s.width * 0.8) }),
  min: { width: 30, height: 10 },
};

describe("panelBox", () => {
  it("is what the panel wants, never more than the screen less the margins, or nothing below the minimum", () => {
    expect(panelBox({ width: 100, height: 40 }, sizing)).toEqual({ width: 80, height: 38 });
    expect(panelBox({ width: 34, height: 40 }, sizing)).toEqual({ width: 30, height: 38 });
    expect(panelBox({ width: 31, height: 40 }, sizing)).toBeUndefined();
    expect(panelBox({ width: 100, height: 11 }, sizing)).toBeUndefined();
  });

  it("is centred inside the margins", () => {
    expect(boxPlace({ width: 100, height: 40 }, { width: 80, height: 20 })).toEqual({
      row: 10,
      col: 10,
    });
    expect(boxPlace({ width: 32, height: 12 }, { width: 30, height: 10 })).toEqual({
      row: SCREEN_MARGIN_Y,
      col: SCREEN_MARGIN_X,
    });
  });
});

describe("hostOverlayOptions", () => {
  it("reads the screen on every read, so a panel never keeps a size from when it opened", () => {
    const tui = { terminal: { columns: 120, rows: 40 }, requestRender() {} };
    const options = hostOverlayOptions(sizing, () => tui)();
    expect([options.width, options.maxHeight]).toEqual([96, 38]);
    tui.terminal.columns = 60;
    tui.terminal.rows = 20;
    expect([options.width, options.maxHeight]).toEqual([48, 18]);
    tui.terminal.columns = 20;
    // Too small: the box the "needs more room" panel needs, inside the screen.
    expect(options.width).toBeLessThanOrEqual(20 - 2 * SCREEN_MARGIN_X);
  });
});

describe("fitBlocks", () => {
  const body = Array.from({ length: 30 }, (_, i) => `row ${i}`);
  it("shows everything when it fits", () => {
    expect(
      fitBlocks({ body: ["a", "b"], foot: ["keys"], height: 5, width: 20, ink: k })?.rows,
    ).toEqual(["a", "b", "keys"]);
  });

  it("keeps the head and the foot, the focused rows in view, and marks what is hidden", () => {
    const f = fitBlocks({
      head: ["title"],
      body,
      foot: ["keys"],
      focus: [20, 20],
      height: 10,
      width: 20,
      ink: k,
    });
    const rows = (f?.rows ?? []).map((r) => stripTerminalSequences(r));
    expect(rows).toHaveLength(10);
    expect(rows[0]).toBe("title");
    expect(rows.at(-1)).toBe("keys");
    expect(rows).toContain("row 20");
    expect(rows[1]).toMatch(/^↑ \d+ more$/);
    expect(rows.at(-2)).toMatch(/^↓ \d+ more$/);
  });

  it("scrolls to the end without leaving blank rows", () => {
    const rows = (
      fitBlocks({ body, foot: ["keys"], focus: [29, 29], height: 8, width: 20, ink: k })?.rows ?? []
    ).map((r) => stripTerminalSequences(r));
    expect(rows.slice(-2)).toEqual(["row 29", "keys"]);
    expect(rows[0]).toMatch(/^↑ 24 more$/);
  });

  it("has nothing to show when the head and foot leave no room", () => {
    expect(
      fitBlocks({ head: ["a"], body, foot: ["b", "c"], height: 3, width: 20, ink: k }),
    ).toBeUndefined();
  });

  it("still shows a body row when head and foot leave room for 1 or 2 rows", () => {
    const one = fitBlocks({
      head: ["title"],
      body,
      foot: ["keys"],
      focus: [5, 5],
      height: 3,
      width: 20,
      ink: k,
    });
    expect(one?.rows.map((r) => stripTerminalSequences(r))).toEqual(["title", "row 5", "keys"]);

    const two = fitBlocks({
      head: ["title"],
      body,
      foot: ["keys"],
      focus: [5, 5],
      height: 4,
      width: 20,
      ink: k,
    });
    expect(two).toBeDefined();
    const twoRows = (two?.rows ?? []).map((r) => stripTerminalSequences(r));
    expect(twoRows).toHaveLength(4);
    expect(twoRows).toContain("row 5");
  });
});

describe("shortenHint", () => {
  const hint = "↑↓ choose · enter next · i info · shift+tab back · esc cancel";
  it("drops parts from the right, keeping the way out", () => {
    expect(shortenHint(hint, 200)).toBe(hint);
    expect(shortenHint(hint, 45)).toBe("↑↓ choose · enter next · i info · esc cancel");
    expect(shortenHint(hint, 25)).toBe("↑↓ choose · esc cancel");
    expect(shortenHint(hint, 12)).toBe("esc cancel");
    expect(shortenHint(hint, 6)).toBe("esc c…");
  });

  it("keeps the pointer to what a step left out until only the way out is left", () => {
    const more = "↑↓ choose · enter next · i more · shift+tab back · esc cancel";
    expect(shortenHint(more, 45)).toBe("↑↓ choose · enter next · i more · esc cancel");
    expect(shortenHint(more, 40)).toBe("↑↓ choose · i more · esc cancel");
    expect(shortenHint(more, 22)).toBe("i more · esc cancel");
    expect(shortenHint(more, 12)).toBe("esc cancel");
    expect(shortenHint("enter yes · F1 more · esc no, change it", 30)).toBe(
      "F1 more · esc no, change it",
    );
    expect(MORE_POINTER.test("i more")).toBe(true);
    expect(MORE_POINTER.test("i info")).toBe(false);
  });
});

describe("needsRoomPanel", () => {
  it("is wholly on screen, with 'needs … room' whole, at every small size", () => {
    for (let w = 1; w <= 60; w++)
      for (let h = 1; h <= 20; h++) {
        const lines = needsRoomPanel({ width: w, height: h }, { width: 40, height: 16 }, k);
        expect(lines.length, `${w}×${h}`).toBeLessThanOrEqual(Math.max(1, h));
        for (const l of lines)
          expect(visibleWidth(l), `${w}×${h}`).toBeLessThanOrEqual(Math.max(1, w));
        const text = lines
          .map((l) => stripTerminalSequences(l))
          .join(" ")
          .replace(/\s+/g, " ");
        if (w >= 12 && h >= 3) expect(text, `${w}×${h}`).toMatch(/needs (more )?room/i);
      }
  });

  it("says what size it needs when there is room to", () => {
    const text = needsRoomPanel({ width: 60, height: 20 }, { width: 40, height: 16 }, k)
      .map((l) => stripTerminalSequences(l))
      .join(" ")
      .replace(/\s+/g, " ");
    expect(text).toContain("make the window at least 42 columns by 18 rows (it is 60 by 20)");
  });
});
