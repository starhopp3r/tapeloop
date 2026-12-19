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
  cr: string;
}

function sectionBlock(lines: string[], section: string): { start: number; end: number } {
  const start = lines.findIndex((line) =>
    new RegExp(`^${section}:[ \\t]*(?:#.*)?\\r?$`).test(line),
  );
  if (start === -1) throw new Error(`info.yaml has no top-level \`${section}:\` section`);
  let end = start + 1;
  while (end < lines.length) {
    const line = lines[end] as string;
    if (/^[^\s#]/.test(line)) break;
    end++;
  }
  return { start, end };
}

/** Scalar fields directly under the section, in file order. Nested maps and lists are skipped. */
function sectionFields(lines: string[], section: string, key = KEY): FieldLine[] {
  const { start, end } = sectionBlock(lines, section);
  const re = new RegExp(`^( +)(${key}):([ \\t]*)(${VALUE})([ \\t]*)(#[^\\r]*)?(\\r?)$`);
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
        cr: m[7] ?? "",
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
  if (raw.startsWith('"')) {
    try {
      return JSON.parse(raw) as string;
    } catch {
      return raw.slice(1, raw.endsWith('"') ? -1 : undefined);
    }
  }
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

/** A scalar info.yaml value: strings are double-quoted, numbers and booleans written plain. */
export type ScalarValue = string | number | boolean;

function formatScalar(value: ScalarValue): string {
  if (typeof value === "string") return quoteYaml(value);
  if (typeof value === "number" && !Number.isFinite(value)) {
    throw new Error(`cannot write ${value} to info.yaml`);
  }
  return String(value);
}

/**
 * Sets `<section>.<key>` scalar fields. Strings are double-quoted. A trailing comment keeps its
 * column when the new value fits before it.
 */
export function setFields(
  text: string,
  section: string,
  fields: Record<string, ScalarValue>,
): string {
  const lines = text.split("\n");
  for (const [key, value] of Object.entries(fields)) {
    const f = findField(lines, section, key);
    const quoted = formatScalar(value);
    const head = `${f.indent}${f.key}:${f.gap === "" ? " " : f.gap}${quoted}`;
    let line = head;
    if (f.comment !== "") {
      const column =
        f.indent.length + f.key.length + 1 + f.gap.length + f.value.length + f.trailing.length;
      line = `${head}${" ".repeat(Math.max(1, column - head.length))}${f.comment}`;
    }
    lines[f.index] = `${line}${f.cr}`;
  }
  return lines.join("\n");
}

/** The decoded value of `project.<key>`. Throws when the field is missing or duplicated. */
export function readProjectField(text: string, key: string): string {
  return readField(text, "project", key);
}

/** setFields for the `project:` section. */
export function setProjectFields(text: string, fields: Record<string, ScalarValue>): string {
  return setFields(text, "project", fields);
}

/**
 * Replaces the items of a block list such as `project.source_files`. Comment lines inside the
 * list stay where they are; the new items take the place of the first old one, with its indent.
 * A flow list (`[a, b]`) is rewritten as a flow list.
 */
export function setList(text: string, section: string, key: string, items: string[]): string {
  const lines = text.split("\n");
  const f = findField(lines, section, key);
  if (f.value.startsWith("[")) {
    return setFieldRaw(lines, f, `[${items.map(quoteYaml).join(", ")}]`);
  }
  if (f.value !== "") throw new Error(`info.yaml \`${section}.${key}\` is not a list`);
  let end = f.index + 1;
  const itemLines: number[] = [];
  while (end < lines.length) {
    const line = lines[end] as string;
    const indent = /^( *)\S/.exec(line)?.[1];
    if (indent === undefined) {
      end++;
      continue;
    }
    if (indent.length < f.indent.length) break;
    if (indent.length === f.indent.length && !line.trimStart().startsWith("-")) break;
    if (line.trimStart().startsWith("-")) itemLines.push(end);
    else if (!line.trimStart().startsWith("#")) break;
    end++;
  }
  const first = itemLines[0];
  const itemIndent =
    first === undefined ? `${f.indent}  ` : (/^( *)-/.exec(lines[first] as string)?.[1] ?? "");
  const fresh = items.map((item) => `${itemIndent}- ${quoteYaml(item)}${f.cr}`);
  const at = first ?? f.index + 1;
  const kept = lines.filter((_, i) => !itemLines.includes(i));
  const insertAt = at - itemLines.filter((i) => i < at).length;
  kept.splice(insertAt, 0, ...fresh);
  return kept.join("\n");
}

function setFieldRaw(lines: string[], f: FieldLine, raw: string): string {
  const head = `${f.indent}${f.key}:${f.gap === "" ? " " : f.gap}${raw}`;
  lines[f.index] = `${f.comment === "" ? head : `${head} ${f.comment}`}${f.cr}`;
  return lines.join("\n");
}
