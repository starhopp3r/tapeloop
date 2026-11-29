// The document parser for real (ADR 0014): TapeLoop's parser image, built from its recipe if Docker
// does not have it, parsing the nineteen fixture types in its sandbox; page ranges, search inside,
// the size cap, OCR marking, a macro that must not run, password-protected and oversized files, and
// the sandbox itself (no network, not root, the document read-only). TAPELOOP_INTEGRATION=docker.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  DEFAULT_RESEARCH_SETTINGS,
  DOCUMENT_TYPES,
  detectKind,
  integrationEnabled,
  loadPins,
  type ParsedDocument,
  parseDocument,
  parseRunArgs,
  parserBuildCommand,
  parserImage,
  readDocument,
  researchDirs,
  runParseContainer,
  type ServiceDeps,
  stageFile,
  webRead,
  writeParserContext,
} from "../../src/index.ts";

const dockerOn = integrationEnabled("docker");
const FIX = join(import.meta.dirname, "..", "fixtures", "research", "docs");
// Docker's VM shares the home directory (Docker Desktop and colima alike): scratch lives there.
const SCRATCH = join(homedir(), ".tapeloop", "tmp", `research-parser-${process.pid}`);

describe.skipIf(!dockerOn)("the document parser, in its container", () => {
  const pin = loadPins().research;
  const realDirs = researchDirs();
  const image = parserImage(pin.parser, ["eng"], realDirs.parser);
  const home = join(SCRATCH, "home");
  const deps = (over: Partial<ServiceDeps> = {}): ServiceDeps => ({
    dirs: researchDirs(home),
    settings: { ...DEFAULT_RESEARCH_SETTINGS },
    pin,
    run: () => "research-integration",
    env: {},
    cwd: SCRATCH,
    image,
    ...over,
  });
  const results: Record<string, string> = {};

  beforeAll(() => {
    mkdirSync(SCRATCH, { recursive: true });
    try {
      execFileSync("docker", ["image", "inspect", image.tag], { stdio: "ignore" });
    } catch {
      writeParserContext(image);
      const [cmd, ...args] = parserBuildCommand(image) as [string, ...string[]];
      execFileSync(cmd, args, { stdio: "inherit", timeout: 1_800_000 });
    }
  }, 1_900_000);
  afterAll(() => {
    // What each type gave, for the report to the owner.
    console.log(
      `Parser results:\n${Object.entries(results)
        .map(([k, v]) => `  ${k}: ${v}`)
        .join("\n")}`,
    );
    rmSync(SCRATCH, { recursive: true, force: true });
  });

  const docs = new Map<string, ParsedDocument>();
  for (const type of DOCUMENT_TYPES) {
    it(`reads .${type}`, async () => {
      const f = join(FIX, `fixture.${type}`);
      const bytes = readFileSync(f);
      const kind = detectKind(bytes, f);
      if (kind.kind !== "document") throw new Error(`${type} not recognised`);
      const t0 = Date.now();
      const doc = await parseDocument(deps(), bytes, kind, f);
      const text = doc.pages.map((p) => p.text).join("\n");
      results[type] =
        `${doc.totalPages} page(s), ${text.length} characters, ${Date.now() - t0} ms${text.includes("115200") ? ", the fixture's figure 115200 found" : ", 115200 NOT found"}`;
      docs.set(type, doc);
      expect(text).toContain("115200");
      expect(doc.totalPages).toBeGreaterThan(0);
      if (["pdf", "doc", "docx", "docm", "odt", "rtf"].includes(type))
        expect(doc.totalPages).toBe(12);
      // Table cells stay apart: 9600 and its 5208 clocks per bit are two numbers, not one.
      if (["csv", "tsv", "xls", "xlsx", "xlsm", "ods", "numbers"].includes(type))
        expect(text).toMatch(/9600\s+5208/);
    }, 300_000);
  }

  it("reads page ranges, searches inside and caps the answer on a real parse", () => {
    const doc = docs.get("pdf") as ParsedDocument;
    expect(readDocument(doc)).toContain("More: pages 4-12");
    const range = readDocument(doc, { pages: "10-11" });
    expect(range).toContain("Erratum 1");
    expect(range).not.toContain("PAGE-09");
    expect(readDocument(doc, { find: "Erratum" })).toContain("[page 10]");
    const capped = readDocument(doc, { pages: "1-12", maxChars: 600 });
    expect(capped).toMatch(/More: pages? /);
  });

  it("marks OCR text with the English data in the image, offline", async () => {
    const f = join(FIX, "scanned.pdf");
    const bytes = readFileSync(f);
    const doc = await parseDocument(deps(), bytes, { kind: "document", type: "pdf" }, f);
    expect(doc.pages[0]?.ocrItems).toBeGreaterThan(5);
    expect(doc.pages.map((p) => p.ocrTexts.join(" ")).join(" ")).toContain("Overview");
    expect(readDocument(doc)).toMatch(/read by OCR/);
    results["scanned page (OCR)"] =
      `${doc.pages[0]?.ocrItems} OCR items, mean confidence ${doc.pages[0]?.ocrConfidence}`;
  }, 300_000);

  it("never runs a document's macro", async () => {
    const check = join(SCRATCH, "macro-check");
    mkdirSync(check, { recursive: true, mode: 0o777 });
    execFileSync("chmod", ["777", check]);
    const staged = stageFile(researchDirs(home), join(FIX, "macro-onload.odt"));
    const name = `tapeloop-macro-${process.pid}`;
    const args = parseRunArgs({
      image: image.tag,
      name,
      staged,
      type: "odt",
      language: "eng",
      limits: { memoryMB: 2048, timeoutSeconds: 120, maxPages: 10 },
    });
    const at = args.indexOf(image.tag);
    const withCheck = [...args.slice(0, at), "-v", `${check}:/tmp/macro-check`, ...args.slice(at)];
    const r = await runParseContainer(withCheck, name, 120_000, SCRATCH);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("Macro fixture");
    expect(readdirSync(check)).toEqual([]);
    results["macro document"] = "parsed; its on-load macro did not run (no marker file)";
  }, 300_000);

  it("reports password-protected documents plainly, without guessing", async () => {
    for (const name of ["password.pdf", "password.docx", "password.odt"]) {
      const out = await webRead(deps(), { target: join(FIX, name) });
      expect(out, name).toMatch(/^Not read: .*password-protected/);
      results[name] = out.split("\n")[0]?.replace(/^Not read: .*?: /, "not read: ") ?? "";
    }
  }, 300_000);

  it("refuses an oversized file before starting the container", async () => {
    const out = await webRead(
      deps({ settings: { ...DEFAULT_RESEARCH_SETTINGS, maxDownloadMB: 0.02 } }),
      {
        target: join(FIX, "fixture.pdf"),
      },
    );
    expect(out).toMatch(/^Not read: .*limit \(research\.maxDownloadMB\)/);
  });

  it("gives the container no network, no root and a read-only document", async () => {
    const staged = stageFile(researchDirs(home), join(FIX, "fixture.pdf"));
    const name = `tapeloop-sandbox-${process.pid}`;
    const args = parseRunArgs({
      image: image.tag,
      name,
      staged,
      type: "pdf",
      language: "eng",
      limits: { memoryMB: 512, timeoutSeconds: 60, maxPages: 1 },
    });
    const prefix = args.slice(0, args.indexOf(image.tag) + 1);
    const probe = [
      "python3",
      "-c",
      [
        "import os, socket",
        "print('uid', os.getuid())",
        "try:\n  socket.create_connection(('1.1.1.1', 443), timeout=5); print('net open')\nexcept OSError as e: print('net closed', e)",
        "try:\n  open('/in/document.pdf', 'ab'); print('doc writable')\nexcept OSError: print('doc read-only')",
        "try:\n  open('/etc/x', 'w'); print('root fs writable')\nexcept OSError: print('root fs read-only')",
      ].join("\n"),
    ];
    const r = await runParseContainer([...prefix, ...probe], name, 60_000, SCRATCH);
    expect(r.stdout).toContain("uid 10001");
    expect(r.stdout).toContain("net closed");
    expect(r.stdout).toContain("doc read-only");
    expect(r.stdout).toContain("root fs read-only");
    expect(existsSync(staged)).toBe(true);
  }, 120_000);
});
