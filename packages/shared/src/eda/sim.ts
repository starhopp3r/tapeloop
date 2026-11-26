/**
 * Where cocotb simulations run. TapeLoop uses Icarus Verilog when it is installed locally, and
 * otherwise runs the same `make` in a container built from the pinned simulation image
 * (data/versions.json, `simulation`), so tt_test and tt_gl_test work without a local simulator.
 * Either way the test writes test/results.xml and TapeLoop reads it the same way.
 *
 * The container image is built once, on the user's agreement, from the pinned base image and the
 * pinned Icarus Verilog package, plus Python, its headers and a compiler (cocotb builds from source
 * on Linux arm64). Its tag is a hash of that recipe, so a changed pin gives a new image.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import type { SimulationPin } from "../pins.js";
import type { BoundRunner, Runner } from "../project/run.js";
import type { ToolDirs } from "./toolenv.js";

export interface SimImage {
  /** The pinned base image. */
  base: string;
  /** "tapeloop-sim:<12 hex>". */
  tag: string;
  dockerfile: string;
}

/** Where the image keeps the gate-level Icarus Verilog (CI's version, built from source). */
export const GATE_LEVEL_IVERILOG = "/opt/tt-iverilog";

/**
 * The Dockerfile TapeLoop builds the simulation image from: Ubuntu's Icarus Verilog for RTL tests,
 * as the template's test workflow installs, and the Icarus Verilog CI's gate-level job installs,
 * built from its source at the pinned commit into /opt/tt-iverilog for gate-level runs. The last
 * step checks the commit and the version, so a wrong build tags nothing.
 */
export function simDockerfile(pin: SimulationPin): string {
  const gl = pin.gateLevel;
  const version = gl.tag.replace(/^v/, "");
  return `# Written by TapeLoop: the cocotb simulation image (data/versions.json, simulation).
FROM ${pin.image}
RUN apt-get update \\
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \\
      iverilog=${pin.iverilog} make python3 python3-venv python3-dev build-essential \\
      git ca-certificates autoconf gperf flex bison \\
 && rm -rf /var/lib/apt/lists/*
# Gate-level tests: ${gl.repository} at ${gl.tag} (${gl.commit}), the version CI's gl_test installs.
RUN git clone ${gl.repository} /tmp/tt-iverilog \\
 && cd /tmp/tt-iverilog \\
 && git checkout --detach ${gl.commit} \\
 && test "$(git rev-parse HEAD)" = ${gl.commit} \\
 && sh autoconf.sh && ./configure --prefix=${GATE_LEVEL_IVERILOG} \\
 && make -j"$(nproc)" && make install \\
 && cd / && rm -rf /tmp/tt-iverilog \\
 && ${GATE_LEVEL_IVERILOG}/bin/iverilog -V 2>&1 | head -1 | grep -q "version ${version} "
LABEL org.tapeloop.role=simulation
`;
}

export function simImage(pin: SimulationPin): SimImage {
  const dockerfile = simDockerfile(pin);
  const hash = createHash("sha256").update(dockerfile).digest("hex").slice(0, 12);
  return { base: pin.image, tag: `tapeloop-sim:${hash}`, dockerfile };
}

/** Writes the Dockerfile into the managed directory and returns its directory (the build context). */
export function writeSimDockerfile(dirs: ToolDirs, img: SimImage): string {
  const dir = join(dirs.tools, "sim", img.tag.split(":")[1] as string);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "Dockerfile");
  if (!existsSync(file)) writeFileSync(file, img.dockerfile);
  return dir;
}

export type Simulator =
  | { mode: "local"; version?: string }
  | {
      mode: "docker";
      image: string;
      /** The RTL tests' Icarus Verilog. */
      version: string;
      /** The gate-level tests' Icarus Verilog (CI's). */
      gateLevelVersion?: string;
    };

