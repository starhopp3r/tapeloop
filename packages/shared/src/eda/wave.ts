/**
 * tt_wave: reads a VCD waveform dump so the agent can look at signals over time (ADR 0004,
 * Amendments). The format is IEEE 1364's Value Change Dump: `$var` declarations inside `$scope`s,
 * then `#<time>` stamps and value changes (`0!`, `b1010 "`, `r1.5 #`).
 *
 * The templates' testbenches dump FST (`$dumpfile("tb.fst")` with `FST ?= -fst`), a binary format
 * TapeLoop does not read; `tt_test` with `waves: "vcd"` makes the simulator write VCD instead.
 */

export interface WaveSignal {
  /** The VCD identifier code; several names may share one. */
  id: string;
  /** Full hierarchical name: tb.user_project.counter. */
  name: string;
  width: number;
}

export interface Change {
  time: number;
  value: string;
}

export interface Wave {
  /** "1ps", "1 ns" and the like, as the dump states it. */
  timescale: string;
  /** The timescale in seconds per unit. */
  unitSeconds: number;
  signals: WaveSignal[];
  /** Value changes per identifier code, in time order. */
  changes: Map<string, Change[]>;
  /** The last time stamp in the dump. */
  end: number;
}

export class WaveError extends Error {}

const UNITS: Record<string, number> = { s: 1, ms: 1e-3, us: 1e-6, ns: 1e-9, ps: 1e-12, fs: 1e-15 };

/** Whether the text looks like a VCD file rather than a binary dump. */
export function looksLikeVcd(head: string): boolean {
  return /^\s*\$/.test(head);
}

/** Parses a VCD. `keep` limits which signals' changes are stored (all when omitted). */
export function parseVcd(text: string, keep?: (name: string) => boolean): Wave {
  if (!looksLikeVcd(text.slice(0, 64))) {
    throw new WaveError("This is not a VCD file (an FST dump is binary).");
  }
  const tokens = text.split(/\s+/);
  const signals: WaveSignal[] = [];
  const scope: string[] = [];
  let timescale = "1s";
  let i = 0;
  const until = (end = "$end"): string[] => {
    const out: string[] = [];
    while (i < tokens.length && tokens[i] !== end) out.push(tokens[i++] as string);
    i++;
    return out;
  };
  // Header.
  while (i < tokens.length) {
    const t = tokens[i++] as string;
    if (t === "$enddefinitions") {
      until();
      break;
    }
    if (t === "$scope") {
      const parts = until();
      scope.push(parts[1] ?? "?");
    } else if (t === "$upscope") {
      until();
      scope.pop();
    } else if (t === "$timescale") {
      timescale = until().join("");
    } else if (t === "$var") {
      // $var <type> <size> <id> <reference> [<bit range>] $end
      const parts = until();
      const width = Number(parts[1]);
      const id = parts[2] as string;
      const ref = parts[3] as string;
      signals.push({
        id,
        name: [...scope, ref].join("."),
        width: Number.isFinite(width) ? width : 1,
      });
    } else if (t.startsWith("$")) {
      until();
    }
  }
  const m = /^(\d+)\s*(s|ms|us|ns|ps|fs)$/.exec(timescale);
  const unitSeconds = m ? Number(m[1]) * (UNITS[m[2] as string] as number) : 1;
  const kept = new Set(signals.filter((s) => !keep || keep(s.name)).map((s) => s.id));
  const changes = new Map<string, Change[]>();
  const width = new Map(signals.map((s) => [s.id, s.width]));
  const push = (id: string, value: string, time: number) => {
    if (!kept.has(id)) return;
    const list = changes.get(id) ?? [];
    changes.set(id, list);
    const w = width.get(id) ?? 1;
    list.push({ time, value: w > 1 ? extend(value, w) : value });
  };
  // Value changes.
  let time = 0;
  while (i < tokens.length) {
    const t = tokens[i++] as string;
    if (t === "") continue;
    const c = t[0] as string;
    if (c === "#") time = Number(t.slice(1));
    else if (c === "$") {
      // $dumpvars, $dumpall, $dumpon, $dumpoff hold changes until $end; the markers are skipped.
      if (t === "$comment") until();
    } else if (c === "b" || c === "B" || c === "r" || c === "R") {
      const id = tokens[i++] as string;
      push(id, c === "r" || c === "R" ? `r${t.slice(1)}` : t.slice(1).toLowerCase(), time);
    } else if ("01xzXZ".includes(c)) {
      push(t.slice(1), c.toLowerCase(), time);
    }
  }
  return { timescale, unitSeconds, signals, changes, end: time };
}

/** A vector's value at full width: VCD drops leading zeros, and extends x or z from the left. */
function extend(bits: string, width: number): string {
  if (bits.length >= width || bits.startsWith("r")) return bits;
  const fill = bits[0] === "x" || bits[0] === "z" ? bits[0] : "0";
  return fill.repeat(width - bits.length) + bits;
}

