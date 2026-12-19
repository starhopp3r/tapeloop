// The guard: a safety net against the model's mistakes, not a security boundary (docs/security.md).
//
// - Protected paths and evidence: edits with the edit and write tools, and the writes and deletes
//   the guard can read in a shell command, are checked against the template's protected rules
//   (data/templates.json) and TapeLoop's evidence files. Rules block outright or ask.
// - The command gate: the agent's shell commands are asked about before commits (the dialog lists
//   the files the commit would take), pushes, history rewrites, gh writes, sudo, package installs,
//   Docker deletions, and writes or deletes outside the project.
// - Without a UI (print and JSON modes) every ask is blocked, unless the run names it with
//   --tapeloop-allow.
// - The Firecrawl key file (~/.tapeloop/secrets/firecrawl-api-key, ADR 0014, Amendments,
//   2026-11-29): blocked outright for the read, edit and write tools, for shell commands that name
//   it, its directory, or a tree that holds it (shared guard/secret.ts), and for any other tool's
//   input; the key is cut from every tool's output in the forms keyForms knows.
// - Tamper detection: a shell command that changes .tapeloop/state.json is undone and reported.
// - Child environment: the agent's shell gets the user's own PI_SKIP_VERSION_CHECK.
// - After an edit to src/ or info.yaml, the project model's invariants are reported to the model.
// - The domain prompt (prompt.ts) and the evidence check on claims (claims.ts).
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import {
  createBashToolDefinition,
  type ExtensionAPI,
  type ExtensionContext,
  type ToolCallEventResult,
} from "@earendil-works/pi-coding-agent";
import {
  type AllowList,
  absolutePath,
  analyzeCommandDetailed,
  applyEdits,
  childEnv,
  commitPreview,
  commitPreviewLines,
  compileRules,
  defaultScratchDirs,
  detectProject,
  envKey,
  type Finding,
  fileChangeFindings,
  type GuardContext,
  holdsSecret,
  isSecretPath,
  KEY_ENV,
  launchEnvRecorded,
  liveNow,
  loadTemplates,
  mentionsKeyLocation,
  parseAllowList,
  parseInfoYaml,
  projectInvariants,
  resolveKey,
  SECRET_ENV_VARS,
  SECRET_REASON,
  type SecretPaths,
  secretInToolInput,
  secretPaths,
  type Template,
  templateLive,
  templateShuttleFacts,
  toolDirs,
  toolPath,
  writeFileAtomic,
} from "@tapeloop/shared";
import {
  PROJECT_CHANGED,
  type ProjectChangedEvent,
  type ProjectModel,
  projectModel,
} from "../core/project.ts";
import { confirmDialog, selectDialog } from "../ui/dialogs.ts";
import { flowView } from "../ui/flow.ts";
import { correctClaims, findClaims } from "./claims.ts";
import { FIXED_SECTION, fixedPrompt, PROJECT_SECTION, projectPrompt } from "./prompt.ts";

export const ALLOW_FLAG = "tapeloop-allow";

/**
 * Gates whose dialog offers a third choice, to allow that kind of action for the rest of the
 * current run (ADR 0007, Amendments). Never pushes, visibility changes or anything else.
 */
export const RUN_SCOPED_GATES: Readonly<Record<string, string>> = {
  "git-commit": "Allow commits for the rest of this run",
  "gh-write": "Allow GitHub writes for the rest of this run",
};
export const DIALOG_TITLE = "TapeLoop guard: allow this?";

/** A command that may change a repository's visibility: never allowed for the rest of a run. */
export function changesVisibility(command: string): boolean {
  return /--visibility\b|\b(visibility|private)=/.test(command);
}
export const EVIDENCE_MESSAGE = "tapeloop-evidence";

