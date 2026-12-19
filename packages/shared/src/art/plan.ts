/**
 * What applying or removing art changes, shown before anything is written (ADR 0013): the files to
 * create (or replace, or delete) and the edits to existing files as a diff. One confirmation; then
 * exactly that is written. Nothing is written when the art is not legal (the caller checks).
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { writeFileAtomic } from "../project/manifest.js";
import type { ArtShapes, NmBox } from "./convert.js";
import {
  addToConfig,
  addToMag,
  addToMakefile,
  addToVerilog,
  type EditResult,
  type Insertion,
  type ManualEdit,
  magUnitNm,
  removeInsertions,
  useBlock,
} from "./edits.js";
import {
  ART_INSTANCE,
  artGds,
  artLef,
  artMag,
  blackboxVerilog,
  MACRO_DIR,
  MAG_LAYER,
  magTimestamp,
} from "./output.js";
import type { ArtPdk } from "./rules.js";
import type { AppliedArt, ArtSettings } from "./settings.js";

export interface ArtTarget {
  root: string;
  kind: "digital" | "analog";
  top: string;
  pdk: ArtPdk;
  /** The PDK's name (Magic's tech for analog). */
  pdkName: string;
  /** Digital: the Verilog file declaring the top module, project-relative. */
  verilog?: string;
  /** Analog: the top cell's .mag, project-relative. */
  mag?: string;
}

export interface PlannedFile {
  path: string;
  data: Buffer;
  /** "new", "replace" (TapeLoop's own file, changed) or "same". */
  change: "new" | "replace" | "same";
  summary: string;
}

export interface PlannedEdit {
  path: string;
  before: string;
  after: string;
}

export interface ArtPlan {
  files: PlannedFile[];
  deletes: { path: string; summary: string }[];
  edits: PlannedEdit[];
  /** The text inserted into existing files, as it will be recorded. */
  insertions: Insertion[];
  manual: ManualEdit[];
  /** Why the plan cannot be applied; empty when it can. */
  problems: string[];
}

export const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

function read(root: string, rel: string): string | undefined {
  const p = join(root, rel);
  return existsSync(p) ? readFileSync(p, "utf8") : undefined;
}

const kb = (n: number) => (n < 1024 ? `${n} bytes` : `${(n / 1024).toFixed(1)} KB`);

