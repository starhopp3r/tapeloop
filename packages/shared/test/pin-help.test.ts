// The Pins step's information view (ADR 0006, Amendments, 2026-11-26): its text is data, every
// fact has a source, a quote and a date, the quotes from template files hold at the pinned commit
// (the fixtures are those files), and no template shows another PDK's electrical figures.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  HELP_PLACES,
  type HelpPlace,
  loadPinHelp,
  loadShuttleHelp,
  loadTemplates,
  missingLinkMarkup,
  missingQuotes,
  type PinHelpData,
  ProjectForm,
  pageText,
  parseNewArgs,
  pinHelp,
  pinHelpProblems,
  pinHelpSections,
  SHUTTLE_HELP_PLACES,
  shuttleHelp,
  wordsBeforeLimits,
} from "../src/index.ts";

const data = loadPinHelp();
const templates = loadTemplates();
const FIXTURES = join(import.meta.dirname, "fixtures", "templates");
const byId = (id: string) => templates.find((t) => t.id === id) as (typeof templates)[number];
const text = (id: string, place: HelpPlace = "form") =>
  pinHelp(byId(id), place)
    .blocks.map((b) => b.text)
    .join("\n");

/** SKY130's pad figures, from https://tinytapeout.com/specs/gpio/ and the analog page. */
const SKY130_FIGURES = [/3\.3 ?V/, /5 ?V/, /4 ?mA/, /66 ?MHz/, /33 ?MHz/, /500 ?ohm/, /5 ?pF/];

describe("the pin information data", () => {
  it("gives every fact a source with a quote, and every source a date", () => {
    expect(pinHelpProblems(data)).toEqual([]);
    for (const s of data.sections)
      for (const b of s.blocks) {
        expect(b.sources.length, b.text).toBeGreaterThan(0);
        for (const c of b.sources) {
          expect(data.sources[c.source]?.checked, `${b.text}: ${c.source}`).toMatch(
            /^\d{4}-\d{2}-\d{2}$/,
          );
          expect(c.quote.trim()).not.toBe("");
        }
      }
    // Every page has the fingerprint the weekly report compares.
    for (const s of Object.values(data.sources).filter((x) => x.kind === "page"))
      expect(s.sha256, s.url).toMatch(/^[0-9a-f]{64}$/);
  });

  it("refuses a block without a source, a source without a date, or an unknown source", () => {
    const bad = structuredClone(data) as PinHelpData;
    (bad.sections[0] as PinHelpData["sections"][number]).blocks[0] = {
      kind: "text",
      text: "x",
      sources: [],
    };
    (bad.sources.gpio as { checked: string }).checked = "";
    (bad.sections[1] as PinHelpData["sections"][number]).blocks[0]?.sources.push({
      source: "nowhere",
      quote: "q",
    });
    const problems = pinHelpProblems(bad).join("\n");
    expect(problems).toMatch(/has no source/);
    expect(problems).toMatch(/source gpio has no checked date/);
    expect(problems).toMatch(/unknown source nowhere/);
  });

  it("quotes only what each template's own files say, at the pinned commit", () => {
    for (const t of templates)
      for (const [id, file] of [
        ["project.v", "src/project.v"],
        ["info.yaml", "info.yaml"],
      ] as const) {
        const content = readFileSync(join(FIXTURES, t.id, file), "utf8");
        expect(missingQuotes(data, id, content, t), `${t.id} ${file}`).toEqual([]);
      }
  });

  it("quotes TapeLoop's own files as they are", () => {
    const root = join(import.meta.dirname, "..", "..", "..");
    for (const [id, s] of Object.entries(data.sources).filter(([, x]) => x.kind === "tapeloop")) {
      const content = readFileSync(join(root, s.path as string), "utf8");
      expect(missingQuotes(data, id, content), id).toEqual([]);
    }
  });

  it("ties every section of electrical figures to a PDK", () => {
    for (const s of data.sections.filter((x) => x.limits))
      expect(Boolean(s.when?.pdk || s.when?.pdkNot), s.heading).toBe(true);
  });
});

