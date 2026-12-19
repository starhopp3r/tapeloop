// biome-ignore-all lint/suspicious/noControlCharactersInRegex: these tests match terminal escape sequences.
// A template's card, as the new-project form shows it for the highlighted template.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { loadTemplates } from "@tapeloop/shared";
import { describe, expect, it } from "vitest";
import { ROUND, SQUARE } from "../extensions/ui/box.ts";
import {
  type CardTheme,
  cardNeed,
  renderCard,
  settingsCaps,
} from "../extensions/ui/template-card.ts";
import { boxProblems } from "./box-geometry.ts";

/** A theme that marks accent with a zero-width ANSI colour, so tests can see what is highlighted. */
const ACCENT = "\x1b[36m";
const theme: CardTheme = {
  fg: (color, text) => (color === "accent" ? `${ACCENT}${text}\x1b[39m` : text),
  bold: (text) => `\x1b[1m${text}\x1b[22m`,
};
const templates = loadTemplates();
/** The recorded status's date as the card writes it ("5 December"): each template's own check. */
const asOf = (t: (typeof templates)[number]) =>
  new Date(`${t.pin.shuttleStatus.checked}T12:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });

describe("renderCard", () => {
  it("shows the label, PDK, kind, the workflows' shuttle, the shuttles open for the PDK and how old they are, and the summary", () => {
    for (const [i, t] of templates.entries()) {
      const text = renderCard(t, i, false, 200, theme, ROUND).join("\n");
      expect(text).toContain(`${i + 1}  ${t.label}`);
      expect(text).toContain(`PDK ${t.pin.pdk} · ${t.kind} · workflows name ${t.pin.shuttle}`);
      // No source read in unit tests: the recorded status, dated (ADR 0011).
      expect(text).toMatch(
        new RegExp(
          `(Open on ${t.pin.pdk}, closing in \\d+ days, \\d+ [A-Z][a-z]+(?: \\d{4})? \\(as of ${asOf(t)}\\):.*\\n.*· ${t.pin.shuttle} open|No shuttle is open on ${t.pin.pdk}. Next: ${t.pin.shuttle}, not open yet, expected [A-Z][a-z]+ \\d{4} · as of ${asOf(t)})`,
        ),
      );
      expect(text).toContain(t.summary);
    }
  });

  it("colours a selected card's whole border, corners included, and keeps its shape", () => {
    const t = templates[0] as (typeof templates)[number];
    const on = renderCard(t, 0, true, 60, theme, ROUND);
    const off = renderCard(t, 0, false, 60, theme, ROUND);
    expect(on.map(stripTerminalSequences)).toEqual(off.map(stripTerminalSequences));
    const bare = (l: string) =>
      l.replace(/\x1b\[36m[^\x1b]*\x1b\[39m/g, "").replace(/\x1b\[[0-9;]*m/g, "");
    for (const l of on) expect(bare(l)).not.toMatch(/[╭╮╰╯─│]/);
    for (const l of off.slice(1)) expect(bare(l)).toMatch(/[╰╯│]/);
  });

  it("draws joined corners and exact widths, round and square, from 24 to 140 columns", () => {
    for (const frame of [ROUND, SQUARE]) {
      for (let w = 24; w <= 140; w++) {
        for (const [i, t] of templates.entries()) {
          const lines = renderCard(t, i, i === 1, w, theme, frame);
          expect(boxProblems(lines), `${w}`).toEqual([]);
          for (const l of lines) expect(visibleWidth(l)).toBe(w);
        }
      }
    }
    expect(
      stripTerminalSequences(
        renderCard(templates[0] as never, 0, false, 80, theme, SQUARE).join(""),
      ),
    ).not.toMatch(/[╭╮╰╯]/);
  }, 60_000);

  it("wraps a long summary instead of cutting it off", () => {
    const t = templates[2] as (typeof templates)[number];
    const text = renderCard(t, 2, false, 50, theme, ROUND).join(" ");
    for (const word of t.summary.split(" ")) expect(text).toContain(word);
  });

  it("needs the width of its widest title or fact line", () => {
    const need = cardNeed(templates);
    for (const [i, t] of templates.entries()) {
      const text = stripTerminalSequences(renderCard(t, i, false, need, theme, ROUND).join("\n"));
      expect(text).toContain(`PDK ${t.pin.pdk}`);
      expect(text).not.toMatch(/…/);
    }
  });
});

describe("settingsCaps", () => {
  it("carries ui.corners to the form and its cover, round when unset", () => {
    const dir = mkdtempSync(join(tmpdir(), "tapeloop-corners-"));
    try {
      const file = join(dir, "tapeloop.json");
      writeFileSync(file, JSON.stringify({ ui: { corners: "square" } }));
      expect(settingsCaps(file).corners).toBe("square");
      writeFileSync(file, "{}");
      expect(settingsCaps(file).corners).toBe("round");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
