// Spike only. Shows that the bundled package loads and can brand the TUI.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
  pi.registerCommand("tapeloop-ping", {
    description: "Spike: proves the TapeLoop package is loaded",
    handler: async (_args, ctx) => {
      if (ctx.hasUI) ctx.ui.notify("tapeloop package loaded", "info");
    },
  });
  pi.on("session_start", async (_event, ctx) => {
    if (process.env.TAPELOOP_SPIKE_LOG) {
      const { appendFileSync } = await import("node:fs");
      appendFileSync(process.env.TAPELOOP_SPIKE_LOG, `session_start mode=${ctx.mode} hasUI=${ctx.hasUI}\n`);
    }
    if (ctx.mode === "tui") {
      ctx.ui.setHeader((_tui, theme) => ({
        render: () => [theme.fg("accent", "TapeLoop") + theme.fg("dim", "  chip design agent for Tiny Tapeout")],
        invalidate() {},
      }));
    }
    if (ctx.hasUI) ctx.ui.setTitle("TapeLoop");
  });
}
