/**
 * First-time repository setup for the template's CI: GitHub Actions must be enabled, and GitHub
 * Pages must publish from GitHub Actions for the viewer job (the viewer stage's action in
 * data/templates.json). TapeLoop checks and explains; any change goes through a command shown to the
 * user and run only after they agree. Visibility is never changed without its own confirmation.
 *
 * Facts (CLAUDE.md, "CI session: GitHub Pages for the viewer job", checked 2026-11-24):
 * - `gh api -X POST repos/<owner>/<repo>/pages -f build_type=workflow` enables Pages with GitHub
 *   Actions as the source, and creates the `github-pages` environment.
 * - Pages on a private repository needs a paid plan; on GitHub Free the API answers HTTP 422 "Your
 *   current plan does not support GitHub Pages for this repository".
 * - A Pages site is public even when the repository is private.
 */

import type { Runner } from "../project/run.js";
import { CiError, type Gh, ghFailure } from "./gh.js";
import { savePagesState } from "./recoveries.js";
import { PAGES_PLANS_URL } from "./viewer.js";

export interface RepoFacts {
  repo: string;
  private: boolean;
  defaultBranch: string;
  archived: boolean;
  /** The account gh uses can change settings. */
  admin: boolean;
  /** The account gh uses can push. */
  push: boolean;
  owner: { login: string; type: string };
  htmlUrl: string;
}

export async function repoFacts(gh: Gh): Promise<RepoFacts> {
  const r = await gh.api<{
    full_name: string;
    private: boolean;
    default_branch: string;
    archived?: boolean;
    html_url: string;
    owner: { login: string; type: string };
    permissions?: { admin?: boolean; push?: boolean };
  }>("repos/{repo}", `read ${gh.repo}`);
  return {
    repo: r.full_name,
    private: r.private,
    defaultBranch: r.default_branch,
    archived: r.archived === true,
    admin: r.permissions?.admin === true,
    push: r.permissions?.push === true,
    owner: { login: r.owner.login, type: r.owner.type },
    htmlUrl: r.html_url,
  };
}

/** A settings change TapeLoop can make with gh, shown before it runs. */
export interface SetupFix {
  /** One line: what it changes. */
  summary: string;
  /** Arguments to `gh`. */
  argv: string[];
  /** Changes the repository's visibility: needs its own, explicit confirmation. */
  visibility?: boolean;
}

export type SetupStatus = "ok" | "fix" | "unknown";

export interface SetupCheck {
  id: "actions" | "pages" | "access";
  name: string;
  status: SetupStatus;
  detail: string;
  /** How to fix it by hand, on github.com. */
  manual?: string;
  fix?: SetupFix;
  /** For a private repository whose plan cannot have Pages: the two ways out. */
  waysOut?: WaysOut;
}

export interface WaysOut {
  makePublic: SetupFix;
  upgrade: { summary: string; url: string };
}

export const ENABLE_PAGES_MANUAL =
  "On github.com: Settings → Pages → Build and deployment → Source: GitHub Actions.";
const ENABLE_ACTIONS_MANUAL =
  "On github.com: Settings → Actions → General → Actions permissions: Allow all actions and reusable workflows.";

export const PUBLIC_CONSEQUENCES =
  "Making the repository public publishes everything in it: every commit with its author name and email, the workflow logs and the artifacts. Anyone can then read and fork it.";
export const PAGES_ARE_PUBLIC =
  "The Pages site itself is public either way: GitHub Pages sites are publicly available on the internet, even if the repository is private.";

export function makePublicFix(repo: string): SetupFix {
  return {
    summary: `Make ${repo} public`,
    argv: [
      "repo",
      "edit",
      repo,
      "--visibility",
      "public",
      "--accept-visibility-change-consequences",
    ],
    visibility: true,
  };
}

export function enablePagesFix(repo: string, exists: boolean): SetupFix {
  return exists
    ? {
        summary: "Switch GitHub Pages to publish from GitHub Actions",
        argv: ["api", "-X", "PUT", `repos/${repo}/pages`, "-f", "build_type=workflow"],
      }
    : {
        summary: "Enable GitHub Pages with GitHub Actions as the source",
        argv: ["api", "-X", "POST", `repos/${repo}/pages`, "-f", "build_type=workflow"],
      };
}

/** The ways out when a private repository's plan cannot have Pages. */
export function privatePagesWaysOut(repo: string): WaysOut {
  return {
    makePublic: makePublicFix(repo),
    upgrade: {
      summary:
        "Upgrade the account's GitHub plan (GitHub Pro adds Pages for private repositories), then enable Pages.",
      url: PAGES_PLANS_URL,
    },
  };
}

export interface SetupDeps {
  /** The authenticated user's plan name ("free", "pro"…), when the owner is that user. */
  userPlan?: () => Promise<string | undefined>;
  /** The project, where the Pages state the check read is saved (`.tapeloop/ci/pages.json`). */
  root?: string;
}

async function authenticatedPlan(gh: Gh, owner: string): Promise<string | undefined> {
  try {
    const u = await gh.api<{ login: string; plan?: { name?: string } }>(
      "user",
      "read your GitHub account",
    );
    return u.login === owner ? u.plan?.name : undefined;
  } catch {
    return undefined;
  }
}