describe("pinHelp", () => {
  it("never shows SKY130's figures on another PDK's template, in any place", () => {
    for (const t of templates)
      for (const place of HELP_PLACES) {
        const shown = text(t.id, place);
        for (const figure of SKY130_FIGURES) {
          if (t.pin.pdk === "sky130A") continue;
          expect(shown, `${t.id} ${place}: ${figure}`).not.toMatch(figure);
        }
      }
    // The SKY130 templates show them, the analog one its analog path too.
    for (const f of SKY130_FIGURES.slice(0, 5)) expect(text("sky")).toMatch(f);
    expect(text("sky")).not.toMatch(/500 ?ohm/);
    expect(text("sky-analog")).toMatch(/500 ohms/);
    expect(text("ihp")).toContain("no official figures were found for ihp-sg13cmos5l");
    expect(text("gf")).toContain("no official figures were found for gf180mcuD");
  });

  it("names the pins, analog ones only on the analog template", () => {
    for (const t of templates) {
      const shown = text(t.id);
      for (const p of ["ui[0] to ui[7]", "uo_out[7:0]", "uio_oe", "rst_n"])
        expect(shown, t.id).toContain(p);
      expect(shown.includes("ua[0] to ua[5]"), t.id).toBe(t.kind === "analog");
    }
    expect(text("sky-analog")).toContain("(here 2)");
    expect(text("sky")).toContain("ui[0]=button, uo[0]=led, uio[0]=data");
    expect(text("sky-analog")).toContain("ui[0]=enable, uo[0]=ready, ua[0]=vin");
  });

  it("ends with each page and the template's files, with the dates checked", () => {
    const sky = templates.find((t) => t.id === "sky") as (typeof templates)[number];
    const doc = pinHelp(sky);
    const sources = doc.blocks.filter((b) => b.kind === "source").map((b) => b.text);
    expect(sources).toContain("https://tinytapeout.com/specs/gpio/, checked 2026-11-26");
    expect(sources.at(-1)).toBe(
      `The template's info.yaml and src/project.v: ${sky.repository} at ${sky.pin.commit.slice(0, 7)}, checked 2026-12-19`,
    );
    // TapeLoop's own files are cited in the data, not listed.
    expect(sources.join("\n")).not.toContain("packages/");
  });

  it("keeps the text before the limits under 200 words on every template, in every place", () => {
    for (const t of templates)
      for (const place of HELP_PLACES)
        expect(wordsBeforeLimits(pinHelp(t, place)), `${t.id} ${place}`).toBeLessThan(200);
  });

  it("shares the facts between places and differs only in the sentences about the place", () => {
    for (const t of templates) {
      const form = pinHelp(t, "form");
      const pins = pinHelp(t, "pins");
      const reference = pinHelp(t, "reference");
      // What is not about a place is the same everywhere, in the same order. A section every full
      // place shows names them all only so the brief Pins choice shows it too.
      const full = ["form", "pins", "reference"] as const;
      const placeBound = new Set(
        data.sections.flatMap((s) =>
          s.when?.place && !full.every((p) => s.when?.place?.includes(p))
            ? [s.heading, ...s.blocks.map((b) => b.text)]
            : [],
        ),
      );
      const shared = (d: typeof form) =>
        d.blocks.map((b) => b.text).filter((x) => !placeBound.has(x));
      expect(shared(pins), t.id).toEqual(shared(form));
      expect(shared(reference), t.id).toEqual(shared(form));
      // The form talks about the form; /pins about itself.
      const f = text(t.id, "form");
      const p = text(t.id, "pins");
      expect(form.title).toBe("Pins: what this step asks");
      expect(pins.title).toBe("Pins: what the names are for");
      expect(f).toContain("How much to enter");
      expect(f).toContain("One name is enough to go on.");
      expect(f).not.toContain("Changing names");
      expect(p).toContain(
        "Add or change names here at any time: enter edits a pin's name, and s saves the names to info.yaml.",
      );
      for (const formOnly of [
        "How much to enter",
        "One name is enough",
        "this step",
        "form",
        "Example",
      ])
        expect(p, `${t.id}: ${formOnly}`).not.toContain(formOnly);
      // The skill's reference has neither place's sentences.
      const r = text(t.id, "reference");
      expect(r).not.toContain("One name is enough");
      expect(r).not.toContain("here at any time");
      // Only the form's Pins choice explains the choice.
      for (const place of ["form", "pins", "reference"] as const)
        expect(text(t.id, place), `${t.id} ${place}`).not.toContain("Now or later");
    }
  });

  it("explains the Pins choice briefly: both choices, and that nothing is lost by planning later", () => {
    for (const t of templates) {
      const plan = pinHelp(t, "plan");
      expect(plan.title).toBe("Pins: now or later");
      const shown = text(t.id, "plan");
      expect(shown).toContain(
        "Plan pins later, the default: TapeLoop helps work them out when the spec is written, or you set them in /pins at any time.",
      );
      expect(shown).toContain("Nothing is lost by waiting.");
      expect(shown).toContain("Name pins now: the next step asks for at least one");
      // Brief: what the names are and the choice, not every pin or the electrical limits.
      expect(shown).toContain("The names go into info.yaml and the datasheet.");
      expect(shown).not.toContain("Your pins");
      expect(plan.blocks.some((b) => b.limits)).toBe(false);
      expect(wordsBeforeLimits(plan), t.id).toBeLessThan(150);
    }
  });

  it("keeps the requested order", () => {
    const headings = (place: HelpPlace) =>
      pinHelpSections(byId("ihp"), place).map((s) => s.section.heading);
    expect(headings("form")).toEqual([
      "What you are doing",
      "Your pins",
      "Inputs, outputs and both",
      "How much to enter",
      "Example",
      "Limits",
    ]);
    expect(headings("pins")).toEqual([
      "What you are doing",
      "Your pins",
      "Inputs, outputs and both",
      "Changing names",
      "Limits",
    ]);
    expect(headings("plan")).toEqual(["What you are doing", "Now or later"]);
  });

  it("is the pins steps' information in the form; the shuttle and tile steps have the shuttle's", () => {
    const form = new ProjectForm(templates, parseNewArgs(["--template", "sky"]).args, {
      cwd: "/tmp",
    });
    for (const id of [...form.steps(), "pins" as const])
      expect(Boolean(form.step(id).info), id).toBe(
        ["pinPlan", "pins", "shuttle", "tile"].includes(id),
      );
    expect(form.step("pinPlan").info?.title).toBe("Pins: now or later");
    expect(form.step("pins").info?.title).toBe("Pins: what this step asks");
    expect(form.step("shuttle").info?.title).toBe("Shuttle and tile: what these steps ask");
  });
});

