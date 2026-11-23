/**
 * The small glob dialect stage inputs use (data/templates.json, `stages[].inputs`). Paths are
 * project-relative with forward slashes.
 *
 * - `*` matches within one path segment, `?` one character in a segment.
 * - `**` as a whole segment matches zero or more segments: `src/**` is every file under src/,
 *   `**\/*.mag` every .mag file at any depth. A trailing `/**` also matches the name itself.
 * - A pattern starting with `!` excludes what it matches. Exclusions apply after inclusions, in any
 *   order.
 */

function segmentRegex(segment: string): string {
  let out = "";
  for (const ch of segment) {
    if (ch === "*") out += "[^/]*";
    else if (ch === "?") out += "[^/]";
    else out += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return out;
}

/** Compiles one pattern (without a leading `!`) to an anchored regular expression. */
export function globRegex(pattern: string): RegExp {
  const segments = pattern.split("/");
  // A trailing `/**` matches the directory's name too, as in .gitignore: `test/sim_build/**`
  // covers a file called test/sim_build as well as everything below the directory.
  const tail = segments.length > 1 && segments.at(-1) === "**";
  if (tail) segments.pop();
  let out = "";
  segments.forEach((segment, i) => {
    const last = i === segments.length - 1;
    if (segment === "**") {
      out += last ? ".*" : "(?:[^/]+/)*";
    } else {
      out += segmentRegex(segment) + (last ? "" : "/");
    }
  });
  return new RegExp(`^${out}${tail ? "(?:/.*)?" : ""}$`);
}

export interface GlobSet {
  matches(path: string): boolean;
}

export function globSet(patterns: readonly string[]): GlobSet {
  const include: RegExp[] = [];
  const exclude: RegExp[] = [];
  for (const p of patterns) {
    if (p.startsWith("!")) exclude.push(globRegex(p.slice(1)));
    else include.push(globRegex(p));
  }
  return {
    matches: (path) => include.some((re) => re.test(path)) && !exclude.some((re) => re.test(path)),
  };
}
