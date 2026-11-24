import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_THEME, themeArgs } from "../../src/launch.ts";

describe("TapeLoop's default themes", () => {
  it("start with tapeloop-light/tapeloop-dark unless the user chose a theme", () => {
    const dir = mkdtempSync(join(tmpdir(), "tapeloop-theme-"));
    expect(DEFAULT_THEME).toBe("tapeloop-light/tapeloop-dark");
    expect(themeArgs([], dir)).toEqual(["--use-theme", DEFAULT_THEME]);
    expect(themeArgs(["--use-theme", "dark"], dir)).toEqual([]);
    expect(themeArgs(["--use-theme=light"], dir)).toEqual([]);
    writeFileSync(join(dir, "settings.json"), '{ "theme": "dark" }');
    expect(themeArgs([], dir)).toEqual([]);
    writeFileSync(join(dir, "settings.json"), '{ "quietStartup": true }');
    expect(themeArgs([], dir)).toEqual(["--use-theme", DEFAULT_THEME]);
    rmSync(dir, { recursive: true, force: true });
  });
});
