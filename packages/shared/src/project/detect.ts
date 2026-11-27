/**
 * Project detection: is a directory a Tiny Tapeout project, which registry template did it come
 * from, and which PDK does it build for.
 *
 * TapeLoop records the answer in `.tapeloop/project.json` when it creates a project. Otherwise it
 * infers it from the files the templates ship (docs/templates.md):
 * - info.yaml with a `project:` section marks a Tiny Tapeout project (every template has one, and
 *   tt-support-tools requires it);
 * - the workflows name the build: `TinyTapeout/tt-gds-action@<ref>` hardens a digital design,
 *   `TinyTapeout/tt-gds-action/custom_gds@<ref>` packages a hand-drawn (analog) one, and the
 *   ref names the shuttle;
 * - the PDK is the `pdk:` input in the workflow, never assumed (CLAUDE.md). It also picks the
 *   template, through the registry's PDK family.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseDocument } from "yaml";
import type { Template } from "../templates.js";
import { absolutePath } from "./location.js";
import { PROJECT_FILE, type ProjectManifest, readManifest } from "./manifest.js";

const ACTION = /^TinyTapeout\/tt-gds-action(?:\/([A-Za-z0-9_/-]+))?@([A-Za-z0-9._-]+)$/;

/** What the workflows say about the build. */
export interface WorkflowFacts {
  /** The tt-gds-action refs used, e.g. ["ttsky26d"]. */
  refs: string[];
  /** Sub-actions used: "" for the main (hardening) action, "custom_gds", "precheck", ... */
  actions: string[];
  /** Every `pdk:` input given to a tt-gds-action step. */
  pdks: string[];
}

export interface ProjectIdentity {
  /** The project root: the directory holding info.yaml or .tapeloop/project.json. */
  root: string;
  isTinyTapeout: boolean;
  /** How the template was found. */
  source: "project.json" | "inferred" | "none";
  /** The registry template, when one fits. */
  template?: Template;
  /** The PDK name: from gds.yaml when it names one, else from project.json. */
  pdk?: string;
  /** The shuttle the workflows target (the tt-gds-action ref), when they agree on one. */
  shuttle?: string;
  kind?: "digital" | "analog";
  manifest?: ProjectManifest;
  /** Registry ids that fit equally well, when inference cannot choose. */
  candidates: string[];
  /** Things the user should know: mismatches with the pins, unsupported PDKs, unreadable files. */
  notes: string[];
}