export interface GuardDeps {
  templates?: readonly Template[];
  home?: string;
  /** Directories outside the project where writing is allowed: ~/.tapeloop/toolchain. */
  managedDirs?: string[];
  scratchDirs?: string[];
  model?: ProjectModel;
  /** The sub-agent role this process runs as (TAPELOOP_SUBAGENT, ADR 0009); undefined for a session. */
  subagent?: string | undefined;
  /**
   * In a sub-agent, the absolute path of the one log directory its parent made for this run
   * (TAPELOOP_SUBAGENT_LOG_DIR): the parent writes there while the sub-agent's commands run.
   */
  subagentLogDir?: string | undefined;
  /** The Firecrawl key, when one is set (ADR 0014); read from the environment or key file by default. */
  firecrawlKey?: () => string | undefined;
  /**
   * Whether FIRECRAWL_API_KEY was in this process's environment when it started, so commands that
   * print environments are blocked too. Default: whether the launcher took a key from it.
   */
  envKey?: boolean;
}

/** What replaces the Firecrawl key wherever it would reach the model. */
export const KEY_REDACTED = "[the Firecrawl key, removed by TapeLoop]";

/**
 * The forms of the key the output check removes: the key itself, its base64 at each of the three
 * alignments it can have in a longer text, reversed, and in hexadecimal. Any other encoding gets
 * through (docs/security.md).
 */
export function keyForms(key: string): string[] {
  const bytes = Buffer.from(key, "utf8");
  const out = new Set<string>([key, [...key].reverse().join("")]);
  for (let s = 0; s < 3; s++) {
    const n = Math.floor((bytes.length - s) / 3) * 3;
    const b64 = bytes.subarray(s, s + n).toString("base64");
    if (b64.length >= 12) out.add(b64);
  }
  const hex = bytes.toString("hex");
  out.add(hex);
  out.add(hex.toUpperCase());
  return [...out].sort((a, b) => b.length - a.length);
}

/** Pi's tools that search a directory tree's contents; their `path` may not hold the key file. */
const TREE_TOOLS: Readonly<Record<string, readonly string[]>> = { grep: ["path"] };

/** Roles that may change files in their working copy; every other role is read-only (ADR 0009). */
export const EDITING_ROLES: ReadonlySet<string> = new Set(["implementer"]);

/**
 * What a sub-agent may never run: only the parent hardens, renders, reads CI, records the project's
 * shuttle choice, names the pins or starts sub-agents.
 */
export function subagentBlockedTool(name: string): boolean {
  return (
    [
      "tt_harden",
      "tt_gl_test",
      "tt_synth",
      "tt_render",
      "tt_view",
      "tt_shuttle_choice",
      "tt_pins",
      "tt_research",
      "tt_prior_harden",
      "subagent",
    ].includes(name) || name.startsWith("tt_ci_")
  );
}

/** The one action a parent may grant a sub-agent: commits in its own working copy. */
export const SUBAGENT_GRANTS: ReadonlySet<string> = new Set(["git-commit"]);

const WORKTREES = `${sep}.tapeloop${sep}worktrees${sep}`;

interface Snapshot {
  root: string;
  state?: string;
  evidence: string;
  design?: string;
  writes: number;
  toolsRunning: number;
}

const STATE = join(".tapeloop", "state.json");

function readText(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

const EVIDENCE_DIRS = [join(".tapeloop", "runs"), join(".tapeloop", "ci")];

/** The path with symbolic links resolved, or the path itself when it does not exist yet. */
function realPath(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
}

/**
 * Names, sizes and times of every file under the given directories. `skipDir` leaves out one
 * directory by its absolute path: in a sub-agent, the run's log directory that the parent TapeLoop
 * process keeps appending to while the sub-agent's own commands run (ADR 0009).
 */
function listing(root: string, dirs: string[], skipDir?: string): string {
  const out: string[] = [];
  const walk = (dir: string) => {
    let entries: import("node:fs").Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        if (skipDir === undefined || realPath(p) !== skipDir) walk(p);
      } else {
        try {
          const st = statSync(p);
          out.push(`${relative(root, p)}:${st.size}:${st.mtimeMs}`);
        } catch {
          // Gone meanwhile.
        }
      }
    }
  };
  for (const d of dirs) walk(join(root, d));
  return out.sort().join("\n");
}

