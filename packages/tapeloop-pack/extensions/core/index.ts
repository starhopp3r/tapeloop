// Core extension: session start, project creation (/new-project), the project model and the
// tt_status tool. The model (project.ts) is what other extensions use to read and record status.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readUiSettings, settingsPath, writeUiSetting } from "../ui/settings.ts";
import { registerNewProject } from "./new-project.ts";
import { projectModel } from "./project.ts";
import { registerTtStatus } from "./tt-status.ts";

const PACK_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

function readPackVersion(): string {
  const pkg = JSON.parse(readFileSync(join(PACK_ROOT, "package.json"), "utf8")) as {
    version?: unknown;
  };
  return typeof pkg.version === "string" ? pkg.version : "unknown";
}

export default function core(pi: ExtensionAPI) {
  const version = readPackVersion();
  const model = projectModel(pi.events);
  registerNewProject(pi);
  registerTtStatus(pi, model);

  // Announce the project's state when a session starts, and again after each agent run, whose
  // edits may have made results stale. refresh() only announces real changes.
  pi.on("agent_end", async (_event, ctx) => {
    model.refresh(ctx.cwd);
  });

  pi.registerCommand("tapeloop", {
    description:
      "Show the loaded TapeLoop pack version; /tapeloop motion on|off turns the wafer's movement on or off",
    getArgumentCompletions: (prefix) =>
      ["motion on", "motion off"]
        .filter((v) => v.startsWith(prefix))
        .map((v) => ({ value: v, label: v })),
    handler: async (args, ctx) => {
      const motion = /^motion\s+(on|off)$/.exec(args.trim());
      let message = `TapeLoop pack ${version}`;
      if (motion) {
        writeUiSetting("motion", motion[1] === "on");
        message = `Wafer movement ${motion[1]} (ui.motion in ${settingsPath()}); it applies from the next session.`;
      } else if (args.trim() === "motion") {
        message = `Wafer movement is ${readUiSettings().motion ? "on" : "off"}. /tapeloop motion on|off changes it.`;
      }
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

  // The header, rail and footer belong to the ui extension (extensions/ui).
  pi.on("session_start", async (_event, ctx) => {
    model.refresh(ctx.cwd);
    if (ctx.hasUI) ctx.ui.setTitle("TapeLoop");
  });
}
