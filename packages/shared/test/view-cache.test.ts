// /view-chip's picture cache: keys and the size limit.
import { mkdirSync, readdirSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fileHash, type PictureKey, pictureName, pruneCache, touch } from "../src/view/cache.js";
import { tempDir } from "./helpers.ts";

const key: PictureKey = {
  gds: "a".repeat(64),
  lyp: "b".repeat(64),
  klayout: "KLayout 0.30.8",
  box: { left: 0, bottom: 0, right: 161, top: 111.52 },
  size: { width: 1100, height: 580 },
  hidden: ["68/20", "69/20"],
};

describe("picture names", () => {
  it("are 32 hex characters and stable", () => {
    expect(pictureName(key)).toMatch(/^[0-9a-f]{32}\.png$/);
    expect(pictureName({ ...key })).toBe(pictureName(key));
  });

  it("change with the layout's content, the layer file, KLayout, the region, the size and the hidden layers", () => {
    const n = pictureName(key);
    for (const k of [
      { ...key, gds: "c".repeat(64) },
      { ...key, lyp: "c".repeat(64) },
      { ...key, klayout: "KLayout 0.30.7 in librelane/librelane:3.0.14" },
      { ...key, box: { ...key.box, left: 0.001 } },
      { ...key, size: { width: 1100, height: 581 } },
      { ...key, hidden: ["68/20"] },
    ])
      expect(pictureName(k)).not.toBe(n);
  });

  it("ignore the order of hidden layers and float noise below a picometre", () => {
    expect(pictureName({ ...key, hidden: ["69/20", "68/20"] })).toBe(pictureName(key));
    expect(pictureName({ ...key, box: { ...key.box, top: 111.52 + 1e-9 } })).toBe(pictureName(key));
  });
});

describe("the cache limit", () => {
  let t: ReturnType<typeof tempDir>;
  afterEach(() => t.cleanup());

  it("removes the pictures used longest ago until the cache fits, and nothing else", () => {
    t = tempDir();
    const dir = join(t.path, "cache");
    mkdirSync(dir);
    const names = ["0", "1", "2", "3"].map((d) => `${d.repeat(32)}.png`);
    names.forEach((n, i) => {
      writeFileSync(join(dir, n), Buffer.alloc(100));
      const when = new Date(Date.UTC(2026, 10, 1, 0, i));
      utimesSync(join(dir, n), when, when);
    });
    writeFileSync(join(dir, "notes.txt"), Buffer.alloc(1000));
    // Using the oldest makes it the newest.
    touch(join(dir, names[0] as string), new Date(Date.UTC(2026, 10, 2)));
    const removed = pruneCache(dir, 250).map((p) => p.slice(dir.length + 1));
    expect(removed).toEqual([names[1], names[2]]);
    expect(readdirSync(dir).sort()).toEqual([names[0], names[3], "notes.txt"].sort());
  });

  it("is quiet about a missing directory", () => {
    t = tempDir();
    expect(pruneCache(join(t.path, "none"))).toEqual([]);
  });

  it("touch updates the time a picture was used", () => {
    t = tempDir();
    const p = join(t.path, `${"a".repeat(32)}.png`);
    writeFileSync(p, "x");
    const when = new Date(Date.UTC(2027, 0, 1));
    touch(p, when);
    expect(statSync(p).mtime.getTime()).toBe(when.getTime());
  });

  it("hashes a file's content", async () => {
    t = tempDir();
    const p = join(t.path, "f");
    writeFileSync(p, "abc");
    expect(await fileHash(p)).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});
