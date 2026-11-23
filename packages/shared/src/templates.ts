/**
 * The template registry is data (data/templates.json). Adding a template is a data-only change.
 * PDK names, tile sizes and versions are not stored here: they come from the pinned template.
 */
export type TemplateFlow = "digital" | "analog";

export interface TemplateEntry {
  id: string;
  title: string;
  repository: string;
  flow: TemplateFlow;
}

const ID = /^[a-z][a-z0-9-]*$/;
const GITHUB_REPO = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export function parseTemplateRegistry(json: unknown): TemplateEntry[] {
  if (!Array.isArray(json)) throw new Error("template registry must be a JSON array");
  const seen = new Set<string>();
  return json.map((raw, index) => {
    const where = `templates[${index}]`;
    if (typeof raw !== "object" || raw === null) throw new Error(`${where} must be an object`);
    const entry = raw as Record<string, unknown>;
    const { id, title, repository, flow } = entry;
    if (typeof id !== "string" || !ID.test(id)) throw new Error(`${where}.id is invalid`);
    if (seen.has(id)) throw new Error(`${where}.id "${id}" is duplicated`);
    seen.add(id);
    if (typeof title !== "string" || title === "") throw new Error(`${where}.title is required`);
    if (typeof repository !== "string" || !GITHUB_REPO.test(repository)) {
      throw new Error(`${where}.repository must be a https://github.com/<owner>/<repo> URL`);
    }
    if (flow !== "digital" && flow !== "analog") {
      throw new Error(`${where}.flow must be "digital" or "analog"`);
    }
    return { id, title, repository, flow };
  });
}
