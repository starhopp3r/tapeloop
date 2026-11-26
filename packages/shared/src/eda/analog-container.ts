/**
 * Where Magic, netgen and ngspice run (ADR 0004, Amendments, 2026-11-25). TapeLoop never installs
 * an analog tool on the host. It uses a local binary when one is on PATH, and otherwise runs the
 * same command in a container built from the pinned recipe (data/versions.json, `analog`):
 *
 * - Magic at the version CI's precheck uses, built from source at its tag, with OpenGL as nixpkgs
 *   builds it: 8.3.568's system .magicrc binds keys for the 3D window client, and without OpenGL
 *   that client does not exist and Magic segfaults at startup in batch mode;
 * - netgen at the version LibreLane's image ships, built from source at its tag;
 * - ngspice from the base image's apt package, at its exact version.
 *
 * The image is built once, on the user's agreement, after the command is shown. Its last step runs
 * each tool and compares its version with the pin, so a build that produced the wrong tool fails and
 * `docker build` tags nothing: there is never a half-built `tapeloop-analog` image. Tools that need
 * a window (xschem, KLayout, interactive Magic) are never in it and stay local-only.
 *
 * The container runs as the user with the home directory mounted at the same path (sim.ts,
 * containerRun), so the project, the PDK root and the run directories keep their paths.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AnalogPin } from "../pins.js";
import type { BoundRunner, Runner } from "../project/run.js";
import { containerRun } from "./sim.js";
import type { ToolDirs } from "./toolenv.js";

/** The analog commands the container can supply. */
export const CONTAINER_TOOLS = ["magic", "netgen", "ngspice"] as const;
export type ContainerTool = (typeof CONTAINER_TOOLS)[number];

/** Which container-capable commands each analog tool runs. xschem netlisting is local-only. */
export const ANALOG_TOOL_COMMANDS: Readonly<Record<string, readonly ContainerTool[]>> = {
  tt_analog_drc: ["magic"],
  tt_analog_lvs: ["magic", "netgen"],
  tt_analog_sim: ["ngspice"],
};

export interface AnalogImage {
  base: string;
  /** "tapeloop-analog:<12 hex>". */
  tag: string;
  dockerfile: string;
}

/** The Dockerfile TapeLoop builds the analog image from. */
export function analogDockerfile(pin: AnalogPin): string {
  const src = (name: string, repo: string, tag: string, commit: string, configure: string) =>
    [
      `RUN git clone --depth 1 --branch ${tag} https://github.com/RTimothyEdwards/${repo} /tmp/${name} \\`,
      ` && cd /tmp/${name} && test "$(git rev-parse HEAD)" = ${commit} \\`,
      ` && ./configure --prefix=/usr/local${configure} && make -j"$(nproc)" && make install \\`,
      ` && cd / && rm -rf /tmp/${name}`,
    ].join("\n");
  const ngspiceMajor = pin.ngspice.split(/[^0-9]/)[0];
  return `# Written by TapeLoop: the analog tool image (data/versions.json, analog).
FROM ${pin.image}
RUN apt-get update \\
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \\
      ca-certificates git build-essential m4 csh tcl-dev tk-dev libx11-dev libcairo2-dev \\
      libglu1-mesa-dev mesa-common-dev zlib1g-dev python3 ngspice=${pin.ngspice} \\
 && rm -rf /var/lib/apt/lists/*
${src("magic", "magic", pin.magic.tag, pin.magic.commit, "")}
${src("netgen", "netgen", pin.netgen.tag, pin.netgen.commit, "")}
# The image is tagged only when every tool runs and reports the pinned version, and Magic starts in
# batch mode and runs a command (its system .magicrc binds keys for every window client it built).
RUN test "$(magic --version)" = "${pin.magic.tag}" \\
 && printf 'puts TAPELOOP_MAGIC_OK\\nquit -noprompt\\n' > /tmp/t.tcl \\
 && magic -dnull -noconsole /tmp/t.tcl 2>&1 | grep -q TAPELOOP_MAGIC_OK && rm /tmp/t.tcl \\
 && netgen -batch quit 2>&1 | grep -q "^Netgen ${pin.netgen.tag} " \\
 && ngspice --version 2>&1 | grep -q "ngspice-${ngspiceMajor} "
LABEL org.tapeloop.role=analog
`;
}

