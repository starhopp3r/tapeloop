/**
 * `tapeloop doctor` and `/doctor`: is this machine ready to run the project's chip tools?
 *
 * Each check says what it found and, when it fails, offers a fix: the exact commands, shown before
 * anything runs. The caller asks the user and runs them (packages/cli doctor, the eda extension's
 * /doctor). TapeLoop offers fixes for the digital flow's environment, the way
 * https://tinytapeout.com/guides/local-hardening/ sets it up, inside the TapeLoop-managed tool
 * directory. It never installs an analog tool on the host: Magic, netgen and ngspice run locally
 * when installed and otherwise in the pinned analog image, built on the user's agreement
 * (eda/analog-container.ts); xschem and KLayout need a window and are only detected (CLAUDE.md,
 * ADR 0004).
 */
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative } from "node:path";
import { precheckImage } from "../art/precheck.js";
import type { TemplateLive } from "../live/live.js";
import { ciToolsLine, waitingWords } from "../live/words.js";
import { loadPins, type Pins } from "../pins.js";
import { type BoundRunner, type Runner, runIn } from "../project/run.js";
import { parserImage } from "../research/parser.js";
import { ocrLanguages, readResearchSettings, researchDirs } from "../research/settings.js";
import type { Template } from "../templates.js";
import { linkPdk } from "./analog.js";
import {
  ANALOG_TOOL_COMMANDS,
  analogBuildCommand,
  analogBuildFailureNote,
  analogImage,
  type ContainerTool,
  chooseAnalogRunners,
  writeAnalogDockerfile,
} from "./analog-container.js";
import { movedVenvs, planLegacyMove, repairVenvCommand } from "./move-tools.js";
import { shellQuote } from "./process.js";
import {
  chooseSimulator,
  containerRun,
  containerTestVenv,
  simImage,
  writeSimDockerfile,
} from "./sim.js";
import {
  librelaneImage,
  pdkFamily,
  pdkInstalled,
  type ToolDirs,
  testRequirements,
  testVenvFor,
  toolDirs,
  toolEnv,
  venvBin,
} from "./toolenv.js";

export interface FixCommand {
  argv: string[];
  /** Working directory; the project root when omitted. */
  cwd?: string;
}

export interface Fix {
  /** One line: what the fix does. */
  summary: string;
  commands: FixCommand[];
  /** Needs a terminal (sudo, a password, a GUI app): TapeLoop shows it but only the CLI runs it. */
  interactive?: boolean;
  /** Shown before the user decides, such as the files a first commit would contain. */
  preview?: string[];
  /** Said with a failure, such as what a failed image build leaves behind. */
  onFailure?: string;
  /**
   * Runs just before the commands, once the user has agreed: writes files the commands need (the
   * parser image's build context, ADR 0014). A check itself never writes anything.
   */
  prepare?: () => void;
}

export type CheckStatus = "ok" | "warn" | "fail" | "skip";

export interface DoctorCheck {
  id: string;
  name: string;
  status: CheckStatus;
  detail: string;
  /** Further lines of information, such as each image and its size. */
  notes?: string[];
  fix?: Fix;
  /**
   * The analog commands this check is about. It blocks a tool only when the tool runs one of them
   * (ANALOG_TOOL_COMMANDS): a missing ngspice never holds up DRC.
   */
  covers?: readonly string[];
}

export interface DoctorDeps {
  run: Runner;
  dirs?: ToolDirs;
  platform?: string;
  env?: Record<string, string | undefined>;
  home?: string;
  exists?: (path: string) => boolean;
  /** Defaults to data/versions.json. */
  pins?: Pins;
}

/** The reason TapeLoop accepts only Python 3.11 and 3.12, for messages. */
export const PYTHON_REASON =
  "TapeLoop needs Python 3.11 or 3.12: tt-support-tools needs 3.11 or newer (the local hardening guide), and its numpy==1.26.4 pin has no wheels after 3.12";

/** Python versions the managed environment accepts. */
export const PYTHON_MIN = [3, 11] as const;
/**
 * tt-support-tools' requirements.txt pins numpy==1.26.4, which ships wheels for CPython 3.9 to 3.12
 * only, so 3.13 and newer fail to install it. The guide's uv example uses 3.12.
 */
export const PYTHON_MAX = [3, 12] as const;
export const TT_SUPPORT_TOOLS_REPO = "https://github.com/TinyTapeout/tt-support-tools";

/**
 * Where to get the tools TapeLoop needs but never installs on its own. Doctor names them when one
 * is missing and there is no command it can offer.
 */
export const INSTALL_PAGES = {
  git: "https://git-scm.com/downloads",
  gh: "https://cli.github.com",
  docker: "https://docs.docker.com/engine/install/",
  dockerDesktop: "https://docs.docker.com/desktop/",
  colima: "https://github.com/abiosoft/colima",
  python: "https://www.python.org/downloads/",
  uv: "https://docs.astral.sh/uv/getting-started/installation/",
} as const;

/**
 * Checks that need no project, for `tapeloop doctor` anywhere: git, which `tapeloop new` and every
 * project need, and the GitHub CLI, which only GitHub repositories and the CI tools need (so it is
 * a warning, never a failure).
 */
export async function hostChecks(run: BoundRunner): Promise<DoctorCheck[]> {
  const checks: DoctorCheck[] = [];
  const [git, gh] = await Promise.all([
    run("git", ["--version"], { timeoutMs: 10_000 }),
    run("gh", ["auth", "status"], { timeoutMs: 20_000 }),
  ]);
  checks.push(
    git.code === 0
      ? { id: "git-installed", name: "git", status: "ok", detail: firstLine(git.stdout) }
      : {
          id: "git-installed",
          name: "git",
          status: "fail",
          detail: "git is not installed. tapeloop new and every project need it.",
          notes: [
            `Install it from ${INSTALL_PAGES.git} or with your system's package manager, then run tapeloop doctor again.`,
          ],
        },
  );
  const ghUse =
    "Only GitHub repositories and the CI tools (/ship, /ci-setup, the tt_ci_ tools) need it; local projects work without it.";
  if (gh.code === 127) {
    checks.push({
      id: "gh",
      name: "GitHub CLI",
      status: "warn",
      detail: `gh is not installed. ${ghUse}`,
      notes: [`Install it from ${INSTALL_PAGES.gh}, then run gh auth login.`],
    });
  } else if (gh.code !== 0) {
    checks.push({
      id: "gh",
      name: "GitHub CLI",
      status: "warn",
      detail: `gh is not logged in to GitHub (${firstLine(gh.stderr || gh.stdout) || "gh auth status failed"}). ${ghUse}`,
      fix: {
        summary: "Log in to GitHub",
        commands: [{ argv: ["gh", "auth", "login"] }],
        interactive: true,
      },
    });
  } else {
    checks.push({ id: "gh", name: "GitHub CLI", status: "ok", detail: "logged in to GitHub" });
  }
  return checks;
}

export function formatFixCommand(c: FixCommand, root?: string): string {
  const cmd = shellQuote(c.argv);
  if (!c.cwd || c.cwd === root) return cmd;
  return `(cd ${shellQuote([c.cwd])} && ${cmd})`;
}