function readYaml(path: string): unknown {
  try {
    return parseDocument(readFileSync(path, "utf8")).toJS();
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Reads every .github/workflows/*.y(a)ml for tt-gds-action steps. */
export function workflowFacts(root: string): WorkflowFacts {
  const dir = join(root, ".github", "workflows");
  const facts: WorkflowFacts = { refs: [], actions: [], pdks: [] };
  if (!existsSync(dir)) return facts;
  const add = (list: string[], value: string) => {
    if (!list.includes(value)) list.push(value);
  };
  for (const name of readdirSync(dir).sort()) {
    if (!/\.ya?ml$/.test(name)) continue;
    const wf = readYaml(join(dir, name));
    if (!isRecord(wf) || !isRecord(wf.jobs)) continue;
    for (const job of Object.values(wf.jobs)) {
      if (!isRecord(job) || !Array.isArray(job.steps)) continue;
      for (const step of job.steps) {
        if (!isRecord(step) || typeof step.uses !== "string") continue;
        const m = ACTION.exec(step.uses);
        if (!m) continue;
        add(facts.actions, m[1] ?? "");
        add(facts.refs, m[2] as string);
        if (isRecord(step.with) && typeof step.with.pdk === "string")
          add(facts.pdks, step.with.pdk);
      }
    }
  }
  return facts;
}

function infoFacts(root: string): { exists: boolean; project: boolean; language?: string } {
  const path = join(root, "info.yaml");
  if (!existsSync(path)) return { exists: false, project: false };
  const data = readYaml(path);
  if (!isRecord(data) || !isRecord(data.project)) return { exists: true, project: false };
  const language = data.project.language;
  return {
    exists: true,
    project: true,
    ...(typeof language === "string" ? { language } : {}),
  };
}

/**
 * The nearest directory at or above `start` that holds `.tapeloop/project.json` or info.yaml, so
 * TapeLoop finds the project from any subdirectory. Undefined when there is none.
 */
export function findProjectRoot(start: string): string | undefined {
  let dir = absolutePath(start);
  for (;;) {
    if (existsSync(join(dir, PROJECT_FILE)) || existsSync(join(dir, "info.yaml"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

/** Letters of a shuttle ref: "ttsky26d" -> "ttsky". Used only to compare with the pins. */
function shuttleSeries(ref: string): string {
  return /^([a-z]+)/.exec(ref)?.[1] ?? ref;
}

/** Detects the project at `dir` (or the nearest one above it). */
export function detectProject(dir: string, templates: readonly Template[]): ProjectIdentity {
  const root = findProjectRoot(dir) ?? absolutePath(dir);
  const identity: ProjectIdentity = {
    root,
    isTinyTapeout: false,
    source: "none",
    candidates: [],
    notes: [],
  };
  const info = infoFacts(root);
  const wf = workflowFacts(root);
  const manifest = readManifest(root);

  if (wf.pdks.length > 1) {
    identity.notes.push(`The workflows name more than one PDK: ${wf.pdks.join(", ")}.`);
  }
  if (wf.refs.length === 1) identity.shuttle = wf.refs[0] as string;
  else if (wf.refs.length > 1) {
    identity.notes.push(
      `The workflows use more than one tt-gds-action ref: ${wf.refs.join(", ")}.`,
    );
  }
  const workflowPdk = wf.pdks.length === 1 ? wf.pdks[0] : undefined;
  const workflowKind = wf.actions.includes("custom_gds")
    ? "analog"
    : wf.actions.includes("")
      ? "digital"
      : undefined;

  if (manifest && "error" in manifest) {
    identity.notes.push(`${manifest.error}. Falling back to the project's files.`);
  }
  const usable = manifest && !("error" in manifest) ? manifest : undefined;
  if (usable) {
    const manifest = usable;
    identity.isTinyTapeout = true;
    identity.source = "project.json";
    identity.manifest = manifest;
    if (manifest.shuttleChoiceProblem) identity.notes.push(`${manifest.shuttleChoiceProblem}.`);
    const template = templates.find((t) => t.id === manifest.template);
    if (template) {
      identity.template = template;
      identity.kind = template.kind;
    } else {
      identity.notes.push(
        `${PROJECT_FILE} names template "${manifest.template}", which this TapeLoop does not know.`,
      );
    }
    identity.pdk = workflowPdk ?? manifest.pdk;
    if (workflowPdk && workflowPdk !== manifest.pdk) {
      identity.notes.push(
        `gds.yaml builds for ${workflowPdk}, but the project was created for ${manifest.pdk}.`,
      );
    }
  } else if (info.project) {
    identity.isTinyTapeout = true;
    identity.source = "inferred";
    identity.kind = workflowKind ?? (info.language === "Analog" ? "analog" : "digital");
    if (workflowPdk) identity.pdk = workflowPdk;
    if (info.language === "Wokwi") {
      identity.notes.push("This is a Wokwi project, which is not one of TapeLoop's templates.");
    } else {
      inferTemplate(identity, templates);
    }
  } else {
    identity.notes.push(
      info.exists
        ? "info.yaml has no project section, so this is not a Tiny Tapeout project."
        : "No info.yaml here or above, so this is not a Tiny Tapeout project.",
    );
    return identity;
  }

  const t = identity.template;
  if (t) {
    if (identity.pdk && identity.pdk !== t.pin.pdk) {
      identity.notes.push(
        `The project builds for ${identity.pdk}; TapeLoop supports the ${t.id} template with ${t.pin.pdk} only.`,
      );
    }
    if (identity.shuttle && identity.shuttle !== t.pin.shuttle) {
      identity.notes.push(
        `The workflows target ${identity.shuttle}; TapeLoop's pin for ${t.id} is ${t.pin.shuttle}. TapeLoop does not migrate projects; moving to a newer template is your choice.`,
      );
    }
    if (identity.manifest && identity.manifest.createdFrom.commit !== t.pin.commit) {
      identity.notes.push(
        `The project was created from ${t.githubRepo} at ${identity.manifest.createdFrom.commit.slice(0, 12)}; TapeLoop now pins ${t.pin.commit.slice(0, 12)}.`,
      );
    }
  }
  return identity;
}

function inferTemplate(identity: ProjectIdentity, templates: readonly Template[]): void {
  const byKind = templates.filter((t) => t.kind === identity.kind);
  let fits = byKind;
  if (identity.pdk) {
    const pdk = identity.pdk;
    fits = byKind.filter((t) => pdk.startsWith(t.pdkFamily));
  } else if (identity.shuttle) {
    // An unknown series ("tt06") says nothing about the template, so it narrows nothing.
    const series = shuttleSeries(identity.shuttle);
    const bySeries = byKind.filter((t) => shuttleSeries(t.pin.shuttle) === series);
    if (bySeries.length > 0) fits = bySeries;
  }
  if (fits.length === 1) {
    identity.template = fits[0] as Template;
    return;
  }
  identity.candidates = fits.map((t) => t.id);
  identity.notes.push(
    fits.length === 0
      ? `No TapeLoop template matches a ${identity.kind} project${identity.pdk ? ` for ${identity.pdk}` : ""}.`
      : `Could not tell which template this project came from: ${identity.candidates.join(", ")}. The workflows name no PDK.`,
  );
}
