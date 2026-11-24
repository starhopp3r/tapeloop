/**
 * What a `git commit` in the agent's shell command would take, for the guard's git-commit dialog
 * (docs/security.md, ADR 0007 Amendments). The guard asks before every commit and shows this list,
 * so the user sees one confirmation with the files, not a question from the skill and another from
 * the guard.
 *
 * The list is read from git before the command runs: the files already staged, the files each
 * `git add` earlier in the same command would stage (`git add --dry-run`), the tracked changes
 * `commit -a` takes, or only the paths a commit names. Like the rest of the guard it is a safety
 * net: a computed argument or an interactive add makes the list incomplete, and the dialog says so.
 */
import { execFileSync } from "node:child_process";
import type { GitOp, IntegrateCommand } from "./commands.js";
import type { Word } from "./shell.js";

/** Runs git in a directory and returns its output, or undefined when it fails. */
export type GitRunner = (cwd: string, args: string[]) => string | undefined;

export const runGit: GitRunner = (cwd, args) => {
  try {
    return execFileSync("git", ["-C", cwd, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 10_000,
    });
  } catch {
    return undefined;
  }
};

export interface CommitPreview {
  /** Whether git could be read; when false, `files` is empty because nothing is known. */
  read: boolean;
  /** One line per file: a status letter (A, M, D, R…) and the path. */
  files: string[];
  /** The commit message, when the command gives one. */
  message?: string;
  /** Why the list may be incomplete or empty. */
  notes: string[];
}

/** `git commit` options that take a value, so their value is not read as a path. */
const COMMIT_VALUE = new Set([
  "-m",
  "--message",
  "-F",
  "--file",
  "-C",
  "--reuse-message",
  "-c",
  "--reedit-message",
  "--author",
  "--date",
  "-t",
  "--template",
  "--fixup",
  "--squash",
  "--trailer",
  "--cleanup",
  "--pathspec-from-file",
]);

const ADD_INTERACTIVE = new Set(["-p", "--patch", "-i", "--interactive", "-e", "--edit"]);

function nameStatus(out: string | undefined): Map<string, string> {
  const files = new Map<string, string>();
  for (const line of (out ?? "").split("\n")) {
    if (!line.trim()) continue;
    const parts = line.split("\t");
    const status = (parts[0] ?? "").charAt(0);
    const path = parts[parts.length - 1] as string;
    files.set(path, status);
  }
  return files;
}

/** Splits commit arguments into options and paths; `--` ends options. */
function commitArgs(args: readonly Word[]): {
  paths: Word[];
  all: boolean;
  include: boolean;
  message?: string;
  messageFile?: string;
} {
  const paths: Word[] = [];
  const messages: string[] = [];
  let messageFile: string | undefined;
  let all = false;
  let include = false;
  let opts = true;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as Word;
    const t = a.text;
    if (opts && t === "--") {
      opts = false;
      continue;
    }
    if (opts && t.startsWith("--")) {
      const [key, value] = t.split(/=(.*)/s, 2) as [string, string | undefined];
      if (key === "--all") all = true;
      else if (key === "--include") include = true;
      if (COMMIT_VALUE.has(key)) {
        const v = value ?? args[++i]?.text;
        if (key === "--message" && v !== undefined) messages.push(v);
        if (key === "--file" && v !== undefined) messageFile = v;
      }
      continue;
    }
    if (opts && t.startsWith("-") && t !== "-") {
      // A cluster such as -am "msg" or -qm x: the value goes to the last letter that takes one.
      const letters = t.slice(1);
      for (let k = 0; k < letters.length; k++) {
        const c = letters[k] as string;
        if (c === "a") all = true;
        else if (c === "i") include = true;
        if (COMMIT_VALUE.has(`-${c}`)) {
          const rest = letters.slice(k + 1);
          const v = rest !== "" ? rest : args[++i]?.text;
          if (c === "m" && v !== undefined) messages.push(v);
          if (c === "F" && v !== undefined) messageFile = v;
          break;
        }
      }
      continue;
    }
    paths.push(a);
  }
  return {
    paths,
    all,
    include,
    ...(messages.length > 0 ? { message: messages.join("\n\n") } : {}),
    ...(messageFile !== undefined ? { messageFile } : {}),
  };
}

