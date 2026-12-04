// biome-ignore-all lint/suspicious/noControlCharactersInRegex: terminal escape sequences.
// A long /chip-art session for memory (a development tool; see README.md): the same interactions as
// measure.ts, looped for --minutes (10 by default), with the TapeLoop process's RSS and its
// children's sampled every second, and with --memory the process's own split (JS heap, ArrayBuffers,
// each worker thread's heap and external memory) from memory-sampler.cjs. The figures are kept in
// three phases: at the prompt before the panel opens, with the panel open, and for --after seconds
// (60 by default) after it closes, with a full garbage collection halfway (--memory); --cycles N opens
// and closes it N times (--minutes each), so what one opening keeps for good is told from what each
// keeps. Writes <out>.memory.json and prints the summary.
//
//   npm run build
//   node tools/art-timing/session.ts <project> <picture> <out.tsv> [--minutes 10] [--after 60] [--cycles 1] [--memory [--snapshot]]
//   SESSION_REPO=<another checkout> node tools/art-timing/session.ts ...   (an older build)

import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = process.env.SESSION_REPO ?? fileURLToPath(new URL("../../", import.meta.url));
const NODE_PTY = join(REPO, "node_modules/@lydell/node-pty/index.js");
const LAUNCHER = join(REPO, "packages/cli/dist/bin.js");
const FAUX = join(REPO, "packages/cli/test/fixtures/faux-model.ts");

const args = process.argv.slice(2);
const opt = (name: string, d: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? (args[i + 1] as string) : d;
};
const [projectArg, pictureArg, outArg] = args.filter(
  (a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"),
);
if (!projectArg || !pictureArg || !outArg) {
  console.error(
    "usage: session.ts <project> <picture> <out.tsv> [--minutes N] [--after S] [--cycles N] [--memory [--snapshot]] [--cols N --rows N --cell WxH]",
  );
  process.exit(2);
}
const cols = Number(opt("cols", "200"));
const rows = Number(opt("rows", "56"));
const [cw, ch] = opt("cell", "18x36").split("x").map(Number) as [number, number];
const out = resolve(process.env.INIT_CWD ?? REPO, outArg);
const minutes = Number(opt("minutes", "10"));
const after = Number(opt("after", "60"));
const cycles = Number(opt("cycles", "1"));
const memory = args.includes("--memory");
const { spawn } = (await import(NODE_PTY)) as typeof import("@lydell/node-pty");

// A throwaway home with the real toolchain linked in, as the live tests do.
const base = mkdtempSync(join(tmpdir(), "art-timing-"));
const home = join(base, "home");
const tmp = join(base, "tmp");
mkdirSync(tmp, { recursive: true });
const work = join(base, "work");
mkdirSync(join(home, ".pi", "agent"), { recursive: true });
mkdirSync(join(home, ".tapeloop", "toolchain"), { recursive: true });
writeFileSync(join(home, ".pi", "agent", "settings.json"), '{ "theme": "dark" }\n');
for (const d of ["pdk", "venvs"])
  symlinkSync(
    join(homedir(), ".tapeloop", "toolchain", d),
    join(home, ".tapeloop", "toolchain", d),
  );
writeFileSync(
  join(home, ".tapeloop", "tapeloop.json"),
  JSON.stringify({ art: { checkImage: "declined" } }),
);
// Paths on the command line are taken from where the tool was started.
const here = process.env.INIT_CWD ?? REPO;
cpSync(resolve(here, projectArg), work, { recursive: true });
// Start from the Picture step: no applied art, no draft.
const pj = join(work, ".tapeloop", "project.json");
const project = JSON.parse(readFileSync(pj, "utf8"));
delete project.art;
writeFileSync(pj, `${JSON.stringify(project, null, 2)}\n`);
rmSync(join(work, ".tapeloop", "art"), { recursive: true, force: true });
const picture = join(base, "picture.png");
cpSync(resolve(here, pictureArg), picture);
if (existsSync(out)) rmSync(out);

const pty = spawn(
  process.execPath,
  [
    LAUNCHER,
    "--tui-mode",
    "fullscreen",
    "-e",
    FAUX,
    "--provider",
    "tapeloop-test-faux",
    "--model",
    "echo",
  ],
  {
    name: "xterm-256color",
    cols,
    rows,
    cwd: work,
    env: {
      HOME: home,
      PATH: process.env.PATH ?? "",
      TERM: "xterm-256color",
      // Its own temporary folder, removed with the rest, never /tmp (jiti's and Node's caches).
      TMPDIR: tmp,
      TAPELOOP_ART_TIMING: out,
      ...(memory
        ? {
            NODE_OPTIONS: `--require ${fileURLToPath(new URL("./memory-sampler.cjs", import.meta.url))}`,
            MEM_SAMPLES: `${out}.process.jsonl`,
          }
        : {}),
    },
  },
);

// The terminal: answers the probe, keeps only recent text for the waits.
let text = "";
let bytes = 0;
pty.onData((d) => {
  bytes += d.length;
  for (const m of d.matchAll(/\x1b_Gi=(\d+),s=1,v=1,a=q/g)) pty.write(`\x1b_Gi=${m[1]};OK\x1b\\`);
  for (const m of d.matchAll(/\x1b_Ga=q,i=(\d+),e=T,U=1/g))
    pty.write(`\x1b_Gi=${m[1]},e=T,U=1;OK\x1b\\`);
  // Relative placements to a virtual parent (the art layer's probe): Ghostty answers OK.
  for (const m of d.matchAll(/\x1b_Ga=p,i=(\d+),p=(\d+),P=\d+,Q=\d+[^\x1b]*q=0[^\x1b]*\x1b\\/g))
    pty.write(`\x1b_Gi=${m[1]},p=${m[2]};OK\x1b\\`);
  if (d.includes("\x1b[16t")) pty.write(`\x1b[6;${ch};${cw}t`);
  if (d.includes("\x1b[14t")) pty.write(`\x1b[4;${rows * ch};${cols * cw}t`);
  if (d.includes("\x1b[c")) pty.write("\x1b[?62;22c");
  const plain = d
    .replace(/\x1b_G[^\x1b]*\x1b\\/g, "")
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-9;?<>=]*[A-Za-z~]/g, "");
  text = (text + plain).slice(-200_000);
});

