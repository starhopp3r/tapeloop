/**
 * Hardening a prior design on request (ADR 0014, Amendments, 2026-11-30, prior-design figures): a
 * like-for-like comparison, the prior design's RTL through the user's own template, flow and PDK.
 *
 * The prior design's files are untrusted. Only public repositories: the repository is checked and its
 * source archive fetched without credentials. Only data is taken from it: the Verilog files its
 * info.yaml lists (under src/), its top module and tile size, and two numbers from its
 * src/config.json (CLOCK_PERIOD, PL_TARGET_DENSITY_PCT). Its scripts, Makefiles, tests, its own
 * config's other variables (which can name Tcl hooks), Wokwi and VHDL sources are never taken. The
 * project the harden runs on is built from the user's own info.yaml and src/config.json, the user's
 * tt-support-tools checkout is linked in, and LibreLane runs in its container as for the user's own
 * harden. Everything lives in ~/.tapeloop/toolchain/research/prior/hardens/, outside the project.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { gunzipSync } from "node:zlib";
import { parseDocument, parse as parseYaml } from "yaml";
import { childEnv } from "../guard/env.js";
import type { Runner } from "../project/run.js";
import { download } from "./fetch.js";
import type { FetchFn } from "./firecrawl.js";
import { figuresFromMetrics, metricsFromJson, type PriorFigures } from "./prior.js";
import type { ResearchDirs } from "./settings.js";

export const REPO = /^(?!\.{1,2}\/)[\w.-]{1,100}\/(?!\.{1,2}$)[\w.-]{1,100}$/;
export const COMMIT = /^[0-9a-f]{40}$/;
const TOP = /^tt_um_[A-Za-z0-9_]{1,100}$/;
const SOURCE = /^[\w-][\w./-]{0,200}\.(v|sv|vh|svh)$/;

export interface TarEntry {
  path: string;
  data: Buffer;
}

/**
 * The regular files of a .tar.gz, read here (no tar program runs): symbolic and hard links, devices
 * and anything whose path is absolute or climbs out with ".." are left out. GitHub's archives put
 * every file under one top folder, which is removed; pax headers give long names.
 */
export function readTarGz(gz: Buffer, maxBytes: number): TarEntry[] {
  const tar = gunzipSync(gz, { maxOutputLength: maxBytes });
  const out: TarEntry[] = [];
  let pax: string | undefined;
  for (let off = 0; off + 512 <= tar.length; ) {
    const h = tar.subarray(off, off + 512);
    if (h.every((b) => b === 0)) break;
    const str = (a: number, n: number) =>
      h
        .subarray(a, a + n)
        .toString("utf8")
        .replace(/\0.*$/s, "");
    const rawSize = str(124, 12).trim();
    if (rawSize && !/^[0-7]+$/.test(rawSize)) break;
    const size = rawSize ? Number.parseInt(rawSize, 8) : 0;
    if (!Number.isSafeInteger(size) || size < 0 || off + 512 + size > tar.length) break;
    const type = String.fromCharCode(h[156] ?? 0);
    const name = (str(345, 155) ? `${str(345, 155)}/` : "") + str(0, 100);
    const body = tar.subarray(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;
    if (type === "x") {
      const m = /\d+ path=([^\n]*)\n/.exec(body.toString("utf8"));
      pax = m?.[1];
      continue;
    }
    if (type === "g") continue;
    const full = pax ?? name;
    pax = undefined;
    if (type !== "0" && type !== "\0") continue;
    if (full.startsWith("/")) continue;
    const rel = full.split("/").slice(1).join("/");
    const norm = posix.normalize(rel);
    if (
      !rel ||
      rel.startsWith("/") ||
      norm === ".." ||
      norm.startsWith("../") ||
      norm.includes("/../")
    )
      continue;
    out.push({ path: norm, data: Buffer.from(body) });
  }
  return out;
}

export interface PriorRepoFacts {
  public: boolean;
  licence: string;
  sizeKB?: number;
}

/** The repository's visibility, licence and size, asked of GitHub without credentials. */
export async function priorRepoFacts(fetchFn: FetchFn, repo: string): Promise<PriorRepoFacts> {
  if (!REPO.test(repo)) throw new Error(`"${repo}" is not owner/repository`);
  const res = await fetchFn(`https://api.github.com/repos/${repo}`, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "tapeloop" },
    signal: AbortSignal.timeout(30_000),
  });
  if (res.status === 404) return { public: false, licence: "unknown" };
  if (!res.ok) throw new Error(`GitHub answered HTTP ${res.status} for ${repo}`);
  const j = (await res.json()) as {
    private?: boolean;
    size?: number;
    license?: { spdx_id?: string; name?: string } | null;
  };
  return {
    public: j.private === false,
    licence:
      j.license?.spdx_id && j.license.spdx_id !== "NOASSERTION"
        ? j.license.spdx_id
        : (j.license?.name ?? "none stated"),
    ...(typeof j.size === "number" ? { sizeKB: j.size } : {}),
  };
}

