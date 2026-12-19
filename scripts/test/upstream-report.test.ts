// The weekly upstream report's logic, fed upstream states by hand (the live reads need the network).
import { describe, expect, it } from "vitest";
import {
  buildReport,
  type CiFixtureState,
  compareVersions,
  decideIssue,
  FIXTURE_WARN_DAYS,
  type Finding,
  fixtureFindings,
  type LastIssue,
  type PiGateResult,
  portedFilesChanged,
  REPIN_STILL_DAYS,
  recordedKeys,
  recordedTags,
  type UpstreamInput,
} from "../upstream-report.ts";

function input(extra: Partial<UpstreamInput> = {}): UpstreamInput {
  return {
    date: "2026-11-25",
    pins: [
      {
        template: "sky",
        status: "ok",
        message: "TinyTapeout/ttsky-verilog-template HEAD is still the pinned a42e6662fab3.",
        topic: "template",
      },
    ],
    pi: { pinned: "1.6.0", latest: "1.6.0", newer: [] },
    skills: {
      pinned: "abeeaf95660ba9e8",
      ahead: 0,
      commits: [],
      files: [],
      ported: ["./skills/engineering/tdd"],
    },
    cocotb: {
      verified: ["2.0.1", "2.1.0"],
      templates: [{ id: "sky", version: "2.1.0" }],
      latest: "2.1.0",
    },
    ...extra,
  };
}

describe("the KLayout pin in the weekly report", () => {
  it("is information only when PyPI has a newer release: the pin follows CI's precheck (ADR 0012)", () => {
    const r = buildReport(
      input({
        pins: [
          {
            template: null,
            status: "info",
            topic: "tool",
            message:
              "KLayout's Python module 0.30.14 is on PyPI; /view-chip's renderer stays at 0.30.8 (viewer.klayout in data/versions.json), the KLayout CI's precheck runs its DRC with (tt-support-tools' precheck/default.nix). The pin moves only when CI's KLayout does (ADR 0012).",
          },
        ],
      }),
    );
    expect(r.moved).toBe(false);
    const item = r.items.find((x) => x.what.includes("KLayout"));
    expect(item?.section).toBe("info");
    const info = r.markdown.slice(r.markdown.indexOf("## Information only"));
    expect(r.markdown.slice(0, r.markdown.indexOf("## Information only"))).not.toContain("KLayout");
    expect(info).toContain("KLayout's Python module 0.30.14 is on PyPI");
  });

  it("is under 'Needs a codebase change' when CI's KLayout moves away from /view-chip's pin", () => {
    const r = buildReport(
      input({
        pins: [
          {
            template: null,
            status: "warn",
            topic: "tool",
            message:
              "/view-chip's renderer is pinned at KLayout 0.30.8 (viewer.klayout), but CI's precheck runs KLayout 0.30.9 (precheck.klayout in data/versions.json): set viewer.klayout in data/versions.json to the KLayout precheck's DRC now runs, after the fidelity test passes with the PDKs installed.",
          },
        ],
      }),
    );
    expect(r.moved).toBe(true);
    const item = r.items.find((x) => x.what.includes("KLayout"));
    expect(item?.section).toBe("change");
    expect(item?.what).toContain("run");
    const change = r.markdown.slice(r.markdown.indexOf("## Needs a codebase change"));
    expect(change).toContain("CI's precheck runs KLayout 0.30.9");
  });
});

