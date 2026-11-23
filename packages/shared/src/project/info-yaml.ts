/**
 * Reads and edits scalar fields in the `project:` section of a template's info.yaml without a YAML
 * library. Edits change only the value on the field's line, so comments, key order and spacing stay
 * as the template wrote them. A field that is missing or appears twice is an error, never a guess.
 */

const VALUE = String.raw`"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s#"'][^#]*?|`;

interface FieldLine {
  index: number;
  indent: string;
  key: string;
  gap: string;
  value: string;
  trailing: string;
  comment: string;
}

function projectBlock(lines: string[]): { start: number; end: number } {
  const start = lines.findIndex((line) => /^project:\s*(?:#.*)?$/.test(line));
  if (start === -1) throw new Error("info.yaml has no top-level `project:` section");
  let end = start + 1;
  while (end < lines.length) {
    const line = lines[end] as string;
    if (/^\S/.test(line)) break;
    end++;
  }
  return { start, end };
}

function findField(lines: string[], key: string): FieldLine {
  const { start, end } = projectBlock(lines);
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`^( +)(${escaped}):([ \\t]*)(${VALUE})([ \\t]*)(#.*)?$`);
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
  if (hits.length === 0) throw new Error(`info.yaml has no \`project.${key}\` field`);
  if (hits.length > 1) throw new Error(`info.yaml has \`project.${key}\` more than once`);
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

/** The decoded value of `project.<key>`. Throws when the field is missing or duplicated. */
export function readProjectField(text: string, key: string): string {
  return decode(findField(text.split("\n"), key).value);
}

/**
 * Sets `project.<key>` fields to double-quoted strings. A trailing comment keeps its column when
 * the new value fits before it.
 */
export function setProjectFields(text: string, fields: Record<string, string>): string {
  const lines = text.split("\n");
  for (const [key, value] of Object.entries(fields)) {
    const f = findField(lines, key);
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