function versionOk(v: string): boolean {
  const [maj, min] = v.split(".").map(Number) as [number, number];
  return (
    (maj > PYTHON_MIN[0] || (maj === PYTHON_MIN[0] && min >= PYTHON_MIN[1])) &&
    (maj < PYTHON_MAX[0] || (maj === PYTHON_MAX[0] && min <= PYTHON_MAX[1]))
  );
}

const firstLine = (s: string) => s.trim().split("\n")[0]?.trim() ?? "";

interface Ctx {
  root: string;
  template: Template;
  /** `run` is bound to `root`: every check runs in the project (or where doctor was asked). */
  deps: Required<Omit<DoctorDeps, "dirs" | "pins" | "run">> & {
    run: BoundRunner;
    dirs: ToolDirs;
    pins: Pins;
  };
  checks: DoctorCheck[];
  /** Set by the Docker check: the docker command exists, whether or not its daemon answers. */
  dockerInstalled?: boolean;
}

async function which(ctx: Ctx, name: string): Promise<boolean> {
  const r = await ctx.deps.run(name, ["--version"], { timeoutMs: 10_000, env: ctx.deps.env });
  return r.code !== 127;
}

function add(ctx: Ctx, check: DoctorCheck): DoctorCheck {
  ctx.checks.push(check);
  return check;
}

function brewOrApt(ctx: Ctx, summary: string, brew: string[], apt: string[]): Fix | undefined {
  if (ctx.deps.platform === "darwin") {
    return { summary, commands: [{ argv: ["brew", "install", ...brew] }] };
  }
  if (ctx.deps.platform === "linux") {
    return {
      summary,
      commands: [{ argv: ["sudo", "apt-get", "install", "-y", ...apt] }],
      interactive: true,
    };
  }
  return undefined;
}

/**
 * Adds the project's tt/ to the repository's local exclude file (`git rev-parse --git-path
 * info/exclude`, usually .git/info/exclude), anchored at the project's path in the repository.
 * Never touches the template's .gitignore. Returns the exclude file's path, project-relative when
 * it is inside the project, or undefined when the project is not in a git repository.
 */
export async function excludeTt(ctx: Pick<Ctx, "root" | "deps">): Promise<string | undefined> {
  const git = (args: string[]) =>
    ctx.deps.run("git", ["-C", ctx.root, ...args], { timeoutMs: 10_000, env: ctx.deps.env });
  const where = await git(["rev-parse", "--git-path", "info/exclude"]);
  const prefix = await git(["rev-parse", "--show-prefix"]);
  if (where.code !== 0 || prefix.code !== 0) return undefined;
  const rel = firstLine(where.stdout);
  if (!rel) return undefined;
  const file = isAbsolute(rel) ? rel : join(ctx.root, rel);
  const entry = `/${firstLine(prefix.stdout)}tt/`;
  const text = existsSync(file) ? readFileSync(file, "utf8") : "";
  if (!text.split(/\r?\n/).includes(entry)) {
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(
      file,
      `${text === "" || text.endsWith("\n") ? "" : "\n"}# Added by TapeLoop: the tt-support-tools checkout.\n${entry}\n`,
    );
  }
  const shown = relative(ctx.root, file);
  return shown.startsWith("..") ? file : shown;
}

async function dockerCheck(ctx: Ctx): Promise<boolean> {
  const { run, env } = ctx.deps;
  const info = await run("docker", ["info", "--format", "{{.ServerVersion}}"], {
    timeoutMs: 20_000,
    env,
  });
  ctx.dockerInstalled = info.code !== 127;
  if (info.code === 0) {
    add(ctx, {
      id: "docker",
      name: "Docker",
      status: "ok",
      detail: `running (server ${firstLine(info.stdout)})`,
    });
    return true;
  }
  if (info.code === 127) {
    add(ctx, {
      id: "docker",
      name: "Docker",
      status: "fail",
      detail:
        "the docker command is not installed. The guide needs a recent Docker: LibreLane runs in a container.",
      notes: [
        ctx.deps.platform === "darwin"
          ? `On macOS, Colima (${INSTALL_PAGES.colima}) or Docker Desktop (${INSTALL_PAGES.dockerDesktop}) provides it. TapeLoop never installs Docker itself.`
          : `Install Docker Engine: ${INSTALL_PAGES.docker}. TapeLoop never installs Docker itself.`,
      ],
    });
    return false;
  }
  // The current context does not answer. Another context may (Colima, Docker Desktop).
  const ls = await run("docker", ["context", "ls", "--format", "{{json .}}"], {
    timeoutMs: 10_000,
    env,
  });
  const contexts = ls.stdout
    .split("\n")
    .filter((l) => l.trim().startsWith("{"))
    .map((l) => JSON.parse(l) as { Name?: string; Current?: boolean });
  for (const c of contexts) {
    if (!c.Name || c.Current) continue;
    const probe = await run(
      "docker",
      ["--context", c.Name, "info", "--format", "{{.ServerVersion}}"],
      {
        timeoutMs: 20_000,
        env,
      },
    );
    if (probe.code === 0) {
      add(ctx, {
        id: "docker",
        name: "Docker",
        status: "fail",
        detail: `the current Docker context does not answer, but context "${c.Name}" does (server ${firstLine(probe.stdout)}). LibreLane uses the current context.`,
        fix: {
          summary: `Make "${c.Name}" the current Docker context`,
          commands: [{ argv: ["docker", "context", "use", c.Name] }],
        },
      });
      return false;
    }
  }
  const colima = await which(ctx, "colima");
  const fix: Fix | undefined = colima
    ? { summary: "Start Colima's Docker VM", commands: [{ argv: ["colima", "start"] }] }
    : ctx.deps.platform === "darwin" && ctx.deps.exists("/Applications/Docker.app")
      ? { summary: "Start Docker Desktop", commands: [{ argv: ["open", "-a", "Docker"] }] }
      : undefined;
  add(ctx, {
    id: "docker",
    name: "Docker",
    status: "fail",
    detail: `Docker is installed but not running: ${firstLine(info.stderr) || "docker info failed"}`,
    ...(fix ? { fix } : {}),
  });
  return false;
}

interface PythonFound {
  /** An interpreter TapeLoop accepts. */
  /** `real`: the interpreter's real path, which environments are made with (never a link). */
  ok?: { argv0: string; version: string; real?: string };
  /** Every interpreter found, accepted or not. */
  seen: { argv0: string; version: string }[];
}

/** Finds a Python 3.11 or 3.12 the managed environments can be made from. */
async function findPython(ctx: Ctx): Promise<PythonFound> {
  const seen: PythonFound["seen"] = [];
  const candidates =
    ctx.deps.platform === "win32"
      ? ["python3.12", "python3.11", "python3", "python"]
      : ["python3.12", "python3.11", "python3"];
  for (const name of candidates) {
    const r = await ctx.deps.run(
      name,
      [
        "-c",
        "import os, sys; print('%d.%d' % sys.version_info[:2]); print(os.path.realpath(sys.executable))",
      ],
      { timeoutMs: 10_000, env: ctx.deps.env },
    );
    const v = firstLine(r.stdout);
    if (r.code !== 0 || !/^\d+\.\d+$/.test(v)) continue;
    seen.push({ argv0: name, version: v });
    // An environment made through a link (uv's ~/.local/bin/python3.12) records the link's directory
    // as its home and cannot find its standard library (seen 2026-11-27, ADR 0012): use the real path.
    const real = r.stdout.trim().split(/\r?\n/)[1]?.trim();
    if (versionOk(v)) return { ok: { argv0: name, version: v, ...(real ? { real } : {}) }, seen };
  }
  return { seen };
}

