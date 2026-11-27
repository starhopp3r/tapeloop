// Live information at startup (ADR 0011): shuttle dates and status, newer shuttles, templates that
// moved upstream and a newer TapeLoop, read in the background when the TUI starts and shown in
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
  isFull,
  type LiveFetch,
  liveCachePath,
  liveInfo,
  liveNow,
  liveSources,
  loadTemplates,
  movedTemplateWords,
  readLiveCache,
  refreshSources,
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

/** The notices for a place: in a project of `templateId`, outside one, or creating a project. */
export function liveNotices(
  templates: readonly Template[],
  place: { kind: "project"; templateId: string } | { kind: "start" } | { kind: "new-project" },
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
    const live = t ? info.templates[t.id] : undefined;
    if (t && live && live.shuttle.value.state === "closed") {
      out.push({
        key: `shuttle-closed:${t.pin.shuttle}`,
        level: "warning",
        text: `This project's shuttle ${t.pin.shuttle} ${shuttleWords(live.shuttle.value, now)}; it can no longer be submitted.`,
      });
    }
  }
  if (place.kind === "new-project") {
    for (const t of templates) {
      const live = info.templates[t.id];
      if (!live) continue;
      const s = live.shuttle.value;
      if (s.state === "closed")
        out.push({
          key: `closed-at-creation:${t.id}`,
          level: "warning",
          text: `The ${t.id} template targets ${t.pin.shuttle}, which ${shuttleWords(s, now)}: a project made from it now cannot be submitted to that shuttle.`,
        });
      else if (isFull(s))
        out.push({
          key: `full-at-creation:${t.id}`,
          level: "warning",
          text: `The ${t.id} template targets ${t.pin.shuttle}, which ${shuttleWords(s, now)}: no tiles are left for a new project on it.`,
        });
      const moved = movedTemplateWords(t, live);
      if (moved) out.push({ key: `template-moved:${t.id}`, level: "info", text: moved });
    }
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
  projectTemplate: (cwd: string) => string | undefined,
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
    const id = projectTemplate(ctx.cwd);
    board.show(
      ctx,
      liveNotices(templates(), id ? { kind: "project", templateId: id } : { kind: "start" }, now()),
    );
  };

  pi.on("session_start", async (_event, ctx) => {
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
    void refreshSources(templates(), liveSources(), fetchText, now, pkg).then(({ sources }) => {
      writeLiveCache(cache, sources);
      setLiveSources(sources, pkg);
      pi.events.emit(LIVE_CHANGED, undefined);
      if (lastCtx) placeNotices(lastCtx);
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
