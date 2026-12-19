/**
 * CI artifacts into `.tapeloop/ci/artifacts/<commit>-<run>/<name>/`, with `gh run download`.
 * Which artifacts are the layout render and the reports is registry data (`workflows[].jobs[]
 * .artifacts`); artifacts GitHub has expired are reported, not fetched.
 */
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import type { ArtifactKind } from "../templates.js";
import type { CiContext } from "./check.js";
import { CI_DIR, ensureCiDir } from "./recoveries.js";
import type { CiSnapshot } from "./runs.js";

export interface GhArtifact {
  id: number;
  name: string;
  size_in_bytes: number;
  expired: boolean;
  expires_at?: string;
  workflow_run?: { id: number; head_sha?: string };
}

export async function listArtifacts(ctx: CiContext, runId: number): Promise<GhArtifact[]> {
  const body = await ctx.gh.api<{ artifacts?: GhArtifact[] }>(
    `repos/{repo}/actions/runs/${runId}/artifacts?per_page=100`,
    `list the artifacts of run ${runId}`,
  );
  return Array.isArray(body?.artifacts) ? body.artifacts : [];
}

export interface ArtifactWant {
  runId: number;
  name: string;
  kind: ArtifactKind;
  job: string;
}

/** The registry's artifacts of the snapshot's jobs, of the given kinds or names. */
export function wantedArtifacts(
  snapshot: CiSnapshot,
  select: { kinds?: readonly ArtifactKind[]; names?: readonly string[] },
): ArtifactWant[] {
  const out: ArtifactWant[] = [];
  for (const j of snapshot.jobs) {
    for (const a of j.mapped?.artifacts ?? []) {
      const byName = select.names?.includes(a.name);
      const byKind = !select.names && (select.kinds ?? ["render", "report"]).includes(a.kind);
      if ((byName || byKind) && !out.some((o) => o.runId === j.run.id && o.name === a.name)) {
        out.push({ runId: j.run.id, name: a.name, kind: a.kind, job: j.job.name });
      }
    }
  }
  return out;
}

export interface Downloaded {
  want: ArtifactWant;
  /** Project-relative directory it was unpacked into. */
  dir?: string;
  files: string[];
  sizeBytes?: number;
  /** Why it was not downloaded. */
  skipped?: string;
}

function listFiles(root: string, dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.push(relative(root, p));
    }
  };
  if (existsSync(dir)) walk(dir);
  return out.sort();
}

/** Downloads each wanted artifact that still exists. Replaces an earlier download of it. */
export async function downloadArtifacts(
  ctx: CiContext,
  commit: string,
  wants: readonly ArtifactWant[],
): Promise<Downloaded[]> {
  const byRun = new Map<number, GhArtifact[]>();
  const out: Downloaded[] = [];
  for (const want of wants) {
    if (!byRun.has(want.runId)) byRun.set(want.runId, await listArtifacts(ctx, want.runId));
    const found = (byRun.get(want.runId) ?? []).filter((a) => a.name === want.name);
    const live = found.find((a) => !a.expired);
    if (!live) {
      out.push({
        want,
        files: [],
        skipped: found.length
          ? `expired on GitHub${found[0]?.expires_at ? ` (${found[0].expires_at.slice(0, 10)})` : ""}`
          : `run ${want.runId} has no artifact named ${want.name} (the ${want.job} job may have failed or been skipped)`,
      });
      continue;
    }
    ensureCiDir(ctx.root);
    const rel = `${CI_DIR}/artifacts/${commit.slice(0, 7)}-${want.runId}/${want.name}`;
    const abs = join(ctx.root, rel);
    const stage = `${abs}.tmp-${process.pid}-${Date.now()}`;
    mkdirSync(dirname(abs), { recursive: true });
    try {
      await ctx.gh.cmd(
        ["run", "download", String(want.runId), "--name", want.name, "--dir", stage],
        `download the ${want.name} artifact of run ${want.runId}`,
      );
      rmSync(abs, { recursive: true, force: true });
      renameSync(stage, abs);
    } catch (err) {
      rmSync(stage, { recursive: true, force: true });
      throw err;
    }
    const files = listFiles(ctx.root, abs);
    const sizeBytes = files.reduce((n, f) => n + statSync(join(ctx.root, f)).size, 0);
    out.push({ want, dir: rel, files, sizeBytes });
  }
  return out;
}
