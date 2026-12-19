// The words for a newcomer when no shuttle has a tile for the public (ADR 0011, Amendments,
// 2026-12-05), from the live cache TapeLoop wrote on 2026-12-04: TTSKY26d and e closed, TTGF26c full,
// TTGF26d full by the API's counts though the chips page still marks it reserved for workshops, and
// TTGF26e and f holding 90 and 110 tiles for workshops. Read at 20:30 in Singapore.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  deriveLive,
  emptySources,
  type LiveShuttle,
  setLiveSources,
  setLiveZone,
  type TemplateLive,
  usefulness,
} from "../src/live/live.ts";
import {
  closingDay,
  isFull,
  movedTemplatesParts,
  movedTemplatesWords,
  newcomerWords,
  noticeForms,
  openShuttlesBrief,
  pdkOutlook,
  pointToPage,
  shuttleGroups,
  shuttleWords,
  templateShuttleFacts,
  tilesWords,
} from "../src/live/words.ts";
import {
  creationShuttleNote,
  shortStatus,
  shuttleChoicesFor,
  shuttleDetail,
  shuttleStepHeading,
} from "../src/project/shuttle-choice.ts";
import { shuttleSummary, shuttleSummaryWarns } from "../src/project/wizard.ts";
import { loadTemplates } from "../src/templates.ts";
import { noPublicTileSources, NO_PUBLIC_TILES_NOW as now } from "./no-public-tiles.ts";

const templates = loadTemplates();
const byId = (id: string) => templates.find((t) => t.id === id) as (typeof templates)[number];
const gf = byId("gf");
const sky = byId("sky");
const live = (): Record<string, TemplateLive | undefined> =>
  deriveLive(templates, noPublicTileSources(), now).templates;
const gfLive = () => live().gf as TemplateLive;
const shuttle = (id: string) => gfLive().open.find((s) => s.id === id) as LiveShuttle;

beforeAll(() => setLiveSources(noPublicTileSources()));
afterAll(() => setLiveSources(emptySources()));
beforeEach(() => setLiveZone("Asia/Singapore"));
afterEach(() => setLiveZone("UTC"));

describe("the cache of 2026-12-04", () => {
  it("holds what Tiny Tapeout said that day", () => {
    const counts = gfLive().open.map((s) => [s.id, s.tilesTaken, s.tilesHeld, s.tilesTotal]);
    expect(counts).toEqual([
      ["ttgf26e", 69, 90, 159],
      ["ttgf26f", 50, 110, 160],
      ["ttgf26c", 160, 0, 160],
      ["ttgf26d", 160, 0, 160],
    ]);
    expect(shuttle("ttgf26d").reserved).toBe(true);
    expect(live().sky?.open).toEqual([]);
    expect(live().gf?.next?.id).toBe("ttgf27a");
  });
});

describe("full by the API's counts", () => {
  it("a shuttle with every tile taken and none held is full, whatever the chips page marks", () => {
    const d = shuttle("ttgf26d");
    expect(isFull(d)).toBe(true);
    expect(usefulness(d)).toBe(3);
    expect(shortStatus(d)).toBe("full");
    expect(tilesWords(d, now)).toBe("full: all 160 tiles taken");
    expect(pointToPage(d)).toBe(false);
    // The detail says the page still marks it, and why TapeLoop calls it full.
    const detail = shuttleDetail(gf, "ttgf26d", now).join("\n");
    expect(detail).toContain(
      "tinytapeout.com/chips still marks it reserved for workshops, but Tiny Tapeout's shuttle API counts every tile taken.",
    );
    expect(detail).not.toMatch(/reservations are listed/);
  });

  it("a reserved shuttle with tiles held is not full, and says the held count", () => {
    const e = shuttle("ttgf26e");
    expect(isFull(e)).toBe(false);
    expect(usefulness(e)).toBe(2);
    expect(shortStatus(e)).toBe("no tiles for the public; 90 held for workshops");
    expect(shuttleChoicesFor(gf, now).map((c) => c.label)).toEqual([
      "ttgf26e · no tiles for the public; 90 held for workshops",
      "ttgf26f · no tiles for the public; 110 held for workshops",
      "ttgf26c · full",
      "ttgf26d · full",
      "Decide later",
    ]);
  });
});

