/**
 * The edits art makes to existing project files, and their exact undoing (ADR 0013).
 *
 * Each edit inserts whole lines (or, inside an existing list or object, one entry) and records the
 * exact text it inserted, so removing the art takes out that text and nothing else: a file nobody
 * touched in between comes back byte for byte. An edit that cannot be placed with certainty is not
 * guessed: it becomes "manual", with the lines and where they go, for the person to add.
 *
 * - src/config.json: a MACROS entry for the art (the guide's step 2) and the art cell in
 *   IGNORE_DISCONNECTED_MODULES (owner's decision: add to the list if it exists, never replace it).
 *   The template's file repeats the "//" key as comments, so it is edited as text with a small JSON
 *   scanner, never parsed and written back.
 * - the Verilog file that declares the top module: the blackbox module before the top module, and
 *   one instance before its endmodule (the guide's step 3).
 * - test/Makefile: one line after the gate-level netlist's, naming the blackbox file.
 * - analog: one `use` block in the top cell's .mag.
 */
import { stripVerilog } from "../project/verilog.js";

/** One insertion, as recorded in project.json. */
export interface Insertion {
  /** Project-relative path. */
  path: string;
  /** The exact text inserted. */
  text: string;
}

export interface ManualEdit {
  path: string;
  /** What to add, as it should appear. */
  lines: string;
  /** Where, in plain words. */
  where: string;
  why: string;
}

export type EditResult =
  | { ok: true; after: string; insertions: Insertion[] }
  | { ok: false; manual: ManualEdit };

// ---- a JSON scanner that keeps positions -----------------------------------------------------

interface Member {
  key: string;
  /** Offset of the key's opening quote. */
  keyStart: number;
  valueStart: number;
  /** Offset just after the value. */
  valueEnd: number;
}

interface Scan {
  /** Offsets of the root object's braces. */
  open: number;
  close: number;
  members: Member[];
}

function skipWs(t: string, i: number): number {
  while (i < t.length && /\s/.test(t[i] as string)) i++;
  return i;
}

function skipString(t: string, i: number): number {
  i++;
  while (i < t.length && t[i] !== '"') {
    if (t[i] === "\\") i++;
    i++;
  }
  if (i >= t.length) throw new Error("unterminated string");
  return i + 1;
}

