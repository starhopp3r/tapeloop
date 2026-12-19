/**
 * `tapeloop doctor --check-pins`: has upstream moved since data/versions.json was verified?
 *
 * It reads, over the network:
 * - https://tinytapeout.com/guides/local-hardening/, step 4: `export PDK=…` and
 *   `export LIBRELANE_TAG=…` per PDK, and the tt-gds-action file the guide points to for the
 *   current values ("look at the default value for the input called librelane-version");
 * - that action.yml on tt-gds-action's main branch, and again at each template's pinned shuttle
 *   ref, for the LibreLane version the action installs per PDK;
 * - precheck/action.yml at the shuttle ref, for the PDK version precheck installs;
 * - each template repository's HEAD (live/sources.ts readRepoHead, as the startup check reads it),
 *   and its gds.yaml there, for a new commit, shuttle or PDK; when HEAD moved, what the tag its
 *   gds.yaml names installs (action.yml and precheck/action.yml at that tag) and the LibreLane its
 *   `.devcontainer/Dockerfile` installs, to say whether the template waits for newer tools (ADR
 *   0004, Amendments, 2026-12-05, "templates that need newer tools wait");
 * - for analog templates, tt-support-tools' precheck/default.nix on main (the ref precheck checks
 *   out by default), whose base nixpkgs gives CI's Magic: the analog image's Magic pin follows it;
 * - `git ls-remote --tags` of tt-gds-action, for the commit each pinned shuttle tag points to now
 *   (tags can be moved; the templates' workflows and CI follow the tag);
 * - Tiny Tapeout's shuttle API and https://tinytapeout.com/chips/, through live/sources.ts (the
 *   readers the startup check uses), for each template's shuttle now against the recorded
 *   `shuttleStatus` (the offline fallback; information only), the other shuttles open on its PDK,
 *   shuttles the API lists that the chips page does not, and a change in the API's fields;
 * - gl_test/action.yml at the shuttle ref, for the Icarus Verilog version CI's gate-level test
 *   installs, compared with the version the simulation image builds for gate-level runs.
 *
 * It only reports. TapeLoop never re-pins or migrates a project on its own (CLAUDE.md).
 */

import { type LiveSources, liveShuttleById, liveShuttleFor, type Read } from "../live/live.js";
import {
  type ActionDefaults,
  actionLibrelane,
  compareRelease,
  GDS_ACTION_REPO,
  parseActionDefaults,
  parseDevcontainerLibrelane,
  parseGdsWorkflow,
  parsePrecheckPdks,
  parseShuttleApi,
  parseTagCommits,
  readChips,
  readRepoHead,
  SHUTTLE_API_URL,
  shuttleApiShape,
  TOOL_VERSION,
  templateFileUrl,
} from "../live/sources.js";
import { shuttleWords, tilesWords } from "../live/words.js";
import type {
  AnalogPin,
  ArtPin,
  PrecheckPin,
  ResearchPin,
  SimulationPin,
  ViewerPin,
} from "../pins.js";
import type { BoundRunner } from "../project/run.js";
import { checkResearchPins } from "../research/pins-check.js";
import { CHIPS_URL, describeShuttle } from "../shuttle.js";
import type { Template } from "../templates.js";

export const HARDENING_GUIDE_URL = "https://tinytapeout.com/guides/local-hardening/";

export type FetchText = (url: string, options?: { accept?: string }) => Promise<string>;

/**
 * What a finding is about, for the weekly report's sections (ADR 0011): a template's commit, a
 * pinned tool or ref, a shuttle (information TapeLoop shows live), or a source that could not be
 * read.
 */
export type PinTopic = "template" | "tool" | "shuttle" | "source";

/**
 * A pinned shuttle tag that no longer points to its `shuttleCommit`, as data, so the weekly report
 * can track it without reading the message (ADR 0004, Amendments, 2026-12-05).
 */
export interface MovedTag {
  /** The tag, the template's pinned shuttle ("ttihp27a"). */
  shuttle: string;
  /** `shuttleCommit`: the commit the pins record. */
  pinned: string;
  /** The commit the tag points to now. */
  now: string;
  /** The template's PDK, for what the action installs. */
  pdk: string;
  /** The LibreLane the action installs for the PDK at the tag now, when read. */
  librelane?: string;
  /** The PDK commit precheck installs at the tag now, when read. */
  precheckPdk?: string;
  /**
   * Tiny Tapeout has given the shuttle's dates: the live reading has a closing date, or shows it
   * open, while the recorded status has only an expected month. The closing date (YYYY-MM-DD), or
   * "open" without one.
   */
  announced?: string;
}

/**
 * A template that waits (ADR 0004, Amendments, 2026-12-05, "templates that need newer tools
 * wait"): its HEAD moved, and the tt-gds-action tag HEAD's gds.yaml names installs, at the commit
 * it points to now, other tools for the template's PDK than the pins. Only the tools that differ.
 */