export interface SimulatorChoice {
  simulator?: Simulator;
  /** Why no simulator can run, when none can. */
  missing?: string;
  /** The local iverilog's version line, when there is one. */
  local?: string;
  dockerRunning: boolean;
  imagePresent: boolean;
}

/**
 * Local Icarus Verilog when installed; otherwise the simulation image in Docker. The container
 * mode needs Docker running and the image built.
 */
export async function chooseSimulator(
  run: BoundRunner,
  pin: SimulationPin,
  env: Record<string, string | undefined> = process.env,
): Promise<SimulatorChoice> {
  const iv = await run("iverilog", ["-V"], { timeoutMs: 10_000, env });
  const local = iv.code === 0 ? (iv.stdout.trim().split("\n")[0] ?? "Icarus Verilog") : undefined;
  if (local)
    return {
      simulator: { mode: "local", version: local },
      local,
      dockerRunning: false,
      imagePresent: false,
    };
  const img = simImage(pin);
  const info = await run("docker", ["info", "--format", "{{.ServerVersion}}"], {
    timeoutMs: 20_000,
    env,
  });
  const dockerRunning = info.code === 0;
  const inspect = dockerRunning
    ? await run("docker", ["image", "inspect", img.tag, "--format", "{{.Id}}"], {
        timeoutMs: 20_000,
        env,
      })
    : undefined;
  const imagePresent = inspect?.code === 0;
  if (dockerRunning && imagePresent) {
    return {
      simulator: {
        mode: "docker",
        image: img.tag,
        version: `Icarus Verilog ${pin.iverilog}`,
        gateLevelVersion: `Icarus Verilog ${pin.gateLevel.tag.replace(/^v/, "")} (${pin.gateLevel.repository.replace("https://github.com/", "")} ${pin.gateLevel.tag})`,
      },
      dockerRunning,
      imagePresent,
    };
  }
  return {
    missing: dockerRunning
      ? `Icarus Verilog is not installed and the simulation image ${img.tag} is not built yet`
      : "Icarus Verilog is not installed and Docker is not running, so neither local nor container simulation can run",
    dockerRunning,
    imagePresent,
  };
}

/** The cocotb environment used inside the simulation container, keyed by requirements and image. */
export function containerTestVenv(localVenv: string, image: string): string {
  return `${localVenv}-${image.replace(/^tapeloop-sim:/, "sim-")}`;
}

/** uid:gid for `docker run --user`, so files the tests write belong to the user. */
function userArg(): string[] {
  const uid = process.getuid?.();
  const gid = process.getgid?.();
  return uid === undefined || gid === undefined ? [] : ["--user", `${uid}:${gid}`];
}

/**
 * `docker run` arguments that run `command` in `cwd` inside the simulation image, with the home
 * directory (where projects, the PDK roots and the cocotb environments live) mounted at the same
 * path, and the project too when it is outside home.
 */
export function containerRun(opts: {
  image: string;
  name: string;
  cwd: string;
  root: string;
  env: Record<string, string>;
  command: string[];
  home?: string;
}): string[] {
  const home = opts.home ?? homedir();
  const mounts = ["-v", `${home}:${home}`];
  if (relative(home, opts.root).startsWith("..")) mounts.push("-v", `${opts.root}:${opts.root}`);
  const env = Object.entries({ HOME: "/tmp", ...opts.env }).flatMap(([k, v]) => [
    "-e",
    `${k}=${v}`,
  ]);
  return [
    "docker",
    "run",
    "--rm",
    "--name",
    opts.name,
    ...userArg(),
    ...mounts,
    "-w",
    opts.cwd,
    ...env,
    opts.image,
    ...opts.command,
  ];
}

/**
 * PATH inside the container with a venv's bin first; for a gate-level run, the gate-level Icarus
 * Verilog before both, so cocotb's `iverilog` and `vvp` are CI's version.
 */
export function containerPath(venv: string, gateLevel = false): string {
  const base = `${venv}/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`;
  return gateLevel ? `${GATE_LEVEL_IVERILOG}/bin:${base}` : base;
}
