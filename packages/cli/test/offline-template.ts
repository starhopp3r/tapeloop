// Creating a project in launcher tests without the network: a test-only `git` first on PATH that
// serves each template from a local repository of its fixture files (packages/shared/test/
// fixtures/templates, copies of the files at the pinned commits) and answers the pinned commit
// when TapeLoop checks it. Every other git command is the real git.

import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { loadTemplates } from "@tapeloop/shared";
import type { Sandbox } from "./helpers.ts";

const FIXTURES = join(import.meta.dirname, "..", "..", "shared", "test", "fixtures", "templates");

const IDENTITY = {
  GIT_AUTHOR_NAME: "TapeLoop Test",
  GIT_AUTHOR_EMAIL: "test@tapeloop.invalid",
  GIT_COMMITTER_NAME: "TapeLoop Test",
  GIT_COMMITTER_EMAIL: "test@tapeloop.invalid",
  GIT_CONFIG_NOSYSTEM: "1",
};

/** The environment that makes the sandbox's TapeLoop fetch templates from local repositories. */
export function offlineTemplates(
  sb: Sandbox,
  ids: readonly string[] = ["sky"],
  extraFiles: Record<string, string> = {},
): Record<string, string> {
  const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const repos = join(sb.root, "template-repos");
  const bin = join(sb.root, "bin");
  mkdirSync(bin, { recursive: true });
  const env = { ...process.env, ...IDENTITY, HOME: sb.home };
  for (const id of ids) {
    const t = loadTemplates().find((x) => x.id === id);
    if (!t) throw new Error(`no template ${id}`);
    const dir = join(repos, t.repository.split("/").pop() as string);
    cpSync(join(FIXTURES, id), dir, { recursive: true });
    for (const [path, text] of Object.entries(extraFiles)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    for (const args of [
      ["init", "-q"],
      ["add", "-A"],
      ["commit", "-q", "-m", `fixture ${id}`],
    ])
      execFileSync(realGit, args, { cwd: dir, env });
  }
  const script = `#!/bin/sh
# Test only (packages/cli/test/offline-template.ts).
if [ "$1" = "fetch" ] && [ "$2" = "-q" ] && [ "$3" = "--depth" ]; then
  "${realGit}" fetch -q "${repos}/$(basename "$5")" HEAD || exit 1
  echo "$6" > .git/tapeloop-test-pinned
  exit 0
fi
if [ "$1" = "rev-parse" ] && [ "$2" = "HEAD" ] && [ -f .git/tapeloop-test-pinned ]; then
  cat .git/tapeloop-test-pinned
  exit 0
fi
exec "${realGit}" "$@"
`;
  writeFileSync(join(bin, "git"), script);
  chmodSync(join(bin, "git"), 0o755);
  return { ...IDENTITY, PATH: `${bin}:${process.env.PATH ?? "/usr/bin:/bin"}` };
}