export interface WaitingTemplate {
  /** The template's HEAD commit. */
  head: string;
  /** The tag HEAD's workflows name ("ttsky27a"); may be the pinned shuttle tag, moved. */
  shuttle: string;
  /** The commit the tag points to now. */
  commit: string;
  /** The template's PDK. */
  pdk: string;
  /** The LibreLane the tag installs for the PDK, and the pin. */
  librelane?: { ci: string; here: string };
  /** The PDK commit the tag's precheck installs, and the pin. */
  precheckPdk?: { ci: string; here: string };
  /** The LibreLane HEAD's `.devcontainer/Dockerfile` installs, when read: a second source. */
  devcontainer?: string;
  /** Tiny Tapeout has given the dates of the shuttle the tag is named after (as MovedTag's). */
  announced?: string;
}

export interface PinFinding {
  template: string | null;
  /** "info": worth knowing, nothing to act on yet (a newer shuttle ref the template does not use). */
  status: "ok" | "warn" | "info";
  message: string;
  topic: PinTopic;
  /** Set on the finding that a pinned shuttle tag moved. */
  tag?: MovedTag;
  /**
   * Set on a finding about what tt-gds-action installs at a template's pinned shuttle tag (LibreLane,
   * the precheck PDK): the tag. While a moved tag waits for its re-pin condition, the weekly report
   * lists these as information (ADR 0004, Amendments, 2026-12-05).
   */
  atTag?: string;
  /** Set on the finding that a template moved, when it waits for newer tools. */
  waits?: WaitingTemplate;
  /**
   * Set on a finding about what tt-gds-action's main installs: the PDK. While a template of that PDK
   * waits, the weekly report lists it as information (ADR 0004, Amendments, 2026-12-05).
   */
  atMain?: string;
  /**
   * Set on a finding where Tiny Tapeout's local-hardening guide lists a different LIBRELANE_TAG
   * than the pin: the PDK. The template's own shuttle tag decides what CI runs, so the weekly
   * report treats a guide mismatch as information when the shuttle tag already matches the pin.
   */
  atGuide?: string;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;|&rsquo;|&lsquo;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/** The page's text with tags removed, one line per source line. */
export function htmlText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/g, "")
      .replace(/<br\s*\/?>/g, "\n")
      .replace(/<\/(pre|p|div|li|h\d|tr|td|code)>/g, "\n")
      .replace(/<[^>]+>/g, ""),
  );
}

export interface GuideFacts {
  /** PDK name to the LIBRELANE_TAG the guide exports with it. */
  librelane: Record<string, string>;
  /** The tt-gds-action file the guide names for current values, when it links one. */
  actionUrl?: string;
}

/** Reads step 4 of the hardening guide. */
export function parseGuide(html: string): GuideFacts {
  const text = htmlText(html);
  const librelane: Record<string, string> = {};
  const re = /export\s+PDK=([A-Za-z0-9-]+)\s+export\s+LIBRELANE_TAG=([0-9A-Za-z.]+)/g;
  for (const m of text.matchAll(re)) librelane[m[1] as string] = m[2] as string;
  const link =
    /href="(https:\/\/github\.com\/TinyTapeout\/tt-gds-action\/blob\/[^"#]+\/action\.yml)/.exec(
      html,
    );
  return { librelane, ...(link ? { actionUrl: link[1] as string } : {}) };
}

/** github.com/<o>/<r>/blob/<ref>/<path> to raw.githubusercontent.com. */
export function rawGithubUrl(blobUrl: string): string {
  return blobUrl.replace(
    /^https:\/\/github\.com\/([^/]+\/[^/]+)\/blob\//,
    "https://raw.githubusercontent.com/$1/",
  );
}

export interface PinsCheckDeps {
  fetchText: FetchText;
  /** Bound to a directory: what it runs (git ls-remote of a URL) does not depend on one. */
  run: BoundRunner;
  /** The analog image's pins, checked when an analog template is among the templates. */
  analog?: AnalogPin;
  /** The simulation image's pins, for the comparison with CI's gate-level Icarus Verilog. */
  simulation?: SimulationPin;
  /** /view-chip's KLayout pin, compared with the newest release on PyPI (ADR 0012). */
  viewer?: ViewerPin;
  /** /chip-art's precheck tools image, compared with tt-support-tools' main (ADR 0013). */
  precheck?: PrecheckPin;
  /** /chip-art's picture reader, Pillow, compared with the newest release on PyPI (ADR 0013). */
  art?: ArtPin;
  /** Deep research's Firecrawl API and document parser (ADR 0014). */
  research?: ResearchPin;
  /** Today, for the shuttle status's checked date and closing dates. */
  today?: Date;
}

