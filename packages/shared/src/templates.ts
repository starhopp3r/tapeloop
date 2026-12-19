/**
 * The template registry is data (data/templates.json). Adding a template is a data-only change:
 * add an entry there and its pin under `templates` in data/versions.json.
 *
 * The registry holds what does not change when a template is re-pinned: id, label, PDK family,
 * kind, repository, tile sizes, workflows and stages. Version pins (commit, shuttle, PDK name,
 * LibreLane version) live only in data/versions.json and are joined in by loadTemplates().
 * docs/templates.md records where every value comes from.
 */
import { readDataJson } from "./data.js";
import { loadPins, type Pins, type TemplatePin } from "./pins.js";

export type TemplateKind = "digital" | "analog";

/**
 * A stage a CI job's result is evidence for (docs/templates.md, "CI jobs and stages").
 *
 * By default a passing job passes the stage and a failing job fails it. With `precheckChecks`, the
 * job is Tiny Tapeout's precheck: a pass still passes the stage, but a failure fails it only when
 * one of these named precheck checks failed. Any other precheck failure says nothing about the
 * stage, so nothing is recorded for it.
 */
export interface JobStage {
  stage: string;
  precheckChecks?: string[];
}

/** What an artifact a CI job uploads is for. */
export type ArtifactKind = "render" | "report" | "submission";
export const ARTIFACT_KINDS: readonly ArtifactKind[] = ["render", "report", "submission"];

/** An artifact a job uploads, by the name tt-gds-action (or the template's workflow) gives it. */
export interface WorkflowArtifact {
  name: string;
  kind: ArtifactKind;
}

/** One job of a template workflow and what its result proves. */
export interface WorkflowJob {
  /** The job id in the workflow file. */
  id: string;
  /** The stages its result is evidence for; empty only when `unmapped` says why. */
  stages: JobStage[];
  /** Why the job is evidence for no stage. */
  unmapped?: string;
  /** Artifacts the job uploads that tt_ci_artifacts can fetch. */
  artifacts: WorkflowArtifact[];
}

/** A GitHub Actions workflow file the template ships. */
export interface TemplateWorkflow {
  /** Path in the template repository, e.g. ".github/workflows/gds.yaml". */
  file: string;
  /** The workflow's `name:`. */
  name: string;
  /** False when the workflow runs only on manual dispatch (e.g. `push: branches: none`). */
  runsOnPush: boolean;
  /** The jobs in file order, each mapped to the stages it proves. */
  jobs: WorkflowJob[];
}

/**
 * How TapeLoop decides a stage's status (docs/adr/0003-project-model.md).
 * - "check": TapeLoop evaluates the project's files itself, every time, with a built-in check.
 *   These are the authoring stages; their status is never stale.
 * - "run": a recorded result proves it: a local tool run, or the stage's CI job. The result goes
 *   stale when the stage's inputs change.
 * - "submit": readiness only. TapeLoop never marks it passed; the user submits on the website.
 */
export type StageMode = "check" | "run" | "submit";

/** Built-in checks (packages/shared/src/project/checks.ts). */
export const STAGE_CHECKS = [
  "info-yaml",
  "spec-doc",
  "rtl-sources",
  "schematic-files",
  "layout-cell",
  "docs-text",
  "export-files",
  "sim-limits",
] as const;
export type StageCheck = (typeof STAGE_CHECKS)[number];

/**
 * "design": a step in making the chip. "setup": a step about the repository rather than the
 * design, such as enabling GitHub Pages for the viewer job. Setup stages carry an `action`.
 */
export type StageRole = "design" | "setup";

