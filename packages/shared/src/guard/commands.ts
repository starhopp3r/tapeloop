/**
 * Classifies the agent's shell commands for the guard (docs/security.md). Each simple command,
 * after unwrapping wrappers (sudo, env, nice, timeout, xargs, `bash -c`, eval, …), is checked for:
 *
 * - writes and deletes, with their targets: redirections, rm, mv, cp, tee, sed -i, find -delete,
 *   and the like (targets.ts decides what a target means);
 * - git commits, git push, force pushes and history rewrites;
 * - gh commands that change GitHub;
 * - sudo, package installs and Docker deletions.
 *
 * It is a safety net against the model's mistakes, not a security boundary: code in other
 * languages, scripts, aliases and computed command names are not followed.
 */
import { existsSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { secretCommandFindings, secretScriptFindings, secretWordFindings } from "./secret.js";
import { parseItems, type ScriptItem, type SimpleCommand, type Word } from "./shell.js";
import {
  type Finding,
  type GuardContext,
  isDir,
  READ_ONLY_REASON,
  targetFindings,
} from "./targets.js";

interface State {
  /** Where the next command runs; undefined after a `cd` the guard cannot follow. */
  cwd: string | undefined;
  /** An activated virtual environment, from `source <dir>/bin/activate`. */
  venv?: string;
}

const lit = (text: string): Word => ({ text, dynamic: false, glob: false });
const UNKNOWN: Word = { text: "(paths from standard input)", dynamic: true, glob: false };

function name(word: Word | undefined): string {
  if (!word) return "";
  const base = word.text.split(/[\\/]/).pop() ?? basename(word.text);
  return base.replace(/\.(exe|cmd|bat)$/i, "");
}

/** Splits arguments into options and positionals; `--` ends options. */
function positionals(args: readonly Word[], withValue: ReadonlySet<string> = new Set()): Word[] {
  const out: Word[] = [];
  let opts = true;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as Word;
    if (opts && a.text === "--") {
      opts = false;
      continue;
    }
    if (opts && a.text.startsWith("-") && a.text !== "-") {
      if (withValue.has(a.text)) i++;
      continue;
    }
    out.push(a);
  }
  return out;
}

/** Whether a flag is present: `--long`, `--long=x`, or a short letter alone or in a cluster. */
function flag(args: readonly Word[], ...flags: string[]): boolean {
  for (const a of args) {
    if (a.text === "--") return false;
    for (const f of flags) {
      if (f.startsWith("--")) {
        if (a.text === f || a.text.startsWith(`${f}=`)) return true;
      } else if (
        /^-[A-Za-z]+$/.test(a.text) &&
        !a.text.startsWith("--") &&
        a.text.includes(f.slice(1))
      ) {
        return true;
      }
    }
  }
  return false;
}

/** The value of an option given as `-o x`, `-ox`, `--opt x` or `--opt=x`. */
function optionValue(args: readonly Word[], short: string[], long: string[]): Word | undefined {
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as Word;
    if (a.text === "--") return undefined;
    for (const s of short) {
      if (a.text === s) return args[i + 1];
      if (a.text.startsWith(s) && a.text.length > s.length && !a.text.startsWith("--")) {
        return { ...a, text: a.text.slice(s.length) };
      }
    }
    for (const l of long) {
      if (a.text === l) return args[i + 1];
      if (a.text.startsWith(`${l}=`)) return { ...a, text: a.text.slice(l.length + 1) };
    }
  }
  return undefined;
}

const SHELLS = new Set(["bash", "sh", "zsh", "dash", "ksh", "mksh", "fish"]);

/** Wrappers whose own options come first, with the options that take a value. */
/**
 * Programs that simulate, synthesise, lint, harden or draw a chip, and the build tools that start
 * them: a read-only sub-agent runs none of them by shell (ADR 0014).
 */
export const CHIP_COMMANDS: ReadonlySet<string> = new Set([
  "iverilog",
  "vvp",
  "verilator",
  "yosys",
  "sby",
  "make",
  "gmake",
  "magic",
  "netgen",
  "ngspice",
  "xschem",
  "klayout",
  "openroad",
  "librelane",
  "openlane",
  "flow.tcl",
  "tt_tool.py",
  "cocotb-config",
  "docker",
  "podman",
]);

/** Programs that fetch from the network, which a researcher replaces with tt_web_read (ADR 0014). */
export const FETCH_COMMANDS: ReadonlySet<string> = new Set([
  "curl",
  "wget",
  "http",
  "https",
  "aria2c",
  "lynx",
  "w3m",
  "links",
]);

export const FETCH_REASON =
  "A researcher fetches pages and files only with tt_web_read, which counts your budget, marks what you read as information and parses documents here. Use tt_web_read (or tt_web_search) instead.";

export const CHIP_TOOL_REASON =
  "A read-only sub-agent runs no chip tool or build (simulation, synthesis, lint, harden, containers). Only the parent session does, through its tt_ tools. Report what you found and stop.";

/** `python … tt_tool.py`, `python -m cocotb…`, `pytest` on a testbench: chip tools through an interpreter. */
function chipScript(args: readonly Word[]): boolean {
  return args.some(
    (a) =>
      /(^|[\\/])tt_tool\.py$/.test(a.text) ||
      /^cocotb/.test(a.text) ||
      /(^|[\\/])test_?\w*\.py$/.test(a.text) ||
      a.text === "librelane",
  );
}

