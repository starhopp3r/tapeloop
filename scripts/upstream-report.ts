// What moved upstream since TapeLoop's pins: the weekly report behind .github/workflows/upstream.yml.
//
// It reads, and never changes anything in this repository:
//   - `tapeloop doctor --check-pins` (packages/shared checkPins): the templates, shuttle tags and
//     their status, LibreLane and PDK versions, precheck's Magic and CI's gate-level Icarus Verilog;
//   - npm, for Pi releases newer than the pinned @earendil-works/pi-coding-agent;
//   - GitHub, for commits in mattpocock/skills after the pinned commit;
//   - each digital template's test/requirements.txt at HEAD for its cocotb, against the versions
//     TapeLoop's narrowed test runs are verified on, and PyPI for cocotb's newest release;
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
}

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
    templates: { id: string; version: string | Error }[];
    latest: string | Error;
  };
  /** The pages data/pin-help.json is written from: their text's SHA-256 now, and lost quotes. */
  pinHelp?: PinHelpPage[];
  /** The CI fixture repository the github integration test reads. */
  ciFixture?: CiFixtureState;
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

/** Days before the runs expire from which the report asks for fresh runs. */
export const FIXTURE_WARN_DAYS = 30;

const RECREATE =
  'See `packages/shared/test/fixtures/ci/fixture/README.md` ("Recreating the repository").';

