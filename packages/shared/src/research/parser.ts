/**
 * The document parser (ADR 0014): LiteParse with LibreOffice and Tesseract's English data, in one
 * image TapeLoop builds on the user's agreement after showing its size and command.
 *
 * The image (data/versions.json, research.parser):
 * - Debian at a digest, with every package from snapshot.debian.org at a fixed time, so a build next
 *   year installs what this one did (Ubuntu's snapshot service does not serve arm64);
 * - LibreOffice's writer, calc and impress without a GUI, at the pinned version;
 * - the LiteParse wheel from PyPI, checked against its sha256 (`pip --require-hashes`), with the `lit`
 *   CLI; its bundled Tesseract would download language data on first use, so the data is put in the
 *   image from tessdata_best at a commit, English checked against its sha256, and TESSDATA_PREFIX
 *   points there;
 * - a LibreOffice configuration layer that locks macros off (MacroSecurityLevel 3 and
 *   DisableMacrosExecution, both finalized). LibreOffice's command-line conversion already loads
 *   documents without macro execution (desktop/source/app/dispatchwatcher.cxx); the lock is a second
 *   layer in case a later version changes that;
 * - a user with no login and no home, uid 10001.
 *
 * Every parse runs as that user with no network, a read-only root file system, the document mounted
 * read-only, no capabilities, no privilege escalation, and limits on memory, processes, CPU and time.
 * LiteParse's own SECURITY.md asks for exactly this for untrusted documents ("Run parsing in isolated
 * containers with resource limits", "Set timeouts").
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { childEnv } from "../guard/env.js";
import type { ResearchPin } from "../pins.js";
import type { DocumentType } from "./fetch.js";

/** The script the container runs: `lit parse` as JSON, reduced to each page's text and OCR items. */
export const PARSE_SCRIPT = `# Written by TapeLoop (ADR 0014): runs LiteParse on one document and prints each page's text
# and the text items that came from OCR (LiteParse names their font "OCR"), as one JSON object.
import json, subprocess, sys
path, lang, max_pages = sys.argv[1], sys.argv[2], sys.argv[3]
r = subprocess.run(["lit", "parse", path, "--format", "json", "-q", "--ocr-language", lang,
                    "--max-pages", max_pages], capture_output=True, text=True)
if r.returncode != 0:
    sys.stderr.write(r.stderr[-4000:])
    sys.exit(r.returncode if r.returncode < 128 else 1)
doc = json.loads(r.stdout)
pages = []
for p in doc.get("pages", []):
    items = p.get("text_items", [])
    ocr = [[i.get("text", ""), round(float(i.get("confidence") or 0), 3)]
           for i in items if i.get("font_name") == "OCR"]
    pages.append({"page": p.get("page"), "text": p.get("text", ""), "items": len(items), "ocr": ocr})
json.dump({"total_pages": doc.get("total_pages", len(pages)), "pages": pages}, sys.stdout)
`;

/** LibreOffice configuration layer that locks macros off. */
export const NO_MACROS_XCD = `<?xml version="1.0" encoding="UTF-8"?>
<oor:data xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:oor="http://openoffice.org/2001/registry">
<dependency file="main"/>
<oor:component-data oor:package="org.openoffice.Office" oor:name="Common"><node oor:name="Security"><node oor:name="Scripting">
<prop oor:name="MacroSecurityLevel" oor:finalized="true"><value>3</value></prop>
<prop oor:name="DisableMacrosExecution" oor:finalized="true"><value>true</value></prop>
</node></node></oor:component-data></oor:data>
`;

export const PARSER_UID = 10001;

