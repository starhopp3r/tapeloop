import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_THEME, packArgs, themeArgs } from "../../src/launch.ts";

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

describe("the pack's arguments", () => {
  it("load the pack once, also when a resumed command already names it", () => {
    const dir = mkdtempSync(join(tmpdir(), "tapeloop-theme-"));
    try {
      expect(packArgs(["--session", "s"], "/pack", dir)).toEqual([
        "-e",
        "/pack",
        "--use-theme",
        DEFAULT_THEME,
        "--session",
        "s",
      ]);
      // A program-resume command (Pi 1.7.0, OSC 7577) repeats the -e Pi was started with.
      const resumed = ["--session", "s", "-e", "/pack"];
      expect(packArgs(resumed, "/pack", dir)).toEqual(["--use-theme", DEFAULT_THEME, ...resumed]);
      expect(
        packArgs(["--extension", "/pack"], "/pack", dir).filter((a) => a === "/pack"),
      ).toHaveLength(1);
      // Another extension, or the pack named only after --, still gets TapeLoop's pack.
      expect(packArgs(["-e", "/other"], "/pack", dir).slice(0, 2)).toEqual(["-e", "/pack"]);
      expect(packArgs(["--", "-e", "/pack"], "/pack", dir).slice(0, 2)).toEqual(["-e", "/pack"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
