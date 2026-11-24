// TapeLoop's themes (themes/tapeloop-dark.json and themes/tapeloop-light.json) as Pi Theme objects,
// for tests and capture tools that render components outside Pi. In a session Pi loads the same
// files from the pack's themes directory.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Theme } from "@earendil-works/pi-coding-agent";

export const THEMES_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "themes");
export const THEME_NAMES = ["tapeloop-dark", "tapeloop-light"] as const;
export type ThemeName = (typeof THEME_NAMES)[number];

interface ThemeFile {
  name: string;
  appearance: "dark" | "light";
  vars: Record<string, string>;
  colors: Record<string, string>;
}

export function readThemeFile(name: ThemeName): ThemeFile {
  return JSON.parse(readFileSync(join(THEMES_DIR, `${name}.json`), "utf8")) as ThemeFile;
}

/** A colour value with variables resolved. */
export function resolveColor(file: ThemeFile, value: string, depth = 0): string {
  if (depth > 10) throw new Error(`${file.name}: variable loop at ${value}`);
  const v = file.vars[value];
  return v === undefined ? value : resolveColor(file, v, depth + 1);
}

export function loadTheme(name: ThemeName, mode: "truecolor" | "256color" = "truecolor"): Theme {
  const file = readThemeFile(name);
  const fg: Record<string, string> = {};
  const bg: Record<string, string> = {};
  for (const [token, value] of Object.entries(file.colors)) {
    (token.endsWith("Bg") ? bg : fg)[token] = resolveColor(file, value);
  }
  return new Theme(
    fg as ConstructorParameters<typeof Theme>[0],
    bg as ConstructorParameters<typeof Theme>[1],
    mode,
    { name: file.name, appearance: file.appearance },
  );
}
