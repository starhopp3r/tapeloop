// The weekly upstream report's logic, fed upstream states by hand (the live reads need the network).
import { describe, expect, it } from "vitest";
import {
  buildReport,
  type CiFixtureState,
  compareVersions,
  portedFilesChanged,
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

describe("upstream report", () => {
  it("reports nothing moved when every pin matches, so the issue closes", () => {
    const r = buildReport(input());
    expect(r.moved).toBe(false);
    expect(r.markdown).toContain("Nothing: every pin matches upstream.");
    expect(r.markdown).toContain("HEAD is still the pinned a42e6662fab3");
  });

  it("lists check-pins warnings and information as moved, and unreadable sources apart", () => {
    const r = buildReport(
      input({
        pins: [
          {
            template: "sky",
            status: "warn",
            message: "TinyTapeout/ttsky-verilog-template has moved: HEAD is 111111111111.",
          },
          {
            template: "gf",
            status: "info",
            message: "tt-gds-action has newer shuttle refs than the pinned ttgf26c: ttgf26d.",
          },
          {
            template: null,
            status: "warn",
            message: "Could not read https://tinytapeout.com/chips/: HTTP 503",
          },
        ],
      }),
    );
    expect(r.moved).toBe(true);
    expect(r.markdown).toMatch(
      /## What moved\n\n- \*\*sky\*\*: TinyTapeout\/ttsky-verilog-template has moved/,
    );
    expect(r.markdown).toContain("**gf**: tt-gds-action has newer shuttle refs");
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
      "**Pi**: 2 newer releases than the pinned 1.6.0: 1.7.0, 1.8.0 (latest 1.8.0)",
    );
    expect(r.markdown).toContain("npm run test:pi-upgrade-gate");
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
    expect(unrelated.markdown).toContain("## Also upstream (nothing to review)");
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

  it("keeps the issue open when a source could not be read", () => {
    const r = buildReport(
      input({ pi: { pinned: "1.6.0", latest: new Error("HTTP 500"), newer: [] } }),
    );
    expect(r.moved).toBe(true);
    expect(r.markdown).toContain("Could not read Pi's releases from npm: HTTP 500");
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
    expect(changed.items[0]).toContain(
      "**Pin information**: https://tinytapeout.com/specs/gpio/ changed since it was checked on 2026-11-26.",
    );
    expect(changed.items[0]).toContain('"The input pins are not 5V tolerant."');
    expect(changed.items[0]).toContain("data/pin-help.json");

    const unread = buildReport(
      input({ pinHelp: [{ ...page, current: new Error("HTTP 503"), missing: [] }] }),
    );
    expect(unread.moved).toBe(true);
    expect(unread.markdown).toContain(
      "Could not read https://tinytapeout.com/specs/gpio/ for the pin information: HTTP 503",
    );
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
    expect(r.items[0]).toMatch(/`owner\/tapeloop-ci-fixture` is gone/);
    expect(r.items[0]).toMatch(/Recreating the repository/);
  });

  it("reports a repository that has lost its runs, as a restored one does", () => {
    const r = buildReport(input({ ciFixture: fixture({ found: [] }) }));
    expect(r.items[0]).toMatch(/no longer has the recorded runs 1, 2, 3 for `eecd5d8`/);
  });

  it("asks for fresh runs within 30 days of the expiry, and after it", () => {
    const soon = buildReport(input({ date: "2027-02-01", ciFixture: fixture() }));
    expect(soon.items[0]).toMatch(/deletes .* on 2027-02-24 \(in 23 days\)/);
    const late = buildReport(input({ date: "2027-03-01", ciFixture: fixture() }));
    expect(late.items[0]).toMatch(/deleted .* on 2027-02-24\. Start fresh runs/);
  });

  it("lists a failed read under what could not be checked", () => {
    const r = buildReport(input({ ciFixture: fixture({ exists: new Error("HTTP 502") }) }));
    expect(r.moved).toBe(true);
    expect(r.markdown).toMatch(
      /## Could not check[\s\S]*CI fixture repository `owner\/tapeloop-ci-fixture`: HTTP 502/,
    );
  });
});