/** The Icarus Verilog version in gl_test/action.yml's TinyTapeout .deb ("iverilog_13.0-1_amd64.deb"). */
export function parseGlTestIverilog(yml: string): string | undefined {
  return /iverilog_([0-9][0-9A-Za-z.+~]*)-\d+_[a-z0-9]+\.deb/.exec(yml)?.[1];
}

const sameDay = (a?: string, b?: string) => (a ?? "").slice(0, 10) === (b ?? "").slice(0, 10);

export const PRECHECK_NIX_URL =
  "https://raw.githubusercontent.com/TinyTapeout/tt-support-tools/main/precheck/default.nix";

/** The nixpkgs commit precheck/default.nix takes KLayout from (its own import), when separate. */
export function parsePrecheckKlayoutNixpkgs(nix: string): string | undefined {
  return /klayoutPkgs\s*=\s*import\s*\(\s*fetchTarball\s*"https:\/\/github\.com\/NixOS\/nixpkgs\/archive\/([0-9a-f]{40})\.tar\.gz"/.exec(
    nix,
  )?.[1];
}

/** GitHub's compare of two tt-support-tools commits: the files that changed under precheck/. */
export function precheckFilesChanged(json: string): string[] | Error {
  try {
    const files = (JSON.parse(json) as { files?: { filename?: unknown }[] }).files ?? [];
    return files.map((f) => String(f.filename ?? "")).filter((f) => f.startsWith("precheck/"));
  } catch (e) {
    return e instanceof Error ? e : new Error(String(e));
  }
}

export const PYPI_PILLOW_URL = "https://pypi.org/pypi/pillow/json";

/** The nixpkgs commit precheck/default.nix takes `pkgs` (and so magic-vlsi) from. */
export function parsePrecheckNixpkgs(nix: string): string | undefined {
  const pkgs =
    /pkgs\s*\?\s*import\s*\(\s*fetchTarball\s*"https:\/\/github\.com\/NixOS\/nixpkgs\/archive\/([0-9a-f]{40})\.tar\.gz"/.exec(
      nix,
    );
  return pkgs?.[1];
}

async function tryFetch(fetchText: FetchText, url: string): Promise<string | Error> {
  try {
    return await fetchText(url);
  } catch (err) {
    return err instanceof Error ? err : new Error(String(err));
  }
}

/**
 * Whether Tiny Tapeout has given a shuttle's dates where the pins record only an expected month:
 * the live reading (as the startup check derives it) has a closing date or shows the shuttle open,
 * while the recorded status has no closing date. The closing date (YYYY-MM-DD), "open" without
 * one, or undefined. `id` is the template's pinned shuttle by default; for another (the one a
 * moved template targets), the pins record nothing, so only the live reading counts.
 */
export function shuttleAnnounced(
  t: Template,
  live: LiveSources,
  today: Date,
  id: string = t.pin.shuttle,
): string | undefined {
  if (id === t.pin.shuttle && t.pin.shuttleStatus.closes) return undefined;
  if (!live.shuttles && !live.chips) return undefined;
  const now =
    id === t.pin.shuttle
      ? liveShuttleFor(t, live, today).shuttle
      : liveShuttleById(id, t, live, today);
  if (now.source !== "live") return undefined;
  if (now.value.closesAt) return now.value.closesAt.slice(0, 10);
  return now.value.state === "open" ? "open" : undefined;
}

/** Compares the pins with upstream. Network failures become findings, never exceptions. */
export async function checkPins(
  templates: readonly Template[],
  deps: PinsCheckDeps,
): Promise<PinFinding[]> {
  const findings: PinFinding[] = [];
  const topicOf = (message: string, topic: PinTopic): PinTopic =>
    /^Could not (read|list) /.test(message) ? "source" : topic;
  const warn = (template: string | null, message: string, topic: PinTopic = "tool") =>
    findings.push({ template, status: "warn", message, topic: topicOf(message, topic) });
  const ok = (template: string | null, message: string, topic: PinTopic = "tool") =>
    findings.push({ template, status: "ok", message, topic });

  const guideHtml = await tryFetch(deps.fetchText, HARDENING_GUIDE_URL);
  let guide: GuideFacts | undefined;
  if (guideHtml instanceof Error)
    warn(null, `Could not read ${HARDENING_GUIDE_URL}: ${guideHtml.message}`);
  else guide = parseGuide(guideHtml);

  const actionUrl = guide?.actionUrl
    ? rawGithubUrl(guide.actionUrl)
    : `https://raw.githubusercontent.com/${GDS_ACTION_REPO}/main/action.yml`;
  const mainYml = await tryFetch(deps.fetchText, actionUrl);
  let mainDefaults: ActionDefaults | undefined;
  if (mainYml instanceof Error) warn(null, `Could not read ${actionUrl}: ${mainYml.message}`);
  else mainDefaults = parseActionDefaults(mainYml);

  const info = (template: string | null, message: string, topic: PinTopic = "shuttle") =>
    findings.push({ template, status: "info", message, topic });
  // Newer shuttle refs of tt-gds-action in each pinned series (ttsky26d -> ttsky26e).
  const tags = await deps.run(
    "git",
    ["ls-remote", "--tags", `https://github.com/${GDS_ACTION_REPO}`],
    { timeoutMs: 30_000 },
  );
  const refs = [...tags.stdout.matchAll(/refs\/tags\/([A-Za-z0-9._-]+?)(?:\^\{\})?$/gm)].map(
    (m) => m[1] as string,
  );
  const tagCommits = parseTagCommits(tags.stdout);
  const today = deps.today ?? new Date();
  const todayText = today.toISOString().slice(0, 10);
  // Tiny Tapeout's shuttles, read as the startup check reads them (live/sources.ts).
  const live: LiveSources = { heads: {}, npm: {} };
  const stamp = <T>(data: T): Read<T> => ({ at: today.toISOString(), data });
  try {
    const text = await deps.fetchText(SHUTTLE_API_URL, { accept: "application/json" });
    live.shuttles = stamp([...parseShuttleApi(text).values()]);
    // The fields the API answers with, against those TapeLoop was written for: information.
    const shape = shuttleApiShape(text);
    if (shape.added.length > 0 || shape.missing.length > 0)
      info(
        null,
        `Tiny Tapeout's shuttle API changed shape: ${[
          shape.added.length ? `new fields ${shape.added.join(", ")}` : "",
          shape.missing.length
            ? `fields no longer on every shuttle ${shape.missing.join(", ")}`
            : "",
        ]
          .filter(Boolean)
          .join("; ")}. TapeLoop reads slug, deadline, tiles_total, tiles_used and tiles_reserved.`,
      );
  } catch (e) {
    warn(null, `Could not read Tiny Tapeout's shuttle API: ${(e as Error).message}`);
  }
  try {
    live.chips = stamp([...(await readChips(deps.fetchText, CHIPS_URL)).values()]);
  } catch (e) {
    warn(null, `Could not read ${CHIPS_URL}: ${(e as Error).message}`);
  }
  const glIverilog = new Map<string, string | Error>();
  const unlistedSaid = new Set<string>();
  const newer = (shuttle: string) => {
    const series = /^([a-z]+)\d/.exec(shuttle)?.[1];
    return [...new Set(refs)]
      .filter((r) => series && r.startsWith(series) && r.length === shuttle.length && r > shuttle)
      .sort();
  };

  const refCache = new Map<
    string,
    { action: ActionDefaults | Error; precheck: Record<string, string> | Error }
  >();
  /** What tt-gds-action installs at a ref (a tag): action.yml's defaults and precheck's PDKs. */
  const atRef = async (ref: string) => {
    let at = refCache.get(ref);
    if (!at) {
      const a = await tryFetch(
        deps.fetchText,
        `https://raw.githubusercontent.com/${GDS_ACTION_REPO}/${ref}/action.yml`,
      );
      const p = await tryFetch(
        deps.fetchText,
        `https://raw.githubusercontent.com/${GDS_ACTION_REPO}/${ref}/precheck/action.yml`,
      );
      at = {
        action: a instanceof Error ? a : parseActionDefaults(a),
        precheck: p instanceof Error ? p : parsePrecheckPdks(p),
      };
      refCache.set(ref, at);
    }
    return at;
  };
  for (const t of templates) {
    const pin = t.pin;
    // The guide.
    if (guide) {
      const g = guide.librelane[pin.pdk];
      if (!pin.librelane) {
        // Analog templates install no LibreLane.
      } else if (g === undefined) {
        warn(
          t.id,
          `The hardening guide no longer lists ${pin.pdk}; it lists ${Object.keys(guide.librelane).join(", ") || "no PDK"}.`,
        );
      } else if (g !== pin.librelane) {
        warn(
          t.id,
          `The hardening guide says LIBRELANE_TAG=${g} for ${pin.pdk}; the pin is ${pin.librelane}.`,
        );
        (findings.at(-1) as PinFinding).atGuide = pin.pdk;
      } else {
        ok(t.id, `The hardening guide agrees: ${pin.pdk} with LibreLane ${g}.`);
      }
    }
    // tt-gds-action main.
    if (mainDefaults && pin.librelane) {
      const v = actionLibrelane(mainDefaults, pin.pdk);
      if (v !== pin.librelane) {
        warn(
          t.id,
          `tt-gds-action main installs LibreLane ${v ?? "(none found)"} for ${pin.pdk}; the pin is ${pin.librelane}. The template's own ref decides what its CI uses.`,
        );
        (findings.at(-1) as PinFinding).atMain = pin.pdk;
      } else {
        ok(t.id, `tt-gds-action main installs LibreLane ${v} for ${pin.pdk}.`);
      }
    }
    // tt-gds-action at the pinned shuttle ref. Refs are tags and can be moved.
    const at = await atRef(pin.shuttle);
    if (at.action instanceof Error) {
      warn(t.id, `Could not read tt-gds-action@${pin.shuttle}: ${at.action.message}`);
    } else if (pin.librelane) {
      const v = actionLibrelane(at.action, pin.pdk);
      if (v !== pin.librelane) {
        warn(
          t.id,
          `tt-gds-action@${pin.shuttle} now installs LibreLane ${v ?? "(none found)"} for ${pin.pdk}; the pin is ${pin.librelane}. The tag has moved.`,
        );
        (findings.at(-1) as PinFinding).atTag = pin.shuttle;
      } else ok(t.id, `tt-gds-action@${pin.shuttle} installs LibreLane ${v}.`);
    }
    if (!(at.precheck instanceof Error) && pin.precheckPdk) {
      const v = at.precheck[pin.pdk];
      if (v !== pin.precheckPdk) {
        warn(
          t.id,
          `tt-gds-action@${pin.shuttle} precheck installs ${pin.pdk} ${v ?? "(none)"}; the pin is ${pin.precheckPdk}.`,
        );
        (findings.at(-1) as PinFinding).atTag = pin.shuttle;
      } else ok(t.id, `Precheck at ${pin.shuttle} installs ${pin.pdk} ${v.slice(0, 12)}.`);
    }
    // The tag itself: CI follows it, so a moved tag changes what every check above runs.
    const tagSha = tagCommits.get(pin.shuttle);
    if (tags.code !== 0 || tagCommits.size === 0) {
      warn(
        t.id,
        `Could not list tt-gds-action's tags: ${tags.stderr.trim() || `exit ${tags.code}`}`,
      );
    } else if (!tagSha) {
      warn(
        t.id,
        `tt-gds-action has no tag ${pin.shuttle} any more; the template's workflows use it.`,
      );
    } else if (tagSha !== pin.shuttleCommit) {
      warn(
        t.id,
        `tt-gds-action's tag ${pin.shuttle} has moved: it points to ${tagSha.slice(0, 12)}, the pin records ${pin.shuttleCommit.slice(0, 12)}. CI follows the tag. Compare: https://github.com/${GDS_ACTION_REPO}/compare/${pin.shuttleCommit}...${tagSha}`,
      );
      const librelane =
        at.action instanceof Error ? undefined : actionLibrelane(at.action, pin.pdk);
      const precheckPdk = at.precheck instanceof Error ? undefined : at.precheck[pin.pdk];
      const announced = shuttleAnnounced(t, live, today);
      (findings.at(-1) as PinFinding).tag = {
        shuttle: pin.shuttle,
        pinned: pin.shuttleCommit,
        now: tagSha,
        pdk: pin.pdk,
        ...(pin.librelane && librelane ? { librelane } : {}),
        ...(precheckPdk ? { precheckPdk } : {}),
        ...(announced ? { announced } : {}),
      };
    } else {
      ok(t.id, `tt-gds-action's tag ${pin.shuttle} still points to ${tagSha.slice(0, 12)}.`);
    }
    // The shuttle now, against the recorded status (the fallback shown offline). Shuttle dates are
    // information TapeLoop shows live, so a difference is information, never a warning.
    if (live.shuttles || live.chips) {
      const now = liveShuttleFor(t, live, today);
      const recorded = describeShuttle(pin.shuttle, pin.shuttleStatus, today);
      const words = `${pin.shuttle} ${shuttleWords(now.shuttle.value, today)}`;
      if (now.shuttle.source === "recorded") {
        // Neither source answered for it.
      } else if (
        now.shuttle.value.state === pin.shuttleStatus.state &&
        sameDay(now.shuttle.value.closesAt, pin.shuttleStatus.closes)
      ) {
        ok(t.id, `${words} (Tiny Tapeout, ${todayText}).`, "shuttle");
      } else {
        info(
          t.id,
          `${words} (Tiny Tapeout, ${todayText}); the recorded fallback says ${recorded}. Users see the live value; the record is used only offline.`,
        );
      }
      const others = now.open.filter((x) => x.id !== pin.shuttle);
      if (others.length > 0)
        info(
          t.id,
          `Tiny Tapeout also lists as open on ${pin.pdk}: ${others.map((x) => `${x.id} (${tilesWords(x, today, { short: true }) || shuttleWords(x, today, { short: true })})`).join(", ")}. Users see them live and can choose one; the template still targets ${pin.shuttle}.`,
        );
      // Open by the API but not on the chips page: never offered; said once per series.
      for (const x of now.unlisted) {
        if (unlistedSaid.has(x.id)) continue;
        unlistedSaid.add(x.id);
        info(
          null,
          `The shuttle API lists ${x.id} with a deadline still ahead (${x.closesAt?.slice(0, 10)}${x.tilesLeft === undefined ? "" : `, ${x.tilesLeft} tiles available, ${x.tilesHeld ?? 0} held`}), but tinytapeout.com/chips does not show it as open. TapeLoop does not offer it.`,
        );
      }
    }
    // CI's gate-level Icarus Verilog against the simulation image's.
    if (deps.simulation && t.kind === "digital") {
      let v = glIverilog.get(pin.shuttle);
      if (v === undefined) {
        const yml = await tryFetch(
          deps.fetchText,
          `https://raw.githubusercontent.com/${GDS_ACTION_REPO}/${pin.shuttle}/gl_test/action.yml`,
        );
        v =
          yml instanceof Error
            ? yml
            : (parseGlTestIverilog(yml) ?? new Error("no iverilog .deb found"));
        glIverilog.set(pin.shuttle, v);
      }
      if (v instanceof Error) {
        warn(t.id, `Could not read CI's gate-level Icarus Verilog at ${pin.shuttle}: ${v.message}`);
      } else if (v !== deps.simulation.ciGateLevelIverilog) {
        warn(
          t.id,
          `CI's gate-level test at ${pin.shuttle} now installs Icarus Verilog ${v}; the pin records ${deps.simulation.ciGateLevelIverilog}, and TapeLoop's simulation image builds ${deps.simulation.gateLevel.tag} (${deps.simulation.gateLevel.repository}) for gate-level runs. A gate-level result that differs between TapeLoop and CI may come from this.`,
        );
      } else {
        // Since 2026-11-25 the image builds CI's version for gate-level runs (ADR 0004, Amendments).
        ok(
          t.id,
          `CI's gate-level test at ${pin.shuttle} installs Icarus Verilog ${v} (TinyTapeout's build), the version TapeLoop's simulation image builds for gate-level runs (${deps.simulation.gateLevel.tag}); RTL tests use the image's ${deps.simulation.iverilog}, as the template's RTL test workflow does.`,
        );
      }
    }
    const later = newer(pin.shuttle);
    if (later.length > 0)
      info(
        t.id,
        `tt-gds-action has newer shuttle refs than the pinned ${pin.shuttle}: ${later.join(", ")}. The template still uses ${pin.shuttle}; a newer shuttle may be open.`,
      );
    // The template repository, read as the startup check reads it (live/sources.ts).
    let sha: string;
    try {
      sha = await readRepoHead(deps.fetchText, t.githubRepo);
    } catch (e) {
      warn(t.id, `Could not read ${t.repository} HEAD: ${(e as Error).message}`, "template");
      continue;
    }
    if (sha === pin.commit) {
      ok(t.id, `${t.githubRepo} HEAD is still the pinned ${sha.slice(0, 12)}.`, "template");
      continue;
    }
    const wf = await tryFetch(
      deps.fetchText,
      templateFileUrl(t.githubRepo, sha, ".github/workflows/gds.yaml"),
    );
    const facts = wf instanceof Error ? {} : parseGdsWorkflow(wf);
    const moved = [
      facts.ref && facts.ref !== pin.shuttle ? `shuttle ${pin.shuttle} → ${facts.ref}` : "",
      facts.pdk && facts.pdk !== pin.pdk ? `PDK ${pin.pdk} → ${facts.pdk}` : "",
    ].filter(Boolean);
    warn(
      t.id,
      `${t.githubRepo} has moved: HEAD ${sha.slice(0, 12)}, pin ${pin.commit.slice(0, 12)}${moved.length ? ` (${moved.join(", ")})` : ""}. Compare: https://github.com/${t.githubRepo}/compare/${pin.commit}...${sha}`,
      "template",
    );
    // Does the template wait for newer tools? What the tag HEAD's gds.yaml names installs at the
    // commit it points to now, against the pins (ADR 0004, Amendments, 2026-12-05).
    const target = facts.ref;
    const targetSha = target ? tagCommits.get(target) : undefined;
    if (target && targetSha && targetSha !== pin.shuttleCommit) {
      const there = await atRef(target);
      const l = there.action instanceof Error ? undefined : actionLibrelane(there.action, pin.pdk);
      const p = there.precheck instanceof Error ? undefined : there.precheck[pin.pdk];
      const waits: WaitingTemplate = {
        head: sha,
        shuttle: target,
        commit: targetSha,
        pdk: pin.pdk,
      };
      if (pin.librelane && l && TOOL_VERSION.test(l) && l !== pin.librelane)
        waits.librelane = { ci: l, here: pin.librelane };
      if (pin.precheckPdk && p && /^[0-9a-f]{40}$/.test(p) && p !== pin.precheckPdk)
        waits.precheckPdk = { ci: p, here: pin.precheckPdk };
      if (waits.librelane || waits.precheckPdk) {
        const docker = await tryFetch(
          deps.fetchText,
          templateFileUrl(t.githubRepo, sha, ".devcontainer/Dockerfile"),
        );
        const devcontainer =
          docker instanceof Error ? undefined : parseDevcontainerLibrelane(docker);
        if (devcontainer) waits.devcontainer = devcontainer;
        const announced = shuttleAnnounced(t, live, today, target);
        if (announced) waits.announced = announced;
        (findings.at(-1) as PinFinding).waits = waits;
      }
    }
  }
  if (deps.analog && templates.some((t) => t.kind === "analog")) {
    const nix = await tryFetch(deps.fetchText, PRECHECK_NIX_URL);
    const pin = deps.analog.magic;
    if (nix instanceof Error) warn(null, `Could not read ${PRECHECK_NIX_URL}: ${nix.message}`);
    else {
      const sha = parsePrecheckNixpkgs(nix);
      if (sha === pin.nixpkgs)
        ok(
          null,
          `Precheck's Nix environment still takes Magic from nixpkgs ${sha.slice(0, 12)}: the analog image's Magic ${pin.tag} matches CI.`,
        );
      else
        warn(
          null,
          `Precheck's Nix environment now takes Magic from nixpkgs ${sha ?? "(not found)"}; the analog image's Magic ${pin.tag} was pinned from ${pin.nixpkgs}. Read magic-vlsi's version there and re-pin analog.magic.`,
        );
    }
  }
  // /view-chip's renderer: the pinned KLayout Python module against the newest on PyPI. The pin
  // follows the KLayout CI's precheck runs its DRC with, not PyPI (ADR 0012, Amendments,
  // 2026-12-04): a newer release is information; CI's own KLayout moving is checked below.
  if (deps.viewer) {
    const json = await tryFetch(deps.fetchText, PYPI_KLAYOUT_URL);
    const latest = json instanceof Error ? json : pypiLatest(json);
    if (latest instanceof Error)
      warn(null, `Could not read ${PYPI_KLAYOUT_URL}: ${latest.message}`);
    else if (compareRelease(latest, deps.viewer.klayout) > 0)
      info(null, klayoutNewerWords(deps.viewer.klayout, latest), "tool");
    else
      ok(
        null,
        `KLayout's Python module ${deps.viewer.klayout}, /view-chip's renderer, is the newest on PyPI.`,
      );
  }
  // /chip-art's real check: the image's two nixpkgs pins and precheck's files (ADR 0013).
  if (deps.precheck) {
    const p = deps.precheck;
    if (deps.viewer && deps.viewer.klayout !== p.klayout)
      warn(null, klayoutApartWords(deps.viewer.klayout, p.klayout));
    const nix = await tryFetch(deps.fetchText, PRECHECK_NIX_URL);
    if (nix instanceof Error) warn(null, `Could not read ${PRECHECK_NIX_URL}: ${nix.message}`);
    else {
      const base = parsePrecheckNixpkgs(nix);
      const kl = parsePrecheckKlayoutNixpkgs(nix) ?? base;
      if (base === p.nixpkgs.base && kl === p.nixpkgs.klayout)
        ok(
          null,
          `Precheck's Nix environment still pins nixpkgs ${base?.slice(0, 12)} (Magic) and ${kl?.slice(0, 12)} (KLayout): /chip-art's check image (Magic ${p.magic}, KLayout ${p.klayout}) matches CI.`,
        );
      else
        warn(
          null,
          `Precheck's Nix environment now pins nixpkgs ${base ?? "(not found)"} (Magic) and ${kl ?? "(not found)"} (KLayout); /chip-art's check image was built from ${p.nixpkgs.base} and ${p.nixpkgs.klayout}. Read the versions there, re-pin precheck in data/versions.json (its tag changes, so users are offered the new image), and run the art integration test (ADR 0013).${kl === p.nixpkgs.klayout ? "" : ` CI's KLayout moved: ${KLAYOUT_FOLLOWS}`}`,
        );
    }
    const lsr = await deps.run("git", ["ls-remote", p.ttSupportTools.repository, "HEAD"], {
      timeoutMs: 30_000,
    });
    const head = /^([0-9a-f]{40})\s+HEAD/m.exec(lsr.stdout)?.[1];
    if (lsr.code !== 0 || !head)
      warn(null, `Could not list ${p.ttSupportTools.repository}: exit ${lsr.code}`);
    else if (head === p.ttSupportTools.commit)
      ok(
        null,
        `tt-support-tools main is still ${head.slice(0, 12)}, the commit /chip-art's check takes precheck's decks from.`,
      );
    else {
      const repo = p.ttSupportTools.repository.replace(/^https:\/\/github\.com\//, "");
      const url = `https://api.github.com/repos/${repo}/compare/${p.ttSupportTools.commit}...${head}`;
      const cmp = await tryFetch(deps.fetchText, url);
      const changed = cmp instanceof Error ? cmp : precheckFilesChanged(cmp);
      const link = `https://github.com/${repo}/compare/${p.ttSupportTools.commit.slice(0, 12)}...${head.slice(0, 12)}`;
      if (changed instanceof Error) warn(null, `Could not read ${url}: ${changed.message}`);
      else if (changed.length > 0)
        warn(
          null,
          `tt-support-tools main (${head.slice(0, 12)}) changed precheck's files since the commit /chip-art's check image uses (${p.ttSupportTools.commit.slice(0, 12)}): ${changed.slice(0, 6).join(", ")}${changed.length > 6 ? ", …" : ""}. CI's precheck runs main. Read the changes, re-pin precheck.ttSupportTools, and check data/art.json's cited lines. Compare: ${link}`,
        );
      else
        info(
          null,
          `tt-support-tools main moved to ${head.slice(0, 12)} without changing precheck/: /chip-art's check still runs the same decks. Compare: ${link}`,
          "tool",
        );
    }
  }
  if (deps.art) {
    const json = await tryFetch(deps.fetchText, PYPI_PILLOW_URL);
    const latest = json instanceof Error ? json : pypiLatest(json);
    if (latest instanceof Error) warn(null, `Could not read ${PYPI_PILLOW_URL}: ${latest.message}`);
    else if (compareRelease(latest, deps.art.pillow) > 0)
      warn(
        null,
        `Pillow ${latest} is on PyPI; /chip-art reads pictures with ${deps.art.pillow} (art.pillow in data/versions.json). A new version can decode a JPEG to slightly different pixels, so art made again from the same picture may differ: each art records the Pillow it was made with. Before the pin moves, run the art tests.`,
      );
    else ok(null, `Pillow ${deps.art.pillow}, /chip-art's picture reader, is the newest on PyPI.`);
  }
  if (deps.research) {
    for (const f of await checkResearchPins(deps.research, deps.fetchText)) {
      if (f.status === "warn") warn(null, f.message);
      else if (f.status === "ok") ok(null, f.message);
      else info(null, f.message, "tool");
    }
  }
  return findings;
}

/** PyPI's JSON for KLayout's Python module. */
export const PYPI_KLAYOUT_URL = "https://pypi.org/pypi/klayout/json";

/** The newest release in PyPI's JSON for a project (`info.version`). */
export function pypiLatest(json: string): string | Error {
  try {
    const v = (JSON.parse(json) as { info?: { version?: unknown } }).info?.version;
    return typeof v === "string" && /^\d+(\.\d+)*$/.test(v)
      ? v
      : new Error("no release version in PyPI's answer");
  } catch (e) {
    return e instanceof Error ? e : new Error(String(e));
  }
}

/** What moving /view-chip's KLayout pin with CI's involves (ADR 0012). */
const KLAYOUT_FOLLOWS =
  "set viewer.klayout in data/versions.json to the KLayout precheck's DRC now runs, after the fidelity test passes with the PDKs installed: TAPELOOP_INTEGRATION=pdk,github npx --no vitest run packages/shared/test/integration/view-fidelity.test.ts (ADR 0012).";

/** Information: PyPI has a newer KLayout than /view-chip's pin, which follows CI, not PyPI. */
export function klayoutNewerWords(pinned: string, latest: string): string {
  return `KLayout's Python module ${latest} is on PyPI; /view-chip's renderer stays at ${pinned} (viewer.klayout in data/versions.json), the KLayout CI's precheck runs its DRC with (tt-support-tools' precheck/default.nix). The pin moves only when CI's KLayout does (ADR 0012).`;
}

/** Needs a change: /view-chip's KLayout differs from the KLayout CI's precheck runs. */
export function klayoutApartWords(viewer: string, precheck: string): string {
  return `/view-chip's renderer is pinned at KLayout ${viewer} (viewer.klayout), but CI's precheck runs KLayout ${precheck} (precheck.klayout in data/versions.json): ${KLAYOUT_FOLLOWS}`;
}

export function formatPinFindings(findings: readonly PinFinding[]): string[] {
  return findings.map(
    (f) =>
      `${f.status === "ok" ? "ok  " : f.status} ${f.template ? `${f.template}: ` : ""}${f.message}`,
  );
}
