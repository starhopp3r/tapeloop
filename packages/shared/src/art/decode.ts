/**
 * Reading the person's picture (ADR 0013). Pillow, pinned (data/versions.json, art.pillow), in a
 * TapeLoop-managed environment `~/.tapeloop/toolchain/venvs/pillow-<version>`, made after the
 * commands are shown, as the viewer's KLayout environment is (ADR 0012). It turns the picture by its
 * EXIF orientation, converts it to RGBA, and writes the pixels to a cache file named by the
 * picture's hash and Pillow's version, so the same picture always gives the same pixels.
 *
 * PNG, JPEG and BMP are accepted, recognised by their first bytes, not their names.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { type ToolDirs, toolDirs, venvBin } from "../eda/toolenv.js";
import type { Pins } from "../pins.js";
import type { Runner } from "../project/run.js";
import type { SetupCommand } from "../view/env.js";
import type { Raster } from "./convert.js";
import { pngText } from "./png.js";

export const ACCEPTED = "PNG, JPEG or BMP";

/** The picture's format from its first bytes, or undefined. */
export function pictureFormat(head: Uint8Array): "png" | "jpeg" | "bmp" | undefined {
  if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return "png";
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "jpeg";
  if (head[0] === 0x42 && head[1] === 0x4d) return "bmp";
  return undefined;
}

/** Larger pictures are reduced (by Pillow's box filter, a whole factor) to this many pixels a side. */
export const MAX_SIDE = 4096;

export function pillowVenv(dirs: ToolDirs, pins: Pick<Pins, "art">): string {
  return join(dirs.venvs, `pillow-${pins.art.pillow}`);
}

/** The decoder: argv path, output prefix. Writes <out>.rgba and <out>.json. */
export const DECODE_SCRIPT = `
import json, math, sys
from PIL import Image, ImageOps
src, out, max_side = sys.argv[1], sys.argv[2], int(sys.argv[3])
im = Image.open(src)
fmt = im.format
im = ImageOps.exif_transpose(im)
im = im.convert("RGBA")
w, h = im.size
f = max(1, math.ceil(max(w, h) / max_side))
if f > 1:
    im = im.reduce(f)
with open(out + ".rgba", "wb") as fh:
    fh.write(im.tobytes())
with open(out + ".json", "w") as fh:
    json.dump({"width": im.size[0], "height": im.size[1], "format": fmt, "original": [w, h], "reduced": f}, fh)
print("ok")
`;

export type PillowSetup =
  | { ready: true; python: string; pillow: string }
  | { ready: false; why: string; commands: SetupCommand[] };

/** Whether the decoder's environment is ready, and the commands that would make it. */
export async function pillowSetup(
  run: Runner,
  cwd: string,
  pins: Pick<Pins, "art">,
  options: {
    dirs?: ToolDirs;
    env?: Record<string, string | undefined>;
    exists?: (p: string) => boolean;
  } = {},
): Promise<PillowSetup> {
  const dirs = options.dirs ?? toolDirs();
  const exists = options.exists ?? existsSync;
  const env = options.env ?? process.env;
  const venv = pillowVenv(dirs, pins);
  const python = venvBin(venv, "python");
  const want = pins.art.pillow;
  const install: SetupCommand = {
    argv: [python, "-m", "pip", "install", "--disable-pip-version-check", `pillow==${want}`],
  };
  let remove: SetupCommand[] = [];
  let why = `the picture reader's environment ${venv} does not exist yet`;
  if (exists(venv)) {
    const r = await run(
      python,
      [
        "-I",
        "-c",
        "import sys, PIL; print('%d.%d' % sys.version_info[:2]); print(PIL.__version__)",
      ],
      {
        cwd,
        env,
        timeoutMs: 60_000,
      },
    );
    const [py, got] = r.stdout.trim().split(/\r?\n/);
    if (r.code === 0 && (py === "3.11" || py === "3.12") && got === want)
      return { ready: true, python, pillow: want };
    if (r.code === 0 && (py === "3.11" || py === "3.12"))
      return {
        ready: false,
        why: `the picture reader's environment has Pillow ${got}, not the pinned ${want}`,
        commands: [install],
      };
    const v = await run(python, ["-I", "-c", "import sys; print('%d.%d' % sys.version_info[:2])"], {
      cwd,
      env,
      timeoutMs: 30_000,
    });
    if (v.code === 0 && (v.stdout.trim() === "3.11" || v.stdout.trim() === "3.12"))
      return { ready: false, why: `Pillow is not installed in ${venv}`, commands: [install] };
    remove = [
      {
        argv:
          process.platform === "win32"
            ? [
                process.execPath,
                "-e",
                "require('node:fs').rmSync(process.argv[1], { recursive: true, force: true })",
                venv,
              ]
            : ["rm", "-rf", venv],
      },
    ];
    why = `the picture reader's environment ${venv} cannot start, so it is made again`;
  }
  const uv = await run("uv", ["--version"], { cwd, env, timeoutMs: 10_000 });
  if (uv.code === 0)
    return {
      ready: false,
      why,
      commands: [...remove, { argv: ["uv", "venv", "--python", "3.12", "--seed", venv] }, install],
    };
  const candidates =
    process.platform === "win32"
      ? ["python3.12", "python3.11", "python3", "python"]
      : ["python3.12", "python3.11", "python3"];
  for (const name of candidates) {
    const r = await run(
      name,
      [
        "-c",
        "import os, sys; print('%d.%d' % sys.version_info[:2]); print(os.path.realpath(sys.executable))",
      ],
      { cwd, env, timeoutMs: 10_000 },
    );
    const [v, real] = r.stdout.trim().split(/\r?\n/);
    if (r.code === 0 && (v === "3.11" || v === "3.12"))
      return {
        ready: false,
        why,
        commands: [...remove, { argv: [real || name, "-m", "venv", venv] }, install],
      };
  }
  return {
    ready: false,
    why: "no Python 3.11 or 3.12 was found to make the picture reader's environment with (https://www.python.org/downloads/)",
    commands: [],
  };
}