function seenText(seen: PythonFound["seen"]): string {
  return seen.length === 0
    ? "no python3 found"
    : `found ${seen.map((p) => `${p.argv0} ${p.version}`).join(", ")}`;
}

/**
 * The files a first commit would hold: untracked files the project's .gitignore (and git's other
 * exclude rules) let through, listed by git itself against a scratch repository. tt/ is left out:
 * it is the tt-support-tools clone, a repository of its own.
 */
async function firstCommitFiles(ctx: Ctx): Promise<string[] | undefined> {
  const scratch = mkdtempSync(join(tmpdir(), "tapeloop-git-preview-"));
  try {
    const init = await ctx.deps.run("git", ["init", "-q", scratch], { timeoutMs: 10_000 });
    if (init.code !== 0) return undefined;
    const ls = await ctx.deps.run(
      "git",
      [
        "--git-dir",
        join(scratch, ".git"),
        "--work-tree",
        ctx.root,
        "ls-files",
        "--others",
        "--exclude-standard",
      ],
      { timeoutMs: 30_000 },
    );
    if (ls.code !== 0) return undefined;
    return ls.stdout
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l !== "" && l !== "tt" && !l.startsWith("tt/"));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** Bytes as "7.5 GB". */
export function formatBytes(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} GB`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(0)} MB`;
  return `${Math.round(n / 1e3)} kB`;
}

/**
 * Every image TapeLoop pulls or builds, from the pins: the LibreLane images, the simulation images,
 * the analog tool image and /chip-art's optional precheck tools image.
 */
export function tapeloopImages(pins: Pins): string[] {
  const librelane = [
    ...new Set(Object.values(pins.templates).flatMap((t) => (t.librelane ? [t.librelane] : []))),
  ];
  return [
    ...librelane.map(librelaneImage),
    pins.simulation.image,
    simImage(pins.simulation).tag,
    analogImage(pins.analog).tag,
    // Optional: /chip-art's real check offers it (ADR 0013).
    precheckImage(pins.precheck, toolDirs()).tag,
    // Optional: deep research's document parser, offered on first use (ADR 0014).
    parserImage(
      pins.research.parser,
      ocrLanguages(readResearchSettings().ocrLanguage),
      researchDirs().parser,
    ).tag,
  ];
}

/**
 * Which of TapeLoop's images are in Docker's storage and how big they are. Docker keeps them, not
 * ~/.tapeloop/toolchain; this says what they cost and how to remove them.
 */
async function imagesReport(ctx: Ctx): Promise<DoctorCheck> {
  const refs = tapeloopImages(ctx.deps.pins);
  const inspected = await Promise.all(
    refs.map(async (ref) => {
      const r = await ctx.deps.run("docker", ["image", "inspect", ref, "--format", "{{.Size}}"], {
        timeoutMs: 20_000,
        env: ctx.deps.env,
      });
      const size = Number(firstLine(r.stdout));
      return { ref, ok: r.code === 0 && Number.isFinite(size), size };
    }),
  );
  const present: { ref: string; size: number }[] = [];
  const missing: string[] = [];
  for (const item of inspected) {
    if (item.ok) present.push({ ref: item.ref, size: item.size });
    else missing.push(item.ref);
  }
  const total = present.reduce((a, b) => a + b.size, 0);
  return {
    id: "images",
    name: "TapeLoop's Docker images",
    status: "ok",
    detail:
      present.length === 0
        ? "none in Docker's storage yet"
        : `${present.length} in Docker's storage, ${formatBytes(total)} in all`,
    notes: [
      ...present.map((p) => `${p.ref}  ${formatBytes(p.size)}`),
      ...missing.map((m) => `${m}  not pulled or built`),
      ...(present.length > 0
        ? [`Remove them with: docker image rm ${present.map((p) => p.ref).join(" ")}`]
        : []),
    ],
  };
}

/** git init and a first commit of the files .gitignore lets through, shown before it runs. */
async function firstCommitFix(ctx: Ctx): Promise<Fix> {
  const files = await firstCommitFiles(ctx);
  const preview =
    files === undefined
      ? ["git could not list the files; the commit holds what `git add -A` adds, minus tt/."]
      : [
          `The first commit will hold these ${files.length} file${files.length === 1 ? "" : "s"} (the project's .gitignore applies; tt/, the tt-support-tools clone, is left out):`,
          ...files.slice(0, 100).map((f) => `  ${f}`),
          ...(files.length > 100 ? [`  and ${files.length - 100} more`] : []),
        ];
  return {
    summary: "Make the project a git repository with a first commit",
    preview,
    commands: [
      { argv: ["git", "init", "-q"] },
      { argv: ["git", "add", "-A", "--", ".", ":(exclude)tt"] },
      { argv: ["git", "commit", "-q", "-m", "Initial commit"] },
    ],
  };
}

export interface DoctorOptions {
  /** Digital: also check the RTL and gate-level test tools and the PNG renderer. Default true. */
  tests?: boolean;
}

