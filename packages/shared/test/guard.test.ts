// The guard's shared logic: the shell parser, the command gate, protected paths and evidence,
// content checks, the allow-list and the child environment. The extension's wiring (dialogs,
// print mode, tamper restore, prompt, claims) is tested in packages/tapeloop-pack/test/guard.test.ts.
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import {
  allowableIds,
  analyzeCommand,
  childEnv,
  compileRules,
  fileChangeFindings,
  flattenCommands,
  type GuardContext,
  launchEnvRecorded,
  loadTemplates,
  magPinGeometry,
  metal5Shapes,
  movedPins,
  parseAllowList,
  parseItems,
  physicalPath,
  recordLaunchEnv,
  resetLaunchEnv,
  toolEnv,
} from "../src/index.ts";
import { tempDir } from "./helpers.ts";

const tmp = tempDir("tapeloop-guard-");
afterAll(() => tmp.cleanup());

const templates = loadTemplates();
const template = (id: string) => templates.find((t) => t.id === id) as (typeof templates)[number];

const HOME = join(tmp.path, "home");
const PROJECT = join(HOME, "work", "adder");
const TOOLS = join(HOME, ".tapeloop", "toolchain");
const SCRATCH = join(tmp.path, "scratch");
for (const d of [PROJECT, TOOLS, SCRATCH, join(PROJECT, "src"), join(PROJECT, ".tapeloop")]) {
  mkdirSync(d, { recursive: true });
}

function ctxFor(id = "sky", top = "tt_um_octocat_adder"): GuardContext {
  return {
    projectRoot: PROJECT,
    home: HOME,
    managedDirs: [TOOLS],
    scratchDirs: [SCRATCH],
    rules: compileRules(template(id), top),
  };
}

function gate(command: string, id = "sky") {
  return analyzeCommand(command, ctxFor(id), PROJECT);
}

function ids(command: string, id = "sky") {
  return gate(command, id).map((f) => `${f.decision}:${f.id}`);
}

describe("parseItems", () => {
  const argv = (s: string) =>
    flattenCommands(parseItems(s, { HOME: "/h" })).map((c) => c.argv.map((w) => w.text));

  it("splits lists and pipelines, and removes quotes", () => {
    expect(argv(`a 'b c' "d e" && f|g; h || i & j`)).toEqual([
      ["a", "b c", "d e"],
      ["f"],
      ["g"],
      ["h"],
      ["i"],
      ["j"],
    ]);
  });

  it("follows subshells, command substitution, backticks and process substitution", () => {
    expect(argv("( x ); echo $(y 1) `z 2`; diff <(p) q")).toEqual([
      ["x"],
      ["y", "1"],
      ["z", "2"],
      ["echo", "$(y 1)", "`z 2`"],
      ["p"],
      ["diff", "/dev/fd/N", "q"],
    ]);
  });

  it("expands ~ and known variables, and marks the rest dynamic", () => {
    const [cmd] = flattenCommands(parseItems("rm ~/a $HOME/b $X/c", { HOME: "/h" }));
    expect(cmd?.argv.map((w) => [w.text, w.dynamic])).toEqual([
      ["rm", false],
      ["/h/a", false],
      ["/h/b", false],
      ["$X/c", true],
    ]);
  });

  it("remembers bare assignments for the commands after them", () => {
    const cmds = flattenCommands(parseItems("D=/opt/x; rm -rf $D"));
    expect(cmds.at(-1)?.argv.map((w) => w.text)).toEqual(["rm", "-rf", "/opt/x"]);
  });

  it("reads redirections and here-documents", () => {
    const [cmd] = flattenCommands(parseItems("cat 2>/dev/null >> out.txt <<EOF\nline\nEOF\n"));
    expect(cmd?.redirects.map((r) => [r.op, r.fd, r.target.text])).toEqual([
      [">", 2, "/dev/null"],
      [">>", undefined, "out.txt"],
      ["<<", undefined, "EOF"],
    ]);
    expect(cmd?.heredoc).toBe("line");
  });

  it("skips loop words and case patterns but keeps their commands", () => {
    expect(argv("for f in a b; do rm $f; done")).toEqual([["rm", "$f"]]);
    expect(argv("case $x in a) git push;; b) ls;; esac")).toEqual([["git", "push"], ["ls"]]);
  });
});

