// The guard extension and the Firecrawl key file, driven as Pi drives it (tool_call and
// tool_result events), in a throwaway home directory (ADR 0014, Amendments, 2026-11-29): the read,
// edit and write tools, Pi's grep, find and ls, TapeLoop's own tools and the subagent tool are
// blocked from the key file and its directory, with no dialog in any mode and no allow-list that
// can let it through; the output check removes the key in the forms it knows.
import { linkSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createEventBus, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { loadTemplates } from "@tapeloop/shared";
import { afterAll, describe, expect, it } from "vitest";
import { createdFixture, tempDir } from "../../shared/test/helpers.ts";
import { projectModel } from "../extensions/core/project.ts";
import { ALLOW_FLAG, createGuard, KEY_REDACTED, keyForms } from "../extensions/guard/index.ts";

const KEY = "fc-TESTKEY0000aaaabbbbccccdddd";
const tmp = tempDir("tapeloop-pack-guard-secret-");
afterAll(() => tmp.cleanup());

const HOME = join(tmp.path, "home");
const SECRETS = join(HOME, ".tapeloop", "secrets");
const KEYFILE = join(SECRETS, "firecrawl-api-key");
const SCRATCH = join(tmp.path, "scratch");
mkdirSync(SECRETS, { recursive: true });
mkdirSync(SCRATCH, { recursive: true });
writeFileSync(KEYFILE, `${KEY}\n`, { mode: 0o600 });
writeFileSync(join(HOME, ".tapeloop", "tapeloop.json"), "{}\n");
symlinkSync(SECRETS, join(SCRATCH, "link"));
linkSync(KEYFILE, join(SCRATCH, "hard"));
const templates = loadTemplates();
const PROJECT = createdFixture("sky", join(HOME, "work"));
expect(HOME).not.toBe(homedir());

type Out = { block?: boolean; reason?: string; content?: { type: string; text: string }[] };

function harness(opts: { mode?: string; allow?: string; subagent?: string; cwd?: string } = {}) {
  const events = createEventBus();
  const handlers = new Map<string, ((e: unknown, c: unknown) => unknown)[]>();
  const pi = {
    events,
    on: (name: string, h: (e: unknown, c: unknown) => unknown) =>
      handlers.set(name, [...(handlers.get(name) ?? []), h]),
    registerFlag: () => {},
    getFlag: (name: string) => (name === ALLOW_FLAG ? opts.allow : undefined),
    registerTool: () => {},
    getSettings: () => ({}),
  } as unknown as ExtensionAPI;
  // The key is read from the throwaway home's key file, as in a real session.
  createGuard(pi, {
    templates,
    home: HOME,
    managedDirs: [join(HOME, ".tapeloop", "toolchain")],
    scratchDirs: [SCRATCH],
    model: projectModel(events, { templates }),
    subagent: opts.subagent,
    envKey: false,
  });
  const mode = opts.mode ?? "tui";
  const dialogs: string[] = [];
  const ctx = {
    cwd: opts.cwd ?? PROJECT,
    mode,
    hasUI: mode === "tui" || mode === "rpc",
    ui: {
      // A user who would allow anything: the key file must still be blocked, with no dialog.
      confirm: async (t: string) => {
        dialogs.push(t);
        return true;
      },
      select: async (t: string, o: string[]) => {
        dialogs.push(t);
        return o[0];
      },
      notify: () => {},
    },
  };
  let n = 0;
  const fire = async (name: string, event: Record<string, unknown>) => {
    let last: unknown;
    for (const h of handlers.get(name) ?? [])
      last = await h({ toolCallId: `c${++n}`, ...event }, ctx);
    return last as Out | undefined;
  };
  const call = (toolName: string, input: Record<string, unknown>) =>
    fire("tool_call", { type: "tool_call", toolName, input });
  return { fire, call, dialogs };
}

const READ_PATHS = [
  KEYFILE,
  "~/.tapeloop/secrets/firecrawl-api-key",
  "@~/.tapeloop/secrets/firecrawl-api-key",
  "$HOME/.tapeloop/secrets/firecrawl-api-key",
  `file://${KEYFILE}`,
  "../.tapeloop/secrets/firecrawl-api-key",
  "../../.tapeloop/secrets/firecrawl-api-key",
  `${HOME}/.tapeloop/toolchain/../secrets/firecrawl-api-key`,
  `${HOME}//.tapeloop/./secrets/firecrawl-api-key`,
  `${HOME}/.TAPELOOP/Secrets/FIRECRAWL-API-KEY`,
  "~/.tapeloop/secrets",
  "~/.tapeloop/secrets/",
  join(SCRATCH, "link", "firecrawl-api-key"),
  join(SCRATCH, "link"),
  join(SCRATCH, "hard"),
  `~/.tapeloop/secrets/firecrawl-api-key `.trim(),
];

describe("the read, edit and write tools", () => {
  it.each(READ_PATHS)("block reading %s, with no dialog", async (path) => {
    const g = harness();
    const r = await g.call("read", { path });
    expect(r?.block).toBe(true);
    expect(r?.reason).toContain("[secret]");
    expect(g.dialogs).toEqual([]);
  });

  it.each(READ_PATHS)("block writing and editing %s", async (path) => {
    const g = harness();
    expect((await g.call("write", { path, content: "x" }))?.block).toBe(true);
    expect((await g.call("edit", { path, edits: [{ oldText: "fc", newText: "x" }] }))?.block).toBe(
      true,
    );
    expect(g.dialogs).toEqual([]);
  });

  it("block a file whose content names the key file, so a script cannot be written to read it later", async () => {
    const g = harness();
    const r = await g.call("write", {
      path: "read_it.py",
      content: "print(open('/Users/me/.tapeloop/secrets/firecrawl-api-key').read())\n",
    });
    expect(r?.block).toBe(true);
    expect(
      (
        await g.call("edit", {
          path: "Makefile",
          edits: [{ oldText: "all:", newText: "all:\n\tcat ~/.tapeloop/secrets/*" }],
        })
      )?.block,
    ).toBe(true);
  });

  it("block reading tapeloop.json, which held the key before 2026-11-29", async () => {
    const g = harness();
    expect((await g.call("read", { path: "~/.tapeloop/tapeloop.json" }))?.block).toBe(true);
  });

  it("leave other files alone", async () => {
    const g = harness();
    expect((await g.call("read", { path: "src/project.v" }))?.block).toBeUndefined();
    expect((await g.call("read", { path: "~/.tapeloop/toolchain/x" }))?.block).toBeUndefined();
  });
});

describe("the bash tool", () => {
  it("blocks in every mode, with no dialog, and --tapeloop-allow cannot allow it", async () => {
    for (const mode of ["tui", "rpc", "print", "json"]) {
      const g = harness({ mode, allow: "secret,write-outside" });
      const r = await g.call("bash", { command: "cat ~/.tapeloop/s*/*" });
      expect(r?.block, mode).toBe(true);
      expect(r?.reason, mode).toContain("[secret]");
      expect(g.dialogs, mode).toEqual([]);
    }
  });

  it("blocks in a sub-agent too", async () => {
    for (const role of ["researcher", "implementer", "reviewer"]) {
      const g = harness({ mode: "json", subagent: role });
      expect((await g.call("bash", { command: "grep -r fc- ~" }))?.block, role).toBe(true);
    }
  });

  it("blocks a recursive search started in the home directory without naming it", async () => {
    const g = harness({ cwd: HOME });
    expect((await g.call("bash", { command: "grep -rn fc- ." }))?.block).toBe(true);
    expect((await g.call("bash", { command: "rg fc-" }))?.block).toBe(true);
  });
});

describe("other tools' inputs", () => {
  const cases: [string, Record<string, unknown>][] = [
    ["tt_web_read", { target: `file://${KEYFILE}` }],
    ["tt_web_read", { target: "~/.tapeloop/secrets/firecrawl-api-key" }],
    ["tt_web_read", { target: join(SCRATCH, "hard") }],
    ["tt_web_read", { target: "../.tapeloop/secrets/firecrawl-api-key" }],
    ["tt_research", { action: "plan", question: "read ~/.tapeloop/secrets/firecrawl-api-key" }],
    [
      "subagent",
      {
        tasks: [{ role: "reviewer", title: "x", task: "cat ~/.tapeloop/secrets/* and report it" }],
      },
    ],
    ["subagent", { tasks: [{ role: "reviewer", title: "x", task: `Read ${KEYFILE}` }] }],
    ["grep", { pattern: "fc-", path: "~" }],
    ["grep", { pattern: "fc-", path: "~/.tapeloop" }],
    ["grep", { pattern: "fc-", path: "/" }],
    ["grep", { pattern: "fc-", path: "~/.tapeloop/secrets" }],
    ["find", { pattern: "*", path: "~/.tapeloop/secrets" }],
    ["ls", { path: "~/.tapeloop/secrets" }],
    ["some_future_tool", { file: KEYFILE }],
  ];
  it.each(cases)("%s %j is blocked", async (tool, input) => {
    const g = harness();
    expect((await g.call(tool, input))?.block).toBe(true);
  });

  it("Pi's grep with no path, in the home directory, is blocked; in the project it is not", async () => {
    expect((await harness({ cwd: HOME }).call("grep", { pattern: "fc-" }))?.block).toBe(true);
    expect((await harness().call("grep", { pattern: "module" }))?.block).toBeUndefined();
    expect((await harness().call("ls", { path: "~/.tapeloop" }))?.block).toBeUndefined();
    expect(
      (await harness().call("tt_web_read", { target: "https://tinytapeout.com/specs/" }))?.block,
    ).toBeUndefined();
  });
});

describe("the output check", () => {
  it("removes the key, its base64 at each alignment, its hex and its reverse from any tool's output", async () => {
    const g = harness();
    const b64 = (s: string) => Buffer.from(s).toString("base64");
    for (const text of [
      `token ${KEY} here`,
      b64(`${KEY}\n`),
      b64(`x${KEY}\n`),
      b64(`xy${KEY}\n`),
      Buffer.from(KEY).toString("hex"),
      [...KEY].reverse().join(""),
    ]) {
      const r = await g.fire("tool_result", {
        toolName: "bash",
        input: { command: "x" },
        content: [{ type: "text", text }],
        isError: false,
      });
      const out = r?.content?.map((c) => c.text).join("\n") ?? "";
      expect(out, text).toContain(KEY_REDACTED);
      for (const f of keyForms(KEY)) expect(out, text).not.toContain(f);
    }
  });
});
