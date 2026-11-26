import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { formatLoaded, loadedResources, type Sourced } from "../extensions/core/loaded.ts";

const PACK = "/opt/tapeloop/pack";
const ext = (name: string, path: string): Sourced => ({
  name,
  source: "extension",
  sourceInfo: { path },
});
const skill = (name: string): Sourced => ({
  name: `skill:${name}`,
  source: "skill",
  sourceInfo: { path: join(PACK, "skills", name, "SKILL.md") },
});
const tool = (name: string, path: string): Sourced => ({ name, sourceInfo: { path } });

describe("/tapeloop's list of what loaded", () => {
  const commands = [
    ext("tapeloop", join(PACK, "extensions", "core", "index.ts")),
    ext("dash", join(PACK, "extensions", "ui", "index.ts")),
    ext("mine", "/home/me/.tapeloop/agent/extensions/mine/index.ts"),
    { name: "review", source: "prompt", sourceInfo: { path: join(PACK, "prompts", "review.md") } },
    skill("tdd"),
    skill("analog-flow"),
  ];
  const tools = [
    tool("read", "builtin:read"),
    tool("custom", "<sdk:custom>"),
    tool("tt_harden", join(PACK, "extensions", "eda", "index.ts")),
    tool("faux", "/tmp/fixtures/faux-model.ts"),
  ];

  it("names extensions as Pi's listing does and leaves out Pi's built-ins and prompts", () => {
    const loaded = loadedResources(commands, tools, PACK);
    expect(loaded.extensions).toEqual(["core", "eda", "faux-model.ts", "mine", "ui"]);
    expect(loaded.skills).toEqual(["analog-flow", "tdd"]);
  });

  it("prints the version, the extensions and the skill count, and the names on request", () => {
    const loaded = loadedResources(commands, tools, PACK);
    expect(formatLoaded("0.1.0", loaded, false)).toBe(
      [
        "TapeLoop pack 0.1.0",
        "Extensions: core, eda, faux-model.ts, mine, ui",
        "Skills: 2 (/tapeloop skills lists them)",
      ].join("\n"),
    );
    expect(formatLoaded("0.1.0", loaded, true).split("\n")[2]).toBe("Skills (2): analog-flow, tdd");
    expect(formatLoaded("0.1.0", { extensions: [], skills: ["tdd"] }, false)).toContain(
      "Extensions: none\nSkills: 1 (",
    );
  });
});
