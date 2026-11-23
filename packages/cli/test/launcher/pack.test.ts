import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FAUX_ARGS, makeSandbox, PACK_ROOT, RpcSession, type Sandbox } from "../helpers.ts";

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
