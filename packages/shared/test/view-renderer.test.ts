// The renderer process behind /view-chip: its protocol, and that it never outlives its use.
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { containerLaunch, localLaunch, RENDER_SERVER, RenderServer } from "../src/view/renderer.js";

/** A stand-in for KLayout's server: the same protocol, in Node. */
const FAKE = `
const rl = require("node:readline").createInterface({ input: process.stdin });
const say = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
if (process.env.FAKE_FAIL_START) { say({ id: 0, ok: false, error: "cannot import KLayout's Python module: no" }); process.exit(2); }
say({ id: 0, ok: true, klayout: "0.30.8" });
rl.on("line", (line) => {
  const r = JSON.parse(line);
  if (r.op === "open") say({ id: r.id, ok: true, top: "tt_um_x", tops: ["tt_um_x"], dbu: 0.001, bbox: [0, 0, 161, 111.52], layers: [] });
  else if (r.op === "render" && r.width > 0) say({ id: r.id, ok: true, ms: 5, got: r });
  else say({ id: r.id, ok: false, error: "bad size" });
});
rl.on("close", () => process.exit(0));
`;
const fake = (env: Record<string, string> = {}) =>
  new RenderServer({
    launch: { command: process.execPath, args: ["-e", FAKE], where: "local" },
    cwd: process.cwd(),
    env: { ...process.env, ...env },
  });

const alive = (pid: number | undefined) => {
  if (pid === undefined) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe("RenderServer", () => {
  it("starts, opens a layout and renders, one JSON line per request", async () => {
    const s = fake();
    expect(await s.started()).toBe("0.30.8");
    const o = await s.open("/p/a.gds", "/pdk/a.lyp");
    expect(o).toEqual({
      top: "tt_um_x",
      tops: ["tt_um_x"],
      dbu: 0.001,
      die: { left: 0, bottom: 0, right: 161, top: 111.52 },
      layers: [],
    });
    const r = await s.render({
      box: { left: 0, bottom: 0, right: 10, top: 5 },
      width: 100,
      height: 50,
      hidden: [3],
      out: "/tmp/x.png",
    });
    expect(r.ms).toBe(5);
    await expect(
      s.render({
        box: { left: 0, bottom: 0, right: 1, top: 1 },
        width: 0,
        height: 1,
        hidden: [],
        out: "/tmp/y.png",
      }),
    ).rejects.toThrow("bad size");
    s.stop();
  });

  it("reports a failed start with the server's own words", async () => {
    const s = fake({ FAKE_FAIL_START: "1" });
    await expect(s.open("/a", "/b")).rejects.toThrow(/cannot import KLayout's Python module/);
    s.stop();
  });

  it("stop() ends the process", async () => {
    const s = fake();
    await s.started();
    const pid = s.pid;
    expect(alive(pid)).toBe(true);
    s.stop();
    await new Promise((r) => setTimeout(r, 300));
    expect(alive(pid)).toBe(false);
    expect(s.running).toBe(false);
    await expect(s.open("/a", "/b")).rejects.toThrow(/not running/);
  });

  it("clears running on spawn error, handles stdin EPIPE, and kills the child on startup timeout", async () => {
    const mkChild = () => {
      const child = Object.assign(new EventEmitter(), {
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        kill: vi.fn(),
        pid: 99999,
      });
      return child;
    };

    // 1. Spawn error leaves running === false.
    const c1 = mkChild();
    const s1 = new RenderServer({
      launch: { command: "nope", args: [], where: "local" },
      cwd: process.cwd(),
      env: {},
      spawn: (() => c1) as never,
    });
    c1.emit("error", new Error("ENOENT"));
    await expect(s1.started()).rejects.toThrow(/ENOENT/);
    expect(s1.running).toBe(false);

    // 2. Stdin error (EPIPE) rejects pending request instead of crashing uncaught.
    const c2 = mkChild();
    const s2 = new RenderServer({
      launch: { command: "fake", args: [], where: "local" },
      cwd: process.cwd(),
      env: {},
      spawn: (() => c2) as never,
    });
    c2.stdout.write(`${JSON.stringify({ id: 0, ok: true, klayout: "0.30" })}\n`);
    await s2.started();
    const pending = s2.open("/a", "/b");
    await Promise.resolve();
    c2.stdin.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" }));
    await expect(pending).rejects.toThrow(/EPIPE/);
    expect(s2.running).toBe(false);

    // 3. Startup timeout kills the hung child process.
    vi.useFakeTimers();
    try {
      const c3 = mkChild();
      const s3 = new RenderServer({
        launch: { command: "hung", args: [], where: "local" },
        cwd: process.cwd(),
        env: {},
        spawn: (() => c3) as never,
      });
      vi.advanceTimersByTime(60_000);
      await expect(s3.started()).rejects.toThrow(/did not start in time/);
      expect(c3.kill).toHaveBeenCalledWith("SIGTERM");
      expect(s3.running).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("launching", () => {
  it("runs the managed environment's python isolated, with the server's source", () => {
    expect(localLaunch("/v/bin/python")).toEqual({
      command: "/v/bin/python",
      args: ["-I", "-c", RENDER_SERVER],
      where: "local",
    });
  });

  it("runs the image interactively, removed after, as the user, with home at the same path", () => {
    const l = containerLaunch("ghcr.io/librelane/librelane:3.0.14", "/home/u/proj", "/home/u");
    expect(l.command).toBe("docker");
    expect(l.args.slice(0, 3)).toEqual(["run", "--rm", "-i"]);
    expect(l.args).toContain("/home/u:/home/u");
    expect(l.args).not.toContain("/home/u/proj:/home/u/proj");
    expect(l.args.slice(-5)).toEqual([
      "ghcr.io/librelane/librelane:3.0.14",
      "python3",
      "-I",
      "-c",
      RENDER_SERVER,
    ]);
    const outside = containerLaunch("img", "/work/proj", "/home/u");
    expect(outside.args).toContain("/work/proj:/work/proj");
  });

  it("the server ends at the end of its input, so it never outlives TapeLoop", () => {
    expect(RENDER_SERVER).toContain("for line in sys.stdin:");
    expect(RENDER_SERVER).not.toMatch(/while True/);
  });
});