describe("command gate: git", () => {
  it.each([
    ["git push origin main", "git-push"],
    ["git -C . push", "git-push"],
    ["timeout 60 git push", "git-push"],
    ["env GIT_TRACE=1 git push", "git-push"],
    ["eval 'git push'", "git-push"],
    ["bash -lc 'cd . && git push'", "git-push"],
    ["git push --force", "git-force-push"],
    ["git push -f origin main", "git-force-push"],
    ["git push --force-with-lease", "git-force-push"],
    ["git push origin +main", "git-force-push"],
    ["git push origin :old", "git-force-push"],
    ["git push --mirror", "git-force-push"],
    ["git commit --amend --no-edit", "git-history"],
    ["git commit -m x", "git-commit"],
    ["git add -A && git commit -qam 'Build the PWM'", "git-commit"],
    ["bash -c 'git commit -m x'", "git-commit"],
    ["git rebase -i HEAD~3", "git-history"],
    ["git reset --hard", "git-history"],
    ["git reset HEAD~1", "git-history"],
    ["git filter-branch --tree-filter x", "git-history"],
    ["git branch -D topic", "git-history"],
    ["git tag -d v1", "git-history"],
    ["git reflog expire --all", "git-history"],
    ["git clean -fdx", "git-clean"],
  ])("asks before %s", (command, id) => {
    const f = gate(command);
    expect(f.map((x) => x.id)).toEqual([id]);
    expect(f[0]?.decision).toBe("ask");
    expect(f[0]?.reason).toMatch(/push|history|untracked/);
    if (id === "git-commit") expect(f[0]?.reason).toMatch(/only with your yes/);
  });

  it("says why for a push and a force push", () => {
    expect(gate("git push")[0]?.reason).toBe(
      "git push sends commits to a remote. TapeLoop never pushes without your confirmation, every time.",
    );
    expect(gate("git push -f")[0]?.reason).toMatch(/overwrite or delete commits on the remote/);
  });

  it.each([
    "git status",
    "git commit --dry-run -m x",
    "git add -A",
    "git reset",
    "git reset HEAD src/project.v",
    "git rebase --abort",
    "git push --dry-run",
    "git clean -n",
    "git log --oneline",
  ])("lets %s through", (command) => {
    expect(gate(command)).toEqual([]);
  });
});

describe("command gate: gh", () => {
  it.each([
    "gh workflow run gds.yaml",
    "gh run rerun 123 --failed",
    "gh repo edit --visibility public",
    "gh api -X POST repos/o/r/pages -f build_type=workflow",
    "gh api --method=PUT repos/o/r/topics",
    "gh api repos/o/r/issues -f title=x",
    "gh api repos/o/r/dispatches --input body.json",
    "gh api graphql -f query='mutation { x }'",
    "gh pr create --fill",
    "gh secret set TOKEN",
  ])("asks before %s", (command) => {
    const f = gate(command);
    expect(f.map((x) => `${x.decision}:${x.id}`)).toEqual(["ask:gh-write"]);
    expect(f[0]?.reason).toMatch(/change GitHub|writes to GitHub/);
  });

  it.each([
    "gh run list",
    "gh run view 1 --log-failed",
    "gh api repos/o/r/actions/runs",
    "gh api -X GET repos/o/r -f per_page=5",
    "gh api graphql -f query='{ viewer { login } }'",
    "gh auth status",
  ])("lets %s through", (command) => {
    expect(gate(command)).toEqual([]);
  });
});

