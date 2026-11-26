import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadTemplates } from "@tapeloop/shared";
import { describe, expect, it, vi } from "vitest";
import { type NewEnv, runNew, USER_WAIT_MS } from "../../src/commands/new.ts";

function env(over: Partial<NewEnv> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const launched: string[][] = [];
  const e: NewEnv = {
    cwd: "/work",
    interactive: false,
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    launch: async (args) => {
      launched.push(args);
    },
    templates: loadTemplates(),
    ...over,
  };
  return { e, out, err, launched };
}

describe("runNew", () => {
  it("prints usage with the registry's template ids", async () => {
    const s = env();
    expect(await runNew(["--help"], s.e)).toBe(0);
    expect(s.out[0]).toContain("Template: ihp, sky, sky-analog, gf");
  });

  it("opens the TUI wizard with the given flags when a terminal is attached and flags are missing", async () => {
    const s = env({ interactive: true });
    expect(await runNew(["my dir", "--template", "sky"], s.e)).toBe(0);
    expect(s.launched).toEqual([
      ["--no-session", '/new-project "my dir" --template sky --exit-when-done'],
    ]);
  });

  it("lists missing flags without a terminal", async () => {
    const s = env();
    expect(await runNew(["--template", "sky"], s.e)).toBe(2);
    expect(s.err[0]).toBe(
      "tapeloop new: missing --title, --author, --description, --top-module, --pins. Run it in a terminal to be asked, or pass them as flags.",
    );
    expect(s.launched).toEqual([]);
  });

  it("names the suggested top module, with the GitHub username, when it is missing", async () => {
    const looked: string[] = [];
    const s = env({
      githubUser: async (cwd) => {
        looked.push(cwd);
        return { login: "Star-Hopp3r", source: "remote" };
      },
    });
    expect(await runNew(["--template", "sky", "--title", "Smol GPU"], s.e)).toBe(2);
    expect(s.err[0]).toBe(
      "tapeloop new: missing --author, --description, --top-module, --pins. Run it in a terminal to be asked, or pass them as flags. Suggested: --top-module tt_um_star_hopp3r_smol_gpu",
    );
    expect(looked).toEqual(["/work"]);
    // No username: the title alone. No title: no suggestion, and no lookup.
    const none = env({ githubUser: async () => undefined });
    await runNew(["--template", "sky", "--title", "Smol GPU"], none.e);
    expect(none.err[0]).toMatch(/Suggested: --top-module tt_um_smol_gpu$/);
    const untitled = env({
      githubUser: async () => {
        throw new Error("not asked");
      },
    });
    await runNew(["--template", "sky"], untitled.e);
    expect(untitled.err[0]).not.toContain("Suggested");
  });

  it("goes without the username when the lookup is slow", async () => {
    vi.useFakeTimers();
    try {
      const s = env({ githubUser: () => new Promise(() => {}) });
      const done = runNew(["--template", "sky", "--title", "Smol GPU"], s.e);
      await vi.advanceTimersByTimeAsync(USER_WAIT_MS + 10);
      expect(await done).toBe(2);
      expect(s.err[0]).toMatch(/Suggested: --top-module tt_um_smol_gpu$/);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects bad options and the internal --exit-when-done", async () => {
    const s = env({ interactive: true });
    expect(await runNew(["--nope"], s.e)).toBe(2);
    expect(await runNew(["--exit-when-done"], s.e)).toBe(2);
    expect(s.launched).toEqual([]);
  });

  it("reports an invalid value from complete flags as a user error", async () => {
    const s = env();
    const code = await runNew(
      [
        join(mkdtempSync(join(tmpdir(), "tapeloop-new-")), "x"),
        "--template",
        "sky",
        "--title",
        "T",
        "--author",
        "A",
        "--description",
        "D",
        "--top-module",
        "adder",
        "--pins",
        "uo[0]=q",
      ],
      s.e,
    );
    expect(code).toBe(1);
    expect(s.err[0]).toMatch(/^tapeloop new: The top module name must start with "tt_um_"/);
  });

  it("reports an unknown template", async () => {
    const s = env();
    const code = await runNew(
      [
        "--template",
        "nope",
        "--title",
        "T",
        "--author",
        "A",
        "--description",
        "D",
        "--top-module",
        "tt_um_t",
        "--pins",
        "uo[0]=q",
      ],
      s.e,
    );
    expect(code).toBe(2);
    expect(s.err[0]).toMatch(/Unknown template "nope"/);
  });
});