/** Runs every check for a project. Checks that depend on a failed one are skipped. */
export async function doctorChecks(
  root: string,
  template: Template,
  deps: DoctorDeps,
  options: DoctorOptions = {},
): Promise<DoctorCheck[]> {
  const ctx: Ctx = {
    root,
    template,
    checks: [],
    deps: {
      run: runIn(deps.run, root),
      dirs: deps.dirs ?? toolDirs(deps.home),
      platform: deps.platform ?? process.platform,
      env: deps.env ?? process.env,
      home: deps.home ?? homedir(),
      exists: deps.exists ?? existsSync,
      pins: deps.pins ?? loadPins(),
    },
  };
  const { run, dirs, exists } = ctx.deps;
  const pin = template.pin;
  const te = toolEnv(pin, { dirs, base: ctx.deps.env, platform: ctx.deps.platform });
  const digital = template.kind === "digital";
  const venvRel = relative(ctx.deps.home, te.venv);
  const venvShown =
    venvRel.startsWith("..") || isAbsolute(venvRel) ? te.venv : `~/${venvRel.replace(/\\/g, "/")}`;

  // The old tool directory is still there (ADR 0004, Amendments, 2026-11-26): every other check
  // would look in the new, empty one and offer to download the PDK and environments again.
  if (legacyToolDirCheck(ctx)) return ctx.checks;

  // Docker: the digital flow's LibreLane runs in a container (guide, step 1 and step 6).
  const dockerOk = digital ? await dockerCheck(ctx) : false;

  // Python environments moved with the tool directory (ADR 0004, Amendments, 2026-11-26) still
  // name the old path in their scripts: repair them in place, nothing downloaded.
  venvPathsCheck(ctx);

  // tt-support-tools in the project's tt/ directory (guide, step 2).
  const ttTool = join(root, "tt", "tt_tool.py");
  const ttOk = exists(ttTool);
  // The templates' .gitignore does not list tt/, so git would show the clone as untracked. TapeLoop
  // leaves the template's file alone and adds tt/ to the repository's own exclude file instead.
  const excluded = ttOk ? await excludeTt(ctx) : undefined;
  add(ctx, {
    id: "tt-support-tools",
    name: "tt-support-tools",
    status: ttOk ? "ok" : "fail",
    detail: ttOk
      ? `tt/tt_tool.py is present${excluded ? `; tt/ is in ${excluded}, so git does not list it` : ""}`
      : "tt/ has no tt_tool.py. The guide clones tt-support-tools' main branch into the project's tt/ directory.",
    ...(ttOk
      ? {}
      : {
          fix: {
            summary: "Clone tt-support-tools into tt/",
            commands: [{ argv: ["git", "clone", TT_SUPPORT_TOOLS_REPO, "tt"] }],
          },
        }),
  });

  // `tt_tool.py --harden` records the project's commit and tt/'s branch and commit
  // (tt-support-tools project.py, get_git_commit_hash and get_tt_tools_version), so both must be
  // git repositories with a commit. A remote is not needed.
  if (digital) {
    const head = await run("git", ["-C", root, "rev-parse", "--verify", "HEAD"], {
      timeoutMs: 10_000,
      env: ctx.deps.env,
    });
    const isRepo = head.code === 0 || exists(join(root, ".git"));
    const ttRepo = !ttOk || exists(join(root, "tt", ".git"));
    const ok = head.code === 0 && ttRepo;
    add(ctx, {
      id: "git",
      name: "Git repository",
      status: ok ? "ok" : "fail",
      detail: ok
        ? "the project and tt/ are git repositories with a commit"
        : !ttRepo
          ? "tt/ is not a git clone; tt_tool.py --harden reads its branch and commit. Replace it with a clone of tt-support-tools."
          : isRepo
            ? "the project has no commit yet; tt_tool.py --harden records the commit it hardened. Commit your work first."
            : "the project is not a git repository; tt_tool.py --harden records the commit it hardened",
      ...(ok || isRepo || !ttRepo ? {} : { fix: await firstCommitFix(ctx) }),
    });
  }

  // The TapeLoop-managed Python environment (guide, step 3).
  const venvPython = te.python;
  let venvOk = false;
  if (exists(venvPython)) {
    const r = await run(
      venvPython,
      [
        "-c",
        "import sys, yaml, gdstk, chevron, frontmatter; print('%d.%d' % sys.version_info[:2])",
      ],
      {
        timeoutMs: 30_000,
        env: te.env,
      },
    );
    const v =
      r.code === 0 && firstLine(r.stdout) !== ""
        ? r
        : await run(venvPython, ["-c", "import sys; print('%d.%d' % sys.version_info[:2])"], {
            timeoutMs: 30_000,
            env: te.env,
          });
    const version = firstLine(v.stdout);
    if (v.code === 0 && !versionOk(version)) {
      // An environment made with another Python is rejected and remade.
      const py = await findPython(ctx);
      const uv = await which(ctx, "uv");
      add(ctx, {
        id: "python",
        name: "Python",
        status: "fail",
        detail: `${venvShown} uses Python ${version}. ${PYTHON_REASON}.`,
        ...(py.ok || uv
          ? {
              fix: {
                summary: `Remake ${venvShown} with Python ${py.ok?.version ?? "3.12"}`,
                commands: [
                  {
                    argv:
                      ctx.deps.platform === "win32"
                        ? [
                            process.execPath,
                            "-e",
                            "require('node:fs').rmSync(process.argv[1], { recursive: true, force: true })",
                            te.venv,
                          ]
                        : ["rm", "-rf", te.venv],
                  },
                  uv && !py.ok
                    ? { argv: ["uv", "venv", "--python", "3.12", "--seed", te.venv] }
                    : {
                        argv: [py.ok?.real ?? py.ok?.argv0 ?? "python3.12", "-m", "venv", te.venv],
                      },
                ],
              },
            }
          : {}),
      });
      venvOk = false;
    } else {
      venvOk = r.code === 0;
      add(ctx, {
        id: "python",
        name: "Python",
        status: "ok",
        detail: `the managed environment uses Python ${version || firstLine(r.stdout) || "(unknown)"}`,
      });
    }
    add(ctx, {
      id: "venv",
      name: "Managed Python environment",
      status: venvOk ? "ok" : ttOk && ctx.checks.at(-1)?.status !== "fail" ? "fail" : "skip",
      detail: venvOk
        ? `${venvShown} has tt-support-tools' requirements`
        : `${venvShown} exists but tt-support-tools' requirements are missing`,
      ...(venvOk || !ttOk
        ? {}
        : {
            fix: {
              summary: "Install tt-support-tools' requirements into the managed environment",
              commands: [
                {
                  argv: [
                    venvPython,
                    "-m",
                    "pip",
                    "install",
                    "-r",
                    join(root, "tt", "requirements.txt"),
                  ],
                },
              ],
            },
          }),
    });
  } else {
    const found = await findPython(ctx);
    const py = found.ok;
    const uv = await which(ctx, "uv");
    const rejected = found.seen.filter((p) => !versionOk(p.version));
    if (py || uv) {
      add(ctx, {
        id: "python",
        name: "Python",
        status: "ok",
        detail: py
          ? `${py.argv0} is Python ${py.version}`
          : `uv will provide Python 3.12 (${seenText(rejected)}, which TapeLoop does not use: ${PYTHON_REASON})`,
      });
    } else {
      const fix: Fix | undefined =
        ctx.deps.platform === "darwin"
          ? {
              summary: "Install Python 3.12 with Homebrew",
              commands: [{ argv: ["brew", "install", "python@3.12"] }],
            }
          : undefined;
      add(ctx, {
        id: "python",
        name: "Python",
        status: "fail",
        detail: `no Python 3.11 or 3.12 (${seenText(found.seen)}; no uv). ${PYTHON_REASON}.`,
        ...(fix
          ? { fix }
          : {
              notes: [
                `Install Python 3.12 (${INSTALL_PAGES.python}) or uv (${INSTALL_PAGES.uv}), which provides 3.12.`,
              ],
            }),
      });
    }
    const create: FixCommand = uv
      ? { argv: ["uv", "venv", "--python", "3.12", "--seed", te.venv] }
      : { argv: [py?.real ?? py?.argv0 ?? "python3.12", "-m", "venv", te.venv] };
    add(ctx, {
      id: "venv",
      name: "Managed Python environment",
      status: ttOk && (py || uv) ? "fail" : "skip",
      detail: `${venvShown} does not exist yet${ttOk ? "" : " (needs tt/ first: its requirements.txt)"}`,
      ...(ttOk && (py || uv)
        ? {
            fix: {
              summary: `Create ${venvShown} and install tt-support-tools' requirements${pin.librelane ? ` and LibreLane ${pin.librelane}` : ""}`,
              commands: [
                create,
                {
                  argv: [
                    venvPython,
                    "-m",
                    "pip",
                    "install",
                    "-r",
                    join(root, "tt", "requirements.txt"),
                  ],
                },
                ...(pin.librelane
                  ? [{ argv: [venvPython, "-m", "pip", "install", `librelane==${pin.librelane}`] }]
                  : []),
              ],
            },
          }
        : {}),
    });
  }

  // CairoSVG loads libcairo at import; macOS needs Homebrew's (guide, step 3, macOS note).
  if (venvOk) {
    const cairo = await run(venvPython, ["-c", "import cairosvg"], {
      timeoutMs: 30_000,
      env: te.env,
    });
    const ok = cairo.code === 0;
    const fix = ok
      ? undefined
      : brewOrApt(
          ctx,
          "Install the cairo library (the guide's macOS step)",
          ["libpng", "qhull", "cairo"],
          ["libcairo2"],
        );
    add(ctx, {
      id: "cairo",
      name: "Cairo library",
      status: ok ? "ok" : "fail",
      detail: ok ? "CairoSVG loads" : "CairoSVG cannot load libcairo, so tt_tool.py does not start",
      ...(fix ? { fix } : {}),
    });
  }

  // LibreLane at the pinned version (guide, step 5).
  let llOk = false;
  if (pin.librelane) {
    if (!venvOk) {
      add(ctx, {
        id: "librelane",
        name: "LibreLane",
        status: "skip",
        detail: "needs the managed Python environment",
      });
    } else {
      const r = await run(venvPython, ["-m", "librelane", "--version"], {
        timeoutMs: 60_000,
        env: te.env,
      });
      const found = /LibreLane v?(\S+)/.exec(r.stdout)?.[1];
      llOk = found === pin.librelane;
      add(ctx, {
        id: "librelane",
        name: "LibreLane",
        status: llOk ? "ok" : "fail",
        detail: found
          ? `${found} installed, ${pin.librelane} pinned for ${template.id}`
          : `not installed; ${pin.librelane} is pinned for ${template.id}`,
        ...(llOk
          ? {}
          : {
              fix: {
                summary: `Install LibreLane ${pin.librelane}`,
                commands: [
                  { argv: [venvPython, "-m", "pip", "install", `librelane==${pin.librelane}`] },
                ],
              },
            }),
      });
    }
  }

  // PDK_ROOT, PDK and LIBRELANE_TAG (guide, step 4). TapeLoop sets them per project for its tools.
  const shell = ctx.deps.env;
  const differs = Object.entries(te.vars)
    .filter(([k]) => ["PDK_ROOT", "PDK", "LIBRELANE_TAG"].includes(k))
    .filter(([k, v]) => shell[k] !== undefined && shell[k] !== v)
    .map(([k]) => `${k}=${shell[k]}`);
  add(ctx, {
    id: "env",
    name: "PDK_ROOT, PDK, LIBRELANE_TAG",
    status: differs.length > 0 ? "warn" : "ok",
    detail: `TapeLoop's tools use PDK_ROOT=${te.pdkRoot} PDK=${te.pdk}${pin.librelane ? ` LIBRELANE_TAG=${pin.librelane}` : ""}${
      differs.length > 0
        ? `. Your shell sets ${differs.join(" ")}, which TapeLoop overrides for this project`
        : ""
    }`,
  });

  // The PDK itself. Digital: the version this LibreLane is tested with (librelane/pdk_hashes.yaml),
  // which LibreLane would otherwise download on the first harden. Analog: the version CI's precheck
  // installs (pin precheckPdk).
  const family = pdkFamily(pin.pdk);
  let pdkVersion: string | undefined = digital ? undefined : (pin.precheckPdk ?? undefined);
  if (digital && llOk) {
    const r = await run(
      venvPython,
      [
        "-c",
        `from librelane.common.misc import get_pdk_hash; print(get_pdk_hash(${JSON.stringify(pin.pdk)}))`,
      ],
      { timeoutMs: 60_000, env: te.env },
    );
    if (r.code === 0) pdkVersion = firstLine(r.stdout);
  }
  const downloaded = pdkVersion
    ? exists(join(te.pdkRoot, "ciel", family, "versions", pdkVersion))
    : false;
  const pdkOk = pdkVersion
    ? pdkInstalled(te.pdkRoot, pin.pdk, pdkVersion)
    : pdkInstalled(te.pdkRoot, pin.pdk);
  const ciel = venvBin(te.venv, "ciel");
  const short = pdkVersion?.slice(0, 12);
  add(ctx, {
    id: "pdk",
    name: `PDK ${pin.pdk}`,
    status: pdkOk ? "ok" : pdkVersion && venvOk ? "fail" : "skip",
    detail: pdkOk
      ? `${pin.pdk}${short ? ` ${short}` : ""} is enabled in ${te.pdkRoot}`
      : pdkVersion
        ? downloaded
          ? `${pin.pdk} ${short} is downloaded but not enabled, so ${te.pdkRoot}/${pin.pdk} does not point at it (the gate-level test and Magic read that path)`
          : `${pin.pdk} ${short} is not in ${te.pdkRoot} yet`
        : `${pin.pdk}: the version is not known until ${digital ? "LibreLane" : "the managed environment"} is installed`,
    ...(pdkOk || !pdkVersion || !venvOk
      ? {}
      : {
          fix: {
            summary: `${downloaded ? "Enable" : "Download and enable"} ${pin.pdk} ${short} with ciel`,
            commands: [
              ...(digital || exists(ciel)
                ? []
                : [{ argv: [venvPython, "-m", "pip", "install", "ciel"] }]),
              { argv: [ciel, "enable", "--pdk-root", te.pdkRoot, "--pdk", pin.pdk, pdkVersion] },
            ],
          },
        }),
  });

  // Analog testbenches include the models through .tapeloop/pdk/<pdk>: recreate it when missing,
  // as after a fresh clone (eda/analog.ts, linkPdk).
  if (!digital && pdkOk) {
    const link = linkPdk(root, te.pdkRoot, pin.pdk);
    add(ctx, {
      id: "pdk-link",
      name: "PDK link for testbenches",
      status: link ? "ok" : "warn",
      detail: link
        ? `${link} points at ${join(te.pdkRoot, pin.pdk)}; testbenches include the models through it`
        : `.tapeloop/pdk/${pin.pdk} is not TapeLoop's link, so testbenches cannot include the models through it. Move it aside and run doctor again.`,
    });
  }

  if (digital && pin.librelane) {
    const image = librelaneImage(pin.librelane);
    if (!dockerOk) {
      add(ctx, { id: "image", name: "LibreLane image", status: "skip", detail: "needs Docker" });
    } else {
      const r = await run("docker", ["image", "inspect", image, "--format", "{{.Id}}"], {
        timeoutMs: 20_000,
        env: shell,
      });
      add(ctx, {
        id: "image",
        name: "LibreLane image",
        status: r.code === 0 ? "ok" : "fail",
        detail:
          r.code === 0
            ? `${image} is pulled`
            : `${image} is not pulled yet; LibreLane would pull it on the first harden`,
        ...(r.code === 0
          ? {}
          : { fix: { summary: `Pull ${image}`, commands: [{ argv: ["docker", "pull", image] }] } }),
      });
    }
    if (dockerOk) add(ctx, await imagesReport(ctx));
    // LibreLane mounts the home directory and the working directory into its container
    // (librelane/container.py). Docker VMs such as Colima share only the home directory by default.
    const rel = relative(ctx.deps.home, root);
    if (rel.startsWith("..") || isAbsolute(rel)) {
      add(ctx, {
        id: "mount",
        name: "Project location",
        status: "warn",
        detail: `${root} is outside your home directory. If Docker runs in a VM (Colima, Docker Desktop), the VM must share this path or LibreLane cannot see the project.`,
      });
    }
  }

  if (digital && (options.tests ?? true)) {
    // RTL and gate-level tests: cocotb with Icarus Verilog (test/Makefile, SIM ?= icarus), locally
    // when it is installed, otherwise in the pinned simulation image.
    const simPin = ctx.deps.pins.simulation;
    const img = simImage(simPin);
    const choice = await chooseSimulator(run, simPin, shell);
    const sim = choice.simulator;
    if (sim?.mode === "local") {
      add(ctx, {
        id: "simulator",
        name: "Simulator",
        status: "ok",
        detail: `tests run locally with ${sim.version}`,
      });
    } else if (sim?.mode === "docker") {
      add(ctx, {
        id: "simulator",
        name: "Simulator",
        status: "ok",
        detail: `tests run in the container ${img.tag} (Icarus Verilog ${simPin.iverilog} for RTL tests, ${simPin.gateLevel.tag.replace(/^v/, "")} for gate-level tests, as CI), because Icarus Verilog is not installed locally`,
      });
    } else if (choice.dockerRunning) {
      const context = writeSimDockerfile(dirs, img);
      add(ctx, {
        id: "simulator",
        name: "Simulator",
        status: "fail",
        detail: `Icarus Verilog is not installed locally, so tests run in the container ${img.tag}, which is not built yet. Installing Icarus Verilog instead makes them run locally.`,
        fix: {
          summary: `Build the simulation image ${img.tag} from ${simPin.image} (pulled if missing) with Icarus Verilog ${simPin.iverilog} for RTL tests and ${simPin.gateLevel.tag.replace(/^v/, "")} for gate-level tests, built from ${simPin.gateLevel.repository} at ${simPin.gateLevel.tag} (about 4 minutes)`,
          commands: [{ argv: ["docker", "build", "-t", img.tag, context] }],
        },
      });
    } else if (ctx.dockerInstalled) {
      // Docker is installed but its daemon does not answer: starting it is the fix, and the tests
      // then run in the pinned image as before. Installing a simulator on the host instead would
      // change which Icarus Verilog runs them (found in the 2026-11-25 end-to-end test, where a
      // stopped Colima was answered with `brew install icarus-verilog`).
      const docker = ctx.checks.find((c) => c.id === "docker");
      add(ctx, {
        id: "simulator",
        name: "Simulator",
        status: "fail",
        detail: `Docker is not running, so the tests cannot run in the simulation container ${img.tag}. Start Docker${docker?.fix ? ` (${docker.fix.summary.toLowerCase()})` : ""}; Icarus Verilog installed on this machine would also do, but runs a different version from the pin.`,
        ...(docker?.fix ? { fix: docker.fix } : {}),
      });
    } else {
      const ivFix = brewOrApt(ctx, "Install Icarus Verilog", ["icarus-verilog"], ["iverilog"]);
      add(ctx, {
        id: "simulator",
        name: "Simulator",
        status: "fail",
        detail: `Icarus Verilog is not installed and Docker is ${ctx.dockerInstalled === false ? "not installed" : "not available"}. Install Icarus Verilog to run tests locally, or Docker to run them in the pinned simulation container with the versions CI uses.`,
        ...(ivFix ? { fix: ivFix } : {}),
      });
    }
    const req = testRequirements(root);
    if (req !== undefined) {
      const tv = testVenvFor(dirs, req);
      const reqPath = join(root, "test", "requirements.txt");
      if (sim?.mode === "docker") {
        const cv = containerTestVenv(tv, img.tag);
        const ok = exists(join(cv, "bin", "python"));
        add(ctx, {
          id: "cocotb",
          name: "cocotb environment",
          status: ok ? "ok" : "fail",
          detail: ok
            ? `${cv} has test/requirements.txt installed, for the container`
            : `test/requirements.txt is not installed for the container yet (${cv})`,
          ...(ok
            ? {}
            : {
                fix: {
                  summary: "Create the container's test environment from test/requirements.txt",
                  commands: [
                    {
                      argv: containerRun({
                        image: img.tag,
                        name: `tapeloop-cocotb-setup-${process.pid}`,
                        cwd: root,
                        root,
                        home: ctx.deps.home,
                        env: {},
                        command: [
                          "sh",
                          "-c",
                          `python3 -m venv ${shellQuote([cv])} && ${shellQuote([`${cv}/bin/python`])} -m pip install -r ${shellQuote([reqPath])}`,
                        ],
                      }),
                    },
                  ],
                },
              }),
        });
      } else if (sim?.mode === "local") {
        const tvPython = venvBin(tv, "python");
        const tvOk =
          exists(tvPython) &&
          (await run(tvPython, ["-c", "import cocotb"], { timeoutMs: 30_000 })).code === 0;
        const uv = await which(ctx, "uv");
        const py = uv ? undefined : (await findPython(ctx)).ok;
        add(ctx, {
          id: "cocotb",
          name: "cocotb environment",
          status: tvOk ? "ok" : uv || py ? "fail" : "skip",
          detail: tvOk
            ? `${tv} has test/requirements.txt installed`
            : uv || py
              ? `test/requirements.txt is not installed in ${tv} yet (the guide: pip install -r requirements.txt)`
              : `needs Python 3.11 or 3.12 or uv to make ${tv}`,
          ...(tvOk || !(uv || py)
            ? {}
            : {
                fix: {
                  summary: "Create the test environment from test/requirements.txt",
                  commands: [
                    uv
                      ? { argv: ["uv", "venv", "--python", "3.12", "--seed", tv] }
                      : { argv: [py?.real ?? py?.argv0 ?? "python3.12", "-m", "venv", tv] },
                    { argv: [tvPython, "-m", "pip", "install", "-r", reqPath] },
                  ],
                },
              }),
        });
      } else {
        add(ctx, {
          id: "cocotb",
          name: "cocotb environment",
          status: "skip",
          detail: "needs a simulator",
        });
      }
    }
    // PNG render (guide: librsvg2-bin and pngquant).
    const rsvg = await run("rsvg-convert", ["--version"], { timeoutMs: 10_000, env: shell });
    const pq = await run("pngquant", ["--version"], { timeoutMs: 10_000, env: shell });
    const renderOk = rsvg.code === 0 && pq.code === 0;
    const renderFix = renderOk
      ? undefined
      : brewOrApt(
          ctx,
          "Install the PNG render tools",
          ["librsvg", "pngquant"],
          ["librsvg2-bin", "pngquant"],
        );
    add(ctx, {
      id: "render",
      name: "PNG render tools",
      status: renderOk ? "ok" : "warn",
      detail: renderOk
        ? "rsvg-convert and pngquant are installed"
        : `missing ${[rsvg.code === 0 ? "" : "rsvg-convert", pq.code === 0 ? "" : "pngquant"].filter(Boolean).join(" and ")}; only tt_render needs them`,
      ...(renderFix ? { fix: renderFix } : {}),
    });
  }

  if (!digital) await analogToolChecks(ctx);
  return ctx.checks;
}