export function parserDockerfile(pin: ResearchPin["parser"], languages: readonly string[]): string {
  const snap = (suite: string, archive = "debian") =>
    `deb [check-valid-until=no] http://snapshot.debian.org/archive/${archive}/${pin.snapshot} ${suite} main`;
  const lo = pin.libreoffice;
  const tess = (lang: string) =>
    `https://raw.githubusercontent.com/${pin.tessdata.repository.replace("https://github.com/", "")}/${pin.tessdata.commit}/${lang}.traineddata`;
  const fetchLang = (lang: string) =>
    lang === "eng"
      ? `d=urllib.request.urlopen('${tess(lang)}').read(); assert hashlib.sha256(d).hexdigest()=='${pin.tessdata.eng}', 'eng.traineddata does not match its pin'; open('/opt/tessdata/eng.traineddata','wb').write(d)`
      : `open('/opt/tessdata/${lang}.traineddata','wb').write(urllib.request.urlopen('${tess(lang)}').read())`;
  return `# Written by TapeLoop: the document parser image (data/versions.json, research.parser; ADR 0014).
FROM ${pin.image}
RUN rm -f /etc/apt/sources.list.d/debian.sources \\
 && printf '%s\\n' '${snap("trixie")}' '${snap("trixie-updates")}' '${snap("trixie-security", "debian-security")}' > /etc/apt/sources.list \\
 && apt-get update \\
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \\
      libreoffice-writer-nogui=${lo} libreoffice-calc-nogui=${lo} libreoffice-impress-nogui=${lo} \\
      python3-venv ca-certificates fonts-dejavu-core fonts-liberation \\
 && rm -rf /var/lib/apt/lists/*
RUN printf 'liteparse==${pin.liteparse.version} --hash=sha256:${pin.liteparse.wheels.aarch64} --hash=sha256:${pin.liteparse.wheels.x86_64}\\n' > /tmp/req.txt \\
 && python3 -m venv /opt/liteparse \\
 && /opt/liteparse/bin/pip install --no-cache-dir --no-deps --only-binary=:all: --require-hashes -r /tmp/req.txt \\
 && rm /tmp/req.txt
RUN mkdir -p /opt/tessdata && python3 -c "import urllib.request, hashlib; ${languages.map(fetchLang).join("; ")}"
COPY no-macros.xcd /usr/lib/libreoffice/share/registry/tapeloop-no-macros.xcd
COPY parse.py /opt/tapeloop/parse.py
RUN useradd --uid ${PARSER_UID} --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin parser
ENV PATH=/opt/liteparse/bin:/usr/bin:/bin TESSDATA_PREFIX=/opt/tessdata HOME=/tmp
USER ${PARSER_UID}
# The image is tagged only when LiteParse runs at the pinned version.
RUN lit --version | grep -q "${pin.liteparse.version}"
LABEL org.tapeloop.role=parser
`;
}

export interface ParserImage {
  /** "tapeloop-parser:<12 hex>", from the recipe. */
  tag: string;
  dockerfile: string;
  languages: string[];
  /** The build context: ~/.tapeloop/toolchain/research/parser/<hash>. */
  dir: string;
}

export function parserImage(
  pin: ResearchPin["parser"],
  languages: readonly string[],
  parserDir: string,
): ParserImage {
  const dockerfile = parserDockerfile(pin, languages);
  const hash = createHash("sha256")
    .update(dockerfile)
    .update(PARSE_SCRIPT)
    .update(NO_MACROS_XCD)
    .digest("hex")
    .slice(0, 12);
  return {
    tag: `tapeloop-parser:${hash}`,
    dockerfile,
    languages: [...languages],
    dir: join(parserDir, hash),
  };
}

/** Writes the build context: the Dockerfile, the macro lock and the parse script. */
export function writeParserContext(img: ParserImage): string {
  mkdirSync(img.dir, { recursive: true });
  for (const [name, text] of [
    ["Dockerfile", img.dockerfile],
    ["no-macros.xcd", NO_MACROS_XCD],
    ["parse.py", PARSE_SCRIPT],
  ] as const) {
    const p = join(img.dir, name);
    if (!existsSync(p)) writeFileSync(p, text);
  }
  return img.dir;
}

export function parserBuildCommand(img: ParserImage): string[] {
  return ["docker", "build", "--force-rm", "-t", img.tag, img.dir];
}

export interface ParseLimits {
  memoryMB: number;
  timeoutSeconds: number;
  maxPages: number;
}

/** The sandboxed `docker run` for one staged document. */
export function parseRunArgs(o: {
  image: string;
  name: string;
  staged: string;
  type: DocumentType;
  language: string;
  limits: ParseLimits;
}): string[] {
  const inside = `/in/document.${o.type}`;
  return [
    "docker",
    "run",
    "--rm",
    "--name",
    o.name,
    "--network",
    "none",
    "--user",
    `${PARSER_UID}:${PARSER_UID}`,
    "--read-only",
    "--tmpfs",
    "/tmp:rw,nosuid,nodev,size=1g",
    "--memory",
    `${o.limits.memoryMB}m`,
    "--memory-swap",
    `${o.limits.memoryMB}m`,
    "--pids-limit",
    "512",
    "--cpus",
    "2",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "-v",
    `${o.staged}:${inside}:ro`,
    o.image,
    "python3",
    "/opt/tapeloop/parse.py",
    inside,
    o.language,
    String(o.limits.maxPages),
  ];
}

export interface ParsedPage {
  n: number;
  text: string;
  /** Text items on the page, and how many came from OCR. */
  items: number;
  ocrItems: number;
  /** Mean confidence of the OCR items (0 to 1), when there are any. */
  ocrConfidence?: number;
  /** The OCR items' text, in order, for marking. */
  ocrTexts: string[];
}

export interface ParsedDocument {
  sha256: string;
  type: DocumentType;
  /** A short name for the reader: the file name, or the last part of the address. */
  name: string;
  sources: string[];
  totalPages: number;
  pages: ParsedPage[];
  parsedAt: string;
  parser: { liteparse: string; image: string; ocrLanguage: string };
}

