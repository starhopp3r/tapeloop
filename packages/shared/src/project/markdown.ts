/**
 * Sections of a Markdown document, as the spec stage reads them (ADR 0008): a section is a heading
 * of level 2 to 4 whose title starts with the name, ignoring case; its text is every line before
 * the next heading of the same or a higher level, sub-headings included. Fenced code is skipped
 * when looking for headings.
 */

interface Heading {
  /** 0-based line index. */
  line: number;
  level: number;
  title: string;
}

export interface MarkdownSection {
  title: string;
  /** 0-based index of the heading line. */
  headingLine: number;
  /** The body's lines (everything after the heading, up to the next heading at its level). */
  lines: string[];
  /** 0-based index of the first body line. */
  start: number;
}

function headings(lines: readonly string[]): Heading[] {
  const out: Heading[] = [];
  let fenced = false;
  lines.forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    if (fenced) return;
    const m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (m) out.push({ line: i, level: (m[1] as string).length, title: m[2] as string });
  });
  return out;
}

/** Every section whose heading starts with `name`, in document order. */
export function markdownSections(text: string, name: string): MarkdownSection[] {
  const lines = text.split(/\r?\n/);
  const hs = headings(lines);
  const want = name.toLowerCase();
  const out: MarkdownSection[] = [];
  for (const [k, h] of hs.entries()) {
    if (h.level < 2 || h.level > 4 || !h.title.toLowerCase().startsWith(want)) continue;
    const end = hs.slice(k + 1).find((x) => x.level <= h.level)?.line ?? lines.length;
    out.push({
      title: h.title,
      headingLine: h.line,
      lines: lines.slice(h.line + 1, end),
      start: h.line + 1,
    });
  }
  return out;
}

/** True when the section has text other than blank lines and sub-headings. */
export function sectionHasText(section: MarkdownSection): boolean {
  return section.lines.some((l) => l.trim() !== "" && !/^#{1,6}\s/.test(l));
}