/** One step of the template's flow, in order. */
export interface TemplateStage {
  id: string;
  label: string;
  /**
   * A label of at most six characters for compact views such as the flow rail ("check" for
   * precheck). Unique within the template.
   */
  short: string;
  mode: StageMode;
  /** True when the stage can run, or is checked, on the user's machine. */
  local: boolean;
  /**
   * The template's CI job that also performs this stage, or null when there is none. Derived from
   * `workflows[].jobs[].stages`, which is where the registry states it.
   */
  ci: { workflow: string; job: string } | null;
  /**
   * The built-in check: the status itself for "check" stages, hints only for "run" stages (it can
   * never pass a "run" stage).
   */
  check: StageCheck | null;
  /**
   * What the stage reads, in the glob dialect of project/glob.ts, plus info.yaml fields as
   * `info.yaml#project.tiles` and Markdown sections as `docs/spec.md#Verification`. A recorded
   * result is stale once any of them changes.
   */
  inputs: string[];
  /** Stages whose result this one builds on. A new result there, or one that is not passed, makes this one stale. */
  after: string[];
  /** "design" unless the registry says "setup". */
  role: StageRole;
  /**
   * Advisory stages are reported like any other but never block readiness, so a design imported
   * without them can still reach submission.
   */
  advisory: boolean;
  /** What the user does to pass a setup stage, said exactly. Required for setup stages. */
  action?: string;
  /**
   * For the "spec-doc" check: the headings the design specification must have, each with text
   * under it. A heading matches when it starts with the name, ignoring case ("Timing assumptions"
   * matches "Timing"). The to-spec skill writes these sections (ADR 0008).
   */
  sections?: string[];
  /** For "submit": where the user submits. */
  url?: string;
}

/** One port of the top module's fixed port list (https://tinytapeout.com/hdl/important/). */
export interface TemplatePort {
  name: string;
  direction: "input" | "output" | "inout";
  /** Bits: 8 for ui_in[7:0], 1 for clk. */
  width: number;
  /** The template ships it commented out (the analog VAPWR): a project may add it. */
  optional?: boolean;
}

/** What the guard does with a change to a protected path (docs/security.md). */
export type GuardAction = "block" | "ask" | "allow";

/** Content checks for protected files whose new text is known (edit and write tools). */
export const PROTECTED_CHECKS = ["mag-pins", "mag-metal5"] as const;
export type ProtectedCheck = (typeof PROTECTED_CHECKS)[number];

/**
 * A file a Tiny Tapeout project should not change casually, and what the guard does about it
 * (extensions/guard). docs/templates.md is where each path comes from.
 */
export interface ProtectedRule {
  /** Names the rule in messages and in the guard's allow-list. */
  id: string;
  /** Project-relative globs (project/glob.ts); `{top_module}` stands for info.yaml's top_module. */
  paths: string[];
  /** Writing the file: with the edit or write tool, or a shell command the guard can read. */
  write: Exclude<GuardAction, "allow">;
  /** Deleting or moving it away. */
  delete: GuardAction;
  /**
   * For rules with `keys` or `check`: a shell write, whose new content the guard cannot see.
   * Defaults to `write`.
   */
  shell?: GuardAction;
  /** JSON files: only a change to one of these keys counts as a protected change. */
  keys?: string[];
  /**
   * With `keys`: names an earlier pinned commit of the template used for the same settings.
   * Projects created from that commit still have them, so the guard protects them too.
   */
  formerKeys?: string[];
  /** A content check that decides whether a write with known content is a protected change. */
  check?: ProtectedCheck;
  /** Why, in a sentence or two, for the block or confirmation message. */
  reason: string;
}

export interface TemplateEntry {
  id: string;
  label: string;
  /** PDK family, for grouping. The exact PDK name is pinned (Template.pin.pdk). */
  pdkFamily: string;
  kind: TemplateKind;
  /** https://github.com/<owner>/<repo> */
  repository: string;
  /** "<owner>/<repo>", derived from repository. */
  githubRepo: string;
  /** One line on when to pick this template. */
  summary: string;
  /** The top module name the template ships with, which every new project must replace. */
  placeholderTopModule: string;
  /**
   * The pins a new project can label, as pin group -> count: group[0] .. group[count - 1] are keys of
   * info.yaml's `pinout:`. For `ua` the count is the template's `analog_pins`, because only that many
   * analog pins are connected.
   */
  pinout: Record<string, number>;
  tiles: { allowed: string[]; default: string };
  /**
   * Digital templates: where a local harden leaves the gate-level netlist the gate-level test
   * reads, with `{top_module}` for the top module. From https://tinytapeout.com/guides/local-hardening/
   * ("Running the gate level tests": `final/pnl` for SKY and GF, `final/nl` for IHP), confirmed by
   * real hardens of each template (Known source conflicts, item 9, in AGENTS.md).
   */
  gateLevelNetlist?: string;
  workflows: TemplateWorkflow[];
  /** The top module's fixed port list, as the template's src/project.v declares it. */
  ports: TemplatePort[];
  /** Files the guard protects in projects made from this template. */
  protected: ProtectedRule[];
  stages: TemplateStage[];
}

