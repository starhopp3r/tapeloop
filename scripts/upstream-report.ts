// What moved upstream since TapeLoop's pins: the weekly report behind .github/workflows/upstream.yml.
//
// It reads, and never changes anything in this repository:
//   - `tapeloop doctor --check-pins` (packages/shared checkPins): the templates, shuttle tags and
//     their status, LibreLane and PDK versions, precheck's Magic and CI's gate-level Icarus Verilog;
//   - npm, for Pi releases newer than the pinned @earendil-works/pi-coding-agent;
//   - GitHub, for commits in mattpocock/skills after the pinned commit;
//   - each digital template's test/requirements.txt at HEAD for its cocotb, against the versions
//     TapeLoop's narrowed test runs are verified on, and PyPI for cocotb's newest release;
//   - the tinytapeout.com pages the Shuttle step's information view is written from
//     (data/shuttle-help.json), the same way, with the chips page and the shuttle API checked for
//     their quotes and the pinned prepurchase and shuttle page addresses;
//   - the tinytapeout.com pages the Pins step's information view is written from
//     (data/pin-help.json): a page whose text changed since it was checked, and any quote it no
//     longer holds, so the text can be reviewed;
//   - the CI fixture repository the github integration test and the release workflow read
//     (packages/shared/test/fixtures/ci/fixture/fixture.json): that it still exists, still has the
//     recorded runs, and how long until GitHub deletes their logs and artifacts.
//
// It prints a Markdown report. With --issue it also opens or updates one GitHub issue labelled
// `upstream` through gh, and closes it when nothing has moved. It never merges, re-pins or pushes.
//
// Usage: node scripts/upstream-report.ts [--out <file>] [--issue]
// Needs `npm run build` (it uses packages/shared's compiled code), the network, and for --issue a
// gh logged in (GH_TOKEN in Actions) with permission to write issues.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const ISSUE_LABEL = "upstream";
export const ISSUE_TITLE = "Upstream has moved since TapeLoop's pins";

export interface Finding {
  template: string | null;
  status: "ok" | "warn" | "info";
  message: string;
  /** check-pins' topic (PinTopic): which section the finding belongs in. */
  topic?: "template" | "tool" | "shuttle" | "source";
  /** check-pins' `atTag`: what tt-gds-action installs at this pinned shuttle tag. */
  atTag?: string;
  /** check-pins' MovedTag: a pinned shuttle tag that no longer points to its `shuttleCommit`. */
  tag?: {
    shuttle: string;
    pinned: string;
    now: string;
    pdk: string;
    librelane?: string;
    precheckPdk?: string;
    /** Tiny Tapeout has given the shuttle's dates: the closing date, or "open". */
    announced?: string;
  };
  /**
   * check-pins' WaitingTemplate: the template moved upstream to a commit whose workflows name a
   * tag that installs other tools than the pins (ADR 0004, Amendments, 2026-12-05, "templates
   * that need newer tools wait").
   */
  waits?: {
    head: string;
    shuttle: string;
    commit: string;
    pdk: string;
    librelane?: { ci: string; here: string };
    precheckPdk?: { ci: string; here: string };
    devcontainer?: string;
    announced?: string;
  };
  /** check-pins' `atMain`: the PDK of a finding about what tt-gds-action's main installs. */
  atMain?: string;
  /** check-pins' `atGuide`: the PDK of a finding where the local-hardening guide differs from the pin. */
  atGuide?: string;
}

/** Since when a moved tag has pointed at its current commit, as the issue body records it. */
export interface TagRecord {
  commit: string;
  /** The date of the first report that saw the tag at this commit (YYYY-MM-DD). */
  since: string;
}

/**
 * "The tag has been still for two weekly reports" (the owner's re-pin condition, ADR 0004,
 * Amendments, 2026-12-05): the commit was first seen by one report and found unchanged by the two
 * weekly reports after it, so at least this many days after the first report recorded it.
 */
export const REPIN_STILL_DAYS = 14;

export interface UpstreamInput {
  date: string;
  pins: Finding[];
  pi: { pinned: string; latest: string | Error; newer: string[] };
  skills: {
    pinned: string;
    ahead: number | Error;
    commits: { sha: string; date: string; title: string }[];
    files: string[];
    /** The skill directories in the plugin manifest at the pinned commit: the ported set. */
    ported: string[] | Error;
  };
  cocotb: {
    verified: readonly string[];
    /** Each digital template's cocotb at HEAD, and at the pinned commit when read. */
    templates: { id: string; version: string | Error; pinned?: string | Error }[];
    latest: string | Error;
  };
  /** The pages data/pin-help.json is written from: their text's SHA-256 now, and lost quotes. */
  pinHelp?: PinHelpPage[];
  /**
   * The pages and the API data/shuttle-help.json is written from, the same way; a source without a
   * recorded SHA-256 (the chips page, the API) is checked for its quotes and pinned links only.
   */
  shuttleHelp?: PinHelpPage[];
  /** The CI fixture repository the github integration test reads. */
  ciFixture?: CiFixtureState;
  /**
   * The moved tags as the last report's issue body recorded them (`<!-- upstream-tags: … -->`,
   * recordedTags), by tag: carried forward while a tag stays at the same commit.
   */
  tagsBefore?: Record<string, TagRecord>;
}

/** The CI fixture repository as recorded (fixture.json) and as GitHub has it now. */
export interface CiFixtureState {
  repository: string;
  commit: string;
  /** The run ids the fixtures and the integration test use. */
  runs: number[];
  /** Whether GitHub has the repository, or why it could not be asked. */
  exists: boolean | Error;
  /** The run ids GitHub lists for the commit now (empty when the repository is gone). */
  found: number[] | Error;
  /** When GitHub deletes the runs' logs and artifacts (YYYY-MM-DD). */
  expires: string;
}

/**
 * Days before the runs expire from which every weekly report asks for fresh runs: the last five
 * weeks (the owner's decision, 2026-12-05). With the report on Mondays and the runs expiring on a
 * Wednesday, that is five reports, 30, 23, 16, 9 and 2 days before.
 */
export const FIXTURE_WARN_DAYS = 35;

const RECREATE =
  'See `packages/shared/test/fixtures/ci/fixture/README.md` ("Recreating the repository").';

