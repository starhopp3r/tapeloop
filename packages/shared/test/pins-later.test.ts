// Pins planned later (ADR 0002 and ADR 0003, Amendments, 2026-11-27): a project created without pin
// names gets no invented label, its info stage is in progress with a plain reason until one is
// named, readiness lists it, and naming one passes the stage.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createdSummary,
  createProject,
  detectProject,
  editInfoYaml,
  loadTemplates,
  PINS_LATER_NOTE,
  PINS_NOT_NAMED,
  type ProjectStatus,
  projectInvariants,
  projectStatus,
  type Template,
} from "../src/index.ts";
import {
  createdFixture,
  fixtureFile,
  isolateGit,
  localTemplate,
  makeTemplateRepo,
  TEMPLATE_IDS,
  tempDir,
} from "./helpers.ts";

const templates = loadTemplates();
const byId = (id: string) => templates.find((t) => t.id === id) as Template;

let tmp: ReturnType<typeof tempDir>;
beforeAll(() => {
  tmp = tempDir("tapeloop-pins-later-");
});
afterAll(() => tmp.cleanup());

let n = 0;
const fresh = () => {
  const dir = join(tmp.path, `case-${n++}`);
  mkdirSync(dir);
  return dir;
};

const status = (dir: string): ProjectStatus => projectStatus(detectProject(dir, templates));
const info = (dir: string) => status(dir).stages.find((s) => s.id === "info");

/** The pinout section's lines, from `pinout:` to the end of the file. */
const pinoutText = (text: string) => text.slice(text.search(/^pinout:/m));

describe.each(TEMPLATE_IDS)("a %s project with its pins planned later", (id) => {
  it("keeps info.yaml's pinout exactly as the template ships it: no invented names", () => {
    const dir = createdFixture(id, fresh(), { pins: {} });
    const created = readFileSync(join(dir, "info.yaml"), "utf8");
    const shipped = fixtureFile(id, "info.yaml");
    expect(pinoutText(created)).toBe(pinoutText(shipped));
  });

  it("shows info in progress with a plain reason and what to do, and nothing else", () => {
    const dir = createdFixture(id, fresh(), { pins: {} });
    const view = info(dir);
    expect(view?.status).toBe("in-progress");
    expect(view?.reasons).toEqual([PINS_NOT_NAMED]);
    expect(PINS_NOT_NAMED).toBe(
      "Pins not named yet: ask TapeLoop to plan them, or name them in /pins.",
    );
    expect(view?.pinsUnnamed).toEqual({ only: true });
  });

  it("lists it as a blocker, like any unfinished stage, with the reason", () => {
    const dir = createdFixture(id, fresh(), { pins: {} });
    const r = status(dir).readiness;
    expect(r?.ready).toBe(false);
    expect(r?.blockers[0]).toEqual({
      stage: "info",
      status: "in-progress",
      message:
        "info (in progress): pins not named yet; ask TapeLoop to plan them, or name them in /pins",
    });
  });

  it("passes the info stage once a pin is named", () => {
    const dir = createdFixture(id, fresh(), { pins: {} });
    const path = join(dir, "info.yaml");
    const pin = byId(id).kind === "analog" ? "ui[0]" : "uo[0]";
    writeFileSync(path, editInfoYaml(readFileSync(path, "utf8"), { pinout: { [pin]: "led" } }));
    const view = info(dir);
    expect(view?.status).toBe("passed");
    expect(view?.pinsUnnamed).toBeUndefined();
    expect(status(dir).readiness?.blockers.map((b) => b.stage)).not.toContain("info");
  });

  it("reports the missing names to the guard's after-edit check as one plain problem", () => {
    const dir = createdFixture(id, fresh(), { pins: {} });
    const problems = projectInvariants(dir, byId(id)).problems;
    expect(problems.filter((p) => p.code === "pins-unnamed")).toEqual([
      { severity: "error", message: `info.yaml: ${PINS_NOT_NAMED}`, code: "pins-unnamed" },
    ]);
  });
});

describe("a project with pins named, as before", () => {
  it("passes the info stage at creation", () => {
    const dir = createdFixture("sky", fresh());
    expect(info(dir)).toMatchObject({ status: "passed", reasons: [] });
    expect(info(dir)?.pinsUnnamed).toBeUndefined();
  });

  it("names other errors alongside the pins, so the card does not point at pins alone", () => {
    const dir = createdFixture("sky", fresh(), { pins: {} });
    const path = join(dir, "info.yaml");
    writeFileSync(path, readFileSync(path, "utf8").replace(/^ {2}tiles:.*$/m, '  tiles: "9x9"'));
    const view = info(dir);
    expect(view?.reasons[0]).toBe(PINS_NOT_NAMED);
    expect(view?.reasons.length).toBeGreaterThan(1);
    expect(view?.pinsUnnamed).toEqual({ only: false });
  });
});

describe("createProject with the pins planned later", { timeout: 30_000 }, () => {
  let restoreGit: () => void;
  let template: Template;
  beforeAll(() => {
    restoreGit = isolateGit(tmp.path);
    template = localTemplate("sky", makeTemplateRepo("sky", tmp.path));
  });
  afterAll(() => restoreGit());
  let work: string;
  beforeEach(() => {
    work = fresh();
  });

  it("creates it, says the pins are not named yet and what to do, and nothing else differs", async () => {
    const created = await createProject({
      template,
      fields: {
        title: "Adder",
        author: "Octo Cat",
        description: "Adds",
        tiles: "1x1",
        topModule: "tt_um_octocat_adder",
        pins: {},
      },
      targetDir: join(work, "adder"),
    });
    expect(created.pinsLater).toBe(true);
    expect(created.warnings).toEqual([]);
    const lines = createdSummary(created, work);
    expect(lines).toContain(PINS_LATER_NOTE);
    expect(PINS_LATER_NOTE).toBe(
      "Pins: not named yet, so the info stage stays in progress until they are; ask TapeLoop to plan them, or name them in /pins.",
    );
    const s = projectStatus(detectProject(created.dir, [template]));
    expect(s.stages.find((x) => x.id === "info")?.status).toBe("in-progress");
  });

  it("says nothing about pins when they were named", async () => {
    const created = await createProject({
      template,
      fields: {
        title: "Adder",
        author: "Octo Cat",
        description: "Adds",
        tiles: "1x1",
        topModule: "tt_um_octocat_adder",
        pins: { "ui[0]": "a" },
      },
      targetDir: join(work, "adder"),
    });
    expect(created.pinsLater).toBeUndefined();
    expect(createdSummary(created, work)).not.toContain(PINS_LATER_NOTE);
  });
});
