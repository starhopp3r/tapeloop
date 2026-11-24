import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  isNoModelsMessage,
  LOGIN_HELP_CLI,
  LOGIN_HELP_TUI,
  NO_MODELS_CLI,
  NO_MODELS_TUI,
  rewriteNoModels,
} from "../src/index.ts";

// Pi's own message at the pinned version, built the way core/auth-guidance.js builds it.
const piDir = fileURLToPath(
  new URL("../../../node_modules/@earendil-works/pi-coding-agent/", import.meta.url),
);
const docs = join(piDir, "docs");
const PI_MESSAGE = [
  "No models available. Use /login to log into a provider via OAuth or API key. See:",
  `  ${join(docs, "providers.md")}`,
  `  ${join(docs, "models.md")}`,
].join("\n");

describe("the no-models wording", () => {
  it("matches what Pi's auth-guidance.js builds at the pinned version", () => {
    const source = readFileSync(join(piDir, "dist/core/auth-guidance.js"), "utf8");
    expect(source).toContain(["No models available. $", "{getProviderLoginHelp()}"].join(""));
    expect(source).toContain('"Use /login to log into a provider via OAuth or API key. See:"');
    expect(isNoModelsMessage(PI_MESSAGE)).toBe(true);
  });

  it("replaces the message and its node_modules paths, keeping colours around it", () => {
    const red = `\x1b[31m${PI_MESSAGE}\x1b[39m`;
    const out = rewriteNoModels(red);
    expect(out).toBe(`\x1b[31m${NO_MODELS_CLI}\x1b[39m`);
    expect(out).not.toContain("node_modules");
    expect(rewriteNoModels(`Warning: ${PI_MESSAGE}`, "tui")).toBe(`Warning: ${NO_MODELS_TUI}`);
  });

  it("rewords the same login help in Pi's other messages", () => {
    const help = PI_MESSAGE.slice("No models available. ".length);
    const noKey = `No API key found for the selected model.\n\n${help}`;
    expect(rewriteNoModels(noKey)).toBe(
      `No API key found for the selected model.\n\n${LOGIN_HELP_CLI}`,
    );
    expect(
      rewriteNoModels(`No model selected.\n\n${help}\n\nThen use /model to select a model.`, "tui"),
    ).toBe(`No model selected.\n\n${LOGIN_HELP_TUI}\n\nThen use /model to select a model.`);
  });

  it("leaves other text alone", () => {
    expect(rewriteNoModels("No model selected.")).toBe("No model selected.");
  });

  it("names only API key variables Pi documents", () => {
    const providers = readFileSync(join(docs, "providers.md"), "utf8");
    for (const v of NO_MODELS_CLI.match(/[A-Z_]+_API_KEY/g) ?? [])
      expect(providers).toContain(`\`${v}\``);
  });
});
