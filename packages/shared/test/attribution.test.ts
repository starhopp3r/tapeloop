import { afterEach, describe, expect, it } from "vitest";
import {
  attributionAllowed,
  PI_ATTRIBUTION_HEADERS,
  recordAttributionChoice,
  withoutPiAttribution,
} from "../src/index.ts";

describe("Pi's attribution headers (ADR 0001, Amendments, 2026-12-04)", () => {
  afterEach(() => recordAttributionChoice(false));

  it("are removed unless the user opted in", () => {
    const headers: Record<string, string | null> = { "x-session-id": "s" };
    withoutPiAttribution(headers);
    expect(headers["x-session-id"]).toBe("s");
    for (const name of PI_ATTRIBUTION_HEADERS) expect(headers[name]).toBeNull();
  });

  it("are left alone when the user opted in", () => {
    recordAttributionChoice(true);
    expect(attributionAllowed()).toBe(true);
    const headers: Record<string, string | null> = {};
    withoutPiAttribution(headers);
    expect(headers).toEqual({});
  });

  it("keeps a header the user configured, whatever its letter case", () => {
    const headers: Record<string, string | null> = { "http-referer": "https://example.org" };
    withoutPiAttribution(headers);
    expect(headers["http-referer"]).toBe("https://example.org");
    expect(headers["HTTP-Referer"]).toBeUndefined();
    expect(headers["X-OpenRouter-Title"]).toBeNull();
  });

  it("is off when nothing was recorded (the pack loaded by plain Pi)", () => {
    expect(attributionAllowed()).toBe(false);
  });
});
