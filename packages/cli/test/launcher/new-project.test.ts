// The /new-project wizard through the real launcher. These stop before anything is fetched, so they
// need no network; the integration suite creates real projects.
import { readdirSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { FAUX_ARGS, makeSandbox, RpcSession, runLauncher, type Sandbox } from "../helpers.ts";
import { PtySession } from "../pty.ts";

type Msg = Record<string, unknown>;

describe("/new-project in RPC mode falls back to ctx.ui dialogs", () => {
  let sb: Sandbox;
  let rpc: RpcSession;
  let seen = 0;

  beforeAll(() => {
    sb = makeSandbox();
    rpc = new RpcSession(sb, [...FAUX_ARGS, "--no-session"]);
  });
  afterAll(async () => {
    await rpc.close();
    sb.cleanup();
  });

  /** The next extension UI request after the ones already answered. */
  async function nextRequest(): Promise<Msg> {
    const isUi = (m: Msg) => m.type === "extension_ui_request";
    await rpc.waitFor(() => rpc.messages.filter(isUi).length > seen);
    return rpc.messages.filter(isUi)[seen++] as Msg;
  }
  async function answer(method: string, reply: Msg): Promise<Msg> {
    for (;;) {
      const req = await nextRequest();
      if (req.method === method) {
        rpc.send({ type: "extension_ui_response", id: req.id, ...reply });
        return req;
      }
      // Fire-and-forget requests (notify, setStatus, setTitle) may come in between; a dialog may not.
      if (["select", "input", "confirm", "editor"].includes(req.method as string)) {
        throw new Error(`expected ${method}, got ${JSON.stringify(req)}`);
      }
    }
  }

  it("asks for each value with select, input and confirm, and creates nothing when declined", async () => {
    rpc.send({ id: "go", type: "prompt", message: "/new-project" });

    const choose = await answer("select", { value: "" });
    expect(choose.title).toBe("Choose a Tiny Tapeout template");
    const options = choose.options as string[];
    expect(options.map((o) => o.split(":")[0])).toEqual(["ihp", "sky", "sky-analog", "gf"]);
    // No shuttle is open for the ihp template yet; it is offered all the same.
    expect(options[0]).toContain(
      "no shuttle open on ihp-sg13cmos5l. Next: ttihp27a, not open yet, expected March 2027",
    );
    expect(options[2]).toMatch(
      /^sky-analog: SkyWater 130, analog and mixed signal \(PDK sky130A, analog; (open on sky130A, closing |no shuttle open on sky130A).*\)\. /,
    );
    // The empty value above matched no option, which the wizard treats as cancel.
    const cancelled = await answer("notify", {});
    expect(cancelled.message).toBe("No project created.");

    rpc.send({ id: "again", type: "prompt", message: "/new-project --template sky" });
    // The shuttle the user aims for, and whether they hold a tile (ADR 0002, Amendments, 2026-11-27).
    const shuttle = await answer("select", { value: "Decide later" });
    // With the newcomer's heading when no shuttle has a tile for the public (ADR 0011, Amendments,
    // 2026-12-05).
    expect(shuttle.title).toMatch(
      /^Shuttle you are aiming for \(open on sky130A\)(\. No shuttle is open on sky130A\.[\s\S]*)?$/,
    );
    expect((shuttle.options as string[]).at(-1)).toBe("Decide later");
    const tile = await answer("select", {
      value: "Yes, a workshop tile (a coupon from the workshop)",
    });
    expect(tile.title).toMatch(
      /^Do you already have a tile, through a workshop or a prepurchase\?/,
    );
    expect((await answer("input", { value: "My Adder" })).title).toBe("Project title");
    await answer("input", { value: "Octo" });
    const description = await answer("input", { value: "Adds numbers" });
    expect(description.title).toBe("One-line description of what the project does");
    const tiles = await answer("select", { value: "1x2" });
    expect(tiles.options).toEqual([
      "1x1 (template default)",
      "1x2",
      "2x2",
      "3x2",
      "4x2",
      "6x2",
      "8x2",
    ]);
    await answer("input", { value: "adder" });
    const problem = await answer("notify", {});
    expect(problem.message).toMatch(/must start with "tt_um_"/);
    await answer("input", { value: "tt_um_octo_adder" });
    // Pins: plan later (first, the default) or name now (ADR 0002, Amendments, 2026-11-27).
    const plan = await answer("select", { value: "Name pins now" });
    expect(plan.title).toBe("Pins: plan them later, or name them now?");
    expect(plan.options).toEqual([
      "Plan pins later. TapeLoop helps work them out when the spec is written, or set them in /pins at any time.",
      "Name pins now",
    ]);
    const pins = await answer("input", { value: "ui[0]=a, uo[0]=sum" });
    expect(pins.title).toMatch(/^Pins for the datasheet/);
    await answer("input", { value: "" });
    await answer("select", { value: "Local project at the pinned template commit" });
    const summary = await answer("confirm", { confirmed: false });
    expect(summary.message).toContain("Top module: tt_um_octo_adder");
    // Once the template's shuttle has closed (ttsky26d on 30 November 2026), the line says so.
    expect(summary.message).toMatch(
      /Shuttle: decide later \(the template's ttsky26d stands in(; it closed on [^:]*: a project made now cannot be submitted to it)?\) · workshop tile/,
    );
    expect(summary.message).toContain("Description: Adds numbers");
    expect(summary.message).toContain("Pins: ui[0]=a, uo[0]=sum");
    expect(summary.message).toContain("Directory: ");
    expect((await answer("notify", {})).message).toBe("No project created.");
    expect(readdirSync(sb.cwd)).toEqual([]);
  });
});

describe("/new-project in print mode", () => {
  it("cannot ask questions, so it names the missing flags and creates nothing", async () => {
    const sb = makeSandbox();
    try {
      const r = await runLauncher(sb, [
        ...FAUX_ARGS,
        "--no-session",
        "-p",
        "/new-project --template sky",
      ]);
      expect(r.stderr).toContain(
        "/new-project cannot ask questions in print mode. Missing --title, --author, --description, --top-module.",
      );
      expect(readdirSync(sb.cwd)).toEqual([]);
    } finally {
      sb.cleanup();
    }
  });
});

describe("tapeloop new in a terminal opens the new-project form", () => {
  let sb: Sandbox;
  let pty: PtySession;
  beforeEach(() => {
    sb = makeSandbox();
  });
  afterEach(() => sb.cleanup());

  it("offers the four templates, takes a choice, and exits when cancelled", async () => {
    pty = new PtySession(sb, ["new"], {}, { raw: true });
    await pty.waitForText("New project · step 1 of 12");
    for (const label of [
      "1  IHP, digital Verilog",
      "2  SkyWater 130, digital Verilog",
      "3  SkyWater 130, analog and mixed signal",
      "4  GlobalFoundries 180, digital Verilog",
    ]) {
      await pty.waitForText(label);
    }
    pty.write("4");
    await pty.waitForText("PDK gf180mcuD · digital · workflows name ttgf26c");
    pty.write("3");
    await new Promise((r) => setTimeout(r, 200));
    pty.write("\r");
    // The shuttle the project aims for, then whether a tile is held (ADR 0002, Amendments).
    await pty.waitForText("The shuttle you aim for, among those open on sky130A");
    pty.write("\r");
    await pty.waitForText("Do you already have a tile");
    pty.write("\r");
    await pty.waitForText("Project title");
    // A template was chosen, so cancelling asks once, in the panel.
    pty.write("\x1b");
    await pty.waitForText("Discard what you entered?");
    pty.write("\r");
    expect(await pty.waitForExit()).toBe(0);
    expect(pty.text()).toContain("No project created.");
    expect(readdirSync(sb.cwd)).toEqual([]);
  });
});
