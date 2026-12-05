// The real sources behind live information (ADR 0011), read through the same code the startup
// check uses. Opt-in: TAPELOOP_INTEGRATION=network. When this fails, upstream changed a format:
// TapeLoop keeps showing the last values with their date, and this says which source to look at.
import { describe, expect, it, type TestContext } from "vitest";
import { integrationEnabled } from "../../src/integration.ts";
import { deriveLive, emptySources, refreshSources } from "../../src/live/live.ts";
import {
  isNote,
  readChips,
  readGdsActionAt,
  readGdsActionTags,
  readNpmPackage,
  readRepoHead,
  readShuttleApi,
  SHUTTLE_API_URL,
  shuttleApiShape,
} from "../../src/live/sources.ts";
import {
  ciToolsLine,
  movedTemplatesWords,
  openShuttleWords,
  shuttleFacts,
} from "../../src/live/words.ts";
import {
  loadShuttleHelp,
  missingLinkMarkup,
  missingQuotes,
  pageText,
} from "../../src/project/pin-help.ts";
import { loadTemplates } from "../../src/templates.ts";
import { orSkip, patientFetch, skipIfOnlySiteTrouble } from "./site.ts";

const enabled = integrationEnabled("network");
/** A test that reads real sites: skipped, with the reason, when a site cannot be reached. */
const siteIt = (name: string, fn: (ctx: TestContext) => Promise<void>) =>
  it(name, (ctx) => orSkip(ctx, () => fn(ctx)));
const templates = loadTemplates();

// Each test reads real sites with a test's patience (site.ts): three tries of 30 s, then a skip that
// names the site, never a failure, when the site is down or slow.
describe.skipIf(!enabled)("the live sources, for real", { timeout: 300_000 }, () => {
  siteIt(
    "Tiny Tapeout's shuttle API and chips page between them list every template's shuttle",
    async (_ctx) => {
      const httpFetch = patientFetch();
      const api = await readShuttleApi(httpFetch);
      const chips = await readChips(httpFetch);
      for (const t of templates)
        expect(api.has(t.pin.shuttle) || chips.has(t.pin.shuttle), t.id).toBe(true);
    },
  );

  siteIt(
    "workshop shuttles: every open shuttle per PDK reads, with notes that check out, words that are true, and the API's fields as TapeLoop knows them",
    async (ctx) => {
      const httpFetch = patientFetch();
      const r = await refreshSources(templates, emptySources(), httpFetch, () => new Date());
      skipIfOnlySiteTrouble(ctx, httpFetch, r.failed);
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
          if (/full/.test(facts))
            expect(s.tilesTaken).toBeGreaterThanOrEqual(s.tilesTotal as number);
        }
        const w = openShuttleWords(t.pin.pdk, live, now);
        lines.push(`${t.id}: ${w.heading} ${w.entries.map((e) => `${e.id} ${e.text}`).join("; ")}`);
        lines.push(
          `${t.id} in the API only: ${live.unlisted.map((s) => s.id).join(", ") || "none"}`,
        );
      }
      // For whoever runs it: what TapeLoop would say today.
      console.log(lines.join("\n"));
      const shape = shuttleApiShape(
        await httpFetch(SHUTTLE_API_URL, { accept: "application/json" }),
      );
      expect(shape.missing, "fields TapeLoop reads").toEqual([]);
    },
  );

  siteIt(
    "the shuttle information's quotes and pinned links are still on the pages and in the API",
    async (_ctx) => {
      const httpFetch = patientFetch();
      const help = loadShuttleHelp();
      for (const [id, s] of Object.entries(help.sources)) {
        if ((s.kind !== "page" && s.kind !== "api") || !s.url) continue;
        const raw = await httpFetch(s.url);
        const text = s.kind === "api" ? raw : pageText(raw);
        expect(missingQuotes(help, id, text), id).toEqual([]);
        expect(missingLinkMarkup(help, id, raw), id).toEqual([]);
      }
    },
  );

  siteIt("each template repository's HEAD reads as a commit", async (_ctx) => {
    const httpFetch = patientFetch();
    for (const t of templates)
      expect(await readRepoHead(httpFetch, t.githubRepo)).toMatch(/^[0-9a-f]{40}$/);
  });

  siteIt(
    "tt-gds-action's tags read as commits, and the action's files at each tag name every template's tools",
    async (_ctx) => {
      const httpFetch = patientFetch();
      const tags = await readGdsActionTags(httpFetch);
      for (const t of templates) {
        const commit = tags.get(t.pin.shuttle);
        expect(commit, `${t.id} ${t.pin.shuttle}`).toMatch(/^[0-9a-f]{40}$/);
        const tools = await readGdsActionAt(httpFetch, commit as string, [t.pin.pdk]);
        if (t.pin.librelane) expect(tools.librelane[t.pin.pdk], t.id).toBeTypeOf("string");
        if (t.pin.precheckPdk) expect(tools.precheckPdk[t.pin.pdk], t.id).toMatch(/^[0-9a-f]{40}$/);
      }
    },
  );

  siteIt("the npm registry answers for tapeloop (published or not)", async (_ctx) => {
    const httpFetch = patientFetch();
    const p = await readNpmPackage(httpFetch, "tapeloop");
    expect(typeof p.published).toBe("boolean");
  });

  siteIt("a whole refresh reads every source and derives a live view", async (ctx) => {
    const httpFetch = patientFetch();
    const r = await refreshSources(templates, emptySources(), httpFetch, () => new Date(), {
      name: "tapeloop",
    });
    skipIfOnlySiteTrouble(ctx, httpFetch, r.failed);
    expect(r.failed).toEqual([]);
    const info = deriveLive(templates, r.sources, new Date());
    for (const t of templates) expect(info.templates[t.id]?.shuttle.source, t.id).toBe("live");
    // For whoever runs it: what doctor and the project status would say about CI's tools today.
    for (const t of templates) {
      const live = info.templates[t.id];
      const line = live ? ciToolsLine(t, live, new Date()) : undefined;
      console.log(`${t.id}: ${line ?? "CI runs the pinned tools"}`);
    }
    // A moved template's gds.yaml names a tag of a shuttle's shape, and the notice says each that
    // waits in a whole sentence (ADR 0004, Amendments, 2026-12-05).
    for (const t of templates) {
      const head = r.sources.heads[t.githubRepo]?.data;
      if (head && head !== t.pin.commit)
        expect(r.sources.workflowTags?.[head]?.data, t.id).toMatch(/^tt[a-z0-9]{1,16}$/);
    }
    console.log(`notice: ${movedTemplatesWords(templates, info.templates, new Date()) ?? "none"}`);
  });
});
