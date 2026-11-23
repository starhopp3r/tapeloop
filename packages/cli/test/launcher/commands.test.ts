import { readdirSync } from "node:fs";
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
      "tapeloop new: missing --title, --author, --description, --top-module, --pins.",
    );
    expect(readdirSync(sb.cwd)).toEqual([]);
  });

  it("--help lists TapeLoop's commands before Pi's help", async () => {
    const r = await runLauncher(sb, ["--help"]);
    expect(r.code).toBe(0);
    expect(r.stdout.startsWith("TapeLoop commands:")).toBe(true);
    expect(r.stdout).toContain("tapeloop doctor");
  });
});