/** What the report says about the CI fixture repository, or nothing when all is well. */
export function fixtureFindings(
  f: CiFixtureState,
  today: string,
): { items: string[]; errors: string[]; ok?: string } {
  const name = `\`${f.repository}\``;
  if (err(f.exists))
    return {
      items: [],
      errors: [`Could not read the CI fixture repository ${name}: ${f.exists.message}`],
    };
  if (!f.exists)
    return {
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
      items: [
        `**CI fixture**: ${name} no longer has the recorded runs ${lost.join(", ")} for \`${f.commit.slice(0, 7)}\` (a restored repository comes back without them). The github integration test fails until the runs are recorded again. ${RECREATE}`,
      ],
      errors: [],
    };
  const days = Math.round((Date.parse(f.expires) - Date.parse(today)) / 86_400_000);
  if (days <= FIXTURE_WARN_DAYS)
    return {
      items: [
        `**CI fixture**: GitHub ${days < 0 ? "deleted" : "deletes"} ${name}'s run logs and artifacts on ${f.expires}${days < 0 ? "" : ` (in ${days} days)`}. Start fresh runs there and refresh the fixtures before then. ${RECREATE}`,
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
}

export interface Report {
  /** Something moved, or could not be checked: the issue stays open. */
  moved: boolean;
  items: string[];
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

/** Builds the report. Pure, so the tests can feed it any upstream state. */
export function buildReport(input: UpstreamInput): Report {
  const items: string[] = [];
  const notes: string[] = [];
  const errors: string[] = [];
  const who = (f: Finding) => (f.template ? `**${f.template}**: ` : "");

  // Templates, shuttle tags and status, LibreLane, PDKs, precheck's Magic, CI's Icarus Verilog.
  for (const f of input.pins) {
    if (f.status === "warn") {
      if (/^Could not read /.test(f.message)) errors.push(`${who(f)}${f.message}`);
      else items.push(`${who(f)}${f.message}`);
    } else if (f.status === "info") {
      items.push(`${who(f)}${f.message} *(information: nothing to change until a template moves)*`);
    }
  }
  // Pi.
  if (err(input.pi.latest))
    errors.push(`Could not read Pi's releases from npm: ${input.pi.latest.message}`);
  else if (input.pi.newer.length > 0) {
    items.push(
      `**Pi**: ${input.pi.newer.length === 1 ? "a newer release" : `${input.pi.newer.length} newer releases`} than the pinned ${input.pi.pinned}: ${input.pi.newer.join(", ")} (latest ${input.pi.latest}). A bump follows README "Updating Pi" and must pass \`npm run test:pi-upgrade-gate\`.`,
    );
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
    const count = `${input.skills.ahead} commit${input.skills.ahead === 1 ? "" : "s"} after the pinned \`${input.skills.pinned.slice(0, 12)}\``;
    if (err(input.skills.ported)) {
      errors.push(
        `Could not read mattpocock/skills' plugin manifest: ${input.skills.ported.message}`,
      );
    } else {
      const touched = portedFilesChanged(input.skills.files, input.skills.ported);
      if (touched.length > 0) {
        items.push(
          [
            `**mattpocock/skills**: ${count}, changing ported skills or the plugin manifest: ${touched
              .slice(0, 20)
              .map((f) => `\`${f}\``)
              .join(
                ", ",
              )}${touched.length > 20 ? `, and ${touched.length - 20} more` : ""}. TapeLoop's skills track the pin (ADR 0008); review before porting anything.`,
            ...shown,
          ].join("\n"),
        );
      } else {
        notes.push(
          [
            `**mattpocock/skills**: ${count}, none in the ${input.skills.ported.length} ported skills or the plugin manifest.`,
            ...shown,
          ].join("\n"),
        );
      }
    }
  }
  // cocotb.
  for (const t of input.cocotb.templates) {
    if (err(t.version))
      errors.push(`Could not read ${t.id}'s cocotb at HEAD: ${t.version.message}`);
    else if (!input.cocotb.verified.includes(t.version)) {
      items.push(
        `**${t.id}**: the template's test/requirements.txt at HEAD pins cocotb ${t.version}, which TapeLoop's narrowed test runs are not verified on (${input.cocotb.verified.join(", ")}; \`COCOTB_TESTCASE_VERIFIED\`, ADR 0004 Amendments).`,
      );
    }
  }
  if (err(input.cocotb.latest))
    errors.push(`Could not read cocotb's releases from PyPI: ${input.cocotb.latest.message}`);
  else {
    const newest = [...input.cocotb.verified].sort(compareVersions).at(-1) ?? "0";
    if (compareVersions(input.cocotb.latest, newest) > 0) {
      items.push(
        `**cocotb**: ${input.cocotb.latest} is released (TapeLoop is verified on ${input.cocotb.verified.join(", ")}). Check whether its Makefile.inc now quotes COCOTB_TEST_FILTER (CLAUDE.md, Open questions).`,
      );
    }
  }

  // The pages the Pins step's information view is written from.
  for (const p of input.pinHelp ?? []) {
    if (err(p.current)) {
      errors.push(`Could not read ${p.url} for the pin information: ${p.current.message}`);
      continue;
    }
    if (p.current === p.recorded && p.missing.length === 0) continue;
    const lost = p.missing.length
      ? ` These quotes are gone: ${p.missing.map((q) => `"${q}"`).join(", ")}.`
      : "";
    items.push(
      `**Pin information**: ${p.url} changed since it was checked on ${p.checked}.${lost} Review the text written from it in \`data/pin-help.json\` (the Pins step's information view and /pins), then record the new date and \`sha256\`.`,
    );
  }

  // The CI fixture repository.
  const fixture = input.ciFixture ? fixtureFindings(input.ciFixture, input.date) : undefined;
  if (fixture) {
    items.push(...fixture.items);
    errors.push(...fixture.errors);
  }

  const moved = items.length > 0;
  const okLines = input.pins.filter((f) => f.status === "ok").map((f) => `- ${who(f)}${f.message}`);
  const md = [
    `Checked ${input.date} by \`scripts/upstream-report.ts\` (\`.github/workflows/upstream.yml\`). TapeLoop never re-pins or migrates on its own: each item is for a person to review. Pins live in \`data/versions.json\`.`,
    "",
    "## What moved",
    "",
    ...(moved ? items.map((i) => `- ${i}`) : ["Nothing: every pin matches upstream."]),
    "",
    ...(notes.length
      ? ["## Also upstream (nothing to review)", "", ...notes.map((n) => `- ${n}`), ""]
      : []),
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
    ...(fixture?.ok ? [fixture.ok] : []),
    "",
    "</details>",
    "",
  ].join("\n");
  return { moved: moved || errors.length > 0, items: [...items, ...errors], markdown: md };
}

// ---------------------------------------------------------------------------------------------
// Reading upstream

async function fetchText(url: string, headers: Record<string, string> = {}): Promise<string> {
  const res = await fetch(url, {
    headers: { "user-agent": "tapeloop-upstream-report", ...headers },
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
    loadTemplates: () => { id: string; kind: string; repository: string }[];
    loadPins: () => {
      pi: { package: string; version: string };
      mattpocockSkills: { commit: string };
      analog: unknown;
      simulation: unknown;
    };
    defaultRunner: unknown;
    runIn: (run: unknown, cwd: string) => unknown;
    COCOTB_TESTCASE_VERIFIED: readonly string[];
    loadPinHelp: () => {
      sources: Record<string, { kind: string; url?: string; checked: string; sha256?: string }>;
    };
    pageText: (html: string) => string;
    textSha256: (text: string) => string;
    missingQuotes: (data: unknown, id: string, text: string) => string[];
  };
  const templates = shared.loadTemplates();
  const pins = shared.loadPins();
  const pinFindings = await shared.checkPins(templates, {
    fetchText: (u: string) => fetchText(u),
    run: shared.runIn(shared.defaultRunner, ROOT),
    analog: pins.analog,
    simulation: pins.simulation,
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
  const cocotbTemplates = await Promise.all(
    digital.map(async (t) => ({
      id: t.id,
      version: await attempt(async () => {
        const repo = t.repository.replace("https://github.com/", "");
        const req = await fetchText(
          `https://raw.githubusercontent.com/${repo}/HEAD/test/requirements.txt`,
        );
        const v = /^\s*cocotb\s*==\s*([0-9][0-9A-Za-z.+-]*)/m.exec(req)?.[1];
        if (!v) throw new Error("no cocotb==<version> line in test/requirements.txt");
        return v;
      }),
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

  return {
    date: new Date().toISOString().slice(0, 10),
    pinHelp,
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

function updateIssue(report: Report): void {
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
  const open = JSON.parse(
    gh([
      "issue",
      "list",
      "--label",
      ISSUE_LABEL,
      "--state",
      "open",
      "--json",
      "number",
      "--limit",
      "5",
    ]),
  ) as { number: number }[];
  const existing = open[0]?.number;
  if (report.moved) {
    if (existing === undefined) {
      const url = gh(
        ["issue", "create", "--title", ISSUE_TITLE, "--label", ISSUE_LABEL, "--body-file", "-"],
        report.markdown,
      );
      process.stdout.write(`opened ${url.trim()}\n`);
    } else {
      gh(["issue", "edit", String(existing), "--body-file", "-"], report.markdown);
      process.stdout.write(`updated issue #${existing}\n`);
    }
  } else if (existing !== undefined) {
    gh([
      "issue",
      "close",
      String(existing),
      "--comment",
      `Nothing has moved upstream as of ${new Date().toISOString().slice(0, 10)}: every pin matches.`,
    ]);
    process.stdout.write(`closed issue #${existing}\n`);
  } else {
    process.stdout.write("nothing moved; no issue to update\n");
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : undefined;
  const report = buildReport(await gather());
  if (out) writeFileSync(out, report.markdown);
  process.stdout.write(`${report.markdown}\n`);
  if (args.includes("--issue")) updateIssue(report);
  // A GitHub Actions step summary, when there is one.
  if (process.env.GITHUB_STEP_SUMMARY)
    writeFileSync(process.env.GITHUB_STEP_SUMMARY, report.markdown, { flag: "a" });
}