export type ParseFailure =
  | "password"
  | "unsupported"
  | "conversion"
  | "timeout"
  | "memory"
  | "too-large"
  | "no-docker"
  | "no-image"
  | "failed";

export class ParseError extends Error {
  readonly reason: ParseFailure;
  constructor(reason: ParseFailure, message: string) {
    super(message);
    this.reason = reason;
  }
}

/** Reads the parse script's output. Throws ParseError when it is not what the script writes. */
export function readParseOutput(stdout: string): { totalPages: number; pages: ParsedPage[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    throw new ParseError("failed", "the parser's output was not readable");
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    throw new ParseError("failed", "the parser's output was not a JSON object");
  const json = raw as { total_pages?: unknown; pages?: unknown };
  const rawPages = Array.isArray(json.pages) ? json.pages : [];
  if (rawPages.some((p) => typeof p !== "object" || p === null || Array.isArray(p)))
    throw new ParseError("failed", "the parser's output held a malformed page entry");
  const pages = rawPages as Record<string, unknown>[];
  return {
    totalPages: typeof json.total_pages === "number" ? json.total_pages : pages.length,
    pages: pages.map((p, i) => {
      const ocr = Array.isArray(p.ocr) ? (p.ocr as [string, number][]) : [];
      const conf =
        ocr.length > 0 ? ocr.reduce((a, [, c]) => a + (Number(c) || 0), 0) / ocr.length : undefined;
      return {
        n: typeof p.page === "number" ? p.page : i + 1,
        text: typeof p.text === "string" ? p.text : "",
        items: typeof p.items === "number" ? p.items : 0,
        ocrItems: ocr.length,
        ...(conf !== undefined ? { ocrConfidence: Math.round(conf * 1000) / 1000 } : {}),
        ocrTexts: ocr.map(([t]) => String(t)),
      };
    }),
  };
}

/** What a failed parse's exit and error text mean. */
export function classifyParseFailure(
  code: number,
  stderr: string,
  timedOut: boolean,
  limits: ParseLimits,
): ParseError {
  const e = stderr.toLowerCase();
  if (timedOut)
    return new ParseError(
      "timeout",
      `the parse took longer than ${limits.timeoutSeconds} s (research.parseTimeoutSeconds) and was stopped`,
    );
  if (code === 137 || /out of memory|oom/.test(e))
    return new ParseError(
      "memory",
      `the parse ran out of memory (${limits.memoryMB} MB, research.parseMemoryMB)`,
    );
  if (/password/.test(e)) return new ParseError("password", "the document is password-protected");
  if (/unsupported|unknown file|not supported/.test(e))
    return new ParseError("unsupported", "LiteParse does not support this file");
  if (/conversion/.test(e))
    return new ParseError(
      "conversion",
      "LibreOffice could not convert the document (it may be damaged, encrypted or of a version it does not read)",
    );
  const last = stderr.trim().split("\n").filter(Boolean).at(-1) ?? `exit ${code}`;
  return new ParseError("failed", `the parser failed: ${last.slice(0, 200)}`);
}

export interface ContainerRun {
  code: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

/**
 * Runs the parse container to its end. On a timeout or a cancel the container itself is killed by
 * name (killing the docker client alone would leave it running).
 */
export function runParseContainer(
  argv: string[],
  name: string,
  timeoutMs: number,
  cwd: string,
  signal?: AbortSignal,
  maxOutput = 256 * 1024 * 1024,
): Promise<ContainerRun> {
  if (signal?.aborted) {
    return Promise.resolve({ code: 1, stdout: "", stderr: "cancelled", timedOut: false });
  }
  return new Promise((resolve) => {
    const [cmd, ...args] = argv as [string, ...string[]];
    const child = spawn(cmd, args, {
      cwd,
      env: childEnv(process.env),
      stdio: ["ignore", "pipe", "pipe"],
    });
    const out: Buffer[] = [];
    let outBytes = 0;
    let stderr = "";
    let timedOut = false;
    let killed = false;
    const kill = () => {
      if (killed) return;
      killed = true;
      spawn("docker", ["kill", name], {
        cwd,
        env: childEnv(process.env),
        stdio: "ignore",
      }).on("error", () => {});
      child.kill("SIGKILL");
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, timeoutMs);
    const onAbort = () => kill();
    signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.on("data", (d: Buffer) => {
      outBytes += d.length;
      if (outBytes <= maxOutput) out.push(d);
      else kill();
    });
    child.stderr.on("data", (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-16_000);
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve({ code: 127, stdout: "", stderr: err.message, timedOut: false });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve({ code: code ?? 1, stdout: Buffer.concat(out).toString("utf8"), stderr, timedOut });
    });
  });
}