export function analogImage(pin: AnalogPin): AnalogImage {
  const dockerfile = analogDockerfile(pin);
  const hash = createHash("sha256").update(dockerfile).digest("hex").slice(0, 12);
  return { base: pin.image, tag: `tapeloop-analog:${hash}`, dockerfile };
}

/** Writes the Dockerfile into the managed directory and returns its directory (the build context). */
export function writeAnalogDockerfile(dirs: ToolDirs, img: AnalogImage): string {
  const dir = join(dirs.tools, "analog", img.tag.split(":")[1] as string);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "Dockerfile");
  if (!existsSync(file)) writeFileSync(file, img.dockerfile);
  return dir;
}

/** The command that builds the image: `--force-rm` leaves no intermediate container behind. */
export function analogBuildCommand(img: AnalogImage, context: string): string[] {
  return ["docker", "build", "--force-rm", "-t", img.tag, context];
}

/** What a failed build leaves: said with the failure, so the user knows nothing half-built remains. */
export function analogBuildFailureNote(img: AnalogImage): string {
  return `No ${img.tag} image was tagged: docker build tags an image only after its last step, which checks every tool's version. Run the build again after fixing the cause shown in the log.`;
}

/** How to ask each tool for its version without a window or a prompt. */
export const TOOL_VERSION_ARGS: Readonly<Record<ContainerTool, string[]>> = {
  magic: ["--version"],
  netgen: ["-batch", "quit"],
  ngspice: ["--version"],
};

export type AnalogRunner = { mode: "local" } | { mode: "docker"; image: string };

export interface AnalogRunnerChoice {
  /** Where each command runs, for the commands that can run. */
  runners: Partial<Record<ContainerTool, AnalogRunner>>;
  /** Commands not on PATH. */
  missingLocally: ContainerTool[];
  dockerRunning: boolean;
  imagePresent: boolean;
  image: AnalogImage;
}

/**
 * Local binaries where installed; the analog image for the rest when Docker runs and the image is
 * built. A command in neither place has no runner.
 */
export async function chooseAnalogRunners(
  run: BoundRunner,
  pin: AnalogPin,
  env: Record<string, string | undefined> = process.env,
  tools: readonly ContainerTool[] = CONTAINER_TOOLS,
): Promise<AnalogRunnerChoice> {
  const image = analogImage(pin);
  const runners: Partial<Record<ContainerTool, AnalogRunner>> = {};
  const missingLocally: ContainerTool[] = [];
  for (const t of tools) {
    const r = await run(t, TOOL_VERSION_ARGS[t], { timeoutMs: 15_000, env });
    if (r.code === 127) missingLocally.push(t);
    else runners[t] = { mode: "local" };
  }
  let dockerRunning = false;
  let imagePresent = false;
  if (missingLocally.length > 0) {
    const info = await run("docker", ["info", "--format", "{{.ServerVersion}}"], {
      timeoutMs: 20_000,
      env,
    });
    dockerRunning = info.code === 0;
    if (dockerRunning) {
      const inspect = await run("docker", ["image", "inspect", image.tag, "--format", "{{.Id}}"], {
        timeoutMs: 20_000,
        env,
      });
      imagePresent = inspect.code === 0;
    }
    if (imagePresent)
      for (const t of missingLocally) runners[t] = { mode: "docker", image: image.tag };
  }
  return { runners, missingLocally, dockerRunning, imagePresent, image };
}

/**
 * The argv that runs `argv` (a magic, netgen or ngspice command line) with the chosen runner:
 * unchanged locally, or inside the analog image with `cwd`, `env` and the paths kept.
 */
export function analogArgv(
  runner: AnalogRunner | undefined,
  argv: string[],
  opts: { name: string; cwd: string; root: string; env?: Record<string, string> },
): string[] {
  if (!runner || runner.mode === "local") return argv;
  return containerRun({
    image: runner.image,
    name: opts.name,
    cwd: opts.cwd,
    root: opts.root,
    env: opts.env ?? {},
    command: argv,
  });
}