describe("pageText", () => {
  it("takes a page's content area, without tags, with entities decoded", () => {
    const html = `<html><nav>menu</nav><div id="body-inner"><h1>GPIO</h1><p>Drive &lt; 4&nbsp;mA &amp; more</p>
      <table><tr><td>Drive strength (source/sink)</td><td>4 mA</td></tr></table>
      <footer>prev next</footer></div><div id="navigation">x</div></html>`;
    const t = pageText(html);
    expect(t).toBe("GPIO Drive < 4 mA & more Drive strength (source/sink) 4 mA");
    expect(missingQuotes(data, "gpio", t)).toContain("General purpose input");
  });
});

describe("the shuttle information (data/shuttle-help.json)", () => {
  const shuttle = loadShuttleHelp();

  it("cites a known source with a quote for every fact, and pins its links with their source", () => {
    expect(pinHelpProblems(shuttle, SHUTTLE_HELP_PLACES)).toEqual([]);
    expect(shuttle.links?.prepurchase?.url).toBe("https://app.tinytapeout.com/prepurchase");
    expect(shuttle.links?.shuttlePage?.url).toBe("https://app.tinytapeout.com/shuttles/{id}");
  });

  it("quotes every template's workflow and TapeLoop's own files as they are", () => {
    const root = join(import.meta.dirname, "..", "..", "..");
    for (const t of templates) {
      const gds = readFileSync(join(FIXTURES, t.id, ".github", "workflows", "gds.yaml"), "utf8");
      expect(missingQuotes(shuttle, "gds.yaml", gds, t, SHUTTLE_HELP_PLACES), t.id).toEqual([]);
    }
    for (const [id, s] of Object.entries(shuttle.sources).filter(
      ([, x]) => x.kind === "tapeloop",
    )) {
      const content = readFileSync(join(root, s.path as string), "utf8");
      expect(missingQuotes(shuttle, id, content), id).toEqual([]);
    }
  });

  it("quotes the recorded chips page and its link markup, and the API's field names", () => {
    const chips = readFileSync(join(import.meta.dirname, "fixtures", "live", "chips.html"), "utf8");
    expect(missingQuotes(shuttle, "chips", pageText(chips))).toEqual([]);
    expect(missingLinkMarkup(shuttle, "chips", chips)).toEqual([]);
    const api = readFileSync(
      join(import.meta.dirname, "fixtures", "live", "submission-stats.json"),
      "utf8",
    );
    expect(missingQuotes(shuttle, "shuttle-api", api)).toEqual([]);
  });

  it("says plainly what Tiny Tapeout does not document, how a workshop coupon works, and to ask the workshop assistant", () => {
    for (const t of templates)
      for (const place of SHUTTLE_HELP_PLACES) {
        const text = shuttleHelp(t, place)
          .blocks.map((b) => b.text)
          .join("\n");
        expect(text).toContain(
          `Whether the shuttle your template's workflows name (tt-gds-action@${t.pin.shuttle} in .github/workflows/gds.yaml) must match the shuttle you submit to.`,
        );
        // Tiny Tapeout's FAQ says how coupons work since 2026-12-02 (ADR 0002, Amendments, 2026-12-06).
        expect(text).not.toContain("Whether a workshop coupon is tied to one shuttle.");
        expect(text).toContain("A reservation's coupon works only on its shuttle");
        expect(text).toContain(
          "Redeem it early, on your shuttle, at app.tinytapeout.com/redeem or while creating your project",
        );
        expect(text).toContain("At a workshop, ask your workshop assistant.");
        expect(text).toContain(
          "A tile is taken when it is in a submitted design or already paid for.",
        );
        expect(text).toContain("prepurchased at app.tinytapeout.com/prepurchase");
        expect(wordsBeforeLimits(shuttleHelp(t, place)), `${t.id} ${place}`).toBeLessThan(330);
      }
  });

  it("differs between places only in the sentence about the place", () => {
    const form = shuttleHelp(templates[0] as never, "form").blocks.map((b) => b.text);
    const cmd = shuttleHelp(templates[0] as never, "shuttle").blocks.map((b) => b.text);
    expect(form.filter((x) => !cmd.includes(x))).toEqual([
      "You can change both later with /shuttle.",
    ]);
    expect(cmd.filter((x) => !form.includes(x))).toEqual([
      "You can run /shuttle again at any time.",
    ]);
  });
});
