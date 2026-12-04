// biome-ignore-all lint/suspicious/noControlCharactersInRegex: terminal escape sequences.
// Drives /chip-art in a pseudo-terminal with TAPELOOP_ART_TIMING on and prints the interaction
// table (a development tool; see README.md). The terminal side answers Kitty's graphics probe as
// Ghostty does and drains the output as fast as it arrives, so the figures are the application's.
//
//   npm run build
//   node tools/art-timing/measure.ts <project> <picture> <out.tsv> [--cols 200 --rows 56 --cell 18x36]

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
import { spawn } from "@lydell/node-pty";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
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
    "usage: measure.ts <project> <picture> <out.tsv> [--cols N --rows N --cell WxH --script new|old]",
  );
  process.exit(2);
}
const cols = Number(opt("cols", "200"));
const rows = Number(opt("rows", "56"));
const [cw, ch] = opt("cell", "18x36").split("x").map(Number) as [number, number];
const script = opt("script", "new");
const out = resolve(REPO, outArg);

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

try {
  await waitFor("Chip design harness for Tiny Tapeout", 60_000);
  await sleep(500);
  pty.write("/chip-art");
  await sleep(400);
  pty.write("\r");
  await waitFor(/Picture/, 120_000);
  await sleep(2500);
  if (script === "old") {
    pty.write(picture);
    await sleep(300);
    await act([KEY.enter], 0, 6000); // read the picture, go to Style
    await act([KEY.right]); // choose a preview
    await act([KEY.left]);
    await act(held(KEY.right, 6), 33);
    await act([KEY.enter], 0, 3000); // to Adjust
    await act([KEY.down]);
    await act([KEY.up]);
    await act([KEY.right]); // cut-off +1
    await act(held(KEY.right, 10), 33);
    for (let i = 0; i < 6; i++) {
      await act([KEY.down]);
      await act([KEY.right], 0, 2500); // each setting
      await act([KEY.left], 0, 2500);
    }
    await act([KEY.enter], 0, 3000); // to Place
    await act([KEY.right]); // move the art
    await act(held(KEY.right, 10), 33);
    await act([KEY.sright]);
    await act([KEY.esc], 0, 3000); // back to Adjust
    await act([KEY.enter], 0, 3000); // Place again
    await act([KEY.enter]); // the list
    for (let i = 0; i < 4; i++) {
      await act([KEY.right], 0, 2500);
      await act([KEY.down]);
    }
    await act([KEY.esc]);
    await act([KEY.enter], 0, 3000); // to Apply
    await act([KEY.esc], 0, 3000); // back to Place
  } else {
    // The new flow: Enter is next, Tab moves between the picture and the settings.
    pty.write(picture); // a path typed (or dropped) opens the path field
    await sleep(300);
    await act([KEY.enter], 0, 6000); // read it; "Use this picture" is chosen
    await act([KEY.enter], 0, 3000); // to Style
    await act([KEY.right]); // choose a preview
    await act([KEY.left]);
    await act([KEY.down]);
    await act(held(KEY.right, 6), 33);
    await act([KEY.up]);
    await act([KEY.enter], 0, 3000); // to Adjust
    await act([KEY.down]);
    await act([KEY.up]);
    await act([KEY.right]); // cut-off +1
    await act(held(KEY.right, 10), 33);
    for (let i = 0; i < 6; i++) {
      await act([KEY.down]);
      await act([KEY.right], 0, 2500);
      await act([KEY.left], 0, 2500);
    }
    await act([KEY.enter], 0, 3000); // to Place
    await act([KEY.right]); // move the art
    await act(held(KEY.right, 10), 33);
    await act([KEY.sright]);
    await act([KEY.esc], 0, 3000); // back to Adjust
    await act([KEY.enter], 0, 3000); // Place again
    await act([KEY.tab]); // the settings
    await act([KEY.down]);
    for (let i = 0; i < 4; i++) {
      await act([KEY.right], 0, 2500);
      await act([KEY.down]);
    }
    await act([KEY.tab]);
    await act([KEY.enter], 0, 3000); // to Apply
    await act([KEY.esc], 0, 3000); // back to Place
  }
  pty.write("q");
  await sleep(1500);
} finally {
  pty.write("/quit\r");
  await sleep(1500);
  pty.kill();
  rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
console.log(`terminal received ${(bytes / 1e6).toFixed(1)} MB`);
console.log(readFileSync(out, "utf8"));
