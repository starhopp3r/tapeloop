import { readDataJson } from "./data.js";
import type { ShuttleState, ShuttleStatus } from "./shuttle.js";

/**
 * Shape of data/versions.json, the single source of version pins.
 * docs/templates.md says where each template value is read from.
 */
export interface PiPin {
  package: string;
  version: string;
  tag: string;
  commit: string;
  integrity: string;
  verified: string;
}

/** One template's pin. Keyed by the registry id in data/versions.json. */
export interface TemplatePin {
  /** The template repository commit TapeLoop creates projects from. */
  commit: string;
  /** The ref of TinyTapeout/tt-gds-action that the template's workflows use, which names the shuttle. */
  shuttle: string;
  /**
   * The tt-gds-action commit that tag pointed to when verified. Tags can be moved; the templates'
   * workflows and CI follow the tag, so `doctor --check-pins` warns when it points elsewhere.
   */
  shuttleCommit: string;
  /** Whether the shuttle is open, as https://tinytapeout.com/chips/ listed it on `checked`. */
  shuttleStatus: ShuttleStatus;
  /** The `pdk:` input of the template's .github/workflows/gds.yaml at that commit. */
  pdk: string;
  /** The LibreLane version the template's GDS action installs, or null when it installs none. */
  librelane: string | null;
  /**
   * The PDK version (open_pdks commit) that tt-gds-action's precheck installs for this PDK at the
   * shuttle ref (`precheck/action.yml`, PDK_VERSION). Local analog DRC and LVS use it, so they check
   * against the same PDK as CI. Null when the ref sets none.
   */
  precheckPdk: string | null;
  verified: string;
}

/**
 * The container TapeLoop runs cocotb tests in when Icarus Verilog is not installed locally
 * (ADR 0004). TapeLoop builds `tapeloop-sim:<hash>` from this base image with this Icarus Verilog
 * package, Python and a compiler (cocotb builds from source), once, on the user's agreement.
 */
export interface SimulationPin {
  /** Base image by digest: "ubuntu:24.04@sha256:…". */
  image: string;
  /** The image's apt package version of Icarus Verilog, installed exactly. */
  iverilog: string;
  /**
   * The Icarus Verilog version CI's gate-level test installs (tt-gds-action `gl_test/action.yml`,
   * TinyTapeout's own build). Not in the image: recorded so `doctor --check-pins` can say how the
   * two differ and warn when CI's changes (ADR 0004, Amendments).
   */
  ciGateLevelIverilog: string;
  /**
   * The Icarus Verilog CI's gate-level test installs (Tiny Tapeout's fork, at the tag its release
   * package is built from), built from source into the simulation image for gate-level runs only
   * (ADR 0004, Amendments, 2026-11-25): Ubuntu's 12.0 leaves the IHP cells' timing-check delayed
   * nets undriven. RTL tests keep `iverilog`, as CI's test workflow does.
   */
  gateLevel: { repository: string; tag: string; commit: string };
  verified: string;
}

/**
 * The container TapeLoop runs Magic, netgen and ngspice in when they are not installed locally
 * (ADR 0004, Amendments, 2026-11-25). TapeLoop builds `tapeloop-analog:<hash>` from this base image,
 * Magic and netgen from source at these tags (each checked against its commit), and ngspice from
 * the base image's apt package, once, on the user's agreement. xschem and KLayout need a window and
 * are never in it.
 */
export interface AnalogPin {
  /** Base image by digest: "ubuntu:24.04@sha256:…". */
  image: string;
  /**
   * Magic at the version CI's precheck uses: the magic-vlsi of the nixpkgs commit that
   * tt-support-tools' precheck/default.nix imports (`nixpkgs`, compared by doctor --check-pins).
   */
  magic: { tag: string; commit: string; nixpkgs: string };
  /** netgen at the version LibreLane's image ships for the pinned LibreLane. */
  netgen: { tag: string; commit: string };
  /** The base image's apt package version of ngspice, installed exactly. */
  ngspice: string;
  verified: string;
}

