/**
 * Built-in checks (`stages[].check` in data/templates.json). TapeLoop runs them itself, from the
 * project's files, every time it reports status; they are cheap and need no tools.
 *
 * For a "check" stage the result is the stage's status. For a "run" stage it gives hints only:
 * the docs stage, for example, passes only when Tiny Tapeout's own docs check accepts the project,
 * however the files look to TapeLoop.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { StageCheck, TemplateEntry } from "../templates.js";
import type { Fingerprinter } from "./fingerprint.js";
import { digest } from "./fingerprint.js";
import { formatInfoProblem, parseInfoYaml, validateInfoYaml } from "./info.js";
import type { ProjectManifest } from "./manifest.js";

export interface CheckResult {
  status: "not-started" | "in-progress" | "passed";
  /** What the result rests on, in a few words. */
  evidence: string;
  /** Why it is not passed, or warnings when it is. */
  problems: string[];
}

export interface CheckContext {
  root: string;
  template: Pick<TemplateEntry, "id" | "tiles" | "placeholderTopModule" | "pinout">;
  fp: Fingerprinter;
  manifest?: ProjectManifest;
  /** The stage's inputs, for checks whose files are registry data (spec-doc). */
  inputs: readonly string[];
}

/** The inputs that make up the rtl baseline in project.json. Shared with project creation. */
export const RTL_BASELINE_INPUTS = ["src/**", "!src/user_config.json", "!src/config_merged.json"];

function readInfo(root: string): string | undefined {
  const path = join(root, "info.yaml");
  return existsSync(path) ? readFileSync(path, "utf8") : undefined;
}

/** `project.py`, `find_top_verilog`: the module pattern tt-support-tools matches, line by line. */
const MODULE = /(?:^|[\s])module[\s]{1,}([\w]+)/g;

/**
 * Problems with the source files the way tt-support-tools sees them (`project.py`,
 * `check_sources` and `find_top_verilog`): each listed file exists in src/, and exactly one of
 * them declares the top module.
 */
export function sourceProblems(root: string, topModule: string, sources: string[]): string[] {
  const problems: string[] = [];
  const declaring: string[] = [];
  for (const file of sources) {
    const path = join(root, "src", file);
    if (!existsSync(path)) {
      problems.push(`src/${file} is listed in info.yaml but does not exist.`);
      continue;
    }
    const text = readFileSync(path, "utf8");
    for (const line of text.split("\n")) {
      for (const m of line.matchAll(MODULE)) if (m[1] === topModule) declaring.push(file);
    }
  }
  if (problems.length === 0 && declaring.length === 0) {
    problems.push(`No file in source_files declares module ${topModule}.`);
  } else if (declaring.length > 1) {
    problems.push(
      `More than one source file declares module ${topModule}: ${declaring.join(", ")}.`,
    );
  }
  return problems;
}

function topAndSources(root: string): { top?: string; sources?: string[] } {
  const text = readInfo(root);
  const info = text === undefined ? undefined : parseInfoYaml(text).info;
  return {
    ...(info?.project.topModule ? { top: info.project.topModule } : {}),
    ...(info?.project.sourceFiles ? { sources: info.project.sourceFiles } : {}),
  };
}

function infoYamlCheck(ctx: CheckContext): CheckResult {
  const text = readInfo(ctx.root);
  if (text === undefined) {
    return { status: "not-started", evidence: "info.yaml", problems: ["info.yaml is missing."] };
  }
  const parsed = validateInfoYaml(text, ctx.template);
  const errors = parsed.problems.filter((p) => p.severity === "error");
  const warnings = parsed.problems.filter((p) => p.severity === "warning");
  const p = parsed.info?.project;
  const untouched =
    parsed.info !== undefined &&
    !p?.title &&
    !p?.author &&
    !p?.description &&
    Object.values(parsed.info.pinout).every((label) => label === "");
  if (untouched) {
    return {
      status: "not-started",
      evidence: "info.yaml as the template ships it",
      problems: ["Fill in title, author, description and the pinout in info.yaml."],
    };
  }
  return {
    status: errors.length > 0 ? "in-progress" : "passed",
    evidence: "TapeLoop's info.yaml check",
    problems: [...errors, ...warnings].map(formatInfoProblem),
  };
}

/**
 * The written design specification. Where it lives is the stage's inputs (docs/spec.md by
 * default); what counts as a finished spec is for the skills session to define, so for now any
 * non-blank file counts.
 */
function specCheck(ctx: CheckContext): CheckResult {
  const files = ctx.fp.matching(ctx.inputs);
  const written = files.filter((f) => readFileSync(join(ctx.root, f), "utf8").trim() !== "");
  if (written.length === 0) {
    return {
      status: "not-started",
      evidence: ctx.inputs.join(", "),
      problems: [`No design specification yet; write ${ctx.inputs.join(" or ")}.`],
    };
  }
  return { status: "passed", evidence: written.join(", "), problems: [] };
}