/** A registry entry joined with its pin. */
export interface Template extends TemplateEntry {
  pin: TemplatePin;
}

/**
 * A template's names, longest first, each whole: its label ("GlobalFoundries 180, digital
 * Verilog"), the label's first part with the kind ("GlobalFoundries 180, digital"), its id ("gf").
 * Where a row is short the first that fits is shown, never a label cut with "…" (ADR 0006,
 * Amendments, 2026-12-05, the second).
 */
export function templateNames(t: Pick<TemplateEntry, "label" | "kind" | "id">): string[] {
  const first = t.label.split(",")[0]?.trim() ?? t.label;
  return [...new Set([t.label, `${first}, ${t.kind}`, t.id])];
}

const ID = /^[a-z][a-z0-9-]*$/;
const GITHUB_REPO = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)$/;
const TILE = /^[1-9]\d*x[1-9]\d*$/;
const WORKFLOW_FILE = /^\.github\/workflows\/[A-Za-z0-9_.-]+\.ya?ml$/;
const TOP_MODULE = /^tt_um_[A-Za-z0-9_]+$/;
const PIN_GROUP = /^[a-z]+$/;
const GL_NETLIST = /^runs\/[A-Za-z0-9_./-]*\{top_module\}[A-Za-z0-9_.]*\.v$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(obj: Record<string, unknown>, key: string, where: string, re?: RegExp): string {
  const value = obj[key];
  if (typeof value !== "string" || value === "") throw new Error(`${where}.${key} is required`);
  if (re && !re.test(value)) throw new Error(`${where}.${key} is invalid: ${value}`);
  return value;
}

function bool(obj: Record<string, unknown>, key: string, where: string): boolean {
  const value = obj[key];
  if (typeof value !== "boolean") throw new Error(`${where}.${key} must be true or false`);
  return value;
}

function strings(value: unknown, where: string, re?: RegExp): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`${where} must be a non-empty array`);
  }
  const seen = new Set<string>();
  return value.map((item, i) => {
    if (typeof item !== "string" || item === "" || (re && !re.test(item))) {
      throw new Error(`${where}[${i}] is invalid`);
    }
    if (seen.has(item)) throw new Error(`${where}[${i}] "${item}" is duplicated`);
    seen.add(item);
    return item;
  });
}

function parsePinout(value: unknown, where: string): Record<string, number> {
  if (!isRecord(value) || Object.keys(value).length === 0) {
    throw new Error(`${where} must be a non-empty object`);
  }
  const out: Record<string, number> = {};
  for (const [group, count] of Object.entries(value)) {
    if (!PIN_GROUP.test(group)) throw new Error(`${where} has an invalid pin group "${group}"`);
    if (typeof count !== "number" || !Number.isInteger(count) || count < 1) {
      throw new Error(`${where}.${group} must be a positive integer`);
    }
    out[group] = count;
  }
  return out;
}

const PORT_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

function parsePorts(value: unknown, where: string): TemplatePort[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`${where} must be a non-empty array`);
  }
  const seen = new Set<string>();
  return value.map((raw, i) => {
    const w = `${where}[${i}]`;
    if (!isRecord(raw)) throw new Error(`${w} must be an object`);
    const name = str(raw, "name", w, PORT_NAME);
    if (seen.has(name)) throw new Error(`${w}.name "${name}" is duplicated`);
    seen.add(name);
    const direction = raw.direction;
    if (direction !== "input" && direction !== "output" && direction !== "inout") {
      throw new Error(`${w}.direction must be input, output or inout`);
    }
    const width = raw.width;
    if (typeof width !== "number" || !Number.isInteger(width) || width < 1) {
      throw new Error(`${w}.width must be a positive integer`);
    }
    if (raw.optional !== undefined && raw.optional !== true) {
      throw new Error(`${w}.optional must be true when given`);
    }
    return { name, direction, width, ...(raw.optional ? { optional: true } : {}) };
  });
}