const WRAPPERS: Record<string, Set<string>> = {
  nice: new Set(["-n"]),
  nohup: new Set(),
  time: new Set(["-f", "-o"]),
  command: new Set(),
  builtin: new Set(),
  exec: new Set(["-a"]),
  stdbuf: new Set(["-i", "-o", "-e"]),
  ionice: new Set(["-c", "-n", "-p"]),
  caffeinate: new Set(["-t", "-w"]),
  unbuffer: new Set(),
  chronic: new Set(),
  nocorrect: new Set(),
  noglob: new Set(),
  arch: new Set(),
};

/**
 * A git command that stages or commits, kept so the guard can list what a commit takes:
 * - `add`: `git add`;
 * - `commit`: `git commit`;
 * - `stage`: a command that stages another branch's or commit's changes without committing
 *   (`merge --squash`, `merge --no-commit`, `cherry-pick -n`, `revert -n`), so a commit later in
 *   the same script takes them;
 * - `integrate`: a command that commits another branch's or commit's changes itself (`merge`,
 *   `cherry-pick`, `revert`, `am`, `pull`), or finishes one in progress (`--continue`).
 */
export interface GitOp {
  kind: "add" | "commit" | "stage" | "integrate";
  /** Where git runs (after `cd` and `-C`); undefined when the guard cannot tell. */
  cwd: string | undefined;
  /** `add` and `commit`: the subcommand's arguments. `stage` and `integrate`: the revisions. */
  args: Word[];
  /** `stage` and `integrate`: the git subcommand. */
  sub?: IntegrateCommand;
  /** `integrate`: finishes an operation in progress, committing what is staged. */
  continues?: boolean;
  /** `integrate`: the message given with -m, when there is one. */
  message?: string;
}

export type IntegrateCommand = "merge" | "cherry-pick" | "revert" | "am" | "pull";

/** Options of merge, cherry-pick, revert, am and pull that take a value. */
const INTEGRATE_VALUE = new Set([
  "-m",
  "--message",
  "-F",
  "--file",
  "-s",
  "--strategy",
  "-X",
  "--strategy-option",
  "--into-name",
  "--cleanup",
  "--mainline",
  "-S",
  "--gpg-sign",
  "--depth",
  "--directory",
  "--exclude",
  "--include",
  "-p",
  "-C",
  "--whitespace",
  "--patch-format",
  "--quoted-cr",
  "--empty",
]);

/** git subcommands that only read the repository. */
const READ_GIT = new Set([
  "status",
  "diff",
  "log",
  "show",
  "rev-parse",
  "rev-list",
  "blame",
  "annotate",
  "ls-files",
  "ls-tree",
  "grep",
  "describe",
  "cat-file",
  "merge-base",
  "shortlog",
  "name-rev",
  "whatchanged",
  "range-diff",
  "help",
  "version",
]);

/**
 * Whether a git command only reads, for read-only sub-agent roles (ADR 0009): the read
 * subcommands, and `branch`, `tag`, `stash`, `worktree`, `remote` and `config` when they list.
 */
function readOnlyGit(sub: string, rest: readonly Word[]): boolean {
  if (READ_GIT.has(sub)) return true;
  const pos = positionals(rest);
  switch (sub) {
    case "branch":
    case "tag":
      return (
        pos.length === 0 &&
        !flag(rest, "-d", "-D", "--delete", "-m", "-M", "--move", "-c", "-C", "--copy", "-f")
      );
    case "stash":
      return ["list", "show"].includes(pos[0]?.text ?? "");
    case "worktree":
      return pos[0]?.text === "list";
    case "remote":
      return pos.length === 0 || ["show", "get-url"].includes(pos[0]?.text ?? "");
    case "config":
      return flag(rest, "--get", "--get-all", "--get-regexp", "--list", "-l");
    default:
      return false;
  }
}

class Analyzer {
  findings: Finding[] = [];
  gitOps: GitOp[] = [];
  /** Inside `find ... -exec`: paths are places some files under them are changed in. */
  location = false;
  readonly ctx: GuardContext;
  /** The whole script, for checks that look across its commands (a find piped to xargs). */
  readonly script: string;
  constructor(ctx: GuardContext, script = "") {
    this.ctx = ctx;
    this.script = script;
  }

  add(f: Finding | Finding[]) {
    for (const x of Array.isArray(f) ? f : [f]) {
      if (!this.findings.some((y) => y.id === x.id && y.detail === x.detail)) this.findings.push(x);
    }
  }

  write(word: Word, st: State) {
    this.add(targetFindings(this.ctx, word, st.cwd, "write", false, this.location));
  }

  del(word: Word, st: State, recursive: boolean) {
    this.add(
      targetFindings(this.ctx, word, st.cwd, "delete", recursive && !this.location, this.location),
    );
  }

  ask(id: string, reason: string, detail: string) {
    this.add({ id, decision: "ask", reason, detail });
  }

  walk(items: readonly ScriptItem[], st: State) {
    for (const item of items) {
      if (item.kind === "subshell") this.walk(item.items, { ...st });
      else if (item.kind === "words") {
        if (this.ctx.secret)
          this.add(secretWordFindings(this.ctx.secret, item.words, st.cwd, this.script));
      } else this.command(item, st);
    }
  }