/** An analog tool and how to ask it for its version without opening a window or waiting on input. */
export const ANALOG_TOOLS: readonly {
  id: string;
  name: string;
  command: string;
  args: string[];
  pattern: RegExp;
  required: boolean;
  /** True when the analog image supplies it; otherwise it needs a window and is local-only. */
  container: boolean;
}[] = [
  {
    id: "magic",
    name: "Magic",
    command: "magic",
    args: ["--version"],
    pattern: /(\d+\.\d+\.\d+)/,
    required: true,
    container: true,
  },
  {
    id: "netgen",
    name: "netgen",
    command: "netgen",
    args: ["-batch", "quit"],
    pattern: /Netgen\s+(\S+)/i,
    required: false,
    container: true,
  },
  {
    id: "ngspice",
    name: "ngspice",
    command: "ngspice",
    args: ["--version"],
    pattern: /ngspice-?\s*(\S+)/i,
    required: false,
    container: true,
  },
  {
    id: "xschem",
    name: "xschem",
    command: "xschem",
    args: ["--version"],
    pattern: /XSCHEM V?(\S+)/i,
    required: false,
    container: false,
  },
  {
    id: "klayout",
    name: "KLayout",
    command: "klayout",
    args: ["-v"],
    pattern: /KLayout\s+(\S+)/i,
    required: false,
    container: false,
  },
];