/** What the report says about the CI fixture repository, or nothing when all is well. */
export function fixtureFindings(
  f: CiFixtureState,
  today: string,
): { items: string[]; errors: string[]; ok?: string; key?: string } {
  const name = `\`${f.repository}\``;
  if (err(f.exists))
    return {
      items: [],
      errors: [`Could not read the CI fixture repository ${name}: ${f.exists.message}`],
    };
  if (!f.exists)
    return {
      key: "gone",
      items: [
        `**CI fixture**: the repository ${name} is gone. The github integration test and the release workflow need it. ${RECREATE}`,
      ],
      errors: [],
    };
  if (err(f.found))
    return { items: [], errors: [`Could not list ${name}'s runs: ${f.found.message}`] };
  const found = f.found;
  const lost = f.runs.filter((id) => !found.includes(id));
  if (lost.length > 0)
    return {
      key: `lost:${lost.join(",")}`,
      items: [
        `**CI fixture**: ${name} no longer has the recorded runs ${lost.join(", ")} for \`${f.commit.slice(0, 7)}\` (a restored repository comes back without them). The github integration test fails until the runs are recorded again. ${RECREATE}`,
      ],
      errors: [],
    };
  const days = Math.round((Date.parse(f.expires) - Date.parse(today)) / 86_400_000);
  // Before the expiry the key carries the report's date, so every report in the window is new to
  // the last one and sends its message (decideIssue); after it, one message says they are gone.
  if (days < 0)
    return {
      key: `expired:${f.expires}`,
      items: [
        `**CI fixture**: GitHub deleted ${name}'s run logs and artifacts on ${f.expires}. Start fresh runs there and refresh the fixtures. ${RECREATE}`,
      ],
      errors: [],
    };
  if (days <= FIXTURE_WARN_DAYS)
    return {
      key: `expiring:${f.expires}:${today}`,
      items: [
        `**CI fixture**: GitHub deletes ${name}'s run logs and artifacts on ${f.expires} (${days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`}). Start fresh runs there and refresh the fixtures before then. This report says so every week until then. ${RECREATE}`,
      ],
      errors: [],
    };
  return {
    items: [],
    errors: [],
    ok: `- **CI fixture**: ${name} has its ${f.runs.length} recorded runs; their logs and artifacts expire on ${f.expires}`,
  };
}

export interface PinHelpPage {
  url: string;
  checked: string;
  /** The SHA-256 recorded in data/pin-help.json. */
  recorded: string;
  /** The page's text (pageText) as SHA-256 now, or why it could not be read. */
  current: string | Error;
  /** Quotes the text rests on that the page no longer holds. */
  missing: string[];
  /** Pinned links (data/shuttle-help.json `links`) whose markup the page no longer holds. */
  missingLinks?: string[];
}

/** The result of running the pi-upgrade-gate suite against a newer Pi (scripts/try-pi-upgrade.ts). */
export interface PiGateResult {
  version: string;
  passed: boolean;
  tests: number;
  failed: string[];
  /** Seconds the try took: install, build and the suite. */
  seconds: number;
  /** Set when the try could not run the suite at all. */
  error?: string;
}

/** One thing the report says. */
export interface ReportItem {
  /** "change": needs a codebase change; "info": users already see it live, or nothing to act on. */
  section: "change" | "info";
  /** Stable while upstream stays the same: what the report compares with the last report's. */
  key: string;
  /** What moved, in a line or two (Markdown). */
  what: string;
  /** Why it matters to TapeLoop. */
  why?: string;
  /** What the update involves. */
  how?: string;
}

export interface Report {
  /** Something needs a codebase change. */
  moved: boolean;
  items: ReportItem[];
  /** Sources that could not be read this time. */
  errors: string[];
  /** The keys of the "change" items, sorted: compared with the last report's. */
  keys: string[];
  markdown: string;
}

const MANIFEST = ".claude-plugin/plugin.json";

/** Changed files inside a ported skill's directory, or the plugin manifest itself. */
export function portedFilesChanged(files: readonly string[], ported: readonly string[]): string[] {
  const dirs = ported.map((d) => `${d.replace(/^\.\//, "").replace(/\/$/, "")}/`);
  return files.filter((f) => f === MANIFEST || dirs.some((d) => f.startsWith(d)));
}

/** Numeric compare of dotted versions; a prerelease sorts before its release. */
export function compareVersions(a: string, b: string): number {
  const [ma = "", pa] = a.split("-", 2);
  const [mb = "", pb] = b.split("-", 2);
  const x = ma.split(".").map(Number);
  const y = mb.split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  if (pa === pb) return 0;
  if (pa === undefined) return 1;
  if (pb === undefined) return -1;
  return pa < pb ? -1 : 1;
}

const err = (v: unknown): v is Error => v instanceof Error;

/** A short, stable digest of a message, for item keys. */
function digest(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 12);
}

const WHY = {
  template:
    "New projects are created from the pinned commit, and the registry, the fixture copies and the pin information are checked against it.",
  tool: "TapeLoop's local tools and images must run what the template's CI runs, or local and CI results disagree.",
  pi: "TapeLoop pins Pi exactly and relies on how it behaves inside (the exit, the session switch, the activity view, the no-model wording, the startup defaults); the pi-upgrade-gate suite pins those.",
  skills: "TapeLoop's ported skills follow the pinned commit (ADR 0008).",
  cocotb:
    "Narrowed test runs send COCOTB_TESTCASE, checked only on the versions in COCOTB_TESTCASE_VERIFIED.",
  pinHelp: "The Pins step's information view and /pins quote these pages (data/pin-help.json).",
  shuttleHelp:
    "The Shuttle step's information view and /shuttle quote these sources, and TapeLoop shows the addresses pinned beside them (data/shuttle-help.json).",
  fixture: "The github integration test and the release workflow read this repository.",
};
const HOW = {
  template:
    "Read the difference; re-pin `data/versions.json`; refresh the fixture copy (`packages/shared/test/fixtures/templates/README.md`); update `docs/templates.md`, the registry and the tests; harden it (`TAPELOOP_INTEGRATION=all`); then the release steps (RELEASE.md).",
  tool: "Update the pin in `data/versions.json`, rebuild the image that holds it (`tapeloop doctor` shows the command), run the integration tests, then the release steps.",
  pi: 'README, "Updating Pi": the version in `data/versions.json` and `packages/cli/package.json`, `npm install`, `npm run test:pi-upgrade-gate` and `npm test`, then the release steps.',
  skills:
    "Review the change, port what applies to TapeLoop's skill, move `mattpocockSkills.commit`, and run `npm run check:skills`.",
  cocotb:
    "Run a narrowed test with that cocotb, then add it to `COCOTB_TESTCASE_VERIFIED`, or move to `COCOTB_TEST_FILTER` once cocotb quotes it (AGENTS.md, Open questions).",
  pinHelp:
    "Review the text written from the page in `data/pin-help.json`, then record the new date and `sha256`.",
  shuttleHelp:
    "Review the text and links written from the source in `data/shuttle-help.json` (and the prepurchase or shuttle page address if it moved), then record the new date and, for a page with one, its `sha256`.",
  fixture:
    'See `packages/shared/test/fixtures/ci/fixture/README.md` ("Recreating the repository").',
};

/** "TTIHP27a" for "ttihp27a", as Tiny Tapeout writes a shuttle's name. */
export function shuttleName(id: string): string {
  return id.replace(/^([a-z]+)(?=\d)/, (m) => m.toUpperCase());
}

const dayMs = 86_400_000;
const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * dayMs).toISOString().slice(0, 10);