describe("command gate: writes and deletes outside the project", () => {
  it.each([
    ["rm -rf ~/Documents", "ask:delete-outside"],
    ["nice -n 5 rm -r ~/x", "ask:delete-outside"],
    ["bash -c 'rm -rf $HOME/x'", "ask:delete-outside"],
    ["( cd .. && rm -rf adder )", "ask:delete-outside"],
    ["cd /etc && rm passwd", "ask:delete-outside"],
    ["echo $(rm -rf /var/x)", "ask:delete-outside"],
    ["find ~ -name '*.log' -delete", "ask:delete-outside"],
    ["find /opt -exec rm {} +", "ask:delete-outside"],
    ["ls | xargs rm", "ask:delete-outside"],
    ["rm -rf $UNKNOWN", "ask:delete-outside"],
    ["mv src/project.v ~/Desktop/", "ask:write-outside"],
    ["echo hi > /etc/hosts", "ask:write-outside"],
    ["D=/etc/x; echo > $D", "ask:write-outside"],
    ["cp a.v /usr/local/share/", "ask:write-outside"],
    ["curl -o /usr/local/bin/x https://example.com", "ask:write-outside"],
    ["git config --global user.name x", "ask:write-outside"],
    ["sudo make install", "ask:sudo"],
    ["brew install magic", "ask:package-install"],
    ["pip install cocotb", "ask:package-install"],
    ["npm i -g something", "ask:package-install"],
    ["docker system prune -af", "ask:docker-delete"],
    ["docker rmi ghcr.io/librelane/librelane:3.0.14", "ask:docker-delete"],
  ])("asks before %s", (command, expected) => {
    const f = gate(command);
    expect(f.map((x) => `${x.decision}:${x.id}`)).toContain(expected);
    expect(f.find((x) => `${x.decision}:${x.id}` === expected)?.reason).toMatch(
      /outside the project|root|software outside|Docker/,
    );
  });

  it("says what deleting the project directory means", () => {
    const f = gate(`rm -rf ${PROJECT}`);
    expect(f[0]?.reason).toBe(
      "This deletes or moves away the project directory itself outside the project and TapeLoop's tool directory.",
    );
  });

  it.each([
    "rm -rf build",
    "rm *.o",
    "rm *",
    "find . -name '*.pyc' -delete",
    `rm -rf ${SCRATCH}/x`,
    `echo x > ${TOOLS}/note`,
    "make 2>/dev/null",
    "cp a.v src/",
    "python3 -m venv .venv && source .venv/bin/activate && pip install cocotb",
    `${TOOLS}/venvs/cocotb/bin/pip install cocotb`,
  ])("lets %s through", (command) => {
    expect(gate(command)).toEqual([]);
  });

  it("resolves symbolic links before deciding", () => {
    const link = join(PROJECT, "elsewhere");
    symlinkSync(HOME, link);
    expect(ids("rm -rf elsewhere/stuff")).toEqual(["ask:delete-outside"]);
  });
});

describe("evidence integrity in the shell", () => {
  it.each([
    "echo '{}' > .tapeloop/state.json",
    "cat x | tee .tapeloop/state.json",
    "sed -i '' 's/failed/passed/' .tapeloop/state.json",
    "cp fake.json .tapeloop/runs/2026-x-tt_test/run.json",
    "rm -rf .tapeloop/runs",
    "rm .tapeloop/*",
    "rm -rf .tapeloop",
    "rm -f .tapeloop/state.*",
    "mv /tmp/x .tapeloop/ci/viewer.json",
  ])("blocks %s", (command) => {
    const f = gate(command);
    expect(f.map((x) => `${x.decision}:${x.id}`)).toContain("block:evidence");
    expect(f.find((x) => x.id === "evidence")?.reason).toMatch(
      /^Only TapeLoop's tools write \.tapeloop\/state\.json/,
    );
  });
});