/**
 * Magic, netgen and ngspice: local when installed, else the analog image (one "Analog tool image"
 * check holds its build, shown before it runs). xschem and KLayout: detected only, local-only.
 */
async function analogToolChecks(ctx: Ctx): Promise<void> {
  const { run, env, pins, dirs } = ctx.deps;
  const choice = await chooseAnalogRunners(run, pins.analog, env);
  const img = choice.image;
  const missing = choice.missingLocally;
  const pin = pins.analog;
  const pinned: Record<ContainerTool, string> = {
    magic: `Magic ${pin.magic.tag}`,
    netgen: `netgen ${pin.netgen.tag}`,
    ngspice: `ngspice ${pin.ngspice}`,
  };
  for (const tool of ANALOG_TOOLS) {
    if (tool.container) {
      const t = tool.id as ContainerTool;
      if (!missing.includes(t)) {
        const r = await run(tool.command, tool.args, { timeoutMs: 15_000, env });
        const version = tool.pattern.exec(`${r.stdout}\n${r.stderr}`)?.[1];
        // CI's precheck runs Magic DRC with the pinned version; a different local one may disagree.
        const differs = t === "magic" && version !== undefined && version !== pin.magic.tag;
        add(ctx, {
          id: tool.id,
          name: tool.name,
          status: "ok",
          detail: `${tool.command}${version ? ` ${version}` : ""} found; it runs locally${
            differs
              ? `. CI's precheck uses Magic ${pin.magic.tag}, so local DRC may differ from CI's ("Make sure the version of Magic matches the PDK", tinytapeout.com/specs/analog)`
              : ""
          }`,
        });
      } else if (choice.imagePresent) {
        add(ctx, {
          id: tool.id,
          name: tool.name,
          status: "ok",
          detail: `not installed locally; it runs in ${img.tag} (${pinned[t]})`,
        });
      } else if (choice.dockerRunning) {
        add(ctx, {
          id: tool.id,
          name: tool.name,
          status: "warn",
          detail: `not installed locally; it runs in ${img.tag} once that image is built (see Analog tool image)`,
        });
      } else {
        add(ctx, {
          id: tool.id,
          name: tool.name,
          status: tool.required ? "fail" : "warn",
          detail: `${tool.command} is not on PATH and Docker is not running. Install ${tool.name} yourself (TapeLoop never installs analog tools), or start Docker to run it in TapeLoop's analog image.`,
        });
      }
      continue;
    }
    const r = await run(tool.command, tool.args, { timeoutMs: 15_000, env });
    const version = tool.pattern.exec(`${r.stdout}\n${r.stderr}`)?.[1];
    const found = r.code !== 127;
    add(ctx, {
      id: tool.id,
      name: tool.name,
      status: found ? "ok" : "warn",
      detail: found
        ? `${tool.command}${version ? ` ${version}` : ""} found`
        : `${tool.command} is not on PATH. It needs a window, so it is local-only: TapeLoop detects it and never installs it.`,
    });
  }
  if (choice.dockerRunning) add(ctx, await imagesReport(ctx));
  // The image check: needed only for the commands missing locally.
  if (missing.length === 0) return;
  // The container sees the home directory; Docker VMs such as Colima share only that by default.
  const analogRel = relative(ctx.deps.home, ctx.root);
  if (choice.dockerRunning && (analogRel.startsWith("..") || isAbsolute(analogRel))) {
    add(ctx, {
      id: "mount",
      name: "Project location",
      status: "warn",
      detail: `${ctx.root} is outside your home directory. If Docker runs in a VM (Colima, Docker Desktop), the VM must share this path or the analog image cannot see the project.`,
    });
  }
  if (choice.imagePresent) {
    add(ctx, {
      id: "analog-image",
      name: "Analog tool image",
      status: "ok",
      detail: `${img.tag} is built (${missing.join(", ")} run there)`,
      covers: missing,
    });
  } else if (choice.dockerRunning) {
    const context = writeAnalogDockerfile(dirs, img);
    add(ctx, {
      id: "analog-image",
      name: "Analog tool image",
      status: "fail",
      detail: `${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} not installed locally, so ${missing.length === 1 ? "it runs" : "they run"} in ${img.tag}, which is not built yet. Installing them yourself instead makes them run locally.`,
      covers: missing,
      fix: {
        summary: `Build the analog tool image ${img.tag} from ${pin.image.split("@")[0]}: ${pinned.magic} (CI precheck's version) and ${pinned.netgen} from source, ${pinned.ngspice} from Ubuntu. Measured on arm64: about 4 minutes, 1.1 GB`,
        commands: [{ argv: analogBuildCommand(img, context) }],
        onFailure: analogBuildFailureNote(img),
      },
    });
  }
}

