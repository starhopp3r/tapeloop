// TapeLoop's select, confirm and input dialogs (extensions/ui/dialogs.ts): drawn in the panel in the
// TUI through ctx.ui.custom, Pi's own dialogs everywhere else.
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { describe, expect, it, vi } from "vitest";
import {
  confirmDialog,
  type DialogContext,
  inputComponent,
  inputDialog,
  MAX_VISIBLE,
  selectComponent,
  selectDialog,
  typedConfirmComponent,
  typedConfirmDialog,
} from "../extensions/ui/dialogs.ts";
import { loadTheme } from "../extensions/ui/themes.ts";

const theme = loadTheme("tapeloop-dark");
const caps = { color: "truecolor", glyphs: "unicode" } as const;
const KEYS: Record<string, string> = {
  up: "tui.select.up",
  down: "tui.select.down",
  enter: "tui.select.confirm",
  esc: "tui.select.cancel",
};
const keys = { matches: (data: string, action: string) => KEYS[data] === action };
const text = (lines: string[]) => lines.map((l) => stripTerminalSequences(l).trim()).join("\n");

/** A TUI context whose custom() drives the component with keys, and records what was asked. */
function tuiCtx(press: string[]) {
  const pi = { select: vi.fn(), confirm: vi.fn(), input: vi.fn() };
  const shown: { lines: string; blocked: unknown }[] = [];
  const ctx: DialogContext = {
    mode: "tui",
    ui: {
      ...pi,
      custom: (factory: never, opts: { blocked: unknown }) =>
        new Promise((resolve) => {
          // Pi disposes the component when it closes; until then an abort can still answer.
          let dispose: (() => void) | undefined;
          const c = (
            factory as (...a: unknown[]) => {
              render(w: number): string[];
              handleInput(d: string): void;
              dispose?(): void;
            }
          )(
            { requestRender: () => {}, terminal: { columns: 62, rows: 40 } },
            theme,
            keys,
            (v: unknown) => {
              dispose?.();
              resolve(v);
            },
          );
          dispose = () => c.dispose?.();
          shown.push({ lines: text(c.render(60)), blocked: opts.blocked });
          for (const k of press) c.handleInput(k);
        }),
    },
  };
  return { ctx, pi, shown };
}

describe("routing", () => {
  it("draws its own dialog in the TUI", async () => {
    const { ctx, pi, shown } = tuiCtx(["down", "enter"]);
    expect(await selectDialog(ctx, "Pick one", ["a", "b", "c"])).toBe("b");
    expect(pi.select).not.toHaveBeenCalled();
    expect(shown[0]?.lines).toContain("Pick one");
    expect(shown[0]?.blocked).toEqual({ kind: "question", message: "Pick one" });
  });

  it("uses Pi's dialogs in RPC and print modes, without ctx.ui.custom, and with a timeout", async () => {
    for (const ctx of [
      {
        mode: "rpc",
        ui: { select: vi.fn(async () => "x"), confirm: vi.fn(), input: vi.fn(), custom: vi.fn() },
      },
      { mode: "tui", ui: { select: vi.fn(async () => "x"), confirm: vi.fn(), input: vi.fn() } },
    ]) {
      expect(await selectDialog(ctx, "t", ["x"])).toBe("x");
      expect(ctx.ui.select).toHaveBeenCalledWith("t", ["x"], undefined);
    }
    const custom = vi.fn();
    const ctx = {
      mode: "tui",
      ui: { select: vi.fn(), confirm: vi.fn(async () => true), input: vi.fn(), custom },
    };
    expect(await confirmDialog(ctx, "t", "m", { timeout: 5000 })).toBe(true);
    expect(custom).not.toHaveBeenCalled();
  });

  it("confirm offers Yes and No under the title and message, and reports a permission wait", async () => {
    const yes = tuiCtx(["enter"]);
    expect(await confirmDialog(yes.ctx, "Push to octocat/adder?", "This runs git push.")).toBe(
      true,
    );
    expect(yes.shown[0]?.lines).toMatch(
      /Push to octocat\/adder\?\n\s*This runs git push\.[\s\S]*› Yes\n\s*No/,
    );
    expect(yes.shown[0]?.blocked).toEqual({
      kind: "permission",
      message: "Push to octocat/adder?",
    });
    expect(await confirmDialog(tuiCtx(["down", "enter"]).ctx, "t", "m")).toBe(false);
    expect(await confirmDialog(tuiCtx(["esc"]).ctx, "t", "m")).toBe(false);
  });

  it("input returns what was typed, or undefined on escape", async () => {
    expect(await inputDialog(tuiCtx(["a", "d", "d", "enter"]).ctx, "Project title")).toBe("add");
    expect(await inputDialog(tuiCtx(["x", "esc"]).ctx, "Project title")).toBeUndefined();
  });

  it("answers undefined when its abort signal fires, before or while it is open", async () => {
    const before = new AbortController();
    before.abort();
    expect(
      await selectDialog(tuiCtx([]).ctx, "t", ["a"], { signal: before.signal }),
    ).toBeUndefined();
    const during = new AbortController();
    const { ctx } = tuiCtx([]);
    const custom = ctx.ui.custom as (f: never, o: never) => Promise<unknown>;
    ctx.ui.custom = (f: never, o: never) => {
      const p = custom(f, o);
      during.abort();
      return p;
    };
    expect(await selectDialog(ctx, "t", ["a"], { signal: during.signal })).toBeUndefined();
  });
});

