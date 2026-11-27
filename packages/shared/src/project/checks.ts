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
import {
  declaredTestbenches,
  nothingDeclaredMessage,
  parseSimLimits,
  SIM_STAGES,
  type SimStage,
  SPEC_PATH,
} from "../eda/limits.js";
import type { StageCheck } from "../templates.js";
import { type DesignTemplate, sourceDesignProblems, sourceProblems } from "./design.js";
import type { Fingerprinter } from "./fingerprint.js";
import { digest } from "./fingerprint.js";
import { formatInfoProblem, isNoPinsProblem, parseInfoYaml, validateInfoYaml } from "./info.js";
import type { ProjectManifest } from "./manifest.js";
import { markdownSections, sectionHasText } from "./markdown.js";
import { PINS_NOT_NAMED } from "./pinout.js";

export { sourceProblems } from "./design.js";

export interface CheckResult {
  status: "not-started" | "in-progress" | "passed";
  /** What the result rests on, in a few words. */
  evidence: string;
  /** Why it is not passed, or warnings when it is. */
  problems: string[];
  /** info-yaml: no pin is named yet (the pins are planned later; ADR 0003, Amendments, 2026-11-27). */
  pinsUnnamed?: { only: boolean };
}

export interface CheckContext {
  root: string;
  template: DesignTemplate;
  fp: Fingerprinter;
  manifest?: ProjectManifest;
  /** The stage's inputs, for checks whose files are registry data (spec-doc). */
  inputs: readonly string[];
  /** The spec-doc check's required headings (registry data, `stages[].sections`). */
  sections?: readonly string[];
  /** The stage being checked (sim-limits reads the rows declared for it). */
  stage?: string;
}

/** The inputs that make up the rtl baseline in project.json. Shared with project creation. */
export const RTL_BASELINE_INPUTS = ["src/**", "!src/user_config.json", "!src/config_merged.json"];

function readInfo(root: string): string | undefined {
  const path = join(root, "info.yaml");
  return existsSync(path) ? readFileSync(path, "utf8") : undefined;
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
  // No pin named: Tiny Tapeout's check rejects it, so the stage is in progress, said in plain words
  // with what to do (a project whose pins are planned later; ADR 0003, Amendments, 2026-11-27).
  const pinsUnnamed = errors.some(isNoPinsProblem);
  return {
    status: errors.length > 0 ? "in-progress" : "passed",
    evidence: "TapeLoop's info.yaml check",
    problems: [
      ...(pinsUnnamed ? [PINS_NOT_NAMED] : []),
      ...[...errors.filter((p) => !isNoPinsProblem(p)), ...warnings].map(formatInfoProblem),
    ],
    ...(pinsUnnamed ? { pinsUnnamed: { only: errors.length === 1 } } : {}),
  };
}

/**
 * The written design specification. Where it lives is the stage's inputs (docs/spec.md); what
 * counts as a finished spec is the stage's `sections`: each must be a heading with text under it
 * (ADR 0008). Without `sections`, any non-blank file counts.
 */
function specCheck(ctx: CheckContext): CheckResult {
  const files = ctx.fp.matching(ctx.inputs);
  const texts = files
    .map((f) => ({ file: f, text: readFileSync(join(ctx.root, f), "utf8") }))
    .filter((x) => x.text.trim() !== "");
  if (texts.length === 0) {
    return {
      status: "not-started",
      evidence: ctx.inputs.join(", "),
      problems: [`No design specification yet; write ${ctx.inputs.join(" or ")}.`],
    };
  }
  const evidence = texts.map((x) => x.file).join(", ");
  const required = ctx.sections ?? [];
  const found = new Map<string, boolean>();
  for (const { text } of texts) {
    for (const [name, hasText] of specSections(text, required)) {
      found.set(name, (found.get(name) ?? false) || hasText);
    }
  }
  const problems: string[] = [];
  for (const name of required) {
    if (!found.has(name)) problems.push(`${evidence} has no "${name}" section.`);
    else if (!found.get(name)) problems.push(`The "${name}" section of ${evidence} is empty.`);
  }
  // The analog simulation stages read their limits from the spec's Verification table; a row the
  // tool cannot read is a spec problem too (the spec stage stays advisory).
  for (const { file, text } of texts) {
    for (const p of parseSimLimits(text).problems) {
      problems.push(`${file}${p.line ? `:${p.line}` : ""}: ${p.message}`);
    }
  }
  return { status: problems.length > 0 ? "in-progress" : "passed", evidence, problems };
}

/**
 * Hints for the analog simulation stages (ADR 0004, Amendments, 2026-11-25): what the spec's
 * Verification table declares for this stage. With nothing declared, the hint says exactly what to
 * add and where, so an imported design without a spec knows how to reach simulation.
 */
function simLimitsHints(ctx: CheckContext): CheckResult {
  const stage = (SIM_STAGES as readonly string[]).includes(ctx.stage ?? "")
    ? (ctx.stage as SimStage)
    : "simulation";
  const evidence = `${SPEC_PATH} Verification table`;
  const path = join(ctx.root, SPEC_PATH);
  const limits = existsSync(path)
    ? parseSimLimits(readFileSync(path, "utf8"))
    : { table: false, rows: [], problems: [] };
  const problems = limits.problems.map(
    (p) => `${SPEC_PATH}${p.line ? `:${p.line}` : ""}: ${p.message}`,
  );
  const declared = declaredTestbenches(limits, stage);
  if (declared.length === 0) {
    return {
      status: "not-started",
      evidence,
      problems: [nothingDeclaredMessage(stage), ...problems],
    };
  }
  for (const tb of declared) {
    if (!existsSync(join(ctx.root, tb))) {
      const row = limits.rows.find((r) => r.testbench === tb);
      problems.push(`${tb} is declared in ${SPEC_PATH}:${row?.line} but does not exist.`);
    }
  }
  return { status: problems.length > 0 ? "in-progress" : "passed", evidence, problems };
}

/**
 * Which of the required sections a Markdown document has, and whether each has text. A section is
 * a heading (level 2 to 4) that starts with the name, ignoring case; its text is every non-blank
 * line before the next heading of the same or a higher level, sub-headings included. Fenced code
 * is skipped when looking for headings.
 */
export function specSections(text: string, required: readonly string[]): Map<string, boolean> {
  const out = new Map<string, boolean>();
  for (const name of required) {
    for (const s of markdownSections(text, name)) {
      out.set(name, (out.get(name) ?? false) || sectionHasText(s));
    }
  }
  return out;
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
  const problems = sourceDesignProblems(ctx.root, ctx.template, top, sources)
    .filter((p) => p.severity === "error")
    .map((p) => p.message);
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
  "sim-limits": simLimitsHints,
};

export function runCheck(check: StageCheck, ctx: CheckContext): CheckResult {
  return CHECKS[check](ctx);
}