/** The art's files and edits for these settings and shapes. */
export function planApply(
  target: ArtTarget,
  settings: ArtSettings,
  shapes: ArtShapes,
  keepouts: readonly NmBox[],
  options: { imageCopy?: { from: string; to: string }; previous?: AppliedArt } = {},
): ArtPlan {
  const plan: ArtPlan = {
    files: [],
    deletes: [],
    edits: [],
    insertions: [],
    manual: [],
    problems: [],
  };
  const cell = settings.cell;
  const instance = settings.instance || ART_INSTANCE;
  const prev = options.previous;
  const add = (path: string, data: Buffer, summary: string) => {
    const old = existsSync(join(target.root, path))
      ? readFileSync(join(target.root, path))
      : undefined;
    const change = old === undefined ? "new" : old.equals(data) ? "same" : "replace";
    if (change === "replace" && !prev?.files.some((f) => f.path === path))
      plan.problems.push(
        `${path} already exists and TapeLoop did not write it; move it away first`,
      );
    plan.files.push({ path, data, change, summary });
  };
  const layerWords = `${target.pdk.layer.name} ${target.pdk.layer.gds.join("/")}`;
  const n = shapes.rects.length;

  // Text files: start from what is there now, without what the previous apply inserted.
  const texts = new Map<string, string>();
  const current = (rel: string): string | undefined => {
    if (texts.has(rel)) return texts.get(rel);
    let t = read(target.root, rel);
    if (t !== undefined && prev) {
      const mine = prev.insertions.filter((i) => i.path === rel);
      if (mine.length > 0) {
        const r = removeInsertions(t, mine);
        if (!r.ok) {
          plan.problems.push(
            `${rel} changed where TapeLoop wrote the art's lines, so they cannot be replaced cleanly: ${r.why}`,
          );
          return undefined;
        }
        t = r.after;
      }
    }
    if (t !== undefined) texts.set(rel, t);
    return t;
  };
  const edit = (rel: string, result: EditResult | undefined) => {
    if (!result) return;
    if (!result.ok) {
      plan.manual.push(result.manual);
      return;
    }
    texts.set(rel, result.after);
    plan.insertions.push(...result.insertions);
  };

  if (target.kind === "digital") {
    const dir = MACRO_DIR;
    add(
      `${dir}/${cell}.gds`,
      artGds(cell, shapes, target.pdk),
      `${n} rectangles on ${layerWords} and the prBoundary, ${shapes.columns}×${shapes.rows} squares of ${shapes.squareNm / 1000} µm`,
    );
    add(
      `${dir}/${cell}.lef`,
      Buffer.from(artLef(cell, shapes, target.pdk, keepouts)),
      `CLASS COVER, ${((shapes.box.x1 - shapes.box.x0) / 1000).toFixed(3)} × ${((shapes.box.y1 - shapes.box.y0) / 1000).toFixed(3)} µm, obstructions on ${target.pdk.layer.lef}`,
    );
    add(
      `test/${cell}_blackbox.v`,
      Buffer.from(blackboxVerilog(cell)),
      "the empty module the gate-level test needs",
    );
    const cfg = "src/config.json";
    const cfgText = current(cfg);
    if (cfgText === undefined && !plan.problems.length) plan.problems.push(`${cfg} does not exist`);
    else if (cfgText !== undefined)
      edit(
        cfg,
        addToConfig(cfgText, cfg, {
          cell,
          instance,
          gds: `dir::../${dir}/${cell}.gds`,
          lef: `dir::../${dir}/${cell}.lef`,
          x: shapes.box.x0 / 1000,
          y: shapes.box.y0 / 1000,
        }),
      );
    if (target.verilog) {
      const v = current(target.verilog);
      if (v !== undefined)
        edit(target.verilog, addToVerilog(v, target.verilog, target.top, cell, instance));
    } else
      plan.manual.push({
        path: "src/",
        lines: `(* blackbox *) (* keep *)\nmodule ${cell} ();\nendmodule\n…and inside ${target.top}: (* keep *) ${cell} ${instance} ();`,
        where: `the file that declares ${target.top}`,
        why: `no single Verilog file in info.yaml's source_files declares ${target.top}`,
      });
    const mk = "test/Makefile";
    const m = current(mk);
    if (m !== undefined) edit(mk, addToMakefile(m, mk, cell));
  } else {
    const magRel = target.mag ?? `mag/${target.top}.mag`;
    const dir = dirname(magRel);
    const top = current(magRel);
    if (top === undefined)
      plan.problems.push(`${magRel} does not exist: draw the top cell in Magic first`);
    else {
      const unit = magUnitNm(top);
      const ts = magTimestamp(shapes);
      const local = shapes.rects.map((r) => ({
        x0: r.x0 - shapes.box.x0,
        y0: r.y0 - shapes.box.y0,
        x1: r.x1 - shapes.box.x0,
        y1: r.y1 - shapes.box.y0,
      }));
      const bb = local.reduce(
        (a, r) =>
          [
            Math.min(a[0], r.x0),
            Math.min(a[1], r.y0),
            Math.max(a[2], r.x1),
            Math.max(a[3], r.y1),
          ] as [number, number, number, number],
        [
          Number.POSITIVE_INFINITY,
          Number.POSITIVE_INFINITY,
          Number.NEGATIVE_INFINITY,
          Number.NEGATIVE_INFINITY,
        ] as [number, number, number, number],
      );
      if (shapes.box.x0 % unit !== 0 || shapes.box.y0 % unit !== 0 || shapes.squareNm % unit !== 0)
        plan.problems.push(`the art must sit on the top cell's ${unit} nm grid`);
      // The art cell is written in the top cell's units, so its rectangles keep their meaning.
      const topScale = /^magscale\s+\d+\s+\d+\s*\r?$/m.exec(top)?.[0]?.trim();
      const scaleLine = topScale ? `${topScale}\n` : "";
      const magText = artMag(shapes, MAG_LAYER[target.pdkName] ?? "metal4", target.pdkName)
        .replace("magscale 1 2\n", scaleLine)
        .replace(
          /^rect (-?\d+) (-?\d+) (-?\d+) (-?\d+)$/gm,
          (_m, a, b, c, d) =>
            `rect ${(Number(a) * 5) / unit} ${(Number(b) * 5) / unit} ${(Number(c) * 5) / unit} ${(Number(d) * 5) / unit}`,
        );
      add(
        `${dir}/${cell}.mag`,
        Buffer.from(magText),
        `${n} rectangles on ${MAG_LAYER[target.pdkName] ?? "metal4"}, a Magic cell of its own`,
      );
      edit(
        magRel,
        addToMag(
          top,
          magRel,
          useBlock(
            cell,
            instance,
            ts,
            shapes.box.x0 / unit,
            shapes.box.y0 / unit,
            bb.map((v) => v / unit) as [number, number, number, number],
          ),
          cell,
        ),
      );
    }
  }

  if (options.imageCopy) {
    const data = readFileSync(options.imageCopy.from);
    add(
      options.imageCopy.to,
      data,
      `a copy of the picture (${kb(data.length)}), so the art can be made again`,
    );
  }
  if (prev)
    for (const f of prev.files)
      if (!plan.files.some((p) => p.path === f.path) && existsSync(join(target.root, f.path)))
        plan.deletes.push({ path: f.path, summary: "no longer part of the art" });

  for (const [rel, after] of texts) {
    const before = read(target.root, rel) ?? "";
    if (after !== before) plan.edits.push({ path: rel, before, after });
  }
  return plan;
}