export function fileSha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

export type Decoded =
  | {
      ok: true;
      raster: Raster;
      sha256: string;
      format: string;
      original: [number, number];
      reduced: number;
      /** A PNG's tEXt chunks (TapeLoop's drawing sheets say where they belong). */
      text: Record<string, string>;
    }
  | { ok: false; why: string };

/** Decodes a picture with the pinned Pillow, through the cache. */
export async function decodePicture(
  run: Runner,
  cwd: string,
  python: string,
  pillow: string,
  path: string,
  cache: string,
): Promise<Decoded> {
  let head: Uint8Array;
  let text: Record<string, string> = {};
  try {
    if (!statSync(path).isFile()) return { ok: false, why: `${path} is not a file` };
    const bytes = readFileSync(path);
    head = bytes.subarray(0, 8);
    if (pictureFormat(head) === "png") text = pngText(bytes);
  } catch (e) {
    return { ok: false, why: `cannot read ${path}: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (!pictureFormat(head))
    return { ok: false, why: `that file is not a picture TapeLoop reads: give a ${ACCEPTED} file` };
  const sha256 = fileSha256(path);
  mkdirSync(cache, { recursive: true });
  const out = join(cache, `${sha256.slice(0, 32)}-pillow-${pillow}`);
  const readCached = ():
    | {
        meta: {
          width: number;
          height: number;
          format: string;
          original: [number, number];
          reduced: number;
        };
        rgba: Uint8Array;
      }
    | undefined => {
    if (!existsSync(`${out}.json`) || !existsSync(`${out}.rgba`)) return undefined;
    try {
      const meta = JSON.parse(readFileSync(`${out}.json`, "utf8")) as {
        width: number;
        height: number;
        format: string;
        original: [number, number];
        reduced: number;
      };
      const rgba = new Uint8Array(readFileSync(`${out}.rgba`));
      if (
        typeof meta?.width === "number" &&
        typeof meta?.height === "number" &&
        meta.width > 0 &&
        meta.height > 0 &&
        rgba.length === meta.width * meta.height * 4
      ) {
        return { meta, rgba };
      }
    } catch {
      // Corrupt cache entry; remove and re-decode.
    }
    rmSync(`${out}.json`, { force: true });
    rmSync(`${out}.rgba`, { force: true });
    return undefined;
  };
  let decoded = readCached();
  if (!decoded) {
    const r = await run(python, ["-I", "-c", DECODE_SCRIPT, path, out, String(MAX_SIDE)], {
      cwd,
      timeoutMs: 120_000,
    });
    if (r.code !== 0 || !existsSync(`${out}.json`) || !existsSync(`${out}.rgba`)) {
      rmSync(`${out}.json`, { force: true });
      rmSync(`${out}.rgba`, { force: true });
      const last = r.stderr.trim().split(/\r?\n/).at(-1) ?? `exit ${r.code}`;
      return { ok: false, why: `Pillow could not read the picture: ${last}` };
    }
    decoded = readCached();
  }
  if (!decoded) return { ok: false, why: "the decoded picture's size does not match" };
  const { meta, rgba } = decoded;
  return {
    ok: true,
    raster: { width: meta.width, height: meta.height, rgba },
    sha256,
    format: meta.format,
    original: meta.original,
    reduced: meta.reduced,
    text,
  };
}
