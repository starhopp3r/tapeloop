// TapeLoop's skills and the check that guards them (scripts/skills-check.ts): the shipped skills
// pass, and each rule catches what it is for, on a throwaway copy of the skills.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadPins } from "@tapeloop/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { aliasConflict, readAliases } from "../extensions/ui/aliases.ts";
import {
  checkSkills,
  DEFAULT_PATHS,
  MAX_BODY_WORDS,
  nameProblems,
  parseSkillMap,
  parseVocabulary,
  piCommands,
  registeredTools,
  type SkillsCheckPaths,
  splitFrontmatter,
} from "../scripts/skills-check.ts";

const COMMIT = loadPins().mattpocockSkills?.commit as string;

describe("the shipped skills", () => {
  const result = checkSkills();

  it("pass every check", () => {
    expect(result.problems).toEqual([]);
  });

  it("are the ported rows of the skill map", () => {
    const map = parseSkillMap(readFileSync(DEFAULT_PATHS.skillMap, "utf8"));
    expect(map).toHaveLength(40);
    expect(map.filter((r) => r.upstream === "(none)")).toHaveLength(12);
    // ADR 0014: one skill adapted from google-gemini/demolab, under Apache-2.0.
    expect(map.filter((r) => r.status === "adapted").map((r) => r.tapeloop)).toEqual([
      "deep-research",
    ]);
    expect(
      map
        .filter((r) => r.status === "ported" || r.status === "written" || r.status === "adapted")
        .map((r) => r.tapeloop)
        .sort(),
    ).toEqual(result.skills.map((s) => s.name).sort());
    expect(result.skills).toHaveLength(40);
    expect(map.filter((r) => r.status === "not started")).toHaveLength(0);
  });

  it("keep upstream's invocation: user skills orchestrate, model skills hold the discipline", () => {
    const user = result.skills.filter((s) => s.userInvoked).map((s) => s.name);
    expect(user.sort()).toEqual(
      [
        "ask-tapeloop",
        "grill-me",
        "grill-with-docs",
        "handoff",
        "harden",
        "implement",
        "implement-spec",
        "improve-rtl-architecture",
        "pdk-port",
        "retro",
        "setup-tapeloop",
        "shuttle-submission",
        "teach",
        "to-spec",
        "to-questionnaire",
        "to-tickets",
        "triage",
        "wait-what",
        "wayfinder",
      ].sort(),
    );
    const aliases = readAliases().aliases;
    for (const name of user) expect(aliases.map((a) => a.skill)).toContain(name);
  });

  it("read Pi's built-in commands from the pinned package", () => {
    const pi = piCommands(DEFAULT_PATHS.piDir);
    for (const c of ["new", "compact", "model", "resume", "reload"]) expect(pi).toContain(c);
    for (const a of readAliases().aliases) expect(pi).not.toContain(a.command);
  });

  it("name the TapeLoop tools the pack registers", () => {
    const tools = registeredTools(DEFAULT_PATHS.extensionsDir);
    for (const t of [
      "tt_status",
      "tt_test",
      "tt_harden",
      "tt_analog_sim",
      "tt_ci_status",
      "tt_synth",
      "tt_wave",
      "question",
      "subagent",
    ]) {
      expect(tools).toContain(t);
    }
    // Only names registered as tools: a command such as /agents is not one.
    expect(tools).not.toContain("agents");
  });

  it("take the vocabulary to avoid from docs/skill-voice.md", () => {
    const terms = parseVocabulary(readFileSync(DEFAULT_PATHS.skillVoice, "utf8"));
    for (const t of ["seam", "tracer bullet", "vertical slice", "fixed point", "adapter"]) {
      expect(terms).toContain(t);
    }
    // Only the first column of the Vocabulary table: the replacements are not banned.
    expect(terms).not.toContain("base commit");
  });

  it("link the shared settings from every user skill except the one that writes them", () => {
    for (const s of result.skills.filter((x) => x.userInvoked && x.name !== "setup-tapeloop")) {
      const text = readFileSync(join(s.dir, "SKILL.md"), "utf8");
      expect(text, s.name).toContain("](../setup-tapeloop/SETTINGS.md)");
    }
  });

  it("use the question tool in every skill that asks the user something", () => {
    // These ask nothing: vocabulary, a pull request body, writing guidance, a handoff document.
    // shuttle-submission only reports readiness and hands over a checklist.
    const askNothing = [
      "module-design",
      "pr",
      "writing-for-agents",
      "handoff",
      "shuttle-submission",
    ];
    for (const s of result.skills) {
      if (askNothing.includes(s.name)) continue;
      const text = readFileSync(join(s.dir, "SKILL.md"), "utf8");
      // A grilling asks through tt_decisions, which builds its questions (ADR 0008, Amendments, 2026-11-30).
      expect(text, s.name).toMatch(/`question` tool|`tt_decisions`/);
    }
  });
});