/** Removing art: delete the files TapeLoop wrote (unchanged since), take out exactly its lines. */
export function planRemove(target: Pick<ArtTarget, "root">, applied: AppliedArt): ArtPlan {
  const plan: ArtPlan = {
    files: [],
    deletes: [],
    edits: [],
    insertions: [],
    manual: [],
    problems: [],
  };
  for (const f of applied.files) {
    const p = join(target.root, f.path);
    if (!existsSync(p)) continue;
    if (sha256(readFileSync(p)) !== f.sha256)
      plan.problems.push(
        `${f.path} changed since TapeLoop wrote it, so it is left as it is; delete it yourself if it should go`,
      );
    else plan.deletes.push({ path: f.path, summary: "written by /chip-art" });
  }
  const byFile = new Map<string, Insertion[]>();
  for (const i of applied.insertions) byFile.set(i.path, [...(byFile.get(i.path) ?? []), i]);
  for (const [rel, ins] of byFile) {
    const before = read(target.root, rel);
    if (before === undefined) continue;
    const r = removeInsertions(before, ins);
    if (!r.ok)
      plan.manual.push({
        path: rel,
        lines: ins.map((i) => i.text.trim()).join("\n…\n"),
        where: "remove these lines",
        why: r.why,
      });
    else plan.edits.push({ path: rel, before, after: r.after });
  }
  for (const m of applied.manual)
    plan.manual.push({
      path: m.path,
      lines: m.lines,
      where: "remove what you added by hand",
      why: "TapeLoop did not write it",
    });
  return plan;
}

/** Writes a plan: files, edits, deletions. Rolls back already-written files/edits on error. */
export function applyPlan(root: string, plan: ArtPlan): void {
  const backups: { path: string; prev: Buffer | undefined }[] = [];
  const record = (p: string) => {
    backups.push({ path: p, prev: existsSync(p) ? readFileSync(p) : undefined });
  };
  try {
    for (const f of plan.files) {
      if (f.change === "same") continue;
      const p = join(root, f.path);
      record(p);
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, f.data);
    }
    for (const e of plan.edits) {
      const p = join(root, e.path);
      record(p);
      writeFileAtomic(p, e.after);
    }
    for (const d of plan.deletes) {
      const p = join(root, d.path);
      record(p);
      rmSync(p, { force: true });
    }
  } catch (err) {
    for (const b of backups.reverse()) {
      try {
        if (b.prev === undefined) rmSync(b.path, { force: true });
        else writeFileSync(b.path, b.prev);
      } catch {
        // Best-effort rollback.
      }
    }
    throw err;
  }
  // A directory the art's files were in and that is empty now goes too (macros/ when the art made it).
  for (const dir of new Set(plan.deletes.map((d) => dirname(d.path))))
    if (dir !== "." && existsSync(join(root, dir)) && readdirSync(join(root, dir)).length === 0)
      rmSync(join(root, dir), { recursive: true });
}

/** The files a plan writes, with their hashes, for project.json. */
export function writtenFiles(plan: ArtPlan): { path: string; sha256: string }[] {
  return plan.files.map((f) => ({ path: f.path, sha256: sha256(f.data) }));
}

// ---- the diff ----------------------------------------------------------------------------------

