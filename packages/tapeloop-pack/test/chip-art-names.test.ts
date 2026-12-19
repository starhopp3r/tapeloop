// The four style names are the same everywhere, from the one list (ADR 0013, Amendments,
// 2026-12-01): the panel, the agent's tool, the comparison sheet, the documents and the reports use
// STYLES' names; no other definition of them exists, and the names they replaced are gone.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { STYLES } from "@tapeloop/shared";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
function files(dir: string, ext: RegExp): string[] {
  const out: string[] = [];
  for (const n of readdirSync(join(ROOT, dir))) {
    const p = join(dir, n).replace(/\\/g, "/");
    if (statSync(join(ROOT, p)).isDirectory()) out.push(...files(p, ext));
    else if (ext.test(n)) out.push(p);
  }
  return out;
}

/** The newest dated section about chip art in a document (its history above stays as written). */
function section(text: string, heading: RegExp): string {
  const i = text.search(heading);
  if (i < 0) return "";
  const rest = text.slice(i + 1);
  const next = rest.search(/\n#{2,3} /);
  return next < 0 ? text.slice(i) : text.slice(i, i + 1 + next);
}

const OLD = [
  /shaded \(dithered\)/i,
  /shaded \(dithering\)/i,
  /dithering (on|off)\b/i,
  /dithering \$\{/i,
  /\bSTYLE_WORDS\b/,
  /"shaded \(/,
];

describe("the style names", () => {
  it("are defined once, in packages/shared/src/art/styles.ts", () => {
    const defs = [...files("packages", /\.ts$/)]
      .filter((p) => !p.includes("node_modules") && !p.includes("/dist/") && !p.includes("/test/"))
      .filter((p) => /"Colour counts as dark"|"Shaded \(clustered dots\)"/.test(read(p)));
    expect(defs).toEqual(["packages/shared/src/art/styles.ts"]);
  });

  it("the names they replaced appear nowhere in the code, the agent's tool or today's documents", () => {
    const texts: [string, string][] = [
      ...files("packages/tapeloop-pack/extensions", /\.ts$/).map((p): [string, string] => [
        p,
        read(p),
      ]),
      ...files("packages/shared/src/art", /\.ts$/).map((p): [string, string] => [p, read(p)]),
      ["docs/troubleshooting.md", read("docs/troubleshooting.md")],
      ["docs/terminal-checklist.md", read("docs/terminal-checklist.md")],
      ["docs/design/ui-reference.html", read("docs/design/ui-reference.html")],
      // The note's findings quote the old names; what was built uses today's.
      [
        "ADR 0013, 2026-12-01, built",
        section(read("docs/adr/0013-chip-art.md"), /### 2026-12-01: one set of styles/).split(
          "\nBuilt:",
        )[1] ?? "",
      ],
    ];
    for (const [p, t] of texts) for (const re of OLD) expect(t, `${p}: ${re}`).not.toMatch(re);
  });

  it("the documents name the four styles exactly as the panel does", () => {
    for (const p of [
      "docs/terminal-checklist.md",
      "docs/design/ui-reference.html",
      "docs/troubleshooting.md",
    ]) {
      const t = read(p);
      for (const s of STYLES) expect(t, `${p}: ${s.name}`).toContain(s.name);
    }
    const adr = section(read("docs/adr/0013-chip-art.md"), /### 2026-12-01: one set of styles/);
    for (const s of STYLES) expect(adr).toContain(s.name);
    const log = section(read("CHANGELOG.md"), /## 0\.2\.0\b/);
    for (const s of STYLES) expect(log).toContain(s.name);
  });
});