/**
 * The layout renderer /view-chip uses (ADR 0012): KLayout's own Python module (`klayout` on PyPI),
 * installed with pip into a TapeLoop-managed environment, `venvs/klayout-<version>`, as
 * tt-support-tools' requirements are. It follows the KLayout CI's precheck runs its DRC with
 * (`precheck.klayout`), never PyPI's newest (ADR 0012, Amendments, 2026-12-04).
 */
export interface ViewerPin {
  /** The exact `klayout` release on PyPI. */
  klayout: string;
  verified: string;
}

/**
 * The image /chip-art's real rule check runs in (ADR 0013): CI precheck's own Magic and KLayout,
 * from the two nixpkgs revisions tt-support-tools' precheck/default.nix pins, and precheck's deck
 * files from tt-support-tools at a commit. Built on the user's agreement by a throwaway nix
 * container whose output is imported as `tapeloop-precheck:<hash>`; optional.
 */
export interface PrecheckPin {
  /** The nixos/nix image the closure is built in, by digest. */
  nixImage: string;
  /** precheck/default.nix's base nixpkgs (Magic) and its separate KLayout nixpkgs. */
  nixpkgs: { base: string; klayout: string };
  magic: string;
  klayout: string;
  ttSupportTools: { repository: string; commit: string };
  /** Measured when pinned: the image on disk, and Docker's temporary space while it builds. */
  imageSize: string;
  buildSpace: string;
  verified: string;
}

/** The image library /chip-art decodes pictures with (ADR 0013): Pillow on PyPI. */
export interface ArtPin {
  pillow: string;
  verified: string;
}

/**
 * Deep research (ADR 0014): Firecrawl's REST API, which tt_web_search and tt_web_read call with the
 * user's key, and the document parser image: LiteParse with LibreOffice and Tesseract's English data,
 * built on the user's agreement from a Debian snapshot so every build gets the same packages.
 */
export interface ResearchPin {
  firecrawl: {
    /** The API version TapeLoop's requests are written for (the OpenAPI document's info.version). */
    api: string;
    baseUrl: string;
    /** The OpenAPI document the weekly report reads to see the version and the fields still exist. */
    openapi: string;
    verified: string;
  };
  parser: {
    /** The Debian image, by digest. */
    image: string;
    /** snapshot.debian.org's timestamp the image's packages come from. */
    snapshot: string;
    /** The exact version of LibreOffice's writer, calc and impress packages in that snapshot. */
    libreoffice: string;
    liteparse: {
      version: string;
      repository: string;
      /** The repository's commit at the release, for reading its source. */
      commit: string;
      /** The manylinux wheels' sha256 on PyPI, by machine. */
      wheels: { aarch64: string; x86_64: string };
    };
    /** Tesseract's language data (tessdata_best), English always in the image. */
    tessdata: { repository: string; commit: string; eng: string };
    /** Measured when pinned. */
    imageSize: string;
    verified: string;
  };
}

/**
 * A skill adapted from a repository other than mattpocock/skills (ADR 0014): kept under its
 * upstream's licence, with that licence's text beside it.
 */
export interface AdaptedSkillsPin {
  repository: string;
  commit: string;
  /** SPDX id of the upstream licence. */
  license: string;
  /** sha256 of the upstream LICENSE file at the commit; the copy beside each skill must match. */
  licenseSha256: string;
  skills: string[];
  verified: string;
}

export interface Pins {
  pi: PiPin;
  simulation: SimulationPin;
  analog: AnalogPin;
  viewer: ViewerPin;
  precheck: PrecheckPin;
  art: ArtPin;
  research: ResearchPin;
  adaptedSkills: Record<string, AdaptedSkillsPin>;
  mattpocockSkills: { repository: string; commit: string; verified: string } | null;
  templates: Record<string, TemplatePin>;
}

