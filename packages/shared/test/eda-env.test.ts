import { execFileSync } from "node:child_process";
// The step runner, run directories, the managed tool environment, doctor and the pin check.
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  actionLibrelane,
  type BoundRunner,
  blockingChecks,
  checkPins,
  createRunDir,
  defaultRunner,
  doctorChecks,
  excludeTt,
  formatDoctor,
  formatPinFindings,
  hostChecks,
  INSTALL_PAGES,
  keepReports,
  loadPins,
  loadTemplates,
  PRECHECK_NIX_URL,
  parseActionDefaults,
  parseDevcontainerLibrelane,
  parseGdsWorkflow,
  parseGlTestIverilog,
  parseGuide,
  parsePrecheckNixpkgs,
  parsePrecheckPdks,
  parseTagCommits,
  pdkInstalled,
  pdkRootFor,
  type RunResult,
  rawGithubUrl,
  refsUrl,
  runStamp,
  runStep,
  shellQuote,
  stripAnsi,
  type Template,
  toolDirs,
  toolEnv,
  venvFor,
} from "../src/index.ts";
import { tempDir } from "./helpers.ts";

const tmp = tempDir("tapeloop-eda-env-");
afterAll(() => tmp.cleanup());

const templates = loadTemplates();
const tpl = (id: string) => templates.find((t) => t.id === id) as Template;

/** A smart-HTTP ref advertisement naming HEAD, as github.com answers git. */
const refsAnswer = (sha: string) =>
  `001e# service=git-upload-pack\n0000015a${sha} HEAD\0multi_ack thin-pack\n003f${sha} refs/heads/main\n0000`;

