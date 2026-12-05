// Text shortened by rule, never cut with "…" (ADR 0006, Amendments, 2026-12-05, the second).
import { visibleWidth } from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";
import {
  choiceForms,
  choiceLevels,
  endsInEllipsis,
  firstFitting,
  fitForms,
  formAt,
  hanging,
  sentenceForms,
  sentences,
  wholeSentences,
  windowChoices,
} from "../extensions/ui/fit-text.ts";

const HINT =
  "Do you already have a tile, through a workshop or a prepurchase? Tiles can be prepurchased at app.tinytapeout.com/prepurchase.";

describe("forms, longest first", () => {
  it("firstFitting gives the first form that fits, else the shortest", () => {
    expect(firstFitting(["a long form", "short", "s"], 20)).toBe("a long form");
    expect(firstFitting(["a long form", "short", "s"], 6)).toBe("short");
    expect(firstFitting(["a long form", "short", "s"], 0)).toBe("s");
  });

  it("fitForms gives the first form whose rows fit, else the shortest wrapped, never cut", () => {
    expect(fitForms(["one two three four", "one two"], 9, 1)).toEqual(["one two"]);
    expect(fitForms(["one two three four", "one two"], 9, 3)).toEqual(["one two", "three", "four"]);
    expect(fitForms(["one two three four"], 9, 2).join(" ")).toBe("one two three four");
  });
});

describe("whole sentences", () => {
  it("splits after a full stop and a capital, not inside an address", () => {
    expect(sentences(HINT)).toEqual([
      "Do you already have a tile, through a workshop or a prepurchase?",
      "Tiles can be prepurchased at app.tinytapeout.com/prepurchase.",
    ]);
    expect(sentenceForms(HINT)).toEqual([HINT, sentences(HINT)[0]]);
  });

  it("keeps as many whole sentences as the rows hold, and the first whole when it alone is longer", () => {
    expect(wholeSentences(HINT, 200, 2)).toEqual([HINT]);
    expect(wholeSentences(HINT, 60, 2)).toEqual([
      "Do you already have a tile, through a workshop or a",
      "prepurchase?",
    ]);
    const narrow = wholeSentences(HINT, 20, 2);
    expect(narrow.length).toBeGreaterThan(2);
    expect(narrow.join(" ")).toBe(
      "Do you already have a tile, through a workshop or a prepurchase?",
    );
  });
});

describe("choices", () => {
  it("hanging wraps a long label under itself", () => {
    const rows = hanging("› ", "ttgf26f · no tiles for the public; 110 held for workshops", 40);
    expect(rows).toEqual(["› ttgf26f · no tiles for the public; 110", "  held for workshops"]);
    for (const r of rows) expect(visibleWidth(r)).toBeLessThanOrEqual(40);
  });

  it("windowChoices shows whole choices around the selected one, and where it is", () => {
    const c = [["a"], ["b", "b2"], ["c"], ["d"], ["e"]];
    expect(windowChoices(c, 0, 10, (s) => s)).toEqual(["a", "b", "b2", "c", "d", "e"]);
    expect(windowChoices(c, 1, 4, (s) => s)).toEqual(["b", "b2", "c", "  (2/5)"]);
    expect(windowChoices(c, 3, 4, (s) => s)).toEqual(["c", "d", "e", "  (4/5)"]);
    expect(windowChoices(c, 4, 3, (s) => s)).toEqual(["d", "e", "  (5/5)"]);
  });
});

describe("endsInEllipsis, the tests' way to find a cut", () => {
  it("finds a cut row and a cut box title, not the scroll markers", () => {
    expect(endsInEllipsis("  │ Template          GlobalFoundries 180, digital Veri… │  ")).toBe(
      true,
    );
    expect(endsInEllipsis("  ╭─ 4  GlobalFoundries 180, digital… ─╮")).toBe(true);
    expect(endsInEllipsis("  › ttgf26e · no tiles for the public; 90 held for worksh…")).toBe(true);
    expect(endsInEllipsis("  ends with three dots...")).toBe(true);
    expect(endsInEllipsis("  │ ↓ 9 more                     │")).toBe(false);
    expect(endsInEllipsis("  │ ↑ 2 more                     │")).toBe(false);
    expect(endsInEllipsis("  │ … 3 earlier                  │")).toBe(false);
    expect(endsInEllipsis("  ╭─ Summary ───────────────────╮")).toBe(false);
  });
});

describe("a choice's shorter whole forms (ADR 0006, Amendments, 2026-12-05, the third)", () => {
  it("lists the label, then its forms, one per level, so a list shortens its choices together", () => {
    const shuttle = choiceForms("ttgf26c · full", ["ttgf26c · full", "ttgf26c"]);
    const later = choiceForms("Decide later");
    expect(shuttle).toEqual(["ttgf26c · full", "ttgf26c · full", "ttgf26c"]);
    expect(choiceLevels([shuttle, later])).toEqual([0, 1, 2]);
    expect([shuttle, later].map((f) => formAt(f, 1))).toEqual(["ttgf26c · full", "Decide later"]);
    expect([shuttle, later].map((f) => formAt(f, 2))).toEqual(["ttgf26c", "Decide later"]);
    expect(choiceLevels([])).toEqual([0]);
  });
});
