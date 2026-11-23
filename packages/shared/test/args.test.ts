import { describe, expect, it } from "vitest";
import {
  joinArgs,
  loadTemplates,
  missingFlags,
  newUsage,
  parseNewArgs,
  requestFromArgs,
  splitArgs,
} from "../src/index.ts";

describe("parseNewArgs", () => {
  it("reads a directory and every option, in both --flag value and --flag=value forms", () => {
    const { args, errors } = parseNewArgs([
      "chips/adder",
      "--template",
      "sky",
      "--title=My Adder",
      "--author",
      "Octo",
      "--tiles",
      "1x2",
      "--top-module=tt_um_octo_adder",
      "--github",
      "octo/adder",
      "--public",
    ]);
    expect(errors).toEqual([]);
    expect(args).toEqual({
      dir: "chips/adder",
      template: "sky",
      title: "My Adder",
      author: "Octo",
      tiles: "1x2",
      topModule: "tt_um_octo_adder",
      github: "octo/adder",
      visibility: "public",
      exitWhenDone: false,
      help: false,
    });
  });

  it("reports unknown options, extra arguments and missing values", () => {
    expect(parseNewArgs(["--colour", "x"]).errors).toContain("Unknown option --colour.");
    expect(parseNewArgs(["a", "b"]).errors).toContain("Unexpected argument b.");
    expect(parseNewArgs(["--title"]).errors).toContain("--title needs a value.");
  });

  it("requires --github for a visibility flag", () => {
    expect(parseNewArgs(["--private"]).errors).toContain("--private needs --github.");
  });

  it("recognises help and the internal --exit-when-done", () => {
    expect(parseNewArgs(["-h"]).args.help).toBe(true);
    expect(parseNewArgs(["--exit-when-done"]).args.exitWhenDone).toBe(true);
  });
});

describe("missingFlags", () => {
  it("needs template, title, author and top module; dir, tiles and GitHub are optional", () => {
    expect(missingFlags(parseNewArgs([]).args)).toEqual([
      "--template",
      "--title",
      "--author",
      "--top-module",
    ]);
    const complete = parseNewArgs([
      "--template",
      "sky",
      "--title",
      "T",
      "--author",
      "A",
      "--top-module",
      "tt_um_t",
    ]);
    expect(missingFlags(complete.args)).toEqual([]);
  });
});

describe("requestFromArgs", () => {
  const templates = loadTemplates();
  const base = [
    "--template",
    "sky-analog",
    "--title",
    "My Amp",
    "--author",
    "A",
    "--top-module",
    "tt_um_a_amp",
  ];

  it("defaults the tile size to the template's and the directory to the title", () => {
    const { request } = requestFromArgs(parseNewArgs(base).args, templates, "/work");
    expect(request?.fields.tiles).toBe("1x2");
    expect(request?.targetDir).toBe("/work/my-amp");
    expect(request?.github).toBeUndefined();
  });

  it("defaults a GitHub repository to private", () => {
    const { request } = requestFromArgs(
      parseNewArgs([...base, "--github", "amp"]).args,
      templates,
      "/w",
    );
    expect(request?.github).toEqual({ repo: "amp", visibility: "private" });
  });

  it("names the valid templates when the id is unknown", () => {
    const args = parseNewArgs([...base, "--template", "ihp-analog"]).args;
    expect(requestFromArgs(args, templates, "/w").errors[0]).toMatch(/ihp, sky, sky-analog, gf/);
  });
});

describe("splitArgs and joinArgs", () => {
  it("splits on whitespace and honours quotes and escapes", () => {
    expect(splitArgs(`dir --title "My \\"big\\" chip" --author 'O Cat'  x\\ y ""`)).toEqual([
      "dir",
      "--title",
      'My "big" chip',
      "--author",
      "O Cat",
      "x y",
      "",
    ]);
  });

  it("round-trips through joinArgs", () => {
    const argv = ["a b", 'q"uote', "back\\slash", "", "plain", "--x=1", "ünï"];
    expect(splitArgs(joinArgs(argv))).toEqual(argv);
  });
});

describe("newUsage", () => {
  it("lists the registry's template ids", () => {
    expect(newUsage(["one", "two"])).toContain("--template <id>       Template: one, two");
  });
});
