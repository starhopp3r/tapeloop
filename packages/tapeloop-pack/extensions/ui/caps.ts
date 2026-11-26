// What the terminal can show, for TapeLoop's own drawing (the wordmark, the rail, the dashboard).
// Pi decides truecolor or 256 colours (pi-tui getTerminalColorMode); TapeLoop adds "none" for
// NO_COLOR (https://no-color.org: set and not empty), TERM=dumb and FORCE_COLOR=0, and an ASCII
// glyph set for terminals that cannot show block and box characters.
import { getTerminalColorMode } from "@earendil-works/pi-tui";

export type ColorDepth = "truecolor" | "256" | "none";
export type GlyphSet = "unicode" | "ascii";
/** Box corners: rounded, or square for fonts that draw rounded corners badly (`ui.corners`). */
export type Corners = "round" | "square";

export interface UiCaps {
  color: ColorDepth;
  glyphs: GlyphSet;
  /** Not detected: the `ui.corners` setting. Round when unset. */
  corners?: Corners;
}

type Env = Record<string, string | undefined>;

/** "none" when colour is off or unsupported; otherwise what Pi detected. */
export function colorDepth(env: Env = process.env, piMode = getTerminalColorMode()): ColorDepth {
  if ((env.NO_COLOR ?? "") !== "") return "none";
  if (env.TERM === "dumb" || env.FORCE_COLOR === "0") return "none";
  return piMode === "truecolor" ? "truecolor" : "256";
}

/**
 * ASCII when asked for (TAPELOOP_ASCII=1), on a dumb terminal, or when the locale names a character
 * set other than UTF-8. An unset locale, or C/POSIX, keeps Unicode: Pi's own UI draws box
 * characters regardless, so a terminal that cannot show them is already unusable.
 */
export function glyphSet(env: Env = process.env): GlyphSet {
  if (env.TAPELOOP_ASCII === "1" || env.TERM === "dumb") return "ascii";
  const locale = env.LC_ALL || env.LC_CTYPE || env.LANG || "";
  const charset = /\.([^@]+)/.exec(locale)?.[1];
  if (charset && !/^utf-?8$/i.test(charset)) return "ascii";
  return "unicode";
}

export function detectCaps(env: Env = process.env): UiCaps {
  return { color: colorDepth(env), glyphs: glyphSet(env) };
}
