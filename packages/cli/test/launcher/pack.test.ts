import { cpSync, readFileSync } from "node:fs";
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
    expect(notify.message).toBe(`TapeLoop pack ${packVersion}`);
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
