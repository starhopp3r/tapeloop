// Fails the first time it runs in a folder and passes after: the flaky reporter's fixture, which
// scripts/test/flaky-reporter.test.ts runs in a child Vitest with FLAKY_MARK set. Not a test of its
// own: the unit project takes only *.test.ts.
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("a group", () => {
  it("fails the first time only", () => {
    const mark = join(process.env.FLAKY_MARK ?? "", "tried");
    const first = !existsSync(mark);
    writeFileSync(mark, "x");
    expect(first).toBe(false);
  });
  it("always passes", () => expect(1).toBe(1));
});