/** A unified diff of two texts (3 lines of context). */
export function unifiedDiff(path: string, before: string, after: string): string {
  const a = before.split("\n");
  const b = after.split("\n");
  // Common prefix and suffix, then an LCS over the middle (small: art's edits are insertions).
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (
    suf < a.length - pre &&
    suf < b.length - pre &&
    a[a.length - 1 - suf] === b[b.length - 1 - suf]
  )
    suf++;
  const am = a.slice(pre, a.length - suf);
  const bm = b.slice(pre, b.length - suf);
  const ops: { t: " " | "-" | "+"; s: string }[] = [];
  for (let i = 0; i < pre; i++) ops.push({ t: " ", s: a[i] as string });
  if (am.length * bm.length <= 4_000_000) {
    const w = bm.length + 1;
    const dp = new Uint32Array((am.length + 1) * w);
    for (let i = am.length - 1; i >= 0; i--)
      for (let j = bm.length - 1; j >= 0; j--)
        dp[i * w + j] =
          am[i] === bm[j]
            ? (dp[(i + 1) * w + j + 1] as number) + 1
            : Math.max(dp[(i + 1) * w + j] as number, dp[i * w + j + 1] as number);
    let i = 0;
    let j = 0;
    while (i < am.length || j < bm.length) {
      if (i < am.length && j < bm.length && am[i] === bm[j]) {
        ops.push({ t: " ", s: am[i] as string });
        i++;
        j++;
      } else if (
        j < bm.length &&
        (i >= am.length || (dp[i * w + j + 1] as number) >= (dp[(i + 1) * w + j] as number))
      ) {
        ops.push({ t: "+", s: bm[j] as string });
        j++;
      } else {
        ops.push({ t: "-", s: am[i] as string });
        i++;
      }
    }
  } else {
    for (const s of am) ops.push({ t: "-", s });
    for (const s of bm) ops.push({ t: "+", s });
  }
  for (let i = a.length - suf; i < a.length; i++) ops.push({ t: " ", s: a[i] as string });
  const out = [`--- a/${path}`, `+++ b/${path}`];
  const changed = ops.map((o, k) => (o.t !== " " ? k : -1)).filter((k) => k >= 0);
  let k = 0;
  while (k < changed.length) {
    let start = Math.max(0, (changed[k] as number) - 3);
    let end = Math.min(ops.length, (changed[k] as number) + 4);
    while (k + 1 < changed.length && (changed[k + 1] as number) - 3 <= end) {
      k++;
      end = Math.min(ops.length, (changed[k] as number) + 4);
    }
    k++;
    let la = 1;
    let lb = 1;
    for (let q = 0; q < start; q++) {
      if (ops[q]?.t !== "+") la++;
      if (ops[q]?.t !== "-") lb++;
    }
    const hunk = ops.slice(start, end);
    const na = hunk.filter((o) => o.t !== "+").length;
    const nb = hunk.filter((o) => o.t !== "-").length;
    out.push(`@@ -${la},${na} +${lb},${nb} @@`);
    for (const o of hunk) out.push(`${o.t}${o.s}`);
    start = end;
  }
  return out.join("\n");
}

/** The whole plan as text: new files, replaced and deleted ones, the edits as diffs, manual edits. */
export function describePlan(plan: ArtPlan): string {
  const lines: string[] = [];
  const shown = plan.files.filter((f) => f.change !== "same");
  if (shown.length > 0) {
    lines.push("Files:");
    for (const f of shown)
      lines.push(
        `  ${f.change === "new" ? "new" : "replaced"}  ${f.path}  (${kb(f.data.length)}): ${f.summary}`,
      );
  }
  if (plan.deletes.length > 0) {
    lines.push("Deleted:");
    for (const d of plan.deletes) lines.push(`  ${d.path}: ${d.summary}`);
  }
  for (const e of plan.edits) {
    lines.push("");
    lines.push(unifiedDiff(e.path, e.before, e.after));
  }
  if (plan.manual.length > 0) {
    lines.push("", "To do by hand (TapeLoop does not guess):");
    for (const m of plan.manual) {
      lines.push(`  ${m.path}: ${m.where}, because ${m.why}.`);
      for (const l of m.lines.split("\n")) lines.push(`    ${l}`);
    }
  }
  if (plan.problems.length > 0) {
    lines.push("", "Cannot be written:");
    for (const p of plan.problems) lines.push(`  ${p}`);
  }
  return lines.join("\n");
}

/** Where a kept copy of the picture goes: beside the art's files, named after the cell. */
export function keptImagePath(
  target: Pick<ArtTarget, "kind" | "mag" | "top">,
  cell: string,
  source: string,
): string {
  const ext = extname(source).toLowerCase() || ".png";
  const dir =
    target.kind === "digital" ? MACRO_DIR : dirname(target.mag ?? `mag/${target.top}.mag`);
  return `${dir}/${cell}.source${ext}`;
}
