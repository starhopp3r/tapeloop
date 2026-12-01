// The timing switch (TAPELOOP_ART_TIMING): interactions measured at the application's side.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { artTiming, TIMING_HEADER, writeKind } from "../extensions/ui/art-timing.ts";

function clock() {
  let t = 0;
  const timers: { at: number; fn: () => void }[] = [];
  return {
    now: () => t,
    schedule: ((fn: () => void, ms: number) => {
      const h = { at: t + ms, fn };
      timers.push(h);
      return h as unknown as ReturnType<typeof setTimeout>;
    }) as unknown as typeof setTimeout,
    advance(ms: number) {
      t += ms;
      for (const h of [...timers].sort((a, b) => a.at - b.at))
        if (h.at <= t && timers.includes(h)) {
          timers.splice(timers.indexOf(h), 1);
          h.fn();
        }
    },
  };
}

describe("the timing switch", () => {
  it("is off without a file and costs nothing", () => {
    const t = artTiming(undefined);
    expect(t.on).toBe(false);
    expect(t.block("x", () => 3)).toBe(3);
    t.key("place");
    t.write("text");
    expect(t.done).toEqual([]);
  });

  it("sorts writes: text, pictures, moves and deletions", () => {
    expect(writeKind("\x1b[2K hello")).toBe("text");
    expect(writeKind("\x1b_Ga=T,f=100,i=5;AAAA\x1b\\")).toBe("picture");
    expect(writeKind("\x1b_Ga=p,i=5,p=1,P=4,Q=1,H=2,V=3\x1b\\")).toBe("move");
    expect(writeKind("\x1b_Ga=d,d=I,i=5,q=2\x1b\\")).toBe("delete");
  });

  it("measures an interaction: first change, final picture, bytes, pictures, the longest block", () => {
    const dir = mkdtempSync(join(tmpdir(), "art-timing-"));
    const file = join(dir, "t.tsv");
    const c = clock();
    const t = artTiming(file, { now: c.now, schedule: c.schedule, quietMs: 600 });
    t.key("adjust");
    t.label("adjust: change Cut-off");
    c.advance(4);
    t.block("making the squares", () => c.advance(20));
    t.write("text frame");
    c.advance(100);
    t.begin("picture");
    c.advance(700); // the picture is still being drawn: not summed up yet
    expect(t.done).toHaveLength(0);
    t.write("\x1b_Ga=T,i=9;AAAA\x1b\\");
    t.end("picture");
    c.advance(650);
    expect(t.done).toHaveLength(1);
    const it0 = t.done[0];
    expect(it0).toMatchObject({
      step: "adjust",
      label: "adjust: change Cut-off",
      keys: 1,
      firstChangeMs: 24,
      finalPictureMs: 824,
      pictures: 1,
      moves: 0,
      textBytes: 10,
      blockedBy: "making the squares",
    });
    const lines = readFileSync(file, "utf8").trim().split("\n");
    expect(lines[0]).toBe(TIMING_HEADER);
    expect(lines[1]?.split("\t").slice(1, 6)).toEqual([
      "adjust",
      "adjust: change Cut-off",
      "1",
      "24.0",
      "824.0",
    ]);
  });

  it("counts a held key's repeats in one interaction, the worst first change of them", () => {
    const c = clock();
    const t = artTiming(join(mkdtempSync(join(tmpdir(), "art-timing-")), "t.tsv"), {
      now: c.now,
      schedule: c.schedule,
    });
    for (let i = 0; i < 5; i++) {
      t.key("place");
      c.advance(i === 2 ? 40 : 10);
      t.write("\x1b_Ga=p,i=3,p=1,P=2,Q=1\x1b\\");
      c.advance(23);
    }
    t.flush();
    expect(t.done[0]).toMatchObject({ keys: 5, moves: 5, pictures: 0, firstChangeMs: 40 });
  });

  it("counts writes through a wrapped terminal and undoes the wrap", () => {
    const c = clock();
    const t = artTiming(join(mkdtempSync(join(tmpdir(), "art-timing-")), "t.tsv"), {
      now: c.now,
      schedule: c.schedule,
    });
    const seen: string[] = [];
    const term = { write: (d: string) => void seen.push(d) };
    const original = term.write;
    const undo = t.wrapWrite(term);
    t.key("style");
    term.write("abc");
    expect(seen).toEqual(["abc"]);
    t.flush();
    expect(t.done[0]?.bytes).toBe(3);
    undo();
    expect(term.write).toBe(original);
  });
});
