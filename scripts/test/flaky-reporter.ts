// A test that failed and then passed on a retry is flaky, not passing (owner's rule, 2026-12-05).
// Retries run only where TAPELOOP_TEST_RETRY asks for them (the release workflow); this reporter
// names every test that needed one, in the output and in GitHub's step summary, and fails the run,
// so a retry tells a flaky test from a failing one without ever hiding it.
import { appendFileSync } from "node:fs";
import type { Reporter, TestModule } from "vitest/node";

export interface FlakyTest {
  /** The test file, relative to the repository, as Vitest's output names it. */
  module: string;
  /** The test's full name: its describe blocks and its own name. */
  name: string;
  /** How many times it was retried before it passed. */
  retries: number;
}

/** The tests in a run that passed only on a retry. */
export function flakyTests(modules: ReadonlyArray<TestModule>): FlakyTest[] {
  const out: FlakyTest[] = [];
  for (const m of modules)
    for (const t of m.children.allTests()) {
      const d = t.diagnostic();
      if (t.result().state === "passed" && d && (d.flaky || d.retryCount > 0))
        out.push({ module: m.relativeModuleId, name: t.fullName, retries: d.retryCount });
    }
  return out;
}

/** The lines that name them, one per test, and the verdict. */
export function flakyReport(tests: ReadonlyArray<FlakyTest>): string[] {
  if (tests.length === 0) return [];
  return [
    `${tests.length} flaky test${tests.length === 1 ? "" : "s"}: failed, then passed on a retry. A flaky test is not a pass; fix its cause (CLAUDE.md, Rules for every session).`,
    ...tests.map(
      (t) =>
        `  FLAKY ${t.module} > ${t.name} (passed after ${t.retries} retr${t.retries === 1 ? "y" : "ies"})`,
    ),
  ];
}

export default class FlakyReporter implements Reporter {
  onTestRunEnd(modules: ReadonlyArray<TestModule>): void {
    const lines = flakyReport(flakyTests(modules));
    if (lines.length === 0) return;
    process.stdout.write(`\n${lines.join("\n")}\n`);
    const summary = process.env.GITHUB_STEP_SUMMARY;
    if (summary)
      appendFileSync(
        summary,
        `### Flaky tests\n\n${lines.map((l) => `- ${l.trim()}`).join("\n")}\n`,
      );
    if (process.env.GITHUB_ACTIONS)
      for (const l of lines.slice(1))
        process.stdout.write(`::error title=Flaky test::${l.trim()}\n`);
    process.exitCode = 1;
  }
}