function skipValue(t: string, i: number): number {
  const c = t[i];
  if (c === '"') return skipString(t, i);
  if (c === "{" || c === "[") {
    const close = c === "{" ? "}" : "]";
    i++;
    for (;;) {
      i = skipWs(t, i);
      if (t[i] === close) return i + 1;
      if (c === "{") {
        if (t[i] !== '"') throw new Error(`expected a key at ${i}`);
        i = skipWs(t, skipString(t, i));
        if (t[i] !== ":") throw new Error(`expected ":" at ${i}`);
        i = skipWs(t, i + 1);
      }
      i = skipWs(t, skipValue(t, i));
      if (t[i] === ",") i++;
      else if (t[i] !== close) throw new Error(`expected "," or "${close}" at ${i}`);
    }
  }
  const m = /^(?:-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/.exec(t.slice(i, i + 40));
  if (!m) throw new Error(`unexpected "${c}" at ${i}`);
  return i + m[0].length;
}

/** The members of a JSON object starting at `open`. */
function scanObject(t: string, open: number): Scan {
  if (t[open] !== "{") throw new Error("not an object");
  const members: Member[] = [];
  let i = open + 1;
  for (;;) {
    i = skipWs(t, i);
    if (t[i] === "}") return { open, close: i, members };
    if (t[i] !== '"') throw new Error(`expected a key at ${i}`);
    const keyStart = i;
    const keyEnd = skipString(t, i);
    const key = JSON.parse(t.slice(keyStart, keyEnd)) as string;
    i = skipWs(t, keyEnd);
    if (t[i] !== ":") throw new Error(`expected ":" at ${i}`);
    const valueStart = skipWs(t, i + 1);
    const valueEnd = skipValue(t, valueStart);
    members.push({ key, keyStart, valueStart, valueEnd });
    i = skipWs(t, valueEnd);
    if (t[i] === ",") i++;
    else if (t[i] !== "}") throw new Error(`expected "," or "}" at ${i}`);
  }
}

export function scanJsonRoot(t: string): Scan {
  const open = skipWs(t, 0);
  const s = scanObject(t, open);
  if (skipWs(t, s.close + 1) !== t.length) throw new Error("text after the JSON object");
  return s;
}

const lineStart = (t: string, i: number) => t.lastIndexOf("\n", i - 1) + 1;

// ---- config.json -----------------------------------------------------------------------------

export interface MacroPlacement {
  cell: string;
  instance: string;
  /** "dir::../macros/<cell>.gds" and .lef. */
  gds: string;
  lef: string;
  /** µm, as written. */
  x: number;
  y: number;
}

export const fmtUm = (v: number) => String(Math.round(v * 1000) / 1000);

function macroEntry(p: MacroPlacement, indent: string): string {
  const i = indent;
  return [
    `${i}"${p.cell}": {`,
    `${i}  "instances": {`,
    `${i}    "${p.instance}": {`,
    `${i}      "location": [${fmtUm(p.x)}, ${fmtUm(p.y)}],`,
    `${i}      "orientation": "N"`,
    `${i}    }`,
    `${i}  },`,
    `${i}  "gds": ["${p.gds}"],`,
    `${i}  "lef": ["${p.lef}"]`,
    `${i}}`,
  ].join("\n");
}

/** The marker comment TapeLoop's config block starts with. */
export const CONFIG_NOTE =
  '"//": "Silicon art, added by TapeLoop\'s /chip-art: the art\'s macro, and its cell named in IGNORE_DISCONNECTED_MODULES (it has no power pins).",';

/**
 * Adds the art to src/config.json: a MACROS entry and the cell in IGNORE_DISCONNECTED_MODULES,
 * each into the existing key when there is one, else as new keys before the template's
 * "DO NOT CHANGE ANYTHING BELOW THIS POINT" banner (or after the opening brace).
 */
export function addToConfig(text: string, path: string, p: MacroPlacement): EditResult {
  const manual = (why: string): EditResult => ({
    ok: false,
    manual: {
      path,
      lines: [
        '"MACROS": {',
        macroEntry(p, "  "),
        "},",
        `"IGNORE_DISCONNECTED_MODULES": ["${p.cell}"],`,
      ].join("\n"),
      where:
        "inside the JSON object, merging with MACROS and IGNORE_DISCONNECTED_MODULES if they are already there",
      why,
    },
  });
  let scan: Scan;
  try {
    scan = scanJsonRoot(text);
  } catch (e) {
    return manual(
      `it is not a JSON object TapeLoop can read (${e instanceof Error ? e.message : e})`,
    );
  }
  const find = (k: string) => scan.members.filter((m) => m.key === k);
  const macros = find("MACROS");
  const ignore = find("IGNORE_DISCONNECTED_MODULES");
  if (macros.length > 1 || ignore.length > 1)
    return manual("MACROS or IGNORE_DISCONNECTED_MODULES appears twice");
  const inserts: { at: number; text: string }[] = [];
  const newKeys: string[] = [];

  const m = macros[0];
  if (m) {
    if (text[m.valueStart] !== "{") return manual("MACROS is not an object");
    let inner: Scan;
    try {
      inner = scanObject(text, m.valueStart);
    } catch {
      return manual("MACROS cannot be read");
    }
    if (inner.members.some((x) => x.key === p.cell))
      return manual(`MACROS already has an entry named ${p.cell}`);
    const first = inner.members[0];
    if (first) {
      const ls = lineStart(text, first.keyStart);
      const indent = text.slice(ls, first.keyStart);
      if (!/^\s*$/.test(indent)) return manual("MACROS's first entry does not start its own line");
      inserts.push({ at: ls, text: `${macroEntry(p, indent)},\n` });
    } else {
      // An empty object: put the entry inside it on lines of its own.
      const ls = lineStart(text, m.keyStart);
      const indent = text.slice(ls, m.keyStart);
      inserts.push({ at: m.valueStart + 1, text: `\n${macroEntry(p, `${indent}  `)}\n${indent}` });
    }
  } else newKeys.push(`"MACROS": {\n${macroEntry(p, "    ")}\n  },`);

  const g = ignore[0];
  if (g) {
    if (text[g.valueStart] !== "[") return manual("IGNORE_DISCONNECTED_MODULES is not a list");
    const inside = text.slice(g.valueStart + 1, g.valueEnd - 1);
    const escapedCell = p.cell.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`"${escapedCell}"`).test(inside))
      return manual(`IGNORE_DISCONNECTED_MODULES already names ${p.cell}`);
    const empty = inside.trim() === "";
    inserts.push({ at: g.valueStart + 1, text: empty ? `"${p.cell}"` : `"${p.cell}", ` });
  } else newKeys.push(`"IGNORE_DISCONNECTED_MODULES": ["${p.cell}"],`);

  if (newKeys.length > 0) {
    const banner = scan.members.find(
      (x) =>
        x.key === "//" && /DO NOT CHANGE ANYTHING BELOW/.test(text.slice(x.valueStart, x.valueEnd)),
    );
    // The banner is "!!!!" / "DO NOT CHANGE …" / "!!!!": the block goes before its first line.
    let at: number;
    let indent = "  ";
    if (banner) {
      const idx = scan.members.indexOf(banner);
      const before = scan.members[idx - 1];
      const start =
        before &&
        before.key === "//" &&
        /^"!+"$/.test(text.slice(before.valueStart, before.valueEnd))
          ? before
          : banner;
      at = lineStart(text, start.keyStart);
      indent = text.slice(at, start.keyStart);
      if (!/^\s*$/.test(indent)) return manual("the template's banner does not start its own line");
    } else {
      const firstLine = text.indexOf("\n", scan.open);
      if (firstLine < 0 || scan.members.length === 0)
        return manual("the file is not laid out one key a line");
      at = firstLine + 1;
      const fm = scan.members[0] as Member;
      indent = text.slice(lineStart(text, fm.keyStart), fm.keyStart);
    }
    const block = [CONFIG_NOTE, ...newKeys]
      .join("\n")
      .split("\n")
      .map((l) => (l === "" ? l : `${indent}${l.replace(/^ {2}/, "")}`))
      .join("\n");
    // Lines inside the new MACROS block were written for a two-space indent; re-indented above.
    inserts.push({ at, text: `${block}\n\n` });
  }

  inserts.sort((a, b) => b.at - a.at);
  let after = text;
  for (const ins of inserts) after = after.slice(0, ins.at) + ins.text + after.slice(ins.at);
  try {
    scanJsonRoot(after);
  } catch (e) {
    return manual(`the edit would not leave valid JSON (${e instanceof Error ? e.message : e})`);
  }
  return {
    ok: true,
    after,
    insertions: inserts.sort((a, b) => a.at - b.at).map((i) => ({ path, text: i.text })),
  };
}