describe("selectComponent", () => {
  it("moves with arrows and j/k, stops at the ends, and cancels with escape", () => {
    let result: string | undefined | null = null;
    const c = selectComponent(
      "t",
      ["a", "b"],
      theme,
      keys,
      (v) => {
        result = v;
      },
      caps,
    );
    c.handleInput("up");
    expect(c.selectedIndex).toBe(0);
    c.handleInput("j");
    c.handleInput("down");
    expect(c.selectedIndex).toBe(1);
    c.handleInput("k");
    expect(c.selectedIndex).toBe(0);
    c.handleInput("esc");
    expect(result).toBeUndefined();
  });

  it("shows the title's first line as the heading and the rest as text, wrapped", () => {
    const lines = text(
      selectComponent("Heading\nbody line\n\nmore", ["a"], theme, keys, () => {}, caps).render(40),
    );
    expect(lines).toMatch(/Heading\n\s*body line\n\s*\n\s*more/);
  });

  it("shows ten options at a time around the selection, with its position", () => {
    const options = Array.from({ length: 15 }, (_, i) => `option ${i + 1}`);
    const c = selectComponent("t", options, theme, keys, () => {}, caps);
    for (let i = 0; i < 12; i++) c.handleInput("down");
    const lines = text(c.render(50));
    expect(lines).toContain("› option 13");
    expect(lines).toContain("(13/15)");
    expect(lines.match(/option \d+/g)).toHaveLength(MAX_VISIBLE);
  });

  it("uses ASCII stand-ins with the ASCII glyph set", () => {
    const lines = selectComponent("t", ["a"], theme, keys, () => {}, {
      color: "none",
      glyphs: "ascii",
    }).render(40);
    expect(lines.join("")).toMatch(/^[\x20-\x7e]*$/);
  });
});

describe("inputComponent", () => {
  it("passes focus to its input, so the terminal cursor lands in it", () => {
    const c = inputComponent("Label", theme, keys, () => {}, caps);
    c.focused = true;
    expect(c.focused).toBe(true);
    c.handleInput("x");
    expect(c.value).toBe("x");
    expect(text(c.render(40))).toContain("Label");
  });
});

describe("typed confirmation (making a repository public): one panel, not two dialogs", () => {
  it("stays open with a note when the name does not match, and confirms when it does", () => {
    let result: boolean | undefined | null = null;
    const c = typedConfirmComponent(
      "Make octocat/adder public?",
      "Anyone can see the code.",
      "octocat/adder",
      theme,
      keys,
      (v) => {
        result = v;
      },
      caps,
    );
    const shown = text(c.render(60));
    expect(shown).toMatch(
      /Make octocat\/adder public\?\nAnyone can see the code\.\n\nType octocat\/adder to confirm\./,
    );
    for (const ch of "octocat/add") c.handleInput(ch);
    c.handleInput("enter");
    expect(result).toBeNull();
    expect(text(c.render(60))).toContain("That is not octocat/adder.");
    for (const ch of "er") c.handleInput(ch);
    expect(text(c.render(60))).not.toContain("That is not");
    c.handleInput("enter");
    expect(result).toBe(true);
  });

  it("follows the panels' spacing: one blank row between its blocks, never two", () => {
    const c = typedConfirmComponent(
      "Make x public?",
      "Anyone can see it.",
      "x",
      theme,
      keys,
      () => {},
      caps,
    );
    for (const state of ["fresh", "wrong"]) {
      if (state === "wrong") c.handleInput("enter");
      const rows = c
        .render(60)
        .map((l) => stripTerminalSequences(l).trim())
        .slice(1, -1);
      const prompt = rows.indexOf("Type x to confirm.");
      expect(rows[prompt + 1], state).toBe("");
      expect(rows[prompt + 2], state).toMatch(/^>/);
      expect(rows.join("\n"), state).not.toMatch(/\n\n\n/);
    }
  });

  it("answers declined on escape", async () => {
    expect(await typedConfirmDialog(tuiCtx(["esc"]).ctx, "Make x public?", "m", "x")).toBe(
      "declined",
    );
    expect(await typedConfirmDialog(tuiCtx(["x", "enter"]).ctx, "Make x public?", "m", "x")).toBe(
      "confirmed",
    );
  });

  it("keeps Pi's confirm, then its input, outside the TUI", async () => {
    const asked: string[] = [];
    const ctx = {
      mode: "rpc",
      ui: {
        select: vi.fn(),
        confirm: vi.fn(async (t: string) => {
          asked.push(t);
          return true;
        }),
        input: vi.fn(async (t: string) => {
          asked.push(t);
          return "y";
        }),
      },
    };
    expect(await typedConfirmDialog(ctx, "Make x public?", "m", "x")).toBe("mismatch");
    expect(asked).toEqual(["Make x public?", "Type x to confirm"]);
  });
});