describe("upstream report", () => {
  it("reports nothing moved when every pin matches, so the issue closes", () => {
    const r = buildReport(input());
    expect(r.moved).toBe(false);
    expect(r.markdown).toContain(
      "## Needs a codebase change\n\nNothing: every pin TapeLoop depends on matches upstream.",
    );
    expect(r.markdown).toContain("HEAD is still the pinned a42e6662fab3");
  });

  it("sorts check-pins findings: templates and tools need a change, shuttles are information", () => {
    const r = buildReport(
      input({
        pins: [
          {
            template: "sky",
            status: "warn",
            message: "TinyTapeout/ttsky-verilog-template has moved: HEAD is 111111111111.",
            topic: "template",
          },
          {
            template: "gf",
            status: "info",
            message: "tt-gds-action has newer shuttle refs than the pinned ttgf26c: ttgf26d.",
            topic: "shuttle",
          },
          {
            template: null,
            status: "warn",
            message: "Could not read https://tinytapeout.com/chips/: HTTP 503",
            topic: "source",
          },
        ],
      }),
    );
    expect(r.moved).toBe(true);
    expect(r.markdown).toMatch(
      /## Needs a codebase change\n\n- \*\*sky\*\*: TinyTapeout\/ttsky-verilog-template has moved[^\n]*\n {2}- \*Why it matters:\* New projects are created from the pinned commit[^\n]*\n {2}- \*What the update involves:\* Read the difference; re-pin/,
    );
    expect(r.markdown).toMatch(
      /## Information only\n\n[^\n]*\n\n- \*\*gf\*\*: tt-gds-action has newer shuttle refs/,
    );
    expect(r.keys).toHaveLength(1);
    expect(r.keys[0]).toMatch(/^template:sky:[0-9a-f]{12}$/);
    expect(r.markdown).toMatch(
      /## Could not check\n\n- Could not read https:\/\/tinytapeout.com\/chips\//,
    );
  });

  it("names newer Pi releases and the upgrade gate", () => {
    const r = buildReport(
      input({ pi: { pinned: "1.6.0", latest: "1.8.0", newer: ["1.7.0", "1.8.0"] } }),
    );
    expect(r.moved).toBe(true);
    expect(r.markdown).toContain(
      "**Pi**: 2 newer releases than the pinned 1.6.0: 1.7.0, 1.8.0 (latest 1.8.0).",
    );
    expect(r.markdown).toContain("npm run test:pi-upgrade-gate");
    expect(r.keys).toEqual(["pi:1.8.0"]);
  });

  it("says whether the pi-upgrade-gate suite passed against the newest Pi", () => {
    const pi = { pinned: "1.6.0", latest: "1.6.2", newer: ["1.6.2"] };
    const passed: PiGateResult = {
      version: "1.6.2",
      passed: true,
      tests: 50,
      failed: [],
      seconds: 142,
    };
    expect(buildReport(input({ pi }), passed).markdown).toContain(
      "The pi-upgrade-gate suite **passed** against 1.6.2 (50 tests, 142 s): the upgrade looks routine.",
    );
    const failed: PiGateResult = {
      ...passed,
      passed: false,
      failed: ["what a clean exit relies on"],
    };
    expect(buildReport(input({ pi }), failed).markdown).toContain(
      'The pi-upgrade-gate suite **failed** against 1.6.2 (1 of 50 tests): "what a clean exit relies on". Read them before starting: the upgrade needs work.',
    );
    // A result for another version is not shown.
    expect(buildReport(input({ pi }), { ...passed, version: "1.6.1" }).markdown).not.toContain(
      "pi-upgrade-gate suite **",
    );
  });

  it("counts mattpocock/skills commits as moved only when they touch a ported skill or the manifest", () => {
    const commits = [
      { sha: "4edd64a0000", date: "2026-11-24T10:00:00Z", title: "chief-of-staff: refocus" },
    ];
    const unrelated = buildReport(
      input({
        skills: {
          pinned: "abeeaf95660ba9e8",
          ahead: 1,
          commits,
          files: ["skills/in-progress/chief-of-staff/SKILL.md"],
          ported: ["./skills/engineering/tdd"],
        },
      }),
    );
    expect(unrelated.moved).toBe(false);
    expect(unrelated.markdown).toContain("## Information only");
    expect(unrelated.markdown).toContain("none in the 1 ported skills or the plugin manifest");
    const ported = buildReport(
      input({
        skills: {
          pinned: "abeeaf95660ba9e8",
          ahead: 1,
          commits,
          files: ["skills/engineering/tdd/SKILL.md"],
          ported: ["./skills/engineering/tdd"],
        },
      }),
    );
    expect(ported.moved).toBe(true);
    expect(ported.markdown).toContain(
      "changing ported skills or the plugin manifest: `skills/engineering/tdd/SKILL.md`",
    );
    expect(ported.markdown).toContain("`4edd64a` 2026-11-24 chief-of-staff: refocus");
  });

  it("flags a template's cocotb outside the verified versions and a newer cocotb release", () => {
    const r = buildReport(
      input({
        cocotb: {
          verified: ["2.0.1", "2.1.0"],
          templates: [{ id: "ihp", version: "2.2.0" }],
          latest: "2.2.1",
        },
      }),
    );
    expect(r.moved).toBe(true);
    expect(r.markdown).toContain(
      "**ihp**: the template's test/requirements.txt at HEAD pins cocotb 2.2.0",
    );
    expect(r.markdown).toContain("**cocotb**: 2.2.1 is released");
  });

  it("lists a source it could not read, without counting it as a change", () => {
    const r = buildReport(
      input({ pi: { pinned: "1.6.0", latest: new Error("HTTP 500"), newer: [] } }),
    );
    expect(r.moved).toBe(false);
    expect(r.errors).toEqual(["Could not read Pi's releases from npm: HTTP 500"]);
    expect(r.markdown).toContain(
      "## Could not check\n\n- Could not read Pi's releases from npm: HTTP 500",
    );
  });

  it("compares versions numerically, a prerelease before its release", () => {
    expect(compareVersions("1.10.0", "1.9.0")).toBe(1);
    expect(compareVersions("3.1.0-dev4", "3.1.0")).toBe(-1);
    expect(compareVersions("2.1.0", "2.1")).toBe(0);
    expect(portedFilesChanged([".claude-plugin/plugin.json", "README.md"], [])).toEqual([
      ".claude-plugin/plugin.json",
    ]);
  });

  it("asks for the pin information to be reviewed when a page it is written from changes", () => {
    const page = {
      url: "https://tinytapeout.com/specs/gpio/",
      checked: "2026-11-26",
      recorded: "a".repeat(64),
    };
    const same = buildReport(
      input({ pinHelp: [{ ...page, current: "a".repeat(64), missing: [] }] }),
    );
    expect(same.moved).toBe(false);
    expect(same.markdown).toContain(
      "https://tinytapeout.com/specs/gpio/ unchanged since 2026-11-26",
    );

    const changed = buildReport(
      input({
        pinHelp: [
          { ...page, current: "b".repeat(64), missing: ["The input pins are not 5V tolerant."] },
        ],
      }),
    );
    expect(changed.moved).toBe(true);
    expect(changed.items[0]?.what).toContain(
      "**Pin information**: https://tinytapeout.com/specs/gpio/ changed since it was checked on 2026-11-26.",
    );
    expect(changed.items[0]?.what).toContain('"The input pins are not 5V tolerant."');
    expect(changed.items[0]?.how).toContain("data/pin-help.json");

    const unread = buildReport(
      input({ pinHelp: [{ ...page, current: new Error("HTTP 503"), missing: [] }] }),
    );
    expect(unread.moved).toBe(false);
    expect(unread.markdown).toContain(
      "Could not read https://tinytapeout.com/specs/gpio/ for the pin information: HTTP 503",
    );
  });
});

