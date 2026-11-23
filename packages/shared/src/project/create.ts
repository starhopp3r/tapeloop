import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import type { Template } from "../templates.js";
import { customizeProject, fieldProblems, ProjectError, type ProjectFields } from "./customize.js";
import { githubRepoProblems } from "./naming.js";
import { defaultRunner, type Runner } from "./run.js";

export interface GithubTarget {
  /** "name" (under the signed-in account) or "owner/name". */
  repo: string;
  visibility: "private" | "public";
}

export interface ProjectRequest {
  template: Template;
  fields: ProjectFields;
  /** Where the project ends up. Must not exist, or be an empty directory. */
  targetDir: string;
  /** Create a GitHub repository from the template with `gh repo create --template`. */
  github?: GithubTarget;
}

export interface CreatedProject {
  dir: string;
  templateId: string;
  commit: string;
  previousTopModule: string;
  changedFiles: string[];
  /** False when git has no user identity: the files are staged but not committed. */
  committed: boolean;
  /** The new repository's URL, for GitHub projects. Nothing has been pushed to it. */
  githubUrl?: string;
  warnings: string[];
}

export interface CreateDeps {
  run?: Runner;
  /** Progress lines, one step at a time. */
  log?: (line: string) => void;
  sleep?: (ms: number) => Promise<void>;
  /** Attempts to clone a repository GitHub is still generating from the template. */
  cloneAttempts?: number;
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Problems with the target directory. An empty list means a project can be created there. */
export function targetProblems(targetDir: string): string[] {
  if (!existsSync(targetDir)) return [];
  if (!statSync(targetDir).isDirectory()) return [`${targetDir} exists and is not a directory.`];
  if (readdirSync(targetDir).length > 0) return [`${targetDir} already exists and is not empty.`];
  return [];
}

/** Every problem with a request that can be found without touching the network. */
export function requestProblems(req: ProjectRequest): string[] {
  return [
    ...fieldProblems(req.template, req.fields),
    ...targetProblems(req.targetDir),
    ...(req.github ? githubRepoProblems(req.github.repo) : []),
  ];
}

function short(commit: string): string {
  return commit.slice(0, 12);
}

function commitMessage(req: ProjectRequest): string {
  return `Create ${req.fields.title} from ${req.template.githubRepo} at ${short(req.template.pin.commit)}

Template: ${req.template.repository}
Commit: ${req.template.pin.commit}
Top module: ${req.fields.topModule}
Tiles: ${req.fields.tiles}`;
}

async function git(run: Runner, args: string[], cwd?: string, what = `git ${args[0]}`) {
  const r = await run("git", args, cwd === undefined ? {} : { cwd });
  if (r.code !== 0) throw new ProjectError(`${what} failed: ${(r.stderr || r.stdout).trim()}`);
  return r.stdout.trim();
}

/** The template's upstream HEAD, or undefined when it cannot be read. */
async function upstreamHead(run: Runner, repository: string): Promise<string | undefined> {
  const r = await run("git", ["ls-remote", repository, "HEAD"]);
  if (r.code !== 0) return undefined;
  return /^([0-9a-f]{40})\s+HEAD$/m.exec(r.stdout)?.[1];
}

function compareUrl(template: Template, head: string): string {
  return `${template.repository}/compare/${short(template.pin.commit)}...${short(head)}`;
}

/** Plain clone at the pinned commit, with the template's history removed. */
async function fetchPinned(run: Runner, template: Template, work: string): Promise<void> {
  mkdirSync(work);
  await git(run, ["init", "-q"], work);
  await git(
    run,
    ["fetch", "-q", "--depth", "1", template.repository, template.pin.commit],
    work,
    "Fetching the template",
  );
  await git(run, ["checkout", "-q", "FETCH_HEAD"], work);
  const head = await git(run, ["rev-parse", "HEAD"], work);
  if (head !== template.pin.commit) {
    throw new ProjectError(`Fetched ${head}, expected the pinned commit ${template.pin.commit}.`);
  }
  rmSync(join(work, ".git"), { recursive: true, force: true });
  await git(run, ["init", "-q", "--initial-branch=main"], work);
}

/** `gh repo create --template`, then clone the new repository and check it matches the pin. */
async function createOnGithub(
  run: Runner,
  template: Template,
  target: GithubTarget,
  work: string,
  deps: Required<Pick<CreateDeps, "sleep" | "cloneAttempts" | "log">>,
): Promise<string> {
  const auth = await run("gh", ["auth", "status"]);
  if (auth.code === 127)
    throw new ProjectError("The GitHub CLI (gh) is not installed. See https://cli.github.com.");
  if (auth.code !== 0)
    throw new ProjectError("The GitHub CLI is not signed in. Run `gh auth login`, then try again.");

  deps.log(`Creating GitHub repository ${target.repo} from ${template.githubRepo}`);
  const created = await run("gh", [
    "repo",
    "create",
    target.repo,
    "--template",
    template.githubRepo,
    `--${target.visibility}`,
  ]);
  if (created.code !== 0) {
    throw new ProjectError(`gh repo create failed: ${(created.stderr || created.stdout).trim()}`);
  }
  const url =
    /https:\/\/github\.com\/\S+/.exec(created.stdout)?.[0]?.replace(/\.git$/, "") ?? target.repo;

  // GitHub fills a repository created from a template asynchronously, so the first clone can be
  // empty. Retry until HEAD exists.
  for (let attempt = 1; ; attempt++) {
    rmSync(work, { recursive: true, force: true });
    const clone = await run("gh", ["repo", "clone", url, work, "--", "-q"]);
    const head =
      clone.code === 0 ? await run("git", ["rev-parse", "HEAD"], { cwd: work }) : undefined;
    if (head?.code === 0) break;
    if (attempt >= deps.cloneAttempts) {
      throw new ProjectError(
        `Created ${url}, but could not clone it: ${(clone.stderr || head?.stderr || "").trim()}. The repository still exists on GitHub.`,
      );
    }
    await deps.sleep(2000 * attempt);
  }

  deps.log(`Checking ${url} against the pinned commit ${short(template.pin.commit)}`);
  await git(
    run,
    ["fetch", "-q", "--depth", "1", template.repository, template.pin.commit],
    work,
    "Fetching the pinned commit",
  );
  const tree = await git(run, ["rev-parse", "HEAD^{tree}"], work);
  const pinnedTree = await git(run, ["rev-parse", "FETCH_HEAD^{tree}"], work);
  if (tree !== pinnedTree) {
    throw new ProjectError(
      `${url} was created from ${template.githubRepo}, but its files differ from the pinned commit ${short(template.pin.commit)}. The repository still exists on GitHub; TapeLoop has not changed it.`,
    );
  }
  return url;
}

/**
 * Creates a project from a template. All work happens in a scratch directory next to the target,
 * which is renamed into place only after every step succeeded, so a failure never leaves a
 * half-renamed project. The scratch directory is removed either way.
 */
export async function createProject(
  req: ProjectRequest,
  deps: CreateDeps = {},
): Promise<CreatedProject> {
  const run = deps.run ?? defaultRunner;
  const log = deps.log ?? (() => {});
  const sleep = deps.sleep ?? realSleep;
  const targetDir = resolve(req.targetDir);
  const { template } = req;

  const problems = requestProblems({ ...req, targetDir });
  if (problems.length > 0) throw new ProjectError(problems.join(" "));

  const warnings: string[] = [];
  log(`Checking ${template.githubRepo} upstream`);
  const head = await upstreamHead(run, template.repository);
  if (head === undefined) {
    warnings.push(`Could not read ${template.repository}. Check your network connection.`);
  } else if (head !== template.pin.commit) {
    const moved = `${template.githubRepo} has changed since TapeLoop pinned ${short(template.pin.commit)} (upstream is now ${short(head)}): ${compareUrl(template, head)}`;
    if (req.github) {
      throw new ProjectError(
        `${moved}. gh repo create --template copies the latest files, not the pinned commit, so TapeLoop will not create the repository. Create a local project instead (it uses the pinned commit), then push it to a new repository yourself.`,
      );
    }
    warnings.push(`${moved}. The new project uses the pinned commit.`);
  }

  const parent = dirname(targetDir);
  mkdirSync(parent, { recursive: true });
  const scratch = mkdtempSync(join(parent, `.tapeloop-new-${basename(targetDir)}-`));
  const work = join(scratch, "project");
  try {
    let githubUrl: string | undefined;
    if (req.github) {
      githubUrl = await createOnGithub(run, template, req.github, work, {
        sleep,
        log,
        cloneAttempts: deps.cloneAttempts ?? 5,
      });
    } else {
      log(`Fetching ${template.githubRepo} at ${short(template.pin.commit)}`);
      await fetchPinned(run, template, work);
    }

    log(`Setting up info.yaml and renaming the top module to ${req.fields.topModule}`);
    const custom = customizeProject(work, template, req.fields);

    await git(run, ["add", "-A"], work);
    const commit = await run("git", ["commit", "-q", "-m", commitMessage(req)], { cwd: work });
    const committed = commit.code === 0;
    if (!committed) {
      warnings.push(
        "Git could not commit (set user.name and user.email with git config). The files are staged; commit them yourself.",
      );
    }

    // rename() replaces an empty directory atomically on POSIX.
    renameSync(work, targetDir);
    log(`Created ${targetDir}`);
    return {
      dir: targetDir,
      templateId: template.id,
      commit: template.pin.commit,
      previousTopModule: custom.previousTopModule,
      changedFiles: custom.changedFiles,
      committed,
      ...(githubUrl === undefined ? {} : { githubUrl }),
      warnings,
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** Pushes the project's first commit to its GitHub repository. Call only after the user confirms. */
export async function pushProject(dir: string, run: Runner = defaultRunner): Promise<void> {
  await git(run, ["push", "-q", "origin", "HEAD"], dir, "git push");
}

/** What to tell the user after createProject, one line per entry. */
export function createdSummary(created: CreatedProject, cwd: string, pushed = false): string[] {
  const rel = relative(cwd, created.dir) || ".";
  const shown = rel.startsWith("..") ? created.dir : rel;
  const lines = [
    `Created ${shown} from ${created.templateId} at ${short(created.commit)}; top module ${created.previousTopModule} renamed in ${created.changedFiles.join(", ")}.`,
  ];
  for (const w of created.warnings) lines.push(`Warning: ${w}`);
  const cd = /\s/.test(shown) ? JSON.stringify(shown) : shown;
  if (created.githubUrl) {
    lines.push(
      pushed
        ? `GitHub repository: ${created.githubUrl} (first commit pushed).`
        : `GitHub repository: ${created.githubUrl}. The project's first commit is not pushed; push it with: cd ${cd} && git push origin HEAD`,
    );
  }
  lines.push(`Next: cd ${cd} && tapeloop`);
  return lines;
}
