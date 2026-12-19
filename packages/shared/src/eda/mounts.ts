/**
 * The `docker run -v` mounts for TapeLoop's containers (the simulation image, the real check, the
 * layout renderer): the home directory at the same path, where projects, the PDK roots and the
 * toolchain live; and any of `paths` outside it. A path that is a link leading out of the home
 * (a toolchain moved to another disk and linked back, or a test's throwaway home linking the real
 * toolchain) is mounted at its real place too, so the links inside the container still resolve:
 * a PDK root's own links (ciel's) point at the real place. Found 2026-11-30: the real check could
 * not open KLayout's deck through a linked toolchain.
 */
import { realpathSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";

/** Whether `p` lies outside `home` (the home itself is inside). */
const outside = (home: string, p: string) => {
  const r = relative(home, p);
  return r.startsWith("..") || isAbsolute(r);
};

/** Maps a host path to its Linux path inside a Docker container (unchanged on macOS/Linux). */
export function dockerContainerPath(hostPath: string): string {
  const m = /^([A-Za-z]):[\\/](.*)$/.exec(hostPath);
  if (!m) return hostPath;
  const drive = (m[1] as string).toLowerCase();
  const rest = (m[2] as string).replace(/\\/g, "/").replace(/^\/+/, "");
  return rest ? `/${drive}/${rest}` : `/${drive}`;
}

/** Formats one `-v` bind mount argument, converting Windows drive paths for Docker Desktop. */
export function dockerMountSpec(hostPath: string): string {
  if (/^[A-Za-z]:[\\/]/.test(hostPath)) {
    const host = hostPath.replace(/\\/g, "/");
    return `${host}:${dockerContainerPath(hostPath)}`;
  }
  return `${hostPath}:${hostPath}`;
}

export function homeMounts(home: string, paths: readonly string[] = []): string[] {
  const out = ["-v", dockerMountSpec(home)];
  const seen = new Set([home]);
  const add = (p: string) => {
    if (seen.has(p)) return;
    seen.add(p);
    out.push("-v", dockerMountSpec(p));
  };
  let realHome = home;
  try {
    realHome = realpathSync(home);
  } catch {
    // not there: nothing more to resolve
  }
  for (const p of [join(home, ".tapeloop", "toolchain"), ...paths]) {
    if (outside(home, p)) add(p);
    let real: string;
    try {
      real = realpathSync(p);
    } catch {
      continue;
    }
    if (real !== p && outside(home, real) && outside(realHome, real)) add(real);
  }
  return out;
}