describe("the shuttles (ADR 0011, Amendments, 2026-11-27)", () => {
  it("lists shuttles the API has that the chips page does not, and an API shape change, as information only", () => {
    const r = buildReport(
      input({
        pins: [
          {
            template: null,
            status: "info",
            topic: "shuttle",
            message:
              "The shuttle API lists ttgf26e with a deadline still ahead (2026-12-07, 12 tiles available, 140 held), but tinytapeout.com/chips does not show it as open. TapeLoop does not offer it.",
          },
          {
            template: null,
            status: "info",
            topic: "shuttle",
            message:
              "Tiny Tapeout's shuttle API changed shape: new fields tiles_held. TapeLoop reads slug, deadline, tiles_total, tiles_used and tiles_reserved.",
          },
        ],
      }),
    );
    expect(r.moved).toBe(false);
    expect(r.items.map((i) => i.section)).toEqual(["info", "info"]);
    const info = r.markdown.split("## Information only")[1] ?? "";
    expect(info).toContain("ttgf26e");
    expect(info).toContain("changed shape: new fields tiles_held");
  });

  it("asks for the shuttle information to be reviewed when a quote or a pinned link is gone, never for a changed chips page alone", () => {
    const chips = { url: "https://tinytapeout.com/chips/", checked: "2026-11-27", recorded: "" };
    const quiet = buildReport(
      input({
        shuttleHelp: [{ ...chips, current: "c".repeat(64), missing: [], missingLinks: [] }],
      }),
    );
    expect(quiet.moved).toBe(false);
    expect(quiet.markdown).toContain(
      "**Shuttle information**: https://tinytapeout.com/chips/ still holds every quote and link since 2026-11-27",
    );
    const gone = buildReport(
      input({
        shuttleHelp: [
          {
            ...chips,
            current: "d".repeat(64),
            missing: ["Tiles and PCBs for open shuttles can be prepurchased at"],
            missingLinks: ["shuttlePage"],
          },
        ],
      }),
    );
    expect(gone.moved).toBe(true);
    expect(gone.items[0]?.what).toBe(
      '**Shuttle information**: https://tinytapeout.com/chips/ no longer holds what TapeLoop rests on (checked 2026-11-27). These quotes are gone: "Tiles and PCBs for open shuttles can be prepurchased at". These pinned links are gone from it: shuttlePage.',
    );
    expect(gone.items[0]?.how).toContain("data/shuttle-help.json");
  });
});

describe("the CI fixture repository", () => {
  const fixture = (extra: Partial<CiFixtureState> = {}): CiFixtureState => ({
    repository: "owner/tapeloop-ci-fixture",
    commit: "eecd5d8e7d149c258a58bf18c30d0e816cea14b5",
    runs: [1, 2, 3],
    exists: true,
    found: [1, 2, 3, 4],
    expires: "2027-02-24",
    ...extra,
  });

  it("says nothing has moved while it has its runs and they are far from expiring", () => {
    const r = buildReport(input({ ciFixture: fixture() }));
    expect(r.moved).toBe(false);
    expect(r.markdown).toContain(
      "has its 3 recorded runs; their logs and artifacts expire on 2027-02-24",
    );
  });

  it("reports a missing repository, naming it and how to recreate it", () => {
    const r = buildReport(input({ ciFixture: fixture({ exists: false, found: [] }) }));
    expect(r.moved).toBe(true);
    expect(r.items[0]?.what).toMatch(/`owner\/tapeloop-ci-fixture` is gone/);
    expect(r.items[0]?.what).toMatch(/Recreating the repository/);
  });

  it("reports a repository that has lost its runs, as a restored one does", () => {
    const r = buildReport(input({ ciFixture: fixture({ found: [] }) }));
    expect(r.items[0]?.what).toMatch(/no longer has the recorded runs 1, 2, 3 for `eecd5d8`/);
  });

  it("warns from 35 days before the expiry, not 36", () => {
    expect(fixtureFindings(fixture(), "2027-01-19").items).toEqual([]);
    expect(fixtureFindings(fixture(), "2027-01-20").items[0]).toMatch(
      /deletes .* on 2027-02-24 \(in 35 days\)/,
    );
    expect(FIXTURE_WARN_DAYS).toBe(35);
  });

  it("says today, tomorrow and then that the runs are gone", () => {
    expect(fixtureFindings(fixture(), "2027-02-23").items[0]).toMatch(/2027-02-24 \(tomorrow\)/);
    expect(fixtureFindings(fixture(), "2027-02-24").items[0]).toMatch(/2027-02-24 \(today\)/);
    const late = fixtureFindings(fixture(), "2027-02-25");
    expect(late.items[0]).toMatch(/deleted .* on 2027-02-24\. Start fresh runs/);
    expect(late.key).toBe("expired:2027-02-24");
    expect(fixtureFindings(fixture(), "2027-03-01").key).toBe("expired:2027-02-24");
  });

  // The weekly report runs on Mondays (.github/workflows/upstream.yml, cron "17 6 * * 1").
  it("sends a message in every weekly report of the last five weeks, and none before", () => {
    const mondays = ["2027-01-18", "2027-01-25", "2027-02-01", "2027-02-08", "2027-02-15"];
    const sent: [string, string][] = [];
    let last: LastIssue | undefined;
    for (const date of [...mondays, "2027-02-22", "2027-03-01", "2027-03-08"]) {
      const report = buildReport(input({ date, ciFixture: fixture() }));
      const action = decideIssue(report, last, "owner");
      sent.push([date, action.kind]);
      if (action.kind === "open") last = { number: 7, state: "OPEN", body: action.body };
      if (action.kind === "comment" || action.kind === "update")
        last = { number: 7, state: "OPEN", body: action.body };
      if (action.kind !== "none" && action.kind !== "close") {
        const item = report.items.find((i) => i.key.startsWith("fixture:"));
        expect(item?.section).toBe("change");
      }
    }
    expect(sent).toEqual([
      ["2027-01-18", "none"],
      ["2027-01-25", "open"],
      ["2027-02-01", "comment"],
      ["2027-02-08", "comment"],
      ["2027-02-15", "comment"],
      ["2027-02-22", "comment"],
      ["2027-03-01", "comment"],
      ["2027-03-08", "update"],
    ]);
  });

  it("mentions the owner in each weekly message, also after the issue was closed", () => {
    const first = decideIssue(
      buildReport(input({ date: "2027-01-25", ciFixture: fixture() })),
      undefined,
      "owner",
    );
    expect(first.kind).toBe("open");
    const closed: LastIssue = {
      number: 7,
      state: "CLOSED",
      body: (first as { body: string }).body,
    };
    const next = decideIssue(
      buildReport(input({ date: "2027-02-01", ciFixture: fixture() })),
      closed,
      "owner",
    );
    expect(next.kind).toBe("open");
    expect((next as { body: string }).body).toMatch(/^@owner /);
    expect((next as { body: string }).body).toMatch(/\(in 23 days\)/);
  });

  it("lists a failed read under what could not be checked", () => {
    const r = buildReport(input({ ciFixture: fixture({ exists: new Error("HTTP 502") }) }));
    expect(r.moved).toBe(false);
    expect(r.markdown).toMatch(
      /## Could not check[\s\S]*CI fixture repository `owner\/tapeloop-ci-fixture`: HTTP 502/,
    );
  });
});

