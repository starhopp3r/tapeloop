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
  /**
   * A Tiny Tapeout page, Tiny Tapeout's API (quotes are field names), a file of the template at its
   * pinned commit, or TapeLoop's own code.
   */
  kind: "page" | "api" | "template" | "tapeloop";
  /** A page's address. */
  url?: string;
  /** A template file's path in its repository, or a TapeLoop file's path in this repository. */
  path?: string;
  /** When the source was read for this text (YYYY-MM-DD). */
  checked: string;
  /**
   * A page's text (pageText) as SHA-256 when checked: the weekly report says when it changes.
   * Absent for a source that changes with every shuttle (the chips page, the API): only its quotes
   * are checked.
   */
  sha256?: string;
}

export interface HelpCite {
  source: string;
  /** Text the source holds, whitespace aside: the fact the block rests on. */
  quote: string;
}

/**
 * Where a view is shown: a step of the new-project form, /pins, /shuttle, or a skill's generated
 * reference. For the pins: `plan` is the form's Pins step (plan later or name now), `form` its pin
 * names step (ADR 0002, Amendments, 2026-11-27).
 */
export type HelpPlace = "form" | "plan" | "pins" | "shuttle" | "reference";
/** The pin information's places. */
export const HELP_PLACES: readonly HelpPlace[] = ["form", "plan", "pins", "reference"];
/** The shuttle information's places (data/shuttle-help.json). */
export const SHUTTLE_HELP_PLACES: readonly HelpPlace[] = ["form", "shuttle", "reference"];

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

/** An address TapeLoop shows, pinned with the source that gives it (data/shuttle-help.json). */
export interface HelpLink {
  /** The address; `{id}` stands for a shuttle id. */
  url: string;
  source: string;
  /** Text the source's own text holds, naming the address. */
  quote?: string;
  /** Markup the source's HTML holds (for an address only in a link). */
  html?: string;
}

export interface PinHelpData {
  /** The view's title in each place. */
  titles: Partial<Record<HelpPlace, string>>;
  /**
   * Brief places: they show only the sections whose `when.place` names them, not every shared one
   * (the form's Pins choice, which explains the choice, not every pin).
   */
  brief?: HelpPlace[];
  sources: Record<string, HelpSource>;
  sections: HelpSection[];
  links?: Record<string, HelpLink>;
}

const cached = new Map<string, PinHelpData>();

function loadHelp(
  name: "pin-help.json" | "shuttle-help.json",
  places: readonly HelpPlace[],
  dir?: string,
): PinHelpData {
  const hit = dir === undefined ? cached.get(name) : undefined;
  if (hit) return hit;
  const raw = readDataJson(name, dir) as PinHelpData;
  const problems = pinHelpProblems(raw, places);
  if (problems.length > 0) throw new Error(`data/${name}: ${problems.join("; ")}`);
  if (dir === undefined) cached.set(name, raw);
  return raw;
}

/** Reads data/pin-help.json, checking that every block cites known sources with a quote. */
export function loadPinHelp(dir?: string): PinHelpData {
  return loadHelp("pin-help.json", HELP_PLACES, dir);
}

/** Reads data/shuttle-help.json, with the same checks, and its links. */
export function loadShuttleHelp(dir?: string): PinHelpData {
  return loadHelp("shuttle-help.json", SHUTTLE_HELP_PLACES, dir);
}

/** A pinned address from data/shuttle-help.json, with `{id}` filled in when given. */
export function shuttleHelpLink(key: "prepurchase" | "shuttlePage", id?: string): string {
  const link = loadShuttleHelp().links?.[key];
  if (!link) throw new Error(`data/shuttle-help.json has no link ${key}`);
  return id === undefined ? link.url : link.url.replaceAll("{id}", id);
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** What is wrong with the data's shape: an empty list when every fact has a source and a date. */
export function pinHelpProblems(
  data: PinHelpData,
  places: readonly HelpPlace[] = HELP_PLACES,
): string[] {
  const problems: string[] = [];
  for (const place of places)
    if (typeof data.titles?.[place] !== "string" || data.titles[place] === "")
      problems.push(`no title for ${place}`);
  for (const [key, l] of Object.entries(data.links ?? {})) {
    if (!/^https:\/\//.test(l.url ?? "")) problems.push(`link ${key} has no https address`);
    if (!data.sources?.[l.source]) problems.push(`link ${key} cites unknown source ${l.source}`);
    if (!l.quote && !l.html) problems.push(`link ${key} has neither a quote nor markup`);
  }
  for (const [id, s] of Object.entries(data.sources ?? {})) {
    if (!DATE.test(s.checked ?? "")) problems.push(`source ${id} has no checked date`);
    if ((s.kind === "page" || s.kind === "api") && !/^https:\/\//.test(s.url ?? ""))
      problems.push(`page ${id} has no url`);
    if (s.kind !== "page" && s.kind !== "api" && !s.path) problems.push(`source ${id} has no path`);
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
  const brief = data.brief?.includes(place) ?? false;
  return data.sections
    .filter((s) => !brief || (s.when?.place?.includes(place) ?? false))
    .filter((s) => applies(s.when, template, place))
    .map((section) => ({
      section,
      blocks: section.blocks.filter((b) => applies(b.when, template, place)),
    }))
    .filter((s) => s.blocks.length > 0);
}

function fill(text: string, template: Template, data: PinHelpData): string {
  const ua = template.pinout.ua ?? 0;
  const prepurchase = data.links?.prepurchase?.url.replace(/^https:\/\//, "") ?? "";
  const redeem = data.links?.redeem?.url.replace(/^https:\/\//, "") ?? "";
  return text
    .replaceAll("{pdk}", template.pin.pdk)
    .replaceAll("{templateShuttle}", template.pin.shuttle)
    .replaceAll("{prepurchase}", prepurchase)
    .replaceAll("{redeem}", redeem)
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
      blocks.push({ kind: b.kind, text: fill(b.text, template, data), ...limits });
      for (const c of b.sources) used.add(c.source);
    }
  }
  blocks.push({ kind: "heading", text: "Where this came from" });
  const pages = [...used].filter((id) => ["page", "api"].includes(data.sources[id]?.kind ?? ""));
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
  return { title: data.titles[place] ?? data.titles.form ?? "", blocks };
}

/** The Shuttle step's and /shuttle's information view for a template (data/shuttle-help.json). */
export function shuttleHelp(
  template: Template,
  place: HelpPlace = "form",
  data: PinHelpData = loadShuttleHelp(),
): InfoDoc {
  return pinHelp(template, place, data);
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
  places: readonly HelpPlace[] = HELP_PLACES,
): string[] {
  const have = squash(text);
  const quotes = new Set<string>();
  const blocks = template
    ? places.flatMap((place) => pinHelpSections(template, place, data)).flatMap((s) => s.blocks)
    : data.sections.flatMap((s) => s.blocks);
  for (const b of blocks) for (const c of b.sources) if (c.source === sourceId) quotes.add(c.quote);
  for (const l of Object.values(data.links ?? {}))
    if (l.source === sourceId && l.quote) quotes.add(l.quote);
  return [...quotes].filter((q) => !have.includes(squash(q)));
}

/** Links whose markup a source's HTML no longer holds (an address only in a link's href). */
export function missingLinkMarkup(data: PinHelpData, sourceId: string, html: string): string[] {
  return Object.entries(data.links ?? {})
    .filter(([, l]) => l.source === sourceId && l.html && !html.includes(l.html))
    .map(([key]) => key);
}