/** Checks Actions, Pages and access. Reads only. */
export async function checkSetup(
  gh: Gh,
  deps: SetupDeps = {},
): Promise<{ facts: RepoFacts; checks: SetupCheck[] }> {
  const facts = await repoFacts(gh);
  const checks: SetupCheck[] = [];
  checks.push(
    facts.admin
      ? {
          id: "access",
          name: "Access",
          status: "ok",
          detail: `gh's account can administer ${facts.repo}.`,
        }
      : {
          id: "access",
          name: "Access",
          status: "unknown",
          detail: `gh's account cannot change ${facts.repo}'s settings${facts.push ? " (it can push)" : ""}. An owner has to make any settings change below.`,
        },
  );

  try {
    const a = await gh.api<{ enabled: boolean; allowed_actions?: string }>(
      "repos/{repo}/actions/permissions",
      `read ${facts.repo}'s Actions settings`,
    );
    checks.push(
      a.enabled
        ? {
            id: "actions",
            name: "GitHub Actions",
            status: "ok",
            detail: `Enabled${a.allowed_actions ? ` (allowed actions: ${a.allowed_actions})` : ""}.`,
          }
        : {
            id: "actions",
            name: "GitHub Actions",
            status: "fix",
            detail: "Disabled, so none of the template's checks run.",
            manual: ENABLE_ACTIONS_MANUAL,
            fix: {
              summary: "Enable GitHub Actions for the repository",
              argv: [
                "api",
                "-X",
                "PUT",
                `repos/${facts.repo}/actions/permissions`,
                "-F",
                "enabled=true",
              ],
            },
          },
    );
  } catch (err) {
    if (!(err instanceof CiError) || err.kind !== "no-permission") throw err;
    checks.push({
      id: "actions",
      name: "GitHub Actions",
      status: "unknown",
      detail: "Could not read the Actions settings: that needs admin rights on the repository.",
      manual: ENABLE_ACTIONS_MANUAL,
    });
  }

  let pages: { build_type?: string; html_url?: string } | undefined;
  try {
    pages = await gh.api<{ build_type?: string; html_url?: string }>(
      "repos/{repo}/pages",
      `read ${facts.repo}'s Pages settings`,
    );
  } catch (err) {
    if (!(err instanceof CiError) || err.kind !== "not-found") throw err;
  }
  if (deps.root) {
    savePagesState(deps.root, {
      repo: facts.repo,
      enabled: pages?.build_type === "workflow",
      checked: new Date().toISOString(),
    });
  }
  if (pages?.build_type === "workflow") {
    checks.push({
      id: "pages",
      name: "GitHub Pages",
      status: "ok",
      detail: `Publishes from GitHub Actions${pages.html_url ? ` at ${pages.html_url}` : ""}.`,
    });
  } else if (pages) {
    checks.push({
      id: "pages",
      name: "GitHub Pages",
      status: "fix",
      detail: `Enabled, but it publishes from a branch (build type ${pages.build_type ?? "unknown"}), so the viewer job cannot deploy.`,
      manual: ENABLE_PAGES_MANUAL,
      fix: enablePagesFix(facts.repo, true),
    });
  } else {
    const plan = facts.private
      ? await (deps.userPlan ? deps.userPlan() : authenticatedPlan(gh, facts.owner.login))
      : undefined;
    if (facts.private && plan === "free") {
      checks.push({
        id: "pages",
        name: "GitHub Pages",
        status: "fix",
        detail: `Not enabled, and ${facts.repo} is private on GitHub Free, which does not support Pages for private repositories. ${PAGES_ARE_PUBLIC}`,
        manual: ENABLE_PAGES_MANUAL,
        waysOut: privatePagesWaysOut(facts.repo),
      });
    } else {
      checks.push({
        id: "pages",
        name: "GitHub Pages",
        status: "fix",
        detail: `Not enabled, so the viewer job fails.${facts.private ? ` ${facts.repo} is private: Pages there needs a paid plan. ${PAGES_ARE_PUBLIC}` : ""}`,
        manual: ENABLE_PAGES_MANUAL,
        fix: enablePagesFix(facts.repo, false),
      });
    }
  }
  return { facts, checks };
}

/** True when a failed Pages request was GitHub refusing Pages for a private repository's plan. */
export function isPlanRefusal(err: unknown): boolean {
  return err instanceof CiError && /plan does not support GitHub Pages/i.test(err.message);
}

/** Runs a fix the user agreed to. Visibility fixes must have had their own confirmation. */
export async function applyFix(run: Runner, cwd: string, fix: SetupFix): Promise<void> {
  const res = await run("gh", fix.argv, { cwd });
  if (res.code !== 0) {
    const err = ghFailure(res, fix.summary.toLowerCase());
    // Keep GitHub's own words: the plan refusal is recognised from them.
    const body = /"message":"([^"]*)"/.exec(res.stdout)?.[1];
    if (res.stderr.includes("(HTTP 422)") && body)
      throw new CiError(err.kind, `${body} (HTTP 422)`);
    throw err;
  }
}

/** Text lines for a setup report. */
export function formatSetup(facts: RepoFacts, checks: readonly SetupCheck[]): string[] {
  const lines = [`Repository: ${facts.repo} (${facts.private ? "private" : "public"})`];
  for (const c of checks) {
    const mark = c.status === "ok" ? "ok" : c.status === "fix" ? "needs fixing" : "unknown";
    lines.push(`- ${c.name}: ${mark}. ${c.detail}`);
    if (c.status !== "ok" && c.manual) lines.push(`  By hand: ${c.manual}`);
    if (c.fix) lines.push(`  With gh: gh ${c.fix.argv.join(" ")}`);
    if (c.waysOut) {
      lines.push(
        `  Way out 1: make it public (gh ${c.waysOut.makePublic.argv.join(" ")}). ${PUBLIC_CONSEQUENCES}`,
        `  Way out 2: ${c.waysOut.upgrade.summary} ${c.waysOut.upgrade.url}`,
      );
    }
  }
  return lines;
}
