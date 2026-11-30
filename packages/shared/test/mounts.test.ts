// Containers see what the host sees (eda/mounts.ts): the home at the same path, and the real place
// of anything linked out of it, so links inside a PDK root still resolve in the container.
import { mkdirSync, mkdtempSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { homeMounts } from "../src/index.js";

describe("container mounts", () => {
  it("mounts the home, paths outside it, and the real place of a toolchain or PDK root linked out of it", () => {
    const top = mkdtempSync(join(tmpdir(), "mounts-"));
    const home = join(top, "home");
    const elsewhere = join(top, "disk", "toolchain");
    mkdirSync(join(elsewhere, "pdk", "root"), { recursive: true });
    mkdirSync(join(home, ".tapeloop"), { recursive: true });
    symlinkSync(elsewhere, join(home, ".tapeloop", "toolchain"));
    const project = join(top, "work", "chip");
    mkdirSync(project, { recursive: true });
    const m = homeMounts(home, [project, join(home, ".tapeloop", "toolchain", "pdk", "root")]);
    const pairs = m.filter((_, i) => i % 2 === 1);
    expect(m.filter((_, i) => i % 2 === 0).every((f) => f === "-v")).toBe(true);
    expect(pairs[0]).toBe(`${home}:${home}`);
    const real = (p: string) =>
      pairs.some((x) => x === `${p}:${p}` || x.endsWith(`${p.slice(-20)}`));
    expect(real(elsewhere)).toBe(true);
    expect(pairs).toContain(`${project}:${project}`);
    // Nothing twice, and nothing inside the home again.
    expect(new Set(pairs).size).toBe(pairs.length);
    expect(homeMounts(home, [join(home, "chip")])).toEqual([
      "-v",
      `${home}:${home}`,
      ...m.slice(2, 4),
    ]);
  });
});