/** A value for people: hex with the decimal for known vectors, the bits when any is x or z. */
export function showValue(value: string, width: number): string {
  if (width <= 1 || value.startsWith("r") || !/^[01]+$/.test(value)) return value;
  const n = BigInt(`0b${value}`);
  return `${width}'h${n.toString(16)} (${n.toString(10)})`;
}

/** Matches a pattern: `*` is any text; without `*`, the full name or a name ending in `.pattern`. */
export function nameMatcher(patterns: readonly string[]): (name: string) => boolean {
  const res = patterns.map((p) =>
    p.includes("*")
      ? new RegExp(
          `^${p
            .split("*")
            .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
            .join(".*")}$`,
        )
      : undefined,
  );
  return (name) =>
    patterns.some((p, k) => {
      const re = res[k];
      return re ? re.test(name) : name === p || name.endsWith(`.${p}`);
    });
}

/** Parses a time: a number in the dump's units, or a number with s, ms, us, ns, ps or fs. */
export function parseTime(
  text: string | number | undefined,
  unitSeconds: number,
): number | undefined {
  if (text === undefined || text === "") return undefined;
  if (typeof text === "number") return text;
  const m = /^\s*(\d+(?:\.\d+)?|\.\d+)\s*(s|ms|us|ns|ps|fs)?\s*$/.exec(text);
  if (!m)
    throw new WaveError(`Cannot read the time "${text}": give a number, or one with ns, us, ps…`);
  const n = Number(m[1]);
  if (!Number.isFinite(n))
    throw new WaveError(`Cannot read the time "${text}": give a number, or one with ns, us, ps…`);
  return m[2] ? Math.round((n * (UNITS[m[2]] as number)) / unitSeconds) : n;
}

function valueAt(list: readonly Change[], time: number): string | undefined {
  let v: string | undefined;
  for (const c of list) {
    if (c.time > time) break;
    v = c.value;
  }
  return v;
}

export interface WaveQuery {
  signals: readonly string[];
  from?: number;
  to?: number;
  /** Rows at most. */
  limit?: number;
}

export interface WaveTable {
  timescale: string;
  matched: WaveSignal[];
  /** Each signal's value at `from`, then every change in the window. */
  rows: { time: number; name: string; value: string }[];
  /** Rows left out by the limit. */
  dropped: number;
  end: number;
}

/** The changes of the matched signals in a time window, as rows. */
export function waveTable(wave: Wave, q: WaveQuery): WaveTable {
  const match = nameMatcher(q.signals);
  const matched = wave.signals.filter((s) => match(s.name));
  const from = q.from ?? 0;
  const to = q.to ?? wave.end;
  const rows: WaveTable["rows"] = [];
  for (const s of matched) {
    const list = wave.changes.get(s.id) ?? [];
    const start = valueAt(list, from);
    if (start !== undefined)
      rows.push({ time: from, name: s.name, value: showValue(start, s.width) });
    for (const c of list) {
      if (c.time > from && c.time <= to) {
        rows.push({ time: c.time, name: s.name, value: showValue(c.value, s.width) });
      }
    }
  }
  rows.sort((a, b) => a.time - b.time || a.name.localeCompare(b.name));
  const limit = Math.max(1, Math.floor(q.limit ?? 200));
  return {
    timescale: wave.timescale,
    matched,
    rows: rows.slice(0, limit),
    dropped: Math.max(0, rows.length - limit),
    end: wave.end,
  };
}

export interface Divergence {
  name: string;
  time: number;
  /** The value in the first dump and in the second. */
  a: string;
  b: string;
}

/**
 * Where two dumps of the same testbench first differ, per signal both have (by name): for an RTL
 * run against a gate-level run. Times are compared in each dump's own units converted to the
 * first's.
 */
export function firstDivergences(a: Wave, b: Wave, q: WaveQuery): Divergence[] {
  const match = nameMatcher(q.signals);
  const scale = b.unitSeconds / a.unitSeconds;
  const out: Divergence[] = [];
  const from = q.from ?? 0;
  const to = q.to ?? Math.max(a.end, Math.round(b.end * scale));
  for (const sa of a.signals.filter((s) => match(s.name))) {
    const sb = b.signals.find((s) => s.name === sa.name);
    if (!sb) continue;
    const la = a.changes.get(sa.id) ?? [];
    const lb = (b.changes.get(sb.id) ?? []).map((c) => ({
      ...c,
      time: Math.round(c.time * scale),
    }));
    const times = [...new Set([from, ...la.map((c) => c.time), ...lb.map((c) => c.time)])]
      .filter((t) => t >= from && t <= to)
      .sort((x, y) => x - y);
    for (const t of times) {
      const va = valueAt(la, t);
      const vb = valueAt(lb, t);
      if (va !== vb) {
        out.push({
          name: sa.name,
          time: t,
          a: va === undefined ? "(none)" : showValue(va, sa.width),
          b: vb === undefined ? "(none)" : showValue(vb, sb.width),
        });
        break;
      }
    }
  }
  return out.sort((x, y) => x.time - y.time || x.name.localeCompare(y.name));
}
