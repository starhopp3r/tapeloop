import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createdSummary,
  createProject,
  defaultRunner,
  ProjectError,
  type ProjectRequest,
  pushProject,
  type Runner,
  readProjectField,
  type Template,
} from "../src/index.ts";
import { git, isolateGit, localTemplate, makeTemplateRepo, tempDir } from "./helpers.ts";

const fields = {
  title: "Adder",
  author: "Octo Cat",
  tiles: "1x2",
  topModule: "tt_um_octocat_adder",
};

let tmp: ReturnType<typeof tempDir>;
let restoreGit: () => void;
let upstream: { dir: string; commit: string };
let template: Template;

beforeAll(() => {
  tmp = tempDir();
  restoreGit = isolateGit(tmp.path);
  upstream = makeTemplateRepo("sky", tmp.path);
  template = localTemplate("sky", upstream);
});
afterAll(() => {
  restoreGit();
  tmp.cleanup();
});

let work: string;
let n = 0;
beforeEach(() => {
  work = join(tmp.path, `case-${n++}`);
  mkdirSync(work);
});

function request(extra: Partial<ProjectRequest> = {}): ProjectRequest {
  return { template, fields, targetDir: join(work, "adder"), ...extra };
}

/** Only the target may appear next to it: no scratch directories are left behind. */
function entries(dir: string): string[] {
  return readdirSync(dir).sort();
}

describe("createProject, local", { timeout: 30_000 }, () => {
  it("clones the pinned commit, drops its history and commits the customized project", async () => {
    const logs: string[] = [];
    const created = await createProject(request(), { log: (l) => logs.push(l) });

    const dir = join(work, "adder");
    expect(created.dir).toBe(dir);
    expect(entries(work)).toEqual(["adder"]);
    expect(created.committed).toBe(true);
    expect(created.warnings).toEqual([]);
    expect(git(dir, "rev-list", "--count", "HEAD")).toBe("1");
    expect(git(dir, "branch", "--show-current")).toBe("main");
    expect(git(dir, "status", "--porcelain")).toBe("");
    expect(git(dir, "log", "-1", "--format=%B")).toContain(`Commit: ${upstream.commit}`);
    expect(git(dir, "remote")).toBe("");
    expect(readProjectField(readFileSync(join(dir, "info.yaml"), "utf8"), "top_module")).toBe(
      fields.topModule,
    );
    expect(logs.at(-1)).toBe(`Created ${dir}`);
  });

  it("creates the project inside an existing empty directory", async () => {
    mkdirSync(join(work, "adder"));
    await createProject(request());
    expect(existsSync(join(work, "adder", "info.yaml"))).toBe(true);
    expect(entries(work)).toEqual(["adder"]);
  });

  it("refuses a non-empty target before doing anything", async () => {
    mkdirSync(join(work, "adder"));
    writeFileSync(join(work, "adder", "keep.txt"), "mine");
    const calls: string[] = [];
    const run: Runner = (c, a, o) => {
      calls.push(c);
      return defaultRunner(c, a, o);
    };
    await expect(createProject(request(), { run })).rejects.toThrow(/not empty/);
    expect(calls).toEqual([]);
    expect(entries(join(work, "adder"))).toEqual(["keep.txt"]);
  });

  it("rejects invalid fields before doing anything", async () => {
    await expect(
      createProject(request({ fields: { ...fields, topModule: "adder" } })),
    ).rejects.toThrow(ProjectError);
    expect(entries(work)).toEqual([]);
  });

  it("leaves no project and no scratch directory when a late step fails", async () => {
    const run: Runner = (c, a, o) =>
      c === "git" && a[0] === "add"
        ? Promise.resolve({ code: 1, stdout: "", stderr: "disk full" })
        : defaultRunner(c, a, o);
    await expect(createProject(request(), { run })).rejects.toThrow(/git add failed: disk full/);
    expect(entries(work)).toEqual([]);
  });

  it("fails cleanly when the pinned commit cannot be fetched", async () => {
    const missing = { ...template, pin: { ...template.pin, commit: "f".repeat(40) } };
    await expect(createProject(request({ template: missing }))).rejects.toThrow(
      /Fetching the template failed/,
    );
    expect(entries(work)).toEqual([]);
  });

  it("stages without committing when git has no identity, and says so", async () => {
    const run: Runner = (c, a, o) =>
      c === "git" && a[0] === "commit"
        ? Promise.resolve({ code: 128, stdout: "", stderr: "Please tell me who you are" })
        : defaultRunner(c, a, o);
    const created = await createProject(request(), { run });
    expect(created.committed).toBe(false);
    expect(created.warnings.join(" ")).toMatch(/user.name and user.email/);
    expect(git(created.dir, "diff", "--cached", "--name-only")).toContain("info.yaml");
  });
});

describe("createProject, when the template moved upstream", { timeout: 30_000 }, () => {
  let moved: { dir: string; commit: string };
  let pinned: Template;
  beforeAll(() => {
    moved = makeTemplateRepo("sky", join(tmp.path, "moved"));
    pinned = localTemplate("sky", moved);
    writeFileSync(join(moved.dir, "NEWS"), "upstream change\n");
    git(moved.dir, "add", "NEWS");
    git(moved.dir, "commit", "-q", "-m", "upstream change");
  });

  it("creates a local project at the pinned commit and warns", async () => {
    const created = await createProject(request({ template: pinned }));
    expect(created.warnings.join(" ")).toMatch(/has changed since TapeLoop pinned/);
    expect(existsSync(join(created.dir, "NEWS"))).toBe(false);
  });

  it("refuses the GitHub path, which would copy the newer files", async () => {
    const calls: string[][] = [];
    const run: Runner = (c, a, o) => {
      calls.push([c, ...a]);
      return defaultRunner(c, a, o);
    };
    await expect(
      createProject(
        request({ template: pinned, github: { repo: "adder", visibility: "private" } }),
        {
          run,
        },
      ),
    ).rejects.toThrow(/will not create the repository/);
    expect(calls.some((c) => c[0] === "gh")).toBe(false);
    expect(entries(work)).toEqual([]);
  });
});

