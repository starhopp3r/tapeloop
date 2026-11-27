// /view-chip's command: its messages and the helpers around the panel (ADR 0012).
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { tempDir } from "../../shared/test/helpers.ts";
import {
  CONFIRMED_TERMINALS,
  cannotShowMessage,
  magFiles,
  openCommand,
  wholeChipSize,
} from "../extensions/ui/view-chip-command.ts";

describe("a terminal that cannot display images", () => {
  it("is told so, with why, and the terminals seen working; nothing is drawn instead", () => {
    const m = cannotShowMessage({ graphics: false, placeholders: undefined, complete: true });
    expect(m).toContain(
      "This terminal cannot display images: it did not answer Kitty's graphics query.",
    );
    for (const t of CONFIRMED_TERMINALS) expect(m).toContain(t);
    expect(m).toContain("tmux");
    expect(
      cannotShowMessage({
        graphics: false,
        placeholders: undefined,
        complete: true,
        error: "EINVAL",
      }),
    ).toContain('"EINVAL"');
    expect(cannotShowMessage({ graphics: true, placeholders: false, complete: true })).toContain(
      "does not support Unicode placeholders",
    );
  });

  it("lists as confirmed only terminals someone has seen work", () => {
    expect(CONFIRMED_TERMINALS).toEqual(["Ghostty 1.4.0"]);
  });

  it("opens the saved picture with the system's own command", () => {
    expect(openCommand("/p/x.png", "darwin")).toEqual(["open", "/p/x.png"]);
    expect(openCommand("/p/x.png", "linux")).toEqual(["xdg-open", "/p/x.png"]);
    expect(openCommand("C:\\x.png", "win32")).toEqual(["cmd", "/c", "start", "", "C:\\x.png"]);
  });
});

describe("the whole chip in a file", () => {
  it("is 2048 pixels on the die's long side, in the die's proportions", () => {
    expect(wholeChipSize({ left: 0, bottom: 0, right: 161, top: 111.52 })).toEqual({
      width: 2048,
      height: 1419,
    });
    expect(wholeChipSize({ left: 0, bottom: 0, right: 161, top: 225.76 })).toEqual({
      width: 1461,
      height: 2048,
    });
  });
});

describe("Magic files for the analog layout's staleness", () => {
  let t: ReturnType<typeof tempDir>;
  afterEach(() => t.cleanup());
  it("are found anywhere in the project except tt/, .git and .tapeloop", () => {
    t = tempDir();
    for (const f of [
      "mag/a.mag",
      "mag/sub/b.mag",
      "tt/x.mag",
      ".git/y.mag",
      ".tapeloop/z.mag",
      "gds/a.gds",
    ]) {
      mkdirSync(join(t.path, f, ".."), { recursive: true });
      writeFileSync(join(t.path, f), "");
    }
    const when = new Date(Date.UTC(2026, 10, 26));
    utimesSync(join(t.path, "mag/a.mag"), when, when);
    const found = magFiles(t.path);
    expect(found.map((f) => f.rel).sort()).toEqual(["mag/a.mag", "mag/sub/b.mag"]);
    expect(found.find((f) => f.rel === "mag/a.mag")?.modified.getTime()).toBe(when.getTime());
  });
});
