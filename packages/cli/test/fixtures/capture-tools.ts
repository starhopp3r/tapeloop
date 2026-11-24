// Test-only Pi extension for UI captures: a stand-in for tt_harden. A real harden needs Docker and a
// PDK; this one streams the same details (tool, stage, progress) and is drawn by TapeLoop's own
// renderer for tt_harden, so a capture shows what a running or failed harden looks like.
// TAPELOOP_CAPTURE_OUTCOME: "running" (default; streams until cancelled) or "failed".
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { detectCaps } from "../../../tapeloop-pack/extensions/ui/caps.ts";
import { chipRenderers } from "../../../tapeloop-pack/extensions/ui/renderers.ts";

const STEPS = [
  "Verilator.Lint",
  "Yosys.Synthesis",
  "OpenROAD.Floorplan",
  "OpenROAD.GlobalPlacement",
  "OpenROAD.CTS",
  "OpenROAD.GlobalRouting",
  "OpenROAD.DetailedRouting",
];

export default function captureTools(pi: ExtensionAPI) {
  pi.registerTool({
    name: "capture_harden",
    label: "Harden (capture stand-in)",
    description: "Test stand-in for tt_harden used by UI captures.",
    parameters: Type.Object({}),
    ...chipRenderers("tt_harden", detectCaps()),
    async execute(_id, _params, signal, onUpdate) {
      const details = (progress: string) => ({
        tool: "tt_harden",
        status: "running" as const,
        stage: "harden",
        progress,
      });
      if (process.env.TAPELOOP_CAPTURE_OUTCOME === "failed") {
        return {
          content: [{ type: "text", text: "harden failed in OpenROAD.GlobalPlacement" }],
          details: {
            tool: "tt_harden",
            status: "failed",
            stage: "harden",
            run: ".tapeloop/runs/20261124T090300Z-harden",
            headline: "harden failed in OpenROAD.GlobalPlacement",
            summary: {
              stage: "harden",
              passed: false,
              failedAt: "OpenROAD.GlobalPlacement",
              utilisationPct: 104.6,
              drc: {},
              warnings: [],
              errors: [{ message: "Utilisation is above 100%: the design does not fit the tile." }],
              reports: "",
            },
          },
          isError: true,
        };
      }
      let step = 0;
      for (const name of STEPS) {
        step += 5;
        const text = `Harden: step ${step} of 74, ${name}`;
        onUpdate?.({ content: [{ type: "text", text }], details: details(text) });
        await new Promise((r) => setTimeout(r, 150));
      }
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, 120_000);
        signal?.addEventListener("abort", () => {
          clearTimeout(t);
          resolve();
        });
      });
      return {
        content: [{ type: "text", text: "cancelled" }],
        details: { tool: "tt_harden", status: "cancelled" },
      };
    },
  });
}