const INVERT: Record<string, string> = { A: "D", D: "A" };

/**
 * The files the changes of `revs` touch, as `merge`, `cherry-pick` or `revert` would apply them:
 * a merge brings what each branch changed since it left HEAD (`HEAD...<rev>`); a cherry-pick each
 * commit's own changes (or a range's); a revert the same, added and deleted swapped.
 */
function incomingFiles(
  run: GitRunner,
  cwd: string,
  sub: IntegrateCommand,
  revs: readonly Word[],
): { files: Map<string, string>; notes: string[] } {
  const files = new Map<string, string>();
  const notes: string[] = [];
  if (sub === "am" || sub === "pull") {
    notes.push(
      sub === "pull"
        ? "A pull fetches first, so the guard cannot list what it brings in before it runs."
        : "git am reads patch files the guard does not parse, so it cannot list their files.",
    );
    return { files, notes };
  }
  if (revs.length === 0) {
    notes.push(`No revision is named, so the guard cannot list what git ${sub} takes.`);
    return { files, notes };
  }
  for (const rev of revs) {
    if (rev.dynamic) {
      notes.push(`${rev.text} is computed when the command runs; the list may be incomplete.`);
      continue;
    }
    const out =
      sub === "merge"
        ? run(cwd, ["diff", "--name-status", `HEAD...${rev.text}`])
        : rev.text.includes("..")
          ? run(cwd, ["log", "--name-status", "--format=", rev.text])
          : run(cwd, ["log", "-1", "--name-status", "--format=", rev.text]);
    if (out === undefined) {
      notes.push(`git cannot read ${rev.text}; its files are left out.`);
      continue;
    }
    for (const [p, st] of nameStatus(out)) files.set(p, sub === "revert" ? (INVERT[st] ?? st) : st);
  }
  return { files, notes };
}

/** The preview for a merge, cherry-pick, revert, am or pull that commits by itself. */
function integratePreview(op: GitOp, notes: string[], run: GitRunner): CommitPreview {
  const cwd = op.cwd;
  const sub = op.sub ?? "merge";
  if (cwd === undefined) {
    return {
      read: false,
      files: [],
      notes: [...notes, "The guard cannot tell which directory this runs in."],
    };
  }
  let files: Map<string, string>;
  if (op.continues) {
    const staged = run(cwd, ["diff", "--cached", "--name-status"]);
    if (staged === undefined) {
      return {
        read: false,
        files: [],
        notes: [...notes, `${cwd} is not a git repository the guard can read.`],
      };
    }
    files = nameStatus(staged);
  } else {
    const got = incomingFiles(run, cwd, sub, op.args);
    files = got.files;
    notes.push(...got.notes);
    if (sub === "am" || sub === "pull") return { read: false, files: [], notes };
  }
  if (op.message === undefined) notes.push(`git writes the ${sub} commit's message.`);
  if (sub === "merge" && !op.continues)
    notes.push("If the branch can fast-forward, git moves to its commits instead of committing.");
  return {
    read: true,
    files: [...files.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([p, s]) => `${s} ${p}`),
    ...(op.message !== undefined ? { message: op.message } : {}),
    notes,
  };
}

/**
 * The files the first commit among `ops` would take: a `git commit`, given the `git add` and
 * staging merges that run before it in the same script, or a merge, cherry-pick, revert, am or
 * pull that commits by itself.
 */
