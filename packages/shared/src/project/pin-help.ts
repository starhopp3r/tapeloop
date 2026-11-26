/**
 * The Pins step's information view (ADR 0006, Amendments, 2026-11-26): what the pins are, in plain
 * words, from Tiny Tapeout's pages and the template's own files. The text is data
 * (data/pin-help.json): every block names its sources, each with the text it quotes and the date
 * it was checked, and `when` picks blocks by the template's PDK or kind, so a template never shows
 * another PDK's electrical figures. The new-project form (form.ts) and /pins show the same facts,
 * and differ only in the sentences about the place itself (`place`); the pin-planning skill reads
 * them as a generated reference (scripts/generate-docs.ts).
 */
import { createHash } from "node:crypto";
import { readDataJson } from "../data.js";
import type { Template } from "../templates.js";

/** One block of an information view. */
export interface InfoBlock {
  kind: "heading" | "text" | "bullet" | "example" | "source";
  text: string;
  /** In the limits section (electrical figures), which tests check per PDK. */
  limits?: boolean;
}

/** An information view's content: any step of the new-project form, or /pins, can show one. */
export interface InfoDoc {
  title: string;
  blocks: InfoBlock[];
}

export interface HelpSource {
  /** A Tiny Tapeout page, a file of the template at its pinned commit, or TapeLoop's own code. */
  kind: "page" | "template" | "tapeloop";
  /** A page's address. */
  url?: string;
  /** A template file's path in its repository, or a TapeLoop file's path in this repository. */
  path?: string;
  /** When the source was read for this text (YYYY-MM-DD). */
  checked: string;
  /** A page's text (pageText) as SHA-256 when checked: the weekly report says when it changes. */
  sha256?: string;
}

export interface HelpCite {
  source: string;
  /** Text the source holds, whitespace aside: the fact the block rests on. */
  quote: string;
}

/** Where the view is shown: the form's Pins step, /pins, or the skill's generated reference. */
export type HelpPlace = "form" | "pins" | "reference";
export const HELP_PLACES: readonly HelpPlace[] = ["form", "pins", "reference"];

export interface HelpWhen {
  pdk?: string[];
  pdkNot?: string[];
  kind?: string[];
  /** Sentences about the place itself: shown only there. */
  place?: HelpPlace[];
}

export interface HelpBlock {
  kind: "text" | "bullet" | "example";
  text: string;
  when?: HelpWhen;
  sources: HelpCite[];
}

export interface HelpSection {
  heading: string;
  /** Electrical figures, which belong to one PDK's pads. */
  limits?: boolean;
  when?: HelpWhen;
  blocks: HelpBlock[];
}

export interface PinHelpData {
  /** The view's title in each place. */
  titles: Record<HelpPlace, string>;
  sources: Record<string, HelpSource>;
  sections: HelpSection[];
}

let cached: PinHelpData | undefined;

