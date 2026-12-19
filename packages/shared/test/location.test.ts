// Where a new project goes, from what the user typed (ADR 0002, Amendments, 2026-11-26).
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  checkLocation,
  parseNewArgs,
  requestFromArgs,
  resolveDroppedFile,
  resolveLocation,
  shellPath,
  shownLocation,
  type Template,
  targetProblems,
} from "../src/index.ts";
import { loadTemplates } from "../src/templates.ts";
import { tempDir } from "./helpers.ts";

let tmp: ReturnType<typeof tempDir>;
let home: string;
let cwd: string;
beforeAll(() => {
  tmp = tempDir("tapeloop-location-");
  home = join(tmp.path, "home");
  cwd = join(home, "work");
  mkdirSync(cwd, { recursive: true });
  mkdirSync(join(home, ".tapeloop", "toolchain"), { recursive: true });
});
afterAll(() => tmp.cleanup());

const at = (typed: string) => resolveLocation(typed, { cwd, home });
const path = (typed: string) => {
  const r = at(typed);
  if (!r.ok) throw new Error(r.problem);
  return r.path;
};
const problem = (typed: string) => {
  const r = at(typed);
  if (r.ok) throw new Error(`resolved to ${r.path}`);
  return r.problem;
};

describe("resolveLocation", () => {
  it("expands a leading ~ or ~/ to the home directory, as the original /new-project ~/Desktop/test meant", () => {
    expect(path("~/Desktop/test")).toBe(join(home, "Desktop", "test"));
    expect(path("~")).toBe(home);
    expect(path("~/")).toBe(home);
  });

  it("takes a relative path from the directory TapeLoop started in", () => {
    expect(path("chip")).toBe(join(cwd, "chip"));
    expect(path("./a/b")).toBe(join(cwd, "a", "b"));
  });

  it("normalises: no .., no doubled or trailing slashes", () => {
    expect(path("../chip")).toBe(join(home, "chip"));
    expect(path("~/a/../b//c/")).toBe(join(home, "b", "c"));
    expect(path("/tmp//x/./y/..")).toBe("/tmp/x");
  });

  it("refuses $HOME, ${...}, $(...) and backticks, and says what to type", () => {
    expect(problem("$HOME/chip")).toMatch(
      new RegExp(`contains \\$HOME, which only a shell expands.*Type ${home}/chip instead\\.`),
    );
    expect(problem("${HOME}/chip")).toMatch(/contains \$\{…\}.*Type .*\/home\/chip instead/);
    expect(problem("$(pwd)/chip")).toMatch(/contains \$\(…\)/);
    expect(problem("`pwd`/chip")).toMatch(/contains a backtick/);
    expect(problem("price$")).toMatch(/contains a dollar sign/);
    expect(problem("$HOME/chip")).toMatch(/never creates a directory with that name/);
  });

  it("refuses a ~ anywhere but the start, and ~user", () => {
    expect(problem("projects/~/chip")).toMatch(/has a ~ after the start/);
    expect(problem("~/a/~")).toMatch(/has a ~ after the start/);
    expect(problem("chip~2")).toMatch(/has a ~ after the start/);
    expect(problem("~bob/chip")).toMatch(/expands only ~ and ~\//);
  });

  it("refuses control characters and an empty path", () => {
    expect(problem("chip\u0007")).toMatch(/control character \(\\u0007\)/);
    expect(problem("   ")).toMatch(/empty/);
  });
});

describe("checkLocation", () => {
  it("accepts a new directory whose parent exists, with nothing to ask", () => {
    expect(checkLocation(join(cwd, "fresh"), { home })).toEqual({
      path: join(cwd, "fresh"),
      problems: [],
      parents: [],
    });
  });

  it("accepts an empty directory", () => {
    mkdirSync(join(cwd, "empty"));
    expect(checkLocation(join(cwd, "empty"), { home }).problems).toEqual([]);
  });

  it("refuses a directory that is not empty, or a file", () => {
    mkdirSync(join(cwd, "full"));
    writeFileSync(join(cwd, "full", "x"), "");
    writeFileSync(join(cwd, "afile"), "");
    expect(checkLocation(join(cwd, "full"), { home }).problems[0]).toMatch(/is not empty/);
    expect(checkLocation(join(cwd, "afile"), { home }).problems[0]).toMatch(/not a directory/);
    expect(checkLocation(join(cwd, "afile", "x"), { home }).problems[0]).toMatch(/is a file/);
  });

  it("refuses the home directory, the root and anything in ~/.tapeloop", () => {
    expect(checkLocation(home, { home }).problems[0]).toMatch(/is your home directory/);
    expect(checkLocation("/", { home }).problems[0]).toMatch(/root of the file system/);
    expect(checkLocation(join(home, ".tapeloop"), { home }).problems[0]).toMatch(
      /TapeLoop's own directory/,
    );
    expect(checkLocation(join(home, ".tapeloop", "x", "chip"), { home }).problems[0]).toMatch(
      /inside .*\.tapeloop/,
    );
  });

  it.skipIf(process.platform === "win32")("refuses a parent it cannot write to", () => {
    const locked = join(cwd, "locked");
    mkdirSync(locked);
    chmodSync(locked, 0o500);
    try {
      expect(checkLocation(join(locked, "chip"), { home }).problems[0]).toMatch(
        /cannot write to .*locked/,
      );
    } finally {
      chmodSync(locked, 0o700);
    }
  });

  it("refuses a name that starts or ends with a space, for the target or a parent it would make", () => {
    expect(checkLocation(join(cwd, " chip"), { home }).problems[0]).toMatch(
      /" chip" starts or ends with a space/,
    );
    expect(checkLocation(join(cwd, "dir ", "chip"), { home }).problems[0]).toMatch(
      /"dir " starts or ends/,
    );
  });

  it("lists the directories it would create, outermost first", () => {
    const c = checkLocation(join(cwd, "a", "b", "chip"), { home });
    expect(c.problems).toEqual([]);
    expect(c.parents).toEqual([join(cwd, "a"), join(cwd, "a", "b")]);
  });

  it("names the git repository the project would be inside", () => {
    const repo = join(cwd, "repo");
    mkdirSync(join(repo, ".git"), { recursive: true });
    expect(checkLocation(join(repo, "sub", "chip"), { home }).repo).toBe(repo);
  });
});

describe("refusing what a terminal would ask, without one", () => {
  const templates: Template[] = loadTemplates();
  const flags = [
    "--template",
    "sky",
    "--title",
    "Adder",
    "--author",
    "A",
    "--description",
    "D",
    "--top-module",
    "tt_um_a_adder",
    "--pins",
    "uo[0]=q",
  ];
  const from = (argv: string[]) => requestFromArgs(parseNewArgs(argv).args, templates, cwd, home);

  it("refuses directories that would be created, unless --parents, and says how to proceed", () => {
    const refused = from(["x/y/chip", ...flags]);
    expect(refused.request).toBeUndefined();
    expect(refused.errors[0]).toMatch(/would be created: .*\/x, .*\/x\/y\..*mkdir -p .*--parents/);
    const ok = from(["x/y/chip", ...flags, "--parents"]);
    expect(ok.errors).toEqual([]);
    expect(ok.request?.allow).toEqual({ parents: true });
  });

  it("refuses inside a git repository, naming it, unless --inside-repo", () => {
    const repo = join(cwd, "outer");
    mkdirSync(join(repo, ".git"), { recursive: true });
    expect(from(["outer/chip", ...flags]).errors[0]).toMatch(
      new RegExp(`inside the git repository ${repo}.*--inside-repo`),
    );
    expect(from(["outer/chip", ...flags, "--inside-repo"]).request?.targetDir).toBe(
      join(repo, "chip"),
    );
  });

  it("resolves a quoted ~/x on the command line and keeps what was typed", () => {
    const r = from(["~/x", ...flags]);
    expect(r.request?.targetDir).toBe(join(home, "x"));
    expect(r.request?.typedDir).toBe("~/x");
  });

  it("refuses $HOME and a ~ in the middle before anything else", () => {
    expect(from(["$HOME/x", ...flags]).errors[0]).toMatch(/only a shell expands/);
    expect(from(["a/~/x", ...flags]).errors[0]).toMatch(/~ after the start/);
  });

  it("asks nothing for a default directory in an ordinary place", () => {
    expect(from(flags).request?.targetDir).toBe(join(cwd, "adder"));
  });

  it("refuses the ask cases through targetProblems too, so createProject never makes them unasked", () => {
    expect(targetProblems(join(cwd, "p", "q"), {}, home)[0]).toMatch(/--parents/);
    expect(targetProblems(join(cwd, "p", "q"), { parents: true }, home)).toEqual([]);
  });
});

describe("showing it", () => {
  it("shows both forms when they differ", () => {
    expect(shownLocation("~/Desktop/test", "/Users/name/Desktop/test")).toBe(
      "~/Desktop/test → /Users/name/Desktop/test",
    );
    expect(shownLocation("/a/b", "/a/b")).toBe("/a/b");
    expect(shownLocation(undefined, "/a/b")).toBe("/a/b");
  });

  it("quotes a path for the shell only when it needs to", () => {
    expect(shellPath("/Users/name/chip")).toBe("/Users/name/chip");
    expect(shellPath("/Users/name/my chip")).toBe("'/Users/name/my chip'");
    expect(shellPath("/a/it's")).toBe("'/a/it'\\''s'");
  });
});

describe("a file dropped onto the terminal (/chip-art's picture, ADR 0013)", () => {
  const ctx = { cwd: "/work/project", home: "/home/u" };
  const path = (typed: string) => {
    const r = resolveDroppedFile(typed, ctx);
    return r.ok ? r.path : `error: ${r.problem}`;
  };

  it("understands quotes, backslash escapes, file URLs, ~ and relative paths", () => {
    expect(path("'/Users/u/My Pictures/logo (1).png'")).toBe("/Users/u/My Pictures/logo (1).png");
    expect(path("/Users/u/My\\ Pictures/logo\\ \\(1\\).png")).toBe(
      "/Users/u/My Pictures/logo (1).png",
    );
    expect(path('"/x/a \\"quoted\\".png"')).toBe('/x/a "quoted".png');
    expect(path("'/x/it'\\''s.png'")).toBe("/x/it's.png");
    expect(path("file:///Users/u/My%20Pictures/logo.png")).toBe("/Users/u/My Pictures/logo.png");
    expect(path("  ~/Pictures/logo.png  ")).toBe("/home/u/Pictures/logo.png");
    expect(path("art/logo.png")).toBe("/work/project/art/logo.png");
  });

  it("refuses what only a shell expands, another user's ~, and nothing at all", () => {
    expect(path("$HOME/logo.png")).toMatch(/^error: .*\$HOME/);
    expect(path("~other/logo.png")).toMatch(/^error: .*not another user's/);
    expect(path("   ")).toMatch(/^error: Type the picture's path/);
  });
});
