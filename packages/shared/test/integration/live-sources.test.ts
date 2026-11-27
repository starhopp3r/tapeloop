// The real sources behind live information (ADR 0011), read through the same code the startup
// check uses. Opt-in: TAPELOOP_INTEGRATION=network. When this fails, upstream changed a format:
// TapeLoop keeps showing the last values with their date, and this says which source to look at.
import { describe, expect, it } from "vitest";
import { integrationEnabled } from "../../src/integration.ts";
import { deriveLive, emptySources, refreshSources } from "../../src/live/live.ts";
import {
  httpFetch,
  isNote,
  readChips,
  readNpmPackage,
  readRepoHead,
  readShuttleApi,
  SHUTTLE_API_URL,
  shuttleApiShape,
} from "../../src/live/sources.ts";
import { openShuttleWords, shuttleFacts } from "../../src/live/words.ts";
import {
  loadShuttleHelp,
  missingLinkMarkup,
  missingQuotes,
  pageText,
} from "../../src/project/pin-help.ts";
import { loadTemplates } from "../../src/templates.ts";

const enabled = integrationEnabled("network");
const templates = loadTemplates();

describe.skipIf(!enabled)("the live sources, for real", { timeout: 60_000 }, () => {
  it("Tiny Tapeout's shuttle API and chips page between them list every template's shuttle", async () => {
    const api = await readShuttleApi(httpFetch);
    const chips = await readChips(httpFetch);
    for (const t of templates)
      expect(api.has(t.pin.shuttle) || chips.has(t.pin.shuttle), t.id).toBe(true);
  });

  it("workshop shuttles: every open shuttle per PDK reads, with notes that check out, words that are true, and the API's fields as TapeLoop knows them", async () => {
    const r = await refreshSources(templates, emptySources(), httpFetch, () => new Date());
    const now = new Date();
    const info = deriveLive(templates, r.sources, now);
    const lines: string[] = [];
    for (const t of templates) {
      const live = info.templates[t.id];
      if (!live) continue;
      for (const s of live.open) {
        // Every open shuttle the chips page lists for the PDK is in the API, with its counts.
        expect(s.tilesTotal, `${t.id} ${s.id}`).toBeTypeOf("number");
        for (const n of s.notes ?? []) expect(isNote(n), `${s.id} ${n.mark}`).toBe(true);
        const facts = shuttleFacts(s.id, { value: s, ...live.openAsOf }, now);
        // "full" only when every tile is taken.
        if (/full/.test(facts)) expect(s.tilesTaken).toBeGreaterThanOrEqual(s.tilesTotal as number);
      }
      const w = openShuttleWords(t.pin.pdk, live, now);
      lines.push(`${t.id}: ${w.heading} ${w.entries.map((e) => `${e.id} ${e.text}`).join("; ")}`);
      lines.push(`${t.id} in the API only: ${live.unlisted.map((s) => s.id).join(", ") || "none"}`);
    }
    // For whoever runs it: what TapeLoop would say today.
    console.log(lines.join("\n"));
    const shape = shuttleApiShape(await httpFetch(SHUTTLE_API_URL, { accept: "application/json" }));
    expect(shape.missing, "fields TapeLoop reads").toEqual([]);
  });

  it("the shuttle information's quotes and pinned links are still on the pages and in the API", async () => {
    const help = loadShuttleHelp();
    for (const [id, s] of Object.entries(help.sources)) {
      if ((s.kind !== "page" && s.kind !== "api") || !s.url) continue;
      const raw = await httpFetch(s.url);
      const text = s.kind === "api" ? raw : pageText(raw);
      expect(missingQuotes(help, id, text), id).toEqual([]);
      expect(missingLinkMarkup(help, id, raw), id).toEqual([]);
    }
  });

  it("each template repository's HEAD reads as a commit", async () => {
    for (const t of templates)
      expect(await readRepoHead(httpFetch, t.githubRepo)).toMatch(/^[0-9a-f]{40}$/);
  });

  it("the npm registry answers for tapeloop (published or not)", async () => {
    const p = await readNpmPackage(httpFetch, "tapeloop");
    expect(typeof p.published).toBe("boolean");
  });

  it("a whole refresh reads every source and derives a live view", async () => {
    const r = await refreshSources(templates, emptySources(), httpFetch, () => new Date(), {
      name: "tapeloop",
    });
    expect(r.failed).toEqual([]);
    const info = deriveLive(templates, r.sources, new Date());
    for (const t of templates) expect(info.templates[t.id]?.shuttle.source, t.id).toBe("live");
  });
});
