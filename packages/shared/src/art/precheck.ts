/**
 * The real rule check for art (ADR 0013): CI precheck's own Magic and KLayout, and precheck's own
 * decks, run on the art's GDS alone in a few seconds; and, where CI's precheck runs them, its Magic
 * LEF read on the art's LEF (sky130A, gf180mcuD) and its Special CL deck (sky130A), named as CI's
 * precheck names them (ADR 0013, Amendments, 2026-12-05). Its Magic DRC (sky130A) also fails, as
 * CI's does, on a shape Magic could not read (ADR 0013, Amendments, 2026-12-05, GDS read errors).
 *
 * The image is optional. It is offered the first time someone uses /chip-art, with its size and
 * commands shown first; without it the instant check runs, the panel says the real check has not
 * run, and the harden and CI are the judges.
 *
 * How it is built (data/versions.json, precheck), leaving no Docker build cache behind:
 * 1. tt-support-tools is cloned at the pinned commit into the recipe directory
 *    (~/.tapeloop/toolchain/precheck/<hash>/), for precheck's deck files;
 * 2. a throwaway nixos/nix container builds the two nixpkgs pins of tt-support-tools'
 *    precheck/default.nix (Magic from the base, KLayout from its own), keeps only the store paths
 *    the tools load (no Qt plugins, headers or docs; the versions are unchanged), adds precheck's
 *    files, and streams the result as a tar into `docker import`: one image, no build cache;
 * 3. the image's Magic and KLayout are run and compared with the pins; a wrong one removes it;
 * 4. the nixos/nix image is removed again if TapeLoop pulled it.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import { homeMounts } from "../eda/mounts.js";
import { parseMagicReadErrors } from "../eda/parsers/results.js";
import { pdkInstalled, type ToolDirs } from "../eda/toolenv.js";
import type { Pins, PrecheckPin, TemplatePin } from "../pins.js";
import type { Runner } from "../project/run.js";

/** The script the nix container runs: builds, prunes and writes the image's files as a tar. */
export function buildScript(pin: PrecheckPin): string {
  return `#!/bin/sh
# Written by TapeLoop (ADR 0013): the precheck tools image for /chip-art's real rule check.
# Builds CI precheck's Magic and KLayout from the two nixpkgs revisions tt-support-tools'
# precheck/default.nix pins, keeps the store paths they load, and writes the image as a tar on
# standard output; everything else goes to standard error. bash, coreutils and procps come too:
# the gf180mcu deck logs its memory with pmap and tail, which CI's runner has.
set -e
exec 3>&1 1>&2
cat > /tmp/env.nix <<'NIX'
let
  pkgs = import (fetchTarball "https://github.com/NixOS/nixpkgs/archive/${pin.nixpkgs.base}.tar.gz") { };
  kl = import (fetchTarball "https://github.com/NixOS/nixpkgs/archive/${pin.nixpkgs.klayout}.tar.gz") { };
in pkgs.buildEnv { name = "tt-precheck-tools"; paths = [ kl.klayout pkgs.magic-vlsi pkgs.bashInteractive pkgs.coreutils pkgs.procps ]; }
NIX
nix-build /tmp/env.nix -o /env
ALL="$(nix-store -qR /env)"
LOADERS=$(ls -d /nix/store/*-glibc-2*/lib/ld-linux-* | grep -v '[.]drv')
SEEDS="-klayout- -magic-vlsi- -tcl- -tk- -ruby- -python3-3"
need=$(mktemp); todo=$(mktemp)
for p in $ALL; do case $p in *-klayout-*|*-magic-vlsi-*|*-tcl-*|*-tk-*|*-ruby-*|*-python3-3*|*-bash-interactive-*|*-coreutils-*|*-procps-*|*-glibc-2*|*-tt-precheck-tools) echo $p;; esac; done | sort -u > $todo
# The store paths the tools load: ELF dependencies (with every glibc's loader), script
# interpreters and symlink targets, followed until nothing new appears. Plugin directories are not.
while [ -s $todo ]; do
  cat $todo >> $need; sort -u -o $need $need
  for p in $(cat $todo); do
    depth=2; for s in $SEEDS; do case $p in *$s*) depth=6;; esac; done
    for f in $(find $p/bin $p/libexec $p/lib $p/lib64 -maxdepth $depth -type f 2>/dev/null); do
      if head -c4 "$f" 2>/dev/null | grep -q ELF; then for L in $LOADERS; do $L --list "$f" 2>/dev/null | grep -v "not found" | grep -o '/nix/store/[^/ ]*' || true; done
      elif head -c2 "$f" 2>/dev/null | grep -q '#!'; then head -1 "$f" | grep -o '/nix/store/[^/ ]*' || true; fi
    done
    find $p -type l 2>/dev/null | while read l; do readlink "$l"; done | grep -o '^/nix/store/[^/ ]*' || true
  done | sort -u | comm -23 - $need > $todo.n || true
  mv $todo.n $todo
done
mkdir -p /out/nix/store
for p in $(cat $need); do cp -a $p /out/nix/store/; done
ln -s $(readlink -f /env) /out/env
chmod -R u+w /out
find /out/nix/store -depth \\( -path '*/include' -o -path '*/lib/cmake' -o -path '*/share/doc' -o -path '*/share/man' -o -path '*/share/info' -o -path '*/share/gtk-doc' -o -path '*/lib/pkgconfig' -o -name '*.a' \\) -exec rm -rf {} + 2>/dev/null || true
mkdir -p /out/opt/tt-support-tools /out/tmp /out/bin
cp -a /recipe/tt-support-tools/precheck /out/opt/tt-support-tools/precheck
rm -rf /out/opt/tt-support-tools/precheck/reports
chmod 1777 /out/tmp
ln -s /env/bin/bash /out/bin/sh; ln -s /env/bin/bash /out/bin/bash
echo "kept $(wc -l < $need) of $(echo $ALL | wc -w) store paths, $(du -sh /out | cut -f1)"
tar -C /out -cf - . >&3
`;
}

