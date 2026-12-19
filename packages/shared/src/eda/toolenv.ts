/**
 * The TapeLoop-managed tool directory and the environment TapeLoop runs chip tools in.
 *
 * Everything the digital flow downloads lives in one directory outside the project (CLAUDE.md,
 * "Tool environment"):
 *
 *   ~/.tapeloop/toolchain/
 *     venvs/librelane-<version>/   Python environment: tt-support-tools' requirements and LibreLane
 *     venvs/tt-support-tools/      the same without LibreLane, for templates that pin none (analog)
 *     venvs/cocotb-<hash>/         one per distinct test/requirements.txt (cocotb versions differ by
 *                                  template: docs/templates.md, "Differences")
 *     pdk/librelane-<version>/     PDK_ROOT for digital templates: the PDK versions that LibreLane
 *                                  release is tested with (librelane/pdk_hashes.yaml)
 *     pdk/precheck-<hash>/         PDK_ROOT for templates without LibreLane (analog): the version
 *                                  CI's precheck installs (pin precheckPdk)
 *
 * ciel enables one version per PDK family in a PDK_ROOT (`<root>/sky130A` links to it), and the
 * digital and analog sky130 templates need different versions, so each version source gets its
 * own root. LibreLane mounts the root into its container.
 *
 * One environment per LibreLane version, because the templates pin different versions
 * (data/versions.json) and pip holds one version per environment. Docker images live in Docker's
 * own storage.
 *
 * The variables follow https://tinytapeout.com/guides/local-hardening/ step 4: PDK_ROOT, PDK and
 * LIBRELANE_TAG, plus the environment's bin directory on PATH (step 3's `source .../activate`).
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { childEnv } from "../guard/env.js";
import type { TemplatePin } from "../pins.js";

/**
 * The managed directory's name inside ~/.tapeloop. Not `tools`: Pi reads `<cwd>/.tapeloop/tools/`
 * as a legacy custom-tools folder and stops at startup with a migration warning, and started from
 * the home directory `<cwd>/.tapeloop` is ~/.tapeloop (ADR 0004, Amendments, 2026-11-26). Names Pi
 * reads there are listed in packages/shared/src/eda/move-tools.ts.
 */
export const TOOL_DIR_NAME = "toolchain";

export interface ToolDirs {
  /** ~/.tapeloop/toolchain */
  tools: string;
  venvs: string;
  /** Parent of the PDK roots (pdkRootFor). */
  pdks: string;
}

export function toolDirs(home: string = homedir()): ToolDirs {
  const tools = join(home, ".tapeloop", TOOL_DIR_NAME);
  return { tools, venvs: join(tools, "venvs"), pdks: join(tools, "pdk") };
}

/** The PDK_ROOT for a template's pin: keyed by what decides the PDK version. */
export function pdkRootFor(
  dirs: ToolDirs,
  pin: Pick<TemplatePin, "librelane" | "precheckPdk">,
): string {
  if (pin.librelane) return join(dirs.pdks, `librelane-${pin.librelane}`);
  if (pin.precheckPdk) return join(dirs.pdks, `precheck-${pin.precheckPdk.slice(0, 12)}`);
  return join(dirs.pdks, "default");
}

/** The managed Python environment a template's tools run in. */
export function venvFor(dirs: ToolDirs, pin: Pick<TemplatePin, "librelane">): string {
  return join(dirs.venvs, pin.librelane ? `librelane-${pin.librelane}` : "tt-support-tools");
}

/** The cocotb environment for one test/requirements.txt, keyed by its content. */
export function testVenvFor(dirs: ToolDirs, requirements: string): string {
  const hash = createHash("sha256").update(requirements).digest("hex").slice(0, 12);
  return join(dirs.venvs, `cocotb-${hash}`);
}

export function venvBin(venv: string, name: string): string {
  return process.platform === "win32"
    ? join(venv, "Scripts", `${name}.exe`)
    : join(venv, "bin", name);
}

/**
 * ciel's PDK family directory for a PDK variant: `<PDK_ROOT>/ciel/<family>/versions/<hash>/`.
 * ciel 3 (LibreLane 3.1) names the IHP family `ihp-sg13`; older ciel names it `ihp-sg13g2`. TapeLoop
 * passes the variant to `ciel enable --pdk`, which resolves the family itself.
 */
export function pdkFamily(pdk: string): string {
  if (pdk.startsWith("sky130")) return "sky130";
  if (pdk.startsWith("gf180mcu")) return "gf180mcu";
  if (pdk.startsWith("ihp-sg13")) return "ihp-sg13";
  return pdk;
}

