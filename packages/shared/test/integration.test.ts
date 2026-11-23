import { describe, expect, it } from "vitest";
import { integrationEnabled } from "../src/integration.ts";

describe("integrationEnabled", () => {
  it("is off when TAPELOOP_INTEGRATION is unset or empty", () => {
    expect(integrationEnabled("docker", {})).toBe(false);
    expect(integrationEnabled("docker", { TAPELOOP_INTEGRATION: "" })).toBe(false);
  });

  it("enables only the listed kinds", () => {
    const env = { TAPELOOP_INTEGRATION: "docker, network" };
    expect(integrationEnabled("docker", env)).toBe(true);
    expect(integrationEnabled("network", env)).toBe(true);
    expect(integrationEnabled("pdk", env)).toBe(false);
    expect(integrationEnabled("github", env)).toBe(false);
  });

  it("enables every kind with all", () => {
    for (const kind of ["docker", "pdk", "network", "github"] as const) {
      expect(integrationEnabled(kind, { TAPELOOP_INTEGRATION: "all" })).toBe(true);
    }
  });

  it("rejects unknown kinds so typos do not silently skip tests", () => {
    expect(() => integrationEnabled("docker", { TAPELOOP_INTEGRATION: "dokcer" })).toThrow(
      /unknown kind "dokcer"/,
    );
  });
});