function guardAction(value: unknown, where: string, allowed: readonly GuardAction[]): GuardAction {
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) {
    throw new Error(`${where} must be one of ${allowed.join(", ")}`);
  }
  return value as GuardAction;
}

const PROTECTED_PATH = /^[A-Za-z0-9_.*{}/-]+$/;

function parseProtected(value: unknown, where: string): ProtectedRule[] {
  if (!Array.isArray(value)) throw new Error(`${where} must be an array`);
  const seen = new Set<string>();
  return value.map((raw, i) => {
    const w = `${where}[${i}]`;
    if (!isRecord(raw)) throw new Error(`${w} must be an object`);
    const id = str(raw, "id", w, ID);
    if (seen.has(id)) throw new Error(`${w}.id "${id}" is duplicated`);
    seen.add(id);
    const paths = strings(raw.paths, `${w}.paths`, PROTECTED_PATH);
    for (const p of paths) {
      if (p.startsWith("/") || p.split("/").includes("..")) {
        throw new Error(`${w}.paths "${p}" must be project-relative`);
      }
      if (p.replace(/\{top_module\}/g, "").includes("{")) {
        throw new Error(`${w}.paths "${p}" has an unknown placeholder`);
      }
    }
    const rule: ProtectedRule = {
      id,
      paths,
      write: guardAction(raw.write, `${w}.write`, ["block", "ask"]) as "block" | "ask",
      delete: guardAction(raw.delete, `${w}.delete`, ["block", "ask", "allow"]),
      reason: str(raw, "reason", w),
    };
    if (raw.keys !== undefined) rule.keys = strings(raw.keys, `${w}.keys`, PORT_NAME);
    if (raw.formerKeys !== undefined) {
      if (!rule.keys) throw new Error(`${w}.formerKeys needs keys`);
      rule.formerKeys = strings(raw.formerKeys, `${w}.formerKeys`, PORT_NAME);
      const both = rule.formerKeys.filter((k) => rule.keys?.includes(k));
      if (both.length > 0) throw new Error(`${w}.formerKeys repeats keys: ${both.join(", ")}`);
    }
    if (raw.check !== undefined) {
      const check = raw.check;
      if (typeof check !== "string" || !(PROTECTED_CHECKS as readonly string[]).includes(check)) {
        throw new Error(`${w}.check must be one of ${PROTECTED_CHECKS.join(", ")}`);
      }
      rule.check = check as ProtectedCheck;
    }
    if (raw.shell !== undefined) {
      if (!rule.keys && !rule.check) throw new Error(`${w}.shell needs keys or check`);
      rule.shell = guardAction(raw.shell, `${w}.shell`, ["block", "ask", "allow"]);
    }
    return rule;
  });
}

function parseJobStage(raw: unknown, where: string): JobStage {
  if (typeof raw === "string" && ID.test(raw)) return { stage: raw };
  if (!isRecord(raw)) throw new Error(`${where} must be a stage id or { stage, precheckChecks }`);
  const stage = str(raw, "stage", where, ID);
  if (raw.precheckChecks === undefined) return { stage };
  return { stage, precheckChecks: strings(raw.precheckChecks, `${where}.precheckChecks`) };
}

