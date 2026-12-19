// biome-ignore-all lint/suspicious/noControlCharactersInRegex: these patterns match terminal escape sequences.

// Checks an installed `tapeloop` the way a new user meets it, in a throwaway HOME:
//   1. tapeloop --version
//   2. tapeloop doctor, outside a project
//   3. tapeloop new <dir> for a local project (needs git and the network: it fetches the template)
//   4. tapeloop doctor, inside that project
//   5. the TUI in a pseudo-terminal, with no model (what a fresh install shows)
//   6. the TUI with the offline test model, one prompt and its answer (only with --faux)
//
// No step may print a stack trace. Used by RELEASE.md, the release workflow and the clean-container
// check; it is a development tool and is never packed.
//
// Usage: node scripts/verify-install.ts --bin <installed tapeloop> [--faux <faux-model.ts>]
//          [--pty <directory where @lydell/node-pty is installed>] [--skip-new]
//          [--expect-version <x.y.z>]

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const bin = flag("--bin");
if (!bin) {
  process.stderr.write(
    "usage: node scripts/verify-install.ts --bin <installed tapeloop> [--faux <file>] [--pty <dir>]\n",
  );
  process.exit(2);
}
const faux = flag("--faux");
const ptyDir = flag("--pty");
const expectVersion = flag("--expect-version");

const root = mkdtempSync(join(tmpdir(), "tapeloop-verify-"));
const home = join(root, "home");
const work = join(root, "work");
mkdirSync(home, { recursive: true });
mkdirSync(work, { recursive: true });
const env: Record<string, string> = {
  HOME: home,
  USERPROFILE: home,
  PATH: process.env.PATH ?? process.env.Path ?? "/usr/bin:/bin",
  TERM: "xterm-256color",
  LANG: process.env.LANG ?? "C.UTF-8",
  ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
  ...(process.env.COMSPEC ? { COMSPEC: process.env.COMSPEC } : {}),
  ...(process.env.PATHEXT ? { PATHEXT: process.env.PATHEXT } : {}),
};
// Docker's client finds its context (Colima's socket, for example) in ~/.docker; keep the real one
// visible, since HOME is a throwaway.
if (process.env.DOCKER_HOST) env.DOCKER_HOST = process.env.DOCKER_HOST;
const dockerConfig = process.env.DOCKER_CONFIG ?? join(homedir(), ".docker");
if (existsSync(dockerConfig)) env.DOCKER_CONFIG = dockerConfig;

let failures = 0;
const STACK = /^\s+at .+[(:]\d+:\d+\)?$/m;

function report(name: string, ok: boolean, output: string, note = ""): void {
  if (!ok) failures++;
  process.stdout.write(`\n=== ${ok ? "PASS" : "FAIL"} ${name}${note ? ` (${note})` : ""}\n`);
  const trimmed = output.trimEnd();
  if (trimmed) process.stdout.write(`${trimmed}\n`);
}

function run(
  name: string,
  argv: string[],
  cwd: string,
  check: (out: string, code: number | null) => boolean,
): string {
  const r = spawnSync(resolve(bin as string), argv, {
    cwd,
    env,
    encoding: "utf8",
    timeout: 300_000,
    shell: process.platform === "win32" && /\.(cmd|bat)$/i.test(bin as string),
  });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  const noStack = !STACK.test(out);
  report(
    `${name}: tapeloop ${argv.join(" ")}`,
    noStack && check(out, r.status),
    out,
    `exit ${r.status}${noStack ? "" : ", stack trace"}`,
  );
  return out;
}

// 1. Version.
run(
  "version",
  ["--version"],
  work,
  (out, code) =>
    code === 0 &&
    /^tapeloop \d+\.\d+\.\d+ \(pi \d+\.\d+\.\d+\)$/m.test(out) &&
    (expectVersion === undefined || out.includes(`tapeloop ${expectVersion} `)),
);

// 2. Doctor outside a project: guidance, never a stack trace. Exit 1 means "something to fix".
run("doctor outside a project", ["doctor"], work, (_out, code) => code === 0 || code === 1);

