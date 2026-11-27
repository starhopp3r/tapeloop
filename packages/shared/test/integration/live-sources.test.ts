// The real sources behind live information (ADR 0011), read through the same code the startup
// check uses. Opt-in: TAPELOOP_INTEGRATION=network. When this fails, upstream changed a format:
// TapeLoop keeps showing the last values with their date, and this says which source to look at.
import { describe, expect, it } from "vitest";
import { integrationEnabled } from "../../src/integration.ts";
import { deriveLive, emptySources, refreshSources } from "../../src/live/live.ts";
import {
  httpFetch,
  readChips,
  readNpmPackage,
  readRepoHead,
  readShuttleApi,
} from "../../src/live/sources.ts";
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
