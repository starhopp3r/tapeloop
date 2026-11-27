/**
 * The design's invariants, as the project model checks them: info.yaml (validateInfoYaml), the
 * source files tt-support-tools reads (sourceProblems), the top module's fixed port list, and on
 * the analog template the files named after the top module. The rtl stage's check and the guard's
 * report after an edit both come from here, so there is one validator.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { TemplateEntry } from "../templates.js";
import { formatInfoProblem, type InfoProject, isNoPinsProblem, validateInfoYaml } from "./info.js";
import { PINS_NOT_NAMED } from "./pinout.js";
import { declaredModules, instantiatedModules, modulePorts, portProblems } from "./verilog.js";

export interface DesignProblem {
  severity: "error" | "warning";
  message: string;
  /** "pins-unnamed": no pin is named yet (planned later), which the guard says once a session. */
  code?: "pins-unnamed";
}

export type DesignTemplate = Pick<
  TemplateEntry,
  "id" | "kind" | "ports" | "tiles" | "placeholderTopModule" | "pinout"
>;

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

const VERILOG = /\.(?:v|sv|vh|svh)$/;

/** Verilog files under src/, project-relative to src/. */
function srcVerilog(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string, rel: string) => {
    let entries: import("node:fs").Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(join(dir, e.name), r);
      else if (VERILOG.test(e.name)) out.push(r);
    }
  };
  walk(join(root, "src"), "");
  return out.sort();
}

function read(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

/**
 * Problems with the sources and the top module: the listed files exist and exactly one declares the
 * top module (as tt-support-tools checks); its ports are the template's; every file that declares a
 * module a listed file uses is listed too. Unlisted Verilog that nothing uses is a warning.
 */
export function sourceDesignProblems(
  root: string,
  template: Pick<DesignTemplate, "ports">,
  topModule: string,
  sources: readonly string[],
): DesignProblem[] {
  const problems: DesignProblem[] = sourceProblems(root, topModule, [...sources]).map(
    (message) => ({
      severity: "error" as const,
      message,
    }),
  );
  const listed = sources.filter((f) => existsSync(join(root, "src", f)));
  const texts = new Map(listed.map((f) => [f, read(join(root, "src", f))]));

  const declaring = listed.filter((f) => declaredModules(texts.get(f) ?? "").includes(topModule));
  if (declaring.length === 1) {
    const ports = modulePorts(texts.get(declaring[0] as string) ?? "", topModule) ?? [];
    for (const message of portProblems(ports, template.ports, topModule)) {
      problems.push({ severity: "error", message });
    }
  }

  const listedModules = new Set([...texts.values()].flatMap((t) => declaredModules(t)));
  const used = new Set([...texts.values()].flatMap((t) => instantiatedModules(t)));
  for (const file of srcVerilog(root)) {
    if (sources.includes(file)) continue;
    const declared = declaredModules(read(join(root, "src", file)));
    const needed = declared.filter((m) => used.has(m) && !listedModules.has(m));
    if (needed.length > 0) {
      problems.push({
        severity: "error",
        message: `src/${file} declares ${needed.join(", ")}, which the listed sources use, but info.yaml source_files does not list it.`,
      });
    } else if (declared.length > 0) {
      problems.push({
        severity: "warning",
        message: `src/${file} is not in info.yaml source_files, so tt-support-tools ignores it.`,
      });
    }
  }
  return problems;
}

/** On the analog template, the files the GDS workflow and Magic name after the top module. */
function analogNameProblems(root: string, topModule: string): DesignProblem[] {
  const problems: DesignProblem[] = [];
  for (const [dir, ext] of [
    ["gds", ".gds"],
    ["lef", ".lef"],
  ] as const) {
    let files: string[] = [];
    try {
      files = readdirSync(join(root, dir)).filter((f) => f.endsWith(ext));
    } catch {
      continue;
    }
    if (files.length > 0 && !files.includes(`${topModule}${ext}`)) {
      problems.push({
        severity: "error",
        message: `${dir}/ has ${files.join(", ")} but no ${topModule}${ext}: the file names must match top_module (tinytapeout.com/specs/analog).`,
      });
    }
  }
  let mags: string[] = [];
  try {
    mags = readdirSync(join(root, "mag")).filter((f) => f.endsWith(".mag"));
  } catch {
    // No mag/ directory yet.
  }
  if (mags.length > 0 && !mags.includes(`${topModule}.mag`)) {
    problems.push({
      severity: "warning",
      message: `mag/ has no ${topModule}.mag: by convention the top cell is named after top_module.`,
    });
  }
  return problems;
}

export interface Invariants {
  problems: DesignProblem[];
  /** What holds, for a short report: the top module and the file that declares it. */
  topModule?: string;
  sources: string[];
}

/** Every invariant of the design, from info.yaml down. */
export function projectInvariants(root: string, template: DesignTemplate): Invariants {
  const text = read(join(root, "info.yaml"));
  if (!text) {
    return { problems: [{ severity: "error", message: "info.yaml is missing." }], sources: [] };
  }
  const parsed = validateInfoYaml(text, template);
  const problems: DesignProblem[] = parsed.problems.map((p) =>
    isNoPinsProblem(p)
      ? { severity: p.severity, message: `info.yaml: ${PINS_NOT_NAMED}`, code: "pins-unnamed" }
      : { severity: p.severity, message: `info.yaml: ${formatInfoProblem(p)}` },
  );
  const project: InfoProject | undefined = parsed.info?.project;
  const top = project?.topModule;
  const sources = project?.sourceFiles ?? [];
  if (top) {
    problems.push(...sourceDesignProblems(root, template, top, sources));
    if (template.kind === "analog") problems.push(...analogNameProblems(root, top));
  }
  return { problems, ...(top ? { topModule: top } : {}), sources };
}
