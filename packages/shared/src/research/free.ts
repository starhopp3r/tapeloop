/**
 * Sources that cost no credits and need no key (ADR 0014): GitHub through the user's own `gh`,
 * Tiny Tapeout's project index (every project on every shuttle, with its tiles and clock), and
 * arXiv's API. tt_web_search uses them first where they fit, with or without a Firecrawl key.
 *
 * - GitHub: `gh search repos|code|issues`, read-only commands the guard lets through.
 * - Tiny Tapeout: https://index.tinytapeout.com/ lists the shuttles with their PDK, and
 *   /<shuttle>.json their projects (title, author, description, clock_hz, tiles, repo, commit), the
 *   index tt-micropython-firmware reads (src/ttboard/project_mux.py at 15ba5ce). Kept a day.
 * - arXiv: https://export.arxiv.org/api/query (Atom), at most one request every three seconds as
 *   arXiv's API terms ask.
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Runner } from "../project/run.js";
import type { FetchFn } from "./firecrawl.js";

export interface FreeHit {
  title: string;
  url: string;
  description: string;
  /** Facts a hit carries, such as a Tiny Tapeout project's tiles and clock. */
  facts?: string;
}

export const TT_INDEX = "https://index.tinytapeout.com/";
export const ARXIV_API = "https://export.arxiv.org/api/query";

const DAY = 86_400_000;

export async function cachedJson(
  url: string,
  file: string,
  fetchFn: FetchFn,
  now: number,
): Promise<unknown> {
  if (existsSync(file) && now - statSync(file).mtimeMs < DAY) {
    try {
      return JSON.parse(readFileSync(file, "utf8"));
    } catch {
      // Re-read below.
    }
  }
  const res = await fetchFn(url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${url} answered HTTP ${res.status}`);
  const text = await res.text();
  const json = JSON.parse(text) as unknown;
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, text);
  return json;
}

function words(q: string): string[] {
  return q
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(
      (w) =>
        w.length > 1 &&
        !["the", "and", "for", "with", "on", "of", "an", "in", "to", "tiny", "tapeout"].includes(w),
    );
}

interface TtProject {
  macro?: string;
  title?: string;
  author?: string;
  description?: string;
  clock_hz?: number;
  tiles?: string;
  repo?: string;
  commit?: string;
}

/**
 * Projects on Tiny Tapeout shuttles whose title, description or top module match the query's
 * words, best first; only shuttles on `pdk` when given.
 */
export async function searchTinyTapeout(
  query: string,
  o: {
    indexDir: string;
    fetchFn?: FetchFn;
    /** Only shuttles on this PDK. */
    pdk?: string;
    /** Every PDK, this one first among equal matches. */
    preferPdk?: string;
    limit?: number;
    now?: number;
  },
): Promise<FreeHit[]> {
  const fetchFn = o.fetchFn ?? fetch;
  const now = o.now ?? Date.now();
  const top = (await cachedJson(TT_INDEX, join(o.indexDir, "index.json"), fetchFn, now)) as {
    shuttles?: { id?: string; name?: string; pdk?: string }[];
  };
  const shuttles = (top.shuttles ?? []).filter(
    (s) => typeof s.id === "string" && /^[a-z0-9]+$/.test(s.id) && (!o.pdk || s.pdk === o.pdk),
  );
  const ws = words(query);
  if (ws.length === 0) return [];
  const scored: { score: number; preferred: boolean; hit: FreeHit }[] = [];
  for (const s of shuttles) {
    let idx: { projects?: TtProject[] };
    try {
      idx = (await cachedJson(
        `${TT_INDEX}${s.id}.json`,
        join(o.indexDir, `${s.id}.json`),
        fetchFn,
        now,
      )) as typeof idx;
    } catch {
      continue;
    }
    for (const p of idx.projects ?? []) {
      const hay = `${p.title ?? ""} ${p.description ?? ""} ${p.macro ?? ""}`.toLowerCase();
      const score = ws.filter((w) => hay.includes(w)).length;
      if (score === 0) continue;
      const clock =
        typeof p.clock_hz === "number" && p.clock_hz > 0 ? `${p.clock_hz} Hz run clock` : "";
      const facts = [
        `${s.name ?? s.id} (${s.pdk ?? "?"})`,
        p.tiles ? `${p.tiles} tiles` : "",
        clock,
        p.macro ?? "",
      ]
        .filter(Boolean)
        .join(", ");
      const repo =
        typeof p.repo === "string" && /^https:\/\/github\.com\//.test(p.repo) ? p.repo : "";
      scored.push({
        score,
        preferred: o.preferPdk !== undefined && s.pdk === o.preferPdk,
        hit: {
          title: (p.title ?? p.macro ?? "").slice(0, 120),
          url: repo
            ? p.commit && /^[0-9a-f]{40}$/.test(p.commit)
              ? `${repo}/tree/${p.commit}`
              : repo
            : `https://tinytapeout.com/runs/${s.id}/`,
          description: (p.description ?? "").slice(0, 300),
          facts,
        },
      });
    }
  }
  scored.sort((a, b) => b.score - a.score || Number(b.preferred) - Number(a.preferred));
  return scored.slice(0, o.limit ?? 5).map((x) => x.hit);
}