describe("protected paths, per template", () => {
  const cases: [string, string, string, string][] = [
    // template, command, expected, reason fragment
    [
      "sky",
      "echo x >> .github/workflows/gds.yaml",
      "ask:workflows",
      "final check before submission",
    ],
    [
      "sky-analog",
      "rm .github/workflows/gds.yaml",
      "ask:workflows",
      "final check before submission",
    ],
    ["gf", "sed -i 's/a/b/' tt/project.py", "block:tt-tools", "tt-support-tools checkout"],
    [
      "ihp",
      "echo x > runs/wokwi/final/metrics.json",
      "block:harden-output",
      "A harden writes this",
    ],
    ["sky", "echo {} > src/config_merged.json", "block:harden-output", "A harden writes this"],
    [
      "sky-analog",
      "echo x > src/user_config.tcl",
      "block:harden-output",
      "Tiny Tapeout's tools write this",
    ],
    ["sky", "cp pass.xml test/results.xml", "block:test-output", "A test run writes this"],
    ["gf", "cp x.v test/gate_level_netlist.v", "block:test-output", "A test run writes this"],
    [
      "sky",
      "sed -i 's/38.87/40/' src/config.json",
      "ask:config-json",
      "DO NOT CHANGE ANYTHING BELOW THIS POINT",
    ],
    [
      "sky-analog",
      "cp mine.def def/tt_analog_1x2.def",
      "block:def-template",
      "Do not change the pin sizes or positions",
    ],
    [
      "sky-analog",
      "sed -i 's/a/b/' mag/tt_um_octocat_adder.mag",
      "ask:analog-pins",
      "Do not change the pin sizes or positions",
    ],
    [
      "sky-analog",
      "cp x.lef lef/tt_um_octocat_adder.lef",
      "ask:analog-export",
      "Magic's export of the top cell",
    ],
  ];
  it.each(cases)("%s: %s", (id, command, expected, fragment) => {
    const f = gate(command, id);
    expect(f.map((x) => `${x.decision}:${x.id}`)).toContain(expected);
    expect(f.find((x) => `${x.decision}:${x.id}` === expected)?.reason).toContain(fragment);
  });

  it("follows globs only as deep as they reach", () => {
    expect(ids("rm -rf *")).toEqual(["ask:config-json"]);
    expect(ids("rm -f src/*.json")).toEqual(["ask:config-json"]);
    expect(ids("rm .github/workflows/*.yaml")).toEqual(["ask:workflows"]);
  });

  it("lets deleting generated output through, as cleaning does", () => {
    expect(gate("rm -rf runs tt_submission src/user_config.json test/sim_build")).toEqual([]);
  });

  it("asks before writing inside .git", () => {
    expect(ids("echo x > .git/HEAD")).toEqual(["ask:git-history"]);
  });
});

