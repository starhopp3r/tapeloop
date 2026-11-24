// Without a model, Pi prints a message whose login help names paths inside node_modules. TapeLoop
// rewords it: on stderr in print, JSON and RPC modes (the launcher), and in the TUI by finding Pi's
// warning in its component tree (the ui extension, ADR 0006). The TUI part rests on where Pi puts
// that warning, so it is part of the gate for every Pi bump. Whatever happens to the rewording, the
// welcome card says how to log in too.
import { LOGIN_HELP_TUI, NO_MODELS_CLI, NO_MODELS_TUI } from "@tapeloop/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeSandbox, runLauncher, type Sandbox } from "../helpers.ts";
import { PtySession } from "../pty.ts";

describe("no model set up", () => {
  let sb: Sandbox;
  beforeAll(() => {
    sb = makeSandbox();
  });
  afterAll(() => sb.cleanup());

  it("rewords Pi's warning in the TUI, and the welcome card says how to log in", async () => {
    // No test model: Pi starts with its placeholder model and shows its warning.
    const tui = new PtySession(
      sb,
      ["--tui-mode", "regular"],
      {},
      { raw: true, cols: 160, rows: 30 },
    );
    try {
      await tui.waitForText("Warning:");
      await tui.waitForText(NO_MODELS_TUI);
      await new Promise((r) => setTimeout(r, 500));
    } finally {
      await tui.quit();
    }
    const text = tui.text();
    // The output holds every frame: Pi's own message shows for a moment before it is reworded.
    expect(text.lastIndexOf(NO_MODELS_TUI)).toBeGreaterThan(text.lastIndexOf("node_modules"));
    // The card's own login line, inside the welcome card's border.
    expect(text.replace(/[│\s]+/g, " ")).toContain(
      `No model is set up yet. ${LOGIN_HELP_TUI}`.replace(/\s+/g, " "),
    );
  });

  it("rewords it on stderr in print mode", async () => {
    const r = await runLauncher(sb, ["-p", "hello"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain(NO_MODELS_CLI);
    expect(r.stderr).not.toContain("node_modules");
  });
});
