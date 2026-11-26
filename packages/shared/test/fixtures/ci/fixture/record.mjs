#!/usr/bin/env node
// Records the CI fixture repository's runs into this directory (README.md says what and why).
// Reads GitHub through gh and writes only here; it never pushes, starts a run or changes settings.
//
// Usage: node record.mjs   (after fixture.json names the repository, commit and run ids)
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(readFileSync(join(HERE, "fixture.json"), "utf8"));
const { repository: repo, commit, runs } = fixture;
const gh = (...args) =>
  execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, cwd: HERE });
const api = (path) => JSON.parse(gh("api", path));
const write = (path, text) => {
  mkdirSync(dirname(join(HERE, path)), { recursive: true });
  writeFileSync(join(HERE, path), text.endsWith("\n") ? text : `${text}\n`);
};
const json = (v) => JSON.stringify(v);

// Runs: no actor, no commit author or committer (they would carry names and addresses).
const list = api(`repos/${repo}/actions/runs?head_sha=${commit}&per_page=100`);
for (const r of list.workflow_runs) {
  delete r.actor;
  delete r.triggering_actor;
  const c = r.head_commit;
  r.head_commit = { id: c.id, tree_id: c.tree_id, message: c.message, timestamp: c.timestamp };
  r.repository = { full_name: r.repository.full_name, private: r.repository.private };
  r.head_repository = {
    full_name: r.head_repository.full_name,
    private: r.head_repository.private,
  };
}
write("runs/commit.json", json(list));

for (const id of Object.values(runs)) {
  write(`jobs/${id}-1.json`, json(api(`repos/${repo}/actions/runs/${id}/attempts/1/jobs?per_page=100`)));
}

const job = (run, name) =>
  api(`repos/${repo}/actions/runs/${run}/attempts/1/jobs?per_page=100`).jobs.find(
    (j) => j.name === name,
  ).id;
const log = (run, name, flag) =>
  gh("run", "view", String(run), "-R", repo, "--job", String(job(run, name)), "--attempt", "1", flag);
write(
  `logs/viewer-${runs.gdsViewerFailed}-1-pages-not-enabled.failed.log`,
  log(runs.gdsViewerFailed, "viewer", "--log-failed"),
);
write(`logs/viewer-${runs.gdsPassed}-1-passed.log`, log(runs.gdsPassed, "viewer", "--log"));
write(`logs/docs-${runs.docs}-1.failed.log`, log(runs.docs, "docs", "--log-failed"));

write(
  "repo/repo.json",
  gh(
    "api",
    `repos/${repo}`,
    "--jq",
    "{full_name, private, visibility, default_branch, archived, has_pages, html_url, owner: {login: .owner.login, type: .owner.type}, permissions}",
  ),
);
write("repo/actions-permissions.json", gh("api", `repos/${repo}/actions/permissions`));
write("repo/pages.json", gh("api", `repos/${repo}/pages`));

const artifacts = api(`repos/${repo}/actions/runs/${runs.gdsPassed}/artifacts?per_page=100`);
write(`artifacts/${runs.gdsPassed}.json`, json(artifacts));
const tmp = join(HERE, ".download");
gh("run", "download", String(runs.gdsPassed), "-R", repo, "-n", "precheck_reports", "-D", tmp);
for (const f of ["results.md", "results.xml"])
  write(`artifacts/precheck_reports/${f}`, readFileSync(join(tmp, f), "utf8"));
rmSync(tmp, { recursive: true, force: true });

// The Pages artifact (github-pages-<attempt>) lives one day; the run's other artifacts 90 days.
const expires = artifacts.artifacts
  .filter((a) => !a.name.startsWith("github-pages"))
  .map((a) => a.expires_at.slice(0, 10))
  .sort()[0];
process.stdout.write(
  `Recorded ${repo} at ${commit.slice(0, 7)}. Its artifacts (apart from the one-day Pages artifact) expire on ${expires}: set fixture.json's "expires" to it.\n`,
);
