// Core extension: session start, project creation (/new-project), the project model, the
// tt_status tool, the agent's way to name pins (tt_pins), and the project's shuttle choice
// (/shuttle, tt_shuttle_choice). The model (project.ts) is what other extensions use to read and record status.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { withoutPiAttribution } from "@tapeloop/shared";
import { registerArtTool } from "./art-tool.ts";
import { registerLiveInfo } from "./live-info.ts";
import { formatLoaded, loadedResources } from "./loaded.ts";
import { registerNewProject } from "./new-project.ts";
import { registerOpenProject } from "./open-project.ts";
import { registerPinsTool } from "./pins-tool.ts";
import { projectModel } from "./project.ts";
import { registerShuttle } from "./shuttle.ts";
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
  const live = registerLiveInfo(pi, (cwd) => {
    const identity = model.status(cwd).identity;
    if (!identity.template) return undefined;
    const choice = identity.manifest?.shuttleChoice;
    return { templateId: identity.template.id, ...(choice ? { choice } : {}) };
  });
  registerNewProject(pi, live);
  registerOpenProject(pi);
  registerTtStatus(pi, model);
  registerArtTool(pi, model);
  registerPinsTool(pi, model);
  registerShuttle(pi, model);

  // Pi 1.7.0 attributes provider requests to Pi always; TapeLoop keeps that off unless the user
  // opted in (ADR 0001, Amendments, 2026-12-04).
  pi.on("before_provider_headers", (event) => {
    withoutPiAttribution(event.headers);
  });

  // Announce the project's state when a session starts, and again after each agent run, whose
  // edits may have made results stale. refresh() only announces real changes.
  pi.on("agent_end", async (_event, ctx) => {
    model.refresh(ctx.cwd);
  });

  pi.registerCommand("tapeloop", {
    description:
      "Show the TapeLoop pack version, its loaded extensions and skill count (skills: list the skills)",
    getArgumentCompletions: (prefix) =>
      "skills".startsWith(prefix.trim())
        ? [{ value: "skills", label: "skills", description: "List the loaded skills" }]
        : null,
    handler: async (args, ctx) => {
      const arg = args.trim();
      const loaded = loadedResources(pi.getCommands(), pi.getAllTools(), PACK_ROOT);
      const message =
        arg === "" || arg === "skills"
          ? formatLoaded(version, loaded, arg === "skills")
          : `Usage: /tapeloop [skills] (unknown argument "${arg}")`;
      if (ctx.hasUI) {
        ctx.ui.notify(message, arg === "" || arg === "skills" ? "info" : "warning");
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
