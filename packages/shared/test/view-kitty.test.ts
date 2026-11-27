// biome-ignore-all lint/suspicious/noControlCharactersInRegex: these patterns match terminal escape sequences.
// Kitty's graphics protocol as /view-chip uses it: the probe, its replies, and placeholder text.
import { visibleWidth } from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";
import {
  canShow,
  DIACRITICS,
  deleteImage,
  idColour,
  MAX_PLACEHOLDER_CELLS,
  newImageId,
  PLACEHOLDER,
  parseReplies,
  placeholderRows,
  probeSequence,
  supportFrom,
  transmitPng,
} from "../src/view/kitty.js";

const ids = { query: 31, feature: 32 };
const grid = { columns: 100, rows: 40 };
const ok = "\x1b_Gi=31;OK\x1b\\";
const feature = "\x1b_Gi=32,e=T,U=1;OK\x1b\\";
const da1 = "\x1b[?62;22c";

describe("the probe", () => {
  it("asks the query action, the placeholder feature, the cell and text-area sizes, then the device attributes", () => {
    expect(probeSequence(31, 32)).toBe(
      "\x1b_Gi=31,s=1,v=1,a=q,t=d,f=24;AAAA\x1b\\\x1b_Ga=q,i=32,e=T,U=1\x1b\\\x1b[16t\x1b[14t\x1b[c",
    );
  });

  it("reads each reply, in order, from one piece of input or many", () => {
    const all = `${ok}${feature}\x1b[6;20;10t\x1b[4;800;1000t${da1}`;
    expect(parseReplies(all).map((r) => r.kind)).toEqual([
      "graphics",
      "graphics",
      "cell",
      "textArea",
      "attributes",
    ]);
    expect(parseReplies("\x1b[6;20;10t")).toEqual([{ kind: "cell", widthPx: 10, heightPx: 20 }]);
    expect(parseReplies("plain typing")).toEqual([]);
  });

  it("a terminal that answers OK, with placeholders, can show the picture and gives its cell size", () => {
    const s = supportFrom(parseReplies(`${ok}${feature}\x1b[6;20;10t${da1}`), ids, grid);
    expect(s).toEqual({
      graphics: true,
      placeholders: true,
      cell: { widthPx: 10, heightPx: 20, source: "cell" },
      complete: true,
    });
    expect(canShow(s)).toBe(true);
  });

  it("a terminal that answers only the device attributes cannot (Terminal.app, tmux)", () => {
    const s = supportFrom(parseReplies(da1), ids, grid);
    expect(s.graphics).toBe(false);
    expect(canShow(s)).toBe(false);
  });

  it("a terminal that does not answer at all cannot", () => {
    expect(canShow(supportFrom([], ids, grid))).toBe(false);
  });

  it("an error answer is kept for the message, and cannot show", () => {
    const s = supportFrom(parseReplies("\x1b_Gi=31;ENOTSUPPORTED:no\x1b\\"), ids, grid);
    expect(s.error).toBe("ENOTSUPPORTED:no");
    expect(canShow(s)).toBe(false);
  });

  it("a feature answer without U=1 refuses placeholders; no feature answer is not a refusal", () => {
    expect(canShow(supportFrom(parseReplies(`${ok}\x1b_Gi=32,e=T;OK\x1b\\`), ids, grid))).toBe(
      false,
    );
    const s = supportFrom(parseReplies(`${ok}${da1}`), ids, grid);
    expect(s.placeholders).toBeUndefined();
    expect(canShow(s)).toBe(true);
  });

  it("replies to other ids are not ours", () => {
    expect(supportFrom(parseReplies("\x1b_Gi=99;OK\x1b\\"), ids, grid).graphics).toBe(false);
  });

  it("without a cell size, the text area divided by the grid", () => {
    const s = supportFrom(parseReplies(`${ok}\x1b[4;800;1000t`), ids, grid);
    expect(s.cell).toEqual({ widthPx: 10, heightPx: 20, source: "textArea" });
  });

  it("detects by asking, never by the terminal's name", () => {
    const before = { ...process.env };
    try {
      process.env.TERM_PROGRAM = "ghostty";
      process.env.KITTY_WINDOW_ID = "1";
      expect(canShow(supportFrom([], ids, grid))).toBe(false);
      process.env.TERM_PROGRAM = "Apple_Terminal";
      delete process.env.KITTY_WINDOW_ID;
      expect(canShow(supportFrom(parseReplies(`${ok}${da1}`), ids, grid))).toBe(true);
    } finally {
      process.env = before;
    }
  });
});

describe("placeholders", () => {
  it("number rows and columns with the protocol's 297 diacritics", () => {
    expect(DIACRITICS.length).toBe(297);
    expect(MAX_PLACEHOLDER_CELLS).toBe(297);
    expect(DIACRITICS.slice(0, 3)).toEqual([0x0305, 0x030d, 0x030e]);
    expect(new Set(DIACRITICS).size).toBe(297);
  });

  it("draw each row as exactly `columns` cells, the first carrying its row and column 0", () => {
    const rows = placeholderRows(0x0a0b0c, 110, 30);
    expect(rows).toHaveLength(30);
    rows.forEach((r, i) => {
      expect(visibleWidth(r)).toBe(110);
      expect(
        r.startsWith(
          `${idColour(0x0a0b0c)}${PLACEHOLDER}${String.fromCodePoint(DIACRITICS[i] as number)}̅`,
        ),
      ).toBe(true);
      expect([...r].filter((c) => c === PLACEHOLDER)).toHaveLength(110);
      expect(r.endsWith("\x1b[39m")).toBe(true);
    });
    expect(idColour(0x0a0b0c)).toBe("\x1b[38;2;10;11;12m");
  });

  it("refuse more rows or columns than there are diacritics", () => {
    expect(() => placeholderRows(1, 298, 1)).toThrow(/at most 297/);
  });

  it("transmit a PNG quietly with a virtual placement, in chunks of 4096", () => {
    const small = transmitPng("QUJD", 7, 10, 5);
    expect(small).toBe("\x1b_Ga=T,f=100,t=d,U=1,q=2,i=7,c=10,r=5;QUJD\x1b\\");
    const big = "A".repeat(4096 * 2 + 10);
    const seq = transmitPng(big, 7, 10, 5);
    const parts = seq.split("\x1b\\").filter(Boolean);
    expect(parts).toHaveLength(3);
    expect(parts[0]).toMatch(/^\x1b_Ga=T,f=100,t=d,U=1,q=2,i=7,c=10,r=5,m=1;A{4096}$/);
    expect(parts[1]).toMatch(/^\x1b_Gm=1,q=2;A{4096}$/);
    expect(parts[2]).toMatch(/^\x1b_Gm=0,q=2;A{10}$/);
  });

  it("delete an image with its data", () => {
    expect(deleteImage(7)).toBe("\x1b_Ga=d,d=I,i=7,q=2\x1b\\");
  });

  it("use ids that fit the 24-bit colour and are never 0", () => {
    expect(newImageId(() => 0)).toBe(1);
    expect(newImageId(() => 0.999999999)).toBeLessThan(2 ** 24);
  });
});
