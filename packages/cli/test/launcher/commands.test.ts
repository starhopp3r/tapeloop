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

  it("new lists the registry's templates and says it is not built yet", async () => {
    const r = await runLauncher(sb, ["new"]);
    expect(r.code).toBe(1);
    for (const id of ["ihp", "sky", "sky-analog", "gf"])
      expect(r.stdout).toMatch(new RegExp(`^ {2}${id} `, "m"));
    expect(r.stdout).toContain("not built yet");
  });

  it("--help lists TapeLoop's commands before Pi's help", async () => {
    const r = await runLauncher(sb, ["--help"]);
    expect(r.code).toBe(0);
    expect(r.stdout.startsWith("TapeLoop commands:")).toBe(true);
    expect(r.stdout).toContain("tapeloop doctor");
  });
});