describe("edit and write tools: content checks", () => {
  const path = (rel: string) => join(PROJECT, rel);
  const sky = readFileSync(
    new URL("./fixtures/templates/sky/src/config.json", import.meta.url),
    "utf8",
  );

  it("blocks evidence and asks for workflows, with the rule's message", () => {
    const evidence = fileChangeFindings(ctxFor(), path(".tapeloop/state.json"), "{}", '{"x":1}');
    expect(evidence).toMatchObject([{ id: "evidence", decision: "block" }]);
    const wf = fileChangeFindings(ctxFor(), path(".github/workflows/gds.yaml"), "a", "b");
    expect(wf).toMatchObject([{ id: "workflows", decision: "ask" }]);
    expect(wf[0]?.reason).toMatch(/final check before submission/);
  });

  it("lets a clock period change in src/config.json through and asks for a protected key", () => {
    expect(
      fileChangeFindings(
        ctxFor(),
        path("src/config.json"),
        sky,
        sky.replace('"CLOCK_PERIOD": 20', '"CLOCK_PERIOD": 25'),
      ),
    ).toEqual([]);
    const f = fileChangeFindings(
      ctxFor(),
      path("src/config.json"),
      sky,
      sky.replace("38.87", "40"),
    );
    expect(f).toMatchObject([
      { id: "config-json", decision: "ask", detail: "src/config.json: PDN_VPITCH" },
    ]);
  });

  it("asks for ihp's renamed keys, and for their former names in a project made before the rename", () => {
    const ihp = readFileSync(
      new URL("./fixtures/templates/ihp/src/config.json", import.meta.url),
      "utf8",
    );
    const ictx = () => ctxFor("ihp");
    const now = fileChangeFindings(
      ictx(),
      path("src/config.json"),
      ihp,
      ihp.replace('"PDN_VPITCH": 50.0', '"PDN_VPITCH": 40.0'),
    );
    expect(now).toMatchObject([
      { id: "config-json", decision: "ask", detail: "src/config.json: PDN_VPITCH" },
    ]);
    // The template's src/config.json before 18742c8b ("Fix deprecated librelane config vars").
    const before = ihp
      .replace('"IO_PIN_H_LENGTH"', '"FP_IO_HLENGTH"')
      .replace('"PDN_VPITCH"', '"FP_PDN_VPITCH"')
      .replace('"PDN_MULTILAYER"', '"FP_PDN_MULTILAYER"');
    const old = fileChangeFindings(
      ictx(),
      path("src/config.json"),
      before,
      before.replace('"FP_PDN_VPITCH": 50.0', '"FP_PDN_VPITCH": 40.0'),
    );
    expect(old).toMatchObject([
      { id: "config-json", decision: "ask", detail: "src/config.json: FP_PDN_VPITCH" },
    ]);
    expect(
      fileChangeFindings(
        ictx(),
        path("src/config.json"),
        before,
        before.replace('"CLOCK_PERIOD": 20', '"CLOCK_PERIOD": 25'),
      ),
    ).toEqual([]);
  });

  const mag = readFileSync(
    new URL("./fixtures/analog/project/mag/tt_um_tapeloop_analog.mag", import.meta.url),
    "utf8",
  );
  const actx = () => ctxFor("sky-analog", "tt_um_tapeloop_analog");
  const magPath = path("mag/tt_um_tapeloop_analog.mag");

  it("reads every port label's geometry, and the power stripes", () => {
    const geo = magPinGeometry(mag);
    expect(geo.get("clk")).toBe("metal4 14383 22476 14413 22576");
    expect([...geo.keys()]).toContain("ua[0]");
  });

  it("asks when an edit moves a pin, and not for other edits", () => {
    const moved = mag.replace(
      "flabel metal4 s 14383 22476 14413 22576",
      "flabel metal4 s 14300 22476 14330 22576",
    );
    expect(movedPins(mag, moved)).toEqual(["clk"]);
    const f = fileChangeFindings(actx(), magPath, mag, moved);
    expect(f).toMatchObject([
      { id: "analog-pins", decision: "ask", detail: "mag/tt_um_tapeloop_analog.mag: clk" },
    ]);
    expect(f[0]?.reason).toContain('"Do not change the pin sizes or positions"');
    expect(
      fileChangeFindings(
        actx(),
        magPath,
        mag,
        mag.replace("timestamp 1795477013", "timestamp 1795477099"),
      ),
    ).toEqual([]);
  });

  it("blocks shapes on metal 5", () => {
    const withMet5 = mag.replace("<< labels >>", "<< metal5 >>\nrect 0 0 100 100\n<< labels >>");
    expect(metal5Shapes(withMet5)).toBe(1);
    const f = fileChangeFindings(actx(), path("mag/sub.mag"), mag, withMet5);
    expect(f).toMatchObject([{ id: "metal5", decision: "block" }]);
    expect(f[0]?.reason).toContain("You are not allowed to use the metal 5 layer");
  });

  it("asks before creating or overwriting a file outside the project", () => {
    expect(fileChangeFindings(ctxFor(), join(HOME, ".zshrc"), "old", "new")).toMatchObject([
      {
        id: "write-outside",
        decision: "ask",
        reason: expect.stringContaining("overwrites a file outside"),
      },
    ]);
    expect(fileChangeFindings(ctxFor(), join(SCRATCH, "x.txt"), undefined, "new")).toEqual([]);
  });

  it("handles escaped quotes inside subshells", () => {
    const f = analyzeCommand('(echo "\\")"; git push)', ctxFor(), PROJECT);
    expect(f.map((x) => x.id)).toContain("git-push");
  });

  it("treats bash >&file redirection as a write, while allowing fd duplication >&2", () => {
    expect(analyzeCommand("echo '{}' >& .tapeloop/state.json", ctxFor(), PROJECT)[0]).toMatchObject(
      { id: "evidence", decision: "block" },
    );
    expect(analyzeCommand("echo x >& /etc/hosts", ctxFor(), PROJECT)[0]).toMatchObject({
      id: "write-outside",
      decision: "ask",
    });
    expect(analyzeCommand("echo ok >&2", ctxFor(), PROJECT)).toEqual([]);
    expect(analyzeCommand("echo ok 2>&1", ctxFor(), PROJECT)).toEqual([]);
  });

  it("follows existing dangling symlinks pointing outside the project", () => {
    const link = join(PROJECT, "dangling-outside");
    symlinkSync(join(HOME, "created-via-dangling.txt"), link);
    expect(fileChangeFindings(ctxFor(), link, undefined, "x")[0]).toMatchObject({
      id: "write-outside",
      decision: "ask",
    });
    expect(analyzeCommand("echo x > dangling-outside", ctxFor(), PROJECT)[0]).toMatchObject({
      id: "write-outside",
      decision: "ask",
    });
  });

  it("treats n>&file as a write too (bash writes the file for 1>&, zsh for any n), and n>&m- as a move", () => {
    expect(ids("echo x 1>& /etc/hosts")).toEqual(["ask:write-outside"]);
    expect(ids("echo x 2>&/etc/hosts")).toEqual(["ask:write-outside"]);
    expect(ids("echo '{}' 1>& .tapeloop/state.json")).toEqual(["block:evidence"]);
    expect(ids("echo x 1>&2")).toEqual([]);
    expect(ids("echo x 1>&2-")).toEqual([]);
    expect(ids("make 2>&1 >& build.log")).toEqual([]);
  });

  it("judges deleting a symbolic link where the link is, not only where it points", () => {
    // A link outside the project pointing into it: rm removes the link, outside the project.
    writeFileSync(path("pointed-at.txt"), "x");
    const live = join(HOME, "link-into-project");
    const dangling = join(HOME, "dangling-into-project");
    symlinkSync(path("pointed-at.txt"), live);
    symlinkSync(path("not-yet.txt"), dangling);
    for (const l of [live, dangling]) {
      expect(ids(`rm ${l}`)).toEqual(["ask:delete-outside"]);
      expect(ids(`unlink ${l}`)).toEqual(["ask:delete-outside"]);
    }
    // Writing through it still lands in the project.
    expect(ids(`echo x > ${dangling}`)).toEqual([]);
    // A link inside the project is still judged by what it points to as well.
    symlinkSync(join(HOME, "elsewhere.txt"), path("link-out"));
    expect(ids("rm link-out")).toEqual(["ask:delete-outside"]);
    symlinkSync(path("pointed-at.txt"), path("link-in"));
    expect(ids("rm link-in")).toEqual([]);
  });

  it("handles non-object JSON (e.g. null) in src/config.json without throwing", () => {
    const f = fileChangeFindings(ctxFor(), path("src/config.json"), "{}", "null");
    expect(f[0]).toMatchObject({ id: "config-json", decision: "ask" });
  });
});

