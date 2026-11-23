import { describe, expect, it } from "vitest";
import { route, updateIncludesSelf } from "../../src/args.ts";

describe("route", () => {
  it("starts Pi with the pack when there are no arguments", () => {
    expect(route([])).toEqual({ kind: "pi", args: [], loadPack: true, help: false });
  });

  it("keeps TapeLoop's own subcommands", () => {
    expect(route(["new", "sky"])).toEqual({ kind: "new", args: ["sky"] });
    expect(route(["doctor"])).toEqual({ kind: "doctor", args: [] });
  });

  it("answers --version and -v itself, wherever Pi would", () => {
    expect(route(["--version"])).toEqual({ kind: "version" });
    expect(route(["-v"])).toEqual({ kind: "version" });
    expect(route(["--model", "x", "--version"])).toEqual({ kind: "version" });
  });

  it("passes -v after -- through to Pi as a message", () => {
    expect(route(["--", "-v"])).toMatchObject({ kind: "pi", loadPack: true });
  });

  it("does not pass the pack to subcommands that start no session", () => {
    for (const sub of ["install", "remove", "uninstall", "list", "config", "auth", "mcp"]) {
      expect(route([sub, "x"])).toEqual({
        kind: "pi",
        args: [sub, "x"],
        loadPack: false,
        help: false,
      });
    }
  });

  it("marks help so TapeLoop's commands are listed first", () => {
    expect(route(["--help"])).toMatchObject({ kind: "pi", help: true, loadPack: true });
  });

  it("intercepts self-update forms of update", () => {
    expect(route(["update"])).toEqual({ kind: "self-update" });
    expect(route(["update", "--extensions"])).toMatchObject({ kind: "pi", loadPack: false });
  });
});

describe("updateIncludesSelf", () => {
  it.each([
    [[]],
    [["self"]],
    [["pi"]],
    [["--self"]],
    [["--all"]],
    [["--force"]],
    [["--self", "--extensions"]],
    [["pi", "--extensions"]],
    [["--models", "--self"]],
  ])("%j updates Pi", (rest) => {
    expect(updateIncludesSelf(rest)).toBe(true);
  });

  it.each([
    [["--extensions"]],
    [["--models"]],
    [["npm:@example/pkg"]],
    [["--extension", "npm:@example/pkg"]],
    [["--extension", "self"]],
    [["--help"]],
    [["-h"]],
  ])("%j does not update Pi", (rest) => {
    expect(updateIncludesSelf(rest)).toBe(false);
  });
});
