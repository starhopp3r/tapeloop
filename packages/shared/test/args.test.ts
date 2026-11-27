import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  joinArgs,
  loadTemplates,
  missingFlags,
  newUsage,
  parseNewArgs,
  requestFromArgs,
  splitArgs,
  topModuleSuggestion,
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
      "--description",
      "Adds",
      "--pins=ui[0]=a, uo[0]=s",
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
      description: "Adds",
      pins: "ui[0]=a, uo[0]=s",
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

  it("takes --github-template, and only with --github", () => {
    expect(parseNewArgs(["--github", "r", "--github-template"]).args.githubTemplate).toBe(true);
    expect(parseNewArgs(["--github-template"]).errors).toEqual([
      "--github-template needs --github.",
    ]);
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
  it("needs template, title, author, description and top module; dir, tiles, pins and GitHub are optional", () => {
    expect(missingFlags(parseNewArgs([]).args)).toEqual([
      "--template",
      "--title",
      "--author",
      "--description",
      "--top-module",
    ]);
    const complete = parseNewArgs([
      "--template",
      "sky",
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
    "--description",
    "An amplifier",
    "--pins",
    "ua[0]=in, ua[1]=out",
  ];

  it("defaults the tile size to the template's and the directory to the title", () => {
    const work = mkdtempSync(join(tmpdir(), "tapeloop-args-"));
    const { request } = requestFromArgs(parseNewArgs(base).args, templates, work);
    expect(request?.fields.tiles).toBe("1x2");
    expect(request?.fields.description).toBe("An amplifier");
    expect(request?.fields.pins).toEqual({ "ua[0]": "in", "ua[1]": "out" });
    expect(request?.targetDir).toBe(join(work, "my-amp"));
    expect(request?.github).toBeUndefined();
  });

  it("defaults a GitHub repository to private", () => {
    const { request } = requestFromArgs(
      parseNewArgs([...base, "--github", "amp"]).args,
      templates,
      mkdtempSync(join(tmpdir(), "tapeloop-args-")),
    );
    expect(request?.github).toEqual({ repo: "amp", visibility: "private" });
  });

  it("reports a malformed pin list", () => {
    const args = parseNewArgs([...base, "--pins", "ua[0]"]).args;
    expect(requestFromArgs(args, templates, "/w").errors).toEqual([
      '"ua[0]" needs the form pin=label, for example ui[0]=start.',
    ]);
  });

  it("plans the pins later without --pins, writing none (ADR 0002, Amendments, 2026-11-27)", () => {
    const work = mkdtempSync(join(tmpdir(), "tapeloop-args-"));
    const i = base.indexOf("--pins");
    const without = [...base.slice(0, i), ...base.slice(i + 2)];
    expect(missingFlags(parseNewArgs(without).args)).toEqual([]);
    const { request, errors } = requestFromArgs(parseNewArgs(without).args, templates, work);
    expect(errors).toEqual([]);
    expect(request?.fields.pins).toEqual({});
  });

  it("refuses an empty --pins, which names nothing, and says how to plan them later", () => {
    const args = parseNewArgs([...base, "--pins", " "]).args;
    expect(requestFromArgs(args, templates, "/w").errors).toEqual([
      "Name at least one pin, for example ui[0]=start, uo[0]=done.",
      "Or leave out --pins to plan them later.",
    ]);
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
  it("says --pins is optional and what leaving it out means", () => {
    const text = newUsage(["sky"]);
    expect(text).toContain("--author, --description and --top-module are required");
    expect(text).toMatch(/Optional: without\s+it the pins are planned later/);
  });

  it("lists the registry's template ids", () => {
    expect(newUsage(["one", "two"])).toContain("--template <id>       Template: one, two");
    const text = newUsage(
      ["ihp"],
      loadTemplates().filter((t) => t.id === "ihp"),
    );
    expect(text).toMatch(
      /^ {2}ihp +IHP.*PDK ihp-sg13cmos5l, tiles 1x1 .*; no shuttle open on ihp-sg13cmos5l\. Next: ttihp27a, not open yet, expected March 2027 · as of 27 November$/m,
    );
  });
});

describe("topModuleSuggestion", () => {
  it("names the suggested --top-module when it is missing and the title is known", () => {
    const args = (argv: string[]) => parseNewArgs(argv).args;
    expect(topModuleSuggestion(args(["--title", "Smol GPU"]), "Star-Hopp3r")).toBe(
      " Suggested: --top-module tt_um_star_hopp3r_smol_gpu",
    );
    expect(topModuleSuggestion(args(["--title", "Smol GPU"]))).toBe(
      " Suggested: --top-module tt_um_smol_gpu",
    );
    expect(topModuleSuggestion(args([]), "octocat")).toBe("");
    expect(topModuleSuggestion(args(["--title", "T", "--top-module", "tt_um_x"]), "octocat")).toBe(
      "",
    );
  });
});

describe("--no-open", () => {
  it("asks the TUI to create the project without opening it", () => {
    expect(parseNewArgs(["--no-open"]).args.noOpen).toBe(true);
    expect(parseNewArgs([]).args.noOpen).toBeUndefined();
    expect(newUsage(["sky"])).toContain("--no-open");
  });
});