describe("parseAllowList", () => {
  it("accepts gated actions and rules that ask", () => {
    const list = parseAllowList("git-push, gh-write workflows", templates);
    expect([...list.ids]).toEqual(["git-push", "gh-write", "workflows"]);
    expect(list.errors).toEqual([]);
  });

  it("allows nothing when one id is wrong or names a block", () => {
    const list = parseAllowList("git-push,evidence", templates);
    expect(list.ids.size).toBe(0);
    expect(list.errors).toEqual(['"evidence" is blocked outright and cannot be allowed.']);
    expect(parseAllowList("git-pusj", templates).errors[0]).toMatch(/is not a gated action/);
  });

  it("allows nothing by default", () => {
    expect(parseAllowList(undefined, templates).ids.size).toBe(0);
  });

  it("names every ask rule of every template", () => {
    expect([...allowableIds(templates).keys()]).toEqual(
      expect.arrayContaining([
        "git-push",
        "git-force-push",
        "workflows",
        "config-json",
        "analog-pins",
        "analog-export",
      ]),
    );
  });
});

describe("childEnv", () => {
  afterEach(() => resetLaunchEnv());

  it("leaves the environment alone when the launcher recorded nothing", () => {
    expect(launchEnvRecorded()).toBe(false);
    expect(childEnv({ PI_SKIP_VERSION_CHECK: "1" })).toEqual({ PI_SKIP_VERSION_CHECK: "1" });
  });

  it("gives child processes the user's own values, or none", () => {
    recordLaunchEnv({ PI_SKIP_VERSION_CHECK: "0" });
    expect(childEnv({ PI_SKIP_VERSION_CHECK: "1", PATH: "/bin" })).toEqual({
      PI_SKIP_VERSION_CHECK: "0",
      PATH: "/bin",
    });
    resetLaunchEnv();
    recordLaunchEnv({});
    expect(childEnv({ PI_SKIP_VERSION_CHECK: "1", PATH: "/bin" })).toEqual({ PATH: "/bin" });
  });

  it("applies to TapeLoop's tool environment too", () => {
    recordLaunchEnv({});
    const env = toolEnv(template("sky").pin, {
      base: { PATH: "/bin", PI_SKIP_VERSION_CHECK: "1" },
    }).env;
    expect(env.PI_SKIP_VERSION_CHECK).toBeUndefined();
  });
});

