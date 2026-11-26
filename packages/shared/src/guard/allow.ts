/**
 * The guard's allow-list for automation (docs/security.md). Print and JSON modes have nobody to
 * answer a confirmation, so every gated action is blocked there unless the run names it, with
 * `--tapeloop-allow <id>[,<id>...]`. Only actions that would otherwise ask can be named; what the
 * guard blocks outright stays blocked. Nothing is allowed by default.
 */
import type { TemplateEntry } from "../templates.js";

/** The actions the command gate asks about, with what each covers. */
export const COMMAND_ACTIONS: Record<string, string> = {
  "git-commit": "git commit (the dialog lists the files it would take)",
  "git-push": "git push without force",
  "git-force-push": "git push with --force, --force-with-lease, --mirror, --delete or a + refspec",
  "git-history":
    "commit --amend, rebase, reset to another commit or --hard, filter-branch, branch -D, tag -d, writes inside .git/",
  "git-clean": "git clean -f",
  "gh-write": "gh commands that change GitHub or gh's setup, including gh api with a write method",
  "delete-outside": "deleting or moving files outside the project and ~/.tapeloop/toolchain",
  "write-outside":
    "writing files outside the project, ~/.tapeloop/toolchain and temporary directories",
  sudo: "sudo and doas",
  "package-install":
    "installing or removing software outside the project (brew, apt, pip outside a venv, npm -g)",
  "docker-delete": "docker rmi, docker image/system/volume prune and the like",
};

/** Every id the allow-list accepts for these templates: command actions and rules that ask. */
export function allowableIds(
  templates: readonly Pick<TemplateEntry, "protected">[],
): Map<string, string> {
  const out = new Map(Object.entries(COMMAND_ACTIONS));
  for (const t of templates) {
    for (const rule of t.protected) {
      const asks = rule.write === "ask" || rule.delete === "ask" || rule.shell === "ask";
      if (asks) out.set(rule.id, `changes to ${rule.paths.join(", ")}`);
    }
  }
  return out;
}

/** Ids that name rules which block outright, so the allow-list can explain the refusal. */
export function blockingIds(templates: readonly Pick<TemplateEntry, "protected">[]): Set<string> {
  const out = new Set<string>(["evidence"]);
  for (const t of templates) {
    for (const rule of t.protected) {
      if (rule.write === "block" && rule.delete !== "ask" && rule.shell !== "ask") out.add(rule.id);
    }
  }
  return out;
}

export interface AllowList {
  ids: Set<string>;
  /** Problems with the flag's value; the guard reports them and allows nothing from it. */
  errors: string[];
}

/** Parses `--tapeloop-allow`'s value: ids separated by commas or spaces. */
export function parseAllowList(
  value: string | undefined,
  templates: readonly Pick<TemplateEntry, "protected">[],
): AllowList {
  const ids = new Set<string>();
  const errors: string[] = [];
  if (!value?.trim()) return { ids, errors };
  const known = allowableIds(templates);
  const blocking = blockingIds(templates);
  for (const id of value.split(/[\s,]+/).filter(Boolean)) {
    if (known.has(id)) ids.add(id);
    else if (blocking.has(id)) errors.push(`"${id}" is blocked outright and cannot be allowed.`);
    else errors.push(`"${id}" is not a gated action. Known: ${[...known.keys()].join(", ")}.`);
  }
  // A mistyped allow-list allows nothing: the run should not half-work.
  if (errors.length > 0) ids.clear();
  return { ids, errors };
}
