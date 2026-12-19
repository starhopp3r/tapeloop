import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import {
  checkPins,
  ciToolsCheck,
  type DoctorCheck,
  defaultRunner,
  detectProject,
  doctorChecks as edaChecks,
  type FixCommand,
  formatDoctor,
  formatFixCommand,
  formatPinFindings,
  hostChecks,
  liveCachePath,
  liveShuttleFor,
  loadPins,
  loadTemplates,
  ocrLanguages,
  parserImage,
  planLegacyMove,
  type Runner,
  readLiveCache,
  readResearchSettings,
  researchChecks,
  researchDirs,
  resolveKey,
  runIn,
  tapeloopSettingsPath,
  toolDirs,
} from "@tapeloop/shared";
import { cliRoot, piRoot, readPackageJson, tapeloopDir } from "../paths.js";

/** Compares dotted numeric versions, ignoring any prerelease suffix. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) =>
    v
      .replace(/^v/, "")
      .split("-")[0]
      ?.split(".")
      .map((n) => Number.parseInt(n, 10) || 0) ?? [];
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return Math.sign(diff);
  }
  return 0;
}

export interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

export function doctorChecks(nodeVersion: string = process.version, home?: string): Check[] {
  const cli = readPackageJson(cliRoot());
  const minNode = cli.engines?.node?.replace(/^>=\s*/, "") ?? "0.0.0";
  const pins = loadPins();
  const installedPi = readPackageJson(piRoot()).version;
  return [
    {
      name: "Node",
      ok: compareVersions(nodeVersion, minNode) >= 0,
      detail: `${nodeVersion} (needs >= ${minNode})`,
    },
    {
      name: "Pi",
      ok: installedPi === pins.pi.version,
      detail: `${installedPi} installed, ${pins.pi.version} pinned`,
    },
    { name: "TapeLoop directory", ok: true, detail: tapeloopDir() },
    toolDirCheck(home),
  ];
}

/**
 * The managed tool directory, and whether the old ~/.tapeloop/tools is still there (ADR 0004,
 * Amendments, 2026-11-26). TapeLoop moves it at startup when it is clearly its own; when it could
 * not, this says why and gives the command to move it by hand.
 */
export function toolDirCheck(home: string = dirname(tapeloopDir())): Check {
  const plan = planLegacyMove({ home });
  const to = toolDirs(home).tools;
  if (plan.status === "none") return { name: "Tool directory", ok: true, detail: to };
  if (plan.status === "ready")
    return {
      name: "Tool directory",
      ok: true,
      detail: `${plan.from} moves to ${to} the next time TapeLoop starts`,
    };
  return {
    name: "Tool directory",
    ok: false,
    detail: `${plan.from} is still there: ${plan.reason}. Pi reads a .tapeloop/tools/ folder as old custom tools and warns when TapeLoop starts in your home directory. If it holds only TapeLoop's files, move it once nothing uses it: mv ${plan.from} ${to}`,
  };
}

export interface DoctorIO {
  out: (line: string) => void;
  cwd: string;
  /** A terminal is attached: offer fixes and ask before running each. */
  interactive: boolean;
  ask?: (question: string) => Promise<boolean>;
  /** Runs one fix command with the terminal attached. Returns its exit code. */
  runFix?: (cmd: FixCommand, root: string) => Promise<number>;
  run?: Runner;
  fetchText?: (url: string) => Promise<string>;
  /** The home directory whose ~/.tapeloop doctor checks; default the user's. */
  home?: string;
  /** The time live information is shown at; default now. */
  now?: Date;
}

export const DOCTOR_USAGE = `Usage: tapeloop doctor [--check-pins]

Checks Node, Pi, git and the GitHub CLI (only GitHub repositories and the CI tools need it) and,
inside a Tiny Tapeout project, the chip tools the project needs: Docker, Python, the
TapeLoop-managed Python environment, tt-support-tools in tt/, LibreLane at the pinned version, the
PDK, and the tools for tests. In a terminal it offers to fix each failed item and shows the exact
commands before running them. It never installs Docker, Python, git or gh itself: it says where to
get them.

  --check-pins   Compare data/versions.json with the local hardening guide and the tt-gds-action
                 defaults it points to, and warn where upstream has moved. Needs the network.`;

