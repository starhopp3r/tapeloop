/**
 * The guard's view of a change made with the edit or write tool, whose new content is known. Rules
 * with `keys` or a content `check` then decide on what actually changed: a clock period edit in
 * src/config.json goes through, a change to a key the template marks "DO NOT CHANGE" asks; a Magic
 * edit that leaves every pin where it was goes through, one that moves a pin asks.
 */
import {
  type Finding,
  type GuardContext,
  mainProjectFindings,
  placeOf,
  READ_ONLY_REASON,
  ruleFindings,
} from "./targets.js";

/** Applies the edit tool's replacements, or undefined when one does not apply. */
export function applyEdits(
  text: string,
  edits: readonly { oldText: string; newText: string }[],
): string | undefined {
  let out = text;
  for (const e of edits) {
    const at = out.indexOf(e.oldText);
    if (at < 0 || e.oldText === "") return undefined;
    out = out.slice(0, at) + e.newText + out.slice(at + e.oldText.length);
  }
  return out;
}

/** The keys of a JSON object whose values differ; every key when either side does not parse. */
function changedKeys(
  oldText: string | undefined,
  newText: string,
  keys: readonly string[],
): string[] {
  const obj = (v: unknown): Record<string, unknown> | undefined =>
    v !== null && typeof v === "object" && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : undefined;
  let before: Record<string, unknown> = {};
  let after: Record<string, unknown> | undefined;
  try {
    after = obj(JSON.parse(newText));
  } catch {
    return [...keys];
  }
  if (!after) return [...keys];
  if (oldText !== undefined) {
    try {
      before = obj(JSON.parse(oldText)) ?? {};
    } catch {
      before = {};
    }
  }
  return keys.filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
}

interface MagRect {
  layer: string;
  rect: string;
}

/** A Magic file's sections: `<< layer >>` followed by `rect x1 y1 x2 y2` lines. */
function magSections(text: string): {
  rects: MagRect[];
  labels: { line: string; port: boolean; layer: string; rect: string; name: string }[];
} {
  const rects: MagRect[] = [];
  const labels: { line: string; port: boolean; layer: string; rect: string; name: string }[] = [];
  let section = "";
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] as string).trim();
    const sec = /^<<\s*(.+?)\s*>>$/.exec(line);
    if (sec) {
      section = sec[1] as string;
      continue;
    }
    if (line.startsWith("rect ") && section !== "labels" && section !== "checkpaint") {
      rects.push({ layer: section, rect: line.slice(5).trim() });
    }
    // flabel <layer> <sticky> x1 y1 x2 y2 <rot> <font> <size> <rot> <ox> <oy> <text>
    // rlabel <layer> x1 y1 x2 y2 <pos> <text>
    const fl = /^flabel\s+(\S+)\s+\S+\s+(-?\d+\s+-?\d+\s+-?\d+\s+-?\d+)\s+.*\s(\S+)$/.exec(line);
    const rl = /^rlabel\s+(\S+)\s+(-?\d+\s+-?\d+\s+-?\d+\s+-?\d+)\s+\d+\s+(\S+)$/.exec(line);
    const m = fl ?? rl;
    if (m) {
      const port = /^port\s/.test((lines[i + 1] ?? "").trim());
      labels.push({
        line,
        port,
        layer: m[1] as string,
        rect: (m[2] as string).replace(/\s+/g, " "),
        name: m[3] as string,
      });
    }
  }
  return { rects, labels };
}

const POWER = new Set(["VGND", "VDPWR", "VAPWR"]);

function inside(inner: string, outer: string): boolean {
  const [a, b, c, d] = inner.split(/\s+/).map(Number) as [number, number, number, number];
  const [e, f, g, h] = outer.split(/\s+/).map(Number) as [number, number, number, number];
  return a >= e && b >= f && c <= g && d <= h;
}

/**
 * Each pin's geometry: its port label's layer and rectangle, and for the power pins the metal 4
 * rectangles under the label (the stripe).
 */
export function magPinGeometry(text: string): Map<string, string> {
  const { rects, labels } = magSections(text);
  const out = new Map<string, string>();
  for (const l of labels) {
    if (!l.port) continue;
    let geo = `${l.layer} ${l.rect}`;
    if (POWER.has(l.name)) {
      const stripes = rects
        .filter((r) => /^(metal4|met4|m4)$/.test(r.layer) && inside(l.rect, r.rect))
        .map((r) => r.rect)
        .sort();
      geo += ` | ${stripes.join(" ; ")}`;
    }
    out.set(l.name, geo);
  }
  return out;
}

/** Pins added, removed, moved or resized between two versions of a Magic cell. */
export function movedPins(oldText: string | undefined, newText: string): string[] {
  if (oldText === undefined) return [];
  const before = magPinGeometry(oldText);
  const after = magPinGeometry(newText);
  const names = new Set([...before.keys(), ...after.keys()]);
  return [...names].filter((n) => before.get(n) !== after.get(n)).sort();
}

const METAL5 = /^(metal5|met5|m5|via4|m5contact|mimcap2|mimcap2contact)$/;

/** How many shapes and labels a Magic cell has on metal 5, via 4 and the layers built on them. */
export function metal5Shapes(text: string): number {
  const { rects, labels } = magSections(text);
  return (
    rects.filter((r) => METAL5.test(r.layer)).length +
    labels.filter((l) => METAL5.test(l.layer)).length
  );
}

/**
 * Findings for writing `newText` to `path` (absolute) with the edit or write tool. `oldText` is the
 * file's content before, when it exists. `newText` undefined means the content is unknown (an edit
 * that does not apply), which counts like a shell write.
 */
export function fileChangeFindings(
  ctx: GuardContext,
  path: string,
  oldText: string | undefined,
  newText: string | undefined,
): Finding[] {
  const place = placeOf(ctx, path, "write");
  if (place.kind === "outside") {
    return [
      {
        id: "write-outside",
        decision: "ask",
        reason: `This ${oldText === undefined ? "creates a file" : "overwrites a file"} outside the project and TapeLoop's tool directory.`,
        detail: place.path,
      },
    ];
  }
  if (place.kind === "main") return mainProjectFindings(ctx, place.rel, "write", place.rel);
  if (place.kind !== "project") return [];
  if (ctx.readOnly) {
    return [{ id: "read-only", decision: "block", reason: READ_ONLY_REASON, detail: place.rel }];
  }
  const findings = ruleFindings(ctx, place.rel, "write", { shell: newText === undefined });
  return findings.flatMap((f) => {
    const rule = ctx.rules.find((r) => r.id === f.id);
    if (!rule || newText === undefined) return [f];
    if (rule.keys) {
      const keys = changedKeys(oldText, newText, [...rule.keys, ...(rule.formerKeys ?? [])]);
      return keys.length > 0 ? [{ ...f, detail: `${f.detail}: ${keys.join(", ")}` }] : [];
    }
    if (rule.check === "mag-pins") {
      const pins = movedPins(oldText, newText);
      return pins.length > 0 ? [{ ...f, detail: `${f.detail}: ${pins.join(", ")}` }] : [];
    }
    if (rule.check === "mag-metal5") {
      const added = metal5Shapes(newText) - (oldText === undefined ? 0 : metal5Shapes(oldText));
      return added > 0
        ? [
            {
              ...f,
              detail: `${f.detail}: ${added} new shape${added === 1 ? "" : "s"} on metal 5 or via 4`,
            },
          ]
        : [];
    }
    return [f];
  });
}