/**
 * CI runs other tools than TapeLoop's pins because tt-gds-action's tag moved (ADR 0004, Amendments,
 * 2026-12-05): one plain line with both versions, from live information already read (the cache or
 * the session's), never a request of its own. A warning, never a failure: nothing local is wrong.
 * When the project's template waits upstream for newer tools ("templates that need newer tools
 * wait", the same day), its one sentence: the detail when CI runs the pinned tools, else a note
 * under the CI line.
 */
export function ciToolsCheck(
  t: Template,
  live: TemplateLive,
  now: Date,
  workflowShuttle?: string,
): DoctorCheck | undefined {
  const line = ciToolsLine(t, live, now, workflowShuttle);
  const waiting = live.waiting ? waitingWords(t, live.waiting, now) : undefined;
  if (!line && !waiting) return undefined;
  return {
    id: "ci-tools",
    name: "CI tools",
    status: "warn",
    detail: (line ?? waiting) as string,
    ...(line && waiting ? { notes: [waiting] } : {}),
  };
}

/** A plain-text report, one line per check, with each offered fix's commands. */
export function formatDoctor(checks: readonly DoctorCheck[], root?: string): string[] {
  const mark: Record<CheckStatus, string> = {
    ok: "ok  ",
    warn: "warn",
    fail: "FAIL",
    skip: "skip",
  };
  const lines: string[] = [];
  for (const c of checks) {
    lines.push(`${mark[c.status]} ${c.name}: ${c.detail}`);
    for (const n of c.notes ?? []) lines.push(`     ${n}`);
    if (c.fix) {
      lines.push(`     fix: ${c.fix.summary}`);
      for (const p of c.fix.preview ?? []) lines.push(`       ${p}`);
      for (const cmd of c.fix.commands) lines.push(`       $ ${formatFixCommand(cmd, root)}`);
    }
  }
  return lines;
}

