import { existsSync, mkdirSync, mkdtempSync, renameSync, rmdirSync, rmSync } from "node:fs";
import { basename, dirname, isAbsolute, join, normalize, resolve } from "node:path";
import { noGitLoginHint } from "../ci/git.js";
import type { Template } from "../templates.js";
import { RTL_BASELINE_INPUTS } from "./checks.js";
import { customizeProject, fieldProblems, ProjectError, type ProjectFields } from "./customize.js";
import { workflowFacts } from "./detect.js";
import { digest, Fingerprinter } from "./fingerprint.js";
import { checkLocation, parentsQuestion, repoQuestion, shellPath } from "./location.js";
import { type ProjectManifest, type ShuttleChoice, writeManifest } from "./manifest.js";
import { githubRepoProblems } from "./naming.js";
import { PINS_TODO } from "./pinout.js";
import { defaultRunner, type Runner } from "./run.js";

export interface GithubTarget {
  /** "name" (under the signed-in account) or "owner/name". */
  repo: string;
  visibility: "private" | "public";
  /**
   * "empty" (the default): TapeLoop creates the repository empty and its first commit is the
   * project's, pushed after the user confirms. "template": `gh repo create --template`, which adds
   * GitHub's own first commit (ADR 0002, Amendments, 2026-11-25).
   */
  mode?: GithubMode;
}

/**
 * What template mode costs, said before creation and after it (finding F1 of the 2026-11-25
 * end-to-end test): GitHub's first commit is the bare template, whose checks fail, and GitHub
 * authors it with the account's primary email unless the user keeps their email private.
 */
export const TEMPLATE_MODE_WARNINGS = [
  "GitHub's own first commit is the template as shipped, and GitHub runs the template's checks on it at once: gds and docs fail on the bare template. That run is not about your design; your commit is checked when you push it.",
  'GitHub authors that first commit with your account\'s primary email address unless "Keep my email addresses private" is on (https://github.com/settings/emails).',
];

export interface ProjectRequest {
  template: Template;
  fields: ProjectFields;
  /** Where the project ends up, absolute (location.ts). Must not exist, or be an empty directory. */
  targetDir: string;
  /** What the user typed for the directory, when they typed one: shown beside targetDir. */
  typedDir?: string;
  /**
   * What the user agreed to when asked (location.ts, checkLocation): creating directories that do
   * not exist yet, and creating the project inside an existing git repository. Without it, either
   * is a reason to refuse.
   */
  allow?: { parents?: boolean; insideRepo?: boolean };
  /**
   * Also create a GitHub repository: empty by default; from the template with
   * `gh repo create --template` when `mode` is "template" and the template's upstream HEAD equals
   * the pin, otherwise empty (see GithubMode).
   */
  github?: GithubTarget;
  /**
   * The shuttle the user aims for and whether they hold a tile, recorded in project.json as their
   * intention (ADR 0002, Amendments, 2026-11-27). Absent: nothing recorded, as before.
   */
  shuttleChoice?: Omit<ShuttleChoice, "chosen">;
}

/**
 * How the GitHub repository was made. "empty" (the default): created empty, and the local project
 * (pinned commit, fresh history) is its first push. "template": asked for, `gh repo create
 * --template`, cloned and checked against the pin, so the project's commit sits on top of GitHub's
 * initial commit; it falls back to "empty" when the template has moved past the pin, which
 * `--template` cannot select.
 */
export type GithubMode = "template" | "empty";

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
  githubMode?: GithubMode;
  /** Template mode was asked for, but the template had moved past the pin, so it is empty. */
  upstreamMoved?: boolean;
  /** No pin was named: they are planned later (ADR 0002, Amendments, 2026-11-27). */
  pinsLater?: boolean;
  warnings: string[];
}

