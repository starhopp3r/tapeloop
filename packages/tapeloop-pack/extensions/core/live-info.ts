// Live information at startup (ADR 0011): shuttle dates and status, every open shuttle per PDK, templates that
// moved upstream, what CI runs at a moved tt-gds-action tag (ADR 0004, Amendments, 2026-12-05) and a
// newer TapeLoop, read in the background when the TUI starts and shown in
// place. The last values (the cache, ~/.tapeloop/live-info.json) show at once; a fresh read
// replaces them and LIVE_CHANGED tells every view. Print, JSON and RPC never read upstream on
// their own: they show the cached or recorded values. `--no-startup-checks`, or
// `"startupChecks": false` in ~/.tapeloop/tapeloop.json, turns the reading off.
//
// Nothing fetched reaches the model or the screen except the validated fields of
// @tapeloop/shared's live module (ids, dates, counts, commits, versions).
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  dayMonth,
  httpFetch,
  type LiveFetch,
  liveCachePath,
  liveInfo,
  liveNow,
  liveSources,
  loadTemplates,
  movedTemplatesWords,
  pdkOutlook,
  projectShuttle,
  readLiveCache,
  refreshSources,
  type ShuttleChoice,
  setLiveClock,
  setLiveSources,
  shuttleWords,
  type Template,
  writeLiveCache,
} from "@tapeloop/shared";

/** Channel on pi.events: live information changed (a fresh read arrived). No payload. */
export const LIVE_CHANGED = "tapeloop:live-changed";

/** `--no-startup-checks`: read nothing from upstream at startup. */
export const STARTUP_CHECKS_FLAG = "no-startup-checks";

/** TapeLoop's home: Pi's agent directory, the settings file and the cache live there. */
function tapeloopHome(): string {
  return join(homedir(), ".tapeloop");
}

/** `"startupChecks": false` in ~/.tapeloop/tapeloop.json turns the startup checks off. */
export function startupChecksSetting(
  settingsFile = join(tapeloopHome(), "tapeloop.json"),
): boolean {
  try {
    const json = JSON.parse(readFileSync(settingsFile, "utf8")) as { startupChecks?: unknown };
    return json.startupChecks !== false;
  } catch {
    return true;
  }
}

/** The running TapeLoop's npm name and version, which the launcher passes (`name@version`). */
export function runningPackage(
  env: Record<string, string | undefined> = process.env,
): { name: string; version: string } | undefined {
  const m = /^((?:@[a-z0-9-]+\/)?[a-z0-9._-]+)@(\d+\.\d+\.\d+)$/.exec(env.TAPELOOP_PACKAGE ?? "");
  return m ? { name: m[1] as string, version: m[2] as string } : undefined;
}

/** The one-line notices (ADR 0011): each shown once per session, never as a dialog. */
export interface Notice {
  key: string;
  text: string;
  level: "info" | "warning";
}

/**
 * The notices for a place: in a project of `templateId` (with its shuttle choice), outside one, or
 * creating a project. Creating a project shows no shuttle warnings any more: the template cards and
 * the Shuttle step carry each PDK's open shuttles (ADR 0011, Amendments, 2026-11-27). Templates
 * that moved are one notice; the TUI's form draws it on its template step instead, never under the
 * panel (ADR 0011, Amendments, 2026-12-05).
 */
export function liveNotices(
  templates: readonly Template[],
  place:
    | { kind: "project"; templateId: string; choice?: ShuttleChoice }
    | { kind: "start" }
    | { kind: "new-project" },
  now: Date = liveNow(),
): Notice[] {
  const info = liveInfo(templates, now);
  const out: Notice[] = [];
  if (info.tapeloop?.newer) {
    out.push({
      key: "tapeloop-newer",
      level: "info",
      text: `TapeLoop ${info.tapeloop.newer} is available (this is ${info.tapeloop.current}). Update with: npm install -g tapeloop@latest`,
    });
  }
  if (place.kind === "project") {
    const t = templates.find((x) => x.id === place.templateId);
    const ps = t ? projectShuttle(t, place.choice, now) : undefined;
    if (t && ps && ps.live.source !== "none" && ps.live.value.state === "closed") {
      // What comes next on the PDK, as a fact (ADR 0011, Amendments, 2026-12-05).
      const live = info.templates[t.id];
      const outlook = live ? pdkOutlook(t.pin.pdk, live, now) : "";
      out.push({
        key: `shuttle-closed:${ps.id}`,
        level: "warning",
        text: `This project's shuttle ${ps.id} ${shuttleWords(ps.live.value, now)}; it can no longer be submitted.${outlook ? ` ${outlook}` : ""}`,
      });
    }
  }
  if (place.kind === "new-project") {
    // One notice for every template that moved (ADR 0011, Amendments, 2026-12-05).
    const moved = movedTemplatesWords(templates, info.templates, now);
    if (moved) out.push({ key: "template-moved", level: "info", text: moved });
  }
  return out;
}

