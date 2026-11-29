// Records the real parser's output for every fixture document into parsed/<sha256>.json, which the
// stub parser (TAPELOOP_TEST_PARSER) serves in the live-driver tests (ADR 0014). Needs Docker and the
// parser image: npm run build, then node packages/shared/test/fixtures/research/record-parsed.mjs
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as s from "../../../dist/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const pins = s.loadPins();
const dirs = s.researchDirs();
const img = s.parserImage(pins.research.parser, s.ocrLanguages("eng"), dirs.parser);
const out = join(here, "parsed");
mkdirSync(out, { recursive: true });
for (const f of readdirSync(join(here, "docs")).sort()) {
  const bytes = readFileSync(join(here, "docs", f));
  const kind = s.detectKind(bytes, f);
  if (kind.kind !== "document" || kind.encrypted) {
    console.log(`${f}: skipped (${kind.kind}${kind.encrypted ? ", encrypted" : ""})`);
    continue;
  }
  // As parseDocument does: a TSV is parsed as the same table in CSV (ADR 0014).
  const staged = s.stageFile(dirs, join(here, "docs", f));
  const type = kind.type === "tsv" ? "csv" : kind.type;
  if (kind.type === "tsv") {
    const { writeFileSync: w, renameSync } = await import("node:fs");
    const csv = staged.replace(/\.tsv$/, ".csv");
    w(csv, s.tsvToCsv(bytes));
    renameSync(csv, staged.replace(/\.tsv$/, ".csv"));
  }
  const name = `tapeloop-record-${Date.now()}`;
  const limits = { memoryMB: 2048, timeoutSeconds: 300, maxPages: 1000 };
  const r = await s.runParseContainer(
    s.parseRunArgs({ image: img.tag, name, staged: kind.type === "tsv" ? staged.replace(/\.tsv$/, ".csv") : staged, type, language: "eng", limits }),
    name,
    300_000,
    here,
  );
  if (r.code !== 0) {
    console.log(`${f}: failed: ${r.stderr.trim().split("\n").at(-1)}`);
    continue;
  }
  const sha = s.documentSha256(bytes);
  writeFileSync(join(out, `${sha}.json`), r.stdout);
  console.log(`${f}: ${sha.slice(0, 12)} ${JSON.parse(r.stdout).total_pages} pages`);
}
