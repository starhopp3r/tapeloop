import { cpSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  FAUX_ARGS,
  makeSandbox,
  PACK_ROOT,
  RpcSession,
  runLauncher,
  type Sandbox,
} from "../helpers.ts";

const SHARED_FIXTURES = join(PACK_ROOT, "..", "shared", "test", "fixtures", "templates");

/** The pack's skills by name: each directory with a SKILL.md, sorted as /tapeloop sorts them. */
const packSkills = readdirSync(join(PACK_ROOT, "skills"))
  .filter((d) => existsSync(join(PACK_ROOT, "skills", d, "SKILL.md")))
  .sort((a, b) => a.localeCompare(b));

const packVersion = (
  JSON.parse(readFileSync(join(PACK_ROOT, "package.json"), "utf8")) as { version: string }
).version;

describe("TapeLoop pack in a non-interactive mode (RPC)", () => {
  let sb: Sandbox;
  let rpc: RpcSession;

  beforeAll(() => {
    sb = makeSandbox();
    rpc = new RpcSession(sb, [...FAUX_ARGS, "--no-session"]);
  });

  afterAll(async () => {
    await rpc.close();
    sb.cleanup();
  });

  it("registers the core extension's /tapeloop command from the pack", async () => {
    rpc.send({ id: "cmds", type: "get_commands" });
    const res = await rpc.waitFor((m) => m.id === "cmds");
    expect(res.success).toBe(true);
    const commands = (res.data as { commands: Record<string, unknown>[] }).commands;
    const tapeloop = commands.find((c) => c.name === "tapeloop");
    expect(tapeloop).toBeDefined();
    expect(tapeloop?.source).toBe("extension");
    const info = tapeloop?.sourceInfo as { path: string };
    expect(info.path).toBe(join(PACK_ROOT, "extensions", "core", "index.ts"));
  });

  it("/tapeloop reports the loaded pack version", async () => {
    rpc.send({ id: "run", type: "prompt", message: "/tapeloop" });
    const res = await rpc.waitFor((m) => m.id === "run");
    expect(res.success).toBe(true);
    expect((res.data as { disposition: string }).disposition).toBe("handled");
    const notify = await rpc.waitFor(
      (m) => m.type === "extension_ui_request" && m.method === "notify",
    );
    const lines = String(notify.message).split("\n");
    expect(lines[0]).toBe(`TapeLoop pack ${packVersion}`);
    expect(lines[1]).toBe("Extensions: agents, ci, core, eda, grill, guard, research, ui");
    expect(lines[2]).toBe(`Skills: ${packSkills.length} (/tapeloop skills lists them)`);
  });

  it("/tapeloop skills lists the pack's skills", async () => {
    rpc.send({ id: "skills", type: "prompt", message: "/tapeloop skills" });
    await rpc.waitFor((m) => m.id === "skills");
    const notify = await rpc.waitFor(
      (m) =>
        m.type === "extension_ui_request" &&
        m.method === "notify" &&
        String(m.message).includes("Skills ("),
    );
    const line = String(notify.message).split("\n")[2] ?? "";
    expect(line).toBe(`Skills (${packSkills.length}): ${packSkills.join(", ")}`);
  });
});

describe("tt_status through the real launcher (print mode, JSON events)", () => {
  let sb: Sandbox;
  beforeAll(() => {
    sb = makeSandbox();
    cpSync(join(SHARED_FIXTURES, "sky"), sb.cwd, { recursive: true });
  });
  afterAll(() => sb.cleanup());

  it("lets the model call tt_status and returns the stage table", async () => {
    const r = await runLauncher(sb, [...FAUX_ARGS, "--mode", "json", "-p", "where are we?"], {
      TAPELOOP_TEST_TOOL: "tt_status",
    });
    expect(r.code, r.stderr).toBe(0);
    const results = r.stdout
      .split("\n")
      .filter((line) => line.startsWith("{"))
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((e) => e.type === "tool_execution_end" && e.toolName === "tt_status");
    expect(results).toHaveLength(1);
    const result = results[0]?.result as { content: { text: string }[] };
    const text = result.content[0]?.text ?? "";
    expect(text).toMatch(
      /^\(untitled\) \(tt_um_example, 1x1 tiles\), sky template \(digital\), PDK sky130A/,
    );
    expect(text).toMatch(/^ {2}submit +not ready +blocked by /m);
    expect(results[0]?.isError).not.toBe(true);
  });
});

describe("the guard through the real launcher (JSON mode, nobody to ask)", () => {
  let sb: Sandbox;
  beforeAll(() => {
    sb = makeSandbox();
    cpSync(join(SHARED_FIXTURES, "sky"), sb.cwd, { recursive: true });
  });
  afterAll(() => sb.cleanup());

  const bashEnd = (stdout: string) =>
    stdout
      .split("\n")
      .filter((line) => line.startsWith("{"))
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .find((e) => e.type === "tool_execution_end" && e.toolName === "bash") as
      | { result: { content: { text: string }[] }; isError?: boolean }
      | undefined;

  it("blocks a workflow edit and a push, and says which flag would allow the push", async () => {
    const before = readFileSync(join(sb.cwd, ".github/workflows/gds.yaml"), "utf8");
    const edit = await runLauncher(sb, [...FAUX_ARGS, "--mode", "json", "-p", "go"], {
      TAPELOOP_TEST_BASH_CMD: "echo '# x' >> .github/workflows/gds.yaml",
    });
    expect(edit.code, edit.stderr).toBe(0);
    expect(bashEnd(edit.stdout)?.result.content[0]?.text).toContain("[workflows]");
    expect(readFileSync(join(sb.cwd, ".github/workflows/gds.yaml"), "utf8")).toBe(before);

    const push = await runLauncher(sb, [...FAUX_ARGS, "--mode", "json", "-p", "go"], {
      TAPELOOP_TEST_BASH_CMD: "git push origin main",
    });
    const text = bashEnd(push.stdout)?.result.content[0]?.text ?? "";
    expect(text).toContain("this run (json mode) has no one to ask");
    expect(text).toContain("--tapeloop-allow git-push");
  });

  it("runs the push when --tapeloop-allow names it", async () => {
    const push = await runLauncher(
      sb,
      [...FAUX_ARGS, "--mode", "json", "--tapeloop-allow", "git-push", "-p", "go"],
      { TAPELOOP_TEST_BASH_CMD: "git push origin main" },
    );
    expect(push.stderr).toContain("allowed by --tapeloop-allow (git-push): git push origin main");
    // The sandbox is not a git repository, so git itself fails: the command ran.
    expect(bashEnd(push.stdout)?.result.content[0]?.text).toMatch(/not a git repository/i);
  });
});
