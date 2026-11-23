import { describe, expect, it } from "vitest";
import {
  githubRepoProblems,
  suggestDirName,
  suggestTopModule,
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