/**
 * Fails while ~/.tapeloop/tools is still there, so nothing is downloaded again into the new
 * directory. Offers the move itself when it is safe now (the launcher moves it at the next start in
 * any case); otherwise says why it was left. Returns true when it failed.
 */
function legacyToolDirCheck(ctx: Ctx): boolean {
  // Beside the managed directory: ~/.tapeloop/tools next to ~/.tapeloop/toolchain.
  const plan = planLegacyMove({ home: dirname(dirname(ctx.deps.dirs.tools)) });
  if (plan.status === "none") return false;
  const why =
    plan.status === "kept"
      ? plan.reason
      : plan.clearTarget
        ? `${plan.to} holds only copies of its image recipes; TapeLoop moves it the next time it starts`
        : "it can be moved now";
  add(ctx, {
    id: "tool-dir",
    name: "Tool directory",
    status: "fail",
    detail: `the PDKs and Python environments are still in ${plan.from}, not ${plan.to}: ${why}. Tools wait until it is moved, so nothing is downloaded again.`,
    ...(plan.status === "ready" && !plan.clearTarget
      ? {
          fix: {
            summary: `Move ${plan.from} to ${plan.to} (one rename; nothing is copied)`,
            commands: [
              {
                argv:
                  ctx.deps.platform === "win32"
                    ? [
                        process.execPath,
                        "-e",
                        "require('node:fs').renameSync(process.argv[1], process.argv[2])",
                        plan.from,
                        plan.to,
                      ]
                    : ["mv", plan.from, plan.to],
                cwd: ctx.deps.home,
              },
            ],
          },
        }
      : {}),
  });
  return true;
}

/** Managed Python environments whose scripts name another directory than their own. */
function venvPathsCheck(ctx: Ctx): void {
  const moved = movedVenvs(ctx.deps.dirs);
  const shown = (p: string) => {
    const rel = relative(ctx.deps.home, p);
    return rel.startsWith("..") || isAbsolute(rel) ? p : `~/${rel.replace(/\\/g, "/")}`;
  };
  if (moved.length === 0) {
    add(ctx, {
      id: "venv-paths",
      name: "Python environments' paths",
      status: "ok",
      detail: "every managed environment's scripts name its own directory",
    });
    return;
  }
  add(ctx, {
    id: "venv-paths",
    name: "Python environments' paths",
    status: "fail",
    detail: `${moved.length} environment${moved.length === 1 ? "" : "s"} still name${moved.length === 1 ? "s" : ""} the directory ${moved.length === 1 ? "it was" : "they were"} created in, so ${moved.length === 1 ? "its" : "their"} scripts (pip, cocotb-config, ciel) fail: ${moved.map((m) => `${shown(m.venv)} names ${shown(m.recorded)}`).join("; ")}`,
    notes: [
      "The fix replaces the old path with the new one in each environment's bin/ scripts and pyvenv.cfg. If an environment still fails afterwards, remove it and run doctor again to rebuild it.",
    ],
    fix: {
      summary: `Point ${moved.length === 1 ? "the environment" : `the ${moved.length} environments`} at ${moved.length === 1 ? "its" : "their"} new location`,
      commands: moved.map((m) => ({ argv: repairVenvCommand(m), cwd: m.venv })),
    },
  });
}

/**
 * The checks each tool needs before it runs. A tool never downloads on its own: a failed check with
 * a fix means the user sees the fix's commands (PDK, Docker image, Python packages) and agrees
 * first. `render` is only a warning in the doctor report, but tt_render needs it.
 */
export const TOOL_CHECKS: Readonly<Record<string, readonly string[]>> = {
  tt_harden: [
    "tool-dir",
    "docker",
    "tt-support-tools",
    "git",
    "python",
    "venv",
    "venv-paths",
    "cairo",
    "librelane",
    "pdk",
    "image",
  ],
  tt_lint: [
    "tool-dir",
    "docker",
    "tt-support-tools",
    "python",
    "venv",
    "venv-paths",
    "cairo",
    "librelane",
    "pdk",
    "image",
  ],
  tt_synth: [
    "tool-dir",
    "docker",
    "tt-support-tools",
    "python",
    "venv",
    "venv-paths",
    "cairo",
    "librelane",
    "pdk",
    "image",
  ],
  tt_render: ["tool-dir", "tt-support-tools", "python", "venv", "venv-paths", "cairo", "render"],
  tt_view: ["tool-dir", "tt-support-tools", "python", "venv", "venv-paths", "cairo"],
  tt_test: ["tool-dir", "simulator", "cocotb", "venv-paths"],
  tt_gl_test: [
    "tool-dir",
    "tt-support-tools",
    "python",
    "venv",
    "venv-paths",
    "cairo",
    "librelane",
    "pdk",
    "simulator",
    "cocotb",
  ],
  tt_docs_check: ["tool-dir", "tt-support-tools", "python", "venv", "venv-paths", "cairo"],
  tt_analog_check: ["tool-dir", "tt-support-tools"],
  // The PDK comes through tt-support-tools' environment (ciel), so a fresh project needs tt/ first.
  tt_analog_drc: [
    "tool-dir",
    "tt-support-tools",
    "magic",
    "analog-image",
    "python",
    "venv",
    "venv-paths",
    "pdk",
  ],
  tt_analog_lvs: [
    "tool-dir",
    "tt-support-tools",
    "magic",
    "netgen",
    "analog-image",
    "python",
    "venv",
    "venv-paths",
    "pdk",
  ],
  tt_analog_sim: [
    "tool-dir",
    "tt-support-tools",
    "ngspice",
    "analog-image",
    "python",
    "venv",
    "venv-paths",
    "pdk",
  ],
};

/** The checks standing in a tool's way: failed ones, and for tt_render the render tools' warning. */
export function blockingChecks(checks: readonly DoctorCheck[], tool: string): DoctorCheck[] {
  const ids = TOOL_CHECKS[tool] ?? [];
  const commands = ANALOG_TOOL_COMMANDS[tool];
  const hasAnalogImage = checks.some((c) => c.id === "analog-image");
  return checks.filter(
    (c) =>
      ids.includes(c.id) &&
      (c.status === "fail" ||
        (tool === "tt_render" && c.id === "render" && c.status === "warn") ||
        (c.status === "warn" &&
          !hasAnalogImage &&
          Boolean(commands?.includes(c.id as ContainerTool)))) &&
      !(c.covers && commands && !c.covers.some((x) => commands.includes(x as ContainerTool))),
  );
}
