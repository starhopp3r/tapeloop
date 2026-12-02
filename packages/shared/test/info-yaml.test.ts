import { describe, expect, it } from "vitest";
import { readProjectField, setProjectFields } from "../src/index.ts";
import { fixtureFile, TEMPLATE_IDS } from "./helpers.ts";

const sample = `# header
project:
  title:        ""      # Project title
  author:       ''      # Your name
  clock_hz:     0       # Clock
  tiles: "1x1"          # Valid values: 1x1, 1x2
  top_module:  "tt_um_example"
  nested:
    title: "not this one"

pinout:
  title: "nor this one"
`;

describe("readProjectField", () => {
  it("reads double-quoted, single-quoted and plain values", () => {
    expect(readProjectField(sample, "title")).toBe("");
    expect(readProjectField(sample, "author")).toBe("");
    expect(readProjectField(sample, "clock_hz")).toBe("0");
    expect(readProjectField(sample, "top_module")).toBe("tt_um_example");
  });

  it("ignores keys in nested maps and other sections", () => {
    expect(readProjectField(sample, "title")).toBe("");
  });

  it("throws on a missing field", () => {
    expect(() => readProjectField(sample, "discord")).toThrow(/no `project.discord`/);
  });

  it("throws on a duplicated field", () => {
    expect(() => readProjectField(`project:\n  a: "1"\n  a: "2"\n`, "a")).toThrow(/more than once/);
  });

  it("throws without a project section", () => {
    expect(() => readProjectField("pinout:\n  a: 1\n", "a")).toThrow(/no top-level `project:`/);
  });
});

describe("setProjectFields", () => {
  it("changes only the value, keeping comments and other lines", () => {
    const out = setProjectFields(sample, { title: "Adder", tiles: "1x2" });
    const before = sample.split("\n");
    const after = out.split("\n");
    expect(after).toHaveLength(before.length);
    expect(after[2]).toBe('  title:        "Adder" # Project title');
    expect(after[5]).toBe('  tiles: "1x2"          # Valid values: 1x1, 1x2');
    for (const i of [0, 1, 3, 4, 6, 7, 8, 9, 10, 11]) expect(after[i]).toBe(before[i]);
  });

  it("keeps the comment column when the new value fits", () => {
    const out = setProjectFields(sample, { title: "A" });
    expect(out.split("\n")[2]).toBe('  title:        "A"     # Project title');
  });

  it("escapes quotes, backslashes and # so the value reads back exactly", () => {
    const title = 'A "quoted" \\ title # not a comment: ünï';
    const out = setProjectFields(sample, { title });
    expect(readProjectField(out, "title")).toBe(title);
  });

  it.each(TEMPLATE_IDS)("round-trips every field TapeLoop sets in the %s template", (id) => {
    const info = fixtureFile(id, "info.yaml");
    const fields = { title: "T", author: "A", tiles: "2x2", top_module: "tt_um_x" };
    const out = setProjectFields(info, fields);
    for (const [k, v] of Object.entries(fields)) expect(readProjectField(out, k)).toBe(v);
    const changed = out.split("\n").filter((line, i) => line !== info.split("\n")[i]);
    expect(changed).toHaveLength(4);
  });

  it("handles CRLF line endings and column-0 comments inside sections", () => {
    const crlf = sample.replace(/\n/g, "\r\n");
    expect(readProjectField(crlf, "title")).toBe("");
    const edited = setProjectFields(crlf, { title: "Adder" });
    expect(readProjectField(edited, "title")).toBe("Adder");
    expect(edited).toContain('  title:        "Adder" # Project title\r\n');

    const withCol0Comment = 'project:\n  title: "A"\n# column-0 note\n  author: "B"\n';
    expect(readProjectField(withCol0Comment, "author")).toBe("B");
    expect(readProjectField(setProjectFields(withCol0Comment, { author: "C" }), "author")).toBe(
      "C",
    );
  });
});