// ---- Verilog ---------------------------------------------------------------------------------

export function blackboxLines(cell: string): string {
  return [
    "// Silicon art, added by TapeLoop's /chip-art: the art's macro, which has no logic.",
    "(* blackbox *) (* keep *)",
    `module ${cell} ();`,
    "endmodule",
    "",
    "",
  ].join("\n");
}

export function instanceLines(cell: string, instance: string, indent = "  "): string {
  return [
    "",
    `${indent}// Silicon art, added by TapeLoop's /chip-art.`,
    `${indent}(* keep *)`,
    `${indent}${cell} ${instance} ();`,
    "",
  ].join("\n");
}

/**
 * Adds the blackbox module before the top module and the instance before its endmodule. Only when
 * the file declares the top module once, its `module` keyword starts its line (after attributes),
 * its `endmodule` stands alone on its line, and no module of the art's name exists.
 */
export function addToVerilog(
  text: string,
  path: string,
  top: string,
  cell: string,
  instance: string,
): EditResult {
  const manual = (why: string): EditResult => ({
    ok: false,
    manual: {
      path,
      lines: `${blackboxLines(cell).trimEnd()}\n\n…inside module ${top}, before its endmodule:\n${instanceLines(cell, instance).trim()}`,
      where: `the module before module ${top}; the instance inside ${top}, just before its endmodule`,
      why,
    },
  });
  const lines = text.split("\n");
  const stripped = stripVerilog(text).split("\n");
  if (stripped.length !== lines.length) return manual("its lines could not be matched");
  const declares = (re: RegExp) => stripped.flatMap((l, i) => (re.test(l) ? [i] : []));
  const esc = (s: string) => s.replace(/[$]/g, "\\$");
  if (declares(new RegExp(`\\b(?:module|macromodule)\\s+${esc(cell)}\\b`)).length > 0)
    return manual(`it already declares a module named ${cell}`);
  const tops = declares(new RegExp(`\\b(?:module|macromodule)\\s+${esc(top)}\\b`));
  if (tops.length !== 1)
    return manual(
      tops.length === 0
        ? `it does not declare module ${top}`
        : `it declares module ${top} more than once`,
    );
  const t = tops[0] as number;
  if (!/^\s*(?:\(\*[^*]*\*\)\s*)*(?:module|macromodule)\s/.test(stripped[t] as string))
    return manual(`the line declaring ${top} has other code before "module"`);
  let end = -1;
  for (let i = t; i < stripped.length; i++) {
    const s = stripped[i] as string;
    if (i > t && /\b(?:module|macromodule)\b/.test(s))
      return manual(`another module starts inside ${top}`);
    if (/\bendmodule\b/.test(s)) {
      end = i;
      break;
    }
  }
  if (end < 0) return manual(`module ${top} has no endmodule`);
  if (!/^\s*endmodule\s*(?::\s*[A-Za-z_][\w$]*\s*)?$/.test(stripped[end] as string))
    return manual("its endmodule shares a line with other code");
  // The instance's indent follows the module body's first indented line, else two spaces.
  const body = lines.slice(t + 1, end).find((l) => /^\s+\S/.test(l));
  const indent = body ? (/^\s+/.exec(body)?.[0] ?? "  ") : "  ";
  const before = lines.slice(0, t).join("\n");
  const head = t > 0 ? `${before}\n` : "";
  const inst = instanceLines(cell, instance, indent);
  const bb = blackboxLines(cell);
  const after = `${head}${bb}${lines.slice(t, end).join("\n")}\n${inst}${lines.slice(end).join("\n")}`;
  return {
    ok: true,
    after,
    insertions: [
      { path, text: bb },
      { path, text: inst },
    ],
  };
}

