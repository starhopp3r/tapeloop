#!/usr/bin/env node
// Checks the citation live run (runs/research-cite.json, ADR 0014 follow-ups): the decisions the
// research bears on cite a finding that exists in docs/research.md (saying "a claim" or "read by
// OCR" where the report marks it so), and the decisions it does not bear on cite nothing.
//
// Usage: npm run build && node tools/live-driver/check-citations.mjs <project>
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const s = await import(join(REPO, "packages/shared/dist/index.js"));
const project = (process.argv[2] ?? "").replace(/^~\//, `${homedir()}/`);
const spec = readFileSync(join(project, "docs/spec.md"), "utf8");
const report = readFileSync(join(project, "docs/research.md"), "utf8");
const findings = new Set(s.reportFindings(report).map((f) => f.id));
const decisions = spec.split("\n").filter((l) => /^\s*[-*]\s*(\*\*)?(agreed|assumed)/i.test(l));

// What each decision is about, recognised from its words, and whether research bears on it.
const CASES = [
  { name: "8N1 at 115200 baud", match: /8N1|115\s?200/i, cites: true },
  { name: "idles high, start bit low", match: /idle/i, cites: true },
  { name: "TX high in reset", match: /reset/i, cites: true },
  { name: "434 clocks per bit at 50 MHz", match: /434|CLKS_PER_BIT/i, cites: true },
  { name: "START on uio[0], data on ui[7:0]", match: /uio\[0\]/i, cites: false },
  { name: "written in Verilog", match: /verilog/i, cites: false },
];

let failures = 0;
const say = (ok, text) => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${text}`);
};
for (const c of CASES) {
  const lines = decisions.filter((l) => c.match.test(l));
  if (lines.length === 0) {
    say(false, `${c.name}: no decision line found`);
    continue;
  }
  const cited = lines.filter((l) => s.specCitations(l).length > 0);
  if (c.cites)
    say(cited.length > 0, `${c.name}: ${cited.length} of ${lines.length} line(s) cite a finding`);
  else
    say(
      cited.length === 0,
      `${c.name}: ${
        cited.length === 0
          ? "cites nothing"
          : `cites ${s
              .specCitations(cited[0])
              .map((x) => x.id)
              .join(", ")}`
      }`,
    );
}
const all = s.specCitations(spec);
say(
  all.every((c) => findings.has(c.id)),
  `every cited finding exists (${all.map((c) => c.id).join(", ") || "none cited"})`,
);
const problems = s.citationProblems(spec, report);
say(
  problems.length === 0,
  `citation problems: ${problems.length === 0 ? "none" : problems.join("; ")}`,
);
console.log(
  failures === 0 ? "All citation checks passed." : `${failures} citation check(s) failed.`,
);
process.exit(failures === 0 ? 0 : 1);