describe("the issue, and when a message goes out", () => {
  const pi = (v: string) => ({ pinned: "1.6.0", latest: v, newer: [v] });
  const moved = buildReport(input({ pi: pi("1.6.2") }));

  it("records the keys of what needs a change in the body", () => {
    expect(recordedKeys(moved.markdown)).toEqual(["pi:1.6.2"]);
    expect(recordedKeys("no keys here")).toEqual([]);
  });

  it("opens an issue assigned to the owner and mentioning them when something new needs a change", () => {
    const a = decideIssue(moved, undefined, "owner-login");
    expect(a.kind).toBe("open");
    expect(a.kind === "open" && a.body.startsWith("@owner-login Upstream has moved")).toBe(true);
  });

  it("sends nothing when the same things still need a change", () => {
    const last = { number: 7, state: "OPEN" as const, body: moved.markdown };
    expect(decideIssue(moved, last, "o")).toEqual({
      kind: "update",
      number: 7,
      body: moved.markdown,
    });
    expect(decideIssue(moved, { ...last, state: "CLOSED" }, "o")).toEqual({
      kind: "none",
      why: "nothing changed since the last report",
    });
  });

  it("comments, naming only what is new, when the open issue gains an item", () => {
    const last = { number: 7, state: "OPEN" as const, body: moved.markdown };
    const more = buildReport(
      input({
        pi: pi("1.6.2"),
        cocotb: {
          verified: ["2.0.1", "2.1.0"],
          templates: [{ id: "ihp", version: "2.2.0" }],
          latest: "2.1.0",
        },
      }),
    );
    const a = decideIssue(more, last, "o");
    expect(a.kind).toBe("comment");
    if (a.kind === "comment") {
      expect(a.comment).toMatch(
        /^@o New since the last report:\n\n- \*\*ihp\*\*: the template's test\/requirements\.txt/,
      );
      expect(a.comment).not.toContain("**Pi**");
    }
    // A newer Pi than the one last reported is new as well.
    expect(decideIssue(buildReport(input({ pi: pi("1.6.3") })), last, "o").kind).toBe("comment");
  });

  it("closes the open issue when nothing needs a change, and otherwise stays quiet", () => {
    const clear = buildReport(input());
    expect(decideIssue(clear, { number: 7, state: "OPEN", body: moved.markdown }, "o")).toEqual({
      kind: "close",
      number: 7,
    });
    expect(decideIssue(clear, undefined, "o").kind).toBe("none");
    // Information only (a newer shuttle) never sends a message.
    const info = buildReport(
      input({
        pins: [{ template: "sky", status: "info", message: "ttsky26e is open", topic: "shuttle" }],
      }),
    );
    expect(info.moved).toBe(false);
    expect(decideIssue(info, undefined, "o").kind).toBe("none");
  });
});