export type GithubKind = "repos" | "code" | "issues";

/** `gh search <kind>`: repositories, code or issues on GitHub, through the user's gh login. */
export async function searchGithub(
  query: string,
  kind: GithubKind,
  o: { run: Runner; cwd: string; limit?: number },
): Promise<FreeHit[]> {
  const fields =
    kind === "repos"
      ? "fullName,description,url,stargazersCount"
      : kind === "code"
        ? "path,repository,url"
        : "title,url,repository,state";
  // gh reads qualifiers (org:, repo:, language:) only as separate words: passed as one argument the
  // whole query is quoted and `org:x y` is refused (live run, 2026-11-29). Quoted phrases stay whole.
  const words = (query.match(/"[^"]*"|\S+/g) ?? []).map((w) => w.replace(/^"(.*)"$/, "$1"));
  const r = await o.run(
    "gh",
    ["search", kind, "--limit", String(o.limit ?? 5), "--json", fields, "--", ...words],
    {
      cwd: o.cwd,
      timeoutMs: 30_000,
    },
  );
  if (r.code !== 0)
    throw new Error(`gh search ${kind} failed: ${(r.stderr || r.stdout).trim().split("\n")[0]}`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(r.stdout || "[]");
  } catch {
    throw new Error(`gh search ${kind} returned malformed JSON`);
  }
  const rows = Array.isArray(parsed) ? (parsed as Record<string, unknown>[]) : [];
  return rows.map((x) => {
    const repo = (x.repository as { nameWithOwner?: string; fullName?: string } | undefined) ?? {};
    const repoName = repo.nameWithOwner ?? repo.fullName ?? "";
    if (kind === "repos")
      return {
        title: String(x.fullName ?? ""),
        url: String(x.url ?? ""),
        description: String(x.description ?? "").slice(0, 300),
        facts: typeof x.stargazersCount === "number" ? `${x.stargazersCount} stars` : "",
      };
    if (kind === "code")
      return {
        title: `${repoName}: ${String(x.path ?? "")}`,
        url: String(x.url ?? ""),
        description: "",
      };
    return {
      title: String(x.title ?? ""),
      url: String(x.url ?? ""),
      description: `${repoName}, ${String(x.state ?? "").toLowerCase()}`,
    };
  });
}

function atomField(entry: string, tag: string): string {
  return (new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`).exec(entry)?.[1] ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

/** arXiv papers matching the query's words. */
export async function searchArxiv(
  query: string,
  o: { fetchFn?: FetchFn; limit?: number } = {},
): Promise<FreeHit[]> {
  const terms = words(query).slice(0, 8);
  if (terms.length === 0) return [];
  const q = terms.map((t) => `all:${t}`).join("+AND+");
  const url = `${ARXIV_API}?search_query=${q}&start=0&max_results=${o.limit ?? 5}`;
  const res = await (o.fetchFn ?? fetch)(url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`arXiv answered HTTP ${res.status}`);
  const xml = await res.text();
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)]
    .map((m) => {
      const e = m[1] as string;
      const id = atomField(e, "id");
      return {
        title: atomField(e, "title"),
        url: /^https?:\/\/arxiv\.org\//.test(id) ? id : "",
        description: atomField(e, "summary").slice(0, 300),
        facts: atomField(e, "published").slice(0, 10),
      };
    })
    .filter((h) => h.url);
}
