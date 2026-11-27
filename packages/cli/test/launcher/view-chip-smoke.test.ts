// biome-ignore-all lint/suspicious/noControlCharactersInRegex: these patterns match terminal escape sequences.
// Prototype smoke run of /view-chip in a pseudo-terminal that answers Kitty's graphics query, on a
// real hardened project named by VIEW_CHIP_SMOKE_PROJECT. Not part of the suite: it runs only when
// that variable is set. Writes the transmitted pictures to VIEW_CHIP_SMOKE_OUT.

import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FAUX_ARGS, makeSandbox, type Sandbox } from "../helpers.ts";
import { PtySession } from "../pty.ts";
import { frames } from "../screen.ts";

const PROJECT = process.env.VIEW_CHIP_SMOKE_PROJECT;
const OUT = process.env.VIEW_CHIP_SMOKE_OUT ?? "";
const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Answers the probe as a Kitty-protocol terminal with 10×20 pixel cells would. */
function answer(s: PtySession, seen: { at: number }) {
  const raw = s.raw.slice(seen.at);
  seen.at = s.raw.length;
  for (const m of raw.matchAll(/\x1b_Gi=(\d+),s=1,v=1,a=q/g)) s.write(`\x1b_Gi=${m[1]};OK\x1b\\`);
  for (const m of raw.matchAll(/\x1b_Ga=q,i=(\d+),e=T,U=1/g))
    s.write(`\x1b_Gi=${m[1]},e=T,U=1;OK\x1b\\`);
  if (raw.includes("\x1b[16t")) s.write("\x1b[6;20;10t");
  if (raw.includes("\x1b[c")) s.write("\x1b[?62;22c");
}

/** Every picture transmitted, as PNG bytes, in order. */
function pictures(raw: string): { id: number; cols: number; rows: number; png: Buffer }[] {
  const out: { id: number; cols: number; rows: number; png: Buffer }[] = [];
  const re = /\x1b_G([^;\x1b]*);([^\x1b]*)\x1b\\/g;
  let cur: { id: number; cols: number; rows: number; data: string } | undefined;
  for (const m of raw.matchAll(re)) {
    const keys = Object.fromEntries((m[1] ?? "").split(",").map((kv) => kv.split("=")));
    if (keys.a === "T") {
      cur = { id: Number(keys.i), cols: Number(keys.c), rows: Number(keys.r), data: m[2] ?? "" };
      if (keys.m !== "1") {
        out.push({ ...cur, png: Buffer.from(cur.data, "base64") });
        cur = undefined;
      }
    } else if (cur && keys.m !== undefined) {
      cur.data += m[2] ?? "";
      if (keys.m === "0") {
        out.push({ ...cur, png: Buffer.from(cur.data, "base64") });
        cur = undefined;
      }
    }
  }
  return out;
}

describe.skipIf(!PROJECT)("view-chip prototype smoke", () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = makeSandbox();
  });
  afterEach(() => sb.cleanup());

  it("opens, zooms, pans and closes", async () => {
    const proj = join(sb.cwd, "proj");
    cpSync(PROJECT as string, proj, {
      recursive: true,
      filter: (src) => !src.includes("/tt/") && !src.endsWith("/tt"),
    });
    // The real PDK roots, and the developer's viewer environment if one exists.
    const tools = join(sb.home, ".tapeloop", "toolchain");
    mkdirSync(join(tools, "venvs"), { recursive: true });
    symlinkSync(join(homedir(), ".tapeloop", "toolchain", "pdk"), join(tools, "pdk"));
    if (process.env.VIEW_CHIP_SMOKE_BROKEN)
      // As on the owner's machine: made through uv's ~/.local/bin link, so its Python cannot start.
      // Its ensurepip step fails too, leaving the directory as the owner's was.
      try {
        execFileSync("python3.12", ["-m", "venv", join(tools, "venvs", "klayout-0.30.8")], {
          stdio: "ignore",
        });
      } catch {}
    if (process.env.VIEW_CHIP_SMOKE_VENV)
      symlinkSync(process.env.VIEW_CHIP_SMOKE_VENV, join(tools, "venvs", "klayout-0.30.8"));
    const cols = 120;
    const rows = 40;
    const mode = process.env.VIEW_CHIP_SMOKE_MODE ?? "regular";
    const s = new PtySession(
      { ...sb, cwd: proj },
      ["--tui-mode", mode, ...FAUX_ARGS],
      {},
      { cols, rows, raw: true },
    );
    const seen = { at: 0 };
    const timer = setInterval(() => answer(s, seen), 20);
    try {
      await s.waitForText("Chip design harness for Tiny Tapeout");
      await s.command("/view-chip");
      if (!process.env.VIEW_CHIP_SMOKE_VENV) {
        await s.waitForText("needs KLayout's Python module", 60_000);
        await settle(500);
        s.write("\r");
      }
      await s.waitForText("1 px =", 240_000);
      await settle(1500);
      s.write("+");
      await settle(1200);
      s.write("+");
      await settle(1200);
      s.write("\x1b[C");
      await settle(1200);
      s.write("f");
      await settle(1200);
      const before = await frames(s.raw, cols, rows);
      s.write("q");
      await settle(800);
      const all = await frames(s.raw, cols, rows);
      const pics = pictures(s.raw);
      if (OUT) {
        mkdirSync(OUT, { recursive: true });
        pics.forEach((p, i) => {
          writeFileSync(join(OUT, `pic-${i}-${p.id}-${p.cols}x${p.rows}.png`), p.png);
        });
        writeFileSync(join(OUT, "screen-open.txt"), (before.at(-1)?.rows ?? []).join("\n"));
        writeFileSync(join(OUT, "screen-closed.txt"), (all.at(-1)?.rows ?? []).join("\n"));
        writeFileSync(join(OUT, "raw.txt"), s.raw.replace(/\x1b_G[^\x1b]*\x1b\\/g, "<G>"));
      }
      const left = (() => {
        try {
          return execFileSync(
            "sh",
            ["-c", "ps -axo pid,ppid,etime,command | grep -v grep | grep klayout.lay || true"],
            { encoding: "utf8" },
          ).trim();
        } catch {
          return "";
        }
      })();
      expect(left).toBe("");
      expect(pics.length).toBeGreaterThanOrEqual(3);
      expect(all.at(-1)?.rows.join("\n")).not.toContain("\u{10EEEE}");
    } finally {
      if (OUT) {
        mkdirSync(OUT, { recursive: true });
        writeFileSync(join(OUT, "raw-final.txt"), s.raw.replace(/\x1b_G[^\x1b]*\x1b\\/g, "<G>"));
      }
      clearInterval(timer);
      await s.quit();
    }
  }, 420_000);
});
