// The welcome banner (Pi's header): the wafer, the TAPELOOP wordmark and its subtitle, then the
// project card and four command hints, or how to start a project. Three widths, as in the mock:
// the full banner (about 85 columns), the compact wordmark with a 2×2 wafer, and plain text below
// about 50 columns.
import { visibleWidth } from "@earendil-works/pi-tui";
import { card, clip, fit } from "./box.ts";
import type { FlowView } from "./flow.ts";
import { finish, type Ink } from "./ink.ts";
import {
  compactWafer,
  renderWafer,
  type WaferFrame,
  type WaferSpec,
  waferFor,
  waferSize,
} from "./wafer.ts";
import { renderWordmark, SUBTITLE, WORDMARK_FULL_WIDTH } from "./wordmark.ts";

/** Below this the banner is plain text. */
export const PLAIN_BELOW = 50;
const MARGIN = 1;
const GAP = 2;

export interface BannerOptions {
  gaps: "thin" | "square";
}

export type BannerSize = "full" | "compact" | "plain";

export function bannerWafer(view: FlowView | undefined): WaferSpec {
  return waferFor(
    view?.inProject && view.stages.length > 0 ? view.stages.map((s) => s.status) : undefined,
  );
}

/** The columns the full banner needs for this wafer. */
export function fullWidth(spec: WaferSpec, ink: Ink, gaps: "thin" | "square"): number {
  return MARGIN + waferSize(spec, ink.caps, gaps).width + GAP + WORDMARK_FULL_WIDTH;
}

export function bannerSize(
  width: number,
  spec: WaferSpec,
  ink: Ink,
  gaps: "thin" | "square",
): BannerSize {
  if (ink.caps.glyphs === "ascii") return width >= PLAIN_BELOW ? "compact" : "plain";
  if (width >= fullWidth(spec, ink, gaps)) return "full";
  return width >= PLAIN_BELOW ? "compact" : "plain";
}

/** The wafer beside the wordmark, with the subtitle under the wordmark. */
function logoBlock(
  width: number,
  size: "full" | "compact",
  spec: WaferSpec,
  frame: WaferFrame,
  ink: Ink,
  gaps: "thin" | "square",
): string[] {
  const wafer = renderWafer(size === "full" ? spec : compactWafer(spec), frame, ink.caps, gaps);
  const waferW = waferSize(size === "full" ? spec : compactWafer(spec), ink.caps, gaps).width;
  const word = renderWordmark(size, ink.caps, ink.appearance);
  const right = [...word, ink.fg("dim", SUBTITLE)];
  const rows = Math.max(wafer.length, right.length);
  const pad = " ".repeat(MARGIN);
  const out: string[] = [];
  for (let i = 0; i < rows; i++) {
    const left = wafer[i] ?? " ".repeat(waferW);
    out.push(clip(`${pad}${left}${" ".repeat(GAP)}${right[i] ?? ""}`, width));
  }
  return out;
}

function stageWord(status: string): string {
  return status === "in-progress" ? "running" : status.replace("-", " ");
}

/** The project card's rows: top module, progress and the next stage. */
function projectRows(view: FlowView, ink: Ink): string[] {
  if (view.note) return [ink.fg("warning", view.note)];
  const rows = [
    view.topModule ? ink.fg("text", view.topModule) : ink.fg("dim", "no top module yet"),
  ];
  const count = `${view.passed} of ${view.total} stages passed`;
  if (view.ready) {
    rows.push(`${ink.fg("dim", `${count} · `)}${ink.fg("success", "ready to submit")}`);
  } else if (view.next) {
    const st = view.next.status === "not-started" ? "" : ` (${stageWord(view.next.status)})`;
    const color =
      view.next.status === "failed"
        ? "error"
        : view.next.status === "in-progress"
          ? "warning"
          : "text";
    rows.push(`${ink.fg("dim", `${count} · next: `)}${ink.fg(color, `${view.next.label}${st}`)}`);
  } else {
    rows.push(ink.fg("dim", count));
  }
  return rows;
}