const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const COMMIT = /^[0-9a-f]{40}$/;
const INTEGRITY = /^sha512-[A-Za-z0-9+/]+={0,2}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const IMAGE = /^[a-z0-9./_-]+(?::[A-Za-z0-9._-]+)?@sha256:[0-9a-f]{64}$/;
const SHUTTLE = /^[a-z0-9]+$/;
const PDK = /^[A-Za-z0-9-]+$/;
/** Exact LibreLane releases, including PEP 440 pre-releases such as 3.1.0.dev4 and 3.1.0rc1. */
const LIBRELANE = /^\d+\.\d+\.\d+(?:\.?(?:a|b|rc|dev|post)\d+|[.-][0-9A-Za-z.]+)?$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireString(obj: Record<string, unknown>, key: string, where: string, re?: RegExp) {
  const value = obj[key];
  if (typeof value !== "string" || value === "") {
    throw new Error(`${where}.${key} must be a non-empty string`);
  }
  if (re && !re.test(value)) {
    throw new Error(`${where}.${key} has an invalid format: ${value}`);
  }
  return value;
}

export function parsePins(json: unknown): Pins {
  if (!isRecord(json)) throw new Error("pins must be a JSON object");
  const pi = json.pi;
  if (!isRecord(pi)) throw new Error("pins.pi must be an object");
  const piPin: PiPin = {
    package: requireString(pi, "package", "pins.pi"),
    version: requireString(pi, "version", "pins.pi", EXACT_VERSION),
    tag: requireString(pi, "tag", "pins.pi"),
    commit: requireString(pi, "commit", "pins.pi", COMMIT),
    integrity: requireString(pi, "integrity", "pins.pi", INTEGRITY),
    verified: requireString(pi, "verified", "pins.pi", DATE),
  };

  let skills: Pins["mattpocockSkills"] = null;
  if (json.mattpocockSkills !== null) {
    const s = json.mattpocockSkills;
    if (!isRecord(s)) throw new Error("pins.mattpocockSkills must be an object or null");
    skills = {
      repository: requireString(s, "repository", "pins.mattpocockSkills"),
      commit: requireString(s, "commit", "pins.mattpocockSkills", COMMIT),
      verified: requireString(s, "verified", "pins.mattpocockSkills", DATE),
    };
  }

  const sim = json.simulation;
  if (!isRecord(sim)) throw new Error("pins.simulation must be an object");
  const simulation: SimulationPin = {
    image: requireString(sim, "image", "pins.simulation", IMAGE),
    iverilog: requireString(sim, "iverilog", "pins.simulation", /^[0-9A-Za-z.+~:-]+$/),
    ciGateLevelIverilog: requireString(
      sim,
      "ciGateLevelIverilog",
      "pins.simulation",
      /^[0-9A-Za-z.+~:-]+$/,
    ),
    gateLevel: (() => {
      const gl = sim.gateLevel;
      if (!isRecord(gl)) throw new Error("pins.simulation.gateLevel must be an object");
      return {
        repository: requireString(
          gl,
          "repository",
          "pins.simulation.gateLevel",
          /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/,
        ),
        tag: requireString(gl, "tag", "pins.simulation.gateLevel", /^v\d+\.\d+$/),
        commit: requireString(gl, "commit", "pins.simulation.gateLevel", COMMIT),
      };
    })(),
    verified: requireString(sim, "verified", "pins.simulation", DATE),
  };

  const an = json.analog;
  if (!isRecord(an)) throw new Error("pins.analog must be an object");
  const magic = an.magic;
  const netgen = an.netgen;
  if (!isRecord(magic)) throw new Error("pins.analog.magic must be an object");
  if (!isRecord(netgen)) throw new Error("pins.analog.netgen must be an object");
  const analog: AnalogPin = {
    image: requireString(an, "image", "pins.analog", IMAGE),
    magic: {
      tag: requireString(magic, "tag", "pins.analog.magic", /^\d+\.\d+\.\d+$/),
      commit: requireString(magic, "commit", "pins.analog.magic", COMMIT),
      nixpkgs: requireString(magic, "nixpkgs", "pins.analog.magic", COMMIT),
    },
    netgen: {
      tag: requireString(netgen, "tag", "pins.analog.netgen", /^\d+\.\d+\.\d+$/),
      commit: requireString(netgen, "commit", "pins.analog.netgen", COMMIT),
    },
    ngspice: requireString(an, "ngspice", "pins.analog", /^[0-9A-Za-z.+~:-]+$/),
    verified: requireString(an, "verified", "pins.analog", DATE),
  };

  const vw = json.viewer;
  if (!isRecord(vw)) throw new Error("pins.viewer must be an object");
  const viewer: ViewerPin = {
    klayout: requireString(vw, "klayout", "pins.viewer", /^\d+\.\d+\.\d+$/),
    verified: requireString(vw, "verified", "pins.viewer", DATE),
  };

  if (!isRecord(json.templates)) throw new Error("pins.templates must be an object");
  const templates: Record<string, TemplatePin> = {};
  for (const [id, raw] of Object.entries(json.templates)) {
    const where = `pins.templates.${id}`;
    if (!isRecord(raw)) throw new Error(`${where} must be an object`);
    let librelane: string | null = null;
    if (raw.librelane !== null) librelane = requireString(raw, "librelane", where, LIBRELANE);
    let precheckPdk: string | null = null;
    if (raw.precheckPdk !== null && raw.precheckPdk !== undefined) {
      precheckPdk = requireString(raw, "precheckPdk", where, COMMIT);
    }
    templates[id] = {
      commit: requireString(raw, "commit", where, COMMIT),
      shuttle: requireString(raw, "shuttle", where, SHUTTLE),
      shuttleCommit: requireString(raw, "shuttleCommit", where, COMMIT),
      shuttleStatus: parseShuttleStatus(raw.shuttleStatus, `${where}.shuttleStatus`),
      pdk: requireString(raw, "pdk", where, PDK),
      librelane,
      precheckPdk,
      verified: requireString(raw, "verified", where, DATE),
    };
  }
  const pc = json.precheck;
  if (!isRecord(pc)) throw new Error("pins.precheck must be an object");
  const nixpkgs = pc.nixpkgs;
  const tts = pc.ttSupportTools;
  if (!isRecord(nixpkgs)) throw new Error("pins.precheck.nixpkgs must be an object");
  if (!isRecord(tts)) throw new Error("pins.precheck.ttSupportTools must be an object");
  const precheck: PrecheckPin = {
    nixImage: requireString(pc, "nixImage", "pins.precheck", IMAGE),
    nixpkgs: {
      base: requireString(nixpkgs, "base", "pins.precheck.nixpkgs", COMMIT),
      klayout: requireString(nixpkgs, "klayout", "pins.precheck.nixpkgs", COMMIT),
    },
    magic: requireString(pc, "magic", "pins.precheck", /^\d+\.\d+\.\d+$/),
    klayout: requireString(pc, "klayout", "pins.precheck", /^\d+\.\d+\.\d+$/),
    ttSupportTools: {
      repository: requireString(tts, "repository", "pins.precheck.ttSupportTools", /^https:\/\//),
      commit: requireString(tts, "commit", "pins.precheck.ttSupportTools", COMMIT),
    },
    imageSize: requireString(pc, "imageSize", "pins.precheck", /^[\d.]+ [GM]B$/),
    buildSpace: requireString(pc, "buildSpace", "pins.precheck", /^[\d.]+ [GM]B$/),
    verified: requireString(pc, "verified", "pins.precheck", DATE),
  };
  const ar = json.art;
  if (!isRecord(ar)) throw new Error("pins.art must be an object");
  const art: ArtPin = {
    pillow: requireString(ar, "pillow", "pins.art", /^\d+\.\d+\.\d+$/),
    verified: requireString(ar, "verified", "pins.art", DATE),
  };
  const rs = json.research;
  if (!isRecord(rs)) throw new Error("pins.research must be an object");
  const fc = rs.firecrawl;
  const pa = rs.parser;
  if (!isRecord(fc)) throw new Error("pins.research.firecrawl must be an object");
  if (!isRecord(pa)) throw new Error("pins.research.parser must be an object");
  const lp = pa.liteparse;
  const td = pa.tessdata;
  if (!isRecord(lp)) throw new Error("pins.research.parser.liteparse must be an object");
  if (!isRecord(td)) throw new Error("pins.research.parser.tessdata must be an object");
  const wheels = lp.wheels;
  if (!isRecord(wheels)) throw new Error("pins.research.parser.liteparse.wheels must be an object");
  const SHA256 = /^[0-9a-f]{64}$/;
  const research: ResearchPin = {
    firecrawl: {
      api: requireString(fc, "api", "pins.research.firecrawl", /^v\d+$/),
      baseUrl: requireString(fc, "baseUrl", "pins.research.firecrawl", /^https:\/\/[^\s]+[^/]$/),
      openapi: requireString(fc, "openapi", "pins.research.firecrawl", /^https:\/\//),
      verified: requireString(fc, "verified", "pins.research.firecrawl", DATE),
    },
    parser: {
      image: requireString(pa, "image", "pins.research.parser", IMAGE),
      snapshot: requireString(pa, "snapshot", "pins.research.parser", /^\d{8}T\d{6}Z$/),
      libreoffice: requireString(pa, "libreoffice", "pins.research.parser", /^[0-9A-Za-z.+~:-]+$/),
      liteparse: {
        version: requireString(lp, "version", "pins.research.parser.liteparse", /^\d+\.\d+\.\d+$/),
        repository: requireString(
          lp,
          "repository",
          "pins.research.parser.liteparse",
          /^https:\/\//,
        ),
        commit: requireString(lp, "commit", "pins.research.parser.liteparse", COMMIT),
        wheels: {
          aarch64: requireString(
            wheels,
            "aarch64",
            "pins.research.parser.liteparse.wheels",
            SHA256,
          ),
          x86_64: requireString(wheels, "x86_64", "pins.research.parser.liteparse.wheels", SHA256),
        },
      },
      tessdata: {
        repository: requireString(td, "repository", "pins.research.parser.tessdata", /^https:\/\//),
        commit: requireString(td, "commit", "pins.research.parser.tessdata", COMMIT),
        eng: requireString(td, "eng", "pins.research.parser.tessdata", SHA256),
      },
      imageSize: requireString(pa, "imageSize", "pins.research.parser", /^[\d.]+ [GM]B$/),
      verified: requireString(pa, "verified", "pins.research.parser", DATE),
    },
  };
  const ad = json.adaptedSkills;
  if (!isRecord(ad)) throw new Error("pins.adaptedSkills must be an object");
  const adaptedSkills: Record<string, AdaptedSkillsPin> = {};
  for (const [id, raw] of Object.entries(ad)) {
    const where = `pins.adaptedSkills.${id}`;
    if (!isRecord(raw)) throw new Error(`${where} must be an object`);
    const list = raw.skills;
    if (!Array.isArray(list) || list.length === 0 || !list.every((x) => typeof x === "string"))
      throw new Error(`${where}.skills must list the skills taken from it`);
    adaptedSkills[id] = {
      repository: requireString(raw, "repository", where, /^https:\/\/github\.com\/[^/]+\/[^/]+$/),
      commit: requireString(raw, "commit", where, COMMIT),
      license: requireString(raw, "license", where, /^[A-Za-z0-9.-]+$/),
      licenseSha256: requireString(raw, "licenseSha256", where, SHA256),
      skills: list as string[],
      verified: requireString(raw, "verified", where, DATE),
    };
  }
  return {
    pi: piPin,
    simulation,
    analog,
    viewer,
    precheck,
    art,
    research,
    adaptedSkills,
    mattpocockSkills: skills,
    templates,
  };
}

const SHUTTLE_STATES: readonly ShuttleState[] = ["open", "future", "closed", "unlisted"];

function parseShuttleStatus(raw: unknown, where: string): ShuttleStatus {
  if (!isRecord(raw)) throw new Error(`${where} must be an object`);
  const state = raw.state;
  if (typeof state !== "string" || !SHUTTLE_STATES.includes(state as ShuttleState))
    throw new Error(`${where}.state must be one of ${SHUTTLE_STATES.join(", ")}`);
  const out: ShuttleStatus = {
    state: state as ShuttleState,
    checked: requireString(raw, "checked", where, DATE),
  };
  if (state === "open" || state === "closed")
    out.closes = requireString(raw, "closes", where, DATE);
  if (state === "future") out.deadline = requireString(raw, "deadline", where);
  if (raw.reserved === true) out.reserved = true;
  return out;
}

/** Reads and validates data/versions.json. */
export function loadPins(dir?: string): Pins {
  return parsePins(readDataJson("versions.json", dir));
}
