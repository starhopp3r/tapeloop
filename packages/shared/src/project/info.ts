/**
 * info.yaml as a typed value, with every problem reported against a line.
 *
 * Fields: the union of what the four templates ship (docs/templates.md, "info.yaml" under each
 * template) and what tt-support-tools reads (`project_info.py`, `ProjectInfo`, at the commit in
 * docs/templates.md). Parsing follows the tools: they load info.yaml with PyYAML's `safe_load`
 * (`project_checks.py`, `project.py`), which implements YAML 1.1, so `yes` is a boolean here too.
 *
 * Validation mirrors `ProjectInfo` with `require_pinout=True`, the check the docs workflow runs
 * (`tt_tool.py --check-docs`), and uses the tools' own error text so a problem reads the same here
 * as in CI. Those problems have `source: "tt-support-tools"`. TapeLoop adds its own rules from the
 * creation wizard (naming.ts, pinout.ts) and the template registry, marked `source: "tapeloop"`.
 *
 * Edits go through editInfoYaml, which changes only the values it is given and keeps every
 * comment, key order and spacing (info-yaml.ts).
 */
import { isMap, isScalar, isSeq, LineCounter, type Node, parseDocument } from "yaml";
import type { TemplateEntry } from "../templates.js";
import { readField, type ScalarValue, setFields, setList } from "./info-yaml.js";
import { TOP_MODULE_PREFIX, textFieldProblems, topModuleProblems } from "./naming.js";
import { pinNames, pinProblems } from "./pinout.js";

/** `YAML_VERSION` in tt-support-tools' project_info.py; every template ships `yaml_version: 6`. */
export const INFO_YAML_VERSION = 6;
/** `MAX_ANALOG_PINS` in project_info.py; the analog template's comment says "Valid values: 0 to 6". */
export const MAX_ANALOG_PINS = 6;

/** The digital pin groups and their sizes (`PinoutSection` in project_info.py). */
const DIGITAL_PINS: Record<string, number> = { ui: 8, uo: 8, uio: 8 };

export interface InfoProject {
  title?: string;
  author?: string;
  /** Optional: "Your discord username" (template comment). */
  discord?: string;
  description?: string;
  language?: string;
  clockHz?: number;
  tiles?: string;
  topModule?: string;
  sourceFiles?: string[];
  /** Analog template only. tt-support-tools defaults it to 0. */
  analogPins?: number;
  /** Analog template only; `uses_3v3` is read as its legacy name. tt-support-tools defaults it to false. */
  usesVapwr?: boolean;
  /** Wokwi projects only. TapeLoop does not create them. */
  wokwiId?: string;
  /** Optional in project_info.py. */
  docLink?: string;
}

export interface InfoYaml {
  yamlVersion?: unknown;
  project: InfoProject;
  /** Pin name ("ui[0]") to label, for every pin present, in file order. */
  pinout: Record<string, string>;
}

export interface InfoProblem {
  severity: "error" | "warning";
  /** Where: "project.title", "pinout.ua[3]", "yaml_version", or "" for the whole file. */
  path: string;
  /** 1-based line, when the problem can be placed. */
  line?: number;
  message: string;
  /** "tt-support-tools" when the tools reject the same thing; "tapeloop" for TapeLoop's own rules. */
  source: "tt-support-tools" | "tapeloop";
}

export interface ParsedInfo {
  /** Undefined when the text is not YAML or not a mapping. */
  info?: InfoYaml;
  problems: InfoProblem[];
  /** 1-based line of a key such as "project.tiles" or "pinout.ui[0]". */
  lineOf(path: string): number | undefined;
}

/** The template facts validation needs. Without them, template-specific rules are skipped. */
export type InfoTemplate = Pick<TemplateEntry, "id" | "tiles" | "placeholderTopModule" | "pinout">;

