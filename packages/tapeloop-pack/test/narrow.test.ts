// The parts of the screen that are not panels at narrow widths (ADR 0006, Amendments, 2026-11-27):
// the banner, the compact header, the flow rail and the footer never draw a line wider than the
// screen, and shorten in a set order. The folded activity view's rows are tested in activity.test.ts.
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { detectProject, loadTemplates, projectStatus } from "@tapeloop/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isolateGit, tempDir } from "../../shared/test/helpers.ts";
import { compactHeader, renderBanner } from "../extensions/ui/banner.ts";
import { type FlowView, flowView } from "../extensions/ui/flow.ts";
import { FOOTER_DROP_ORDER, renderFooter } from "../extensions/ui/footer.ts";
import { ink } from "../extensions/ui/ink.ts";
import { renderRail } from "../extensions/ui/rail.ts";
import { loadTheme } from "../extensions/ui/themes.ts";
import { buildState, TEMPLATE_IDS, UI_STATES } from "./ui-states.ts";

const k = ink(loadTheme("tapeloop-dark"), { color: "truecolor", glyphs: "unicode" });
const PI = {
  model: "claude-opus-5-5",
  thinking: "medium",
  contextPercent: 12.3,
  tokensIn: 12000,
  tokensOut: 3400,
  branch: "main",
  statuses: [],
  subagents: { tokensIn: 5000, tokensOut: 900, cost: 0.12 },
};
const tmp = tempDir("tapeloop-narrow-");
let restore: () => void;
const views: FlowView[] = [];
beforeAll(() => {
  restore = isolateGit(tmp.path);
  for (const t of TEMPLATE_IDS)
    for (const s of UI_STATES)
      views.push(
        flowView(projectStatus(detectProject(buildState(t, s, tmp.path), loadTemplates()))),
      );
});
afterAll(() => {
  restore();
  tmp.cleanup();
});

describe("the banner, the compact header, the rail and the footer at every width", () => {
  it("never draw a line wider than the screen, from 8 to 140 columns", () => {
    const problems: string[] = [];
    for (const v of views)
      for (let w = 8; w <= 140; w++) {
        const parts: [string, string[]][] = [
          ["banner", renderBanner(v, w, k, {})],
          ["header", [compactHeader(v, w, k) ?? ""]],
          ["rail", renderRail(v, w, k)],
          ["footer", renderFooter(v, w, k, PI)],
        ];
        for (const [name, lines] of parts)
          for (const l of lines)
            if (visibleWidth(l) > w) problems.push(`${name} at ${w}: ${visibleWidth(l)} wide`);
      }
    expect(problems).toEqual([]);
  });

  it("the footer drops its parts in one order: Pi's figures, then the harden's figures, then CI; the stage stays", () => {
    const v = views.find((x) => x.inProject && x.harden && x.ci.seen > 0) ?? views[0];
    if (!v) throw new Error("no view");
    const marks: Record<string, RegExp> = {
      branch: /\bmain\b/,
      used: /↑12k/,
      ctx: /ctx/,
      sub: /sub-agents/,
      model: /claude-opus/,
      layout: /util|harden|no harden yet|DRC/,
      ci: /CI /,
    };
    let previous = new Set(Object.keys(marks));
    for (let w = 160; w >= 20; w--) {
      const line = stripTerminalSequences(renderFooter(v, w, k, PI)[0] ?? "");
      // The stage is the first part; the others follow it.
      const rest = line.trim().split(" · ").slice(1).join(" · ");
      const present = new Set(Object.keys(marks).filter((m) => marks[m]?.test(rest)));
      // Nothing comes back as the screen narrows, and what goes, goes in FOOTER_DROP_ORDER.
      for (const m of present) expect(previous.has(m), `${m} came back at ${w}`).toBe(true);
      const gone = FOOTER_DROP_ORDER.filter((m) => !present.has(m));
      const firstKept = FOOTER_DROP_ORDER.findIndex((m) => present.has(m));
      if (firstKept >= 0)
        for (const m of gone)
          expect(FOOTER_DROP_ORDER.indexOf(m), `${m} dropped before others at ${w}`).toBeLessThan(
            firstKept,
          );
      previous = present;
      // No part is cut mid-word while a part could still be dropped.
      if (present.size > 0) expect(line.trimEnd().endsWith("…"), `${w}: ${line}`).toBe(false);
    }
  });
});
