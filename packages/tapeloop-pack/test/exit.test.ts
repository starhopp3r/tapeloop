// The ui extension's part in a clean exit (ADR 0006, Amendments, 2026-11-26).
import { afterEach, describe, expect, it } from "vitest";
import { eraseDocument, isExiting, live, setExiting } from "../extensions/ui/exit.ts";

afterEach(() => setExiting(false));

describe("live()", () => {
  it("renders as before, then nothing once the TUI is exiting", () => {
    const c = live({ render: (w: number) => [`row at ${w}`] });
    expect(c.render(40)).toEqual(["row at 40"]);
    setExiting(true);
    expect(isExiting()).toBe(true);
    expect(c.render(40)).toEqual([]);
  });
});

describe("eraseDocument", () => {
  const tui = (mode: string, lines: number, rows: number) =>
    ({ mode, terminal: { rows, columns: 80 }, render: () => Array(lines).fill("x") }) as never;

  it("erases from the document's first row when all of it is on screen (regular renderer)", () => {
    const out: string[] = [];
    expect(eraseDocument(tui("regular", 20, 30), (s) => out.push(s))).toBe(true);
    // Pi leaves the cursor on the second row below the document.
    expect(out).toEqual(["\x1b[21A\r\x1b[J"]);
  });

  it("leaves a document that has scrolled into the scrollback, and fullscreen, alone", () => {
    const out: string[] = [];
    expect(eraseDocument(tui("regular", 40, 30), (s) => out.push(s))).toBe(false);
    expect(eraseDocument(tui("fullscreen", 10, 30), (s) => out.push(s))).toBe(false);
    expect(eraseDocument(undefined, (s) => out.push(s))).toBe(false);
    expect(out).toEqual([]);
  });
});