function parseJob(raw: unknown, where: string): WorkflowJob {
  if (!isRecord(raw)) throw new Error(`${where} must be an object`);
  const id = str(raw, "id", where, /^[A-Za-z0-9_-]+$/);
  if (!Array.isArray(raw.stages)) throw new Error(`${where}.stages must be an array`);
  const stages = raw.stages.map((s, i) => parseJobStage(s, `${where}.stages[${i}]`));
  const unmapped = raw.unmapped === undefined ? undefined : str(raw, "unmapped", where);
  if (stages.length === 0 && unmapped === undefined) {
    throw new Error(`${where} proves no stage: give stages, or say why in unmapped`);
  }
  if (stages.length > 0 && unmapped !== undefined) {
    throw new Error(`${where} has stages, so it cannot be unmapped`);
  }
  if (!Array.isArray(raw.artifacts)) throw new Error(`${where}.artifacts must be an array`);
  const artifacts = raw.artifacts.map((a, i): WorkflowArtifact => {
    const aw = `${where}.artifacts[${i}]`;
    if (!isRecord(a)) throw new Error(`${aw} must be an object`);
    const kind = a.kind as ArtifactKind;
    if (!ARTIFACT_KINDS.includes(kind)) {
      throw new Error(`${aw}.kind must be one of ${ARTIFACT_KINDS.join(", ")}`);
    }
    return { name: str(a, "name", aw), kind };
  });
  return { id, stages, ...(unmapped === undefined ? {} : { unmapped }), artifacts };
}

function parseWorkflows(value: unknown, where: string): TemplateWorkflow[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`${where} must be a non-empty array`);
  }
  const files = new Set<string>();
  return value.map((raw, i) => {
    const w = `${where}[${i}]`;
    if (!isRecord(raw)) throw new Error(`${w} must be an object`);
    const file = str(raw, "file", w, WORKFLOW_FILE);
    if (files.has(file)) throw new Error(`${w}.file "${file}" is duplicated`);
    files.add(file);
    if (!Array.isArray(raw.jobs) || raw.jobs.length === 0) {
      throw new Error(`${w}.jobs must be a non-empty array`);
    }
    const jobs = raw.jobs.map((j, k) => parseJob(j, `${w}.jobs[${k}]`));
    const ids = new Set<string>();
    for (const job of jobs) {
      if (ids.has(job.id)) throw new Error(`${w}.jobs "${job.id}" is duplicated`);
      ids.add(job.id);
    }
    const runsOnPush = bool(raw, "runsOnPush", w);
    const silent = jobs.find((j) => j.stages.length === 0);
    if (runsOnPush && silent) {
      throw new Error(`${w} runs on push, so its job "${silent.id}" must prove a stage`);
    }
    return { file, name: str(raw, "name", w), runsOnPush, jobs };
  });
}

/** The job each stage's CI evidence comes from. A stage has at most one. */
function jobsByStage(
  workflows: TemplateWorkflow[],
  where: string,
): Map<string, { workflow: string; job: string }> {
  const out = new Map<string, { workflow: string; job: string }>();
  for (const wf of workflows) {
    for (const job of wf.jobs) {
      for (const s of job.stages) {
        const prev = out.get(s.stage);
        if (prev) {
          throw new Error(
            `${where}: stage "${s.stage}" is proved by both ${prev.workflow}#${prev.job} and ${wf.file}#${job.id}`,
          );
        }
        out.set(s.stage, { workflow: wf.file, job: job.id });
      }
    }
  }
  return out;
}

const MODES: readonly StageMode[] = ["check", "run", "submit"];
/** Short stage labels: lowercase, at most six characters, so the flow rail can space nodes evenly. */
export const SHORT_LABEL = /^[a-z][a-z0-9-]{0,5}$/;
const INPUT =
  /^!?(?:[A-Za-z0-9_.*?[\]-]+\/)*[A-Za-z0-9_.*?[\]-]+$|^info\.yaml#(?:project|pinout)\.[A-Za-z0-9_[\]]+$|^(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.md#[A-Za-z][A-Za-z0-9 ]*$/;

