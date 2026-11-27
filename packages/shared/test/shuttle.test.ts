// The shuttle status read from https://tinytapeout.com/chips/: the three tables, what counts as
// open on a given day, and the sentences tt_status, the template cards and the skills show.
import { describe, expect, it } from "vitest";
import {
  describeShuttle,
  parseChipsPage,
  shuttleBadge,
  shuttleOpen,
  shuttleStatusFrom,
} from "../src/shuttle.ts";

/** The page's structure as read on 2026-11-25, with fewer rows. */
export const CHIPS_HTML = `
<h3 id="open-for-submission">Open for Submission</h3>
<table><thead><tr><th>Run</th><th>Launched</th><th>Closes</th></tr></thead>
<tbody>
  <tr><td><a href="https://app.tinytapeout.com/shuttles/ttgf26d">TTGF26d</a>†</td><td>2026-09-23</td><td>2026-12-07</td></tr>
  <tr><td><a href="https://app.tinytapeout.com/shuttles/ttsky26d">TTSKY26d</a></td><td>2026-09-22</td><td>2026-11-30</td></tr>
</tbody></table>
<h3 id="future-chips">Future Chips</h3>
<table><thead><tr><th>Run</th><th>Submission deadline</th></tr></thead>
<tbody>
  <tr><td>TTIHP27a</td><td>March 2027</td><td>Q1 2028</td></tr>
</tbody></table>
<h3 id="past-chips">Past Chips</h3>
<table><thead><tr><th>Run</th><th>Launched</th><th>Closed</th></tr></thead>
<tbody>
  <tr><td><a href="/chips/ttihp26b/">TTIHP26b</a></td><td>2026-07-27</td><td>2026-09-21</td></tr>
</tbody></table>`;

describe("the chips page", () => {
  it("reads open, future and past runs", () => {
    const runs = parseChipsPage(CHIPS_HTML);
    expect(runs.get("ttsky26d")).toEqual({ state: "open", closes: "2026-11-30" });
    // A mark without a footnote is kept as a mark; only a note that says so makes a run reserved.
    expect(runs.get("ttgf26d")).toEqual({
      state: "open",
      closes: "2026-12-07",
      notes: [{ mark: "†", text: "" }],
    });
    expect(runs.get("ttihp27a")).toEqual({ state: "future", deadline: "March 2027" });
    expect(runs.get("ttihp26b")).toEqual({ state: "closed", closes: "2026-09-21" });
    expect(shuttleStatusFrom(CHIPS_HTML, "ttxx99z", "2026-11-25")).toEqual({
      state: "unlisted",
      checked: "2026-11-25",
    });
  });

  it("says plainly when no shuttle is open, and treats a passed closing date as closed", () => {
    const day = new Date("2026-11-25T12:00:00Z");
    const open = shuttleStatusFrom(CHIPS_HTML, "ttsky26d", "2026-11-25");
    expect(shuttleOpen(open, day)).toBe(true);
    expect(describeShuttle("ttsky26d", open, day)).toBe(
      "ttsky26d is open until 2026-11-30 (checked 2026-11-25 on tinytapeout.com/chips)",
    );
    expect(shuttleOpen(open, new Date("2026-12-01T00:00:00Z"))).toBe(false);
    expect(describeShuttle("ttsky26d", open, new Date("2026-12-01T00:00:00Z"))).toMatch(
      /^ttsky26d closed on 2026-11-30 by its recorded closing date/,
    );
    const future = shuttleStatusFrom(CHIPS_HTML, "ttihp27a", "2026-11-25");
    expect(shuttleOpen(future, day)).toBe(false);
    expect(describeShuttle("ttihp27a", future, day)).toBe(
      "ttihp27a is not open yet: listed under Future Chips with an estimated deadline of March 2027 (checked 2026-11-25 on tinytapeout.com/chips)",
    );
    expect(shuttleBadge(future, day)).toBe("not open yet (March 2027)");
    expect(shuttleBadge(open, day)).toBe("open until 2026-11-30");
  });
});
