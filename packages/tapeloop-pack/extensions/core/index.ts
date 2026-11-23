// Core extension: session start, project creation (/new-project) and project detection.
// Project detection is a stub until the session that builds it.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { registerNewProject } from "./new-project.ts";

const PACK_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

function readPackVersion(): string {
  const pkg = JSON.parse(readFileSync(join(PACK_ROOT, "package.json"), "utf8")) as {
    version?: unknown;
  };
  return typeof pkg.version === "string" ? pkg.version : "unknown";
}

export default function core(pi: ExtensionAPI) {
  const version = readPackVersion();
  registerNewProject(pi);

  pi.registerCommand("tapeloop", {
    description: "Show the loaded TapeLoop pack version",
    handler: async (_args, ctx) => {
      const message = `TapeLoop pack ${version}`;
      if (ctx.hasUI) {
        ctx.ui.notify(message, "info");
        return;
      }
      // Print and JSON modes: Pi keeps stdout for its own output and sends extension writes to
      // stderr (takeOverStdout in Pi's core/output-guard.js), so write there directly. Wait for
      // the write: piped output is asynchronous on macOS and Pi exits soon after the handler.
      await new Promise<void>((resolve) => process.stderr.write(`${message}\n`, () => resolve()));
    },
  });

  pi.on("session_start", async (_event, ctx) => {
    if (ctx.mode === "tui") {
      ctx.ui.setHeader(
        (_tui, theme) =>
          new Text(
            `${theme.fg("accent", "TapeLoop")}${theme.fg("dim", "  chip design for Tiny Tapeout (placeholder header)")}`,
            1,
            0,
          ),
      );
    }
    if (ctx.hasUI) ctx.ui.setTitle("TapeLoop");
  });
}