export function commitPreview(ops: readonly GitOp[], run: GitRunner = runGit): CommitPreview {
  const notes: string[] = [];
  const at = ops.findIndex((o) => o.kind === "commit" || o.kind === "integrate");
  const commit = ops[at];
  if (!commit) return { read: false, files: [], notes };
  const later = ops
    .slice(at + 1)
    .filter((o) => o.kind === "commit" || o.kind === "integrate").length;
  if (later > 0)
    notes.push(`This command makes ${later + 1} commits; the list is for the first one.`);
  if (commit.kind === "integrate") return integratePreview(commit, notes, run);
  const cwd = commit.cwd;
  if (cwd === undefined) {
    return {
      read: false,
      files: [],
      notes: [...notes, "The guard cannot tell which directory this commit runs in."],
    };
  }
  const parsed = commitArgs(commit.args);
  const message =
    parsed.message ??
    (parsed.messageFile !== undefined ? `(read from ${parsed.messageFile})` : undefined);
  if (message === undefined) notes.push("No message is given, so git would open an editor.");
  if (commit.args.some((w) => w.dynamic) || parsed.paths.some((w) => w.glob)) {
    notes.push("Part of the command is computed when it runs; the list may be incomplete.");
  }

  const staged = run(cwd, ["diff", "--cached", "--name-status"]);
  if (staged === undefined) {
    return {
      read: false,
      files: [],
      ...(message !== undefined ? { message } : {}),
      notes: [...notes, `${cwd} is not a git repository the guard can read.`],
    };
  }
  const files = nameStatus(staged);

  // Files each earlier `git add` in the same directory would stage, and each staging merge,
  // cherry-pick or revert (`merge --squash b && git commit` lists b's files).
  for (const add of ops.slice(0, at)) {
    if (add.kind === "stage" && add.cwd === cwd) {
      const got = incomingFiles(run, cwd, add.sub ?? "merge", add.args);
      for (const [p, st] of got.files) files.set(p, st);
      notes.push(...got.notes);
      continue;
    }
    if (add.kind !== "add" || add.cwd !== cwd) continue;
    if (add.args.some((w) => ADD_INTERACTIVE.has(w.text))) {
      notes.push("An interactive git add stages parts of files the guard cannot predict.");
      continue;
    }
    if (add.args.some((w) => w.dynamic)) {
      notes.push("A git add argument is computed when it runs; the list may be incomplete.");
      continue;
    }
    const dry = run(cwd, ["add", "--dry-run", ...add.args.map((w) => w.text)]);
    if (dry === undefined) {
      notes.push("A git add in this command would fail; the list leaves it out.");
      continue;
    }
    const added: string[] = [];
    for (const line of dry.split("\n")) {
      const m = /^(add|remove) '(.*)'$/.exec(line.trim());
      if (!m) continue;
      if (m[1] === "remove") files.set(m[2] as string, "D");
      else added.push(m[2] as string);
    }
    if (added.length > 0) {
      const known = nameStatus(run(cwd, ["diff", "HEAD", "--name-status", "--", ...added]));
      for (const p of added) files.set(p, known.get(p) ?? files.get(p) ?? "A");
    }
  }

  if (parsed.all) {
    for (const [p, s] of nameStatus(run(cwd, ["diff", "--name-status"]))) files.set(p, s);
  }
  let result = files;
  if (parsed.paths.length > 0) {
    // `git commit <paths>` takes the changes under those paths, staged or not; with --include it
    // adds them to what is staged, otherwise (--only, the default) it takes only them.
    const named = nameStatus(
      run(cwd, ["diff", "HEAD", "--name-status", "--", ...parsed.paths.map((w) => w.text)]),
    );
    for (const p of parsed.paths) {
      if (!named.has(p.text) && files.has(p.text)) named.set(p.text, files.get(p.text) as string);
    }
    result = parsed.include ? new Map([...files, ...named]) : named;
  }
  if (result.size === 0) notes.push("git reports nothing to commit.");
  return {
    read: true,
    files: [...result.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([p, s]) => `${s} ${p}`),
    ...(message !== undefined ? { message } : {}),
    notes,
  };
}

/** The preview as dialog lines: the files, the message and any notes. */
export function commitPreviewLines(preview: CommitPreview, limit = 40): string[] {
  const shown = preview.files.slice(0, limit);
  const lines = preview.read
    ? [`Files to be committed (${preview.files.length}):`, ...shown.map((f) => `  ${f}`)]
    : ["Files to be committed: the guard could not read them from git."];
  if (preview.files.length > shown.length)
    lines.push(`  …and ${preview.files.length - shown.length} more`);
  if (preview.message !== undefined) {
    const first = preview.message.split("\n")[0] as string;
    lines.push(`Message: ${first}${preview.message.includes("\n") ? " …" : ""}`);
  }
  for (const n of preview.notes) lines.push(`Note: ${n}`);
  return lines;
}
