// A handoff (the handoff skill) is how the next session starts: `tapeloop @<file>` from the project
// directory. The RPC live runs could not pass an @file (RPC refuses them), so this checks the real
// launcher in a pseudo-terminal: the file's text is the first prompt the model receives.
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isolateGit } from "../../../shared/test/helpers.ts";
import { buildState } from "../../../tapeloop-pack/test/ui-states.ts";
import { makeSandbox, readLines, type Sandbox } from "../helpers.ts";
import { PtySession } from "../pty.ts";

let sb: Sandbox;
let restoreGit: () => void;
beforeAll(() => {
  sb = makeSandbox();
  restoreGit = isolateGit(sb.root);
});
afterAll(() => {
  restoreGit();
  sb.cleanup();
});

describe("starting a session from a handoff", () => {
  it("sends the handoff file as the first prompt with tapeloop @<file>", async () => {
    const cwd = buildState("sky", "progress", join(sb.root, "pwm"), Date.now() - 60_000);
    const handoffs = join(cwd, ".tapeloop", "handoffs");
    mkdirSync(handoffs, { recursive: true });
    writeFileSync(join(handoffs, ".gitignore"), "*\n");
    const rel = ".tapeloop/handoffs/20261125T120000Z.md";
    writeFileSync(
      join(cwd, rel),
      "# Handoff\n\n## Next step\n\nCommit the ticked checklist in docs/spec.md (handoff-marker-7f3c).\n",
    );
    const log = join(sb.root, "prompts.jsonl");
    const s = new PtySession({ ...sb, cwd }, [`@${rel}`], { TAPELOOP_TEST_PROMPT_LOG: log });
    await s.waitForText("pong from faux model");
    await s.quit();
    const prompts = readLines(log).map((l) => JSON.parse(l) as string);
    expect(prompts).toHaveLength(1);
    // Pi names the file by its real path (on macOS the temporary directory is under /private).
    expect(prompts[0]).toContain(`<file name="${realpathSync(join(cwd, rel))}">`);
    expect(prompts[0]).toContain(
      "Commit the ticked checklist in docs/spec.md (handoff-marker-7f3c).",
    );
    expect(readFileSync(join(cwd, rel), "utf8")).toContain("handoff-marker-7f3c");
  });
});