/** What a moved tag installs, for the report: "LibreLane 3.1.0.dev8 and the ihp-sg13cmos5l PDK e73adb40 for precheck". */
function installsWords(tags: NonNullable<Finding["tag"]>[]): string {
  const parts: string[] = [];
  for (const t of tags) {
    if (t.librelane && !parts.includes(`LibreLane ${t.librelane} for ${t.pdk}`))
      parts.push(`LibreLane ${t.librelane} for ${t.pdk}`);
    const p = t.precheckPdk ? `the ${t.pdk} PDK \`${t.precheckPdk.slice(0, 8)}\` for precheck` : "";
    if (p && !parts.includes(p)) parts.push(p);
  }
  return parts.length ? parts.join(" and ") : "tools TapeLoop could not read";
}

type MovedTagData = NonNullable<Finding["tag"]>;
type WaitData = NonNullable<Finding["waits"]>;

/**
 * The tags the report tracks: each pinned shuttle tag that moved, and each tag a waiting template's
 * HEAD names (ADR 0004, Amendments, 2026-12-05, "templates that need newer tools wait"). For each,
 * since when it has pointed at its commit (carried forward from the last report's record while the
 * commit is the same, else today), and whether the owner's re-pin condition is met: Tiny Tapeout
 * has given the shuttle's dates, or the tag has been still for REPIN_STILL_DAYS. Pure.
 */
export function movedTags(input: Pick<UpstreamInput, "date" | "pins" | "tagsBefore">): {
  shuttle: string;
  commit: string;
  /** The pinned `shuttleCommit`, for a pinned tag that moved; absent for a tag only targeted. */
  pinned?: string;
  since: string;
  days: number;
  templates: string[];
  tags: MovedTagData[];
  /** The templates waiting on this tag. */
  waits: { template: string; wait: WaitData }[];
  announced?: string;
  still: boolean;
}[] {
  const byShuttle = new Map<
    string,
    { templates: string[]; tags: MovedTagData[]; waits: { template: string; wait: WaitData }[] }
  >();
  const entry = (shuttle: string) => {
    const e = byShuttle.get(shuttle) ?? { templates: [], tags: [], waits: [] };
    byShuttle.set(shuttle, e);
    return e;
  };
  for (const f of input.pins) {
    if (f.tag) {
      const e = entry(f.tag.shuttle);
      if (f.template && !e.templates.includes(f.template)) e.templates.push(f.template);
      e.tags.push(f.tag);
    }
    if (f.waits && f.template) {
      const e = entry(f.waits.shuttle);
      if (!e.templates.includes(f.template)) e.templates.push(f.template);
      e.waits.push({ template: f.template, wait: f.waits });
    }
  }
  return [...byShuttle]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([shuttle, e]) => {
      const commit = e.tags[0]?.now ?? (e.waits[0]?.wait.commit as string);
      const before = input.tagsBefore?.[shuttle];
      const since = before && before.commit === commit ? before.since : input.date;
      const days = Math.max(0, Math.round((Date.parse(input.date) - Date.parse(since)) / dayMs));
      const announced =
        e.tags.find((t) => t.announced)?.announced ??
        e.waits.find((w) => w.wait.announced)?.wait.announced;
      return {
        shuttle,
        commit,
        ...(e.tags[0] ? { pinned: e.tags[0].pinned } : {}),
        since,
        days,
        templates: e.templates,
        tags: e.tags,
        waits: e.waits,
        ...(announced ? { announced } : {}),
        still: days >= REPIN_STILL_DAYS,
      };
    });
}

/** What a waiting template's tag installs that differs from the pins, with the pins beside it. */
function waitInstallsWords(w: WaitData): string {
  const parts: string[] = [];
  if (w.librelane)
    parts.push(`LibreLane ${w.librelane.ci} for ${w.pdk} (the pin is ${w.librelane.here})`);
  if (w.precheckPdk)
    parts.push(
      `the ${w.pdk} PDK \`${w.precheckPdk.ci.slice(0, 8)}\` for precheck (the pin is \`${w.precheckPdk.here.slice(0, 8)}\`)`,
    );
  return parts.join(" and ");
}

/**
 * The sentences about a tracked tag: where it points and what it installs, and for each template
 * waiting on it, its HEAD and what its devcontainer installs (the second source).
 */
function trackedWords(m: ReturnType<typeof movedTags>[number]): string {
  const out: string[] = [];
  if (m.tags.length)
    out.push(
      `tt-gds-action's tag ${m.shuttle} points to \`${m.commit.slice(0, 8)}\` (the pins record \`${(m.pinned ?? "").slice(0, 8)}\`), where it installs ${installsWords(m.tags)}`,
    );
  for (const { template, wait } of m.waits) {
    const dev = wait.devcontainer
      ? `; its devcontainer installs LibreLane ${wait.devcontainer}`
      : "";
    out.push(
      m.tags.length
        ? `The ${template} template's HEAD \`${wait.head.slice(0, 8)}\` needs these tools${dev}`
        : `The ${template} template's HEAD \`${wait.head.slice(0, 8)}\` now targets tt-gds-action's tag ${m.shuttle}, which points to \`${m.commit.slice(0, 8)}\`, where it installs ${waitInstallsWords(wait)}${dev}`,
    );
  }
  return out.join(". ");
}

/** The record the issue body keeps: `ttihp27a=<commit>@2026-12-07 …`. */
export function tagsRecordText(tags: { shuttle: string; commit: string; since: string }[]): string {
  return tags.map((t) => `${t.shuttle}=${t.commit}@${t.since}`).join(" ");
}

/** The moved tags an issue body records (`<!-- upstream-tags: … -->`), by tag. */
export function recordedTags(body: string): Record<string, TagRecord> {
  const m = /<!-- upstream-tags: ([^>]*?) ?-->/.exec(body);
  const out: Record<string, TagRecord> = {};
  for (const entry of (m?.[1] ?? "").split(" ")) {
    const e = /^(tt[a-z0-9]{1,16})=([0-9a-f]{40})@(\d{4}-\d{2}-\d{2})$/.exec(entry);
    if (e) out[e[1] as string] = { commit: e[2] as string, since: e[3] as string };
  }
  return out;
}

