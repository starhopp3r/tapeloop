// The flow rail, a widget above the editor: one node per stage on a track, its short label under
// it, solid links between finished stages and dotted links ahead. Node shape says the stage's role
// and its fill says the status:
//
//              passed  running  failed  not started  stale  local and CI disagree
//   design       ●        ◉        ✗         ○          ◌            ◐
//   advisory     ◆        ◈        ✗         ◇          ◌            ◐      (label dim, italic)
//   setup        ■        ▣        ✗         □          ◌            ◐
//   submit       ◎ ready                     ○ not ready
//
// An advisory stage that has not passed does not break the track: links run through it, because it
// never holds the flow back. Narrow screens wrap the rail into balanced tracks.
import type { StageStatus } from "@tapeloop/shared";
import { clip } from "./box.ts";
import type { FlowStage, FlowView } from "./flow.ts";
import { finish, type Ink, type InkColor } from "./ink.ts";

/** Columns per node: the node and six link characters, or its label and the space after it. */
export const PITCH = 7;
const LINK = PITCH - 1;

export interface RailNode {
  short: string;
  status: StageStatus;
  role: "design" | "setup" | "submit";
  advisory: boolean;
  disagreement: boolean;
  ready?: boolean;
}

type Shape = { passed: string; running: string; notStarted: string };

const SHAPES: Record<"unicode" | "ascii", Record<"design" | "advisory" | "setup", Shape>> = {
  unicode: {
    design: { passed: "●", running: "◉", notStarted: "○" },
    advisory: { passed: "◆", running: "◈", notStarted: "◇" },
    setup: { passed: "■", running: "▣", notStarted: "□" },
  },
  ascii: {
    design: { passed: "*", running: "@", notStarted: "o" },
    advisory: { passed: "+", running: "@", notStarted: "?" },
    setup: { passed: "#", running: "@", notStarted: "_" },
  },
};

const MARKS = {
  unicode: { failed: "✗", stale: "◌", disagree: "◐", ready: "◎", solid: "━", dotted: "┄" },
  ascii: { failed: "x", stale: "~", disagree: "!", ready: "$", solid: "=", dotted: "-" },
};

/** A node's glyph and colour. */
export function nodeGlyph(node: RailNode, glyphs: "unicode" | "ascii"): [string, InkColor] {
  const m = MARKS[glyphs];
  if (node.role === "submit") {
    return node.ready ? [m.ready, "success"] : [SHAPES[glyphs].design.notStarted, "dim"];
  }
  if (node.disagreement) return [m.disagree, "error"];
  const shape = SHAPES[glyphs][node.advisory ? "advisory" : node.role];
  switch (node.status) {
    case "passed":
      return [shape.passed, "success"];
    case "in-progress":
      return [shape.running, "warning"];
    case "failed":
      return [m.failed, "error"];
    case "stale":
      return [m.stale, "warning"];
    default:
      return [shape.notStarted, "dim"];
  }
}

export function railNodes(view: FlowView): RailNode[] {
  const nodes: RailNode[] = view.stages.map((s: FlowStage) => ({
    short: s.short,
    status: s.status,
    role: s.role,
    advisory: s.advisory,
    disagreement: s.disagreement,
  }));
  nodes.push({
    short: "submit",
    status: view.ready ? "passed" : "not-started",
    role: "submit",
    advisory: false,
    disagreement: false,
    ready: view.ready,
  });
  return nodes;
}

const reached = (n: RailNode) => n.status !== "not-started";

/**
 * Whether the link from nodes[i] to nodes[i + 1] is solid: the stage before it passed and the one
 * after it has started. An advisory stage that has not passed is looked through on either side.
 */
export function solidLink(nodes: readonly RailNode[], i: number): boolean {
  let a = i;
  while (a >= 0 && nodes[a]?.advisory && nodes[a]?.status !== "passed") a--;
  let b = i + 1;
  while (b < nodes.length && nodes[b]?.advisory && nodes[b]?.status !== "passed") b++;
  const from = nodes[a];
  const to = nodes[b];
  if (!from || !to) return false;
  return from.status === "passed" && reached(to);
}

/** How many tracks the rail needs at this width, and nodes per track. */
export function railTracks(count: number, width: number): { tracks: number; per: number } {
  const maxPer = Math.max(1, Math.floor(width / PITCH));
  const tracks = Math.ceil(count / maxPer);
  return { tracks, per: Math.ceil(count / tracks) };
}

export function renderRail(view: FlowView | undefined, width: number, ink: Ink): string[] {
  if (!view?.inProject || view.stages.length === 0) return [];
  const nodes = railNodes(view);
  const g = ink.caps.glyphs;
  if (width < PITCH * 2) {
    return finish([clip(` ${view.passed}/${view.total} ${MARKS[g].solid}`, width)], ink);
  }
  const { per } = railTracks(nodes.length, width);
  const lines: string[] = [];
  for (let start = 0; start < nodes.length; start += per) {
    let track = " ";
    let labels = " ";
    const end = Math.min(nodes.length, start + per);
    for (let i = start; i < end; i++) {
      const node = nodes[i] as RailNode;
      const [glyph, color] = nodeGlyph(node, g);
      track += ink.fg(color, glyph);
      if (i < end - 1) {
        track += solidLink(nodes, i)
          ? ink.fg("success", MARKS[g].solid.repeat(LINK))
          : ink.fg("dim", MARKS[g].dotted.repeat(LINK));
      }
      const label = node.short.padEnd(PITCH).slice(0, i < end - 1 ? PITCH : node.short.length);
      const labelColor: InkColor = node.disagreement
        ? "error"
        : node.advisory
          ? "dim"
          : node.status === "not-started" && !node.ready
            ? "dim"
            : "text";
      labels += node.advisory ? ink.italic(ink.fg(labelColor, label)) : ink.fg(labelColor, label);
    }
    lines.push(clip(track, width), clip(labels, width));
  }
  return finish(lines, ink);
}
