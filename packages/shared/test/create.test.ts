import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  commitAuthors,
  createdSummary,
  createProject,
  defaultRunner,
  detectProject,
  ProjectError,
  type ProjectRequest,
  projectStatus,
  pushProject,
  type Runner,
  readProjectField,
  TEMPLATE_MODE_WARNINGS,
  type Template,
} from "../src/index.ts";
import { fakeGh, git, isolateGit, localTemplate, makeTemplateRepo, tempDir } from "./helpers.ts";

const fields = {
  title: "Adder",
  author: "Octo Cat",
  description: "Adds two 4-bit numbers",
  tiles: "1x2",
  topModule: "tt_um_octocat_adder",
  pins: { "ui[0]": "a0", "uo[0]": "sum0" },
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

  it("records the project in .tapeloop/project.json, committed, with state.json ignored", async () => {
    const now = new Date("2026-11-24T12:00:00Z");
    const created = await createProject(request(), { now: () => now });
    const dir = created.dir;
    const manifest = JSON.parse(readFileSync(join(dir, ".tapeloop/project.json"), "utf8"));
    expect(manifest).toEqual({
      schemaVersion: 1,
      template: "sky",
      pdk: "sky130A",
      createdFrom: { repository: upstream.dir, commit: upstream.commit, shuttle: "ttsky27a" },
      createdAt: "2026-11-24T12:00:00.000Z",
      baseline: { src: expect.stringMatching(/^[0-9a-f]{16}$/) },
    });
    expect(git(dir, "ls-files", ".tapeloop").split("\n")).toEqual([
      ".tapeloop/.gitignore",
      ".tapeloop/project.json",
    ]);
    expect(git(dir, "check-ignore", ".tapeloop/state.json")).toBe(".tapeloop/state.json");
    // The top module rename list is about the template's files, not TapeLoop's.
    expect(created.changedFiles).not.toContain(".tapeloop/project.json");
  });

  it("starts with info passed and every other stage not started", async () => {
    const created = await createProject(request());
    const status = projectStatus(detectProject(created.dir, [template]));
    expect(status.identity).toMatchObject({ source: "project.json", pdk: "sky130A", notes: [] });
    expect(Object.fromEntries(status.stages.map((s) => [s.id, s.status]))).toEqual({
      info: "passed",
      spec: "not-started",
      rtl: "not-started",
      "rtl-test": "not-started",
      harden: "not-started",
      "gl-test": "not-started",
      docs: "not-started",
      precheck: "not-started",
      viewer: "not-started",
      submit: "not-started",
    });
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

  it("falls back to an empty GitHub repository and pushes the pinned project only on request", async () => {
    const remote = join(tmp.path, `remote-${n++}`);
    mkdirSync(remote);
    const gh = fakeGh(remote, moved.dir);
    const created = await createProject(
      request({
        template: pinned,
        github: { repo: "adder", visibility: "public", mode: "template" },
      }),
      { run: gh.run },
    );
    expect(gh.calls.map((c) => c.slice(0, 2).join(" "))).toEqual(["auth status", "repo create"]);
    expect(gh.calls[1]).toEqual([
      "repo",
      "create",
      "adder",
      "--public",
      "--description",
      fields.description,
      "--source",
      expect.stringMatching(/\.tapeloop-new-adder-.*\/project$/),
      "--remote",
      "origin",
    ]);
    expect(created.githubMode).toBe("empty");
    expect(created.githubUrl).toBe("https://github.com/octocat/adder");
    expect(created.warnings.join(" ")).toMatch(/created empty.*pushed to it only when you confirm/);
    expect(existsSync(join(created.dir, "NEWS"))).toBe(false);
    expect(git(created.dir, "rev-list", "--count", "HEAD")).toBe("1");
    expect(entries(work)).toEqual(["adder"]);
    // Nothing pushed yet: the repository is empty.
    expect(git(gh.bare, "for-each-ref")).toBe("");
    expect(createdSummary(created, work).join("\n")).toMatch(
      /adder \(empty\)\. The project's first commit is not pushed; push it with: cd \S+\/adder && git push -u origin HEAD/,
    );

    await pushProject(created.dir);
    expect(git(gh.bare, "rev-parse", "main")).toBe(git(created.dir, "rev-parse", "HEAD"));
    expect(git(created.dir, "rev-parse", "--abbrev-ref", "@{upstream}")).toBe("origin/main");
  });

  it("creates no repository when a local step fails first", async () => {
    const remote = join(tmp.path, `remote-${n++}`);
    mkdirSync(remote);
    const gh = fakeGh(remote, moved.dir);
    const run: Runner = (c, a, o) =>
      c === "git" && a[0] === "add"
        ? Promise.resolve({ code: 1, stdout: "", stderr: "disk full" })
        : gh.run(c, a, o);
    await expect(
      createProject(
        request({ template: pinned, github: { repo: "adder", visibility: "private" } }),
        { run },
      ),
    ).rejects.toThrow(/disk full/);
    expect(gh.calls.filter((c) => c[1] === "create")).toEqual([]);
    expect(entries(work)).toEqual([]);
  });
});

describe("createProject, GitHub", { timeout: 30_000 }, () => {
  let remote: string;
  beforeEach(() => {
    remote = join(tmp.path, `remote-${n++}`);
    mkdirSync(remote);
  });

  it("creates the repository from the template, checks it and commits on top without pushing", async () => {
    const gh = fakeGh(remote, upstream.dir, { emptyClones: 1 });
    const created = await createProject(
      request({ github: { repo: "adder", visibility: "public", mode: "template" } }),
      { run: gh.run, sleep: async () => {} },
    );
    expect(gh.calls[1]).toEqual([
      "repo",
      "create",
      "adder",
      "--public",
      "--template",
      template.githubRepo,
      "--description",
      fields.description,
    ]);
    expect(created.githubMode).toBe("template");
    // Template mode says what GitHub's own first commit costs (F1, ADR 0002 Amendments).
    expect(created.warnings).toEqual(TEMPLATE_MODE_WARNINGS);
    expect(gh.calls.filter((c) => c[1] === "clone")).toHaveLength(2);
    expect(created.githubUrl).toBe("https://github.com/octocat/adder");
    expect(git(created.dir, "rev-list", "--count", "HEAD")).toBe("2");
    expect(git(created.dir, "status", "--porcelain")).toBe("");
    // Nothing pushed: the remote still has only GitHub's initial commit.
    expect(git(gh.bare, "rev-list", "--count", "HEAD")).toBe("1");
    expect(entries(work)).toEqual(["adder"]);
    expect(createdSummary(created, work).join("\n")).toMatch(
      /adder\. The project's first commit is not pushed; push it with: cd \S+\/adder && git push -u origin HEAD/,
    );

    await pushProject(created.dir);
    expect(git(gh.bare, "rev-list", "--count", "HEAD")).toBe("2");
    expect(createdSummary(created, work, true).join("\n")).toMatch(/first commit pushed/);
  });

  it("creates an empty repository by default, with no commit of GitHub's and no warning", async () => {
    const gh = fakeGh(remote, upstream.dir);
    const created = await createProject(
      request({ github: { repo: "adder", visibility: "public" } }),
      { run: gh.run },
    );
    expect(gh.calls.find((c) => c[1] === "create")).toEqual([
      "repo",
      "create",
      "adder",
      "--public",
      "--description",
      fields.description,
      "--source",
      expect.stringMatching(/\.tapeloop-new-adder-.*\/project$/),
      "--remote",
      "origin",
    ]);
    expect(created.githubMode).toBe("empty");
    expect(created.upstreamMoved).toBeUndefined();
    expect(created.warnings).toEqual([]);
    expect(git(gh.bare, "for-each-ref")).toBe("");
    expect(git(created.dir, "rev-list", "--count", "HEAD")).toBe("1");
    expect(await commitAuthors(created.dir, "HEAD")).toEqual([
      git(created.dir, "log", "-1", "--format=%ae"),
    ]);
  });

  it("stops if the generated repository's files differ from the pin", async () => {
    const other = makeTemplateRepo("gf", join(tmp.path, `other-${n++}`));
    const gh = fakeGh(remote, other.dir);
    await expect(
      createProject(
        request({ github: { repo: "adder", visibility: "private", mode: "template" } }),
        { run: gh.run },
      ),
    ).rejects.toThrow(/differ from the pinned commit.*still exists on GitHub/);
    expect(entries(work)).toEqual([]);
  });

  it("gives up after the clone attempts and says the repository exists", async () => {
    const gh = fakeGh(remote, upstream.dir, { emptyClones: 99 });
    await expect(
      createProject(
        request({ github: { repo: "adder", visibility: "private", mode: "template" } }),
        {
          run: gh.run,
          sleep: async () => {},
          cloneAttempts: 3,
        },
      ),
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

describe("createProject without git", () => {
  it("refuses before fetching, says git is missing, and does not blame the network", async () => {
    const calls: string[] = [];
    const run: Runner = async (command, args) => {
      calls.push([command, ...args].join(" "));
      return { code: 127, stdout: "", stderr: `${command}: command not found` };
    };
    const err = await createProject(request(), { run }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProjectError);
    expect(String((err as Error).message)).toContain("git is not installed");
    expect(String((err as Error).message)).toContain("https://git-scm.com/downloads");
    expect(String((err as Error).message)).not.toContain("network");
    expect(calls).toEqual(["git --version"]);
    expect(existsSync(join(work, "adder"))).toBe(false);
  });
});