export interface CreateDeps {
  run?: Runner;
  /** Progress lines, one step at a time. */
  log?: (line: string) => void;
  sleep?: (ms: number) => Promise<void>;
  /** Attempts to clone a repository GitHub is still generating from the template. */
  cloneAttempts?: number;
  /** The creation time written to .tapeloop/project.json. */
  now?: () => Date;
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** The nearest directory at or above `dir` (absolute) that exists. */
function nearestExisting(dir: string): string {
  let d = dir;
  while (!existsSync(d) && dirname(d) !== d) d = dirname(d);
  return d;
}

/**
 * Problems with the target directory (location.ts, checkLocation), including what the user would
 * be asked about and has not agreed to. An empty list means a project can be created there.
 */
export function targetProblems(
  targetDir: string,
  allow: ProjectRequest["allow"] = {},
  home?: string,
): string[] {
  const check = checkLocation(targetDir, home === undefined ? {} : { home });
  const problems = [...check.problems];
  if (problems.length > 0) return problems;
  if (check.parents.length > 0 && !allow.parents)
    problems.push(
      `${parentsQuestion(check.parents)} Create them first (mkdir -p ${shellPath(dirname(targetDir))}), or pass --parents to have TapeLoop create them.`,
    );
  if (check.repo && !allow.insideRepo)
    problems.push(
      `${repoQuestion(targetDir, check.repo)} Choose a directory outside it, or pass --inside-repo to create it there anyway.`,
    );
  return problems;
}

/** Every problem with a request that can be found without touching the network. */
export function requestProblems(req: ProjectRequest, home?: string): string[] {
  return [
    ...fieldProblems(req.template, req.fields),
    ...targetProblems(req.targetDir, req.allow, home),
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

async function git(run: Runner, args: string[], cwd: string, what = `git ${args[0]}`) {
  const r = await run("git", args, { cwd });
  if (r.code !== 0) throw new ProjectError(`${what} failed: ${(r.stderr || r.stdout).trim()}`);
  return r.stdout.trim();
}

/** The template's upstream HEAD, or undefined when it cannot be read. */
async function upstreamHead(
  run: Runner,
  repository: string,
  cwd: string,
): Promise<string | undefined> {
  const r = await run("git", ["ls-remote", repository, "HEAD"], { cwd });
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

async function checkGh(run: Runner, cwd: string): Promise<void> {
  const auth = await run("gh", ["auth", "status"], { cwd });
  if (auth.code === 127)
    throw new ProjectError("The GitHub CLI (gh) is not installed. See https://cli.github.com.");
  if (auth.code !== 0)
    throw new ProjectError("The GitHub CLI is not signed in. Run `gh auth login`, then try again.");
}

/** Runs `gh repo create` with the given arguments and returns the new repository's URL. */
async function ghRepoCreate(
  run: Runner,
  target: GithubTarget,
  args: string[],
  cwd: string,
): Promise<string> {
  const created = await run(
    "gh",
    ["repo", "create", target.repo, `--${target.visibility}`, ...args],
    {
      cwd,
    },
  );
  if (created.code !== 0) {
    throw new ProjectError(`gh repo create failed: ${(created.stderr || created.stdout).trim()}`);
  }
  const printed = /https:\/\/github\.com\/\S+/.exec(`${created.stdout}\n${created.stderr}`)?.[0];
  return printed?.replace(/\.git$/, "") ?? target.repo;
}

/** `gh repo create --template`, then clone the new repository and check it matches the pin. */
async function createOnGithub(
  run: Runner,
  req: ProjectRequest & { github: GithubTarget },
  work: string,
  deps: Required<Pick<CreateDeps, "sleep" | "cloneAttempts" | "log">>,
): Promise<string> {
  const { template, github: target } = req;
  deps.log(`Creating GitHub repository ${target.repo} from ${template.githubRepo}`);
  const url = await ghRepoCreate(
    run,
    target,
    ["--template", template.githubRepo, "--description", req.fields.description],
    dirname(work),
  );

  // GitHub fills a repository created from a template asynchronously, so the first clone can be
  // empty. Retry until HEAD exists.
  for (let attempt = 1; ; attempt++) {
    rmSync(work, { recursive: true, force: true });
    const clone = await run("gh", ["repo", "clone", url, work, "--", "-q"], { cwd: dirname(work) });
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
 * Creates an empty repository with the local project as its source: gh adds it as the `origin`
 * remote and pushes nothing.
 */
async function createEmptyOnGithub(
  run: Runner,
  req: ProjectRequest & { github: GithubTarget },
  work: string,
  log: (line: string) => void,
): Promise<string> {
  log(`Creating empty GitHub repository ${req.github.repo}`);
  return ghRepoCreate(
    run,
    req.github,
    ["--description", req.fields.description, "--source", work, "--remote", "origin"],
    work,
  );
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
  if (!isAbsolute(req.targetDir))
    throw new ProjectError(`The project directory must be an absolute path: ${req.targetDir}.`);
  const targetDir = normalize(req.targetDir);
  // Checks that run before the project exists run in the nearest folder above it that does.
  const near = nearestExisting(dirname(targetDir));
  const { template } = req;

  const problems = requestProblems({ ...req, targetDir });
  if (problems.length > 0) throw new ProjectError(problems.join(" "));

  // Without git, every later step fails, and the upstream check would blame the network.
  const gitVersion = await run("git", ["--version"], { cwd: near });
  if (gitVersion.code !== 0) {
    throw new ProjectError(
      "git is not installed, and every project is a git repository. Install it from https://git-scm.com/downloads or with your system's package manager, then try again. tapeloop doctor checks everything TapeLoop needs.",
    );
  }
  const warnings: string[] = [];
  if (req.github) await checkGh(run, near);
  log(`Checking ${template.githubRepo} upstream`);
  const head = await upstreamHead(run, template.repository, near);
  let mode: GithubMode = req.github?.mode === "template" ? "template" : "empty";
  let upstreamMoved = false;
  if (head === undefined) {
    warnings.push(`Could not read ${template.repository}. Check your network connection.`);
  } else if (head !== template.pin.commit) {
    const moved = `${template.githubRepo} has changed since TapeLoop pinned ${short(template.pin.commit)} (upstream is now ${short(head)}): ${compareUrl(template, head)}`;
    if (req.github && mode === "template") {
      mode = "empty";
      upstreamMoved = true;
      warnings.push(
        `${moved}. gh repo create --template copies the latest files, not the pinned commit, so the GitHub repository is created empty and the project, at the pinned commit, is pushed to it only when you confirm.`,
      );
    } else {
      warnings.push(`${moved}. The new project uses the pinned commit.`);
    }
  }
  if (req.github && mode === "template") warnings.push(...TEMPLATE_MODE_WARNINGS);

  // Directories the user agreed to have created (allow.parents), outermost first; removed again,
  // when still empty, if creation fails.
  const parent = dirname(targetDir);
  const madeParents = checkLocation(targetDir).parents;
  for (const d of madeParents) mkdirSync(d);
  let created = false;
  const scratch = mkdtempSync(join(parent, `.tapeloop-new-${basename(targetDir)}-`));
  const work = join(scratch, "project");
  try {
    let githubUrl: string | undefined;
    const github = req.github ? { ...req, github: req.github } : undefined;
    if (github && mode === "template") {
      githubUrl = await createOnGithub(run, github, work, {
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
    writeManifest(
      work,
      projectManifest(template, work, (deps.now ?? (() => new Date()))(), req.shuttleChoice),
    );

    await git(run, ["add", "-A"], work);
    const commit = await run("git", ["commit", "-q", "-m", commitMessage(req)], { cwd: work });
    const committed = commit.code === 0;
    if (!committed) {
      warnings.push(
        "Git could not commit (set user.name and user.email with git config). The files are staged; commit them yourself.",
      );
    }
    // Last network step, so a local failure never leaves an empty repository behind.
    if (github && mode === "empty") githubUrl = await createEmptyOnGithub(run, github, work, log);

    // rename() replaces an empty directory atomically on POSIX, but fails with EPERM/EEXIST on Windows.
    const existedEmpty = process.platform === "win32" && existsSync(targetDir);
    if (existedEmpty) rmdirSync(targetDir);
    try {
      renameSync(work, targetDir);
    } catch (err) {
      if (existedEmpty && !existsSync(targetDir)) {
        try {
          mkdirSync(targetDir);
        } catch {
          // Best-effort restore of the original empty directory.
        }
      }
      throw err;
    }
    created = true;
    log(`Created ${targetDir}`);
    return {
      dir: targetDir,
      templateId: template.id,
      commit: template.pin.commit,
      previousTopModule: custom.previousTopModule,
      changedFiles: custom.changedFiles,
      committed,
      ...(githubUrl === undefined ? {} : { githubUrl, githubMode: mode }),
      ...(upstreamMoved ? { upstreamMoved } : {}),
      ...(Object.keys(req.fields.pins).length === 0 ? { pinsLater: true } : {}),
      warnings,
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
    if (!created) {
      for (const d of [...madeParents].reverse()) {
        try {
          rmdirSync(d);
        } catch {
          break; // Not empty: something else was put there.
        }
      }
    }
  }
}

/**
 * What .tapeloop/project.json records for a project created from `template` in `dir`, after
 * customisation. It goes into the project's first commit.
 */
export function projectManifest(
  template: Template,
  dir: string,
  now: Date,
  choice?: Omit<ShuttleChoice, "chosen">,
): ProjectManifest {
  // The PDK is read from the project's own build workflow, never assumed (AGENTS.md).
  const pdks = workflowFacts(dir).pdks;
  if (pdks.length !== 1 || pdks[0] !== template.pin.pdk) {
    throw new ProjectError(
      `Expected the template's workflows to build for ${template.pin.pdk}; they name ${pdks.join(", ") || "no PDK"}.`,
    );
  }
  return {
    schemaVersion: 1,
    template: template.id,
    pdk: pdks[0],
    createdFrom: {
      repository: template.repository,
      commit: template.pin.commit,
      shuttle: template.pin.shuttle,
    },
    createdAt: now.toISOString(),
    baseline: { src: digest(new Fingerprinter(dir).fingerprint(RTL_BASELINE_INPUTS)) },
    ...(choice ? { shuttleChoice: { ...choice, chosen: now.toISOString().slice(0, 10) } } : {}),
  };
}

export const PUSH_COMMAND = "git push -u origin HEAD";

/**
 * The distinct author emails of the commits in `range` (git log's range syntax), for a push
 * confirmation to a public repository: what the repository will show (ADR 0002, Amendments).
 */
export async function commitAuthors(
  dir: string,
  range: string,
  run: Runner = defaultRunner,
): Promise<string[]> {
  const r = await run("git", ["log", "--format=%ae", range], { cwd: dir });
  if (r.code !== 0) return [];
  return [
    ...new Set(
      r.stdout
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean),
    ),
  ];
}

/** Pushes the project's first commit to its GitHub repository. Call only after the user confirms. */
export async function pushProject(dir: string, run: Runner = defaultRunner): Promise<void> {
  const r = await run("git", ["push", "-q", "-u", "origin", "HEAD"], { cwd: dir });
  if (r.code === 0) return;
  const out = (r.stderr || r.stdout).trim();
  throw new ProjectError(noGitLoginHint(out) ?? `git push failed: ${out}`);
}

/** Said once a project is created with its pins planned later. */
export const PINS_LATER_NOTE = `Pins: not named yet, so the info stage stays in progress until they are; ${PINS_TODO}.`;

/**
 * Said before a push while no pin is named (/ship, and /new-project's first push): Tiny Tapeout's
 * docs check fails on such a commit.
 */
export const PINS_PUSH_WARNING = `No pin is named in info.yaml yet, so the template's docs job will fail on this push (Tiny Tapeout's check needs at least one). To avoid it, stop here and ${PINS_TODO}; or push anyway and name them later.`;

/**
 * What to say once a project exists: its absolute path, and the exact command to start working
 * there. Inside a session the session stays where it was started, so it says that too.
 */
export function createdSummary(
  created: CreatedProject,
  cwd: string,
  pushed = false,
  inSession = false,
): string[] {
  const lines = [
    `Created ${created.dir} from ${created.templateId} at ${short(created.commit)}; top module ${created.previousTopModule} renamed in ${created.changedFiles.join(", ")}.`,
  ];
  for (const w of created.warnings) lines.push(`Warning: ${w}`);
  if (created.pinsLater) lines.push(PINS_LATER_NOTE);
  const cd = `cd ${shellPath(created.dir)}`;
  if (created.githubUrl) {
    lines.push(
      pushed
        ? `GitHub repository: ${created.githubUrl} (first commit pushed).`
        : `GitHub repository: ${created.githubUrl}${created.githubMode === "empty" ? " (empty)" : ""}. The project's first commit is not pushed; push it with: ${cd} && ${PUSH_COMMAND}`,
    );
  }
  lines.push(
    inSession && resolve(cwd, ".") !== created.dir
      ? `This session stays in ${resolve(cwd, ".")}. To work on the project, run: ${cd} && tapeloop`
      : `Next: ${cd} && tapeloop`,
  );
  return lines;
}