describe("the newcomer's heading", () => {
  it("says no tile is available to the public, what they can do, and the next shuttle", () => {
    expect(newcomerWords("gf180mcuD", gfLive(), now)).toBe(
      "No tile is available to the public on gf180mcuD now: you need a workshop coupon. Next: ttgf27a, expected April 2027.",
    );
    expect(newcomerWords("gf180mcuD", gfLive(), now, { compact: true })).toBe(
      "No tile for the public now: you need a workshop coupon.",
    );
    expect(shuttleStepHeading(gf, now)).toBe(
      "No tile is available to the public on gf180mcuD now: you need a workshop coupon. Next: ttgf27a, expected April 2027.",
    );
    // The chips note gives no release rule, so none is invented.
    expect(newcomerWords("gf180mcuD", gfLive(), now)).not.toMatch(/released/);
  });

  it("with nothing open, says so and the next shuttle; with public tiles, says nothing", () => {
    expect(pdkOutlook("sky130A", live().sky as TemplateLive, now)).toBe(
      "No shuttle is open on sky130A. Next: ttsky27a, expected May 2027.",
    );
    expect(shuttleStepHeading(sky, now)).toBe(
      "No shuttle is open on sky130A. Next: ttsky27a, expected May 2027.",
    );
    const one = { ...gfLive(), open: [{ ...shuttle("ttgf26e"), tilesLeft: 3 }] };
    expect(newcomerWords("gf180mcuD", one, now)).toBeUndefined();
  });

  it("groups the shuttles by what they hold, for a card with little room", () => {
    expect(shuttleGroups(gfLive().open)).toEqual([
      { ids: ["ttgf26e", "ttgf26f"], text: "200 held for workshops", rank: 2 },
      { ids: ["ttgf26c", "ttgf26d"], text: "full", rank: 3 },
    ]);
    expect(shuttleGroups(gfLive().open, true)[0]?.text).toBe(
      "no tiles for the public; 200 held for workshops",
    );
  });

  it("gives the model the same fact", () => {
    expect(templateShuttleFacts(gf, gfLive(), now)).toContain(
      "none has a tile available to the public: a person without a tile cannot submit to any of them now",
    );
    expect(openShuttlesBrief(gf, gfLive(), now)).toMatch(
      /No tile is available to the public on gf180mcuD now: you need a workshop coupon\. Next: ttgf27a, expected April 2027\.$/,
    );
  });
});

describe("dates with their zone", () => {
  it("a closing time says the local zone, and Tiny Tapeout's date when it differs", () => {
    expect(closingDay("2026-11-30T20:00:00Z", now)).toBe(
      "1 December, 04:00 SGT (30 November, 20:00 UTC)",
    );
    expect(closingDay("2026-11-30T20:00:00Z", now, { short: true })).toBe("1 December, 04:00 SGT");
    expect(closingDay("2026-11-30T20:00:00Z", now, { zone: "UTC" })).toBe("30 November, 20:00 UTC");
    expect(shuttleWords(live().sky?.shuttle.value as LiveShuttle, now)).toBe(
      "not open yet, expected May 2027",
    );
  });
});

describe("the summary and the printed note", () => {
  it("the summary says one parenthesis, in the warning colour when it matters", () => {
    expect(shuttleSummary(sky, { shuttle: "later", tile: "none" }, now)).toBe(
      "decide later (the template's ttsky27a stands in)",
    );
    expect(shuttleSummaryWarns(sky, { shuttle: "later", tile: "none" }, now)).toBe(false);
    expect(shuttleSummary(gf, { shuttle: "ttgf26e", tile: "none" }, now)).toBe(
      "ttgf26e (no tiles for the public; 90 held for workshops)",
    );
    expect(shuttleSummaryWarns(gf, { shuttle: "ttgf26e", tile: "none" }, now)).toBe(true);
    // With a workshop tile, nothing about tiles left.
    expect(shuttleSummary(gf, { shuttle: "ttgf26e", tile: "workshop" }, now)).toBe(
      "ttgf26e · workshop tile",
    );
    expect(shuttleSummaryWarns(gf, { shuttle: "ttgf26e", tile: "workshop" }, now)).toBe(false);
  });

  it("the command line's note: closed or full, with what comes next on the PDK", () => {
    expect(creationShuttleNote(sky, { shuttle: "later" }, now)).toEqual({
      level: "info",
      text: "Shuttle ttsky27a not open yet, expected May 2027: a project cannot be submitted to it now. No shuttle is open on sky130A. Next: ttsky27a, expected May 2027.",
    });
    expect(creationShuttleNote(gf, { shuttle: "later" }, now)?.level).toBe("warning");
    expect(creationShuttleNote(gf, { shuttle: "later" }, now)?.text).toMatch(
      /^Shuttle ttgf26c is full \(all 160 tiles taken\).* No tile is available to the public on gf180mcuD now: you need a workshop coupon\. Next: ttgf27a, expected April 2027\.$/,
    );
    expect(creationShuttleNote(gf, { shuttle: "ttgf26e", tile: "workshop" }, now)).toBeUndefined();
  });
});