it("writes nothing while classifying", () => {
  writeFileSync(join(PROJECT, "keep.txt"), "x");
  gate("rm keep.txt > /etc/x");
  expect(readFileSync(join(PROJECT, "keep.txt"), "utf8")).toBe("x");
});

// Every way of writing or deleting the review of 2026-12-03 tried, with the decision each must get
// (ADR 0007, Amendments, 2026-12-03). A change to the parser that lets one through fails here, by
// name. `out` is a link in the project to a directory outside; `in` is a link in the home directory
// to the project.
describe("the guard's decisions, form by form", () => {
  const out = join(PROJECT, "tbl-out");
  const inLink = join(HOME, "tbl-in");
  mkdirSync(join(HOME, "tbl-outdir"), { recursive: true });
  symlinkSync(join(HOME, "tbl-outdir"), out);
  symlinkSync(PROJECT, inLink);
  const W = "ask:write-outside";
  const D = "ask:delete-outside";
  const table: [string, string[]][] = [
    // Redirections: every operator, every descriptor, every spelling of the target.
    ["echo x > /etc/hosts", [W]],
    ["echo x>/etc/hosts", [W]],
    ["echo x >> /etc/hosts", [W]],
    ["echo x >| /etc/hosts", [W]],
    ["echo x <> /etc/hosts", [W]],
    ["echo x &> /etc/hosts", [W]],
    ["echo x &>> /etc/hosts", [W]],
    ["echo x >& /etc/hosts", [W]],
    ["echo x 1>& /etc/hosts", [W]],
    ["echo x 2>& /etc/hosts", [W]],
    ["echo x 2> /etc/hosts", [W]],
    ["echo x 2>> /etc/hosts", [W]],
    ["echo x 3> /etc/hosts", [W]],
    ["exec > /etc/hosts", [W]],
    ["exec 3> /etc/hosts", [W]],
    ["echo x > '/etc/hosts'", [W]],
    ['echo x > "/etc/"hosts', [W]],
    ["echo x > /etc/host\\s", [W]],
    ["echo x > ~/f", [W]],
    ["echo x > $HOME/f", [W]],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the shell expands it, not JavaScript.
    ["echo x >${HOME}/f", [W]],
    ["f=/etc/hosts; echo x > $f", [W]],
    ["echo x > $(echo /etc/hosts)", [W]],
    ["echo x > `pwd`/f", [W]],
    // Descriptors only: nothing written.
    ["echo x >&2", []],
    ["echo x 2>&1", []],
    ["echo x 1>&2", []],
    ["echo x >&-", []],
    ["echo x 1>&2-", []],
    ["exec 3>&1", []],
    ["echo x <& 0", []],
    ["make 2>&1 | tee build.log", []],
    ["echo x > /dev/null", []],
    ["echo x > /dev/stderr", []],
    ["echo x > /dev/disk0", [W]],
    // Inside compound commands.
    ["(echo x > /etc/hosts)", [W]],
    ["{ echo x; } > /etc/hosts", [W]],
    ["(cd /etc && echo x > hosts)", [W]],
    ["if true; then echo x > /etc/hosts; fi", [W]],
    ["for f in a; do echo x > /etc/$f; done", [W]],
    ["cat <<EOF > /etc/hosts\nx\nEOF", [W]],
    ['(echo "\\")"; git push)', ["ask:git-push"]],
    ["(echo \\) ; git push)", ["ask:git-push"]],
    ["(echo ')'; touch /etc/a)", [W]],
    // Programs that write.
    ["echo x | tee /etc/hosts", [W]],
    ["echo x | tee -a /etc/hosts", [W]],
    ["echo x | sudo tee /etc/hosts", ["ask:sudo", W]],
    ["dd if=/dev/zero of=/etc/hosts", [W]],
    ["truncate -s0 /etc/hosts", [W]],
    ["install -m644 x /etc/hosts", [W]],
    ["ln -sf x /etc/hosts", [W]],
    ["mkdir /etc/new", [W]],
    ["chmod 777 /etc/hosts", [W]],
    ["touch /etc/hosts", [W]],
    // Evidence, by any route.
    ["echo x >& .tapeloop/state.json", ["block:evidence"]],
    ["echo x 1>& .tapeloop/state.json", ["block:evidence"]],
    ["cp /dev/null .tapeloop/state.json", ["block:evidence"]],
    // Links: followed before `..`, and a deleted link judged where it is.
    ["echo x > tbl-out/f", [W]],
    ["touch tbl-out/../x", [W]],
    ["rm tbl-out", [D]],
    ["rm -rf tbl-out/", [D]],
    [`echo x > ${inLink}/f`, []],
    [`rm ${inLink}`, [D]],
    [`rm -rf ${inLink}/src`, ["ask:config-json"]],
    // Security audit regressions: bracket globs, glob + .., .git globs, shell/wrapper bypasses.
    ["rm .tapeloop/[s]tate.json", ["block:evidence"]],
    ["rm -rf .g*t", ["ask:git-history"]],
    ["rm src*/../../etc/hosts", [D]],
    ["rm src*/../.tapeloop/state.json", ["block:evidence", D]],
    ['$"git" push origin main', ["ask:git-push"]],
    ["time -p git push origin main", ["ask:git-push"]],
    ["env -S 'git push origin main'", ["ask:git-push"]],
    ["env -C /etc rm hosts", [D]],
    ["bash -c -- 'git push origin main'", ["ask:git-push"]],
    ["bash <<< 'git push origin main'", ["ask:git-push"]],
    ['echo "${x:-$(git push origin main)}"', ["ask:git-push"]],
    ['echo "$((1 + $(git push origin main)))"', ["ask:git-push"]],
    ["cat <<EOF\n$(git push origin main)\nEOF", ["ask:git-push"]],
  ];
  it.each(table)("%s", (command, expected) => {
    expect(ids(command)).toEqual(expected);
  });

  it("strips FIRECRAWL_API_KEY case-insensitively in childEnv and toolEnv", () => {
    expect(
      childEnv({ FIRECRAWL_API_KEY: "fc-123", firecrawl_api_key: "fc-456", PATH: "/bin" }),
    ).toEqual({ PATH: "/bin" });
    const env = toolEnv(template("sky").pin, {
      base: { PATH: "/bin", FIRECRAWL_API_KEY: "fc-secret" },
    }).env;
    expect(env.FIRECRAWL_API_KEY).toBeUndefined();
  });

  it("preserves Windows drive roots in physicalPath", () => {
    expect(physicalPath("C:\\Users\\alice\\proj\\.tapeloop\\state.json", true)).toContain("C:");
    expect(physicalPath("C:\\Users\\alice\\proj\\.tapeloop\\state.json", true)).not.toMatch(
      /^[\\/]C:/,
    );
  });
});