function rtlCheck(ctx: CheckContext): CheckResult {
  const { top, sources } = topAndSources(ctx.root);
  const evidence = "src/ and info.yaml source_files";
  if (!top || !sources) {
    return {
      status: "in-progress",
      evidence,
      problems: ["info.yaml needs top_module and source_files."],
    };
  }
  if (top === ctx.template.placeholderTopModule) {
    return {
      status: "not-started",
      evidence,
      problems: [`The top module is still the template's ${top}.`],
    };
  }
  if (
    ctx.manifest &&
    digest(ctx.fp.fingerprint(RTL_BASELINE_INPUTS)) === ctx.manifest.baseline.src
  ) {
    return {
      status: "not-started",
      evidence,
      problems: [
        "src/ is unchanged since the project was created: it holds the template's example.",
      ],
    };
  }
  const problems = sourceProblems(ctx.root, top, sources);
  return { status: problems.length > 0 ? "in-progress" : "passed", evidence, problems };
}

function schematicCheck(ctx: CheckContext): CheckResult {
  const files = ctx.fp.matching(["**/*.sch"]);
  if (files.length === 0) {
    return {
      status: "not-started",
      evidence: "xschem .sch files",
      problems: ["No .sch file yet."],
    };
  }
  return {
    status: "passed",
    evidence: `${files.length} xschem schematic${files.length === 1 ? "" : "s"}`,
    problems: [],
  };
}

function layoutCheck(ctx: CheckContext): CheckResult {
  const { top } = topAndSources(ctx.root);
  const mags = ctx.fp.matching(["**/*.mag"]);
  const name = top ?? "<top_module>";
  const topMag = mags.find((f) => f === `${name}.mag` || f.endsWith(`/${name}.mag`));
  if (topMag) return { status: "passed", evidence: topMag, problems: [] };
  if (top && existsSync(join(ctx.root, "gds", `${top}.gds`))) {
    return { status: "passed", evidence: `gds/${top}.gds`, problems: [] };
  }
  if (mags.length === 0) {
    return { status: "not-started", evidence: "Magic .mag files", problems: ["No layout yet."] };
  }
  return {
    status: "in-progress",
    evidence: `${mags.length} Magic cell${mags.length === 1 ? "" : "s"}`,
    problems: [`No Magic cell is named after the top module (${name}.mag).`],
  };
}

/**
 * The placeholder text tt-support-tools' `check_info_md` (`project_checks.py`) rejects. A hint
 * only: the docs stage passes on the real check.
 */
function docsHints(ctx: CheckContext): CheckResult {
  const path = join(ctx.root, "docs", "info.md");
  const evidence = "docs/info.md";
  if (!existsSync(path)) {
    return { status: "in-progress", evidence, problems: ["Missing docs/info.md file"] };
  }
  const text = readFileSync(path, "utf8");
  const problems: string[] = [];
  if (text.includes("# How it works\n\nExplain how your project works")) {
    problems.push("docs/info.md still has the template's 'How it works' text.");
  }
  if (text.includes("# How to test\n\nExplain how to use your project")) {
    problems.push("docs/info.md still has the template's 'How to test' text.");
  }
  return { status: problems.length > 0 ? "in-progress" : "passed", evidence, problems };
}

/**
 * The files the analog GDS workflow copies (`custom_gds` with `gds/<top>.gds`, `lef/<top>.lef` and
 * `src/project.v`, sky-analog gds.yaml): "The file names must match your top_module property"
 * (https://tinytapeout.com/specs/analog/).
 */
function exportHints(ctx: CheckContext): CheckResult {
  const { top, sources } = topAndSources(ctx.root);
  const evidence = "gds/ and lef/";
  if (!top) return { status: "in-progress", evidence, problems: ["info.yaml has no top_module."] };
  const problems: string[] = [];
  for (const path of [`gds/${top}.gds`, `lef/${top}.lef`]) {
    if (!existsSync(join(ctx.root, path))) problems.push(`${path} is missing.`);
  }
  problems.push(...sourceProblems(ctx.root, top, sources ?? []));
  return { status: problems.length > 0 ? "in-progress" : "passed", evidence, problems };
}

const CHECKS: Record<StageCheck, (ctx: CheckContext) => CheckResult> = {
  "info-yaml": infoYamlCheck,
  "spec-doc": specCheck,
  "rtl-sources": rtlCheck,
  "schematic-files": schematicCheck,
  "layout-cell": layoutCheck,
  "docs-text": docsHints,
  "export-files": exportHints,
};

export function runCheck(check: StageCheck, ctx: CheckContext): CheckResult {
  return CHECKS[check](ctx);
}
