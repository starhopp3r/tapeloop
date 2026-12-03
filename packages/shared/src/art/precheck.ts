/**
 * The real rule check for art (ADR 0013): CI precheck's own Magic and KLayout, and precheck's own
 * decks, run on the art's GDS alone in a few seconds.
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

/** The commands the image runs for a PDK: the same scripts and variables CI's precheck passes. */
export function checkScript(pdk: string, gds: string, cell: string, out: string): string {
  const pc = "/opt/tt-support-tools/precheck";
  const exitFile = q(`${out}/exit`);
  const magic = `cd ${pc} && magic -noconsole -dnull -rcfile "$PDK_ROOT/$PDK/libs.tech/magic/$PDK.magicrc" magic_drc.tcl ${q(gds)} ${q(cell)} "$PDK_ROOT" ${q(`${out}/magic_drc.txt`)} ${q(`${out}/magic_drc.mag`)} > ${q(`${out}/magic.log`)} 2>&1; echo "magic $?" >> ${exitFile}`;
  const kl = (name: string, script: string, vars: string[]) =>
    `klayout -b -r ${script} ${vars.map((v) => `-rd ${q(v)}`).join(" ")} > ${q(`${out}/${name}.log`)} 2>&1; echo "${name} $?" >> ${exitFile}`;
  const zero = kl("zero_area", `${pc}/tech-files/zeroarea.rb.drc`, [
    "zero_area=true",
    `input=${gds}`,
    "thr=1",
    `report=${out}/zero_area.xml`,
    `report_file=${out}/zero_area.xml`,
  ]);
  if (pdk === "sky130A")
    return [
      `: > ${exitFile}`,
      magic,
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

/** Runs the real check on one GDS in the image and reads its reports. */
export async function runRealCheck(opts: {
  run: Runner;
  image: string;
  pdk: string;
  pdkRoot: string;
  gds: string;
  cell: string;
  out: string;
  home?: string;
  root: string;
}): Promise<ArtCheckResult> {
  const home = opts.home ?? homedir();
  mkdirSync(opts.out, { recursive: true });
  const uid = process.getuid?.();
  const gid = process.getgid?.();
  const mounts = homeMounts(home, [opts.root, opts.pdkRoot, opts.out]);
  const script = checkScript(opts.pdk, opts.gds, opts.cell, opts.out);
  const start = Date.now();
  const r = await opts.run(
    "docker",
    [
      "run",
      "--rm",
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
    { cwd: opts.root, timeoutMs: 300_000 },
  );
  const seconds = (Date.now() - start) / 1000;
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
  const broken: string[] = [];
  for (const [name, code] of exits) {
    if (!name) continue;
    if (name === "magic") {
      const rep = join(opts.out, "magic_drc.txt");
      const parsed = existsSync(rep) ? parseMagicReport(readFileSync(rep, "utf8")) : [];
      for (const f of parsed) findings.push({ check: "Magic DRC", ...f });
      if (!existsSync(rep)) broken.push("Magic");
      else if (code !== "0" && parsed.length === 0) broken.push("Magic");
      continue;
    }
    const xml = join(opts.out, `${name}.xml`);
    if (!existsSync(xml) || code !== "0") {
      broken.push(`KLayout ${name}`);
      continue;
    }
    for (const f of parseRdb(readFileSync(xml, "utf8")))
      findings.push({ check: `KLayout ${name}`, ...f });
  }
  const total = findings.reduce((n, f) => n + f.count, 0);
  const which = opts.pdk === "sky130A" ? "Magic and KLayout" : "KLayout";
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
  return {
    ran: true,
    clean: total === 0,
    findings,
    line:
      total === 0
        ? `Real check clean: precheck's ${which} rules found nothing (${s}).`
        : `Real check found ${total} problem${total === 1 ? "" : "s"}: ${findings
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