  command(cmd: SimpleCommand, st: State) {
    // The Firecrawl key file (ADR 0014): every word, redirection and assigned value.
    if (this.ctx.secret) {
      const words = [
        ...cmd.argv,
        ...cmd.redirects.map((r) => r.target),
        ...cmd.assigns.map((a) => a.value),
      ];
      this.add(secretWordFindings(this.ctx.secret, words, st.cwd, cmd.source));
    }
    for (const r of cmd.redirects) {
      // `>&word` and `n>&word` write the file `word` unless it names a descriptor (`2`, `-`, or `2-`
      // to move one): bash writes it for `>&` and `1>&`, zsh for any n; bash refuses other n.
      if (
        [">", ">>", ">|", "&>", "&>>", "<>"].includes(r.op) ||
        (r.op === ">&" && !(!r.target.dynamic && /^(?:\d+-?|-)$/.test(r.target.text)))
      ) {
        this.write(r.target, st);
      }
    }
    const argv = cmd.argv;
    const first = argv[0];
    if (!first) return;
    // A shell reading a here-document or here-string runs it.
    if (SHELLS.has(name(first)) && !flag(argv.slice(1), "-c")) {
      if (cmd.heredoc !== undefined) {
        this.walk(parseItems(cmd.heredoc, this.vars()), { ...st });
      }
      for (const r of cmd.redirects) {
        if (r.op === "<<<" && !r.target.dynamic) {
          this.walk(parseItems(r.target.text, this.vars()), { ...st });
        }
      }
    }
    this.argv(argv, st, cmd.source);
  }

  vars(): Record<string, string> {
    return { HOME: this.ctx.home };
  }

  /** Follows cd, pushd and activate, which change how later commands resolve paths. */
  scope(argv: readonly Word[], st: State): boolean {
    const n = name(argv[0]);
    if (n === "cd" || n === "pushd") {
      const target = positionals(argv.slice(1))[0];
      if (!target) st.cwd = n === "cd" ? this.ctx.home : st.cwd;
      else if (target.dynamic || target.text === "-") st.cwd = undefined;
      else
        st.cwd =
          st.cwd === undefined && !isAbsolute(target.text)
            ? undefined
            : resolve(st.cwd ?? "/", target.text);
      return true;
    }
    if (n === "popd") {
      st.cwd = undefined;
      return true;
    }
    if (
      (n === "source" || n === ".") &&
      argv[1] &&
      /[\\/](?:bin|Scripts)[\\/]activate(\.\w+)?$/i.test(argv[1].text)
    ) {
      if (!argv[1].dynamic && st.cwd !== undefined) {
        st.venv = dirname(dirname(resolve(st.cwd, argv[1].text)));
      }
      return true;
    }
    return false;
  }

