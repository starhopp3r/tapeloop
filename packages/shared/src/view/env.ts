/**
 * Where /view-chip finds its layout, its layer colours and its renderer (ADR 0012).
 *
 * - The layout: the latest harden's `runs/wokwi/final/gds/<top>.gds` on the digital templates, the
 *   exported `gds/<top>.gds` on the analog one.
 * - The colours: the PDK's own KLayout layer properties file, in the PDK root TapeLoop manages
 *   (`<PDK_ROOT>/<pdk>/libs.tech/klayout/tech/*.lyp`).
 * - The renderer: KLayout's Python module at the version pinned in data/versions.json (`viewer`),
 *   in its own TapeLoop-managed environment, `~/.tapeloop/toolchain/venvs/klayout-<version>`,
 *   installed with pip as tt-support-tools' requirements are, after the commands are shown.
 */
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { findLyp } from "../eda/analog.js";
import { topModule } from "../eda/digital.js";
import { pdkRootFor, type ToolDirs, toolDirs, venvBin } from "../eda/toolenv.js";
import type { Pins, TemplatePin } from "../pins.js";
import type { Runner } from "../project/run.js";
import type { Template } from "../templates.js";

/** The managed environment for the renderer. */
export function viewerVenv(dirs: ToolDirs, pins: Pick<Pins, "viewer">): string {
  return join(dirs.venvs, `klayout-${pins.viewer.klayout}`);
}

/** The layout file /view-chip shows, relative to the project. */
export function layoutPath(template: Pick<Template, "kind">, top: string): string {
  return template.kind === "analog" ? `gds/${top}.gds` : `runs/wokwi/final/gds/${top}.gds`;
}

export type ChipLayout =
  | {
      found: true;
      /** Absolute path. */
      gds: string;
      /** Relative to the project. */
      rel: string;
      top: string;
      pdk: string;
      /** The layer properties file. */
      lyp: string;
      /** When the file was written. */
      written: Date;
    }
  | { found: false; why: string; how: string };

/** The project's layout and the PDK's layer file, or why there is none and how to get one. */
export function chipLayout(
  root: string,
  template: Pick<Template, "kind" | "pin">,
  options: { dirs?: ToolDirs; exists?: (p: string) => boolean } = {},
): ChipLayout {
  const exists = options.exists ?? existsSync;
  const dirs = options.dirs ?? toolDirs();
  const top = topModule(root);
  const analog = template.kind === "analog";
  if (!top)
    return {
      found: false,
      why: "info.yaml names no top_module, so there is no layout to look for.",
      how: "Set top_module in info.yaml.",
    };
  const rel = layoutPath(template, top);
  const gds = join(root, rel);
  if (!exists(gds))
    return {
      found: false,
      why: `There is no layout yet: ${rel} does not exist.`,
      how: analog
        ? "Draw the layout in Magic and export it to gds/ (the analog-flow skill's steps), then run /view-chip again."
        : "Harden the design first (ask the agent to harden, or /harden), then run /view-chip again.",
    };
  const pdkRoot = pdkRootFor(dirs, template.pin as TemplatePin);
  const lyp = findLyp(pdkRoot, template.pin.pdk);
  if (!lyp)
    return {
      found: false,
      why: `The ${template.pin.pdk} PDK's KLayout layer file is not in ${pdkRoot}.`,
      how: "Run /doctor to install the PDK, then run /view-chip again.",
    };
  return {
    found: true,
    gds,
    rel,
    top,
    pdk: template.pin.pdk,
    lyp,
    written: statSync(gds).mtime,
  };
}

/** One command TapeLoop would run to set the renderer up. */
export interface SetupCommand {
  argv: string[];
}

export type ViewerSetup =
  | { ready: true; python: string; klayout: string }
  | { ready: false; why: string; commands: SetupCommand[] };