function parseStages(
  value: unknown,
  workflows: TemplateWorkflow[],
  where: string,
): TemplateStage[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`${where} must be a non-empty array`);
  }
  const ciJobs = jobsByStage(workflows, where);
  const ids = new Set<string>();
  const shorts = new Set<string>();
  const stages = value.map((raw, i): TemplateStage => {
    const w = `${where}[${i}]`;
    if (!isRecord(raw)) throw new Error(`${w} must be an object`);
    const id = str(raw, "id", w, ID);
    if (ids.has(id)) throw new Error(`${w}.id "${id}" is duplicated`);
    ids.add(id);
    const short = str(raw, "short", w, SHORT_LABEL);
    if (shorts.has(short)) throw new Error(`${w}.short "${short}" is duplicated`);
    shorts.add(short);
    const mode = raw.mode as StageMode;
    if (!MODES.includes(mode)) throw new Error(`${w}.mode must be one of ${MODES.join(", ")}`);
    if (raw.ci !== undefined) {
      throw new Error(`${w}.ci is derived from workflows[].jobs[].stages; remove it`);
    }
    const ci = ciJobs.get(id) ?? null;
    const local = bool(raw, "local", w);
    let check: StageCheck | null = null;
    if (raw.check !== null) {
      if (!(STAGE_CHECKS as readonly unknown[]).includes(raw.check)) {
        throw new Error(`${w}.check must be null or one of ${STAGE_CHECKS.join(", ")}`);
      }
      check = raw.check as StageCheck;
    }
    const inputs = raw.inputs;
    const badInput = (x: unknown) =>
      typeof x !== "string" ||
      !INPUT.test(x) ||
      x
        .replace(/^!/, "")
        .split("/")
        .some((seg) => seg === "." || seg === "..");
    if (!Array.isArray(inputs) || inputs.some(badInput)) {
      throw new Error(
        `${w}.inputs must be an array of globs, info.yaml#<section>.<key> fields or <file>.md#<Heading> sections`,
      );
    }
    const after = raw.after;
    if (!Array.isArray(after) || after.some((x) => typeof x !== "string")) {
      throw new Error(`${w}.after must be an array of stage ids`);
    }
    const role = raw.role ?? "design";
    if (role !== "design" && role !== "setup") {
      throw new Error(`${w}.role must be "design" or "setup"`);
    }
    const advisory = raw.advisory ?? false;
    if (typeof advisory !== "boolean") throw new Error(`${w}.advisory must be true or false`);
    const action = raw.action === undefined ? undefined : str(raw, "action", w);
    if (role === "setup" && action === undefined) {
      throw new Error(`${w} is a setup stage: it needs an action saying what to do`);
    }
    let sections: string[] | undefined;
    if (raw.sections !== undefined) {
      const list = raw.sections;
      if (
        check !== "spec-doc" ||
        !Array.isArray(list) ||
        list.length === 0 ||
        list.some((x) => typeof x !== "string" || x.trim() === "" || x.trim() !== x)
      ) {
        throw new Error(`${w}.sections must be a non-empty list of headings, on a spec-doc stage`);
      }
      sections = list as string[];
    }
    const common = {
      id,
      label: str(raw, "label", w),
      short,
      mode,
      local,
      ci,
      check,
      inputs,
      after,
      role: role as StageRole,
      advisory,
      ...(action === undefined ? {} : { action }),
      ...(sections === undefined ? {} : { sections }),
    };
    if (mode === "submit") {
      if (local || ci !== null || check !== null || inputs.length > 0 || advisory) {
        throw new Error(
          `${w} is a submit stage: local false, ci, check null, no inputs and not advisory`,
        );
      }
      return { ...common, url: str(raw, "url", w, /^https:\/\//) };
    }
    if (inputs.length === 0) throw new Error(`${w}.inputs must not be empty`);
    if (mode === "check" && (check === null || !local || ci !== null)) {
      throw new Error(`${w} is a check stage: it needs a check, local true and ci null`);
    }
    if (mode === "run" && !local && ci === null) {
      throw new Error(`${w} runs neither locally nor in CI`);
    }
    return common;
  });
  stages.forEach((stage, i) => {
    for (const dep of stage.after) {
      const at = stages.findIndex((s) => s.id === dep);
      if (at === -1) throw new Error(`${where}[${i}].after names unknown stage "${dep}"`);
      if (at >= i) throw new Error(`${where}[${i}].after "${dep}" must come earlier in the list`);
    }
  });
  for (const stageId of ciJobs.keys()) {
    const stage = stages.find((s) => s.id === stageId);
    if (!stage) throw new Error(`${where}: a CI job names unknown stage "${stageId}"`);
    if (stage.mode !== "run") {
      throw new Error(
        `${where}: CI jobs can prove only "run" stages, not ${stage.mode} stage "${stageId}"`,
      );
    }
  }
  const submits = stages.filter((s) => s.mode === "submit");
  if (submits.length !== 1 || stages.at(-1)?.mode !== "submit") {
    throw new Error(`${where} must end with exactly one submit stage`);
  }
  return stages;
}

export function parseTemplateRegistry(json: unknown): TemplateEntry[] {
  if (!Array.isArray(json)) throw new Error("template registry must be a JSON array");
  const seen = new Set<string>();
  return json.map((raw, index) => {
    const where = `templates[${index}]`;
    if (!isRecord(raw)) throw new Error(`${where} must be an object`);
    const id = str(raw, "id", where, ID);
    if (seen.has(id)) throw new Error(`${where}.id "${id}" is duplicated`);
    seen.add(id);
    const repository = raw.repository;
    const repoMatch = typeof repository === "string" ? GITHUB_REPO.exec(repository) : null;
    if (typeof repository !== "string" || !repoMatch?.[1]) {
      throw new Error(`${where}.repository must be a https://github.com/<owner>/<repo> URL`);
    }
    const kind = raw.kind;
    if (kind !== "digital" && kind !== "analog") {
      throw new Error(`${where}.kind must be "digital" or "analog"`);
    }
    if (!isRecord(raw.tiles)) throw new Error(`${where}.tiles must be an object`);
    const allowed = strings(raw.tiles.allowed, `${where}.tiles.allowed`, TILE);
    const defaultTiles = str(raw.tiles, "default", `${where}.tiles`, TILE);
    if (!allowed.includes(defaultTiles)) {
      throw new Error(`${where}.tiles.default "${defaultTiles}" is not in tiles.allowed`);
    }
    const workflows = parseWorkflows(raw.workflows, `${where}.workflows`);
    let gateLevelNetlist: string | undefined;
    if (raw.gateLevelNetlist !== undefined) {
      gateLevelNetlist = str(raw, "gateLevelNetlist", where, GL_NETLIST);
    }
    if (kind === "digital" && gateLevelNetlist === undefined) {
      throw new Error(`${where}.gateLevelNetlist is required for a digital template`);
    }
    if (kind === "analog" && gateLevelNetlist !== undefined) {
      throw new Error(`${where}.gateLevelNetlist is for digital templates only`);
    }
    return {
      id,
      label: str(raw, "label", where),
      pdkFamily: str(raw, "pdkFamily", where, ID),
      kind,
      repository,
      githubRepo: repoMatch[1],
      summary: str(raw, "summary", where),
      placeholderTopModule: str(raw, "placeholderTopModule", where, TOP_MODULE),
      pinout: parsePinout(raw.pinout, `${where}.pinout`),
      tiles: { allowed, default: defaultTiles },
      ...(gateLevelNetlist === undefined ? {} : { gateLevelNetlist }),
      workflows,
      ports: parsePorts(raw.ports, `${where}.ports`),
      protected: parseProtected(raw.protected, `${where}.protected`),
      stages: parseStages(raw.stages, workflows, `${where}.stages`),
    };
  });
}

/** Joins registry entries with their pins. Every entry needs a pin and every pin an entry. */
export function joinPins(entries: TemplateEntry[], pins: Pins): Template[] {
  for (const id of Object.keys(pins.templates)) {
    if (!entries.some((e) => e.id === id)) {
      throw new Error(`data/versions.json pins template "${id}", which is not in the registry`);
    }
  }
  return entries.map((entry) => {
    const pin = pins.templates[entry.id];
    if (!pin) throw new Error(`template "${entry.id}" has no pin in data/versions.json`);
    return { ...entry, pin };
  });
}

/** Reads data/templates.json and data/versions.json and returns the pinned registry. */
export function loadTemplates(dir?: string): Template[] {
  return joinPins(parseTemplateRegistry(readDataJson("templates.json", dir)), loadPins(dir));
}