async function askYesNo(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(`${question} [y/N] `);
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

function runInherited(cmd: FixCommand, root: string): Promise<number> {
  return new Promise((resolve) => {
    const [command, ...args] = cmd.argv as [string, ...string[]];
    const child = spawn(command, args, { cwd: cmd.cwd ?? root, stdio: "inherit" });
    child.on("error", () => resolve(127));
    child.on("close", (code) => resolve(code ?? 1));
  });
}

async function defaultFetch(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { "user-agent": "tapeloop" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

/** `tapeloop doctor`: core checks, then the project's chip tool checks with offered fixes. */
export async function runDoctor(args: string[], io: DoctorIO): Promise<number> {
  const { out } = io;
  if (args.includes("-h") || args.includes("--help")) {
    out(DOCTOR_USAGE);
    return 0;
  }
  const unknown = args.filter((a) => a !== "--check-pins");
  if (unknown.length > 0) {
    out(`Unknown option: ${unknown.join(" ")}\n\n${DOCTOR_USAGE}`);
    return 2;
  }
  const run = io.run ?? defaultRunner;
  if (args.includes("--check-pins")) {
    const findings = await checkPins(loadTemplates(), {
      fetchText: io.fetchText ?? defaultFetch,
      run: runIn(run, io.cwd),
      analog: loadPins().analog,
      simulation: loadPins().simulation,
      viewer: loadPins().viewer,
      precheck: loadPins().precheck,
      art: loadPins().art,
      research: loadPins().research,
    });
    for (const line of formatPinFindings(findings)) out(line);
    const moved = findings.filter((f) => f.status === "warn").length;
    out(
      moved === 0
        ? "Pins match upstream."
        : `${moved} warning${moved === 1 ? "" : "s"}: upstream has moved. TapeLoop never re-pins or migrates a project on its own.`,
    );
    return moved === 0 ? 0 : 1;
  }
  const core = doctorChecks(process.version, io.home);
  for (const c of core) out(`${c.ok ? "ok  " : "FAIL"} ${c.name}: ${c.detail}`);
  // Deep research (ADR 0014): the key (never shown), the balance and the parser image.
  const pins = loadPins();
  const settings = readResearchSettings(tapeloopSettingsPath(io.home));
  const identity = detectProject(io.cwd, loadTemplates());
  const deps = { run, ...(io.home ? { home: io.home } : {}) };
  const hostPromise = hostChecks(runIn(run, io.cwd));
  const researchPromise = researchChecks({
    run: runIn(run, io.cwd),
    key: resolveKey(process.env, io.home),
    pin: pins.research,
    image: parserImage(
      pins.research.parser,
      ocrLanguages(settings.ocrLanguage),
      researchDirs(io.home).parser,
    ),
    ...(io.home ? { home: io.home } : {}),
  });
  const edaPromise =
    !io.interactive && identity.template
      ? edaChecks(identity.root, identity.template, deps)
      : undefined;
  // Prevent unhandled rejection if hostPromise/researchPromise throws before edaPromise is awaited.
  edaPromise?.catch(() => undefined);
  const [host, research] = await Promise.all([hostPromise, researchPromise]);
  for (const line of formatDoctor(host)) out(line);
  for (const line of formatDoctor(research)) out(line);
  const parserFix = research.find((c) => c.id === "research-parser" && c.fix)?.fix;
  if (parserFix && io.interactive) {
    const ask = io.ask ?? askYesNo;
    const runFix = io.runFix ?? runInherited;
    out("");
    out(`Document parser: ${parserFix.summary}. TapeLoop will run:`);
    for (const cmd of parserFix.commands) out(`  $ ${formatFixCommand(cmd)}`);
    if (await ask("Run these commands?")) {
      parserFix.prepare?.();
      for (const cmd of parserFix.commands) {
        const code = await runFix(cmd, cmd.cwd ?? io.cwd);
        out(
          code === 0 ? "Document parser: built." : `${formatFixCommand(cmd)} exited with ${code}.`,
        );
        if (code !== 0) break;
      }
    }
  }
  let failed = !core.every((c) => c.ok) || host.some((c) => c.status === "fail");

  if (!identity.template) {
    out(
      identity.isTinyTapeout
        ? `Project: ${identity.notes.join(" ")}`
        : "Not inside a Tiny Tapeout project, so chip tools were not checked.",
    );
    return failed ? 1 : 0;
  }
  const template = identity.template;
  out(`Project ${identity.root}: template ${template.id}, ${template.pin.pdk}`);
  // What CI runs, from the live cache the TUI keeps (ADR 0011): the CLI makes no request for it.
  const now = io.now ?? new Date();
  const cache = liveCachePath(io.home ? join(io.home, ".tapeloop") : tapeloopDir());
  const ci = ciToolsCheck(
    template,
    liveShuttleFor(template, readLiveCache(cache), now),
    now,
    identity.shuttle,
  );
  if (ci) for (const line of formatDoctor([ci])) out(line);
  let checks: DoctorCheck[] = await (edaPromise ?? edaChecks(identity.root, template, deps));
  for (const line of formatDoctor(checks, identity.root)) out(line);
  if (io.interactive) {
    const ask = io.ask ?? askYesNo;
    const runFix = io.runFix ?? runInherited;
    const handled = new Set<string>();
    // Fixes build on each other, so the checks run again after every fix.
    for (;;) {
      const c = checks.find(
        (x) => x.fix && (x.status === "fail" || x.status === "warn") && !handled.has(x.id),
      );
      if (!c?.fix) break;
      handled.add(c.id);
      out("");
      for (const p of c.fix.preview ?? []) out(p);
      out(`${c.name}: ${c.fix.summary}. TapeLoop will run:`);
      for (const cmd of c.fix.commands) out(`  $ ${formatFixCommand(cmd, identity.root)}`);
      if (!(await ask("Run these commands?"))) continue;
      let ok = true;
      for (const cmd of c.fix.commands) {
        const code = await runFix(cmd, identity.root);
        if (code !== 0) {
          out(`${formatFixCommand(cmd, identity.root)} exited with ${code}.`);
          if (c.fix.onFailure) out(c.fix.onFailure);
          ok = false;
          break;
        }
      }
      if (!ok) break;
      checks = await edaChecks(identity.root, template, deps);
      out(
        `${c.name}: ${checks.find((x) => x.id === c.id)?.status === "ok" ? "fixed" : "still not right"}`,
      );
    }
    if (handled.size > 0) {
      out("");
      for (const line of formatDoctor(checks, identity.root)) out(line);
    }
  }
  failed = failed || checks.some((c) => c.status === "fail");
  return failed ? 1 : 0;
}