export interface LiveInfoOptions {
  fetchText?: LiveFetch;
  now?: () => Date;
  home?: () => string;
}

/** Shows each notice once per session (the session file keeps nothing; a new process starts over). */
export class NoticeBoard {
  private readonly shown = new Set<string>();
  show(ctx: Pick<ExtensionContext, "hasUI" | "ui">, notices: readonly Notice[]): void {
    if (!ctx.hasUI) return;
    for (const n of notices) {
      if (this.shown.has(n.key)) continue;
      this.shown.add(n.key);
      ctx.ui.notify(n.text, n.level);
    }
  }
}

export interface LiveInfoController {
  notices: NoticeBoard;
  /** Shows the notices for creating a project (the new-project command calls it). */
  showNewProjectNotices(ctx: Pick<ExtensionContext, "hasUI" | "ui">): void;
}

export function registerLiveInfo(
  pi: ExtensionAPI,
  projectOf: (cwd: string) => { templateId: string; choice?: ShuttleChoice } | undefined,
  options: LiveInfoOptions = {},
): LiveInfoController {
  // Test-only: the launcher tests fix the time live information is shown at.
  if (process.env.TAPELOOP_TEST_NOW) {
    const fixed = new Date(process.env.TAPELOOP_TEST_NOW);
    if (!Number.isNaN(fixed.getTime())) setLiveClock(() => fixed);
  }
  const fetchText = options.fetchText ?? httpFetch;
  const now = options.now ?? liveNow;
  // Test-only: unit tests keep the cache out of the real ~/.tapeloop.
  const home = options.home ?? (() => process.env.TAPELOOP_TEST_LIVE_HOME ?? tapeloopHome());
  const board = new NoticeBoard();
  let started = false;
  let lastCtx: ExtensionContext | undefined;

  pi.registerFlag(STARTUP_CHECKS_FLAG, {
    description:
      'Read nothing from tinytapeout.com, github.com or the npm registry at startup; show the last values read instead (README, "Startup checks").',
    type: "boolean",
    default: false,
  });

  const templates = () => loadTemplates();
  const pkg = runningPackage();

  const placeNotices = (ctx: ExtensionContext) => {
    const p = projectOf(ctx.cwd);
    board.show(
      ctx,
      liveNotices(templates(), p ? { kind: "project", ...p } : { kind: "start" }, now()),
    );
  };

  let closed = false;
  pi.on("session_shutdown", async () => {
    closed = true;
    lastCtx = undefined;
  });

  pi.on("session_start", async (_event, ctx) => {
    closed = false;
    lastCtx = ctx;
    const cache = liveCachePath(home());
    if (!started) setLiveSources(readLiveCache(cache), pkg);
    pi.events.emit(LIVE_CHANGED, undefined);
    placeNotices(ctx);
    if (started) return;
    started = true;
    const enabled =
      pi.getFlag(STARTUP_CHECKS_FLAG) !== true &&
      startupChecksSetting(join(home(), "tapeloop.json"));
    // Only the TUI reads upstream at startup; print, JSON and RPC make no request on their own.
    if (!enabled || ctx.mode !== "tui") return;
    // In the background: startup never waits for it.
    void refreshSources(templates(), liveSources(), fetchText, now, pkg)
      .then(({ sources }) => {
        if (closed) return;
        try {
          writeLiveCache(cache, sources);
        } catch {
          // A read-only or unavailable home directory must not crash the session.
        }
        setLiveSources(sources, pkg);
        pi.events.emit(LIVE_CHANGED, undefined);
        if (lastCtx) placeNotices(lastCtx);
      })
      .catch(() => {
        // Background startup check failures are silent by design.
      });
  });

  return {
    notices: board,
    showNewProjectNotices: (ctx) =>
      board.show(ctx, liveNotices(templates(), { kind: "new-project" }, now())),
  };
}

/** "as of 27 November", for code that shows a date it did not derive itself. */
export const asOfDay = (iso: string, now: Date = liveNow()) => `as of ${dayMonth(iso, now)}`;