/**
 * Whether the renderer's environment is ready, and the commands that would make it so: a Python
 * 3.11 or 3.12 environment (TapeLoop's rule for its managed environments, ADR 0004; made with uv
 * when it is installed) and the pinned `klayout` from PyPI in it.
 *
 * An environment whose Python cannot start (seen 2026-11-27: one made by `python3.12 -m venv`
 * through uv's `~/.local/bin/python3.12` link records that link's directory as its home and then
 * cannot find its standard library) is removed and made again: it is TapeLoop's own directory, and
 * the dialog shows the `rm -rf` with the rest.
 */
export async function viewerSetup(
  run: Runner,
  cwd: string,
  pins: Pick<Pins, "viewer">,
  options: {
    dirs?: ToolDirs;
    env?: Record<string, string | undefined>;
    exists?: (p: string) => boolean;
  } = {},
): Promise<ViewerSetup> {
  const dirs = options.dirs ?? toolDirs();
  const exists = options.exists ?? existsSync;
  const venv = viewerVenv(dirs, pins);
  const python = venvBin(venv, "python");
  const want = pins.viewer.klayout;
  const install: SetupCommand = {
    argv: [python, "-m", "pip", "install", "--disable-pip-version-check", `klayout==${want}`],
  };
  const env = options.env ?? process.env;
  let remove: SetupCommand[] = [];
  let why = `the renderer's environment ${venv} does not exist yet`;
  if (exists(venv)) {
    const alive = await run(
      python,
      ["-I", "-c", "import sys; print('%d.%d' % sys.version_info[:2])"],
      {
        cwd,
        env,
        timeoutMs: 30_000,
      },
    );
    const version = alive.stdout.trim();
    if (alive.code === 0 && (version === "3.11" || version === "3.12")) {
      const r = await run(
        python,
        ["-I", "-c", "import klayout.db as d, klayout.lay; print(d.__version__)"],
        { cwd, env, timeoutMs: 120_000 },
      );
      const got = r.stdout.trim().split("\n").at(-1) ?? "";
      if (r.code === 0 && got === want) return { ready: true, python, klayout: got };
      return {
        ready: false,
        why:
          r.code === 0
            ? `the renderer's environment has KLayout ${got}, not the pinned ${want}`
            : `KLayout's Python module is not installed in ${venv}`,
        commands: [install],
      };
    }
    remove = [{ argv: ["rm", "-rf", venv] }];
    why =
      alive.code === 0
        ? `the renderer's environment ${venv} uses Python ${version}; it needs 3.11 or 3.12, so it is made again`
        : `the renderer's environment ${venv} is broken (its Python does not start: ${lastLine(alive.stderr) || `exit ${alive.code}`}), so it is made again`;
  }
  // As doctor makes TapeLoop's other environments (ADR 0004): with uv when it is installed, which
  // also provides Python 3.12; otherwise with a local Python 3.11 or 3.12, named by its real path
  // so the environment never records a link's directory as its home.
  const uv = await run("uv", ["--version"], { cwd, env, timeoutMs: 10_000 });
  if (uv.code === 0)
    return {
      ready: false,
      why,
      commands: [...remove, { argv: ["uv", "venv", "--python", "3.12", "--seed", venv] }, install],
    };
  for (const name of ["python3.12", "python3.11", "python3"]) {
    const r = await run(
      name,
      [
        "-c",
        "import os, sys; print('%d.%d' % sys.version_info[:2]); print(os.path.realpath(sys.executable))",
      ],
      { cwd, env, timeoutMs: 10_000 },
    );
    const [v, real] = r.stdout.trim().split("\n");
    if (r.code === 0 && (v === "3.11" || v === "3.12"))
      return {
        ready: false,
        why,
        commands: [...remove, { argv: [real || name, "-m", "venv", venv] }, install],
      };
  }
  return {
    ready: false,
    why: "no Python 3.11 or 3.12 was found to make the renderer's environment with (https://www.python.org/downloads/)",
    commands: [],
  };
}

/** The error line of a failed start ("ModuleNotFoundError: …"), else the last line. */
function lastLine(text: string): string {
  const lines = text
    .trim()
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.findLast((l) => /Error\b/.test(l)) ?? lines.at(-1) ?? "";
}
