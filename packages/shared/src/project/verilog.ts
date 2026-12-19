/**
 * Just enough Verilog reading for the project model's checks: the modules a file declares, the
 * modules it instantiates, and a module's port list. Comments and strings are removed first. It
 * is not a Verilog parser: macros, generate blocks and parameterised widths are not evaluated,
 * and a port whose width it cannot work out is compared by name and direction only.
 */
import type { TemplatePort } from "../templates.js";

/** Removes comments and string contents, keeping line breaks so positions stay on their lines. */
export function stripVerilog(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
    } else if (c === "/" && text[i + 1] === "*") {
      i += 2;
      let hadNewline = false;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) {
        if (text[i] === "\n") {
          out += "\n";
          hadNewline = true;
        }
        i++;
      }
      if (!hadNewline) out += " ";
      i += 2;
    } else if (c === '"') {
      i++;
      while (i < text.length && text[i] !== '"' && text[i] !== "\n") {
        if (text[i] === "\\") i++;
        i++;
      }
      i++;
      out += '""';
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

const DECLARE = /\b(?:module|macromodule)\s+([A-Za-z_][\w$]*)/g;

/** Names of the modules a file declares. */
export function declaredModules(text: string): string[] {
  return [...stripVerilog(text).matchAll(DECLARE)].map((m) => m[1] as string);
}

const NOT_INSTANCES = new Set([
  "module",
  "macromodule",
  "input",
  "output",
  "inout",
  "wire",
  "reg",
  "logic",
  "assign",
  "always",
  "initial",
  "parameter",
  "localparam",
  "function",
  "task",
  "if",
  "else",
  "case",
  "begin",
  "end",
  "for",
  "generate",
  "genvar",
  "integer",
  "return",
  "posedge",
  "negedge",
  "or",
  "and",
  "not",
]);

/** Names used as module types in instantiations: `name [#(...)] inst (`. */
export function instantiatedModules(text: string): string[] {
  const src = stripVerilog(text);
  const out = new Set<string>();
  const re =
    /\b([A-Za-z_][\w$]*)\s*(?:#\s*\([^;]*?\)\s*)?([A-Za-z_][\w$]*)\s*(?:\[[^\]]*\]\s*)?\(/g;
  for (const m of src.matchAll(re)) {
    const type = m[1] as string;
    if (!NOT_INSTANCES.has(type) && !NOT_INSTANCES.has(m[2] as string)) out.add(type);
  }
  return [...out];
}

export interface DeclaredPort {
  name: string;
  direction?: "input" | "output" | "inout";
  /** Bits, when the range is two plain numbers; undefined when it cannot be worked out. */
  width?: number;
}

function widthOf(range: string | undefined): number | undefined {
  if (!range) return 1;
  const m = /^\[\s*(\d+)\s*:\s*(\d+)\s*\]$/.exec(range.trim());
  if (!m) return undefined;
  return Math.abs(Number(m[1]) - Number(m[2])) + 1;
}

const DIRECTION = /^(input|output|inout)\b/;

/** Reads `input wire [7:0] a, b` style declarations, carrying direction and range forward. */
function readDeclarations(items: string[]): DeclaredPort[] {
  const ports: DeclaredPort[] = [];
  let direction: DeclaredPort["direction"];
  let range: string | undefined;
  for (const raw of items) {
    let item = raw.trim().replace(/\s+/g, " ");
    if (!item) continue;
    const d = DIRECTION.exec(item);
    if (d) {
      direction = d[1] as DeclaredPort["direction"];
      item = item.slice(d[0].length).trim();
      range = undefined;
      item = item.replace(
        /^(?:(?:wire|reg|logic|var|signed|unsigned|tri|wand|wor|supply0|supply1)\b\s*)+/,
        "",
      );
      const r = /^(\[[^\]]*\])\s*/.exec(item);
      if (r) {
        range = r[1];
        item = item.slice(r[0].length);
      }
    }
    const name = /^([A-Za-z_][\w$]*)/.exec(item)?.[1];
    if (!name) continue;
    const width = widthOf(range);
    ports.push({
      name,
      ...(direction ? { direction } : {}),
      ...(width === undefined ? {} : { width }),
    });
  }
  return ports;
}

/** Splits on commas outside brackets and parentheses. */
function splitTop(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = "";
  for (const c of text) {
    if (c === "(" || c === "[" || c === "{") depth++;
    if (c === ")" || c === "]" || c === "}") depth--;
    if (c === "," && depth === 0) {
      parts.push(cur);
      cur = "";
    } else cur += c;
  }
  parts.push(cur);
  return parts;
}

/**
 * The port list of `module`, in ANSI style (`module m (input wire clk, ...)`) or the older style
 * with directions declared in the body. Undefined when the file does not declare the module.
 */
export function modulePorts(text: string, module: string): DeclaredPort[] | undefined {
  const src = stripVerilog(text);
  const escaped = module.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`\\b(?:module|macromodule)\\s+${escaped}(?![A-Za-z0-9_$])`);
  const m = re.exec(src);
  if (!m) return undefined;
  let i = m.index + m[0].length;
  const endMatch = /\bendmodule\b/.exec(src.slice(i));
  const body = src.slice(i, endMatch ? i + endMatch.index : src.length);
  i = 0;
  // Skip a parameter list.
  const params = /^\s*#\s*\(/.exec(body);
  if (params) {
    let depth = 1;
    i = params[0].length;
    while (i < body.length && depth > 0) {
      if (body[i] === "(") depth++;
      if (body[i] === ")") depth--;
      i++;
    }
  }
  const open = body.indexOf("(", i);
  const semi = body.indexOf(";", i);
  if (open < 0 || (semi >= 0 && semi < open)) return [];
  let depth = 1;
  let j = open + 1;
  while (j < body.length && depth > 0) {
    if (body[j] === "(") depth++;
    if (body[j] === ")") depth--;
    j++;
  }
  const header = readDeclarations(splitTop(body.slice(open + 1, j - 1)));
  if (header.every((p) => p.direction)) return header;
  // Old style: directions are declared in the body.
  const rest = body.slice(j);
  const declared = new Map<string, DeclaredPort>();
  for (const stmt of rest.split(";")) {
    if (DIRECTION.test(stmt.trim())) {
      for (const p of readDeclarations(splitTop(stmt))) declared.set(p.name, p);
    }
  }
  return header.map((p) => declared.get(p.name) ?? p);
}

/** How a declared port list differs from the template's, as sentences. */
export function portProblems(
  declared: readonly DeclaredPort[],
  expected: readonly TemplatePort[],
  module: string,
): string[] {
  const problems: string[] = [];
  const byName = new Map(declared.map((p) => [p.name, p]));
  for (const want of expected) {
    const got = byName.get(want.name);
    if (!got) {
      if (!want.optional) problems.push(`Module ${module} has no port ${want.name}.`);
      continue;
    }
    if (got.direction && got.direction !== want.direction) {
      problems.push(
        `Port ${want.name} of ${module} is ${got.direction}; the template's is ${want.direction}.`,
      );
    }
    if (got.width !== undefined && got.width !== want.width) {
      problems.push(
        `Port ${want.name} of ${module} is ${got.width} bits wide; the template's is ${want.width}.`,
      );
    }
  }
  const known = new Set(expected.map((p) => p.name));
  for (const p of declared) {
    if (!known.has(p.name)) {
      problems.push(
        `Module ${module} has port ${p.name}, which is not in Tiny Tapeout's fixed port list.`,
      );
    }
  }
  return problems;
}