  argv(argv: readonly Word[], st: State, source: string) {
    // Checked at each level of wrappers (sudo, env, xargs, …), so the command they run is seen.
    if (this.ctx.secret)
      this.add(secretCommandFindings(this.ctx.secret, argv, st.cwd, source, this.script));
    if (this.scope(argv, st)) return;
    const first = argv[0] as Word;
    const n = name(first);
    const args = argv.slice(1);

    if (n === "sudo" || n === "doas") {
      this.ask(
        "sudo",
        `${n} runs the command as root, with permissions beyond the project.`,
        source,
      );
      const rest = this.afterOptions(
        args,
        new Set(["-u", "-g", "-C", "-h", "-p", "-U", "-r", "-t"]),
      );
      if (rest.length > 0) this.argv(rest, st, source);
      return;
    }
    if (n === "env") {
      const est: State = { ...st };
      const applyChdir = (dir: Word | undefined) => {
        if (!dir || dir.dynamic) est.cwd = undefined;
        else
          est.cwd =
            est.cwd === undefined && !isAbsolute(dir.text)
              ? undefined
              : resolve(est.cwd ?? "/", dir.text);
      };
      let i = 0;
      while (i < args.length) {
        const a = args[i] as Word;
        if (a.text === "--") {
          i++;
          break;
        }
        if (a.text === "-u" || a.text === "--unset") {
          i += 2;
        } else if (a.text === "-C" || a.text === "--chdir") {
          applyChdir(args[i + 1]);
          i += 2;
        } else if (a.text.startsWith("--chdir=")) {
          applyChdir({ ...a, text: a.text.slice("--chdir=".length) });
          i++;
        } else if (
          a.text === "-S" ||
          a.text === "--split-string" ||
          a.text.startsWith("--split-string=")
        ) {
          const val = a.text.startsWith("--split-string=")
            ? { ...a, text: a.text.slice("--split-string=".length) }
            : args[i + 1];
          const restArgs = a.text.startsWith("--split-string=")
            ? args.slice(i + 1)
            : args.slice(i + 2);
          if (val && !val.dynamic) {
            const items = parseItems(val.text, this.vars());
            const firstCmd = items.find((it): it is SimpleCommand => it.kind === "command");
            if (firstCmd && restArgs.length > 0) {
              firstCmd.argv = [...firstCmd.argv, ...restArgs];
            }
            this.walk(items, est);
          } else if (restArgs.length > 0) {
            this.argv(restArgs, est, source);
          }
          return;
        } else if (a.text.startsWith("-") || /^[A-Za-z_][A-Za-z0-9_]*=/.test(a.text)) {
          i++;
        } else {
          break;
        }
      }
      if (i < args.length) this.argv(args.slice(i), est, source);
      return;
    }
    if (n === "timeout" || n === "gtimeout") {
      const rest = this.afterOptions(args, new Set(["-s", "-k", "--signal", "--kill-after"]));
      if (rest.length > 1) this.argv(rest.slice(1), st, source);
      return;
    }
    // A read-only sub-agent runs no chip tool by shell either (ADR 0009, ADR 0014): only the
    // parent simulates, synthesises, lints and hardens, through its tt_ tools.
    if (this.ctx.noFetch && FETCH_COMMANDS.has(n)) {
      this.add({ id: "fetch", decision: "block", reason: FETCH_REASON, detail: source });
      return;
    }
    if (
      this.ctx.readOnly &&
      (CHIP_COMMANDS.has(n) || (/^(python[0-9.]*|pytest|uv|uvx)$/.test(n) && chipScript(args)))
    ) {
      this.add({ id: "chip-tool", decision: "block", reason: CHIP_TOOL_REASON, detail: source });
      return;
    }
    if (WRAPPERS[n]) {
      if (n === "command" && flag(args, "-v", "-V")) return;
      const rest = this.afterOptions(args, WRAPPERS[n] as Set<string>);
      if (rest.length > 0) this.argv(rest, st, source);
      return;
    }
    if (n === "xargs") {
      const rest = this.afterOptions(
        args,
        new Set([
          "-I",
          "-i",
          "-n",
          "-P",
          "-L",
          "-l",
          "-s",
          "-d",
          "-E",
          "-a",
          "--max-args",
          "--max-procs",
        ]),
      );
      if (rest.length > 0) this.argv([...rest, UNKNOWN], st, source);
      return;
    }
    if (n === "watch") {
      const rest = this.afterOptions(args, new Set(["-n", "--interval", "-d"]));
      if (rest.length > 0)
        this.walk(parseItems(rest.map((w) => w.text).join(" "), this.vars()), { ...st });
      return;
    }
    if (n === "eval") {
      this.walk(parseItems(args.map((w) => w.text).join(" "), this.vars()), { ...st });
      return;
    }
    if (SHELLS.has(n)) {
      let hasC = false;
      let i = 0;
      while (i < args.length) {
        const t = (args[i] as Word).text;
        if (t === "--") {
          i++;
          break;
        }
        if (t === "-o" || t === "+o") {
          i += 2;
          continue;
        }
        if (/^-[a-zA-Z]+$/.test(t)) {
          if (t.includes("c")) hasC = true;
          i++;
          continue;
        }
        if (t.startsWith("--") || t.startsWith("+")) {
          i++;
          continue;
        }
        break;
      }
      const script = hasC ? args[i] : undefined;
      if (script && !script.dynamic) this.walk(parseItems(script.text, this.vars()), { ...st });
      return;
    }

    switch (n) {
      case "rm":
      case "unlink":
      case "shred":
      case "srm":
      case "trash":
      case "trash-put":
      case "rmdir": {
        const recursive = n !== "rmdir" && n !== "unlink" && flag(args, "-r", "-R", "--recursive");
        for (const t of positionals(args))
          this.del(t, st, recursive || n === "trash" || n === "trash-put");
        return;
      }
      case "mv":
      case "gmv":
        this.copyLike(args, st, true);
        return;
      case "cp":
      case "gcp":
      case "install":
      case "ln":
        this.copyLike(args, st, false, n === "ln" ? new Set(["-S", "--suffix"]) : undefined);
        return;
      case "rsync": {
        const pos = positionals(
          args,
          new Set(["-e", "--rsh", "--exclude", "--include", "--filter", "-f"]),
        );
        const dest = pos.at(-1);
        if (dest && pos.length > 1 && !/^[^/]*:/.test(dest.text)) {
          this.write(dest, st);
          if (
            flag(args, "--delete", "--delete-after", "--delete-before", "--delete-during", "--del")
          ) {
            this.del(dest, st, true);
          }
        }
        return;
      }
      case "dd":
        for (const a of args)
          if (a.text.startsWith("of=")) this.write({ ...a, text: a.text.slice(3) }, st);
        return;
      case "tee":
        for (const t of positionals(args)) this.write(t, st);
        return;
      case "truncate":
      case "touch":
      case "mkdir": {
        const withValue = new Set([
          "-s",
          "--size",
          "-r",
          "--reference",
          "-d",
          "-t",
          "-m",
          "--mode",
        ]);
        for (const t of positionals(args, withValue)) this.write(t, st);
        return;
      }
      case "chmod":
      case "chown":
      case "chgrp":
      case "chflags": {
        const pos = positionals(args);
        for (const t of flag(args, "--reference") ? pos : pos.slice(1)) this.write(t, st);
        return;
      }
      case "sed":
      case "gsed":
        this.inPlace(args, st, "sed");
        return;
      case "perl":
        this.inPlace(args, st, "perl");
        return;
      case "curl": {
        const out = optionValue(args, ["-o"], ["--output"]);
        if (out && out.text !== "-") this.write(out, st);
        const dir = optionValue(args, [], ["--output-dir"]);
        if (dir) this.write(dir, st);
        return;
      }
      case "wget": {
        const out = optionValue(args, ["-O"], ["--output-document"]);
        if (out && out.text !== "-") this.write(out, st);
        const dir = optionValue(args, ["-P"], ["--directory-prefix"]);
        if (dir) this.write(dir, st);
        return;
      }
      case "tar":
      case "gtar":
      case "bsdtar":
        this.tar(args, st);
        return;
      case "unzip": {
        const dir = optionValue(args, ["-d"], []);
        this.write(dir ?? lit(st.cwd ?? "."), st);
        return;
      }
      case "find":
        this.find(args, st, source);
        return;
      case "git":
        this.git(args, st, source);
        return;
      case "gh":
        this.gh(args, st, source);
        return;
      case "docker":
      case "podman":
        this.docker(args, source);
        return;
      default:
        this.packages(n, first, args, st, source);
    }
  }

  afterOptions(args: readonly Word[], withValue: ReadonlySet<string>): Word[] {
    let i = 0;
    while (i < args.length && (args[i] as Word).text.startsWith("-")) {
      if ((args[i] as Word).text === "--") return args.slice(i + 1);
      if (withValue.has((args[i] as Word).text)) i++;
      i++;
    }
    return args.slice(i);
  }