export interface PreparedPrior {
  /** Where the harden runs: a project built from the user's template files and the design's RTL. */
  work: string;
  repo: string;
  commit: string;
  licence: string;
  top: string;
  tiles: string;
  sources: string[];
  clockPeriod?: number;
  density?: number;
  /** What was taken from the design, and what was left out. */
  taken: string[];
  leftOut: string[];
}

export interface PrepareDeps {
  dirs: ResearchDirs;
  fetchFn?: FetchFn;
  run: Runner;
  /** The user's project, whose info.yaml, src/config.json and tt/ the harden uses. */
  userRoot: string;
  /** The tile sizes the user's template accepts. */
  tileSizes: readonly string[];
  maxBytes: number;
}

export class PriorRefused extends Error {}

/** Fetches the design at the commit and builds the project its harden runs on. */
export async function preparePrior(
  d: PrepareDeps,
  repo: string,
  commit: string,
): Promise<PreparedPrior> {
  if (!REPO.test(repo)) throw new PriorRefused(`"${repo}" is not owner/repository`);
  if (!COMMIT.test(commit))
    throw new PriorRefused(`"${commit}" is not a full commit (40 hexadecimal digits)`);
  const fetchFn = d.fetchFn ?? fetch;
  const facts = await priorRepoFacts(fetchFn, repo);
  if (!facts.public)
    throw new PriorRefused(`${repo} is not a public repository: only public ones are hardened`);
  // No credentials: GitHub serves the archive of a public repository only.
  const archive = await download(`https://codeload.github.com/${repo}/tar.gz/${commit}`, {
    maxBytes: d.maxBytes,
    timeoutMs: 120_000,
    fetchFn: (url, init) => fetchFn(url, { ...init, headers: { "User-Agent": "tapeloop" } }),
  });
  let entries: TarEntry[];
  try {
    entries = readTarGz(archive.bytes, d.maxBytes * 8);
  } catch (err) {
    throw new PriorRefused(
      `could not unpack archive for ${repo} at ${commit.slice(0, 12)}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const files = new Map(entries.map((e) => [e.path, e.data]));
  const infoText = files.get("info.yaml")?.toString("utf8");
  if (!infoText) throw new PriorRefused(`${repo} at ${commit.slice(0, 12)} has no info.yaml`);
  let info: { project?: Record<string, unknown> } | null;
  try {
    info = parseYaml(infoText) as { project?: Record<string, unknown> } | null;
  } catch (err) {
    throw new PriorRefused(
      `its info.yaml is not valid YAML: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const p = info?.project ?? {};
  if (p.wokwi_id !== undefined && p.wokwi_id !== 0 && p.wokwi_id !== "0" && p.wokwi_id !== "")
    throw new PriorRefused(
      "it is a Wokwi project: its Verilog is fetched from Wokwi at harden time, which TapeLoop does not do for an untrusted design",
    );
  const top = String(p.top_module ?? "");
  if (!TOP.test(top))
    throw new PriorRefused(`its info.yaml names no top module starting tt_um_ ("${top}")`);
  const tiles = String(p.tiles ?? "1x1");
  if (!d.tileSizes.includes(tiles))
    throw new PriorRefused(
      `its tile size ${tiles} is not one the user's template accepts (${d.tileSizes.join(", ")})`,
    );
  const listed = Array.isArray(p.source_files) ? p.source_files.map(String) : [];
  const bad = listed.filter((s) => !SOURCE.test(s) || s.includes(".."));
  if (listed.length === 0 || bad.length > 0)
    throw new PriorRefused(
      listed.length === 0
        ? "its info.yaml lists no source files"
        : `its sources are not all Verilog files TapeLoop takes (${bad.join(", ")}): VHDL and generated sources are not built from an untrusted design`,
    );
  // Every Verilog file under src/ goes in (included headers too); nothing else from the design does.
  const verilog = [...files.keys()].filter((f) => f.startsWith("src/") && SOURCE.test(f.slice(4)));
  for (const s of listed)
    if (!files.has(`src/${s}`))
      throw new PriorRefused(`src/${s}, listed in info.yaml, is not in the archive`);
  const leftOut = [...files.keys()].filter(
    (f) =>
      f !== "info.yaml" &&
      f !== "src/config.json" &&
      !verilog.includes(f) &&
      !/^LICEN[CS]E/i.test(f),
  );
  let clockPeriod: number | undefined;
  let density: number | undefined;
  const cfg = files.get("src/config.json")?.toString("utf8");
  if (cfg) {
    try {
      const c = JSON.parse(cfg) as Record<string, unknown>;
      if (typeof c.CLOCK_PERIOD === "number" && c.CLOCK_PERIOD > 0.5 && c.CLOCK_PERIOD < 1e6)
        clockPeriod = c.CLOCK_PERIOD;
      if (
        typeof c.PL_TARGET_DENSITY_PCT === "number" &&
        c.PL_TARGET_DENSITY_PCT >= 10 &&
        c.PL_TARGET_DENSITY_PCT <= 95
      )
        density = c.PL_TARGET_DENSITY_PCT;
    } catch {
      // Its own numbers are optional; the user's template's stand.
    }
  }

  const base = join(
    d.dirs.root,
    "prior",
    "hardens",
    `${repo.replace("/", "__")}__${commit.slice(0, 12)}`,
  );
  const work = join(base, "work");
  rmSync(work, { recursive: true, force: true });
  mkdirSync(join(work, "src"), { recursive: true });
  for (const f of verilog) {
    const dest = join(work, f);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, files.get(f) as Buffer);
  }
  // The user's info.yaml and config.json, with the design's top module, sources, tiles and numbers.
  const doc = parseDocument(readFileSync(join(d.userRoot, "info.yaml"), "utf8"));
  doc.setIn(["project", "title"], `Prior design ${repo}`);
  doc.setIn(["project", "top_module"], top);
  doc.setIn(["project", "tiles"], tiles);
  doc.setIn(["project", "source_files"], listed);
  doc.setIn(["project", "language"], "Verilog");
  doc.deleteIn(["project", "wokwi_id"]);
  writeFileSync(join(work, "info.yaml"), doc.toString());
  const userCfg = JSON.parse(
    readFileSync(join(d.userRoot, "src", "config.json"), "utf8"),
  ) as Record<string, unknown>;
  writeFileSync(
    join(work, "src", "config.json"),
    `${JSON.stringify({ ...userCfg, ...(clockPeriod ? { CLOCK_PERIOD: clockPeriod } : {}), ...(density ? { PL_TARGET_DENSITY_PCT: density } : {}) }, null, 2)}\n`,
  );
  for (const l of [...files.keys()].filter((f) => /^LICEN[CS]E/i.test(f)))
    writeFileSync(join(base, `upstream-${l.replace(/\W+/g, "_")}`), files.get(l) as Buffer);
  // The user's tt-support-tools checkout (trusted), linked in as the user's worktrees link it.
  if (existsSync(join(d.userRoot, "tt"))) {
    symlinkSync(
      join(d.userRoot, "tt"),
      join(work, "tt"),
      process.platform === "win32" ? "junction" : "dir",
    );
  }
  // tt-support-tools records the git remote and commit of the project it hardens.
  const git = async (...args: string[]) => {
    const r = await d.run("git", args, {
      cwd: work,
      timeoutMs: 60_000,
      env: {
        ...childEnv(process.env),
        GIT_AUTHOR_NAME: "TapeLoop",
        GIT_AUTHOR_EMAIL: "tapeloop@example.invalid",
        GIT_COMMITTER_NAME: "TapeLoop",
        GIT_COMMITTER_EMAIL: "tapeloop@example.invalid",
      },
    });
    if (r.code !== 0)
      throw new Error(`git ${args[0]}: ${(r.stderr || r.stdout).trim().split("\n").at(-1)}`);
  };
  await git("init", "-q");
  writeFileSync(join(work, ".gitignore"), "tt\nruns/\n.tapeloop/\n");
  await git("add", "-A");
  await git("commit", "-q", "-m", `${repo} at ${commit} (sources only)`);
  await git("remote", "add", "origin", `https://github.com/${repo}`);
  const prepared: PreparedPrior = {
    work,
    repo,
    commit,
    licence: facts.licence,
    top,
    tiles,
    sources: listed,
    ...(clockPeriod ? { clockPeriod } : {}),
    ...(density ? { density } : {}),
    taken: [
      "info.yaml (top module, tiles, source list)",
      ...verilog,
      ...(cfg ? ["src/config.json (CLOCK_PERIOD, PL_TARGET_DENSITY_PCT only)"] : []),
    ],
    leftOut,
  };
  writeFileSync(join(base, "prepared.json"), JSON.stringify(prepared, null, 2));
  return prepared;
}

/** The figures of a local harden of a prior design, from LibreLane's final metrics. */
export function hardenedFigures(work: string, clockPeriod?: number): PriorFigures | undefined {
  const f = join(work, "runs", "wokwi", "final", "metrics.json");
  if (!existsSync(f)) return undefined;
  try {
    return figuresFromMetrics(metricsFromJson(readFileSync(f, "utf8")), "hardened", clockPeriod);
  } catch {
    return undefined;
  }
}
