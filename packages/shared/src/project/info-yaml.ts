/**
 * Reads and edits scalar fields in top-level sections (`project:`, `pinout:`) of a template's
 * info.yaml without a YAML library. Edits change only the value on the field's line, so comments,
 * key order and spacing stay as the template wrote them. A field that is missing or appears twice is
 * an error, never a guess.
 */

const VALUE = String.raw`"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s#"'][^#]*?|`;
const KEY = String.raw`[A-Za-z0-9_]+(?:\[\d+\])?`;

interface FieldLine {
  index: number;
  indent: string;
  key: string;
  gap: string;
  value: string;
  trailing: string;
  comment: string;
}

function sectionBlock(lines: string[], section: string): { start: number; end: number } {
  const start = lines.findIndex((line) => new RegExp(`^${section}:\\s*(?:#.*)?$`).test(line));
  if (start === -1) throw new Error(`info.yaml has no top-level \`${section}:\` section`);
  let end = start + 1;
  while (end < lines.length) {
    const line = lines[end] as string;
    if (/^\S/.test(line)) break;
    end++;
  }
  return { start, end };
}

/** Scalar fields directly under the section, in file order. Nested maps and lists are skipped. */
function sectionFields(lines: string[], section: string, key = KEY): FieldLine[] {
  const { start, end } = sectionBlock(lines, section);
  const re = new RegExp(`^( +)(${key}):([ \\t]*)(${VALUE})([ \\t]*)(#.*)?$`);
  const hits: FieldLine[] = [];
  let childIndent: string | undefined;
  for (let i = start + 1; i < end; i++) {
    const line = lines[i] as string;
    const indent = /^( +)\S/.exec(line)?.[1];
    if (indent === undefined || line.trimStart().startsWith("#")) continue;
    childIndent ??= indent;
    if (indent !== childIndent) continue;
    const m = re.exec(line);
    if (m) {
      hits.push({
        index: i,
        indent: m[1] as string,
        key: m[2] as string,
        gap: m[3] as string,
        value: m[4] as string,
        trailing: m[5] as string,
        comment: m[6] ?? "",
      });
    }
  }
  return hits;
}

function findField(lines: string[], section: string, key: string): FieldLine {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const hits = sectionFields(lines, section, escaped);
  if (hits.length === 0) throw new Error(`info.yaml has no \`${section}.${key}\` field`);
  if (hits.length > 1) throw new Error(`info.yaml has \`${section}.${key}\` more than once`);
  return hits[0] as FieldLine;
}

function decode(raw: string): string {
  if (raw.startsWith('"')) return JSON.parse(raw) as string;
  if (raw.startsWith("'")) return raw.slice(1, -1).replace(/''/g, "'");
  return raw.trim();
}

/** A YAML double-quoted scalar. JSON string syntax is valid YAML double-quoted syntax. */
export function quoteYaml(value: string): string {
  return JSON.stringify(value);
}

/** The decoded value of `<section>.<key>`. Throws when the field is missing or duplicated. */
export function readField(text: string, section: string, key: string): string {
  return decode(findField(text.split("\n"), section, key).value);
}

/** Every scalar field directly under the section, decoded, in file order. */
export function readSection(text: string, section: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of sectionFields(text.split("\n"), section)) {
    if (f.key in out) throw new Error(`info.yaml has \`${section}.${f.key}\` more than once`);
    out[f.key] = decode(f.value);
  }
  return out;
}

/**
 * Sets `<section>.<key>` fields to double-quoted strings. A trailing comment keeps its column when
 * the new value fits before it.
 */
export function setFields(text: string, section: string, fields: Record<string, string>): string {
  const lines = text.split("\n");
  for (const [key, value] of Object.entries(fields)) {
    const f = findField(lines, section, key);
    const quoted = quoteYaml(value);
    const head = `${f.indent}${f.key}:${f.gap === "" ? " " : f.gap}${quoted}`;
    let line = head;
    if (f.comment !== "") {
      const column =
        f.indent.length + f.key.length + 1 + f.gap.length + f.value.length + f.trailing.length;
      line = `${head}${" ".repeat(Math.max(1, column - head.length))}${f.comment}`;
    }
    lines[f.index] = line;
  }
  return lines.join("\n");
}

/** The decoded value of `project.<key>`. Throws when the field is missing or duplicated. */
export function readProjectField(text: string, key: string): string {
  return readField(text, "project", key);
}

/** setFields for the `project:` section. */
export function setProjectFields(text: string, fields: Record<string, string>): string {
  return setFields(text, "project", fields);
}

/**
 * The `project:` fields tt-support-tools rejects when empty. Source: `project_info.py`
 * (`ProjectInfo.__init__`), which `tt_tool.py --check-docs` runs from the docs workflow and
 * `project.py` runs before hardening. `wokwi_id` applies only to Wokwi projects, which TapeLoop
 * does not create; `source_files` is a list the templates already fill.
 */
export const REQUIRED_PROJECT_FIELDS = ["title", "author", "description", "language"] as const;

/**
 * The problems tt-support-tools' info.yaml check (`project_checks.py`, `check_info_yaml`) reports
 * for empty values: an empty required `project:` field, or a `pinout:` with no pin named
 * (`PinoutSection` with `require_pinout=True`). Other rules (yaml_version, tiles, top_module,
 * clock_hz) hold for the templates as shipped and for every value TapeLoop writes.
 */
export function emptyInfoProblems(text: string): string[] {
  const problems: string[] = [];
  for (const key of REQUIRED_PROJECT_FIELDS) {
    let value: string;
    try {
      value = readProjectField(text, key);
    } catch {
      problems.push(`info.yaml has no project.${key}.`);
      continue;
    }
    if (value === "") problems.push(`info.yaml project.${key} is empty.`);
  }
  const pins = Object.values(readSection(text, "pinout"));
  if (!pins.some((label) => label !== "")) {
    problems.push("info.yaml pinout names no pin; name at least one.");
  }
  return problems;
}