/**
 * How to re-pin a tracked tag: each waiting template with its tools in one change (and its cocotb,
 * when HEAD moved it), each other template on a moved pinned tag as before.
 */
function repinHow(
  m: ReturnType<typeof movedTags>[number],
  cocotb: UpstreamInput["cocotb"],
): string {
  const parts: string[] = [];
  const waiting = new Set(m.waits.map((w) => w.template));
  const others = m.templates.filter((t) => !waiting.has(t));
  for (const { template, wait } of m.waits) {
    const tools = [
      wait.librelane ? `\`librelane\` to ${wait.librelane.ci}` : "",
      wait.precheckPdk ? `\`precheckPdk\` to \`${wait.precheckPdk.ci}\`` : "",
    ].filter(Boolean);
    const moved = !m.tags.length;
    parts.push(
      `Re-pin the ${template} template and its tools together, in one change: in \`data/versions.json\` set its \`commit\` to \`${wait.head}\`${moved ? `, \`shuttle\` to \`${m.shuttle}\` with its \`shuttleStatus\` from tinytapeout.com/chips` : ""}, \`shuttleCommit\` to \`${m.commit}\`, ${tools.join(" and ")} (what the tag installs${wait.devcontainer ? `; the template's devcontainer installs LibreLane ${wait.devcontainer}` : ""}), and \`verified\`.`,
    );
    const c = cocotb.templates.find((t) => t.id === template);
    if (c && !err(c.version) && c.pinned !== undefined && !err(c.pinned) && c.pinned !== c.version)
      parts.push(
        `cocotb moves from ${c.pinned} to ${c.version} on ${template} (test/requirements.txt): check \`COCOTB_TESTCASE_VERIFIED\` before re-pinning (${cocotb.verified.includes(c.version) ? `${c.version} is in it` : `${c.version} is not in it yet`}).`,
      );
  }
  if (m.tags.length && others.length)
    parts.push(
      `In \`data/versions.json\`, for each ${m.waits.length ? "other " : ""}template on the tag (${others.join(", ")}): set \`shuttleCommit\` to \`${m.commit}\`, set \`librelane\` and \`precheckPdk\` to what the tag installs, and record \`verified\` (ADR 0004, Amendments, 2026-11-25, "Shuttle tags re-pinned").`,
    );
  if (m.waits.length) parts.push(HOW.template);
  parts.push(HOW.tool);
  if (m.tags.length)
    parts.push(
      "Then `tapeloop doctor --check-pins` should say the tag still points to the pinned commit.",
    );
  return parts.join(" ");
}

function gateWords(g: PiGateResult): string {
  if (g.error) return `The pi-upgrade-gate suite could not run against ${g.version}: ${g.error}`;
  if (g.passed)
    return `The pi-upgrade-gate suite **passed** against ${g.version} (${g.tests} tests, ${Math.round(g.seconds)} s): the upgrade looks routine.`;
  return `The pi-upgrade-gate suite **failed** against ${g.version} (${g.failed.length} of ${g.tests} tests): ${g.failed
    .slice(0, 10)
    .map((f) => `"${f}"`)
    .join(
      ", ",
    )}${g.failed.length > 10 ? ", …" : ""}. Read them before starting: the upgrade needs work.`;
}

