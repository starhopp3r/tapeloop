// The changelog handling behind scripts/release.ts prepare, check and notes.
import { describe, expect, it } from "vitest";
import { changelogDate, changelogSection, prepareChangelog } from "../release.ts";

const head = "# Changelog\n\nIntro.\n\n";

describe("release changelog", () => {
  it("moves Unreleased entries under a new dated version and keeps an empty Unreleased", () => {
    const before = `${head}## Unreleased\n\n- Fixed a thing.\n\n## 0.1.0 - 2026-11-25\n\n- First.\n`;
    const after = prepareChangelog(before, "0.1.1", "2026-12-01");
    expect(after).toBe(
      `${head}## Unreleased\n\n## 0.1.1 - 2026-12-01\n\n- Fixed a thing.\n\n## 0.1.0 - 2026-11-25\n\n- First.\n`,
    );
    expect(changelogSection(after, "0.1.1")).toBe("- Fixed a thing.");
    expect(changelogDate(after, "0.1.1")).toBe("2026-12-01");
  });

  it("dates an existing undated section when Unreleased is empty", () => {
    const before = `${head}## Unreleased\n\n## 0.1.0\n\nThe first release.\n`;
    const after = prepareChangelog(before, "0.1.0", "2026-12-02");
    expect(after).toBe(`${head}## Unreleased\n\n## 0.1.0 - 2026-12-02\n\nThe first release.\n`);
    expect(changelogDate(before, "0.1.0")).toBeUndefined();
  });

  it("refuses a new version with nothing under Unreleased", () => {
    expect(() =>
      prepareChangelog(`${head}## Unreleased\n\n## 0.1.0 - 2026-11-25\n`, "0.1.1", "2026-12-01"),
    ).toThrow(/nothing to release/);
  });

  it("finds a section without confusing 0.1.1 with 0.1.10", () => {
    const log = `${head}## 0.1.10 - 2027-01-01\n\nten\n\n## 0.1.1 - 2026-12-01\n\none\n`;
    expect(changelogSection(log, "0.1.1")).toBe("one");
    expect(changelogSection(log, "0.2.0")).toBeUndefined();
  });
});