const PROJECT_KEYS: Record<string, keyof InfoProject | "usesVapwrLegacy"> = {
  title: "title",
  author: "author",
  discord: "discord",
  description: "description",
  language: "language",
  clock_hz: "clockHz",
  tiles: "tiles",
  top_module: "topModule",
  source_files: "sourceFiles",
  analog_pins: "analogPins",
  uses_vapwr: "usesVapwr",
  uses_3v3: "usesVapwrLegacy",
  wokwi_id: "wokwiId",
  doc_link: "docLink",
};
const TOP_KEYS = ["project", "pinout", "yaml_version"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Lines of every key we report on, from the YAML node tree. */
function keyLines(contents: Node | null, lc: LineCounter): Map<string, number> {
  const lines = new Map<string, number>();
  const visit = (node: unknown, prefix: string, depth: number) => {
    if (!isMap(node) || depth > 1) return;
    for (const pair of node.items) {
      if (!isScalar(pair.key) || pair.key.range === undefined || pair.key.range === null) continue;
      const path = `${prefix}${String(pair.key.value)}`;
      lines.set(path, lc.linePos(pair.key.range[0]).line);
      if (isSeq(pair.value)) {
        pair.value.items.forEach((item, i) => {
          const range = (item as Node).range;
          if (range) lines.set(`${path}[${i}]`, lc.linePos(range[0]).line);
        });
      }
      visit(pair.value, `${path}.`, depth + 1);
    }
  };
  visit(contents, "", 0);
  return lines;
}

/** Parses info.yaml text. Only YAML syntax problems are reported here; see validateInfoYaml. */
export function parseInfoYaml(text: string): ParsedInfo {
  const lc = new LineCounter();
  const doc = parseDocument(text, { version: "1.1", lineCounter: lc, uniqueKeys: true });
  const lines = keyLines(doc.contents as Node | null, lc);
  const lineOf = (path: string) => lines.get(path);
  const problems: InfoProblem[] = doc.errors.map((err) => ({
    severity: "error",
    path: "",
    ...(err.linePos ? { line: err.linePos[0].line } : {}),
    message: `Error parsing info.yaml: ${err.message.split("\n")[0]}`,
    source: "tt-support-tools",
  }));
  if (problems.length > 0) return { problems, lineOf };

  const data: unknown = doc.toJS();
  if (!isRecord(data)) {
    return {
      problems: [
        {
          severity: "error",
          path: "",
          line: 1,
          message: "info.yaml must be a mapping with project and pinout sections.",
          source: "tapeloop",
        },
      ],
      lineOf,
    };
  }
  const project: InfoProject = {};
  const rawProject = isRecord(data.project) ? data.project : {};
  for (const [key, field] of Object.entries(PROJECT_KEYS)) {
    const value = rawProject[key];
    if (value === undefined || value === null) continue;
    if (field === "usesVapwrLegacy") {
      if (typeof value === "boolean" && project.usesVapwr === undefined) project.usesVapwr = value;
    } else if (field === "clockHz" || field === "analogPins") {
      if (typeof value === "number") project[field] = value;
    } else if (field === "usesVapwr") {
      if (typeof value === "boolean") project.usesVapwr = value;
    } else if (field === "sourceFiles") {
      if (Array.isArray(value)) project.sourceFiles = value.map(String);
    } else {
      project[field] = String(value);
    }
  }
  const pinout: Record<string, string> = {};
  if (isRecord(data.pinout)) {
    for (const [pin, label] of Object.entries(data.pinout)) {
      pinout[pin] = label === null || label === undefined ? "" : String(label);
    }
  }
  return {
    info: { yamlVersion: data.yaml_version, project, pinout },
    problems: [],
    lineOf,
  };
}

/**
 * Every problem with info.yaml, errors first then warnings, each in file order. With a template,
 * also checks the template's tile sizes, pins and placeholder top module.
 */
export function validateInfoYaml(text: string, template?: InfoTemplate): ParsedInfo {
  const parsed = parseInfoYaml(text);
  if (!parsed.info) return parsed;
  // Validation needs the raw values (types matter), so re-read them once.
  const data = parseDocument(text, { version: "1.1" }).toJS() as Record<string, unknown>;
  const problems: InfoProblem[] = [];
  const add = (
    severity: InfoProblem["severity"],
    source: InfoProblem["source"],
    path: string,
    message: string,
  ) => {
    const line = parsed.lineOf(path) ?? parsed.lineOf(path.split(".")[0] as string);
    problems.push({ severity, source, path, message, ...(line === undefined ? {} : { line }) });
  };
  const tt = (path: string, message: string) => add("error", "tt-support-tools", path, message);

  for (const key of Object.keys(data)) {
    if (!TOP_KEYS.includes(key)) add("warning", "tapeloop", key, `Unknown top-level key '${key}'.`);
  }
  if (data.yaml_version === undefined) tt("yaml_version", "Missing 'yaml_version'");
  else if (data.yaml_version !== INFO_YAML_VERSION) {
    tt(
      "yaml_version",
      `Unsupported YAML version: ${String(data.yaml_version)}, expected ${INFO_YAML_VERSION}`,
    );
  }

  const p = data.project;
  if (p === undefined || p === null) {
    tt("project", "Missing 'project' section");
  } else if (!isRecord(p)) {
    tt("project", "The 'project' section must be a mapping.");
  } else {
    validateProject(p, template, add, tt);
  }

  const pinout = data.pinout;
  if (pinout === undefined || pinout === null) tt("pinout", "Missing 'pinout' section");
  else if (!isRecord(pinout)) tt("pinout", "The 'pinout' section must be a mapping.");
  else validatePinout(pinout, isRecord(p) ? p : {}, template, add, tt);

  const order = (x: InfoProblem) => (x.severity === "error" ? 0 : 1);
  problems.sort((a, b) => order(a) - order(b) || (a.line ?? 0) - (b.line ?? 0));
  return { ...parsed, problems };
}

type Add = (
  severity: InfoProblem["severity"],
  source: InfoProblem["source"],
  path: string,
  message: string,
) => void;

function validateProject(
  p: Record<string, unknown>,
  template: InfoTemplate | undefined,
  add: Add,
  tt: (path: string, message: string) => void,
) {
  for (const key of Object.keys(p)) {
    if (!(key in PROJECT_KEYS)) {
      add("warning", "tapeloop", `project.${key}`, `Unknown key '${key}' in 'project' section.`);
    }
  }
  for (const [key, label] of [
    ["title", "Title"],
    ["author", "Author"],
    ["description", "Description"],
  ] as const) {
    const value = p[key];
    if (value === undefined || value === null) {
      tt(`project.${key}`, `Missing key '${key}' in 'project' section`);
    } else if (value === "") {
      tt(`project.${key}`, `Project ${key} cannot be empty`);
    } else if (typeof value === "string") {
      for (const m of textFieldProblems(label, value))
        add("warning", "tapeloop", `project.${key}`, m);
    }
  }

  const tiles = p.tiles;
  if (tiles === undefined || tiles === null) {
    tt("project.tiles", "Missing key 'tiles' in 'project' section");
  } else if (template && !template.tiles.allowed.includes(String(tiles))) {
    add(
      "error",
      "tapeloop",
      "project.tiles",
      `Invalid value for 'tiles' in 'project' section: ${String(tiles)}. The ${template.id} template allows ${template.tiles.allowed.join(", ")}.`,
    );
  }

  let analogPins = 0;
  const rawAnalog = p.analog_pins ?? 0;
  if (typeof rawAnalog !== "number" || !Number.isInteger(rawAnalog)) {
    tt(
      "project.analog_pins",
      "Invalid value for 'analog_pins' in 'project' section, must be an integer",
    );
  } else if (rawAnalog < 0 || rawAnalog > MAX_ANALOG_PINS) {
    tt(
      "project.analog_pins",
      `Invalid value for 'analog_pins' in 'project' section, must be between 0 and ${MAX_ANALOG_PINS}`,
    );
  } else {
    analogPins = rawAnalog;
    if (analogPins > 0 && template && !("ua" in template.pinout)) {
      add(
        "error",
        "tapeloop",
        "project.analog_pins",
        `The ${template.id} template has no analog pins; analog_pins must be 0.`,
      );
    }
  }

  if (p.uses_3v3 !== undefined) {
    add(
      "warning",
      "tapeloop",
      "project.uses_3v3",
      p.uses_vapwr === undefined
        ? "'uses_3v3' is the legacy name of 'uses_vapwr'; the template uses 'uses_vapwr'."
        : "'uses_3v3' is ignored because 'uses_vapwr' is set; remove it.",
    );
  }
  const vapwr = p.uses_vapwr ?? p.uses_3v3 ?? false;
  const vapwrKey = p.uses_vapwr !== undefined ? "uses_vapwr" : "uses_3v3";
  if (typeof vapwr !== "boolean") {
    add("error", "tapeloop", `project.${vapwrKey}`, `'${vapwrKey}' must be true or false.`);
  } else if (vapwr && analogPins === 0) {
    tt(`project.${vapwrKey}`, "Projects with VAPWR power need at least one analog pin");
  }

  const language = p.language;
  if (language === undefined || language === null) {
    tt("project.language", "Missing key 'language' in 'project' section");
  } else if (language === "") {
    tt("project.language", "Project language cannot be empty");
  } else if (language === "Wokwi") {
    add(
      "warning",
      "tapeloop",
      "project.language",
      "Wokwi projects are not one of TapeLoop's templates; TapeLoop checks only the fields they share.",
    );
    const id = p.wokwi_id;
    if (id === undefined || id === null)
      tt("project.wokwi_id", "Missing key 'wokwi_id' in 'project' section");
    else if (id === "" || id === "0" || id === 0) {
      tt("project.wokwi_id", "Please provide a valid Wokwi project ID");
    }
  } else {
    validateTopModule(p.top_module, template, add, tt);
    validateSources(p.source_files, tt);
  }

  if (!("clock_hz" in p)) tt("project.clock_hz", "Missing key 'clock_hz' in 'project' section");
  else if (typeof p.clock_hz !== "number" || !Number.isInteger(p.clock_hz)) {
    tt("project.clock_hz", "Invalid value for 'clock_hz' in 'project' section, must be an integer");
  }
}

function validateTopModule(
  value: unknown,
  template: InfoTemplate | undefined,
  add: Add,
  tt: (path: string, message: string) => void,
) {
  if (value === undefined || value === null) {
    tt("project.top_module", "Missing key 'top_module' in 'project' section");
    return;
  }
  const name = String(value);
  if (!name.startsWith(TOP_MODULE_PREFIX)) {
    tt("project.top_module", "Top module must start with 'tt_um_' (e.g. tt_um_my_project)");
    return;
  }
  for (const m of topModuleProblems(name, template?.placeholderTopModule)) {
    add("error", "tapeloop", "project.top_module", m);
  }
}

function validateSources(value: unknown, tt: (path: string, message: string) => void) {
  if (value === undefined) {
    tt("project.source_files", "Missing key 'source_files' in 'project' section");
  } else if (!Array.isArray(value) || value.length === 0) {
    tt("project.source_files", "No source files specified");
  } else {
    value.forEach((file, i) => {
      // project.py, check_sources: "* not allowed, please specify each file".
      if (String(file).includes("*")) {
        tt(`project.source_files[${i}]`, "* not allowed, please specify each file");
      }
    });
  }
}

function validatePinout(
  pinout: Record<string, unknown>,
  project: Record<string, unknown>,
  template: InfoTemplate | undefined,
  add: Add,
  tt: (path: string, message: string) => void,
) {
  const remaining = new Set(Object.keys(pinout));
  let labelled = 0;
  const groups: [string, number, boolean][] = [
    ...Object.entries(DIGITAL_PINS).map(([g, n]): [string, number, boolean] => [g, n, false]),
    ["ua", MAX_ANALOG_PINS, true],
  ];
  for (const [group, count, optional] of groups) {
    for (let i = 0; i < count; i++) {
      const key = `${group}[${i}]`;
      const hasKey = Object.hasOwn(pinout, key);
      if (hasKey) remaining.delete(key);
      const label = pinout[key];
      if (!hasKey || label === undefined || label === null) {
        if (optional && i === 0 && !hasKey) break;
        tt("pinout", `Missing '${key}' in 'pinout' section`);
        continue;
      }
      if (label !== "") labelled++;
    }
  }
  if (labelled === 0) tt("pinout", NO_PINS_MESSAGE);
  if (remaining.size > 0) {
    tt(
      `pinout.${[...remaining][0]}`,
      `Invalid keys [${[...remaining].map((k) => `'${k}'`).join(", ")}] in 'pinout' section. Please remove them.`,
    );
  }

  // TapeLoop: a labelled pin must be one the template connects; for ua, one of the first
  // analog_pins ("Analog pins - make sure to also set "analog_pins" above, else the pins won't be
  // connected", analog template info.yaml).
  const analogPins = typeof project.analog_pins === "number" ? project.analog_pins : 0;
  const connected: Record<string, number> = template
    ? { ...template.pinout }
    : { ...DIGITAL_PINS, ua: MAX_ANALOG_PINS };
  if ("ua" in connected) {
    if (analogPins > 0) connected.ua = analogPins;
    else delete connected.ua;
  }
  for (const [pin, label] of Object.entries(pinout)) {
    if (label === "" || label === null || label === undefined || remaining.has(pin)) continue;
    if (!pinNames({ ...DIGITAL_PINS, ua: MAX_ANALOG_PINS }).includes(pin)) continue;
    for (const m of pinProblems(pin, String(label), connected)) {
      const unconnected = pin.startsWith("ua[") && !pinNames(connected).includes(pin);
      add(
        "warning",
        "tapeloop",
        `pinout.${pin}`,
        unconnected
          ? `${pin} is labelled, but analog_pins is ${analogPins}, so it will not be connected.`
          : m,
      );
    }
  }
}

/**
 * tt-support-tools' error when no pin has a label (`project_info.py`, with `require_pinout=True`).
 * A project whose pins are planned later has exactly this error until a pin is named (ADR 0003,
 * Amendments, 2026-11-27).
 */
export const NO_PINS_MESSAGE = "Please fill in the 'pinout' section";

/** True for the one problem that says no pin is named yet. */
export function isNoPinsProblem(p: Pick<InfoProblem, "message" | "source">): boolean {
  return p.source === "tt-support-tools" && p.message === NO_PINS_MESSAGE;
}

/** Only the errors, as plain messages: what blocks the docs check and the spec stage. */
export function infoErrors(text: string, template?: InfoTemplate): string[] {
  return validateInfoYaml(text, template)
    .problems.filter((p) => p.severity === "error")
    .map((p) => p.message);
}

/** One problem as `info.yaml:12: message`. */
export function formatInfoProblem(problem: InfoProblem): string {
  const where = problem.line === undefined ? "info.yaml" : `info.yaml:${problem.line}`;
  return `${where}: ${problem.severity === "warning" ? "warning: " : ""}${problem.message}`;
}

/** Changes to make with editInfoYaml. Keys are info.yaml's own names. */
export interface InfoEdits {
  project?: Partial<{
    title: string;
    author: string;
    discord: string;
    description: string;
    language: string;
    clock_hz: number;
    tiles: string;
    top_module: string;
    analog_pins: number;
    uses_vapwr: boolean;
    source_files: string[];
  }>;
  /** Pin name ("ui[0]") to label. */
  pinout?: Record<string, string>;
}

/**
 * Applies edits to existing fields, changing only their values: comments, key order and spacing
 * stay. A field that is missing or duplicated is an error, never added silently. The result is
 * parsed again and every edited value checked, so an edit that would not read back throws.
 */
export function editInfoYaml(text: string, edits: InfoEdits): string {
  const { source_files: sources, ...scalars } = edits.project ?? {};
  let out = setFields(text, "project", scalars as Record<string, ScalarValue>);
  if (sources !== undefined) out = setList(out, "project", "source_files", sources);
  if (edits.pinout) out = setFields(out, "pinout", edits.pinout);

  const parsed = parseInfoYaml(out);
  if (!parsed.info) {
    throw new Error(`Editing info.yaml produced invalid YAML: ${parsed.problems[0]?.message}`);
  }
  const back = parseDocument(out, { version: "1.1" }).toJS() as {
    project: Record<string, unknown>;
    pinout: Record<string, unknown>;
  };
  for (const [key, value] of Object.entries(edits.project ?? {})) {
    if (JSON.stringify(back.project[key]) !== JSON.stringify(value)) {
      throw new Error(`info.yaml project.${key} did not read back as ${JSON.stringify(value)}.`);
    }
  }
  for (const [pin, label] of Object.entries(edits.pinout ?? {})) {
    if (readField(out, "pinout", pin) !== label) {
      throw new Error(`info.yaml pinout.${pin} did not read back as ${JSON.stringify(label)}.`);
    }
  }
  return out;
}