/**
 * A fake gh: `repo create --template` makes a bare repository holding the template's files as one
 * new commit (as GitHub does), and `repo clone` clones it. Everything else is real git.
 */
function fakeGh(root: string, options: { emptyClones?: number; filesFrom?: string } = {}) {
  const calls: string[][] = [];
  let emptyClones = options.emptyClones ?? 0;
  const bare = join(root, "remote.git");
  const run: Runner = async (c, a, o) => {
    if (c !== "gh") return defaultRunner(c, a, o);
    calls.push(a);
    if (a[0] === "auth") return { code: 0, stdout: "", stderr: "" };
    if (a[0] === "repo" && a[1] === "create") {
      const seed = join(root, "seed");
      git(root, "clone", "-q", options.filesFrom ?? upstream.dir, seed);
      git(seed, "checkout", "-q", "--orphan", "generated");
      git(seed, "commit", "-q", "-m", "Initial commit");
      git(root, "clone", "-q", "--bare", "--branch", "generated", seed, bare);
      git(bare, "symbolic-ref", "HEAD", "refs/heads/generated");
      return { code: 0, stdout: `https://github.com/octocat/${a[2]}\n`, stderr: "" };
    }
    if (a[0] === "repo" && a[1] === "clone") {
      const dest = a[3] as string;
      if (emptyClones > 0) {
        emptyClones--;
        mkdirSync(dest, { recursive: true });
        git(dest, "init", "-q");
        return {
          code: 0,
          stdout: "",
          stderr: "warning: You appear to have cloned an empty repository.",
        };
      }
      return defaultRunner("git", ["clone", "-q", bare, dest]);
    }
    return { code: 1, stdout: "", stderr: `unexpected gh ${a.join(" ")}` };
  };
  return { run, calls, bare };
}

describe("createProject, GitHub", { timeout: 30_000 }, () => {
  let remote: string;
  beforeEach(() => {
    remote = join(tmp.path, `remote-${n++}`);
    mkdirSync(remote);
  });

  it("creates the repository from the template, checks it and commits on top without pushing", async () => {
    const gh = fakeGh(remote, { emptyClones: 1 });
    const created = await createProject(
      request({ github: { repo: "adder", visibility: "public" } }),
      { run: gh.run, sleep: async () => {} },
    );
    expect(gh.calls[1]).toEqual([
      "repo",
      "create",
      "adder",
      "--template",
      template.githubRepo,
      "--public",
    ]);
    expect(gh.calls.filter((c) => c[1] === "clone")).toHaveLength(2);
    expect(created.githubUrl).toBe("https://github.com/octocat/adder");
    expect(git(created.dir, "rev-list", "--count", "HEAD")).toBe("2");
    expect(git(created.dir, "status", "--porcelain")).toBe("");
    // Nothing pushed: the remote still has only GitHub's initial commit.
    expect(git(gh.bare, "rev-list", "--count", "HEAD")).toBe("1");
    expect(entries(work)).toEqual(["adder"]);
    expect(createdSummary(created, work).join("\n")).toMatch(
      /not pushed; push it with: cd adder && git push origin HEAD/,
    );

    await pushProject(created.dir);
    expect(git(gh.bare, "rev-list", "--count", "HEAD")).toBe("2");
    expect(createdSummary(created, work, true).join("\n")).toMatch(/first commit pushed/);
  });

  it("stops if the generated repository's files differ from the pin", async () => {
    const other = makeTemplateRepo("gf", join(tmp.path, `other-${n++}`));
    const gh = fakeGh(remote, { filesFrom: other.dir });
    await expect(
      createProject(request({ github: { repo: "adder", visibility: "private" } }), { run: gh.run }),
    ).rejects.toThrow(/differ from the pinned commit.*still exists on GitHub/);
    expect(entries(work)).toEqual([]);
  });

  it("gives up after the clone attempts and says the repository exists", async () => {
    const gh = fakeGh(remote, { emptyClones: 99 });
    await expect(
      createProject(request({ github: { repo: "adder", visibility: "private" } }), {
        run: gh.run,
        sleep: async () => {},
        cloneAttempts: 3,
      }),
    ).rejects.toThrow(/could not clone it.*still exists on GitHub/);
    expect(gh.calls.filter((c) => c[1] === "clone")).toHaveLength(3);
    expect(entries(work)).toEqual([]);
  });

  it("explains a missing or signed-out gh", async () => {
    const missing: Runner = (c, a, o) =>
      c === "gh" ? Promise.resolve({ code: 127, stdout: "", stderr: "" }) : defaultRunner(c, a, o);
    await expect(
      createProject(request({ github: { repo: "adder", visibility: "private" } }), {
        run: missing,
      }),
    ).rejects.toThrow(/not installed/);
    const signedOut: Runner = (c, a, o) =>
      c === "gh" ? Promise.resolve({ code: 1, stdout: "", stderr: "" }) : defaultRunner(c, a, o);
    await expect(
      createProject(request({ github: { repo: "adder", visibility: "private" } }), {
        run: signedOut,
      }),
    ).rejects.toThrow(/gh auth login/);
    expect(entries(work)).toEqual([]);
  });
});