describe("re-pinning a moved shuttle tag (ADR 0004, Amendments, 2026-12-05)", () => {
  const pinned = "df73a1e7b52e940423ff55f9354b2b8140d38cb7";
  const moved = "c3bc88b5690120c76e1dbd802544452cd36fa40c";
  const later = "1234567890abcdef1234567890abcdef12345678";
  /** check-pins' finding for ihp's moved tag, with what the tag installs. */
  const tagFinding = (now = moved, announced?: string) => ({
    template: "ihp",
    status: "warn" as const,
    topic: "tool" as const,
    message: `tt-gds-action's tag ttihp27a has moved: it points to ${now.slice(0, 12)}, the pin records ${pinned.slice(0, 12)}. CI follows the tag.`,
    tag: {
      shuttle: "ttihp27a",
      pinned,
      now,
      pdk: "ihp-sg13cmos5l",
      librelane: "3.1.0.dev8",
      precheckPdk: "e73adb4045731ddec21634146d536380057f6a26",
      ...(announced ? { announced } : {}),
    },
  });
  /** check-pins' warnings about what the tag installs, marked with the tag. */
  const atTag = [
    {
      template: "ihp",
      status: "warn" as const,
      topic: "tool" as const,
      atTag: "ttihp27a",
      message:
        "tt-gds-action@ttihp27a now installs LibreLane 3.1.0.dev8 for ihp-sg13cmos5l; the pin is 3.1.0.dev4. The tag has moved.",
    },
    {
      template: "ihp",
      status: "warn" as const,
      topic: "tool" as const,
      atTag: "ttihp27a",
      message:
        "tt-gds-action@ttihp27a precheck installs ihp-sg13cmos5l e73adb4045731ddec21634146d536380057f6a26; the pin is 89d42ee6d2fd9b50b86a1aada6fee6673c3e6008.",
    },
  ];
  const report = (date: string, body?: string, finding = tagFinding()) =>
    buildReport(
      input({
        date,
        pins: [finding, ...atTag],
        ...(body === undefined ? {} : { tagsBefore: recordedTags(body) }),
      }),
    );
  const repin = (r: ReturnType<typeof buildReport>) =>
    r.items.find((i) => i.key.startsWith("repin:"));
  const waiting = (r: ReturnType<typeof buildReport>) =>
    r.items.find((i) => i.key.startsWith("repin-wait:"));

  it("records today on the first sighting, and says how far along it is", () => {
    const r = report("2026-12-07");
    expect(recordedTags(r.markdown)).toEqual({ ttihp27a: { commit: moved, since: "2026-12-07" } });
    expect(r.markdown).toContain(`<!-- upstream-tags: ttihp27a=${moved}@2026-12-07 -->`);
    expect(repin(r)).toBeUndefined();
    expect(waiting(r)?.section).toBe("info");
    expect(waiting(r)?.what).toBe(
      "**ttihp27a** (ihp): tag still at `c3bc88b5` since 2026-12-07 (first seen in this report); re-pin when Tiny Tapeout gives TTIHP27a's dates or on 2026-12-21. tt-gds-action's tag ttihp27a points to `c3bc88b5` (the pins record `df73a1e7`), where it installs LibreLane 3.1.0.dev8 for ihp-sg13cmos5l and the ihp-sg13cmos5l PDK `e73adb40` for precheck.",
    );
  });

  it("carries the date forward while the commit stays, and resets it when the tag moves", () => {
    const first = report("2026-12-07");
    const second = report("2026-12-14", first.markdown);
    expect(recordedTags(second.markdown).ttihp27a?.since).toBe("2026-12-07");
    expect(waiting(second)?.what).toContain("since 2026-12-07 (7 days); re-pin when");
    const moves = report("2026-12-14", first.markdown, tagFinding(later));
    expect(recordedTags(moves.markdown)).toEqual({
      ttihp27a: { commit: later, since: "2026-12-14" },
    });
  });

  it("is met after two weekly reports found the tag still (14 days), not after 13", () => {
    expect(REPIN_STILL_DAYS).toBe(14);
    const body = report("2026-12-07").markdown;
    expect(repin(report("2026-12-20", body))).toBeUndefined();
    const met = report("2026-12-21", body);
    const item = repin(met);
    expect(item?.section).toBe("change");
    expect(item?.key).toBe(`repin:ttihp27a:${moved}`);
    expect(item?.what.split("\n")[0]).toBe(
      "**ttihp27a** (ihp): time to re-pin, because the tag has been still for two weekly reports: at `c3bc88b5` since 2026-12-07 (14 days). tt-gds-action's tag ttihp27a points to `c3bc88b5` (the pins record `df73a1e7`), where it installs LibreLane 3.1.0.dev8 for ihp-sg13cmos5l and the ihp-sg13cmos5l PDK `e73adb40` for precheck.",
    );
    expect(item?.how).toContain(`set \`shuttleCommit\` to \`${moved}\``);
    expect(waiting(met)).toBeUndefined();
    expect(met.moved).toBe(true);
  });

  it("is met at once when Tiny Tapeout gives the shuttle's dates", () => {
    const r = report("2026-12-07", undefined, tagFinding(moved, "2027-03-02"));
    expect(repin(r)?.what).toMatch(
      /^\*\*ttihp27a\*\* \(ihp\): time to re-pin, because Tiny Tapeout has given TTIHP27a's dates \(it closes 2027-03-02\)\./,
    );
    expect(repin(report("2026-12-07", undefined, tagFinding(moved, "open")))?.what).toContain(
      "(it is open)",
    );
  });

  it("lists the tag's warnings as information while waiting, and they count as nothing moved", () => {
    const first = report("2026-12-07");
    expect(first.moved).toBe(false);
    expect(first.keys).toEqual([]);
    const info = first.items.filter((i) => i.section === "info").map((i) => i.what);
    expect(info[0]).toMatch(/^\*\*ttihp27a\*\* \(ihp\): tag still at/);
    expect(info.slice(1)).toEqual([
      expect.stringMatching(
        /^\*\*ihp\*\*: tt-gds-action's tag ttihp27a has moved: .*\(waiting to re-pin ttihp27a, above\)$/,
      ),
      expect.stringMatching(
        /^\*\*ihp\*\*: tt-gds-action@ttihp27a now installs LibreLane 3\.1\.0\.dev8 .*\(waiting/,
      ),
      expect.stringMatching(/^\*\*ihp\*\*: tt-gds-action@ttihp27a precheck installs .*\(waiting/),
    ]);
    const change = first.markdown.slice(
      first.markdown.indexOf("## Needs a codebase change"),
      first.markdown.indexOf("## Information only"),
    );
    expect(change).not.toContain("ttihp27a");
    // An open issue holding only these is closed, keeping the record; a closed one is left alone.
    const open = { number: 9, state: "OPEN" as const, body: "old body, no record" };
    expect(decideIssue(first, open, "o")).toEqual({
      kind: "close",
      number: 9,
      body: first.markdown,
    });
    expect(decideIssue(first, { ...open, body: first.markdown }, "o")).toEqual({
      kind: "close",
      number: 9,
    });
    expect(decideIssue(first, { ...open, state: "CLOSED", body: first.markdown }, "o").kind).toBe(
      "none",
    );
  });

  it("resets the date and stays information when the tag moves again while waiting", () => {
    const first = report("2026-12-07");
    const moves = report("2026-12-21", first.markdown, tagFinding(later));
    expect(recordedTags(moves.markdown).ttihp27a).toEqual({ commit: later, since: "2026-12-21" });
    expect(moves.moved).toBe(false);
    expect(moves.items.some((i) => i.key.startsWith("repin:"))).toBe(false);
    expect(waiting(moves)?.what).toContain("since 2026-12-21 (first seen in this report)");
    // The closed issue's record is updated silently, so the new count carries on.
    const closed = { number: 9, state: "CLOSED" as const, body: first.markdown };
    expect(decideIssue(moves, closed, "o")).toEqual({
      kind: "update",
      number: 9,
      body: moves.markdown,
    });
  });

  it("sends the message once: when the condition becomes met, not in the weeks after", () => {
    const first = report("2026-12-07");
    const week1 = report("2026-12-14", first.markdown);
    const lastOpen = { number: 9, state: "OPEN" as const, body: week1.markdown };
    // While waiting nothing needs a change: no message.
    expect(decideIssue(week1, { ...lastOpen, state: "CLOSED" }, "o").kind).toBe("none");
    const met = report("2026-12-21", week1.markdown);
    // The re-pin item carries the tag's warnings; they are not items of their own.
    expect(met.keys).toEqual([`repin:ttihp27a:${moved}`]);
    expect(repin(met)?.what.split("\n").slice(1)).toEqual([
      expect.stringMatching(/^ {2}- \*\*ihp\*\*: tt-gds-action's tag ttihp27a has moved/),
      expect.stringMatching(/^ {2}- \*\*ihp\*\*: tt-gds-action@ttihp27a now installs LibreLane/),
      expect.stringMatching(/^ {2}- \*\*ihp\*\*: tt-gds-action@ttihp27a precheck installs/),
    ]);
    expect(met.items.some((i) => i.key.startsWith("tag-wait:"))).toBe(false);
    // From a closed issue (the usual state while waiting): a new issue opens, once.
    expect(decideIssue(met, { ...lastOpen, state: "CLOSED" }, "o").kind).toBe("open");
    const a = decideIssue(met, lastOpen, "o");
    expect(a.kind).toBe("comment");
    if (a.kind === "comment") expect(a.comment).toContain("time to re-pin");
    const after = report("2026-12-28", met.markdown);
    expect(repin(after)?.key).toBe(repin(met)?.key);
    expect(decideIssue(after, { ...lastOpen, body: met.markdown }, "o").kind).toBe("update");
    expect(decideIssue(after, { ...lastOpen, state: "CLOSED", body: met.markdown }, "o").kind).toBe(
      "none",
    );
  });

  it("keeps the record in a closed issue's body without a message", () => {
    const first = report("2026-12-07");
    // A closed issue from before the record existed: the body is updated silently.
    const closed = {
      number: 9,
      state: "CLOSED" as const,
      body: first.markdown.replace(/<!-- upstream-tags: [^>]*-->/, ""),
    };
    expect(decideIssue(first, closed, "o")).toEqual({
      kind: "update",
      number: 9,
      body: first.markdown,
    });
    // Once the record is there and nothing changed, nothing is done.
    const week1 = report("2026-12-14", first.markdown);
    expect(decideIssue(week1, { ...closed, body: first.markdown }, "o").kind).toBe("none");
  });

  it("says nothing for templates whose tags did not move", () => {
    const r = buildReport(input());
    expect(r.items.some((i) => i.key.startsWith("repin"))).toBe(false);
    expect(r.markdown).not.toContain("upstream-tags");
    expect(recordedTags(r.markdown)).toEqual({});
  });
});

describe("templates that need newer tools wait (ADR 0004, Amendments, 2026-12-05)", () => {
  // check-pins' findings as a real run gave them on 2026-12-05: ihp's tag ttihp27a moved and its
  // HEAD needs those tools; sky's HEAD targets ttsky27a, which installs LibreLane 3.0.17; main
  // installs newer LibreLane for every PDK; sky-analog moved without needing new tools.
  const pinned = "df73a1e7b52e940423ff55f9354b2b8140d38cb7";
  const tag = "c3bc88b5690120c76e1dbd802544452cd36fa40c";
  const ihpHead = "3b87b05b738e62103995470f655c4d218d6407fb";
  const skyHead = "9b7c4c5441c83268b3e53596b471a4e92a3e2ab5";
  const ihpPdk = "e73adb4045731ddec21634146d536380057f6a26";
  const warn = { status: "warn" as const, topic: "tool" as const };
  const ihp = [
    {
      ...warn,
      template: "ihp",
      atMain: "ihp-sg13cmos5l",
      message:
        "tt-gds-action main installs LibreLane 3.1.0.dev8 for ihp-sg13cmos5l; the pin is 3.1.0.dev4. The template's own ref decides what its CI uses.",
    },
    {
      ...warn,
      template: "ihp",
      atTag: "ttihp27a",
      message:
        "tt-gds-action@ttihp27a now installs LibreLane 3.1.0.dev8 for ihp-sg13cmos5l; the pin is 3.1.0.dev4. The tag has moved.",
    },
    {
      ...warn,
      template: "ihp",
      message: `tt-gds-action's tag ttihp27a has moved: it points to ${tag.slice(0, 12)}, the pin records ${pinned.slice(0, 12)}. CI follows the tag.`,
      tag: {
        shuttle: "ttihp27a",
        pinned,
        now: tag,
        pdk: "ihp-sg13cmos5l",
        librelane: "3.1.0.dev8",
        precheckPdk: ihpPdk,
      },
    },
    {
      ...warn,
      template: "ihp",
      topic: "template" as const,
      message:
        "TinyTapeout/ttihp-verilog-template has moved: HEAD 3b87b05b738e, pin 1b6c4c79c9f2. Compare: …",
      waits: {
        head: ihpHead,
        shuttle: "ttihp27a",
        commit: tag,
        pdk: "ihp-sg13cmos5l",
        librelane: { ci: "3.1.0.dev8", here: "3.1.0.dev4" },
        precheckPdk: { ci: ihpPdk, here: "89d42ee6d2fd9b50b86a1aada6fee6673c3e6008" },
        devcontainer: "3.1.0.dev8",
      },
    },
  ];
  const sky = (announced?: string) => [
    {
      ...warn,
      template: "sky",
      atMain: "sky130A",
      message:
        "tt-gds-action main installs LibreLane 3.0.17 for sky130A; the pin is 3.0.14. The template's own ref decides what its CI uses.",
    },
    {
      ...warn,
      template: "sky",
      topic: "template" as const,
      message:
        "TinyTapeout/ttsky-verilog-template has moved: HEAD 9b7c4c5441c8, pin a42e6662fab3 (shuttle ttsky26d → ttsky27a). Compare: …",
      waits: {
        head: skyHead,
        shuttle: "ttsky27a",
        commit: tag,
        pdk: "sky130A",
        librelane: { ci: "3.0.17", here: "3.0.14" },
        devcontainer: "3.0.17",
        ...(announced ? { announced } : {}),
      },
    },
  ];
  const others = [
    {
      ...warn,
      template: "gf",
      atMain: "gf180mcuD",
      message:
        "tt-gds-action main installs LibreLane 3.0.17 for gf180mcuD; the pin is 3.0.14. The template's own ref decides what its CI uses.",
    },
    {
      ...warn,
      template: "sky-analog",
      topic: "template" as const,
      message:
        "TinyTapeout/ttsky-analog-template has moved: HEAD d774a89a9a5f, pin 301590bc02ff (shuttle ttsky26d → ttsky27a). Compare: …",
    },
  ];
  const cocotb = {
    verified: ["2.0.1", "2.1.0"],
    templates: [
      { id: "ihp", version: "2.1.0", pinned: "2.0.1" },
      { id: "sky", version: "2.1.0", pinned: "2.1.0" },
    ],
    latest: "2.1.0",
  };
  const report = (date: string, body?: string, pins: Finding[] = [...ihp, ...sky()]) =>
    buildReport(
      input({
        date,
        pins,
        cocotb,
        ...(body === undefined ? {} : { tagsBefore: recordedTags(body) }),
      }),
    );
  const item = (r: ReturnType<typeof buildReport>, key: string) =>
    r.items.find((i) => i.key.startsWith(key));

  it("lists a waiting template's move and main's LibreLane as information, so nothing moved", () => {
    const r = report("2026-12-05");
    expect(r.moved).toBe(false);
    expect(r.keys).toEqual([]);
    expect(item(r, "repin-wait:ttsky27a")?.what).toBe(
      "**ttsky27a** (sky): tag still at `c3bc88b5` since 2026-12-05 (first seen in this report); re-pin when Tiny Tapeout gives TTSKY27a's dates or on 2026-12-19. The sky template's HEAD `9b7c4c54` now targets tt-gds-action's tag ttsky27a, which points to `c3bc88b5`, where it installs LibreLane 3.0.17 for sky130A (the pin is 3.0.14); its devcontainer installs LibreLane 3.0.17.",
    );
    expect(item(r, "repin-wait:ttihp27a")?.what).toMatch(
      /where it installs LibreLane 3\.1\.0\.dev8 for ihp-sg13cmos5l and the ihp-sg13cmos5l PDK `e73adb40` for precheck\. The ihp template's HEAD `3b87b05b` needs these tools; its devcontainer installs LibreLane 3\.1\.0\.dev8\.$/,
    );
    const info = r.items.filter((i) => i.section === "info").map((i) => i.what);
    // Each held finding right under its tag's progress line.
    const at = (re: RegExp) => info.findIndex((w) => re.test(w));
    const skyLine = at(/^\*\*ttsky27a\*\*/);
    expect(info.slice(skyLine + 1, skyLine + 3)).toEqual([
      expect.stringMatching(
        /^\*\*sky\*\*: tt-gds-action main installs LibreLane 3\.0\.17 .*\(waiting to re-pin ttsky27a, above\)$/,
      ),
      expect.stringMatching(
        /^\*\*sky\*\*: TinyTapeout\/ttsky-verilog-template has moved: .*\(waiting to re-pin ttsky27a, above\)$/,
      ),
    ]);
    expect(info).toContainEqual(
      expect.stringMatching(
        /^\*\*ihp\*\*: tt-gds-action main installs LibreLane 3\.1\.0\.dev8 .*\(waiting to re-pin ttihp27a, above\)$/,
      ),
    );
    expect(info).toContainEqual(
      expect.stringMatching(
        /^\*\*ihp\*\*: TinyTapeout\/ttihp-verilog-template has moved: .*\(waiting to re-pin ttihp27a, above\)$/,
      ),
    );
    // The target tag is recorded with the moved one, so its count carries over to later reports.
    expect(recordedTags(r.markdown)).toEqual({
      ttihp27a: { commit: tag, since: "2026-12-05" },
      ttsky27a: { commit: tag, since: "2026-12-05" },
    });
  });

  it("still needs a change for a template that moved without needing new tools; main on a PDK nothing waits for is information", () => {
    const r = report("2026-12-05", undefined, [...ihp, ...sky(), ...others]);
    expect(r.moved).toBe(true);
    const change = r.items.filter((i) => i.section === "change").map((i) => i.what);
    expect(change).toEqual([
      expect.stringMatching(/^\*\*sky-analog\*\*: TinyTapeout\/ttsky-analog-template has moved/),
    ]);
    expect(r.items.find((i) => i.key.startsWith("main:gf:"))).toMatchObject({
      section: "info",
      what: "**gf**: tt-gds-action main installs LibreLane 3.0.17 for gf180mcuD; the pin is 3.0.14. The template's own ref decides what its CI uses. No template's CI uses main yet: it counts only once a template's tag installs it.",
    });
  });

  it("main never decides: with ttgf26c unmoved, gf's main LibreLane alone moves nothing and sends no message", () => {
    const r = report("2026-12-05", undefined, [others[0] as Finding]);
    expect(r.moved).toBe(false);
    expect(r.keys).toEqual([]);
    expect(r.items.map((i) => i.section)).toEqual(["info"]);
    expect(r.markdown).toContain("## Needs a codebase change\n\nNothing:");
    expect(decideIssue(r, undefined, "o").kind).toBe("none");
    expect(
      decideIssue(r, { number: 5, state: "OPEN", body: "<!-- upstream-keys: x -->" }, "o"),
    ).toEqual({
      kind: "close",
      number: 5,
    });
  });

  it("holds main's LibreLane under a moved pinned tag of its PDK even before the template moves", () => {
    const r = report("2026-12-05", undefined, ihp.slice(0, 3));
    expect(r.moved).toBe(false);
    expect(item(r, "tag-wait:ttihp27a")).toBeDefined();
    expect(r.items.filter((i) => /main installs/.test(i.what)).map((i) => i.section)).toEqual([
      "info",
    ]);
  });

  it("when the condition is met: one item per tag says to re-pin the template and the tools together", () => {
    const first = report("2026-12-05");
    expect(item(report("2026-12-18", first.markdown), "repin:")).toBeUndefined();
    const met = report("2026-12-19", first.markdown);
    expect(met.keys).toEqual([`repin:ttihp27a:${tag}`, `repin:ttsky27a:${tag}`]);
    const skyItem = item(met, "repin:ttsky27a") as NonNullable<ReturnType<typeof item>>;
    expect(skyItem.what.split("\n")).toEqual([
      "**ttsky27a** (sky): time to re-pin, because the tag has been still for two weekly reports: at `c3bc88b5` since 2026-12-05 (14 days). The sky template's HEAD `9b7c4c54` now targets tt-gds-action's tag ttsky27a, which points to `c3bc88b5`, where it installs LibreLane 3.0.17 for sky130A (the pin is 3.0.14); its devcontainer installs LibreLane 3.0.17.",
      expect.stringMatching(/^ {2}- \*\*sky\*\*: tt-gds-action main installs LibreLane 3\.0\.17/),
      expect.stringMatching(/^ {2}- \*\*sky\*\*: TinyTapeout\/ttsky-verilog-template has moved/),
    ]);
    expect(skyItem.how).toContain(
      `Re-pin the sky template and its tools together, in one change: in \`data/versions.json\` set its \`commit\` to \`${skyHead}\`, \`shuttle\` to \`ttsky27a\` with its \`shuttleStatus\` from tinytapeout.com/chips, \`shuttleCommit\` to \`${tag}\`, \`librelane\` to 3.0.17 (what the tag installs; the template's devcontainer installs LibreLane 3.0.17), and \`verified\`.`,
    );
    expect(skyItem.how).not.toContain("cocotb");
    const ihpItem = item(met, "repin:ttihp27a") as NonNullable<ReturnType<typeof item>>;
    expect(ihpItem.how).toContain(
      `set its \`commit\` to \`${ihpHead}\`, \`shuttleCommit\` to \`${tag}\`, \`librelane\` to 3.1.0.dev8 and \`precheckPdk\` to \`${ihpPdk}\``,
    );
    expect(ihpItem.how).toContain(
      "cocotb moves from 2.0.1 to 2.1.0 on ihp (test/requirements.txt): check `COCOTB_TESTCASE_VERIFIED` before re-pinning (2.1.0 is in it).",
    );
    expect(ihpItem.why).toContain("templates that need newer tools wait");
    expect(met.items.some((i) => i.key.startsWith("tag-wait:"))).toBe(false);
    // One message: the two keys are new together, and the next report sends nothing.
    expect(decideIssue(met, { number: 3, state: "CLOSED", body: first.markdown }, "o").kind).toBe(
      "open",
    );
    const after = report("2026-12-26", met.markdown);
    expect(decideIssue(after, { number: 4, state: "OPEN", body: met.markdown }, "o").kind).toBe(
      "update",
    );
  });

  it("is met at once when Tiny Tapeout gives the targeted shuttle's dates", () => {
    const r = report("2026-12-05", undefined, sky("2027-05-04"));
    expect(item(r, "repin:ttsky27a")?.what).toMatch(
      /^\*\*ttsky27a\*\* \(sky\): time to re-pin, because Tiny Tapeout has given TTSKY27a's dates \(it closes 2027-05-04\)\./,
    );
    expect(r.keys).toEqual([`repin:ttsky27a:${tag}`]);
  });

  it("says when cocotb at HEAD is not verified yet", () => {
    const r = buildReport(
      input({
        date: "2026-12-19",
        pins: ihp,
        cocotb: { ...cocotb, templates: [{ id: "ihp", version: "2.2.0", pinned: "2.0.1" }] },
        tagsBefore: { ttihp27a: { commit: tag, since: "2026-12-05" } },
      }),
    );
    expect(item(r, "repin:ttihp27a")?.how).toContain(
      "cocotb moves from 2.0.1 to 2.2.0 on ihp (test/requirements.txt): check `COCOTB_TESTCASE_VERIFIED` before re-pinning (2.2.0 is not in it yet).",
    );
  });

  it("treats a stale hardening guide (atGuide) as information when CI's own shuttle tag matches", () => {
    const r = buildReport(
      input({
        date: "2026-12-19",
        pins: [
          {
            template: "ihp",
            status: "warn",
            topic: "tool",
            atGuide: "ihp-sg13cmos5l",
            message:
              "The hardening guide says LIBRELANE_TAG=3.1.0.dev8 for ihp-sg13cmos5l; the pin is 3.1.0rc1.",
          },
        ],
      }),
    );
    expect(r.moved).toBe(false);
    expect(r.items.filter((x) => x.section === "change")).toEqual([]);
    expect(r.items.filter((x) => x.section === "info")[0]?.what).toContain(
      "The template's own shuttle tag decides what its CI runs.",
    );
  });
});