/** A digest of info.yaml and src/, to notice a shell command that changed the design. */
function designDigest(root: string): string {
  const h = createHash("sha256");
  h.update(readText(join(root, "info.yaml")) ?? "");
  const walk = (dir: string) => {
    let entries: import("node:fs").Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
        a.name.localeCompare(b.name),
      );
    } catch {
      return;
    }
    for (const e of entries) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else {
        h.update(p);
        h.update(readText(p) ?? "");
      }
    }
  };
  walk(join(root, "src"));
  return h.digest("hex");
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((c) =>
      c && typeof c === "object" && (c as { type?: string }).type === "text"
        ? String((c as { text?: unknown }).text ?? "")
        : "",
    )
    .join("\n");
}

const SECRET_ID_LABEL = "secret";

/** Whether two paths are the same file: by their resolved paths, or device and inode. */
function sameFile(a: string, b: string): boolean {
  if (realPath(a).toLowerCase() === realPath(b).toLowerCase()) return true;
  try {
    const x = statSync(a);
    const y = statSync(b);
    return x.dev === y.dev && x.ino === y.ino;
  } catch {
    return false;
  }
}

export function createGuard(pi: ExtensionAPI, deps: GuardDeps = {}) {
  const home = deps.home ?? homedir();
  const managedDirs = deps.managedDirs ?? [toolDirs(home).tools];
  const secrets: SecretPaths = secretPaths(
    home,
    deps.envKey ?? (envKey() !== undefined || Boolean(process.env[KEY_ENV])),
  );
  const firecrawlKey =
    deps.firecrawlKey ??
    (() => {
      const k = resolveKey(process.env, home)?.key;
      return k && k.length >= 8 ? k : undefined;
    });
  const scratchDirs = deps.scratchDirs ?? defaultScratchDirs();
  let templates = deps.templates;
  const registry = () => {
    templates ??= loadTemplates();
    return templates;
  };
  const model = deps.model ?? projectModel(pi.events);
  const subagent = "subagent" in deps ? deps.subagent : process.env.TAPELOOP_SUBAGENT || undefined;
  const readOnly = subagent !== undefined && !EDITING_ROLES.has(subagent);
  // A sub-agent's parent writes this run's event logs in one directory while the sub-agent's
  // commands run; in that sub-agent, and only for that exact directory, a change is not evidence.
  const logDir =
    "subagentLogDir" in deps
      ? deps.subagentLogDir
      : process.env.TAPELOOP_SUBAGENT_LOG_DIR || undefined;
  // The parent passes an absolute path (agents/run.ts); a relative one would mean nothing here.
  const skipParentLogs =
    subagent !== undefined && logDir && isAbsolute(logDir) ? realPath(logDir) : undefined;
  let allow: AllowList | undefined;
  // Kinds of action the user allowed for the rest of the current run; cleared when a run starts
  // and when it settles.
  const runAllowed = new Set<string>();
  /**
   * Projects whose missing pin names were already reported this session: planned-later pins are
   * said once, not after every edit (ADR 0003, Amendments, 2026-11-27).
   */
  const pinsSaid = new Set<string>();
  const pending = new Map<string, Snapshot>();
  const evidenceWrites = new Map<string, number>();
  let toolsRunning = 0;
  let lastReply = "";
  let checkedReply = "";
  const sessionNotes: string[] = [];

  pi.registerFlag(ALLOW_FLAG, {
    description:
      "Comma-separated guard actions this run may take without asking, for print and JSON modes, e.g. git-push. See docs/security.md.",
    type: "string",
  });

  const allowList = (): AllowList => {
    if (!allow) {
      const value = pi.getFlag(ALLOW_FLAG);
      allow = parseAllowList(typeof value === "string" ? value : undefined, registry());
    }
    return allow;
  };

  pi.events.on(PROJECT_CHANGED, (data) => {
    const e = data as ProjectChangedEvent;
    if (e.reason === "recorded") evidenceWrites.set(e.root, (evidenceWrites.get(e.root) ?? 0) + 1);
  });

  /** The guard's view of the working directory: project root, rules and allowed places. */
  function contextFor(cwd: string): {
    gctx: GuardContext;
    inProject: boolean;
    template?: Template;
    top?: string;
  } {
    const identity = detectProject(cwd, registry());
    const inProject = identity.isTinyTapeout;
    let top: string | undefined;
    if (inProject) {
      const info = readText(join(identity.root, "info.yaml"));
      top = info ? parseInfoYaml(info).info?.project.topModule : undefined;
    }
    // Outside a project the working directory stands in for it, except the home directory or the
    // file system root, which would make everything "inside".
    const root = inProject ? identity.root : cwd;
    const tooBroad =
      !inProject &&
      (absolutePath(root) === absolutePath(home) ||
        absolutePath(home).startsWith(absolutePath(root) + sep) ||
        absolutePath(root) === sep);
    const gctx: GuardContext = {
      projectRoot: tooBroad ? join(home, ".tapeloop", "no-project") : root,
      home,
      managedDirs,
      scratchDirs,
      rules: compileRules(inProject ? identity.template : undefined, top),
      ...(readOnly ? { readOnly } : {}),
      ...(subagent === "researcher" ? { noFetch: true } : {}),
      secret: secrets,
    };
    // A sub-agent in a working copy under <main>/.tapeloop/worktrees/ changes nothing in <main>.
    const at = subagent !== undefined ? root.indexOf(WORKTREES) : -1;
    if (at > 0) {
      const mainRoot = root.slice(0, at);
      const main = detectProject(mainRoot, registry());
      const info = main.isTinyTapeout ? readText(join(main.root, "info.yaml")) : undefined;
      const mainTop = info ? parseInfoYaml(info).info?.project.topModule : undefined;
      gctx.mainProject = {
        root: mainRoot,
        rules: compileRules(main.isTinyTapeout ? main.template : undefined, mainTop),
      };
    }
    return {
      gctx,
      inProject,
      ...(identity.template ? { template: identity.template } : {}),
      ...(top ? { top } : {}),
    };
  }

  const line = (f: Finding) => `- [${f.id}] ${f.reason} (${f.detail})`;

  async function gate(
    findings: Finding[],
    ctx: ExtensionContext,
    subject: string,
    details: readonly string[] = [],
  ): Promise<ToolCallEventResult | undefined> {
    if (findings.length === 0) return undefined;
    const blocks = findings.filter((f) => f.decision === "block");
    if (blocks.length > 0) {
      const reason = ["TapeLoop guard blocked this.", ...blocks.map(line)].join("\n");
      if (ctx.hasUI)
        ctx.ui.notify(
          `Guard blocked: ${blocks.map((b) => `${b.id} (${b.detail})`).join(", ")}`,
          "warning",
        );
      return { block: true, reason };
    }
    const ids = [...new Set(findings.map((f) => f.id))];
    const list = allowList();
    // A sub-agent may be granted commits in its working copy and nothing else (ADR 0009).
    const granted = (id: string) =>
      list.ids.has(id) && (subagent === undefined || (!readOnly && SUBAGENT_GRANTS.has(id)));
    if (ids.every(granted)) {
      const note = `tapeloop guard: allowed by --${ALLOW_FLAG} (${ids.join(", ")}): ${subject}`;
      if (ctx.hasUI) ctx.ui.notify(note, "info");
      else process.stderr.write(`${note}\n`);
      return undefined;
    }
    const visibility = changesVisibility(subject);
    if (!visibility && ids.every((id) => runAllowed.has(id))) {
      ctx.ui.notify(
        `Guard: allowed for the rest of this run (${ids.join(", ")}): ${subject}`,
        "info",
      );
      return undefined;
    }
    if (!ctx.hasUI) {
      const extra =
        list.errors.length > 0
          ? [`The --${ALLOW_FLAG} value was refused: ${list.errors.join(" ")}`]
          : [];
      return {
        block: true,
        reason: [
          `TapeLoop guard blocked this: it needs the user's confirmation, and this run (${ctx.mode} mode) has no one to ask.`,
          ...findings.map(line),
          ...details,
          ...extra,
          `To permit it in an automated run, start TapeLoop with --${ALLOW_FLAG} ${ids.join(",")}.`,
        ].join("\n"),
      };
    }
    const body = [
      subject,
      "",
      ...(details.length > 0 ? [...details, ""] : []),
      ...findings.map((f) => `• ${f.reason} (${f.detail}) [${f.id}]`),
      "",
      "The agent proposed this. The guard is a safety net, not a security boundary.",
    ].join("\n");
    // One kind of action that may be allowed for the rest of the run: three choices.
    const scoped = ids.length === 1 && !visibility ? RUN_SCOPED_GATES[ids[0] as string] : undefined;
    // The turn's abort signal closes the dialog when the run is aborted (Esc, or TapeLoop exiting
    // on a signal), which then blocks the action; without it a pending dialog held the exit.
    const opts = ctx.signal ? { signal: ctx.signal } : undefined;
    if (scoped !== undefined && (ctx.mode === "tui" || ctx.mode === "rpc")) {
      const choice = await selectDialog(
        ctx,
        `${DIALOG_TITLE}\n\n${body}`,
        ["Allow", scoped, "Block"],
        opts,
      );
      if (choice === scoped) runAllowed.add(ids[0] as string);
      if (choice === "Allow" || choice === scoped) return undefined;
    } else if (await confirmDialog(ctx, DIALOG_TITLE, body, opts)) {
      return undefined;
    }
    return {
      block: true,
      reason: ["TapeLoop guard: the user declined this.", ...findings.map(line)].join("\n"),
    };
  }

  function pathOf(ctx: ExtensionContext, raw: unknown): string | undefined {
    if (typeof raw !== "string" || raw === "") return undefined;
    return toolPath(raw, ctx.cwd, home);
  }

  pi.on("agent_start", () => runAllowed.clear());
  pi.on("agent_settled", () => runAllowed.clear());

  pi.on("session_start", async (_event, ctx) => {
    allow = undefined;
    runAllowed.clear();
    pinsSaid.clear();
    const list = allowList();
    if (list.errors.length > 0) {
      const message = `tapeloop guard: --${ALLOW_FLAG} refused, so nothing is allowed without asking: ${list.errors.join(" ")}`;
      if (ctx.hasUI) ctx.ui.notify(message, "error");
      else process.stderr.write(`${message}\n`);
    }
  });

  pi.on("tool_execution_start", (event) => {
    if (event.toolName.startsWith("tt_")) toolsRunning++;
  });
  pi.on("tool_execution_end", (event) => {
    if (event.toolName.startsWith("tt_")) toolsRunning = Math.max(0, toolsRunning - 1);
  });

  pi.on("tool_call", async (event, ctx) => {
    const input = event.input as Record<string, unknown>;
    if (subagent !== undefined && subagentBlockedTool(event.toolName)) {
      return {
        block: true,
        reason: `TapeLoop guard blocked this: a sub-agent (${subagent}) may not run ${event.toolName}. Only the parent session hardens, runs the gate-level test, synthesises, renders, reads CI and starts sub-agents, once, on the integrated design (ADR 0009). Report what you built and stop.`,
      };
    }
    // The Firecrawl key (ADR 0014, Amendments, 2026-11-29): its file and directory are never read,
    // written, named or searched by the agent's tools. Blocked outright: no dialog can allow it.
    const secretBlock = (detail: string): ToolCallEventResult => {
      if (ctx.hasUI) ctx.ui.notify(`Guard blocked: ${SECRET_ID_LABEL} (${detail})`, "warning");
      return { block: true, reason: `TapeLoop guard blocked this.\n- [secret] ${SECRET_REASON}` };
    };
    if (event.toolName === "read" || event.toolName === "edit" || event.toolName === "write") {
      const path = typeof input.path === "string" ? toolPath(input.path, ctx.cwd, home) : undefined;
      if (
        (path && isSecretPath(path, secrets)) ||
        (typeof input.path === "string" && mentionsKeyLocation(input.path))
      )
        return secretBlock(event.toolName);
      // tapeloop.json held the key before 2026-11-29, and still does until the launcher moves it.
      if (path && event.toolName === "read" && sameFile(path, secrets.settings))
        return {
          block: true,
          reason: `TapeLoop guard blocked this: ${secrets.settings} may hold the Firecrawl key, which never reaches the model. \`tapeloop doctor\` says whether a key is set.`,
        };
    }
    if (event.toolName === "edit" || event.toolName === "write") {
      const key = firecrawlKey();
      const body = JSON.stringify(input);
      if (key && body.includes(key))
        return {
          block: true,
          reason:
            "TapeLoop guard blocked this: the change would write the Firecrawl key into a file. The key is never written into a project.",
        };
      // A script that names the key file, written now and run later, would read it.
      const content = [
        input.content,
        input.newText,
        ...(Array.isArray(input.edits)
          ? input.edits.map((e) => (e as { newText?: unknown }).newText)
          : []),
      ]
        .filter((x): x is string => typeof x === "string")
        .join("\n");
      if (mentionsKeyLocation(content))
        return secretBlock(`${event.toolName}: content names the key file`);
    }
    if (!["read", "edit", "write", "bash"].includes(event.toolName)) {
      if (secretInToolInput(input, ctx.cwd, secrets, TREE_TOOLS[event.toolName] ?? []))
        return secretBlock(event.toolName);
      // Pi's grep with no path searches the working directory.
      if (
        TREE_TOOLS[event.toolName] &&
        input.path === undefined &&
        (isSecretPath(ctx.cwd, secrets) || holdsSecret(ctx.cwd, secrets))
      )
        return secretBlock(`${event.toolName} in ${ctx.cwd}`);
    }
    if (event.toolName === "edit" || event.toolName === "write") {
      const path = pathOf(ctx, input.path);
      if (!path) {
        if (typeof input.path === "string" && /^@?\s*file:\/\//i.test(input.path)) {
          return {
            block: true,
            reason: `TapeLoop guard blocked this: could not parse file URI "${input.path}".`,
          };
        }
        return undefined;
      }
      const { gctx } = contextFor(ctx.cwd);
      const before = readText(path);
      let after: string | undefined;
      if (event.toolName === "write")
        after = typeof input.content === "string" ? input.content : undefined;
      else {
        const edits = Array.isArray(input.edits)
          ? (input.edits as { oldText: string; newText: string }[])
          : typeof input.oldText === "string" && typeof input.newText === "string"
            ? [{ oldText: input.oldText, newText: input.newText }]
            : [];
        after = before === undefined ? undefined : applyEdits(before, edits);
      }
      const findings = fileChangeFindings(gctx, path, before, after);
      return gate(findings, ctx, `${event.toolName} ${relative(ctx.cwd, path) || path}`);
    }
    if (event.toolName === "bash") {
      const command = typeof input.command === "string" ? input.command : "";
      const { gctx, inProject } = contextFor(ctx.cwd);
      const { findings, gitOps } = analyzeCommandDetailed(command, gctx, ctx.cwd);
      // A commit's dialog lists the files it would take, read from git before it runs.
      const details = findings.some((f) => f.id === "git-commit" && f.decision === "ask")
        ? commitPreviewLines(commitPreview(gitOps))
        : [];
      const result = await gate(findings, ctx, command, details);
      if (result?.block) return result;
      if (inProject) {
        const root = gctx.projectRoot;
        pending.set(event.toolCallId, {
          root,
          ...(readText(join(root, STATE)) !== undefined
            ? { state: readText(join(root, STATE)) as string }
            : {}),
          evidence: listing(root, EVIDENCE_DIRS, skipParentLogs),
          design: designDigest(root),
          writes: evidenceWrites.get(root) ?? 0,
          toolsRunning,
        });
      }
      return undefined;
    }
    return undefined;
  });

  /** The invariants, as a short message for the model. */
  function invariantsMessage(cwd: string): string | undefined {
    const { inProject, template } = contextFor(cwd);
    if (!inProject || !template) return undefined;
    const root = detectProject(cwd, registry()).root;
    const inv = projectInvariants(root, template);
    if (inv.problems.some((p) => p.code === "pins-unnamed")) {
      if (pinsSaid.has(root)) inv.problems = inv.problems.filter((p) => p.code !== "pins-unnamed");
      else pinsSaid.add(root);
    } else pinsSaid.delete(root);
    if (inv.problems.length === 0) {
      const what =
        template.kind === "analog"
          ? "top module, ports and file names"
          : "top module, source_files and ports";
      return `TapeLoop checks after this edit: ${what} OK (${inv.topModule ?? "?"}, ${inv.sources.length} source file${inv.sources.length === 1 ? "" : "s"}).`;
    }
    const shown = inv.problems.slice(0, 6).map((p) => `- ${p.severity}: ${p.message}`);
    const more =
      inv.problems.length > 6
        ? [`- and ${inv.problems.length - 6} more (tt_status shows the stages they affect)`]
        : [];
    return ["TapeLoop checks after this edit:", ...shown, ...more].join("\n");
  }

  pi.on("tool_result", async (event, ctx) => {
    const input = event.input as Record<string, unknown>;
    const notes: string[] = [];
    // Whatever printed it, the key never reaches the model's context or the session file.
    const key = firecrawlKey();
    let content = event.content;
    const forms = key ? keyForms(key) : [];
    if (
      forms.length > 0 &&
      content.some((c) => c.type === "text" && forms.some((f) => c.text.includes(f)))
    ) {
      content = content.map((c) =>
        c.type === "text"
          ? { ...c, text: forms.reduce((t, f) => t.split(f).join(KEY_REDACTED), c.text) }
          : c,
      );
      notes.push("TapeLoop guard: this output held the Firecrawl key; TapeLoop removed it.");
    }
    if ((event.toolName === "edit" || event.toolName === "write") && !event.isError) {
      const path = pathOf(ctx, input.path);
      const identity = path ? detectProject(ctx.cwd, registry()) : undefined;
      if (path && identity?.isTinyTapeout) {
        const rel = relative(identity.root, path).split(sep).join("/");
        if (rel === "info.yaml" || rel.startsWith("src/")) {
          const msg = invariantsMessage(ctx.cwd);
          if (msg) notes.push(msg);
        }
      }
    }
    if (event.toolName === "bash") {
      const snap = pending.get(event.toolCallId);
      pending.delete(event.toolCallId);
      if (snap) {
        const quiet =
          (evidenceWrites.get(snap.root) ?? 0) === snap.writes &&
          snap.toolsRunning === 0 &&
          toolsRunning === 0;
        const statePath = join(snap.root, STATE);
        const now = readText(statePath);
        if (quiet && now !== snap.state) {
          if (snap.state === undefined) rmSync(statePath, { force: true });
          else writeFileAtomic(statePath, snap.state);
          const msg =
            "TapeLoop guard: this command changed .tapeloop/state.json, which only TapeLoop's tools may write. TapeLoop put its last copy back; the change is not evidence. Run the stage's tt_ tool to record a result.";
          notes.push(msg);
          sessionNotes.push(
            `A shell command changed .tapeloop/state.json at ${new Date().toISOString().slice(11, 16)}; TapeLoop restored it.`,
          );
          if (ctx.hasUI)
            ctx.ui.notify(
              "Guard: a shell command changed .tapeloop/state.json; TapeLoop restored it.",
              "warning",
            );
        }
        const evidence = listing(snap.root, EVIDENCE_DIRS, skipParentLogs);
        if (quiet && evidence !== snap.evidence) {
          notes.push(
            "TapeLoop guard: this command changed files in .tapeloop/runs/ or .tapeloop/ci/, which only TapeLoop's tools may write. The guard cannot put them back; logs and reports there may no longer match the recorded results.",
          );
          sessionNotes.push("A shell command changed files in .tapeloop/runs/ or .tapeloop/ci/.");
          if (ctx.hasUI)
            ctx.ui.notify(
              "Guard: a shell command changed TapeLoop's run or CI evidence files.",
              "warning",
            );
        }
        if (snap.design !== undefined && designDigest(snap.root) !== snap.design) {
          const msg = invariantsMessage(ctx.cwd);
          if (msg) notes.push(msg);
        }
      }
    }
    if (notes.length === 0) return undefined;
    return { content: [...content, { type: "text" as const, text: notes.join("\n\n") }] };
  });

  // The domain prompt: the fixed part and the project's state, as named sections Pi patches in.
  pi.on("before_agent_start", async (event, ctx) => {
    const sections = event.systemPromptOptions.sections as Record<
      string,
      string | null | undefined
    >;
    sections[FIXED_SECTION] = fixedPrompt();
    const extra: string[] = [];
    const list = allowList();
    if (list.ids.size > 0)
      extra.push(`Automation allow-list for this run: ${[...list.ids].join(", ")}.`);
    extra.push(...sessionNotes.slice(-3));
    const view = flowView(model.status(ctx.cwd));
    // Outside a project, each template's shuttle as last read (ADR 0011): only validated fields.
    const now = liveNow();
    const shuttles = view.inProject
      ? []
      : registry().map((t) => `${t.id}: ${templateShuttleFacts(t, templateLive(t, now), now)}`);
    sections[PROJECT_SECTION] = projectPrompt(view, extra, shuttles);
    if (event.messageType === "user") checkedReply = "";
  });

  // The evidence check on claims, at the last moment Pi lets an extension add to the run.
  pi.on("message_end", async (event) => {
    const message = event.message as { role?: string; content?: unknown };
    if (message.role === "assistant") lastReply = textOf(message.content);
  });

  pi.on("agent_before_settle", async (event, ctx) => {
    if (!lastReply || lastReply === checkedReply) return undefined;
    checkedReply = lastReply;
    const view = flowView(model.status(ctx.cwd));
    if (!view.inProject) return undefined;
    const correction = correctClaims(
      findClaims(
        lastReply,
        view.stages.map((s) => s.id),
      ),
      view,
    );
    if (!correction) return undefined;
    // A definite false claim asks the model to correct itself (one more turn). A borderline one
    // ("the tests pass") is shown to the user and kept in context for the next turn, without
    // making the model reply again.
    return {
      entries: [
        ...event.entries,
        {
          type: "custom_message" as const,
          customType: EVIDENCE_MESSAGE,
          content: correction.text,
          display: true,
          details: { definite: correction.definite },
        },
      ],
      continue: event.continue || correction.definite,
    };
  });

  // Register the bash spawnHook under the launcher (to restore PI_SKIP_VERSION_CHECK) or whenever
  // a secret env var (FIRECRAWL_API_KEY) is present in plain Pi's environment so it never leaks.
  const hasSecretEnv = SECRET_ENV_VARS.some((name) =>
    Object.keys(process.env).some((k) => k.toUpperCase() === name.toUpperCase()),
  );
  if (launchEnvRecorded() || hasSecretEnv) {
    // Only the name, description and parameters are taken from this definition: execute below
    // always runs in the session's directory (ctx.cwd), never the process's.
    const base = createBashToolDefinition(sep);
    pi.registerTool({
      ...base,
      async execute(id, params, signal, onUpdate, ctx) {
        const settings = pi.getSettings() as { shellCommandPrefix?: string; shellPath?: string };
        const tool = createBashToolDefinition(ctx.cwd, {
          ...(settings.shellCommandPrefix ? { commandPrefix: settings.shellCommandPrefix } : {}),
          ...(settings.shellPath ? { shellPath: settings.shellPath } : {}),
          spawnHook: (c) => ({ ...c, env: childEnv(c.env) }),
        });
        return tool.execute(id, params, signal, onUpdate, ctx);
      },
    });
  }

  return { contextFor, allowList, gate };
}

export default function guard(pi: ExtensionAPI) {
  createGuard(pi);
}