// 3. A local project.
const project = join(work, "demo");
if (!args.includes("--skip-new")) {
  run(
    "new local project",
    [
      "new",
      "demo",
      "--template",
      "sky",
      "--title",
      "Demo counter",
      "--author",
      "Release check",
      "--description",
      "A counter made by the install check",
      "--top-module",
      "tt_um_release_check",
      "--pins",
      "ui[0]=enable, uo[0]=count0",
      "--tiles",
      "1x1",
    ],
    work,
    (_out, code) =>
      code === 0 &&
      existsSync(join(project, "info.yaml")) &&
      existsSync(join(project, ".tapeloop", "project.json")) &&
      readFileSync(join(project, "info.yaml"), "utf8").includes("tt_um_release_check"),
  );
  // 4. Doctor inside it.
  if (existsSync(project))
    run("doctor in the project", ["doctor"], project, (_out, code) => code === 0 || code === 1);
}

// 5 and 6. The TUI in a pseudo-terminal.
interface Pty {
  onData(cb: (d: string) => void): void;
  onExit(cb: (e: { exitCode: number }) => void): void;
  write(d: string): void;
  kill(signal?: string): void;
}
const strip = (s: string) =>
  s
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-9;?<>=]*[A-Za-z~]/g, "")
    .replace(/\x1b[=>78]/g, "");

async function tui(
  name: string,
  extra: string[],
  steps: { send?: string; expect: string[] }[],
): Promise<void> {
  const requireFrom = createRequire(join(resolve(ptyDir ?? process.cwd()), "noop.js"));
  let spawnPty: (file: string, argv: string[], opts: object) => Pty;
  try {
    spawnPty = (requireFrom("@lydell/node-pty") as { spawn: typeof spawnPty }).spawn;
  } catch (e) {
    report(name, false, String(e), "@lydell/node-pty not found; pass --pty <dir>");
    return;
  }
  const cwd = existsSync(project) ? project : work;
  const pty = spawnPty(resolve(bin as string), ["--tui-mode", "regular", ...extra], {
    name: "xterm-256color",
    cols: 100,
    rows: 30,
    cwd,
    env: { ...env, COLORTERM: "truecolor" },
  });
  let raw = "";
  let exited = false;
  pty.onData((d) => {
    raw += d;
  });
  pty.onExit(() => {
    exited = true;
  });
  const waitFor = async (needle: string, ms = 30_000) => {
    const end = Date.now() + ms;
    while (!strip(raw).includes(needle)) {
      if (exited || Date.now() > end) return false;
      await new Promise((r) => setTimeout(r, 100));
    }
    return true;
  };
  let ok = true;
  const seen: string[] = [];
  for (const step of steps) {
    if (step.send !== undefined) pty.write(step.send);
    for (const needle of step.expect) {
      const found = await waitFor(needle);
      seen.push(`${found ? "saw" : "MISSING"}: ${JSON.stringify(needle)}`);
      if (!found) ok = false;
    }
    if (!ok) break;
  }
  // Leave the way a person does: Ctrl+C twice.
  pty.write("\x03");
  await new Promise((r) => setTimeout(r, 300));
  pty.write("\x03");
  const end = Date.now() + 5_000;
  while (!exited && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
  if (!exited) {
    pty.kill("SIGKILL");
    seen.push("did not exit on Ctrl+C twice; killed");
    ok = false;
  }
  const screen = strip(raw);
  if (STACK.test(screen)) {
    ok = false;
    seen.push("stack trace on screen");
  }
  const tail = screen
    .split("\n")
    .map((l) => l.trimEnd())
    .filter(Boolean)
    .slice(-25)
    .join("\n");
  report(name, ok, `${seen.join("\n")}\n--- last screen lines ---\n${tail}`);
}

await tui(
  "TUI with no model",
  [],
  // The project card names the project when there is one; without one it offers /new-project.
  [
    {
      expect: [
        "check the tools",
        existsSync(project) ? "Demo counter" : "/new-project",
        "Warning:",
      ],
    },
  ],
);
if (faux) {
  await tui(
    "TUI with the offline test model",
    ["-e", resolve(faux), "--provider", "tapeloop-test-faux", "--model", "echo"],
    [{ expect: ["Demo counter"] }, { send: "hello\r", expect: ["pong from faux model"] }],
  );
}

rmSync(root, { recursive: true, force: true });
process.stdout.write(
  `\n${failures === 0 ? "All checks passed." : `${failures} check(s) failed.`}\n`,
);
process.exit(failures === 0 ? 0 : 1);