if (process.env.SCREEN_DUMP)
  setInterval(
    () => writeFileSync(process.env.SCREEN_DUMP as string, text.slice(-20000)),
    500,
  ).unref();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(re: RegExp | string, ms = 60_000) {
  const end = Date.now() + ms;
  const ok = () => (typeof re === "string" ? text.includes(re) : re.test(text));
  while (!ok()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${re}\n${text.slice(-3000)}`);
    await sleep(100);
  }
  text = "";
}
const KEY = {
  up: "\x1b[A",
  down: "\x1b[B",
  right: "\x1b[C",
  left: "\x1b[D",
  sright: "\x1b[1;2C",
  enter: "\r",
  esc: "\x1b",
  tab: "\t",
};
const lines = () =>
  existsSync(out) ? readFileSync(out, "utf8").split("\n").filter(Boolean).length : 0;
/** One interaction: keys, then wait until the panel has summed it up (it went quiet). */
async function act(keys: string[], gap = 0, most = 20_000) {
  const before = lines();
  for (const k of keys) {
    pty.write(k);
    if (gap) await sleep(gap);
  }
  const end = Date.now() + most;
  while (lines() === before && Date.now() < end) await sleep(50);
  await sleep(150);
}
const held = (k: string, n: number) => Array.from({ length: n }, () => k);

// Memory: the TapeLoop process and everything it started, every second (ps, in KB).
type Phase = "starting" | "before" | "open" | "closed" | "collected";
const samples: {
  t: number;
  main: number;
  tree: number;
  threads: number;
  loop: number;
  phase: Phase;
  cycle: number;
}[] = [];
let loopNo = 0;
let phase: Phase = "starting";
let cycle = 0;
const t0 = Date.now();
function tree(pid: number): number[] {
  const out = [pid];
  for (let i = 0; i < out.length; i++) {
    try {
      const kids = execFileSync("pgrep", ["-P", String(out[i])], {
        encoding: "utf8",
        cwd: REPO,
      }).trim();
      if (kids) out.push(...kids.split("\n").map(Number));
    } catch {}
  }
  return out;
}
/** The process's OS threads (macOS `ps -M` prints one line per thread after a header). */
function threads(pid: number): number {
  try {
    const o = execFileSync("ps", ["-M", "-p", String(pid)], { encoding: "utf8", cwd: REPO });
    return o.trim().split("\n").length - 1;
  } catch {
    return 0;
  }
}
/**
 * The process's physical footprint in MB (macOS `footprint`, what Activity Monitor shows): unlike
 * RSS it leaves out pages the allocator has freed and marked reusable but not yet handed back.
 */
function footprint(pid: number): number | undefined {
  try {
    const o = execFileSync("footprint", ["-p", String(pid)], {
      encoding: "utf8",
      cwd: REPO,
      timeout: 8000,
    });
    const m = /Footprint: ([\d.]+) (KB|MB|GB)/.exec(o);
    if (!m) return undefined;
    return Math.round(Number(m[1]) * { KB: 1 / 1024, MB: 1, GB: 1024 }[m[2] as "KB"]);
  } catch {
    return undefined;
  }
}
const footprints: { t: number; phase: Phase; cycle: number; mb: number }[] = [];
function rss(pids: number[]): number[] {
  try {
    const o = execFileSync("ps", ["-o", "pid=,rss=", "-p", pids.join(",")], {
      encoding: "utf8",
      cwd: REPO,
    });
    return o
      .trim()
      .split("\n")
      .map((l) => l.trim().split(/\s+/).map(Number) as [number, number])
      .sort((a, b) => Number(b[0] === pid0) - Number(a[0] === pid0))
      .map((x) => x[1]);
  } catch {
    return [];
  }
}
let pid0 = 0;
const sampler = setInterval(() => {
  const pids = tree(pid0);
  const r = rss(pids);
  if (r.length)
    samples.push({
      t: (Date.now() - t0) / 1000,
      main: r[0] as number,
      tree: r.reduce((a, b) => a + b, 0),
      threads: threads(pid0),
      loop: loopNo,
      phase,
      cycle,
    });
}, 1000);
const footprinter = setInterval(() => {
  if (phase === "starting") return;
  const f = footprint(pid0);
  if (f !== undefined) footprints.push({ t: (Date.now() - t0) / 1000, phase, cycle, mb: f });
}, 5000);
try {
  pid0 = pty.pid;
  await waitFor("Chip design harness for Tiny Tapeout", 60_000);
  await sleep(500);
  phase = "before";
  await sleep(15_000);
  for (cycle = 1; cycle <= cycles; cycle++) {
    // Each opening starts from the Picture step: the draft the last one saved is removed.
    rmSync(join(work, ".tapeloop", "art"), { recursive: true, force: true });
    phase = "open";
    pty.write("/chip-art");
    await sleep(400);
    pty.write("\r");
    await waitFor(/Picture/, 120_000);
    await sleep(2500);
    pty.write(picture);
    await sleep(300);
    await act([KEY.enter], 0, 6000); // read it; "Use this picture" is chosen
    await act([KEY.enter], 0, 3000); // to Style
    const deadline = Date.now() + minutes * 60_000;
    while (Date.now() < deadline) {
      loopNo++;
      // Style: previews.
      await act([KEY.right]);
      await act([KEY.left]);
      await act([KEY.down]);
      await act(held(KEY.right, 6), 33);
      await act([KEY.up]);
      await act([KEY.enter], 0, 3000); // to Adjust
      await act([KEY.down]);
      await act([KEY.up]);
      await act([KEY.right]);
      await act(held(KEY.right, 10), 33);
      for (let i = 0; i < 6; i++) {
        await act([KEY.down]);
        await act([KEY.right], 0, 2500);
        await act([KEY.left], 0, 2500);
      }
      await act(held(KEY.up, 6), 33);
      await act([KEY.enter], 0, 3000); // to Place
      await act([KEY.right]);
      await act(held(KEY.right, 10), 33);
      await act([KEY.sright]);
      await act(held(KEY.left, 12), 33);
      await act([KEY.tab]);
      await act([KEY.down]);
      for (let i = 0; i < 4; i++) {
        await act([KEY.right], 0, 2500);
        await act([KEY.left], 0, 2500);
        await act([KEY.down]);
      }
      await act(held(KEY.up, 5), 33);
      await act([KEY.tab]);
      await act([KEY.enter], 0, 3000); // to Apply
      await act([KEY.esc], 0, 3000); // back to Place
      await act([KEY.esc], 0, 3000); // back to Adjust
      await act([KEY.esc], 0, 3000); // back to Style
    }
    pty.write("q");
    await waitFor(/Chip design harness|tapeloop/i, 10_000).catch(() => {});
    phase = "closed";
    await sleep((after * 1000) / 2);
    // With --snapshot, the last opening's heap is written right after its collection.
    if (memory && args.includes("--snapshot") && cycle === cycles)
      writeFileSync(`${out}.process.jsonl.snap`, "");
    if (memory) writeFileSync(`${out}.process.jsonl.gc`, "");
    phase = "collected";
    await sleep((after * 1000) / 2);
  }
} finally {
  pty.write("/quit\r");
  await sleep(1500);
  pty.kill();
  rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
clearInterval(sampler);
clearInterval(footprinter);
const lastFootprint = (p: Phase, c: number) =>
  footprints.filter((f) => f.phase === p && f.cycle === c).at(-1)?.mb;
const mb = (kb: number) => Math.round(kb / 102.4) / 10;
const peak = (k: "main" | "tree") => Math.max(...samples.map((s) => s[k]));
const at = (sec: number) => samples.find((s) => s.t >= sec) ?? samples.at(-1);
const inPhase = (p: Phase, c: number) => samples.filter((s) => s.phase === p && s.cycle === c);
const last = (p: Phase, c: number) => inPhase(p, c).at(-1);
// The process's own split, from memory-sampler.cjs, by the phase its time falls in.
const split = memory
  ? readFileSync(`${out}.process.jsonl`, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { t: number; threads: number; rss: number; gc?: boolean })
  : [];
const summary = {
  repo: REPO,
  minutes,
  loops: loopNo,
  interactions: lines(),
  peakMainMB: mb(peak("main")),
  peakTreeMB: mb(peak("tree")),
  mainMB: {
    at60s: mb(at(60)?.main ?? 0),
    at300s: mb(at(300)?.main ?? 0),
    end: mb(samples.at(-1)?.main ?? 0),
  },
  beforeOpenMB: mb(last("before", 0)?.main ?? 0),
  footprintBeforeMB: lastFootprint("before", 0),
  osThreadsBefore: last("before", 0)?.threads,
  openings: Array.from({ length: cycles }, (_, k) => {
    const c = k + 1;
    return {
      peakOpenMB: mb(Math.max(0, ...inPhase("open", c).map((s) => s.main))),
      afterCloseMB: mb(last("closed", c)?.main ?? 0),
      afterGcMB: mb(last("collected", c)?.main ?? 0),
      footprintMB: {
        peakOpen: Math.max(
          0,
          ...footprints.filter((f) => f.phase === "open" && f.cycle === c).map((f) => f.mb),
        ),
        afterClose: lastFootprint("closed", c),
        afterGc: lastFootprint("collected", c),
      },
      osThreads: {
        open: Math.max(0, ...inPhase("open", c).map((s) => s.threads)),
        afterClose: last("collected", c)?.threads,
      },
    };
  }),
  workerThreadsAtEnd: split.at(-1)?.threads,
  workerThreadsMost: Math.max(0, ...split.map((s) => s.threads)),
  peakMainByLoop: Array.from({ length: loopNo }, (_, i) =>
    mb(Math.max(0, ...samples.filter((s) => s.loop === i + 1).map((s) => s.main))),
  ),
  terminalMB: Math.round(bytes / 1e5) / 10,
};
writeFileSync(`${out}.memory.json`, JSON.stringify({ summary, samples, footprints }, null, 1));
console.log(JSON.stringify(summary, null, 1));