describe("Pi's frontmatter rules", () => {
  it("split frontmatter the way Pi does", () => {
    expect(splitFrontmatter("---\nname: x\n---\nbody")).toEqual({
      yaml: "name: x",
      body: "\nbody",
    });
    expect(splitFrontmatter("no frontmatter").yaml).toBeNull();
  });

  it("validate names as Pi does", () => {
    expect(nameProblems("grill-with-docs")).toEqual([]);
    expect(nameProblems("Grill")).toHaveLength(1);
    expect(nameProblems("-a")).toHaveLength(1);
    expect(nameProblems("a--b")).toHaveLength(1);
    expect(nameProblems("a".repeat(65))).toHaveLength(1);
  });
});

describe("the check catches", () => {
  let dir: string;
  let paths: SkillsCheckPaths;

  const fm = (name: string, extra = "") =>
    `---\nname: ${name}\ndescription: A test skill.\n${extra}license: MIT\nmetadata:\n  upstream-repository: https://github.com/mattpocock/skills\n  upstream-skill: grilling\n  upstream-commit: ${COMMIT}\n---\n`;

  function skill(name: string, body: string, extra = "") {
    mkdirSync(join(paths.skillsDir, name), { recursive: true });
    writeFileSync(join(paths.skillsDir, name, "SKILL.md"), `${fm(name, extra)}${body}\n`);
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "tapeloop-skills-"));
    paths = {
      ...DEFAULT_PATHS,
      skillsDir: join(dir, "skills"),
      skillMap: join(dir, "skill-map.md"),
      aliasesFile: join(dir, "aliases.json"),
    };
    mkdirSync(paths.skillsDir);
    writeFileSync(
      paths.skillMap,
      [
        "| Upstream -> TapeLoop | What | Invoked by | Status |",
        "|---|---|---|---|",
        "| `grilling` -> `alpha` | x | model | ported |",
        "| `grill-me` -> `beta` | x | user | ported |",
        "| `teach` -> `teach` | x | user | not started |",
      ].join("\n"),
    );
    writeFileSync(
      paths.aliasesFile,
      JSON.stringify({ aliases: [{ command: "beta", skill: "beta", description: "b" }] }),
    );
    skill("alpha", "Fine.");
    skill("beta", "Fine.", "disable-model-invocation: true\n");
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const problems = () => checkSkills(paths).problems.join("\n");

  it("nothing in a clean setup", () => {
    // The upstream-skill of beta is grilling in fm(); fix it for this case.
    writeFileSync(
      join(paths.skillsDir, "beta", "SKILL.md"),
      fm("beta", "disable-model-invocation: true\n").replace(
        "upstream-skill: grilling",
        "upstream-skill: grill-me",
      ),
    );
    expect(checkSkills(paths).problems).toEqual([]);
  });

  it("bad frontmatter: name, unknown field, licence, pinned commit", () => {
    writeFileSync(
      join(paths.skillsDir, "alpha", "SKILL.md"),
      fm("alpha", "model: fast\n")
        .replace("license: MIT", "license: Apache-2.0")
        .replace(COMMIT, "0".repeat(40))
        .replace("name: alpha", "name: Alpha"),
    );
    const p = problems();
    expect(p).toMatch(/unknown frontmatter field "model"/);
    expect(p).toMatch(/license must be MIT/);
    expect(p).toMatch(/upstream-commit must be the pinned/);
    expect(p).toMatch(/name may hold only/);
    expect(p).toMatch(/differs from its directory/);
  });

  it("a skill missing from the map, or invoked differently", () => {
    skill("gamma", "x");
    skill("alpha", "x", "disable-model-invocation: true\n");
    const p = problems();
    expect(p).toMatch(/gamma\/SKILL.md: not in/);
    expect(p).toMatch(/alpha\/SKILL.md: the skill map says model-invoked/);
    expect(p).toMatch(/no short command for the user-invoked skill alpha/);
  });

  it("unknown tools", () => {
    skill(
      "alpha",
      "Run `tt_simulate`, then ask with the `survey` tool. `tt_um_x` and tt_tool.py are fine.",
    );
    const p = problems();
    expect(p).toMatch(/tt_simulate is not a TapeLoop tool/);
    expect(p).toMatch(/`survey` is not a tool/);
    expect(p).not.toMatch(/tt_um_x|tt_tool/);
  });

  it("references that do not resolve, or load a user-invoked skill", () => {
    skill(
      "alpha",
      "Load `skill:beta`. Load `skill:nope`. Type `/frobnicate` or `/beta`. Use the teach skill. See [X](missing.md).",
    );
    const p = problems();
    expect(p).toMatch(/skill:beta is user-invoked/);
    expect(p).toMatch(/skill:nope is not installed/);
    expect(p).toMatch(/\/frobnicate is not a Pi or TapeLoop command/);
    expect(p).not.toMatch(/\/beta is not/);
    expect(p).toMatch(/teach is not a TapeLoop skill yet/);
    expect(p).toMatch(/link missing.md does not resolve/);
  });

  it("template code, copied or written into a code block", () => {
    const tb = readFileSync(join(DEFAULT_PATHS.templateFixtures, "sky", "test", "Makefile"), "utf8")
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l.length >= 24 && /[=]/.test(l)) as string;
    skill(
      "alpha",
      `Copy this:\n\n${tb}\n\n\`\`\`verilog\nmodule tt_um_x (input clk);\nendmodule\n\`\`\`\n`,
    );
    const p = problems();
    expect(p).toMatch(/copies a line of a template's code/);
    expect(p).toMatch(/a code block holds a Verilog module/);
  });

  it("an alias for a skill that is not installed", () => {
    writeFileSync(
      paths.aliasesFile,
      JSON.stringify({
        aliases: [
          { command: "beta", skill: "beta", description: "b" },
          { command: "gone", skill: "gone", description: "g" },
        ],
      }),
    );
    expect(problems()).toMatch(/\/gone names gone, which is not installed/);
  });

  it("an alias that is a command built into the pinned Pi version", () => {
    skill("beta", "Fine.", "disable-model-invocation: true\n");
    writeFileSync(
      paths.aliasesFile,
      JSON.stringify({
        aliases: [
          { command: "beta", skill: "beta", description: "b" },
          { command: "compact", skill: "beta", description: "c" },
        ],
      }),
    );
    expect(problems()).toMatch(/\/compact is a command built into the pinned Pi version/);
    expect(problems()).not.toMatch(/\/beta is a command built into/);
  });

  it("a software term in the body or description, but not in the upstream metadata", () => {
    writeFileSync(
      join(paths.skillsDir, "alpha", "SKILL.md"),
      fm("alpha")
        .replace("description: A test skill.", "description: Find the test seam.")
        .replace("upstream-skill: grilling", "upstream-skill: codebase-design") +
        "Build a vertical slice. Review since the fixed point.\n",
    );
    const p = problems();
    expect(p).toMatch(/alpha\/SKILL.md:3: "seam" is a software term/);
    expect(p).toMatch(/"vertical slice" is a software term/);
    expect(p).toMatch(/"fixed point" is a software term/);
    expect(p).not.toMatch(/"codebase" is a software term/);
  });

  it("a user skill that repeats the settings instead of linking them", () => {
    skill("setup-tapeloop", "Writes docs/agents/tapeloop.md.");
    writeFileSync(join(paths.skillsDir, "setup-tapeloop", "SETTINGS.md"), "# Settings\n");
    skill("alpha", "Read docs/agents/tapeloop.md first.");
    const p = problems();
    expect(p).toMatch(/beta\/SKILL.md: link the shared settings/);
    expect(p).toMatch(/alpha\/SKILL.md:\d+: only setup-tapeloop names docs\/agents\/tapeloop.md/);
    expect(p).not.toMatch(/setup-tapeloop\/SKILL.md:\d+: only setup-tapeloop names/);

    skill(
      "beta",
      "See [SETTINGS.md](../setup-tapeloop/SETTINGS.md).",
      "disable-model-invocation: true\n",
    );
    expect(problems()).not.toMatch(/beta\/SKILL.md: link the shared settings/);
    rmSync(join(paths.skillsDir, "setup-tapeloop", "SETTINGS.md"));
    expect(problems()).toMatch(/setup-tapeloop\/SETTINGS.md: missing/);
  });

  it("a SKILL.md body that is too long", () => {
    skill("alpha", "word ".repeat(MAX_BODY_WORDS + 1));
    expect(problems()).toMatch(/alpha\/SKILL.md: the body has 1501 words/);
    skill("alpha", "word ".repeat(MAX_BODY_WORDS));
    expect(problems()).not.toMatch(/the body has/);
  });

  const chipFm = (name: string, meta: string, extra = "") =>
    `---\nname: ${name}\ndescription: A chip skill.\n${extra}license: MIT\nmetadata:\n${meta}---\nFine.\n`;
  const CHIP_META = '  origin: tapeloop\n  upstream-skill: "(none)"\n';
  function chipSkill(name: string, meta = CHIP_META) {
    mkdirSync(join(paths.skillsDir, name), { recursive: true });
    writeFileSync(join(paths.skillsDir, name, "SKILL.md"), chipFm(name, meta));
  }
  function addRows(...rows: string[]) {
    writeFileSync(paths.skillMap, `${readFileSync(paths.skillMap, "utf8")}\n${rows.join("\n")}\n`);
  }

  it("nothing for a chip skill with origin tapeloop and a written row in the chip section", () => {
    chipSkill("gamma");
    addRows(
      "## Chip-specific skills (written 2026-11-25)",
      "",
      "| `(none)` -> `gamma` | x | model | written |",
    );
    expect(problems()).not.toMatch(/gamma/);
    expect(parseSkillMap(readFileSync(paths.skillMap, "utf8")).at(-1)).toMatchObject({
      upstream: "(none)",
      tapeloop: "gamma",
      status: "written",
      section: "Chip-specific skills (written 2026-11-25)",
    });
  });

  it("a chip skill with upstream metadata, no origin, or its row in the wrong place", () => {
    chipSkill(
      "gamma",
      `  upstream-skill: "(none)"\n  upstream-repository: https://github.com/mattpocock/skills\n  upstream-commit: ${COMMIT}\n`,
    );
    chipSkill("delta");
    addRows(
      "| `(none)` -> `gamma` | x | model | written |",
      "## Chip-specific skills",
      "| `(none)` -> `delta` | x | model | ported |",
    );
    const p = problems();
    expect(p).toMatch(
      /gamma\/SKILL.md: a chip skill \(upstream-skill: \(none\)\) needs origin: tapeloop/,
    );
    expect(p).toMatch(
      /gamma\/SKILL.md: a chip skill has no upstream, so no metadata.upstream-repository/,
    );
    expect(p).toMatch(
      /gamma\/SKILL.md: a chip skill has no upstream, so no metadata.upstream-commit/,
    );
    expect(p).toMatch(
      /gamma\/SKILL.md: a chip skill's row belongs in the "Chip-specific skills" section/,
    );
    expect(p).toMatch(/delta\/SKILL.md: the skill map says "ported", not "written"/);
  });

  it("a ported skill that claims origin tapeloop or sits in the chip section", () => {
    writeFileSync(
      join(paths.skillsDir, "alpha", "SKILL.md"),
      fm("alpha").replace("metadata:\n", "metadata:\n  origin: tapeloop\n"),
    );
    writeFileSync(
      paths.skillMap,
      readFileSync(paths.skillMap, "utf8").replace(
        "| `grilling` -> `alpha`",
        "## Chip-specific skills\n\n| `grilling` -> `alpha`",
      ),
    );
    const p = problems();
    expect(p).toMatch(/alpha\/SKILL.md: metadata.origin is only for chip skills/);
    expect(p).toMatch(
      /alpha\/SKILL.md: a ported skill's row does not belong in the "Chip-specific skills" section/,
    );
  });

  it("a written row with no skill", () => {
    addRows("## Chip-specific skills", "| `(none)` -> `harden` | x | user | written |");
    expect(problems()).toMatch(/harden is "written" but not installed/);
  });

  it("a ported row with no skill", () => {
    cpSync(paths.skillMap, `${paths.skillMap}.bak`);
    writeFileSync(
      paths.skillMap,
      `${readFileSync(paths.skillMap, "utf8")}\n| \`wizard\` -> \`wizard\` | x | model | ported |\n`,
    );
    expect(problems()).toMatch(/wizard is "ported" but not installed/);
  });

  it("rejects aliases conflicting with TapeLoop commands (including /agents, /open-activity, /close-activity) or duplicates", () => {
    for (const cmd of ["agents", "open-activity", "close-activity"]) {
      expect(aliasConflict({ command: cmd, skill: "x", description: "d" }, new Set())).toMatch(
        /TapeLoop command/,
      );
    }
    const existing = JSON.parse(readFileSync(paths.aliasesFile, "utf8")) as {
      aliases: { command: string; skill: string; description: string }[];
    };
    writeFileSync(
      paths.aliasesFile,
      JSON.stringify({
        aliases: [
          ...existing.aliases,
          { command: "agents", skill: "alpha", description: "shadow" },
          { command: "beta", skill: "alpha", description: "dup" },
        ],
      }),
    );
    const p = problems();
    expect(p).toMatch(/\/agents is a TapeLoop command/);
    expect(p).toMatch(/\/beta is already registered/);
  });
});