/** Builds the report. Pure, so the tests can feed it any upstream state. */
export function buildReport(input: UpstreamInput, gate?: PiGateResult): Report {
  const items: ReportItem[] = [];
  const errors: string[] = [];
  const who = (f: Finding) => (f.template ? `**${f.template}**: ` : "");
  // Moved shuttle tags and the tags waiting templates name (ADR 0004, Amendments, 2026-12-05):
  // their warnings (the tag moved, LibreLane and the precheck PDK at the tag, the template moved,
  // and tt-gds-action main's LibreLane for a PDK whose template waits) are information while the
  // re-pin condition waits, and are carried by the re-pin item once it is met; they are never items
  // of their own that need a change.
  const tags = movedTags(input);
  const tagWarnings = new Map<string, Finding[]>(tags.map((m) => [m.shuttle, []]));
  // tt-gds-action main never decides what a template's CI runs: the tag its workflows name does
  // (the owner's decision 2026-12-05, applied to every PDK). main's findings are information: under
  // the tracked tag of a template of that PDK (one that waits, or whose pinned tag moved), else on
  // their own; they become a change only through that tag's re-pin item.
  const waitingOn = (pdk: string) =>
    (
      tags.find((m) => m.waits.some((w) => w.wait.pdk === pdk)) ??
      tags.find((m) => m.tags.some((t) => t.pdk === pdk))
    )?.shuttle;

  // check-pins: templates, tools and refs need a change; shuttles are shown to users live.
  for (const f of input.pins) {
    const held = f.waits?.shuttle ?? f.tag?.shuttle ?? f.atTag ?? (f.atMain && waitingOn(f.atMain));
    const onTag = f.status === "warn" && held ? tagWarnings.get(held) : undefined;
    if (onTag) {
      onTag.push(f);
      continue;
    }
    if (f.atMain && f.status === "warn") {
      items.push({
        section: "info",
        key: `main:${f.template ?? "-"}:${digest(f.message)}`,
        what: `${who(f)}${f.message} No template's CI uses main yet: it counts only once a template's tag installs it.`,
      });
      continue;
    }
    if (f.atGuide && f.status === "warn") {
      items.push({
        section: "info",
        key: `guide:${f.template ?? "-"}:${digest(f.message)}`,
        what: `${who(f)}${f.message} The template's own shuttle tag decides what its CI runs.`,
      });
      continue;
    }
    const topic = f.topic ?? (/^Could not (read|list) /.test(f.message) ? "source" : "tool");
    if (topic === "source" && f.status === "warn") errors.push(`${who(f)}${f.message}`);
    else if (f.status === "warn" && (topic === "template" || topic === "tool"))
      items.push({
        section: "change",
        key: `${topic}:${f.template ?? "-"}:${digest(f.message)}`,
        what: `${who(f)}${f.message}`,
        why: WHY[topic],
        how: HOW[topic],
      });
    else if (f.status === "info" || (f.status === "warn" && topic === "shuttle"))
      items.push({
        section: "info",
        key: `shuttle:${f.template ?? "-"}:${digest(f.message)}`,
        what: `${who(f)}${f.message}`,
      });
  }
  // Tracked tags: the owner re-pins when Tiny Tapeout gives the shuttle's dates or the tag has
  // been still for two weekly reports, whichever comes first (ADR 0004, Amendments, 2026-12-05);
  // a template that waits on the tag is re-pinned with it, the template and the tools together.
  for (const m of tags) {
    const warnings = tagWarnings.get(m.shuttle) ?? [];
    const name = shuttleName(m.shuttle);
    const which = m.templates.length ? ` (${m.templates.join(", ")})` : "";
    const at = trackedWords(m);
    if (m.announced || m.still) {
      const why = m.announced
        ? `Tiny Tapeout has given ${name}'s dates (${m.announced === "open" ? "it is open" : `it closes ${m.announced}`})`
        : `the tag has been still for two weekly reports: at \`${m.commit.slice(0, 8)}\` since ${m.since} (${m.days} days)`;
      items.push({
        section: "change",
        key: `repin:${m.shuttle}:${m.commit}`,
        what: [
          `**${m.shuttle}**${which}: time to re-pin, because ${why}. ${at}.`,
          ...warnings.map((f) => `  - ${who(f)}${f.message}`),
        ].join("\n"),
        why: `The owner decided to re-pin a moving shuttle tag when Tiny Tapeout gives the shuttle's dates or the tag has been still for two weekly reports, whichever comes first (ADR 0004, Amendments, 2026-12-05).${m.waits.length ? ' A template change that needs newer tools than TapeLoop pins waits for the same condition and is re-pinned with its tools ("templates that need newer tools wait", the same day).' : ""} Until then TapeLoop's doctor, project status and new-project notice tell users.`,
        how: repinHow(m, input.cocotb),
      });
    } else {
      const on = addDays(m.since, REPIN_STILL_DAYS);
      items.push({
        section: "info",
        key: `repin-wait:${m.shuttle}:${m.commit}`,
        what: `**${m.shuttle}**${which}: tag still at \`${m.commit.slice(0, 8)}\` since ${m.since} (${m.days === 0 ? "first seen in this report" : `${m.days} day${m.days === 1 ? "" : "s"}`}); re-pin when Tiny Tapeout gives ${name}'s dates or on ${on}. ${at}.`,
      });
      // The tag's warnings, next to it: nothing to change until the condition is met.
      for (const f of warnings)
        items.push({
          section: "info",
          key: `tag-wait:${m.shuttle}:${f.template ?? "-"}:${digest(f.message)}`,
          what: `${who(f)}${f.message} (waiting to re-pin ${m.shuttle}, above)`,
        });
    }
  }
  // Pi.
  if (err(input.pi.latest))
    errors.push(`Could not read Pi's releases from npm: ${input.pi.latest.message}`);
  else if (input.pi.newer.length > 0) {
    const newest = input.pi.newer.at(-1) as string;
    const tried = gate && gate.version === newest ? ` ${gateWords(gate)}` : "";
    items.push({
      section: "change",
      key: `pi:${newest}`,
      what: `**Pi**: ${input.pi.newer.length === 1 ? "a newer release" : `${input.pi.newer.length} newer releases`} than the pinned ${input.pi.pinned}: ${input.pi.newer.join(", ")} (latest ${input.pi.latest}).${tried}`,
      why: WHY.pi,
      how: HOW.pi,
    });
  }
  // mattpocock/skills.
  if (err(input.skills.ahead)) {
    errors.push(
      `Could not compare mattpocock/skills with the pinned commit: ${input.skills.ahead.message}`,
    );
  } else if (input.skills.ahead > 0) {
    const shown = input.skills.commits
      .slice(-10)
      .map((c) => `  - \`${c.sha.slice(0, 7)}\` ${c.date.slice(0, 10)} ${c.title}`);
    const last = input.skills.commits.at(-1)?.sha ?? String(input.skills.ahead);
    const count = `${input.skills.ahead} commit${input.skills.ahead === 1 ? "" : "s"} after the pinned \`${input.skills.pinned.slice(0, 12)}\``;
    if (err(input.skills.ported)) {
      errors.push(
        `Could not read mattpocock/skills' plugin manifest: ${input.skills.ported.message}`,
      );
    } else {
      const touched = portedFilesChanged(input.skills.files, input.skills.ported);
      if (touched.length > 0) {
        items.push({
          section: "change",
          key: `skills:${touched.join(",")}`,
          what: [
            `**mattpocock/skills**: ${count}, changing ported skills or the plugin manifest: ${touched
              .slice(0, 20)
              .map((f) => `\`${f}\``)
              .join(", ")}${touched.length > 20 ? `, and ${touched.length - 20} more` : ""}.`,
            ...shown,
          ].join("\n"),
          why: WHY.skills,
          how: HOW.skills,
        });
      } else {
        items.push({
          section: "info",
          key: `skills-unported:${last}`,
          what: [
            `**mattpocock/skills**: ${count}, none in the ${input.skills.ported.length} ported skills or the plugin manifest.`,
            ...shown,
          ].join("\n"),
        });
      }
    }
  }
  // cocotb.
  for (const t of input.cocotb.templates) {
    if (err(t.version))
      errors.push(`Could not read ${t.id}'s cocotb at HEAD: ${t.version.message}`);
    else if (!input.cocotb.verified.includes(t.version)) {
      items.push({
        section: "change",
        key: `cocotb:${t.id}:${t.version}`,
        what: `**${t.id}**: the template's test/requirements.txt at HEAD pins cocotb ${t.version}, which TapeLoop's narrowed test runs are not verified on (${input.cocotb.verified.join(", ")}).`,
        why: WHY.cocotb,
        how: HOW.cocotb,
      });
    }
  }
  if (err(input.cocotb.latest))
    errors.push(`Could not read cocotb's releases from PyPI: ${input.cocotb.latest.message}`);
  else {
    const newest = [...input.cocotb.verified].sort(compareVersions).at(-1) ?? "0";
    if (compareVersions(input.cocotb.latest, newest) > 0) {
      items.push({
        section: "change",
        key: `cocotb-release:${input.cocotb.latest}`,
        what: `**cocotb**: ${input.cocotb.latest} is released (TapeLoop is verified on ${input.cocotb.verified.join(", ")}). Check whether its Makefile.inc now quotes COCOTB_TEST_FILTER.`,
        why: WHY.cocotb,
        how: HOW.cocotb,
      });
    }
  }

  // The pages the Pins step's and the Shuttle step's information views are written from.
  const helpPages: [PinHelpPage, "pinHelp" | "shuttleHelp"][] = [
    ...(input.pinHelp ?? []).map((p) => [p, "pinHelp"] as [PinHelpPage, "pinHelp"]),
    ...(input.shuttleHelp ?? []).map((p) => [p, "shuttleHelp"] as [PinHelpPage, "shuttleHelp"]),
  ];
  for (const [p, kind] of helpPages) {
    const label = kind === "pinHelp" ? "Pin information" : "Shuttle information";
    if (err(p.current)) {
      errors.push(`Could not read ${p.url} for the ${label.toLowerCase()}: ${p.current.message}`);
      continue;
    }
    const changed = p.recorded !== "" && p.current !== p.recorded;
    const links = p.missingLinks ?? [];
    if (!changed && p.missing.length === 0 && links.length === 0) continue;
    const lost = p.missing.length
      ? ` These quotes are gone: ${p.missing.map((q) => `"${q}"`).join(", ")}.`
      : "";
    const gone = links.length ? ` These pinned links are gone from it: ${links.join(", ")}.` : "";
    items.push({
      section: "change",
      key: `${kind === "pinHelp" ? "pin-help" : "shuttle-help"}:${p.url}:${changed ? p.current.slice(0, 12) : digest(lost + gone)}`,
      what: `**${label}**: ${p.url} ${changed ? `changed since it was checked on ${p.checked}.` : `no longer holds what TapeLoop rests on (checked ${p.checked}).`}${lost}${gone}`,
      why: WHY[kind],
      how: HOW[kind],
    });
  }

  // The CI fixture repository.
  const fixture = input.ciFixture ? fixtureFindings(input.ciFixture, input.date) : undefined;
  if (fixture) {
    for (const what of fixture.items)
      items.push({
        section: "change",
        key: `fixture:${fixture.key ?? digest(what)}`,
        what,
        why: WHY.fixture,
        how: HOW.fixture,
      });
    errors.push(...fixture.errors);
  }

  const change = items.filter((i) => i.section === "change");
  const info = items.filter((i) => i.section === "info");
  const keys = change.map((i) => i.key).sort();
  const okLines = input.pins.filter((f) => f.status === "ok").map((f) => `- ${who(f)}${f.message}`);
  const render = (i: ReportItem) =>
    [
      `- ${i.what}`,
      ...(i.why ? [`  - *Why it matters:* ${i.why}`] : []),
      ...(i.how ? [`  - *What the update involves:* ${i.how}`] : []),
    ].join("\n");
  const md = [
    `Checked ${input.date} by \`scripts/upstream-report.ts\` (\`.github/workflows/upstream.yml\`). TapeLoop never re-pins or migrates on its own: each item is for a person to review. Pins live in \`data/versions.json\`.`,
    "",
    "## Needs a codebase change",
    "",
    ...(change.length
      ? change.map(render)
      : ["Nothing: every pin TapeLoop depends on matches upstream."]),
    "",
    "## Information only",
    "",
    "Users already see these live when TapeLoop starts (ADR 0011), or there is nothing to act on.",
    "",
    ...(info.length ? info.map(render) : ["Nothing new."]),
    "",
    ...(errors.length ? ["## Could not check", "", ...errors.map((e) => `- ${e}`), ""] : []),
    "<details><summary>Everything that matched</summary>",
    "",
    ...okLines,
    `- **Pi**: ${err(input.pi.latest) ? "not read" : `latest ${input.pi.latest}, pinned ${input.pi.pinned}`}`,
    `- **mattpocock/skills**: pinned \`${input.skills.pinned.slice(0, 12)}\`${err(input.skills.ahead) ? "" : `, ${input.skills.ahead} commit(s) since`}`,
    `- **cocotb**: ${err(input.cocotb.latest) ? "PyPI not read" : `newest release ${input.cocotb.latest}`}, verified ${input.cocotb.verified.join(", ")}`,
    ...input.cocotb.templates.map(
      (t) => `- **${t.id}**: cocotb ${err(t.version) ? "not read" : t.version} at HEAD`,
    ),
    ...(input.pinHelp ?? [])
      .filter((p) => !err(p.current) && p.current === p.recorded && p.missing.length === 0)
      .map((p) => `- **Pin information**: ${p.url} unchanged since ${p.checked}`),
    ...(input.shuttleHelp ?? [])
      .filter(
        (p) =>
          !err(p.current) &&
          (p.recorded === "" || p.current === p.recorded) &&
          p.missing.length === 0 &&
          (p.missingLinks ?? []).length === 0,
      )
      .map(
        (p) =>
          `- **Shuttle information**: ${p.url} ${p.recorded ? "unchanged" : "still holds every quote and link"} since ${p.checked}`,
      ),
    ...(fixture?.ok ? [fixture.ok] : []),
    "",
    "</details>",
    "",
    `<!-- upstream-keys: ${keys.join(" ")} -->`,
    ...(tags.length ? [`<!-- upstream-tags: ${tagsRecordText(tags)} -->`] : []),
    "",
  ].join("\n");
  return { moved: change.length > 0, items, errors, keys, markdown: md };
}

/** The keys a report's issue body records (`<!-- upstream-keys: … -->`). */
export function recordedKeys(body: string): string[] {
  const m = /<!-- upstream-keys: ([^>]*?) ?-->/.exec(body);
  return m?.[1] ? m[1].split(" ").filter(Boolean) : [];
}

const sortedTags = (r: Record<string, TagRecord>) =>
  Object.entries(r)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([shuttle, t]) => ({ shuttle, ...t }));

export interface LastIssue {
  number: number;
  state: "OPEN" | "CLOSED";
  body: string;
}

export type IssueAction =
  | { kind: "none"; why: string }
  | { kind: "open"; body: string }
  | { kind: "comment"; number: number; body: string; comment: string }
  | { kind: "update"; number: number; body: string }
  | { kind: "close"; number: number; body?: string };

/**
 * What to do with the issue (ADR 0011). A message (a new issue, or a comment on the open one) goes
 * out only when the report has something needing a codebase change that the last report did not
 * have; otherwise an open issue's body is updated silently, or closed when nothing is left.
 * Information-only changes never send a message.
 */
export function decideIssue(
  report: Report,
  last: LastIssue | undefined,
  owner: string | undefined,
): IssueAction {
  const mention = owner ? `@${owner} ` : "";
  const before = new Set(last ? recordedKeys(last.body) : []);
  const fresh = report.items.filter((i) => i.section === "change" && !before.has(i.key));
  // The moved tags' record lives in the last issue's body, so a closed issue's body is updated
  // silently (no message) when the record changes; GitHub sends no notification for a body edit.
  const tagsChanged =
    last !== undefined &&
    tagsRecordText(sortedTags(recordedTags(last.body))) !==
      tagsRecordText(sortedTags(recordedTags(report.markdown)));
  if (!report.moved) {
    // Closing keeps the moved tags' record in the body, so the count carries on.
    if (last?.state === "OPEN")
      return tagsChanged
        ? { kind: "close", number: last.number, body: report.markdown }
        : { kind: "close", number: last.number };
    if (last && tagsChanged) return { kind: "update", number: last.number, body: report.markdown };
    return { kind: "none", why: "nothing needs a codebase change" };
  }
  if (fresh.length === 0) {
    if (last?.state === "OPEN" || (last && tagsChanged))
      return { kind: "update", number: last.number, body: report.markdown };
    return { kind: "none", why: "nothing changed since the last report" };
  }
  const body = `${mention}Upstream has moved since TapeLoop's pins.\n\n${report.markdown}`;
  if (last?.state === "OPEN") {
    const list = fresh.map((i) => `- ${i.what.split("\n")[0]}`).join("\n");
    return {
      kind: "comment",
      number: last.number,
      body,
      comment: `${mention}New since the last report:\n\n${list}\n\nThe issue body has the whole report.`,
    };
  }
  return { kind: "open", body };
}

// ---------------------------------------------------------------------------------------------
// Reading upstream

async function fetchText(url: string, headers: Record<string, string> = {}): Promise<string> {
  const res = await fetch(url, {
    headers: { "user-agent": "tapeloop-upstream-report", ...headers },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.text();
}

async function attempt<T>(f: () => Promise<T>): Promise<T | Error> {
  try {
    return await f();
  } catch (e) {
    return e instanceof Error ? e : new Error(String(e));
  }
}

function githubHeaders(): Record<string, string> {
  const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN;
  return {
    accept: "application/vnd.github+json",
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };
}

async function gather(): Promise<UpstreamInput> {
  const shared = (await import(
    pathToFileURL(join(ROOT, "packages/shared/dist/index.js")).href
  )) as {
    checkPins: (t: unknown[], d: object) => Promise<Finding[]>;
    loadTemplates: () => {
      id: string;
      kind: string;
      repository: string;
      pin: { commit: string };
    }[];
    loadPins: () => {
      pi: { package: string; version: string };
      mattpocockSkills: { commit: string };
      analog: unknown;
      simulation: unknown;
      viewer: unknown;
      precheck: unknown;
      art: unknown;
      research: unknown;
    };
    defaultRunner: unknown;
    runIn: (run: unknown, cwd: string) => unknown;
    COCOTB_TESTCASE_VERIFIED: readonly string[];
    loadPinHelp: () => {
      sources: Record<string, { kind: string; url?: string; checked: string; sha256?: string }>;
    };
    loadShuttleHelp: () => {
      sources: Record<string, { kind: string; url?: string; checked: string; sha256?: string }>;
    };
    pageText: (html: string) => string;
    textSha256: (text: string) => string;
    missingQuotes: (data: unknown, id: string, text: string) => string[];
    missingLinkMarkup: (data: unknown, id: string, html: string) => string[];
  };
  const templates = shared.loadTemplates();
  const pins = shared.loadPins();
  const pinFindings = await shared.checkPins(templates, {
    fetchText: (u: string) => fetchText(u),
    run: shared.runIn(shared.defaultRunner, ROOT),
    analog: pins.analog,
    simulation: pins.simulation,
    viewer: pins.viewer,
    precheck: pins.precheck,
    art: pins.art,
    research: pins.research,
  });

  const piMeta = await attempt(
    async () =>
      JSON.parse(
        await fetchText(`https://registry.npmjs.org/${pins.pi.package.replace("/", "%2f")}`, {
          accept: "application/vnd.npm.install-v1+json",
        }),
      ) as { "dist-tags": Record<string, string>; versions: Record<string, unknown> },
  );
  const piLatest = err(piMeta)
    ? piMeta
    : (piMeta["dist-tags"].latest ?? new Error("no latest dist-tag"));
  const piNewer = err(piMeta)
    ? []
    : Object.keys(piMeta.versions)
        .filter((v) => !v.includes("-") && compareVersions(v, pins.pi.version) > 0)
        .sort(compareVersions);

  const skillsPin = pins.mattpocockSkills.commit;
  const compare = await attempt(
    async () =>
      JSON.parse(
        await fetchText(
          `https://api.github.com/repos/mattpocock/skills/compare/${skillsPin}...HEAD`,
          githubHeaders(),
        ),
      ) as {
        ahead_by: number;
        commits: { sha: string; commit: { message: string; author: { date: string } } }[];
        files?: { filename: string }[];
      },
  );

  const ported = await attempt(async () => {
    const manifest = JSON.parse(
      await fetchText(
        `https://raw.githubusercontent.com/mattpocock/skills/${skillsPin}/${MANIFEST}`,
      ),
    ) as { skills?: string[] };
    if (!Array.isArray(manifest.skills)) throw new Error("no skills list in the plugin manifest");
    return manifest.skills;
  });

  const digital = templates.filter((t) => t.kind === "digital");
  const cocotbAt = (t: (typeof digital)[number], ref: string) =>
    attempt(async () => {
      const repo = t.repository.replace("https://github.com/", "");
      const req = await fetchText(
        `https://raw.githubusercontent.com/${repo}/${ref}/test/requirements.txt`,
      );
      const v = /^\s*cocotb\s*==\s*([0-9][0-9A-Za-z.+-]*)/m.exec(req)?.[1];
      if (!v) throw new Error("no cocotb==<version> line in test/requirements.txt");
      return v;
    });
  const cocotbTemplates = await Promise.all(
    digital.map(async (t) => ({
      id: t.id,
      version: await cocotbAt(t, "HEAD"),
      pinned: await cocotbAt(t, t.pin.commit),
    })),
  );
  const cocotbLatest = await attempt(async () => {
    const j = JSON.parse(await fetchText("https://pypi.org/pypi/cocotb/json")) as {
      info: { version: string };
    };
    return j.info.version;
  });

  const help = shared.loadPinHelp();
  const pinHelp: PinHelpPage[] = await Promise.all(
    Object.entries(help.sources)
      .filter(([, s]) => s.kind === "page" && s.url)
      .map(async ([id, s]) => {
        const text = await attempt(async () => shared.pageText(await fetchText(s.url as string)));
        return {
          url: s.url as string,
          checked: s.checked,
          recorded: s.sha256 ?? "",
          current: err(text) ? text : shared.textSha256(text),
          missing: err(text) ? [] : shared.missingQuotes(help, id, text),
        };
      }),
  );

  const shuttle = shared.loadShuttleHelp();
  const shuttleHelp: PinHelpPage[] = await Promise.all(
    Object.entries(shuttle.sources)
      .filter(([, s]) => (s.kind === "page" || s.kind === "api") && s.url)
      .map(async ([id, s]) => {
        const raw = await attempt(async () => fetchText(s.url as string));
        const text = err(raw) ? raw : s.kind === "api" ? raw : shared.pageText(raw);
        return {
          url: s.url as string,
          checked: s.checked,
          recorded: s.sha256 ?? "",
          current: err(text) ? text : shared.textSha256(text),
          missing: err(text) ? [] : shared.missingQuotes(shuttle, id, text),
          missingLinks: err(raw) ? [] : shared.missingLinkMarkup(shuttle, id, raw),
        };
      }),
  );

  return {
    date: new Date().toISOString().slice(0, 10),
    pinHelp,
    shuttleHelp,
    ciFixture: await readCiFixture(),
    pins: pinFindings,
    pi: { pinned: pins.pi.version, latest: piLatest, newer: piNewer },
    skills: {
      pinned: skillsPin,
      ahead: err(compare) ? compare : compare.ahead_by,
      commits: err(compare)
        ? []
        : compare.commits.map((c) => ({
            sha: c.sha,
            date: c.commit.author.date,
            title: c.commit.message.split("\n")[0] ?? "",
          })),
      files: err(compare) ? [] : (compare.files ?? []).map((f) => f.filename),
      ported,
    },
    cocotb: {
      verified: shared.COCOTB_TESTCASE_VERIFIED,
      templates: cocotbTemplates,
      latest: cocotbLatest,
    },
  };
}

/** The CI fixture repository: recorded in fixture.json, read from GitHub's API. */
async function readCiFixture(): Promise<CiFixtureState> {
  const recorded = JSON.parse(
    readFileSync(join(ROOT, "packages/shared/test/fixtures/ci/fixture/fixture.json"), "utf8"),
  ) as { repository: string; commit: string; expires: string; runs: Record<string, number> };
  const api = `https://api.github.com/repos/${recorded.repository}`;
  const exists = await attempt(async () => {
    const res = await fetch(api, {
      headers: { "user-agent": "tapeloop-upstream-report", ...githubHeaders() },
      signal: AbortSignal.timeout(30_000),
    });
    if (res.status === 404) return false;
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${api}`);
    return true;
  });
  const found =
    exists === true
      ? await attempt(async () => {
          const j = JSON.parse(
            await fetchText(
              `${api}/actions/runs?head_sha=${recorded.commit}&per_page=100`,
              githubHeaders(),
            ),
          ) as { workflow_runs: { id: number }[] };
          return j.workflow_runs.map((r) => r.id);
        })
      : [];
  return {
    repository: recorded.repository,
    commit: recorded.commit,
    runs: Object.values(recorded.runs),
    exists,
    found,
    expires: recorded.expires,
  };
}

// ---------------------------------------------------------------------------------------------
// The issue

function gh(args: string[], input?: string): string {
  return execFileSync("gh", args, { encoding: "utf8", input, stdio: ["pipe", "pipe", "inherit"] });
}

/** The newest issue labelled `upstream`, open or closed, or undefined when gh cannot say. */
function readLastIssue(): LastIssue | undefined {
  try {
    const list = JSON.parse(
      execFileSync(
        "gh",
        [
          "issue",
          "list",
          "--label",
          ISSUE_LABEL,
          "--state",
          "all",
          "--json",
          "number,state,body",
          "--limit",
          "1",
        ],
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
      ),
    ) as LastIssue[];
    return list[0];
  } catch {
    return undefined;
  }
}

function updateIssue(report: Report, last: LastIssue | undefined): void {
  gh([
    "label",
    "create",
    ISSUE_LABEL,
    "--color",
    "C5DEF5",
    "--description",
    "What moved upstream since the pins",
    "--force",
  ]);
  // The repository's owner gets the issue: assigned and mentioned, so GitHub's own notifications
  // email them (no mail credentials anywhere). The workflow passes github.repository_owner.
  const owner = process.env.REPORT_OWNER?.trim() || undefined;
  const action = decideIssue(report, last, owner);
  switch (action.kind) {
    case "open": {
      const url = gh(
        [
          "issue",
          "create",
          "--title",
          ISSUE_TITLE,
          "--label",
          ISSUE_LABEL,
          ...(owner ? ["--assignee", owner] : []),
          "--body-file",
          "-",
        ],
        action.body,
      );
      process.stdout.write(`opened ${url.trim()}\n`);
      break;
    }
    case "comment":
      gh(["issue", "edit", String(action.number), "--body-file", "-"], action.body);
      if (owner) gh(["issue", "edit", String(action.number), "--add-assignee", owner]);
      gh(["issue", "comment", String(action.number), "--body-file", "-"], action.comment);
      process.stdout.write(`updated issue #${action.number} and commented on what is new\n`);
      break;
    case "update":
      gh(["issue", "edit", String(action.number), "--body-file", "-"], action.body);
      process.stdout.write(`updated issue #${action.number} quietly: nothing new needs a change\n`);
      break;
    case "close":
      if (action.body)
        gh(["issue", "edit", String(action.number), "--body-file", "-"], action.body);
      gh(["issue", "close", String(action.number)]);
      process.stdout.write(`closed issue #${action.number}: nothing needs a codebase change now\n`);
      break;
    default:
      process.stdout.write(`no message: ${action.why}\n`);
  }
}

/** The newest Pi release after the pin, or "" (for the workflow's gate step). */
async function newestPi(): Promise<string> {
  const shared = (await import(
    pathToFileURL(join(ROOT, "packages/shared/dist/index.js")).href
  )) as {
    loadPins: () => { pi: { package: string; version: string } };
  };
  const pins = shared.loadPins();
  const meta = JSON.parse(
    await fetchText(`https://registry.npmjs.org/${pins.pi.package.replace("/", "%2f")}`, {
      accept: "application/vnd.npm.install-v1+json",
    }),
  ) as { versions: Record<string, unknown> };
  return (
    Object.keys(meta.versions)
      .filter((v) => !v.includes("-") && compareVersions(v, pins.pi.version) > 0)
      .sort(compareVersions)
      .at(-1) ?? ""
  );
}

function readGate(path: string | undefined): PiGateResult | undefined {
  if (!path) return undefined;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as PiGateResult;
  } catch {
    return undefined;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  if (args.includes("--newest-pi")) {
    process.stdout.write(`${await newestPi()}\n`);
  } else {
    const out = opt("--out");
    // The last issue first: its body records since when each moved tag has been still.
    const last = readLastIssue();
    const report = buildReport(
      { ...(await gather()), tagsBefore: last ? recordedTags(last.body) : {} },
      readGate(opt("--pi-gate")),
    );
    if (out) writeFileSync(out, report.markdown);
    process.stdout.write(`${report.markdown}\n`);
    if (args.includes("--issue")) updateIssue(report, last);
    // A GitHub Actions step summary, when there is one.
    if (process.env.GITHUB_STEP_SUMMARY)
      writeFileSync(process.env.GITHUB_STEP_SUMMARY, report.markdown, { flag: "a" });
  }
}
