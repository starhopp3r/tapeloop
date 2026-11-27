// biome-ignore-all lint/suspicious/noControlCharactersInRegex: these patterns match terminal escape sequences.
// A live run of /view-chip with the real renderer, in a pseudo-terminal that answers Kitty's graphics
// query, on a real project named by VIEW_CHIP_SMOKE_PROJECT (a harden, or an analog export). Runs
// only when that variable is set (ADR 0012). VIEW_CHIP_SMOKE_VENV links an existing renderer
// environment (otherwise the setup dialog is accepted and it is made in the sandbox);
// VIEW_CHIP_SMOKE_BROKEN makes a broken one first; VIEW_CHIP_SMOKE_MODE picks fullscreen or regular;
// VIEW_CHIP_SMOKE_OUT receives the pictures sent and the screens.

import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FAUX_ARGS, makeSandbox, type Sandbox } from "../helpers.ts";
import { answerKitty, pictures } from "../kitty-terminal.ts";
import { PtySession } from "../pty.ts";
import { frames } from "../screen.ts";

const PROJECT = process.env.VIEW_CHIP_SMOKE_PROJECT;
const OUT = process.env.VIEW_CHIP_SMOKE_OUT ?? "";
const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!PROJECT)("/view-chip live run with the real renderer", () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = makeSandbox();
  });
  afterEach(() => sb.cleanup());

  it("opens, zooms, pans and closes", async () => {
    const proj = join(sb.cwd, "proj");
    cpSync(PROJECT as string, proj, {
      recursive: true,
      preserveTimestamps: true,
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
    const stopAnswering = answerKitty(s);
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
      // Renderers started by this launcher (its process tree), not by other TapeLoop sessions.
      const left = (() => {
        const rows = execFileSync("ps", ["-axo", "pid=,ppid=,command="], { encoding: "utf8" })
          .split("\n")
          .map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l))
          .filter((m): m is RegExpExecArray => m !== null);
        const tree = new Set([s.pid]);
        for (let grew = true; grew; ) {
          grew = false;
          for (const m of rows)
            if (tree.has(Number(m[2])) && !tree.has(Number(m[1]))) {
              tree.add(Number(m[1]));
              grew = true;
            }
        }
        return rows
          .filter((m) => tree.has(Number(m[1])) && /klayout/.test(m[3] ?? ""))
          .map((m) => m[1])
          .join(",");
      })();
      expect(left).toBe("");
      expect(pics.length).toBeGreaterThanOrEqual(3);
      expect(all.at(-1)?.rows.join("\n")).not.toContain("\u{10EEEE}");
    } finally {
      if (OUT) {
        mkdirSync(OUT, { recursive: true });
        writeFileSync(join(OUT, "raw-final.txt"), s.raw.replace(/\x1b_G[^\x1b]*\x1b\\/g, "<G>"));
      }
      stopAnswering();
      await s.quit();
    }
  }, 420_000);
});