/** The image LibreLane's `--dockerized` mode runs (librelane/__main__.py, `cli_in_container`). */
export function librelaneImage(version: string): string {
  return `ghcr.io/librelane/librelane:${version}`;
}

/**
 * Homebrew's library directory on macOS, when it exists. tt-support-tools imports CairoSVG, which
 * loads libcairo with dlopen; Homebrew's prefix is not on the default search path. The guide's
 * macOS step is `brew install libpng qhull cairo`.
 */
export function homebrewLib(platform: string = process.platform): string | undefined {
  if (platform !== "darwin") return undefined;
  for (const dir of ["/opt/homebrew/lib", "/usr/local/lib"]) {
    if (existsSync(join(dir, "libcairo.2.dylib"))) return dir;
  }
  return undefined;
}

export interface ToolEnvOptions {
  dirs?: ToolDirs;
  base?: Record<string, string | undefined>;
  platform?: string;
}

export interface ToolEnv {
  dirs: ToolDirs;
  venv: string;
  /** The environment's python. tt_tool.py is run with it, never through its `#!/usr/bin/env` line. */
  python: string;
  pdk: string;
  pdkRoot: string;
  librelane: string | null;
  /** The process environment for tool runs. */
  env: Record<string, string | undefined>;
  /** Only the variables TapeLoop sets, for display. */
  vars: Record<string, string>;
}

/**
 * The environment for a project's tools. `python tt/tt_tool.py` rather than `./tt/tt_tool.py`: on
 * macOS `/usr/bin/env` is protected by System Integrity Protection and drops DYLD_* variables, so
 * the script's shebang would lose DYLD_FALLBACK_LIBRARY_PATH (seen 2026-11-24 on macOS 27).
 */
export function toolEnv(
  pin: Pick<TemplatePin, "pdk" | "librelane" | "precheckPdk">,
  options: ToolEnvOptions = {},
): ToolEnv {
  const dirs = options.dirs ?? toolDirs();
  const base = options.base ?? process.env;
  const venv = venvFor(dirs, pin);
  const bin = join(venv, process.platform === "win32" ? "Scripts" : "bin");
  const pdkRoot = pdkRootFor(dirs, pin);
  const vars: Record<string, string> = {
    PDK_ROOT: pdkRoot,
    PDK: pin.pdk,
    ...(pin.librelane ? { LIBRELANE_TAG: pin.librelane } : {}),
    VIRTUAL_ENV: venv,
  };
  const brew = homebrewLib(options.platform);
  if (brew) {
    vars.DYLD_FALLBACK_LIBRARY_PATH = [brew, base.DYLD_FALLBACK_LIBRARY_PATH]
      .filter(Boolean)
      .join(":");
  }
  const existingPathKey = Object.keys(base).find((k) => k.toLowerCase() === "path");
  const existingPath = existingPathKey ? base[existingPathKey] : undefined;
  const env: Record<string, string | undefined> = { ...base };
  for (const key of Object.keys(env)) {
    if (key.toLowerCase() === "path") delete env[key];
  }
  Object.assign(env, vars, {
    PATH: [bin, existingPath].filter(Boolean).join(delimiter),
    PYTHONUNBUFFERED: "1",
  });
  // The launcher's Pi identity override must never reach tools (ADR 0001), and neither must the
  // variables it sets for Pi alone or secret env vars (guard/env.ts).
  delete env.PI_PACKAGE_DIR;
  const clean = childEnv(env);
  return {
    dirs,
    venv,
    python: venvBin(venv, "python"),
    pdk: pin.pdk,
    pdkRoot,
    librelane: pin.librelane,
    env: clean,
    vars,
  };
}

/**
 * True when the PDK is enabled in PDK_ROOT: ciel links `<root>/<pdk>` to a downloaded version, and
 * test/Makefile and Magic read `$PDK_ROOT/$PDK/...` through that link. LibreLane's own run only
 * downloads the version (into `ciel/<family>/versions/`); it does not enable it, which is the
 * guide's gate-level troubleshooting case ("No rule to make target .../primitives.v"). With
 * `version`, the link must point at that version.
 */
export function pdkInstalled(pdkRoot: string, pdk: string, version?: string): boolean {
  const link = join(pdkRoot, pdk);
  if (!existsSync(join(link, "libs.tech"))) return false;
  if (version === undefined) return true;
  try {
    return realpathSync(link).split(/[\\/]/).includes(version);
  } catch {
    return false;
  }
}

/** The test environment's requirements file content, or undefined when the project has none. */
export function testRequirements(root: string): string | undefined {
  const path = join(root, "test", "requirements.txt");
  return existsSync(path) ? readFileSync(path, "utf8") : undefined;
}