// ---- test/Makefile ---------------------------------------------------------------------------

const NETLIST_LINE = /^VERILOG_SOURCES \+= \$\(PWD\)\/gate_level_netlist\.v[ \t]*\r?$/;

export function makefileLine(cell: string): string {
  return `VERILOG_SOURCES += $(PWD)/${cell}_blackbox.v`;
}

/** One line after the gate-level netlist's, when that line appears exactly once. */
export function addToMakefile(text: string, path: string, cell: string): EditResult {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split("\n");
  const at = lines.flatMap((l, i) => (NETLIST_LINE.test(l) ? [i] : []));
  const want = makefileLine(cell);
  if (lines.some((l) => l.replace(/\r$/, "") === want))
    return {
      ok: false,
      manual: {
        path,
        lines: want,
        where: "already there",
        why: "the line is already in the Makefile",
      },
    };
  if (at.length !== 1)
    return {
      ok: false,
      manual: {
        path,
        lines: want,
        where: "in the gate-level part (GATES=yes), after the line that adds gate_level_netlist.v",
        why:
          at.length === 0
            ? "it has no line `VERILOG_SOURCES += $(PWD)/gate_level_netlist.v`"
            : "the gate-level netlist line appears more than once",
      },
    };
  const i = (at[0] as number) + 1;
  const lineEnd = lines.slice(0, i).join("\n").length;
  const hasNewline = lineEnd < text.length && text[lineEnd] === "\n";
  const offset = hasNewline ? lineEnd + 1 : lineEnd;
  const ins = hasNewline ? `${want}${eol}` : `${eol}${want}`;
  return {
    ok: true,
    after: text.slice(0, offset) + ins + text.slice(offset),
    insertions: [{ path, text: ins }],
  };
}