  /** mv, cp, install, ln: the destination is written; for mv the sources go away too. */
  copyLike(args: readonly Word[], st: State, move: boolean, extra?: ReadonlySet<string>) {
    const withValue = new Set([
      "-t",
      "--target-directory",
      "-S",
      "--suffix",
      "-m",
      "--mode",
      "-o",
      "-g",
      ...(extra ?? []),
    ]);
    const target = optionValue(args, ["-t"], ["--target-directory"]);
    const pos = positionals(args, withValue);
    const sources = target ? pos : pos.slice(0, -1);
    const dest =
      target ?? (pos.length > 1 ? pos.at(-1) : pos.length === 1 && !move ? lit(".") : undefined);
    if (move) for (const s of sources) this.del(s, st, true);
    if (!dest) return;
    const destPath = !dest.dynamic && st.cwd !== undefined ? resolve(st.cwd, dest.text) : undefined;
    if (destPath && isDir(destPath) && sources.length > 0) {
      for (const s of sources) {
        this.write(
          { ...dest, text: join(dest.text, basename(s.text)), dynamic: dest.dynamic || s.dynamic },
          st,
        );
      }
    } else this.write(dest, st);
  }

  /** sed -i and perl -i: the files after the script are rewritten. */
  inPlace(args: readonly Word[], st: State, tool: "sed" | "perl") {
    let inPlace = false;
    let scriptGiven = false;
    const files: Word[] = [];
    let first = true;
    for (let i = 0; i < args.length; i++) {
      const a = args[i] as Word;
      const t = a.text;
      if (
        t === "-i" &&
        tool === "sed" &&
        (args[i + 1]?.text === "" || args[i + 1]?.text.startsWith("."))
      ) {
        inPlace = true;
        i++;
        continue;
      }
      if (/^--in-place/.test(t) || /^-[A-Za-z]*i/.test(t)) {
        inPlace = true;
        if (/e$/.test(t) && tool === "perl") {
          scriptGiven = true;
          i++;
        }
        continue;
      }
      if (t === "-e" || t === "-f" || t === "--expression" || t === "--file") {
        scriptGiven = true;
        i++;
        continue;
      }
      if (t.startsWith("-") && t !== "-") continue;
      if (first && !scriptGiven) {
        first = false;
        continue;
      }
      files.push(a);
    }
    if (inPlace) for (const f of files) this.write(f, st);
  }

  tar(args: readonly Word[], st: State) {
    const mode =
      args[0] && !args[0].text.startsWith("-") ? args[0].text : args.map((a) => a.text).join(" ");
    const extract = /x/.test(mode.split(" ")[0] ?? "") || flag(args, "-x", "--extract", "--get");
    const create = /c/.test(mode.split(" ")[0] ?? "") || flag(args, "-c", "--create");
    if (extract) {
      const dir = optionValue(args, ["-C"], ["--directory"]);
      this.write(dir ?? lit(st.cwd ?? "."), st);
    }
    if (create) {
      const file = optionValue(args, ["-f"], ["--file"]);
      if (file && file.text !== "-") this.write(file, st);
    }
  }