/** Reads data/pin-help.json, checking that every block cites known sources with a quote. */
export function loadPinHelp(dir?: string): PinHelpData {
  if (dir === undefined && cached) return cached;
  const raw = readDataJson("pin-help.json", dir) as PinHelpData;
  const problems = pinHelpProblems(raw);
  if (problems.length > 0) throw new Error(`data/pin-help.json: ${problems.join("; ")}`);
  if (dir === undefined) cached = raw;
  return raw;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** What is wrong with the data's shape: an empty list when every fact has a source and a date. */
export function pinHelpProblems(data: PinHelpData): string[] {
  const problems: string[] = [];
  for (const place of HELP_PLACES)
    if (typeof data.titles?.[place] !== "string" || data.titles[place] === "")
      problems.push(`no title for ${place}`);
  for (const [id, s] of Object.entries(data.sources ?? {})) {
    if (!DATE.test(s.checked ?? "")) problems.push(`source ${id} has no checked date`);
    if (s.kind === "page" && !/^https:\/\//.test(s.url ?? ""))
      problems.push(`page ${id} has no url`);
    if (s.kind !== "page" && !s.path) problems.push(`source ${id} has no path`);
  }
  (data.sections ?? []).forEach((section, i) => {
    if (!section.heading) problems.push(`section ${i} has no heading`);
    section.blocks.forEach((b, j) => {
      const where = `"${section.heading}" block ${j}`;
      if (!b.text) problems.push(`${where} has no text`);
      if (!b.sources?.length) problems.push(`${where} has no source`);
      for (const c of b.sources ?? []) {
        if (!data.sources[c.source]) problems.push(`${where} cites unknown source ${c.source}`);
        if (!c.quote) problems.push(`${where} cites ${c.source} without a quote`);
      }
    });
  });
  return problems;
}

function applies(when: HelpWhen | undefined, template: Template, place: HelpPlace): boolean {
  if (!when) return true;
  if (when.place && !when.place.includes(place)) return false;
  if (when.pdk && !when.pdk.includes(template.pin.pdk)) return false;
  if (when.pdkNot?.includes(template.pin.pdk)) return false;
  if (when.kind && !when.kind.includes(template.kind)) return false;
  return true;
}

/** The sections and blocks a template shows in a place, in order. */
export function pinHelpSections(
  template: Template,
  place: HelpPlace = "form",
  data: PinHelpData = loadPinHelp(),
): { section: HelpSection; blocks: HelpBlock[] }[] {
  return data.sections
    .filter((s) => applies(s.when, template, place))
    .map((section) => ({
      section,
      blocks: section.blocks.filter((b) => applies(b.when, template, place)),
    }))
    .filter((s) => s.blocks.length > 0);
}

/** Where a source is, for this template: a page's address, or the file at the pinned commit. */
export function sourceUrl(source: HelpSource, template: Template): string {
  if (source.kind === "page") return source.url as string;
  if (source.kind === "template")
    return `${template.repository}/blob/${template.pin.commit}/${source.path}`;
  return source.path as string;
}

function fill(text: string, template: Template): string {
  const ua = template.pinout.ua ?? 0;
  return text
    .replaceAll("{pdk}", template.pin.pdk)
    .replaceAll("{uaCount}", String(ua))
    .replaceAll("{uaLast}", String(Math.max(0, ua - 1)));
}

/**
 * The view for a template: the sections in order, then where the facts came from (each page's
 * address, and the template's files at their pinned commit) with the dates checked. TapeLoop's own
 * files are cited in the data but not listed: they describe TapeLoop, not the chip.
 */
export function pinHelp(
  template: Template,
  place: HelpPlace = "form",
  data: PinHelpData = loadPinHelp(),
): InfoDoc {
  const blocks: InfoBlock[] = [];
  const used = new Set<string>();
  for (const { section, blocks: shown } of pinHelpSections(template, place, data)) {
    const limits = section.limits ? { limits: true } : {};
    blocks.push({ kind: "heading", text: section.heading, ...limits });
    for (const b of shown) {
      blocks.push({ kind: b.kind, text: fill(b.text, template), ...limits });
      for (const c of b.sources) used.add(c.source);
    }
  }
  blocks.push({ kind: "heading", text: "Where this came from" });
  const pages = [...used].filter((id) => data.sources[id]?.kind === "page");
  for (const id of pages) {
    const s = data.sources[id] as HelpSource;
    blocks.push({ kind: "source", text: `${s.url}, checked ${s.checked}` });
  }
  const files = [...used].filter((id) => data.sources[id]?.kind === "template");
  if (files.length > 0) {
    const checked = files.map((id) => (data.sources[id] as HelpSource).checked).sort()[0];
    const paths = files.map((id) => (data.sources[id] as HelpSource).path).join(" and ");
    blocks.push({
      kind: "source",
      text: `The template's ${paths}: ${template.repository} at ${template.pin.commit.slice(0, 7)}, checked ${checked}`,
    });
  }
  return { title: data.titles[place], blocks };
}

/** Words in the view before its limits and sources: the length the text aims to keep under 200. */
export function wordsBeforeLimits(doc: InfoDoc): number {
  const before: InfoBlock[] = [];
  for (const b of doc.blocks) {
    if (b.limits || (b.kind === "heading" && b.text === "Where this came from")) break;
    before.push(b);
  }
  return before
    .map((b) => b.text)
    .join(" ")
    .split(/\s+/)
    .filter(Boolean).length;
}

// ---------------------------------------------------------------------------------------------
// The sources' text, for checking quotes and noticing changes (scripts/upstream-report.ts).

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  ndash: "–",
  mdash: "—",
  hellip: "…",
};

/** Whitespace collapsed to single spaces, trimmed: how quotes are compared. */
export function squash(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * A tinytapeout.com page's own text: the content area (from `<div id="body-inner">` to its
 * footer), tags removed, entities decoded and whitespace collapsed. A page without that area is
 * taken whole.
 */
export function pageText(html: string): string {
  let s = html;
  const start = s.indexOf('<div id="body-inner">');
  if (start >= 0) {
    s = s.slice(start);
    const end = s.search(/<footer\b|<div id="navigation">/);
    if (end >= 0) s = s.slice(0, end);
  }
  s = s
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(Number.parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, name: string) => ENTITIES[name.toLowerCase()] ?? m);
  return squash(s);
}

/** SHA-256 of a source's text, as recorded in `sha256`. */
export function textSha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/**
 * The quotes a source's text no longer holds. With a template, only the blocks it shows in some
 * place: a template file is checked against what that template's views rest on.
 */
export function missingQuotes(
  data: PinHelpData,
  sourceId: string,
  text: string,
  template?: Template,
): string[] {
  const have = squash(text);
  const quotes = new Set<string>();
  const blocks = template
    ? HELP_PLACES.flatMap((place) => pinHelpSections(template, place, data)).flatMap(
        (s) => s.blocks,
      )
    : data.sections.flatMap((s) => s.blocks);
  for (const b of blocks) for (const c of b.sources) if (c.source === sourceId) quotes.add(c.quote);
  return [...quotes].filter((q) => !have.includes(squash(q)));
}