const PROJECT_HINTS: [string, string][] = [
  ["/dash", "dashboard"],
  ["/pins", "pin planner"],
  ["/doctor", "check the tools"],
  ["/ship", "push and watch CI"],
];

const START_HINTS: [string, string][] = [
  ["/new-project", "create a project"],
  ["/doctor", "check the tools"],
];

/** Command hints in two columns when they fit, else one. */
export function hintLines(hints: readonly [string, string][], width: number, ink: Ink): string[] {
  const cmdW = Math.max(...hints.map(([c]) => c.length));
  const cell = ([c, d]: [string, string]) =>
    `${ink.fg("accent", c.padEnd(cmdW))}  ${ink.fg("dim", d)}`;
  const cellW = Math.max(...hints.map(([, d]) => cmdW + 2 + d.length));
  const two = MARGIN + cellW * 2 + 4 <= width;
  const out: string[] = [];
  if (two) {
    for (let i = 0; i < hints.length; i += 2) {
      const a = hints[i] as [string, string];
      const b = hints[i + 1];
      out.push(clip(`${" ".repeat(MARGIN)}${fit(cell(a), cellW)}    ${b ? cell(b) : ""}`, width));
    }
  } else {
    for (const h of hints) out.push(clip(`${" ".repeat(MARGIN)}${cell(h)}`, width));
  }
  return out;
}

/** The card and hints under the logo. */
function infoBlock(view: FlowView | undefined, width: number, ink: Ink): string[] {
  const w = Math.min(width - MARGIN * 2, 64);
  const pad = (lines: string[]) => lines.map((l) => `${" ".repeat(MARGIN)}${l}`);
  if (view?.inProject) {
    const title = view.title || view.topModule || "untitled project";
    return [
      ...pad(card(ink, w, title, view.tag ?? "", projectRows(view, ink))),
      "",
      ...hintLines(PROJECT_HINTS, width, ink),
    ];
  }
  return [
    ...pad(
      card(ink, w, "No Tiny Tapeout project here", "", [
        `Start one from a template with ${ink.fg("accent", "/new-project")}.`,
        ink.fg("dim", "In a shell: tapeloop new <dir>"),
      ]),
    ),
    "",
    ...hintLines(START_HINTS, width, ink),
  ];
}

/** The whole header. Every line fits within width. */
export function renderBanner(
  view: FlowView | undefined,
  width: number,
  frame: WaferFrame,
  ink: Ink,
  options: BannerOptions,
): string[] {
  const spec = bannerWafer(view);
  const size = bannerSize(width, spec, ink, options.gaps);
  const logo =
    size === "plain"
      ? [
          clip(` ${ink.bold(ink.fg("text", "TapeLoop"))}`, width),
          clip(` ${ink.fg("dim", SUBTITLE)}`, width),
        ]
      : logoBlock(width, size, spec, frame, ink, options.gaps);
  if (width < 12)
    return finish(
      logo.map((l) => clip(l, width)),
      ink,
    );
  return finish(
    [...logo, "", ...infoBlock(view, width, ink)].map((l) =>
      visibleWidth(l) > width ? clip(l, width) : l,
    ),
    ink,
  );
}

/** The one-line header kept on screen once work starts. */
export function compactHeader(
  view: FlowView | undefined,
  width: number,
  mark: string,
  ink: Ink,
): string {
  return finish([compactLine(view, width, mark, ink)], ink)[0] as string;
}

function compactLine(view: FlowView | undefined, width: number, mark: string, ink: Ink): string {
  const name = ink.bold(ink.fg("text", "TapeLoop"));
  if (!view?.inProject) return clip(` ${mark} ${name}`, width);
  const parts = [view.title || "untitled", view.topModule].filter(Boolean).join(" · ");
  const tag = view.tag ? ink.fg("dim", ` · ${view.tag}`) : "";
  return clip(` ${mark} ${name}  ${ink.fg("text", parts)}${tag}`, width);
}
