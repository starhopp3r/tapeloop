import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeSandbox, runLauncher, type Sandbox } from "../helpers.ts";

describe("TapeLoop's own subcommands", () => {
  let sb: Sandbox;
  beforeAll(() => {
    sb = makeSandbox();
  });
  afterAll(() => sb.cleanup());

  it("doctor reports Node, Pi and the TapeLoop directory", async () => {
    const r = await runLauncher(sb, ["doctor"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/^ok {3}Node: /m);
    expect(r.stdout).toMatch(/^ok {3}Pi: (\S+) installed, \1 pinned$/m);
    expect(r.stdout).toContain(`TapeLoop directory: ${sb.home}/.tapeloop`);
  });

  it("moves the old ~/.tapeloop/tools to ~/.tapeloop/toolchain before anything else, and says so", async () => {
    const own = makeSandbox();
    try {
      const old = join(own.home, ".tapeloop", "tools");
      mkdirSync(join(old, "venvs", "tt-support-tools"), { recursive: true });
      mkdirSync(join(old, "pdk", "librelane-3.0.14"), { recursive: true });
      // No other TapeLoop session is running (the developer's own would postpone the move).
      const r = await runLauncher(own, ["doctor"], { TAPELOOP_TEST_PS: "" });
      expect(r.stderr).toContain(
        "TapeLoop moved its tool directory from ~/.tapeloop/tools to ~/.tapeloop/toolchain.",
      );
      expect(existsSync(old)).toBe(false);
      expect(existsSync(join(own.home, ".tapeloop", "toolchain", "pdk", "librelane-3.0.14"))).toBe(
        true,
      );
      expect(r.stdout).toContain(`Tool directory: ${own.home}/.tapeloop/toolchain`);
      // Once moved, nothing more is said.
      expect((await runLauncher(own, ["doctor"], { TAPELOOP_TEST_PS: "" })).stderr).not.toContain(
        "tool directory",
      );
    } finally {
      own.cleanup();
    }
  });

  it("waits while another TapeLoop session is open", async () => {
    const own = makeSandbox();
    try {
      mkdirSync(join(own.home, ".tapeloop", "tools", "venvs"), { recursive: true });
      const r = await runLauncher(own, ["doctor"], { TAPELOOP_TEST_PS: "tapeloop \n/bin/zsh" });
      expect(r.stderr).toContain("another TapeLoop session is running");
      expect(existsSync(join(own.home, ".tapeloop", "tools", "venvs"))).toBe(true);
    } finally {
      own.cleanup();
    }
  });

  it("leaves an old ~/.tapeloop/tools holding anything else where it is, and doctor says how to move it", async () => {
    const own = makeSandbox();
    try {
      const old = join(own.home, ".tapeloop", "tools");
      mkdirSync(join(old, "venvs"), { recursive: true });
      writeFileSync(join(old, "my-tool.ts"), "export default {}\n");
      const r = await runLauncher(own, ["doctor"], { TAPELOOP_TEST_PS: "" });
      expect(r.stderr).toContain("TapeLoop left its tool directory at ~/.tapeloop/tools:");
      expect(r.stderr).toContain("my-tool.ts");
      expect(existsSync(join(old, "my-tool.ts"))).toBe(true);
      expect(existsSync(join(own.home, ".tapeloop", "toolchain"))).toBe(false);
      expect(r.stdout).toMatch(/Tool directory: .*is still there.*my-tool\.ts/);
      expect(r.stdout).toContain(`mv ${old} ${own.home}/.tapeloop/toolchain`);
    } finally {
      own.cleanup();
    }
  });

  it("new --help lists the registry's templates", async () => {
    const r = await runLauncher(sb, ["new", "--help"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("Usage: tapeloop new [dir] [options]");
    expect(r.stdout).toContain("Template: ihp, sky, sky-analog, gf");
  });

  it("new without a terminal lists the missing flags and creates nothing", async () => {
    const r = await runLauncher(sb, ["new", "--template", "sky"]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain(
      "tapeloop new: missing --title, --author, --description, --top-module.",
    );
    expect(readdirSync(sb.cwd)).toEqual([]);
  });

  it("--help lists TapeLoop's commands before Pi's help", async () => {
    const r = await runLauncher(sb, ["--help"]);
    expect(r.code).toBe(0);
    expect(r.stdout.startsWith("TapeLoop commands:")).toBe(true);
    expect(r.stdout).toContain("tapeloop doctor");
  });

  it("moves a Firecrawl key from tapeloop.json to its own file when it starts, and never prints it", async () => {
    const own = makeSandbox();
    try {
      const KEY = "fc-TESTKEY0000aaaabbbbccccdddd";
      const settings = join(own.home, ".tapeloop", "tapeloop.json");
      mkdirSync(join(own.home, ".tapeloop"), { recursive: true });
      writeFileSync(
        settings,
        JSON.stringify({ ui: { exit: "keep" }, firecrawl: { apiKey: KEY } }),
        {
          mode: 0o600,
        },
      );
      const r = await runLauncher(own, ["new", "--help"], {
        FIRECRAWL_API_KEY: "fc-ENVKEY000011112222",
      });
      const keyFile = join(own.home, ".tapeloop", "secrets", "firecrawl-api-key");
      expect(r.stderr).toContain(`moved the Firecrawl key from ${settings} to ${keyFile}`);
      expect(readFileSync(keyFile, "utf8")).toBe(`${KEY}\n`);
      expect(statSync(keyFile).mode & 0o777).toBe(0o600);
      expect(statSync(join(own.home, ".tapeloop", "secrets")).mode & 0o777).toBe(0o700);
      expect(JSON.parse(readFileSync(settings, "utf8"))).toEqual({ ui: { exit: "keep" } });
      expect(statSync(settings).mode & 0o777).toBe(0o600);
      for (const out of [r.stdout, r.stderr]) {
        expect(out).not.toContain(KEY);
        expect(out).not.toContain("fc-ENVKEY000011112222");
      }
    } finally {
      own.cleanup();
    }
  });
});