  find(args: readonly Word[], st: State, source: string) {
    const starts: Word[] = [];
    let i = 0;
    while (i < args.length && !/^[-(!]/.test((args[i] as Word).text))
      starts.push(args[i++] as Word);
    if (starts.length === 0) starts.push(lit("."));
    const expr = args.slice(i);
    // With a name or type filter, only matching files go: judge the starting directories as
    // places. Without one, everything below them goes.
    const filtered = expr.some((a) =>
      /^-(i?name|i?path|i?regex|type|newer|mtime|size|empty)$/.test(a.text),
    );
    const deleting = expr.some((a) => a.text === "-delete");
    for (let j = 0; j < expr.length; j++) {
      const t = (expr[j] as Word).text;
      if (t === "-exec" || t === "-execdir" || t === "-ok" || t === "-okdir") {
        const end = expr.findIndex((a, k) => k > j && (a.text === ";" || a.text === "+"));
        const sub = expr.slice(j + 1, end < 0 ? expr.length : end);
        const saved = this.location;
        this.location = true;
        for (const s of starts) {
          const replaced = sub.map((w) =>
            w.text.includes("{}") ? { ...s, text: w.text.replace("{}", s.text) } : w,
          );
          this.argv(replaced, st, source);
        }
        this.location = saved;
        j = end < 0 ? expr.length : end;
      }
    }
    if (deleting) {
      for (const s of starts) {
        this.add(targetFindings(this.ctx, s, st.cwd, "delete", !filtered, filtered));
      }
    }
  }

  git(args: readonly Word[], st: State, source: string) {
    let i = 0;
    let cwd = st.cwd;
    while (i < args.length && (args[i] as Word).text.startsWith("-")) {
      const t = (args[i] as Word).text;
      if (t === "-C") {
        const dir = args[i + 1];
        cwd = dir && !dir.dynamic && cwd !== undefined ? resolve(cwd, dir.text) : undefined;
        i += 2;
      } else if (["-c", "--git-dir", "--work-tree", "--namespace", "--config-env"].includes(t))
        i += 2;
      else i++;
    }
    const sub = args[i]?.text;
    const rest = args.slice(i + 1);
    const gst: State = { ...st, cwd };
    if (this.ctx.readOnly && sub !== undefined && !readOnlyGit(sub, rest)) {
      this.add({ id: "read-only", decision: "block", reason: READ_ONLY_REASON, detail: source });
      return;
    }
    const history = (what: string) =>
      this.ask(
        "git-history",
        `This rewrites git history or discards commits (${what}). It cannot always be undone.`,
        source,
      );
    switch (sub) {
      case "push": {
        if (flag(rest, "-n", "--dry-run")) return;
        const pos = positionals(
          rest,
          new Set(["--repo", "-o", "--push-option", "--receive-pack", "--exec"]),
        );
        const force =
          flag(
            rest,
            "-f",
            "--force",
            "--force-with-lease",
            "--force-if-includes",
            "--mirror",
            "--delete",
            "-d",
            "--prune",
          ) || pos.slice(1).some((r) => r.text.startsWith("+") || r.text.startsWith(":"));
        if (force) {
          this.ask(
            "git-force-push",
            "This push can overwrite or delete commits on the remote (a force, mirror, delete or + refspec).",
            source,
          );
        } else {
          this.ask(
            "git-push",
            "git push sends commits to a remote. TapeLoop never pushes without your confirmation, every time.",
            source,
          );
        }
        return;
      }
      case "add":
        this.gitOps.push({ kind: "add", cwd: gst.cwd, args: [...rest] });
        return;
      case "commit":
        if (flag(rest, "--amend")) {
          history("commit --amend replaces the last commit");
          return;
        }
        if (flag(rest, "--dry-run")) return;
        this.gitOps.push({ kind: "commit", cwd: gst.cwd, args: [...rest] });
        this.ask(
          "git-commit",
          "git commit records changes in the project's history. TapeLoop commits only with your yes; the files it would take are listed above.",
          source,
        );
        return;
      case "merge":
      case "cherry-pick":
      case "revert":
      case "am":
      case "pull":
        this.integrate(sub, rest, gst, source);
        return;
      case "rebase":
        if (!flag(rest, "--abort", "--quit", "--show-current-patch"))
          history("rebase rewrites commits");
        return;
      case "reset": {
        if (flag(rest, "--hard", "--soft", "--keep", "--merge")) {
          history("reset moves the branch or discards uncommitted work");
          return;
        }
        const dash = rest.findIndex((a) => a.text === "--");
        const before = (dash < 0 ? rest : rest.slice(0, dash)).filter(
          (a) => !a.text.startsWith("-"),
        );
        // `git reset <commit>` moves the branch; `git reset [<commit>] <paths>` only unstages.
        const only = dash < 0 && before.length === 1 ? before[0] : undefined;
        if (only && only.text !== "HEAD" && !existsInCwd(gst.cwd, only.text)) {
          history(`reset to ${only.text} moves the branch`);
        }
        return;
      }
      case "filter-branch":
      case "filter-repo":
      case "replace":
      case "update-ref":
        history(sub);
        return;
      case "reflog":
        if (rest[0] && ["expire", "delete"].includes(rest[0].text))
          history(`reflog ${rest[0].text}`);
        return;
      case "gc":
        if (flag(rest, "--prune")) history("gc --prune drops unreachable commits");
        return;
      case "branch":
        if (flag(rest, "-D", "-f", "--force", "-M", "-C"))
          history("branch -D, -f or -M can drop commits");
        return;
      case "tag":
        if (flag(rest, "-d", "--delete", "-f", "--force"))
          history("tag -d or -f moves or removes a tag");
        return;
      case "clean":
        if (flag(rest, "-f", "--force") && !flag(rest, "-n", "--dry-run")) {
          this.ask(
            "git-clean",
            "git clean -f deletes untracked files, which git has no copy of.",
            source,
          );
        }
        return;
      case "rm":
        if (!flag(rest, "--cached")) {
          for (const t of positionals(rest)) this.del(t, gst, flag(rest, "-r"));
        }
        return;
      case "mv":
        this.copyLike(rest, gst, true);
        return;
      case "clone": {
        const pos = positionals(
          rest,
          new Set([
            "-b",
            "--branch",
            "--depth",
            "-o",
            "--origin",
            "-c",
            "--config",
            "--reference",
            "-j",
            "--jobs",
            "--filter",
          ]),
        );
        const url = pos[0];
        const dir = pos[1] ?? (url ? lit(basename(url.text).replace(/\.git$/, "")) : undefined);
        if (dir) this.write(dir, gst);
        return;
      }
      case "worktree":
        if (rest[0]?.text === "add") {
          const dir = positionals(rest.slice(1), new Set(["-b", "-B"]))[0];
          if (dir) this.write(dir, gst);
        }
        return;
      case "config": {
        const reading = flag(
          rest,
          "--get",
          "--get-all",
          "--get-regexp",
          "--list",
          "-l",
          "--show-origin",
        );
        if (reading) return;
        if (flag(rest, "--global")) this.write(lit(join(this.ctx.home, ".gitconfig")), gst);
        if (flag(rest, "--system")) this.write(lit("/etc/gitconfig"), gst);
        const file = optionValue(rest, ["-f"], ["--file"]);
        if (file) this.write(file, gst);
        return;
      }
      default:
        return;
    }
  }

  /**
   * merge, cherry-pick, revert, am and pull make commits of changes the agent did not stage with
   * `git add`, so they ask like `git commit` (ADR 0007, Amendments; ADR 0009). The forms that only
   * stage (`--squash`, `--no-commit`, `-n`) are kept so a later commit lists their files; the forms
   * that end or skip an operation, or only move the branch (`--ff-only`), do not ask.
   */
  integrate(sub: IntegrateCommand, rest: readonly Word[], gst: State, source: string) {
    if (flag(rest, "--abort", "--quit", "--skip", "--show-current-patch")) return;
    if (sub === "merge" || sub === "pull") {
      if (flag(rest, "--ff-only")) return;
    }
    const revs = positionals(rest, INTEGRATE_VALUE);
    const staging =
      (sub === "merge" && flag(rest, "--squash", "--no-commit")) ||
      ((sub === "cherry-pick" || sub === "revert") && flag(rest, "-n", "--no-commit"));
    if (staging) {
      this.gitOps.push({ kind: "stage", cwd: gst.cwd, args: revs, sub });
      return;
    }
    const continues = flag(rest, "--continue");
    const m = optionValue(rest, ["-m"], ["--message"]);
    this.gitOps.push({
      kind: "integrate",
      cwd: gst.cwd,
      args: continues ? [] : revs,
      sub,
      ...(continues ? { continues } : {}),
      ...(m && !m.dynamic ? { message: m.text } : {}),
    });
    const what: Record<IntegrateCommand, string> = {
      merge: "git merge commits another branch's changes into this one",
      "cherry-pick": "git cherry-pick commits changes copied from other commits",
      revert: "git revert commits changes that undo other commits",
      am: "git am commits changes from patch files",
      pull: "git pull fetches and merges a remote branch, which can make a merge commit",
    };
    this.ask(
      "git-commit",
      `${continues ? `git ${sub} --continue finishes the ${sub} with a commit` : what[sub]}. TapeLoop commits only with your yes; the files it would take are listed above.`,
      source,
    );
  }

  gh(args: readonly Word[], st: State, source: string) {
    const pos = positionals(
      args,
      new Set([
        "-R",
        "--repo",
        "--hostname",
        "-X",
        "--method",
        "-f",
        "-F",
        "--field",
        "--raw-field",
        "--input",
        "-H",
        "--header",
        "-q",
        "--jq",
        "-t",
        "--template",
        "-D",
        "--dir",
        "-p",
        "--pattern",
        "-n",
        "--name",
        "-b",
        "--branch",
        "-w",
        "--workflow",
        "-j",
        "--job",
        "-L",
        "--limit",
        "-s",
        "--status",
        "-c",
        "--commit",
        "-e",
        "--event",
        "-u",
        "--user",
        "-a",
        "--attempt",
        "--json",
      ]),
    );
    const cmd = pos[0]?.text;
    const sub = pos[1]?.text;
    if (!cmd || cmd === "help" || flag(args, "--help", "-h", "--version")) return;
    if (cmd === "api") {
      this.ghApi(args, pos, source);
      return;
    }
    const READ: Record<string, readonly string[] | "all"> = {
      run: ["list", "view", "watch", "download"],
      workflow: ["list", "view"],
      repo: ["view", "list", "clone"],
      pr: ["list", "view", "status", "diff", "checks", "checkout"],
      issue: ["list", "view", "status"],
      release: ["list", "view", "download"],
      auth: ["status", "token"],
      search: "all",
      browse: "all",
      status: "all",
      version: "all",
      completion: "all",
      secret: ["list"],
      variable: ["list", "get"],
      cache: ["list"],
      label: ["list"],
      gist: ["list", "view", "clone"],
      extension: ["list", "search", "browse"],
      ruleset: ["list", "view", "check"],
      org: ["list"],
      alias: ["list"],
      config: ["get", "list"],
      attestation: ["verify", "download"],
    };
    const read = READ[cmd];
    if (read === "all" || (read && sub && read.includes(sub))) {
      // Local writes of the read-only commands that download.
      if ((cmd === "run" || cmd === "release") && sub === "download") {
        this.write(optionValue(args, ["-D"], ["--dir"]) ?? lit(st.cwd ?? "."), st);
      }
      if ((cmd === "repo" || cmd === "gist") && sub === "clone") {
        const dir = pos[3] ?? pos[2];
        if (pos[3] || pos[2]) this.write(dir ?? lit("."), st);
      }
      return;
    }
    this.ask(
      "gh-write",
      `gh ${[cmd, sub].filter(Boolean).join(" ")} can change GitHub or your gh setup. TapeLoop's own CI tools ask before each such change; the agent's shell does too.`,
      source,
    );
  }

  ghApi(args: readonly Word[], pos: readonly Word[], source: string) {
    const method = optionValue(args, ["-X"], ["--method"])?.text.toUpperCase();
    const fieldOpts = new Set(["-f", "-F", "--field", "--raw-field"]);
    const fields: string[] = [];
    let input = false;
    for (let i = 0; i < args.length; i++) {
      const t = (args[i] as Word).text;
      if (fieldOpts.has(t)) fields.push(args[i + 1]?.text ?? "");
      else if (/^--(raw-)?field=/.test(t)) fields.push(t.slice(t.indexOf("=") + 1));
      else if (/^-[fF]./.test(t)) fields.push(t.slice(2));
      else if (t === "--input" || t.startsWith("--input=")) input = true;
    }
    const endpoint = pos[1]?.text ?? "";
    let writes: boolean;
    if (method) writes = method !== "GET" && method !== "HEAD";
    else if (endpoint === "graphql") writes = input || fields.some((f) => /\bmutation\b/.test(f));
    else writes = fields.length > 0 || input;
    if (writes) {
      this.ask(
        "gh-write",
        `gh api ${endpoint} with ${method ? `method ${method}` : "fields"} writes to GitHub (gh sends fields as a POST unless the method is GET).`,
        source,
      );
    }
  }

  docker(args: readonly Word[], source: string) {
    const pos = positionals(
      args,
      new Set(["-H", "--host", "--context", "-c", "--config", "-l", "--log-level"]),
    );
    const [a, b] = [pos[0]?.text, pos[1]?.text];
    const deleting =
      a === "rmi" ||
      ((a === "system" ||
        a === "image" ||
        a === "container" ||
        a === "volume" ||
        a === "builder" ||
        a === "network" ||
        a === "buildx") &&
        (b === "prune" || b === "rm")) ||
      (a === "image" && b === "remove") ||
      (a === "volume" && b === "remove");
    if (deleting) {
      this.ask(
        "docker-delete",
        "This deletes Docker images, containers, volumes or build cache, possibly ones TapeLoop did not create. tapeloop doctor lists TapeLoop's own images and the command to remove them.",
        source,
      );
    }
  }

  packages(n: string, first: Word, args: readonly Word[], st: State, source: string) {
    const sub = positionals(args)[0]?.text ?? "";
    const install = (what: string) =>
      this.ask(
        "package-install",
        `This installs or removes software outside the project (${what}). TapeLoop never installs chip tools; tapeloop doctor shows the commands for the user.`,
        source,
      );
    const insideVenv = (dir: string | undefined) =>
      dir !== undefined &&
      targetFindings(this.ctx, lit(dir), st.cwd, "write").length === 0 &&
      !dir.startsWith("/usr") &&
      !dir.startsWith("/opt");
    const pipBin = (word: Word) =>
      (word.text.includes("/") || word.text.includes("\\")) && !word.dynamic && st.cwd !== undefined
        ? dirname(dirname(resolve(st.cwd, word.text)))
        : st.venv;
    switch (n) {
      case "brew":
        if (
          [
            "install",
            "uninstall",
            "remove",
            "rm",
            "upgrade",
            "reinstall",
            "tap",
            "untap",
            "link",
            "unlink",
            "cleanup",
            "autoremove",
          ].includes(sub)
        ) {
          install(`brew ${sub}`);
        }
        return;
      case "apt":
      case "apt-get":
      case "dnf":
      case "yum":
      case "zypper":
      case "pacman":
      case "apk":
      case "port":
      case "snap":
        if (
          /^(install|remove|purge|upgrade|dist-upgrade|full-upgrade|autoremove|add|del|erase|reinstall|-S\w*|-R\w*|-U\w*)$/.test(
            sub,
          ) ||
          flag(args, "-S", "-R", "-U")
        ) {
          install(`${n} ${sub}`);
        }
        return;
      case "pip":
      case "pip3":
        if (["install", "uninstall"].includes(sub)) {
          const target = optionValue(args, ["-t"], ["--target", "--prefix", "--root"]);
          if (flag(args, "--user", "--break-system-packages")) install(`${n} ${sub} --user`);
          else if (target) this.write(target, st);
          else if (!insideVenv(pipBin(first)))
            install(
              `${n} ${sub} outside a virtual environment in the project or TapeLoop's tool directory`,
            );
        }
        return;
      case "python":
      case "python3":
      case "python3.11":
      case "python3.12": {
        const m = args.findIndex((a) => a.text === "-m");
        const mod = m >= 0 ? args[m + 1]?.text : undefined;
        if (mod === "pip" || mod === "ensurepip") {
          const rest = args.slice(m + 2);
          const s = positionals(rest)[0]?.text;
          if (s === "install" || s === "uninstall") {
            const target = optionValue(rest, ["-t"], ["--target", "--prefix", "--root"]);
            if (flag(rest, "--user", "--break-system-packages")) install(`pip ${s} --user`);
            else if (target) this.write(target, st);
            else if (!insideVenv(pipBin(first)))
              install(
                `pip ${s} outside a virtual environment in the project or TapeLoop's tool directory`,
              );
          }
        }
        if (mod === "venv") {
          const dir = positionals(args.slice(m + 2))[0];
          if (dir) this.write(dir, st);
        }
        return;
      }
      case "npm":
      case "pnpm":
      case "yarn":
      case "bun":
        if (flag(args, "-g", "--global") || (n === "yarn" && sub === "global"))
          install(`${n} global`);
        return;
      case "pipx":
      case "cargo":
      case "gem":
      case "go":
        if (["install", "uninstall", "reinstall", "inject"].includes(sub)) install(`${n} ${sub}`);
        return;
      case "uv":
        if (
          (sub === "tool" && ["install", "uninstall"].includes(positionals(args)[1]?.text ?? "")) ||
          (sub === "pip" && flag(args, "--system"))
        ) {
          install(`uv ${sub}`);
        }
        return;
      default:
        return;
    }
  }
}

function existsInCwd(cwd: string | undefined, path: string): boolean {
  if (cwd === undefined) return false;
  try {
    return existsSync(resolve(cwd, path));
  } catch {
    return false;
  }
}

/** Everything the guard finds in a shell command run in `cwd`. */
export function analyzeCommand(script: string, ctx: GuardContext, cwd: string): Finding[] {
  return analyzeCommandDetailed(script, ctx, cwd).findings;
}

/** The findings, and the `git add` and `git commit` commands in the order the script runs them. */
export function analyzeCommandDetailed(
  script: string,
  ctx: GuardContext,
  cwd: string,
): { findings: Finding[]; gitOps: GitOp[] } {
  const a = new Analyzer(ctx, script);
  if (ctx.secret) a.add(secretScriptFindings(script));
  a.walk(parseItems(script, { HOME: ctx.home }), { cwd });
  return { findings: a.findings, gitOps: a.gitOps };
}