export interface PrecheckImage {
  /** "tapeloop-precheck:<12 hex>", from the recipe. */
  tag: string;
  /** ~/.tapeloop/toolchain/precheck/<hash>: build.sh and the tt-support-tools clone. */
  dir: string;
  script: string;
}

const IMPORT_CHANGES = [
  "ENV PATH=/env/bin",
  "ENV HOME=/tmp",
  "WORKDIR /tmp",
  "LABEL org.tapeloop.role=precheck",
];

export function precheckImage(pin: PrecheckPin, dirs: ToolDirs): PrecheckImage {
  const script = buildScript(pin);
  const hash = createHash("sha256")
    .update(script)
    .update(pin.nixImage)
    .update(pin.ttSupportTools.commit)
    .update(IMPORT_CHANGES.join("\n"))
    .digest("hex")
    .slice(0, 12);
  return { tag: `tapeloop-precheck:${hash}`, dir: join(dirs.tools, "precheck", hash), script };
}

/** The commands that build the image, in order, each shown before it runs. */
export function precheckBuildCommands(
  pin: PrecheckPin,
  img: PrecheckImage,
  removeNixImage: boolean,
): string[][] {
  const tts = join(img.dir, "tt-support-tools");
  const changes = IMPORT_CHANGES.flatMap((c) => ["--change", c]);
  const quote = (s: string) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`);
  const pipeline = [
    [
      "docker",
      "run",
      "--rm",
      "-v",
      `${img.dir}:/recipe:ro`,
      pin.nixImage,
      "sh",
      "/recipe/build.sh",
    ],
    ["docker", "import", ...changes, "-", img.tag],
  ]
    .map((a) => a.map(quote).join(" "))
    .join(" | ");
  // The image has bash and coreutils, not grep: the versions are compared in bash.
  const check = `test "$(magic --version)" = "${pin.magic}" && test "$(klayout -v)" = "KLayout ${pin.klayout}"`;
  return [
    ["git", "clone", "--quiet", "--filter=blob:none", pin.ttSupportTools.repository, tts],
    ["git", "-C", tts, "checkout", "--quiet", pin.ttSupportTools.commit],
    ["bash", "-c", `set -o pipefail; ${pipeline}`],
    ["docker", "run", "--rm", img.tag, "bash", "-c", check],
    ...(removeNixImage ? [["docker", "image", "rm", pin.nixImage]] : []),
  ];
}

/** Writes build.sh into the recipe directory. */
export function writePrecheckRecipe(img: PrecheckImage): void {
  mkdirSync(img.dir, { recursive: true });
  writeFileSync(join(img.dir, "build.sh"), img.script);
}

export async function imagePresent(run: Runner, cwd: string, ref: string): Promise<boolean> {
  const r = await run("docker", ["image", "inspect", "--format", "{{.Id}}", ref], {
    cwd,
    timeoutMs: 20_000,
  });
  return r.code === 0 && r.stdout.trim().length > 0;
}

/** The PDK root the real check uses: the template's PDK at its precheck version. */
export function checkPdkRoot(
  dirs: ToolDirs,
  pin: Pick<TemplatePin, "pdk" | "librelane" | "precheckPdk">,
): { root: string; ready: boolean; version: string } {
  const version = pin.precheckPdk ?? "";
  const own = join(dirs.pdks, `precheck-${version.slice(0, 12)}`);
  const candidates = [
    own,
    ...(pin.librelane ? [join(dirs.pdks, `librelane-${pin.librelane}`)] : []),
  ];
  for (const root of candidates)
    if (version && pdkInstalled(root, pin.pdk, version)) return { root, ready: true, version };
  return { root: own, ready: false, version };
}

export interface ArtCheckResult {
  ran: boolean;
  clean: boolean;
  /** Each check's findings: rule names and counts. */
  findings: { check: string; rule: string; count: number }[];
  /** One line in plain words. */
  line: string;
  seconds: number;
  outDir: string;
  error?: string;
}

const SAFE_SHELL = /^[A-Za-z0-9_./:@,=+-]+$/;
const q = (s: string) => (SAFE_SHELL.test(s) ? s : `'${s.replaceAll("'", "'\\''")}'`);

/**
 * The LEF Magic's LEF read reads (ADR 0013, Amendments, 2026-12-05). CI's precheck reads the
 * submitted LEF; the art's part of it is, on digital, the macro LEF TapeLoop writes
 * (macros/<cell>.lef), and on analog what Magic's export writes for the art cell
 * (`lef write <file> -pinonly`, the spec page's command), so the check has Magic write it the same way.
 */
export type CheckLef = { file: string } | { export: true };

/**
 * The tech LEF CI's Magic LEF read loads first, per PDK; the PDKs it is listed for are the PDKs CI
 * runs the LEF read on (tt-support-tools `precheck/tech_data.py:180-183`, `tech_lef`, and
 * `precheck/precheck.py:580-584` at `53ac72e`): sky130A and gf180mcuD, not ihp-sg13cmos5l.
 */
export const PRECHECK_TECH_LEF: Readonly<Record<string, string>> = {
  sky130A: "libs.ref/sky130_fd_sc_hd/techlef/sky130_fd_sc_hd__nom.tlef",
  gf180mcuD: "libs.ref/gf180mcu_fd_sc_mcu7t5v0/techlef/gf180mcu_fd_sc_mcu7t5v0__nom.tlef",
};

/**
 * Each part of the check by the name CI's precheck gives it in its log, its results.md and
 * results.xml (`precheck/precheck.py:574-681` at `53ac72e`, `checks`). `lef_write` is not a precheck
 * check: on analog it writes the LEF the LEF read then reads.
 */
export const CHECK_NAMES: Readonly<Record<string, string>> = {
  magic: "Magic DRC",
  lef_write: "Magic LEF write",
  magic_lef_read: "Magic LEF read",
  beol: "KLayout BEOL",
  offgrid: "KLayout offgrid",
  zero_area: "KLayout zero area",
  special_cl: "Special CL check",
  sg13cmos5l: "KLayout SG13CMOS5L DRC",
  gf180mcuD: "KLayout GF180MCU DRC",
};

/** The Tcl the check gives Magic on analog: the export's LEF of the art cell alone. */
const LEF_WRITE_TCL = [
  "gds read [lindex $argv end-2]",
  "load [lindex $argv end-1]",
  "lef write [lindex $argv end] -pinonly",
  "quit -noprompt",
].join("\n");

/** The commands the image runs for a PDK: the same scripts and variables CI's precheck passes. */
export function checkScript(
  pdk: string,
  gds: string,
  cell: string,
  out: string,
  lef: CheckLef,
): string {
  const pc = "/opt/tt-support-tools/precheck";
  const exitFile = q(`${out}/exit`);
  const rc = '-rcfile "$PDK_ROOT/$PDK/libs.tech/magic/$PDK.magicrc"';
  const magic = `cd ${pc} && magic -noconsole -dnull ${rc} magic_drc.tcl ${q(gds)} ${q(cell)} "$PDK_ROOT" ${q(`${out}/magic_drc.txt`)} ${q(`${out}/magic_drc.mag`)} > ${q(`${out}/magic.log`)} 2>&1; echo "magic $?" >> ${exitFile}`;
  /** A KLayout deck run; a variable given as { raw } is passed to the shell unquoted. */
  const kl = (name: string, script: string, vars: (string | { raw: string })[]) =>
    `klayout -b -r ${script} ${vars.map((v) => `-rd ${typeof v === "string" ? q(v) : v.raw}`).join(" ")} > ${q(`${out}/${name}.log`)} 2>&1; echo "${name} $?" >> ${exitFile}`;
  const zero = kl("zero_area", `${pc}/tech-files/zeroarea.rb.drc`, [
    "zero_area=true",
    `input=${gds}`,
    "thr=1",
    `report=${out}/zero_area.xml`,
    `report_file=${out}/zero_area.xml`,
  ]);
  // Magic's LEF read, as precheck.py's magic_lef_read() runs it (precheck.py:59-78, 105-119): batch
  // Magic with the PDK's magicrc, precheck's magic_lef_read.tcl by its absolute path, the tech LEF,
  // then the LEF; standard input from /dev/null, its output and errors in one log.
  const lefRead = (): string[] => {
    const techLef = PRECHECK_TECH_LEF[pdk];
    if (!techLef) return [];
    const steps: string[] = [];
    let file: string;
    if ("file" in lef) file = lef.file;
    else {
      file = `${out}/${cell}.lef`;
      const tcl = q(`${out}/lef_write.tcl`);
      steps.push(
        `printf '%s\\n' ${LEF_WRITE_TCL.split("\n").map(q).join(" ")} > ${tcl}`,
        `cd ${q(out)} && magic -noconsole -dnull ${rc} ${tcl} ${q(gds)} ${q(cell)} ${q(file)} < /dev/null > ${q(`${out}/lef_write.log`)} 2>&1; echo "lef_write $?" >> ${exitFile}`,
      );
    }
    steps.push(
      `cd ${pc} && magic -noconsole -dnull ${rc} ${pc}/magic_lef_read.tcl "$PDK_ROOT/$PDK/${techLef}" ${q(file)} ${q(cell)} < /dev/null > ${q(`${out}/magic_lef_read.log`)} 2>&1; echo "magic_lef_read $?" >> ${exitFile}`,
    );
    return steps;
  };
  if (pdk === "sky130A")
    return [
      `: > ${exitFile}`,
      magic,
      ...lefRead(),
      kl("beol", `${pc}/tech-files/sky130A_mr.drc`, [
        "beol=true",
        `input=${gds}`,
        "thr=1",
        `report=${out}/beol.xml`,
        `report_file=${out}/beol.xml`,
      ]),
      kl("offgrid", `${pc}/tech-files/sky130A_mr.drc`, [
        "offgrid=true",
        `input=${gds}`,
        "thr=1",
        `report=${out}/offgrid.xml`,
        `report_file=${out}/offgrid.xml`,
      ]),
      zero,
      // The foundry's extra checks, as special_cl_check() runs them (precheck.py:396-404, through
      // klayout_drc at 147-163): thr is os.cpu_count() there, the processors here.
      kl("special_cl", `${pc}/tech-files/sky130_special_cl.drc`, [
        "special_cl=true",
        `input=${gds}`,
        { raw: "thr=$(nproc)" },
        `top_cell=${cell}`,
        `report=${out}/special_cl.xml`,
        `report_file=${out}/special_cl.xml`,
      ]),
    ].join("\n");
  if (pdk === "ihp-sg13cmos5l")
    return [
      `: > ${exitFile}`,
      kl("sg13cmos5l", '"$PDK_ROOT/$PDK/libs.tech/klayout/tech/drc/ihp-sg13cmos5l.drc"', [
        "sg13cmos5l=true",
        `input=${gds}`,
        "thr=1",
        `report=${out}/sg13cmos5l.xml`,
        `report_file=${out}/sg13cmos5l.xml`,
      ]),
      zero,
    ].join("\n");
  if (pdk === "gf180mcuD")
    return [
      `: > ${exitFile}`,
      ...lefRead(),
      kl("gf180mcuD", '"$PDK_ROOT/$PDK/libs.tech/klayout/tech/drc/gf180mcu.drc"', [
        `input=${gds}`,
        `topcell=${cell}`,
        "variant=gf180mcuD",
        "run_mode=deep",
        "threads=1",
        "decks=all,-density,-antenna",
        `report=${out}/gf180mcuD.xml`,
      ]),
      zero,
    ].join("\n");
  throw new Error(`no real check for ${pdk}`);
}

/**
 * Findings in Magic's LEF read: each error line, by its message, with the pattern precheck.py
 * fails the check on (`MAGIC_LEF_READ_ERROR`, precheck.py:56, "Same patterns as LibreLane's
 * MagicOutputProcessor"). Magic exits 0 after such errors, so its exit status alone says nothing.
 */
export function parseLefReadLog(text: string): { rule: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const m of text.matchAll(/LEF read.*\(Error\).*/g)) {
    const rule = (/\(Error\):\s*(.*)$/.exec(m[0])?.[1] ?? m[0]).trim() || m[0];
    counts.set(rule, (counts.get(rule) ?? 0) + 1);
  }
  for (const m of text.matchAll(/LEF shapes extend to .*/g)) {
    const rule = m[0].trim();
    counts.set(rule, (counts.get(rule) ?? 0) + 1);
  }
  return [...counts].map(([rule, count]) => ({ rule, count }));
}

/** Findings in a KLayout report database: each category and how many items it has. */
export function parseRdb(xml: string): { rule: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const item of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const cat = /<category>'?([^<']*)'?<\/category>/.exec(item[1] ?? "")?.[1] ?? "?";
    counts.set(cat, (counts.get(cat) ?? 0) + 1);
  }
  return [...counts].map(([rule, count]) => ({ rule, count }));
}

/** Findings in precheck's magic_drc.tcl report: each reason and its boxes. */
export function parseMagicReport(text: string): { rule: string; count: number }[] {
  const out: { rule: string; count: number }[] = [];
  const coords = /^\s*-?[\d.]+(?:um)?\s+-?[\d.]+(?:um)?\s+-?[\d.]+(?:um)?\s+-?[\d.]+(?:um)?\s*$/;
  const lines = text.split("\n");
  // The cell's name, then for each reason: a rule line, the reason, a rule line, its boxes.
  for (let i = 1; i < lines.length; i++) {
    const l = (lines[i] ?? "").trim();
    if (!l || l.startsWith("---") || l.startsWith("[INFO]") || coords.test(l)) continue;
    let n = 0;
    let j = i + 1;
    if ((lines[j] ?? "").trim().startsWith("---")) j++;
    while (j < lines.length && coords.test(lines[j] ?? "")) {
      n++;
      j++;
    }
    if (n > 0) out.push({ rule: l, count: n });
  }
  return out;
}

/** How long the real check may run before it is stopped. */
export const REAL_CHECK_LIMIT_MS = 300_000;

/**
 * Runs the real check on one GDS (and, where CI's precheck reads the LEF, its LEF) in the image and
 * reads its reports. It passes only when every part of the script recorded its exit: a part that
 * never ran is not a clean part. When the time limit stops it, its container is removed too:
 * killing `docker run` leaves the container running (2026-12-05, on a throttled CPU: the check
 * stopped at its limit, said "could not start", and its container went on using the CPU).
 */
export async function runRealCheck(opts: {
  run: Runner;
  image: string;
  pdk: string;
  pdkRoot: string;
  gds: string;
  cell: string;
  out: string;
  /** The LEF the Magic LEF read reads, on the PDKs CI's precheck reads it on. */
  lef: CheckLef;
  home?: string;
  root: string;
  signal?: AbortSignal;
}): Promise<ArtCheckResult> {
  const home = opts.home ?? homedir();
  mkdirSync(opts.out, { recursive: true });
  const uid = process.getuid?.();
  const gid = process.getgid?.();
  const mounts = homeMounts(home, [
    opts.root,
    opts.pdkRoot,
    opts.out,
    ...("file" in opts.lef ? [opts.lef.file] : []),
  ]);
  const script = checkScript(opts.pdk, opts.gds, opts.cell, opts.out, opts.lef);
  const parts = [...script.matchAll(/echo "(\w+) \$\?"/g)].map((m) => m[1] as string);
  const container = `tapeloop-artcheck-${process.pid}-${Date.now().toString(36)}`;
  const start = Date.now();
  const r = await opts.run(
    "docker",
    [
      "run",
      "--rm",
      "--name",
      container,
      ...(uid === undefined || gid === undefined ? [] : ["--user", `${uid}:${gid}`]),
      ...mounts,
      "-e",
      `PDK_ROOT=${opts.pdkRoot}`,
      "-e",
      `PDK=${opts.pdk}`,
      opts.image,
      "bash",
      "-c",
      script,
    ],
    {
      cwd: opts.root,
      timeoutMs: REAL_CHECK_LIMIT_MS,
      ...(opts.signal ? { signal: opts.signal } : {}),
    },
  );
  const seconds = (Date.now() - start) / 1000;
  if (r.code === 124 || r.code === 130 || opts.signal?.aborted) {
    await opts
      .run("docker", ["rm", "-f", container], { cwd: opts.root, timeoutMs: 30_000 })
      .catch(() => undefined);
    const cancelled = r.code === 130 || Boolean(opts.signal?.aborted);
    return {
      ran: false,
      clean: false,
      findings: [],
      line: cancelled
        ? "The real check was cancelled."
        : `The real check ran out of time: it was stopped after ${REAL_CHECK_LIMIT_MS / 60_000} minutes (logs in ${relative(opts.root, opts.out)}).`,
      seconds,
      outDir: opts.out,
      error: (r.stderr.trim().split("\n").at(-1) || "timed out").slice(0, 300),
    };
  }
  const exits = existsSync(join(opts.out, "exit"))
    ? readFileSync(join(opts.out, "exit"), "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((l) => l.split(" "))
    : [];
  if (exits.length === 0)
    return {
      ran: false,
      clean: false,
      findings: [],
      line: "The real check could not start.",
      seconds,
      outDir: opts.out,
      error: (r.stderr.trim().split("\n").at(-1) || `exit ${r.code}`).slice(0, 300),
    };
  const findings: ArtCheckResult["findings"] = [];
  // A part that recorded no exit never ran (the container stopped before it): never clean.
  const broken: string[] = parts
    .filter((p) => !exits.some(([name]) => name === p))
    .map((p) => CHECK_NAMES[p] ?? p);
  const read = (f: string) =>
    existsSync(join(opts.out, f)) ? readFileSync(join(opts.out, f), "utf8") : undefined;
  for (const [name, code] of exits) {
    if (!name) continue;
    const check = CHECK_NAMES[name] ?? name;
    if (name === "magic") {
      // As precheck.py's magic_drc() (precheck.py:93-102 at 53ac72e): a shape Magic could not read
      // fails the check before its exit status is looked at; Magic still exits 0 after one.
      const log = read("magic.log");
      const unread = log === undefined ? [] : parseMagicReadErrors(log);
      for (const e of unread) findings.push({ check, rule: e.detail, count: e.count });
      const rep = read("magic_drc.txt");
      const parsed = rep === undefined ? [] : parseMagicReport(rep);
      for (const f of parsed) findings.push({ check, ...f });
      if (unread.length === 0 && (rep === undefined || (code !== "0" && parsed.length === 0)))
        broken.push(check);
      continue;
    }
    if (name === "lef_write") {
      if (code !== "0" || !existsSync(join(opts.out, `${opts.cell}.lef`))) broken.push(check);
      continue;
    }
    if (name === "magic_lef_read") {
      // As precheck.py: an error line fails the check; a non-zero exit without one means Magic
      // could not read the file at all, which here is the check's own fault, not the art's.
      const log = read("magic_lef_read.log");
      const parsed = log === undefined ? [] : parseLefReadLog(log);
      for (const f of parsed) findings.push({ check, ...f });
      if (log === undefined || (code !== "0" && parsed.length === 0)) broken.push(check);
      continue;
    }
    const xml = read(`${name}.xml`);
    if (xml === undefined || code !== "0") {
      broken.push(check);
      continue;
    }
    for (const f of parseRdb(xml)) findings.push({ check, ...f });
  }
  const total = findings.reduce((n, f) => n + f.count, 0);
  // What ran, in few words: "Magic DRC, Magic LEF read, KLayout rules and Special CL check" on sky130A.
  const groups = [
    ...new Set(
      exits
        .map(([n]) => n)
        .filter((n): n is string => !!n && n !== "lef_write")
        .map((n) => {
          const c = CHECK_NAMES[n] ?? n;
          return c.startsWith("KLayout ") ? "KLayout rules" : c;
        }),
    ),
  ];
  const which =
    groups.length > 1 ? `${groups.slice(0, -1).join(", ")} and ${groups.at(-1)}` : groups.join("");
  const s = `${seconds.toFixed(1)} s`;
  if (broken.length > 0)
    return {
      ran: false,
      clean: false,
      findings,
      line: `The real check did not finish: ${broken.join(", ")} failed to run (logs in ${relative(opts.root, opts.out)}).`,
      seconds,
      outDir: opts.out,
    };
  const failing = [...new Set(findings.map((f) => f.check))];
  return {
    ran: true,
    clean: total === 0,
    findings,
    line:
      total === 0
        ? `Real check clean: precheck's ${which} found nothing (${s}).`
        : `Real check found ${total} problem${total === 1 ? "" : "s"} (${failing.join(", ")}): ${findings
            .slice(0, 3)
            .map((f) => `${f.rule} ×${f.count}`)
            .join(", ")} (${s}).`,
    seconds,
    outDir: opts.out,
  };
}

/** The pins as the panel's first-use offer describes them. */
export function precheckOfferWords(pins: Pick<Pins, "precheck">, img: PrecheckImage): string {
  const p = pins.precheck;
  return `TapeLoop can check the art with the same rules CI's precheck uses (Magic ${p.magic}, KLayout ${p.klayout} and precheck's deck files from tt-support-tools ${p.ttSupportTools.commit.slice(0, 7)}), in a few seconds, on the art alone. That needs a Docker image, ${img.tag}: about ${p.imageSize} once built, and about ${p.buildSpace} of Docker's space while it builds (it downloads Nix's prebuilt tools; nothing is installed on this computer). Without it the instant check still runs, and the harden and CI are the judges.`;
}