// ---- analog: the top cell's use block --------------------------------------------------------

/** A Magic file's internal unit in nm: 10 (lambda 0.01 µm in sky130A) or 5 with `magscale 1 2`. */
export function magUnitNm(text: string): number {
  const m = /^magscale\s+(\d+)\s+(\d+)\s*$/m.exec(text);
  if (!m) return 10;
  return (10 * Number(m[1])) / Number(m[2]);
}

export function useBlock(
  cell: string,
  instance: string,
  timestamp: number,
  xU: number,
  yU: number,
  bbox: [number, number, number, number],
): string {
  return [
    `use ${cell}  ${instance}`,
    `timestamp ${timestamp}`,
    `transform 1 0 ${xU} 0 1 ${yU}`,
    `box ${bbox.join(" ")}`,
    "",
  ].join("\n");
}

/** Adds the use block before the labels (or properties, or the end) of a Magic cell. */
export function addToMag(text: string, path: string, block: string, cell: string): EditResult {
  const manual = (why: string): EditResult => ({
    ok: false,
    manual: { path, lines: block, where: "before the `<< labels >>` line", why },
  });
  if (!/^magic\s*\r?$/m.test(text.split("\n")[0] ?? ""))
    return manual("it does not start with Magic's header");
  if (new RegExp(`^use\\s+${cell.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s`, "m").test(text))
    return manual(`it already uses ${cell}`);
  const lines = text.split("\n");
  const at = ["<< labels >>", "<< properties >>", "<< end >>"]
    .map((m) => lines.findIndex((l) => l.replace(/\r$/, "") === m))
    .find((i) => i >= 0);
  if (at === undefined)
    return manual("it has no `<< labels >>`, `<< properties >>` or `<< end >>` line");
  const offset = at === 0 ? 0 : lines.slice(0, at).join("\n").length + 1;
  return {
    ok: true,
    after: text.slice(0, offset) + block + text.slice(offset),
    insertions: [{ path, text: block }],
  };
}

// ---- undoing ---------------------------------------------------------------------------------

/**
 * Removes recorded insertions from a file's text. Each must still be there exactly once; otherwise
 * nothing is removed and the reason is given.
 */
export function removeInsertions(
  text: string,
  inserted: readonly Insertion[],
): { ok: true; after: string } | { ok: false; why: string } {
  let after = text;
  // Remove longer insertions first so an enclosing block (like a MACROS entry) is stripped before
  // a shorter token (like a bare `"<cell>"` in IGNORE_DISCONNECTED_MODULES) that appears inside it.
  const ordered = [...inserted].sort((a, b) => b.text.length - a.text.length);
  for (const ins of ordered) {
    const first = after.indexOf(ins.text);
    if (first < 0)
      return {
        ok: false,
        why: `the text TapeLoop added is no longer there as it wrote it:\n${ins.text.trim()}`,
      };
    if (after.indexOf(ins.text, first + 1) >= 0)
      return {
        ok: false,
        why: `the text TapeLoop added appears more than once:\n${ins.text.trim()}`,
      };
    after = after.slice(0, first) + after.slice(first + ins.text.length);
  }
  return { ok: true, after };
}