describe("runStep", () => {
  it("streams lines to the log and the callback and reports the exit code", async () => {
    const log = join(tmp.path, "a", "step.log");
    const seen: string[] = [];
    const res = await runStep(
      {
        label: "echo",
        command: process.execPath,
        args: [
          "-e",
          "console.log('one'); console.error('\\u001b[31mtwo\\u001b[0m'); process.stdout.write('three'); process.exit(3)",
        ],
        cwd: tmp.path,
        env: process.env,
        log,
      },
      { onLine: (l) => seen.push(l) },
    );
    expect(res.code).toBe(3);
    expect(res.cancelled).toBe(false);
    expect(res.lines).toBe(3);
    expect(res.firstLine).toBe(2);
    expect([...seen].sort()).toEqual(["one", "three", "two"]);
    const text = readFileSync(log, "utf8").split("\n");
    expect(text[0]).toMatch(/^\$ \(cd .* && .*node/);
    expect(text.at(-2)).toBe("TapeLoop: exit 3");
  });

  it("keeps only the final state of a progress line", () => {
    expect(stripAnsi("\u001b[1mbold\u001b[0m")).toBe("bold");
  });

  it("preserves CRLF-terminated lines and keeps the final state of CR progress lines", async () => {
    const log = join(tmp.path, "crlf.log");
    const seen: string[] = [];
    const res = await runStep(
      {
        label: "crlf",
        command: process.execPath,
        args: ["-e", "process.stdout.write('hello\\r\\n50%\\r100%\\r\\nworld\\r\\n')"],
        cwd: tmp.path,
        env: process.env,
        log,
      },
      { onLine: (l) => seen.push(l) },
    );
    expect(res.code).toBe(0);
    expect(seen).toEqual(["hello", "100%", "world"]);
    expect(res.tail).toEqual(["hello", "100%", "world"]);
  });

  it("reports a missing program as 127", async () => {
    const res = await runStep({
      label: "x",
      command: "tapeloop-no-such-tool",
      args: [],
      cwd: tmp.path,
      env: process.env,
      log: join(tmp.path, "b.log"),
    });
    expect(res.code).toBe(127);
    expect(res.tail.at(-1)).toMatch(/command not found/);
  });

  it("cancels the whole process group", async () => {
    const ctl = new AbortController();
    const marker = join(tmp.path, "child-alive");
    // The child starts a grandchild that would write the marker after 3 s.
    const grandchild =
      "setTimeout(() => require('fs').writeFileSync(process.env.MARKER, 'x'), 3000)";
    const script = `require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(grandchild)}], { stdio: 'inherit' }); console.log('started'); setInterval(() => {}, 1000)`;
    const p = runStep(
      {
        label: "long",
        command: process.execPath,
        args: ["-e", script],
        cwd: tmp.path,
        env: { ...process.env, MARKER: marker },
        log: join(tmp.path, "c.log"),
      },
      { signal: ctl.signal, killGraceMs: 500, onLine: (l) => l === "started" && ctl.abort() },
    );
    const res = await p;
    expect(res.cancelled).toBe(true);
    expect(res.code).toBe(143);
    await new Promise((r) => setTimeout(r, 3500));
    expect(existsSync(marker)).toBe(false);
    expect(readFileSync(join(tmp.path, "c.log"), "utf8")).toContain(
      "TapeLoop: cancelled; sending SIGTERM",
    );
  }, 10_000);

  it("does not start when already cancelled", async () => {
    const ctl = new AbortController();
    ctl.abort();
    const res = await runStep(
      {
        label: "x",
        command: process.execPath,
        args: ["-e", "1"],
        cwd: tmp.path,
        env: process.env,
        log: join(tmp.path, "d.log"),
      },
      { signal: ctl.signal },
    );
    expect(res).toMatchObject({ cancelled: true, lines: 0 });
  });

  it("quotes commands for display", () => {
    expect(shellQuote(["python", "tt/tt_tool.py", "--pdk", "sky130A", "it's", ""])).toBe(
      "python tt/tt_tool.py --pdk sky130A 'it'\\''s' ''",
    );
  });
});

describe("run directories", () => {
  it("creates .tapeloop/runs/<timestamp>-<tool>/ ignored by git, unique per run", () => {
    const root = join(tmp.path, "proj-runs");
    mkdirSync(root);
    const now = new Date("2026-11-24T06:49:24.123Z");
    expect(runStamp(now)).toBe("20261124T064924Z");
    const a = createRunDir(root, "harden", now);
    const b = createRunDir(root, "harden", now);
    expect(a.rel).toBe(".tapeloop/runs/20261124T064924Z-harden");
    expect(b.rel).toBe(".tapeloop/runs/20261124T064924Z-harden-2");
    expect(readFileSync(join(root, ".tapeloop", "runs", ".gitignore"), "utf8")).toMatch(/^\*$/m);
  });

  it("keeps copies of the reports it cites", () => {
    const root = join(tmp.path, "proj-keep");
    mkdirSync(join(root, "runs", "wokwi", "final"), { recursive: true });
    writeFileSync(join(root, "runs", "wokwi", "final", "metrics.json"), "{}");
    const run = createRunDir(root, "harden");
    const kept = keepReports(root, run, join(root, "runs", "wokwi"), [
      "final/metrics.json",
      "missing.log",
    ]);
    expect([...kept]).toEqual([["final/metrics.json", `${run.rel}/reports/final/metrics.json`]]);
  });
});

describe("tool environment", () => {
  const dirs = toolDirs("/home/u");

  it("keeps everything under ~/.tapeloop/toolchain, one environment per LibreLane version", () => {
    expect(dirs.tools).toBe("/home/u/.tapeloop/toolchain");
    expect(venvFor(dirs, tpl("sky").pin)).toBe(
      "/home/u/.tapeloop/toolchain/venvs/librelane-3.0.17",
    );
    expect(venvFor(dirs, tpl("gf").pin)).toBe("/home/u/.tapeloop/toolchain/venvs/librelane-3.0.14");
    expect(venvFor(dirs, tpl("ihp").pin)).toBe(
      "/home/u/.tapeloop/toolchain/venvs/librelane-3.1.0rc1",
    );
    expect(venvFor(dirs, tpl("sky-analog").pin)).toBe(
      "/home/u/.tapeloop/toolchain/venvs/tt-support-tools",
    );
  });

  it("gives digital and analog sky130 separate PDK roots, because ciel enables one version per root", () => {
    expect(pdkRootFor(dirs, tpl("sky").pin)).toBe(
      "/home/u/.tapeloop/toolchain/pdk/librelane-3.0.17",
    );
    expect(pdkRootFor(dirs, tpl("sky-analog").pin)).toBe(
      "/home/u/.tapeloop/toolchain/pdk/precheck-0536d02d875c",
    );
  });

  it("sets the guide's variables from the pin and never passes PI_PACKAGE_DIR on", () => {
    const te = toolEnv(tpl("ihp").pin, {
      dirs,
      base: { PATH: "/usr/bin", PI_PACKAGE_DIR: "/x", PDK: "sky130A" },
      platform: "linux",
    });
    expect(te.vars).toEqual({
      PDK_ROOT: "/home/u/.tapeloop/toolchain/pdk/librelane-3.1.0rc1",
      PDK: "ihp-sg13cmos5l",
      LIBRELANE_TAG: "3.1.0rc1",
      VIRTUAL_ENV: "/home/u/.tapeloop/toolchain/venvs/librelane-3.1.0rc1",
    });
    expect(te.env.PATH).toBe("/home/u/.tapeloop/toolchain/venvs/librelane-3.1.0rc1/bin:/usr/bin");
    expect(te.env.PI_PACKAGE_DIR).toBeUndefined();
    expect(te.python).toBe("/home/u/.tapeloop/toolchain/venvs/librelane-3.1.0rc1/bin/python");
  });

  it("counts a PDK as installed only when enabled at the expected version", () => {
    const root = join(tmp.path, "pdkroot");
    const v = join(root, "ciel", "sky130", "versions", "abc123", "sky130A", "libs.tech");
    mkdirSync(v, { recursive: true });
    expect(pdkInstalled(root, "sky130A")).toBe(false); // downloaded, not enabled
    symlinkSync(join("ciel", "sky130", "versions", "abc123", "sky130A"), join(root, "sky130A"));
    expect(pdkInstalled(root, "sky130A")).toBe(true);
    expect(pdkInstalled(root, "sky130A", "abc123")).toBe(true);
    expect(pdkInstalled(root, "sky130A", "def456")).toBe(false);
  });
});

/** A fake machine: answers commands from a table, records what was asked. */
function fakeRunner(
  answers: Record<string, Partial<RunResult> | ((args: string[]) => Partial<RunResult>)>,
): BoundRunner & { calls: string[] } {
  const calls: string[] = [];
  const run = (async (command: string, args: string[]) => {
    const key = [command, ...args].join(" ");
    calls.push(key);
    const hit = Object.entries(answers).find(([k]) => key.startsWith(k) || key.endsWith(k));
    const a = hit
      ? typeof hit[1] === "function"
        ? hit[1](args)
        : hit[1]
      : { code: 127, stderr: `${command}: command not found` };
    return { code: 0, stdout: "", stderr: "", ...a };
  }) as BoundRunner & { calls: string[] };
  run.calls = calls;
  return run;
}

describe("doctor", () => {
  const home = join(tmp.path, "home");
  const root = join(home, "proj");
  beforeAll(() => {
    mkdirSync(join(root, "test"), { recursive: true });
    writeFileSync(join(root, "test", "requirements.txt"), "cocotb==2.1.0\n");
  });

  it("with Colima stopped, the simulator's fix starts Colima instead of installing Icarus Verilog", async () => {
    // The 2026-11-25 end-to-end test: Colima stopped between two test runs, and tt_gl_test's setup
    // offered `brew install icarus-verilog`.
    const run = fakeRunner({
      "docker info": { code: 1, stderr: "Cannot connect to the Docker daemon" },
      "docker context ls": { stdout: '{"Name":"colima","Current":true}\n' },
      "colima --version": { stdout: "colima version 0.9.1\n" },
    });
    const checks = await doctorChecks(root, tpl("sky"), {
      run,
      home,
      platform: "darwin",
      env: { PATH: "/usr/bin" },
      exists: () => false,
    });
    const byId = Object.fromEntries(checks.map((c) => [c.id, c]));
    expect(byId.docker?.fix?.commands).toEqual([{ argv: ["colima", "start"] }]);
    expect(byId.simulator?.status).toBe("fail");
    expect(byId.simulator?.fix?.commands).toEqual([{ argv: ["colima", "start"] }]);
    expect(byId.simulator?.detail).toContain("start colima's docker vm");
    expect(run.calls.some((c) => c.startsWith("brew"))).toBe(false);
  });

  it("on a bare machine offers the guide's setup, in order, with exact commands", async () => {
    const run = fakeRunner({
      "docker info": { code: 1, stderr: "Cannot connect to the Docker daemon" },
      "docker context ls": {
        stdout: '{"Name":"default","Current":true}\n{"Name":"colima","Current":false}\n',
      },
      "docker --context colima info": { stdout: "29.5.2\n" },
      "python3.12 -c": { stdout: "3.12\n" },
      "uv --version": { stdout: "uv 0.13.4\n" },
      "git init -q": { code: 0 },
      "--exclude-standard": { stdout: ".gitignore\ninfo.yaml\nsrc/project.v\ntt/\n" },
    });
    const checks = await doctorChecks(root, tpl("sky"), {
      run,
      home,
      platform: "darwin",
      env: { PATH: "/usr/bin" },
      exists: () => false,
    });
    const byId = Object.fromEntries(checks.map((c) => [c.id, c]));
    expect(byId.docker?.status).toBe("fail");
    expect(byId.docker?.fix?.commands).toEqual([{ argv: ["docker", "context", "use", "colima"] }]);
    expect(byId["tt-support-tools"]?.fix?.commands).toEqual([
      { argv: ["git", "clone", "https://github.com/TinyTapeout/tt-support-tools", "tt"] },
    ]);
    expect(byId.python?.status).toBe("ok");
    // tt_tool.py --harden records the commit: not a repository yet, so git init and a first commit.
    expect(byId.git?.fix?.commands.map((c) => c.argv.join(" "))).toEqual([
      "git init -q",
      "git add -A -- . :(exclude)tt",
      "git commit -q -m Initial commit",
    ]);
    // The file list git itself gives (so .gitignore applies), shown before the user decides.
    expect(byId.git?.fix?.preview).toEqual([
      "The first commit will hold these 3 files (the project's .gitignore applies; tt/, the tt-support-tools clone, is left out):",
      "  .gitignore",
      "  info.yaml",
      "  src/project.v",
    ]);
    expect(
      run.calls.some(
        (c) => c.includes("--work-tree") && c.endsWith("ls-files --others --exclude-standard"),
      ),
    ).toBe(true);
    // The environment needs tt/ first (its requirements.txt), so it is skipped, not offered.
    expect(byId.venv?.status).toBe("skip");
    expect(byId.librelane?.status).toBe("skip");
    // No Icarus Verilog, and Docker installed but not answering on the current context: the fix
    // is Docker's own, so the tests run in the pinned image, never a host install.
    expect(byId.simulator?.status).toBe("fail");
    expect(byId.simulator?.fix?.commands).toEqual([
      { argv: ["docker", "context", "use", "colima"] },
    ]);
    expect(byId.simulator?.detail).toMatch(/^Docker is not running, so the tests cannot run/);
    expect(byId.cocotb?.status).toBe("skip");
    expect(byId.render?.status).toBe("warn");
    const text = formatDoctor(checks, root).join("\n");
    expect(text).toContain("$ docker context use colima");
    expect(blockingChecks(checks, "tt_harden").map((c) => c.id)).toEqual(
      ["docker", "tt-support-tools", "git", "venv", "librelane", "pdk", "image"].filter(
        (id) => byId[id]?.status === "fail",
      ),
    );
    expect(blockingChecks(checks, "tt_synth").map((c) => c.id)).toEqual(
      blockingChecks(checks, "tt_lint").map((c) => c.id),
    );
    expect(blockingChecks(checks, "tt_synth").length).toBeGreaterThan(0);
  });

  it("with tt/ present offers to create the environment and install LibreLane at the pin", async () => {
    const run = fakeRunner({
      "docker info": { stdout: "29\n" },
      "uv --version": { stdout: "uv\n" },
      "python3.12 -c": { stdout: "3.12\n" },
    });
    const exists = (p: string) => p.endsWith("tt_tool.py");
    const checks = await doctorChecks(root, tpl("sky"), {
      run,
      home,
      platform: "linux",
      env: {},
      exists,
    });
    const venv = checks.find((c) => c.id === "venv");
    const v = join(home, ".tapeloop", "toolchain", "venvs", "librelane-3.0.17");
    expect(venv?.fix?.commands.map((c) => c.argv)).toEqual([
      ["uv", "venv", "--python", "3.12", "--seed", v],
      [
        join(v, "bin", "python"),
        "-m",
        "pip",
        "install",
        "-r",
        join(root, "tt", "requirements.txt"),
      ],
      [join(v, "bin", "python"), "-m", "pip", "install", "librelane==3.0.17"],
    ]);
    // No Icarus Verilog but Docker runs: tests will use the simulation container, which needs building.
    const sim = checks.find((c) => c.id === "simulator");
    expect(sim?.status).toBe("fail");
    expect(sim?.detail).toMatch(
      /tests run in the container tapeloop-sim:[0-9a-f]{12}, which is not built yet/,
    );
    const build = sim?.fix?.commands[0]?.argv as string[];
    expect(build.slice(0, 3)).toEqual(["docker", "build", "-t"]);
    expect(readFileSync(join(build[4] as string, "Dockerfile"), "utf8")).toContain(
      "iverilog=12.0-2build2",
    );
  });

  it("when the environment is ready, checks LibreLane's version and offers the PDK and image downloads", async () => {
    const v = join(home, ".tapeloop", "toolchain", "venvs", "librelane-3.0.17");
    const py = join(v, "bin", "python");
    const run = fakeRunner({
      "docker info": { stdout: "29\n" },
      [`${py} -c import sys, yaml`]: { stdout: "3.12\n" },
      [`${py} -c import cairosvg`]: { code: 0 },
      [`${py} -m librelane --version`]: { stdout: "LibreLane v3.0.17\n" },
      [`${py} -c from librelane.common.misc import get_pdk_hash`]: {
        stdout: "8afc8346a57fe1ab7934ba5a6056ea8b43078e71\n",
      },
      "docker image inspect": { code: 1 },
      "iverilog -V": { stdout: "Icarus Verilog version 12.0 (stable) ()\n" },
    });
    const exists = (p: string) => p.endsWith("tt_tool.py") || p === py;
    const checks = await doctorChecks(root, tpl("sky"), {
      run,
      home,
      platform: "linux",
      env: { PDK: "gf180mcuD" },
      exists,
    });
    const byId = Object.fromEntries(checks.map((c) => [c.id, c]));
    expect(byId.librelane?.status).toBe("ok");
    const pdkRoot = join(home, ".tapeloop", "toolchain", "pdk", "librelane-3.0.17");
    expect(byId.pdk?.fix?.commands.at(-1)?.argv).toEqual([
      join(v, "bin", "ciel"),
      "enable",
      "--pdk-root",
      pdkRoot,
      "--pdk",
      "sky130A",
      "8afc8346a57fe1ab7934ba5a6056ea8b43078e71",
    ]);
    expect(byId.image?.fix?.commands).toEqual([
      { argv: ["docker", "pull", "ghcr.io/librelane/librelane:3.0.17"] },
    ]);
    expect(byId.env?.status).toBe("warn");
    expect(byId.env?.detail).toContain("Your shell sets PDK=gf180mcuD");
    expect(byId.mount).toBeUndefined();
  });

  it("never offers to install analog tools: local when installed, otherwise the analog image", async () => {
    const run = fakeRunner({
      "magic --version": { stdout: "8.3.568\n" },
      "klayout -v": { stdout: "KLayout 0.29.12\n" },
      "docker info": { code: 1, stderr: "Cannot connect" },
    });
    const checks = await doctorChecks(root, tpl("sky-analog"), {
      run,
      home,
      platform: "darwin",
      env: {},
      exists: () => false,
    });
    const byId = Object.fromEntries(checks.map((c) => [c.id, c]));
    expect(byId.docker).toBeUndefined();
    expect(byId.magic).toMatchObject({
      status: "ok",
      detail: "magic 8.3.568 found; it runs locally",
    });
    expect(byId.klayout?.status).toBe("ok");
    // Docker is not running: netgen and ngspice cannot run anywhere, and nothing offers an install.
    for (const id of ["netgen", "ngspice", "xschem"]) {
      expect(byId[id]?.status).toBe("warn");
      expect(byId[id]?.fix).toBeUndefined();
    }
    expect(byId.ngspice?.detail).toMatch(/not on PATH and Docker is not running/);
    expect(byId.xschem?.detail).toMatch(/needs a window, so it is local-only/);
    expect(byId["analog-image"]).toBeUndefined();
  });

  it("offers to build the analog image for the tools not installed, shown first, and says what a failed build leaves", async () => {
    const run = fakeRunner({
      "magic --version": { stdout: "8.3.623\n" },
      "docker info": { stdout: "29\n" },
      "docker image inspect tapeloop-analog:": { code: 1 },
    });
    const checks = await doctorChecks(root, tpl("sky-analog"), {
      run,
      home,
      platform: "darwin",
      env: {},
      exists: () => false,
    });
    const byId = Object.fromEntries(checks.map((c) => [c.id, c]));
    // A local Magic that is not CI's version still runs locally, with a note.
    expect(byId.magic?.status).toBe("ok");
    expect(byId.magic?.detail).toMatch(
      /magic 8\.3\.623 found; it runs locally\. CI's precheck uses Magic 8\.3\.568/,
    );
    expect(byId.netgen?.status).toBe("warn");
    expect(byId.netgen?.detail).toMatch(
      /runs in tapeloop-analog:[0-9a-f]{12} once that image is built/,
    );
    const image = byId["analog-image"];
    expect(image?.status).toBe("fail");
    expect(image?.covers).toEqual(["netgen", "ngspice"]);
    const argv = image?.fix?.commands[0]?.argv as string[];
    expect(argv.slice(0, 5)).toEqual([
      "docker",
      "build",
      "--force-rm",
      "-t",
      expect.stringMatching(/^tapeloop-analog:[0-9a-f]{12}$/),
    ]);
    expect(argv[5]).toMatch(/\.tapeloop\/toolchain\/analog\/[0-9a-f]{12}$/);
    expect(readFileSync(join(argv[5] as string, "Dockerfile"), "utf8")).toContain(
      "--branch 8.3.568",
    );
    expect(image?.fix?.summary).toMatch(
      /Magic 8\.3\.568 \(CI precheck's version\) and netgen 1\.5\.316 from source, ngspice 42\+ds-3build1 from Ubuntu/,
    );
    expect(image?.fix?.onFailure).toMatch(/^No tapeloop-analog:[0-9a-f]{12} image was tagged/);
    // It holds up LVS and simulation, never DRC, which needs only the local Magic.
    expect(blockingChecks(checks, "tt_analog_drc").map((c) => c.id)).not.toContain("analog-image");
    expect(blockingChecks(checks, "tt_analog_sim").map((c) => c.id)).toContain("analog-image");
    expect(blockingChecks(checks, "tt_analog_lvs").map((c) => c.id)).toContain("analog-image");
  });

  it("warns when the analog image would not see a project outside the home directory", async () => {
    const run = fakeRunner({ "docker info": { stdout: "29\n" } });
    const outside = join(tmp.path, "elsewhere");
    mkdirSync(outside, { recursive: true });
    const checks = await doctorChecks(outside, tpl("sky-analog"), {
      run,
      home,
      platform: "darwin",
      env: {},
      exists: () => false,
    });
    expect(checks.find((c) => c.id === "mount")?.detail).toMatch(
      /outside your home directory.*the analog image cannot see the project/,
    );
  });

  it("runs the missing analog tools in the built image", async () => {
    const run = fakeRunner({
      "docker info": { stdout: "29\n" },
      "docker image inspect tapeloop-analog:": { stdout: "785000000\n" },
    });
    const checks = await doctorChecks(root, tpl("sky-analog"), {
      run,
      home,
      platform: "darwin",
      env: {},
      exists: () => false,
    });
    const byId = Object.fromEntries(checks.map((c) => [c.id, c]));
    for (const id of ["magic", "netgen", "ngspice"]) {
      expect(byId[id]?.status).toBe("ok");
      expect(byId[id]?.detail).toMatch(
        /^not installed locally; it runs in tapeloop-analog:[0-9a-f]{12} \(/,
      );
    }
    expect(byId["analog-image"]?.status).toBe("ok");
    expect(byId.images?.notes).toContainEqual(
      expect.stringMatching(/^tapeloop-analog:[0-9a-f]{12} {2}785 MB$/),
    );
    expect(blockingChecks(checks, "tt_analog_sim").map((c) => c.id)).not.toContain("analog-image");
  });
});

describe("doctor: the analog PDK link", () => {
  it("recreates .tapeloop/pdk/<pdk> when the PDK is installed, as after a fresh clone", async () => {
    const home = join(tmp.path, "home-link");
    const root = join(home, "proj");
    mkdirSync(root, { recursive: true });
    const tpl = loadTemplates().find((t) => t.id === "sky-analog") as Template;
    const pdkRoot = toolEnv(tpl.pin, { dirs: toolDirs(home), base: {} }).pdkRoot;
    const version = tpl.pin.precheckPdk as string;
    const real = join(pdkRoot, "ciel", "sky130", "versions", version, "sky130A");
    mkdirSync(join(real, "libs.tech"), { recursive: true });
    symlinkSync(real, join(pdkRoot, "sky130A"));
    const checks = await doctorChecks(root, tpl, {
      run: fakeRunner({}),
      home,
      platform: "darwin",
      env: {},
      exists: (p) => existsSync(p),
    });
    const link = checks.find((c) => c.id === "pdk-link");
    expect(link?.status).toBe("ok");
    expect(link?.detail).toMatch(/^\.tapeloop\/pdk\/sky130A points at /);
    expect(existsSync(join(root, ".tapeloop", "pdk", "sky130A", "libs.tech"))).toBe(true);
  });
});

describe("tt/ in the repository's local exclude file", () => {
  it("adds the project's tt/ to .git/info/exclude once, anchored at the project's path", async () => {
    const repo = join(tmp.path, "excl-repo");
    const root = join(repo, "chip");
    mkdirSync(join(root, "tt"), { recursive: true });
    writeFileSync(join(root, "tt", "tt_tool.py"), "# tool\n");
    writeFileSync(join(root, "info.yaml"), "project: {}\n");
    const git = (...a: string[]) =>
      execFileSync("git", ["-C", repo, ...a], {
        encoding: "utf8",
        env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" },
      });
    git("init", "-q");
    const ctx = { root, deps: { run: defaultRunner, env: process.env } };
    expect(git("status", "--porcelain", "--untracked-files=all")).toContain("chip/tt/tt_tool.py");
    // The exclude file is outside the project (in the repository above it): shown absolute.
    expect(await excludeTt(ctx as never)).toBe(join(repo, ".git", "info", "exclude"));
    expect(await excludeTt(ctx as never)).toBeDefined();
    const exclude = readFileSync(join(repo, ".git", "info", "exclude"), "utf8");
    expect(exclude.match(/^\/chip\/tt\/$/gm)).toHaveLength(1);
    expect(exclude).toContain("# Added by TapeLoop: the tt-support-tools checkout.");
    expect(git("status", "--porcelain", "--untracked-files=all")).not.toContain("tt/");
    expect(readFileSync(join(repo, ".git", "info", "exclude"), "utf8")).toBe(exclude);
  });

  it("does nothing outside a git repository", async () => {
    const root = join(tmp.path, "excl-none");
    mkdirSync(root, { recursive: true });
    const run = fakeRunner({ "git -C": { code: 128, stderr: "not a git repository" } });
    expect(await excludeTt({ root, deps: { run, env: {} } } as never)).toBeUndefined();
  });
});

describe("doctor: Python, simulation and images", () => {
  const home = join(tmp.path, "home2");
  const root = join(home, "proj");
  beforeAll(() => {
    mkdirSync(join(root, "test"), { recursive: true });
    writeFileSync(join(root, "test", "requirements.txt"), "cocotb==2.1.0\n");
  });

  it("rejects Python other than 3.11 or 3.12, with the reason", async () => {
    const run = fakeRunner({ "python3 -c": { stdout: "3.14\n" } });
    const checks = await doctorChecks(root, tpl("sky"), {
      run,
      home,
      platform: "linux",
      env: {},
      exists: (p) => p.endsWith("tt_tool.py"),
    });
    const py = checks.find((c) => c.id === "python");
    expect(py?.status).toBe("fail");
    expect(py?.detail).toBe(
      "no Python 3.11 or 3.12 (found python3 3.14; no uv). TapeLoop needs Python 3.11 or 3.12: tt-support-tools needs 3.11 or newer (the local hardening guide), and its numpy==1.26.4 pin has no wheels after 3.12.",
    );
    expect(checks.find((c) => c.id === "venv")?.status).toBe("skip");
  });

  it("with uv, uses its 3.12 and says why the other Python is not used", async () => {
    const run = fakeRunner({
      "python3 -c": { stdout: "3.13\n" },
      "uv --version": { stdout: "uv\n" },
    });
    const checks = await doctorChecks(root, tpl("sky"), {
      run,
      home,
      platform: "linux",
      env: {},
      exists: () => false,
    });
    expect(checks.find((c) => c.id === "python")?.detail).toMatch(
      /^uv will provide Python 3\.12 \(found python3 3\.13, which TapeLoop does not use: TapeLoop needs Python 3\.11 or 3\.12/,
    );
  });

  it("rejects a managed environment made with another Python and offers to remake it", async () => {
    const v = join(home, ".tapeloop", "toolchain", "venvs", "librelane-3.0.17");
    const py = join(v, "bin", "python");
    const run = fakeRunner({
      [`${py} -c import sys; print`]: { stdout: "3.13\n" },
      [`${py} -c import sys, yaml`]: { stdout: "3.13\n" },
      "python3.12 -c": { stdout: "3.12\n" },
    });
    const checks = await doctorChecks(root, tpl("sky"), {
      run,
      home,
      platform: "linux",
      env: {},
      exists: (p) => p === py || p.endsWith("tt_tool.py"),
    });
    const c = checks.find((x) => x.id === "python");
    expect(c?.status).toBe("fail");
    expect(c?.detail).toMatch(
      /^~\/\.tapeloop\/toolchain\/venvs\/librelane-3\.0\.17 uses Python 3\.13\. TapeLoop needs Python 3\.11 or 3\.12/,
    );
    expect(c?.fix?.commands.map((x) => x.argv.join(" "))).toEqual([
      `rm -rf ${v}`,
      `python3.12 -m venv ${v}`,
    ]);
  });

  it("makes environments with a Python's real path, never through a link such as uv's ~/.local/bin", async () => {
    const v = join(home, ".tapeloop", "toolchain", "venvs", "librelane-3.0.17");
    const py = join(v, "bin", "python");
    const run = fakeRunner({
      [`${py} -c import sys; print`]: { stdout: "3.13\n" },
      [`${py} -c import sys, yaml`]: { stdout: "3.13\n" },
      "python3.12 -c": { stdout: "3.12\n/opt/python/3.12.11/bin/python3.12\n" },
    });
    const checks = await doctorChecks(root, tpl("sky"), {
      run,
      home,
      platform: "linux",
      env: {},
      exists: (p) => p === py || p.endsWith("tt_tool.py"),
    });
    expect(
      checks.find((x) => x.id === "python")?.fix?.commands.map((x) => x.argv.join(" ")),
    ).toEqual([`rm -rf ${v}`, `/opt/python/3.12.11/bin/python3.12 -m venv ${v}`]);
  });

  it("finds environments moved with the tool directory, offers the repair, and holds tools until then", async () => {
    const moved = join(home, ".tapeloop", "toolchain", "venvs", "cocotb-moved");
    const was = join(home, ".tapeloop", "tools", "venvs", "cocotb-moved");
    mkdirSync(join(moved, "bin"), { recursive: true });
    writeFileSync(join(moved, "bin", "cocotb-config"), `#!${was}/bin/python3\nimport sys\n`);
    writeFileSync(join(moved, "pyvenv.cfg"), `command = /usr/bin/python3 -m venv ${was}\n`);
    try {
      const checks = await doctorChecks(root, tpl("sky"), {
        run: fakeRunner({}),
        home,
        platform: "linux",
        env: {},
        exists: () => false,
      });
      const c = checks.find((x) => x.id === "venv-paths");
      expect(c?.status).toBe("fail");
      expect(c?.detail).toContain(
        "~/.tapeloop/toolchain/venvs/cocotb-moved names ~/.tapeloop/tools/venvs/cocotb-moved",
      );
      expect(c?.fix?.commands[0]?.argv.slice(0, 2)).toEqual(["perl", "-pi"]);
      expect(c?.fix?.commands[0]?.argv.slice(4)).toEqual([
        was,
        moved,
        "bin/cocotb-config",
        "pyvenv.cfg",
      ]);
      expect(c?.fix?.commands[0]?.cwd).toBe(moved);
      for (const tool of ["tt_test", "tt_gl_test", "tt_harden", "tt_analog_sim"])
        expect(blockingChecks(checks, tool).map((x) => x.id)).toContain("venv-paths");
      execFileSync("perl", c?.fix?.commands[0]?.argv.slice(1) as string[], { cwd: moved });
      const again = await doctorChecks(root, tpl("sky"), {
        run: fakeRunner({}),
        home,
        platform: "linux",
        env: {},
        exists: () => false,
      });
      expect(again.find((x) => x.id === "venv-paths")?.status).toBe("ok");
    } finally {
      execFileSync("rm", ["-rf", moved]);
    }
  });

  it("runs tests in the simulation container when Icarus Verilog is missing, and reports TapeLoop's images", async () => {
    const run = fakeRunner({
      "docker info": { stdout: "29\n" },
      "docker image inspect ghcr.io/librelane/librelane:3.0.14": { stdout: "7500000000\n" },
      "docker image inspect tapeloop-sim:": { stdout: "850000000\n" },
      "docker image inspect ubuntu:24.04@": { stdout: "101000000\n" },
      "docker image inspect ghcr.io/librelane/librelane:3.0.17": { code: 1 },
      "docker image inspect ghcr.io/librelane/librelane:3.1.0rc1": { code: 1 },
    });
    const checks = await doctorChecks(root, tpl("sky"), {
      run,
      home,
      platform: "darwin",
      env: {},
      exists: () => false,
    });
    const byId = Object.fromEntries(checks.map((c) => [c.id, c]));
    expect(byId.simulator).toMatchObject({ status: "ok" });
    expect(byId.simulator?.detail).toMatch(
      /^tests run in the container tapeloop-sim:[0-9a-f]{12} \(Icarus Verilog 12\.0-2build2 for RTL tests, 13\.0 for gate-level tests, as CI\), because Icarus Verilog is not installed locally$/,
    );
    const setup = byId.cocotb?.fix?.commands[0]?.argv as string[];
    expect(setup.slice(0, 4)).toEqual(["docker", "run", "--rm", "--name"]);
    expect(setup.at(-1)).toMatch(
      /python3 -m venv .*cocotb-[0-9a-f]{12}-sim-[0-9a-f]{12} && .*-m pip install -r .*test\/requirements\.txt/,
    );
    expect(byId.images?.detail).toBe("3 in Docker's storage, 8.5 GB in all");
    expect(byId.images?.notes).toEqual([
      "ghcr.io/librelane/librelane:3.0.14  7.5 GB",
      expect.stringMatching(/^ubuntu:24\.04@sha256:[0-9a-f]{64} {2}101 MB$/),
      expect.stringMatching(/^tapeloop-sim:[0-9a-f]{12} {2}850 MB$/),
      "ghcr.io/librelane/librelane:3.1.0rc1  not pulled or built",
      "ghcr.io/librelane/librelane:3.0.17  not pulled or built",
      expect.stringMatching(/^tapeloop-analog:[0-9a-f]{12} {2}not pulled or built$/),
      expect.stringMatching(/^tapeloop-precheck:[0-9a-f]{12} {2}not pulled or built$/),
      expect.stringMatching(/^tapeloop-parser:[0-9a-f]{12} {2}not pulled or built$/),
      expect.stringMatching(
        /^Remove them with: docker image rm ghcr\.io\/librelane\/librelane:3\.0\.14 ubuntu:24\.04@sha256:[0-9a-f]{64} tapeloop-sim:[0-9a-f]{12}$/,
      ),
    ]);
    expect(formatDoctor(checks, root).join("\n")).toContain(
      "     ghcr.io/librelane/librelane:3.0.14  7.5 GB",
    );
  });
});

describe("pin check", () => {
  it("reads the guide's step 4 and the action it links", () => {
    const html = `<p>Select</p><pre><code><span>export PDK_ROOT=~/ttsetup/pdk</span>
<span>export PDK=sky130A</span>
<span>export LIBRELANE_TAG=3.0.14</span></code></pre><pre>export PDK=ihp-sg13cmos5l
export LIBRELANE_TAG=3.1.0.dev4</pre><a href="https://github.com/TinyTapeout/tt-gds-action/blob/main/action.yml">yaml</a>`;
    expect(parseGuide(html)).toEqual({
      librelane: { sky130A: "3.0.14", "ihp-sg13cmos5l": "3.1.0.dev4" },
      actionUrl: "https://github.com/TinyTapeout/tt-gds-action/blob/main/action.yml",
    });
    expect(rawGithubUrl("https://github.com/TinyTapeout/tt-gds-action/blob/main/action.yml")).toBe(
      "https://raw.githubusercontent.com/TinyTapeout/tt-gds-action/main/action.yml",
    );
  });

  const action = (cmos: string, other: string) => `inputs:
  librelane-version:
    default: ''
runs:
  steps:
    - run: |
        if [ -z "$LIBRELANE_VERSION" ]; then
          if [ "$PDK" == "ihp-sg13cmos5l" ]; then
            LIBRELANE_VERSION="${cmos}"
          else
            LIBRELANE_VERSION="${other}"
          fi
        fi
`;

  it("reads the action's per-PDK LibreLane defaults", () => {
    const d = parseActionDefaults(action("3.1.0.dev4", "3.0.14"));
    expect(actionLibrelane(d, "ihp-sg13cmos5l")).toBe("3.1.0.dev4");
    expect(actionLibrelane(d, "sky130A")).toBe("3.0.14");
    expect(
      actionLibrelane(parseActionDefaults("librelane-version:\n    default: '2.4.2'\n"), "sky130A"),
    ).toBe("2.4.2");
  });

  it("reads precheck PDK versions and a template's gds.yaml", () => {
    const pre = `if [ "$PDK" == "gf180mcuD" ]; then\n  PDK_VERSION="${"e".repeat(40)}"\nelif [ "$PDK" == "sky130A" ]; then\n  PDK_VERSION="${"0".repeat(40)}"\nfi`;
    expect(parsePrecheckPdks(pre)).toEqual({ gf180mcuD: "e".repeat(40), sky130A: "0".repeat(40) });
    expect(
      parseGdsWorkflow(
        "    - uses: TinyTapeout/tt-gds-action@ttsky26e\n      with:\n        pdk: sky130A\n",
      ),
    ).toEqual({ ref: "ttsky26e", pdk: "sky130A" });
  });

  it("warns where upstream moved and reports newer shuttle refs as information", async () => {
    const sky = tpl("sky");
    const guide = `<pre>export PDK=sky130A\nexport LIBRELANE_TAG=3.0.18</pre>`;
    const files: Record<string, string> = {
      "https://tinytapeout.com/guides/local-hardening/": guide,
      "https://raw.githubusercontent.com/TinyTapeout/tt-gds-action/main/action.yml": action(
        "3.1.0rc1",
        "3.0.18",
      ),
      "https://raw.githubusercontent.com/TinyTapeout/tt-gds-action/ttsky27a/action.yml": action(
        "3.1.0rc1",
        "3.0.17",
      ),
      "https://raw.githubusercontent.com/TinyTapeout/tt-gds-action/ttsky27a/precheck/action.yml": `if [ "$PDK" == "sky130A" ]; then\n PDK_VERSION="${sky.pin.precheckPdk}"\nfi`,
      [`https://raw.githubusercontent.com/TinyTapeout/ttsky-verilog-template/${"f".repeat(40)}/.github/workflows/gds.yaml`]:
        "uses: TinyTapeout/tt-gds-action@ttsky27b\n        pdk: sky130A\n",
      [refsUrl("TinyTapeout/ttsky-verilog-template")]: refsAnswer("f".repeat(40)),
    };
    const fetchText = async (url: string) => {
      const f = files[url];
      if (f === undefined) throw new Error(`HTTP 404 ${url}`);
      return f;
    };
    const run = fakeRunner({
      "git ls-remote --tags": {
        stdout: "a\trefs/tags/ttsky27a\nb\trefs/tags/ttsky27b\nc\trefs/tags/ttgf26c\n",
      },
    });
    const findings = await checkPins([sky], { fetchText, run });
    const text = formatPinFindings(findings).join("\n");
    expect(text).toContain(
      "warn sky: The hardening guide says LIBRELANE_TAG=3.0.18 for sky130A; the pin is 3.0.17.",
    );
    expect(text).toContain("warn sky: tt-gds-action main installs LibreLane 3.0.18 for sky130A");
    expect(text).toContain("ok   sky: tt-gds-action@ttsky27a installs LibreLane 3.0.17.");
    expect(text).toContain(
      "info sky: tt-gds-action has newer shuttle refs than the pinned ttsky27a: ttsky27b.",
    );
    expect(findings.find((f) => /has moved: HEAD/.test(f.message))?.topic).toBe("template");
    expect(findings.find((f) => /newer shuttle refs/.test(f.message))?.topic).toBe("shuttle");
    expect(findings.find((f) => /main installs LibreLane/.test(f.message))?.topic).toBe("tool");
    expect(text).toMatch(
      /warn sky: TinyTapeout\/ttsky-verilog-template has moved: HEAD f{12}, pin 9b7c4c5441c8 \(shuttle ttsky27a → ttsky27b\)\. Compare: https:\/\/github\.com\/TinyTapeout\/ttsky-verilog-template\/compare\//,
    );
  });

  it("notices by itself that a pinned shuttle tag moved, and reads the shuttle's status", async () => {
    const sky = {
      ...tpl("sky"),
      pin: {
        ...tpl("sky").pin,
        shuttle: "ttsky26d",
        shuttleStatus: { state: "open" as const, closes: "2026-11-30", checked: "2026-11-27" },
      },
    };
    const moved = "1".repeat(40);
    const chips = `<h3 id="open-for-submission"></h3><table><tbody><tr><td>TTSKY26d</td><td>2026-09-22</td><td>2026-11-30</td></tr></tbody></table>`;
    const glTest =
      "        wget https://github.com/TinyTapeout/iverilog/releases/download/v13.0/iverilog_13.0-1_amd64.deb\n";
    const run = (tagSha: string) =>
      fakeRunner({
        "git ls-remote --tags": {
          stdout: `${tagSha}\trefs/tags/ttsky26d\n${"b".repeat(40)}\trefs/tags/ttgf26c\n`,
        },
      });
    const fetchText = async (url: string) => {
      if (url === "https://tinytapeout.com/chips/") return chips;
      if (url === refsUrl("TinyTapeout/ttsky-verilog-template")) return refsAnswer(sky.pin.commit);
      if (url.endsWith("/ttsky26d/gl_test/action.yml")) return glTest;
      throw new Error("offline");
    };
    const deps = {
      fetchText,
      simulation: loadPins().simulation,
      today: new Date("2026-11-25T12:00:00Z"),
    };
    const movedText = formatPinFindings(await checkPins([sky], { ...deps, run: run(moved) })).join(
      "\n",
    );
    expect(movedText).toContain(
      `warn sky: tt-gds-action's tag ttsky26d has moved: it points to 111111111111, the pin records ${sky.pin.shuttleCommit.slice(0, 12)}. CI follows the tag.`,
    );
    const sameText = formatPinFindings(
      await checkPins([sky], { ...deps, run: run(sky.pin.shuttleCommit) }),
    ).join("\n");
    expect(sameText).toContain(
      `ok   sky: tt-gds-action's tag ttsky26d still points to ${sky.pin.shuttleCommit.slice(0, 12)}.`,
    );
    expect(sameText).toContain(
      "ok   sky: ttsky26d closes in 5 days, 30 November (Tiny Tapeout, 2026-11-25).",
    );
    expect(sameText).toContain(
      "ok   sky: TinyTapeout/ttsky-verilog-template HEAD is still the pinned",
    );
    expect(sameText).toContain(
      "ok   sky: CI's gate-level test at ttsky26d installs Icarus Verilog 13.0 (TinyTapeout's build), the version TapeLoop's simulation image builds for gate-level runs (v13.0); RTL tests use the image's 12.0-2build2",
    );
    // A closed shuttle is information (users see it live); a new CI simulator is a warning.
    const later = formatPinFindings(
      await checkPins([sky], {
        ...deps,
        run: run(sky.pin.shuttleCommit),
        fetchText: async (url) =>
          url === "https://tinytapeout.com/chips/"
            ? `<h3 id="past-chips"></h3><table><tbody><tr><td>TTSKY26d</td><td>2026-09-22</td><td>2026-11-30</td></tr></tbody></table>`
            : url.endsWith("gl_test/action.yml")
              ? glTest.replaceAll("13.0", "14.0")
              : fetchText(url),
      }),
    ).join("\n");
    expect(later).toMatch(
      /info sky: ttsky26d closed on 30 November \(Tiny Tapeout, 2026-11-25\); the recorded fallback says ttsky26d is open until 2026-11-30/,
    );
    expect(later).toContain(
      "warn sky: CI's gate-level test at ttsky26d now installs Icarus Verilog 14.0",
    );
    expect(
      parseTagCommits(`${"a".repeat(40)}\trefs/tags/x\n${"c".repeat(40)}\trefs/tags/x^{}\n`).get(
        "x",
      ),
    ).toBe("c".repeat(40));
    expect(parseGlTestIverilog(glTest)).toBe("13.0");
  });

  it("gives a moved tag's finding its data: the commits, what the tag installs, announced dates", async () => {
    const ihp = {
      ...tpl("ihp"),
      pin: {
        ...tpl("ihp").pin,
        shuttleCommit: "df73a1e7b52e940423ff55f9354b2b8140d38cb7",
        shuttleStatus: { state: "future" as const, deadline: "March 2027", checked: "2026-11-27" },
        librelane: "3.1.0.dev4",
        precheckPdk: "89d42ee6d2fd9b50b86a1aada6fee6673c3e6008",
      },
    };
    const moved = "c3bc88b5690120c76e1dbd802544452cd36fa40c";
    const newPdk = "e73adb4045731ddec21634146d536380057f6a26";
    const run = fakeRunner({
      "git ls-remote --tags": {
        stdout: `${"7".repeat(40)}\trefs/tags/ttihp27a\n${moved}\trefs/tags/ttihp27a^{}\n`,
      },
    });
    const future = `<h3 id="future-chips"></h3><table><tbody><tr><td>TTIHP27a</td><td>March 2027</td></tr></tbody></table>`;
    const open = `<h3 id="open-for-submission"></h3><table><tbody><tr><td>TTIHP27a</td><td>2026-12-01</td><td>2027-03-02</td></tr></tbody></table>`;
    const fetching = (chips: string) => async (url: string) => {
      if (url === "https://tinytapeout.com/chips/") return chips;
      if (url.endsWith("/ttihp27a/action.yml")) return action("3.1.0.dev8", "3.0.17");
      if (url.endsWith("/ttihp27a/precheck/action.yml"))
        return `if [ "$PDK" == "ihp-sg13cmos5l" ]; then\n PDK_VERSION="${newPdk}"\nfi`;
      throw new Error("offline");
    };
    const today = new Date("2026-12-05T12:00:00Z");
    const tagOf = async (chips: string) =>
      (await checkPins([ihp], { fetchText: fetching(chips), run, today })).find((f) => f.tag)?.tag;
    expect(await tagOf(future)).toEqual({
      shuttle: "ttihp27a",
      pinned: ihp.pin.shuttleCommit,
      now: moved,
      pdk: "ihp-sg13cmos5l",
      librelane: "3.1.0.dev8",
      precheckPdk: newPdk,
    });
    expect((await tagOf(open))?.announced).toBe("2027-03-02");
    // What the tag installs is marked with the tag, for the weekly report to hold while waiting.
    const marked = (await checkPins([ihp], { fetchText: fetching(future), run, today })).filter(
      (f) => f.atTag === "ttihp27a",
    );
    expect(marked.map((f) => f.message)).toEqual([
      expect.stringMatching(/^tt-gds-action@ttihp27a now installs LibreLane 3\.1\.0\.dev8 /),
      expect.stringMatching(/^tt-gds-action@ttihp27a precheck installs ihp-sg13cmos5l e73adb40/),
    ]);
    // An unmoved tag carries no data.
    const still = await checkPins([ihp], {
      fetchText: fetching(future),
      run: fakeRunner({
        "git ls-remote --tags": { stdout: `${ihp.pin.shuttleCommit}\trefs/tags/ttihp27a\n` },
      }),
      today,
    });
    expect(still.some((f) => f.tag)).toBe(false);
  });

  it("says a moved template waits when the tag its HEAD names installs newer tools (ADR 0004, Amendments, 2026-12-05)", async () => {
    const sky = {
      ...tpl("sky"),
      pin: {
        ...tpl("sky").pin,
        commit: "a42e6662fab316e93b4e26399e21d41664a460b7",
        shuttle: "ttsky26d",
        shuttleCommit: "df73a1e7b52e940423ff55f9354b2b8140d38cb7",
        librelane: "3.0.14",
      },
    };
    const ihp = {
      ...tpl("ihp"),
      pin: {
        ...tpl("ihp").pin,
        commit: "1b6c4c79c9f29510ba8bfe4a61c7dfcc9f202063",
        shuttleCommit: "df73a1e7b52e940423ff55f9354b2b8140d38cb7",
        librelane: "3.1.0.dev4",
        precheckPdk: "89d42ee6d2fd9b50b86a1aada6fee6673c3e6008",
      },
    };
    const sky27 = "c3bc88b5690120c76e1dbd802544452cd36fa40c";
    const newPdk = "e73adb4045731ddec21634146d536380057f6a26";
    const skyHead = "9b7c4c5441c83268b3e53596b471a4e92a3e2ab5";
    const ihpHead = "3b87b05b738e62103995470f655c4d218d6407fb";
    const raw = "https://raw.githubusercontent.com";
    const precheck = `if [ "$PDK" == "ihp-sg13cmos5l" ]; then\n PDK_VERSION="${newPdk}"\nelif [ "$PDK" == "sky130A" ]; then\n PDK_VERSION="${sky.pin.precheckPdk}"\nfi`;
    const files: Record<string, string> = {
      [`${raw}/TinyTapeout/tt-gds-action/main/action.yml`]: action("3.1.0.dev8", "3.0.17"),
      [`${raw}/TinyTapeout/tt-gds-action/ttsky26d/action.yml`]: action("3.1.0.dev4", "3.0.14"),
      [`${raw}/TinyTapeout/tt-gds-action/ttsky27a/action.yml`]: action("3.1.0.dev8", "3.0.17"),
      [`${raw}/TinyTapeout/tt-gds-action/ttsky27a/precheck/action.yml`]: precheck,
      [`${raw}/TinyTapeout/tt-gds-action/ttihp27a/action.yml`]: action("3.1.0.dev8", "3.0.17"),
      [`${raw}/TinyTapeout/tt-gds-action/ttihp27a/precheck/action.yml`]: precheck,
      [refsUrl(sky.githubRepo)]: refsAnswer(skyHead),
      [refsUrl(ihp.githubRepo)]: refsAnswer(ihpHead),
      [`${raw}/${sky.githubRepo}/${skyHead}/.github/workflows/gds.yaml`]:
        "uses: TinyTapeout/tt-gds-action@ttsky27a\n        pdk: sky130A\n",
      [`${raw}/${sky.githubRepo}/${skyHead}/.devcontainer/Dockerfile`]:
        "# Install LibreLane\nRUN /ttsetup/venv/bin/pip install librelane==3.0.17\n",
      [`${raw}/${ihp.githubRepo}/${ihpHead}/.github/workflows/gds.yaml`]:
        "uses: TinyTapeout/tt-gds-action@ttihp27a\n        pdk: ihp-sg13cmos5l # or ihp-sg13g2\n",
      [`${raw}/${ihp.githubRepo}/${ihpHead}/.devcontainer/Dockerfile`]:
        "# Install LibreLane (3.1.0.dev8 or newer is required for ihp-sg13cmos5l)\nRUN /ttsetup/venv/bin/pip install librelane==3.1.0.dev8\n",
    };
    const fetchText = async (url: string) => {
      const f = files[url];
      if (f === undefined) throw new Error(`HTTP 404 ${url}`);
      return f;
    };
    const run = (skyTag: string) =>
      fakeRunner({
        "git ls-remote --tags": {
          stdout: `${sky.pin.shuttleCommit}\trefs/tags/ttsky26d\n${skyTag}\trefs/tags/ttsky27a\n${sky27}\trefs/tags/ttihp27a\n`,
        },
      });
    const today = new Date("2026-12-05T12:00:00Z");
    const findings = await checkPins([sky, ihp], { fetchText, run: run(sky27), today });
    const moved = (id: string) =>
      findings.find(
        (f) => f.template === id && f.topic === "template" && /has moved/.test(f.message),
      );
    expect(moved("sky")?.waits).toEqual({
      head: skyHead,
      shuttle: "ttsky27a",
      commit: sky27,
      pdk: "sky130A",
      librelane: { ci: "3.0.17", here: "3.0.14" },
      devcontainer: "3.0.17",
    });
    expect(moved("ihp")?.waits).toEqual({
      head: ihpHead,
      shuttle: "ttihp27a",
      commit: sky27,
      pdk: "ihp-sg13cmos5l",
      librelane: { ci: "3.1.0.dev8", here: "3.1.0.dev4" },
      precheckPdk: { ci: newPdk, here: ihp.pin.precheckPdk },
      devcontainer: "3.1.0.dev8",
    });
    // main's LibreLane is marked with its PDK, for the report to hold while a template waits.
    expect(findings.filter((f) => f.atMain).map((f) => [f.template, f.atMain])).toEqual([
      ["sky", "sky130A"],
      ["ihp", "ihp-sg13cmos5l"],
    ]);
    // A tag still at the pinned commit installs the pinned tools: the template does not wait.
    const same = await checkPins([sky], { fetchText, run: run(sky.pin.shuttleCommit), today });
    expect(
      same.find((f) => f.topic === "template" && /has moved/.test(f.message))?.waits,
    ).toBeUndefined();
  });

  it("reads the LibreLane a devcontainer installs, and nothing of another shape", () => {
    expect(
      parseDevcontainerLibrelane("RUN /ttsetup/venv/bin/pip install librelane==3.1.0.dev8\n"),
    ).toBe("3.1.0.dev8");
    expect(parseDevcontainerLibrelane("RUN pip3 install --no-cache-dir librelane==2.4.2\n")).toBe(
      "2.4.2",
    );
    expect(parseDevcontainerLibrelane("RUN pip install librelane\n")).toBeUndefined();
    expect(parseDevcontainerLibrelane("RUN pip install librelane==latest\n")).toBeUndefined();
  });

  it("checks the analog image's Magic against precheck's Nix environment", async () => {
    const analogPin = loadPins().analog;
    const nix = (sha: string) =>
      `{ pkgs ? import (fetchTarball "https://github.com/NixOS/nixpkgs/archive/${sha}.tar.gz")\n    { }\n,\n}:\nlet\n  klayoutPkgs = import (fetchTarball "https://github.com/NixOS/nixpkgs/archive/${"e".repeat(40)}.tar.gz") { };\nin pkgs.mkShell { buildInputs = [ pkgs.magic-vlsi ]; }\n`;
    expect(parsePrecheckNixpkgs(nix(analogPin.magic.nixpkgs))).toBe(analogPin.magic.nixpkgs);
    for (const [sha, expected] of [
      [
        analogPin.magic.nixpkgs,
        /^ok {3}Precheck's Nix environment still takes Magic from nixpkgs [0-9a-f]{12}: the analog image's Magic 8\.3\.568 matches CI\.$/,
      ],
      [
        "d".repeat(40),
        /^warn Precheck's Nix environment now takes Magic from nixpkgs d{40}; the analog image's Magic 8\.3\.568 was pinned from/,
      ],
    ] as const) {
      const findings = await checkPins([tpl("sky-analog")], {
        fetchText: async (url) => {
          if (url === PRECHECK_NIX_URL) return nix(sha);
          throw new Error("offline");
        },
        run: fakeRunner({}),
        analog: analogPin,
      });
      expect(formatPinFindings(findings)).toContainEqual(expect.stringMatching(expected));
    }
  });

  it("turns network failures into warnings", async () => {
    const findings = await checkPins([tpl("gf")], {
      fetchText: async () => {
        throw new Error("offline");
      },
      run: fakeRunner({}),
    });
    expect(findings.every((f) => f.status !== "ok")).toBe(true);
    expect(formatPinFindings(findings)[0]).toMatch(
      /Could not read https:\/\/tinytapeout\.com\/guides\/local-hardening\/: offline/,
    );
  });
});

describe("doctor on a machine with nothing but Node", () => {
  // The release check of 2026-11-25 in node:22.19.0-slim: no git, Python, Docker or gh. Every
  // missing tool must say where to get it, since doctor never installs these itself.
  const home = join(tmp.path, "home-bare");
  const root = join(home, "proj");
  beforeAll(() => {
    mkdirSync(join(root, "test"), { recursive: true });
    writeFileSync(join(root, "test", "requirements.txt"), "cocotb==2.1.0\n");
  });

  it("names where to get Docker and Python on Linux", async () => {
    const checks = await doctorChecks(root, tpl("sky"), {
      run: fakeRunner({}),
      home,
      platform: "linux",
      env: {},
      exists: () => false,
    });
    const byId = Object.fromEntries(checks.map((c) => [c.id, c]));
    expect(byId.docker?.status).toBe("fail");
    expect(byId.docker?.notes).toEqual([
      `Install Docker Engine: ${INSTALL_PAGES.docker}. TapeLoop never installs Docker itself.`,
    ]);
    expect(byId.python?.status).toBe("fail");
    expect(byId.python?.notes?.[0]).toContain(INSTALL_PAGES.uv);
    expect(formatDoctor(checks).join("\n")).toContain(INSTALL_PAGES.python);
  });

  it("names Colima and Docker Desktop on macOS", async () => {
    const checks = await doctorChecks(root, tpl("sky"), {
      run: fakeRunner({}),
      home,
      platform: "darwin",
      env: {},
      exists: () => false,
    });
    const docker = checks.find((c) => c.id === "docker");
    expect(docker?.notes?.[0]).toContain(INSTALL_PAGES.colima);
    expect(docker?.notes?.[0]).toContain(INSTALL_PAGES.dockerDesktop);
  });

  it("host checks: git missing fails with where to get it; gh missing only warns", async () => {
    const checks = await hostChecks(fakeRunner({}));
    expect(checks.map((c) => [c.id, c.status])).toEqual([
      ["git-installed", "fail"],
      ["gh", "warn"],
    ]);
    expect(checks[0]?.notes?.[0]).toContain(INSTALL_PAGES.git);
    expect(checks[1]?.detail).toContain("local projects work without it");
    expect(checks[1]?.notes?.[0]).toContain(INSTALL_PAGES.gh);
  });

  it("host checks: gh installed but logged out offers gh auth login", async () => {
    const checks = await hostChecks(
      fakeRunner({
        "git --version": { stdout: "git version 2.39.5\n" },
        "gh auth status": { code: 1, stderr: "You are not logged into any GitHub hosts.\n" },
      }),
    );
    expect(checks[0]).toMatchObject({ status: "ok", detail: "git version 2.39.5" });
    expect(checks[1]?.status).toBe("warn");
    expect(checks[1]?.detail).toContain("You are not logged into any GitHub hosts.");
    expect(checks[1]?.fix?.commands).toEqual([{ argv: ["gh", "auth", "login"] }]);
  });

  it("host checks: all present", async () => {
    const checks = await hostChecks(
      fakeRunner({ "git --version": { stdout: "git version 2.50.1\n" }, "gh auth status": {} }),
    );
    expect(checks.map((c) => c.status)).toEqual(["ok", "ok"]);
  });
});