describe("the notice about templates that moved", () => {
  const movedLive = () => {
    const base = noPublicTileSources();
    const at = new Date(now.getTime() - 3_600_000).toISOString();
    return deriveLive(
      templates,
      {
        ...base,
        heads: {
          ...base.heads,
          "TinyTapeout/ttihp-verilog-template": { at, data: "1".repeat(40) },
          "TinyTapeout/ttsky-verilog-template": { at, data: "2".repeat(40) },
        },
      },
      now,
    ).templates;
  };
  it("names every moved template in one notice", () => {
    expect(movedTemplatesWords(templates, movedLive(), now)).toBe(
      "Newer versions of the ihp and sky templates are upstream (this TapeLoop was tested with older ones). New projects still use the tested versions; update TapeLoop to get the new ones.",
    );
    expect(movedTemplatesWords([gf], movedLive(), now)).toBeUndefined();
  });

  // ADR 0006, Amendments, 2026-12-05 (the second): where the form has no room for it whole, the
  // notice is shortened to whole sentences, never cut with "…".
  const sentence = /^[A-Z].*[.]$/;
  it("has shorter forms, longest first, each whole sentences", () => {
    const [part] = movedTemplatesParts(templates, movedLive(), now);
    expect(part?.[0]).toBe(movedTemplatesWords(templates, movedLive(), now));
    expect(part?.slice(1)).toEqual([
      "Newer versions of the ihp and sky templates are upstream. New projects still use the tested versions; update TapeLoop to get the new ones.",
      "Newer versions of the ihp and sky templates are upstream; new projects use the tested ones.",
      "Newer ihp and sky templates are upstream.",
      "Newer templates are upstream.",
    ]);
    const sky = templates.find((t) => t.id === "sky") as (typeof templates)[number];
    const one = movedTemplatesParts([gf, sky], movedLive(), now)[0] ?? [];
    expect(one[0]).toMatch(/^The sky template has a newer version upstream \([0-9a-f]{7}; /);
    expect(one.slice(-2)).toEqual([
      "A newer sky template is upstream.",
      "A newer template is upstream.",
    ]);
    for (const f of [...(part ?? []), ...one]) expect(f).toMatch(sentence);
    for (const p of [part ?? [], one])
      for (let i = 1; i < p.length; i++)
        expect((p[i] as string).length).toBeLessThan((p[i - 1] as string).length);
    expect(movedTemplatesParts([gf], movedLive(), now)).toEqual([]);
  });

  it("gives every way to say a notice of several parts, all of them first, whole sentences only", () => {
    const moved = movedTemplatesParts(templates, movedLive(), now)[0] ?? [];
    // Another sentence about the templates joins as one more part, with its own shorter form.
    const other = [
      "The ihp template's upstream needs newer tools than this TapeLoop runs.",
      "Its tools are newer.",
    ];
    const forms = noticeForms([moved, other]);
    expect(forms[0]).toBe(`${moved[0]} ${other[0]}`);
    expect(forms[1]).toBe(`${moved[1]} ${other[1]}`);
    expect(forms).toContain(`${moved[4]} ${other[1]}`);
    expect(forms.at(-1)).toBe(moved[4]);
    expect(forms.indexOf(`${moved[4]} ${other[1]}`)).toBeLessThan(
      forms.indexOf(moved[0] as string),
    );
    for (const f of forms)
      for (const s of f.split(/(?<=\.) (?=[A-Z])/)) expect(s).toMatch(sentence);
    expect(new Set(forms).size).toBe(forms.length);
    expect(noticeForms([])).toEqual([]);
    expect(noticeForms([moved])).toEqual(moved);
  });
});
