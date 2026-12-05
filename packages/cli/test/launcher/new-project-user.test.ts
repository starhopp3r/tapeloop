// The new-project form's top module suggestion in a real terminal (ADR 0002, Amendments,
// 2026-11-26): with the GitHub username from git's configuration, and with none. The sandbox's
// HOME has no gh login and the working directory is no repository, so git's github.user is the
// only source that can answer; gh is asked and finds nothing, without the network (no token).
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BANNER_DRAWN, makeSandbox, type Sandbox } from "../helpers.ts";
import { PtySession } from "../pty.ts";
import { frames } from "../screen.ts";

const SHIFT_TAB = "\x1b[Z";
const BACKSPACE = "\x7f";
const ENV = { GIT_CONFIG_NOSYSTEM: "1" };

/** The terminal's screen now, as text with runs of spaces collapsed. */
async function shown(s: PtySession, cols: number): Promise<string> {
  const all = await frames(s.raw, cols, 40);
  return (all.at(-1)?.rows ?? []).join(" ").replace(/\s+/g, " ");
}

/** Opens the form and answers up to the top module step. */
async function toTopModule(s: PtySession, title: string): Promise<void> {
  await s.waitForMatch(BANNER_DRAWN);
  await s.command("/new-project --shuttle later --tile none");
  await s.waitForText("step 1 of 12");
  s.write("\r");
  await s.waitForText("step 4 of 12");
  for (const [text, next] of [
    [title, "step 5 of 12"],
    ["Octo Cat", "step 6 of 12"],
    ["A GPU", "step 7 of 12"],
  ] as const) {
    s.write(`${text}\r`);
    await s.waitForText(next);
  }
  s.write("\r");
  await s.waitForText("step 8 of 12");
}

/** Back from the top module step to the title, which is replaced; then forward to the top module. */
async function retitle(s: PtySession, from: string, to: string): Promise<void> {
  // Each wait is for text drawn after its key: "step 4 of 12" and the rest were on screen before,
  // and a wait the old text satisfied read the form a step early (step 7 for 8, load 137,
  // 2026-12-05).
  let at = s.mark();
  for (let i = 0; i < 4; i++) s.write(SHIFT_TAB);
  await s.waitForText("step 4 of 12", 45_000, at);
  at = s.mark();
  s.write(BACKSPACE.repeat(from.length));
  s.write(`${to}\r`);
  await s.waitForText("step 5 of 12", 45_000, at);
  for (const step of [6, 7, 8]) {
    at = s.mark();
    s.write("\r");
    await s.waitForText(`step ${step} of 12`, 45_000, at);
  }
}

describe("the top module suggestion in a terminal", () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = makeSandbox();
  });
  afterEach(() => sb.cleanup());

  it("includes the username from git's configuration, and keeps the user's own edit", async () => {
    writeFileSync(join(sb.home, ".gitconfig"), "[github]\n\tuser = Star-Hopp3r\n");
    const s = new PtySession(sb, [], ENV, { cols: 100, rows: 40 });
    try {
      await toTopModule(s, "Smol GPU");
      await s.waitForText("> tt_um_star_hopp3r_smol_gpu");
      expect(await shown(s, 100)).toContain(
        "Built from your GitHub username (git config) and the project title.",
      );
      // The user's edit, accepted, then a new title: the edit stays.
      s.write("_v2\r");
      await s.waitForText("step 9 of 12");
      const back = s.mark();
      s.write(SHIFT_TAB);
      await s.waitForText("step 8 of 12", 45_000, back);
      await retitle(s, "Smol GPU", "Big GPU");
      const rows = await shown(s, 100);
      expect(rows).toContain("> tt_um_star_hopp3r_smol_gpu_v2");
      expect(rows).toContain("Big GPU");
      s.write("\x1b");
      await s.waitForText("Discard what you entered?");
      s.write("\r");
      await s.waitForText("No project created.");
    } finally {
      await s.quit();
    }
  });

  it("without a username, suggests the title alone and follows a new title", async () => {
    const s = new PtySession(sb, [], ENV, { cols: 60, rows: 40 });
    try {
      await toTopModule(s, "Smol GPU");
      await s.waitForText("> tt_um_smol_gpu");
      const first = await shown(s, 60);
      expect(first).toContain("Starts with tt_um_; adding your GitHub username keeps the name");
      expect(first).not.toContain("Built from");
      // Accepted as suggested, then a new title: the suggestion follows it.
      s.write("\r");
      await s.waitForText("step 9 of 12");
      const back = s.mark();
      s.write(SHIFT_TAB);
      await s.waitForText("step 8 of 12", 45_000, back);
      await retitle(s, "Smol GPU", "Big GPU");
      expect(await shown(s, 60)).toContain("> tt_um_big_gpu");
      s.write("\x1b");
      await s.waitForText("Discard what you entered?");
      s.write("\r");
      await s.waitForText("No project created.");
    } finally {
      await s.quit();
    }
  });
});
