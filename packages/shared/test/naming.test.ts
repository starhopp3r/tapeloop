import { describe, expect, it } from "vitest";
import {
  githubRepoProblems,
  identifierPart,
  suggestDirName,
  suggestTopModule,
  TOP_MODULE_MAX_LENGTH,
  textFieldProblems,
  topModuleProblems,
} from "../src/index.ts";

describe("topModuleProblems", () => {
  it("accepts a prefixed name of letters, digits and underscores", () => {
    expect(topModuleProblems("tt_um_octocat_Adder8")).toEqual([]);
  });

  it("requires the tt_um_ prefix", () => {
    expect(topModuleProblems("my_adder").join(" ")).toMatch(/start with "tt_um_"/);
    expect(topModuleProblems("TT_UM_adder").join(" ")).toMatch(/start with "tt_um_"/);
  });

  it("requires something after the prefix", () => {
    expect(topModuleProblems("tt_um_").join(" ")).toMatch(/after "tt_um_"/);
  });

  it.each(["tt_um_my-adder", "tt_um_my adder", "tt_um_a.b", "tt_um_$x", "tt_um_é"])(
    "rejects %j",
    (name) => {
      expect(topModuleProblems(name).join(" ")).toMatch(/letters, digits and underscores/);
    },
  );

  it("rejects the template's own placeholder name", () => {
    expect(topModuleProblems("tt_um_example", "tt_um_example").join(" ")).toMatch(/unique/);
    expect(topModuleProblems("tt_um_example_2", "tt_um_example")).toEqual([]);
  });

  it("asks for a name when empty", () => {
    expect(topModuleProblems("")).toEqual(["Enter a top module name."]);
  });
});

describe("suggestions", () => {
  it("derives a valid top module from the title", () => {
    expect(suggestTopModule("My 8-bit Adder!")).toBe("tt_um_my_8_bit_adder");
    expect(suggestTopModule("Café crème")).toBe("tt_um_cafe_creme");
    expect(suggestTopModule("!!!")).toBe("tt_um_project");
    expect(topModuleProblems(suggestTopModule("Ünïcödé ✓ title"))).toEqual([]);
  });

  it("puts a username first when given", () => {
    expect(suggestTopModule("Adder", "octo-cat")).toBe("tt_um_octo_cat_adder");
    expect(suggestTopModule("Smol GPU", "Star-Hopp3r")).toBe("tt_um_star_hopp3r_smol_gpu");
  });

  it("turns each part into an identifier: lower case, one underscore per gap, none at the ends", () => {
    expect(identifierPart("Star-Hopp3r")).toBe("star_hopp3r");
    expect(identifierPart("  --Smol   GPU v2!-- ")).toBe("smol_gpu_v2");
    expect(identifierPart("8BIT__cpu")).toBe("8bit_cpu");
    // Accents are dropped; other characters outside ASCII letters and digits are gaps.
    expect(identifierPart("Zoë Ångström")).toBe("zoe_angstrom");
    expect(identifierPart("Straße Ø 日本 cpu")).toBe("stra_e_cpu");
    expect(identifierPart("日本")).toBe("");
    expect(suggestTopModule("日本", "octocat")).toBe("tt_um_octocat");
    expect(suggestTopModule("Café crème", "Zoë-9")).toBe("tt_um_zoe_9_cafe_creme");
    for (const [title, user] of [
      ["Smol GPU", "Star-Hopp3r"],
      ["ÜBER 8-bit ✓", "A-1"],
      ["", undefined],
      ["___", "__"],
    ] as const)
      expect(topModuleProblems(suggestTopModule(title, user))).toEqual([]);
  });

  it("has no length limit, since no source gives one", () => {
    expect(TOP_MODULE_MAX_LENGTH).toBeUndefined();
    const long = "a very long project title ".repeat(6);
    expect(suggestTopModule(long, "octocat")).toBe(`tt_um_octocat_${identifierPart(long)}`);
  });

  it("over a limit, shortens the title's part first, then the username's", () => {
    const name = suggestTopModule("Smol GPU with a long name", "Star-Hopp3r", 30);
    expect(name).toBe("tt_um_star_hopp3r_smol_gpu_wit");
    expect(name.length).toBeLessThanOrEqual(30);
    expect(suggestTopModule("Smol GPU", "Star-Hopp3r", 26)).toBe("tt_um_star_hopp3r_smol_gpu");
    expect(suggestTopModule("Smol GPU", "Star-Hopp3r", 25)).toBe("tt_um_star_hopp3r_smol_gp");
    // A cut never ends on an underscore.
    expect(suggestTopModule("Smol GPU", "Star-Hopp3r", 23)).toBe("tt_um_star_hopp3r_smol");
    // No room for the title: the username alone, cut if it must be.
    expect(suggestTopModule("Smol GPU", "Star-Hopp3r", 18)).toBe("tt_um_star_hopp3r");
    expect(suggestTopModule("Smol GPU", "Star-Hopp3r", 12)).toBe("tt_um_star_h");
    expect(suggestTopModule("Smol GPU", undefined, 10)).toBe("tt_um_smol");
  });

  it("derives a directory name from the title", () => {
    expect(suggestDirName("My 8-bit Adder!")).toBe("my-8-bit-adder");
    expect(suggestDirName("")).toBe("tt-project");
  });
});

describe("textFieldProblems", () => {
  it("rejects empty and blank values", () => {
    expect(textFieldProblems("Title", "")).toEqual(["Title cannot be empty."]);
    expect(textFieldProblems("Title", "   ")).toEqual(["Title cannot be empty."]);
  });

  it("rejects line breaks and control characters", () => {
    expect(textFieldProblems("Author", "a\nb")).toHaveLength(1);
    expect(textFieldProblems("Author", "a\tb")).toHaveLength(1);
  });

  it("accepts quotes, colons and non-ASCII text", () => {
    expect(textFieldProblems("Title", 'A "quoted": title # with hash, ünïcode')).toEqual([]);
  });
});

describe("githubRepoProblems", () => {
  it.each(["my-chip", "owner/my-chip", "o/chip.v2", "a_b"])("accepts %j", (repo) => {
    expect(githubRepoProblems(repo)).toEqual([]);
  });

  it.each(["", "my chip", "a/b/c", "owner/..", ".", "-owner/x", "owner/"])("rejects %j", (repo) => {
    expect(githubRepoProblems(repo)).toHaveLength(1);
  });
});
