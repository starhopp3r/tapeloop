/**
 * Naming rules for a new project. Sources (docs/templates.md, "Top module naming"):
 * - "The top level module name must start with 'tt_um_', and it must be unique on the shuttle"
 *   (https://tinytapeout.com/specs/analog/). Every template's info.yaml says the same, and
 *   tt-support-tools' project_info.py rejects names without the prefix.
 * - https://tinytapeout.com/hdl/important/ recommends including your GitHub username.
 * - tt-support-tools finds the top module with the pattern `module\s+(\w+)` and names the GDS,
 *   LEF and netlist files after it, so the name must be letters, digits and underscores.
 */
export const TOP_MODULE_PREFIX = "tt_um_";
const BODY = /^[A-Za-z0-9_]+$/;

/** Returns the problems with a top module name. An empty list means the name is valid. */
export function topModuleProblems(name: string, placeholder?: string): string[] {
  if (name === "") return ["Enter a top module name."];
  const problems: string[] = [];
  if (!name.startsWith(TOP_MODULE_PREFIX)) {
    problems.push(`The top module name must start with "${TOP_MODULE_PREFIX}".`);
  } else if (name.length === TOP_MODULE_PREFIX.length) {
    problems.push(`Add a name after "${TOP_MODULE_PREFIX}", for example your GitHub username.`);
  }
  if (!BODY.test(name)) {
    problems.push("Use only letters, digits and underscores (no spaces, hyphens or dots).");
  }
  if (placeholder !== undefined && name === placeholder) {
    problems.push(
      `"${placeholder}" is the template's own name. The name must be unique on the shuttle, so include your GitHub username.`,
    );
  }
  return problems;
}

function words(text: string): string[] {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w !== "");
}

/**
 * One part of a suggested top module name as an identifier: lower case, accents dropped (é → e),
 * every run of other characters that is not an ASCII letter or digit one underscore, none at the
 * ends. "Star-Hopp3r" → "star_hopp3r", "Smol GPU" → "smol_gpu".
 */
export function identifierPart(text: string): string {
  return words(text).join("_");
}

/**
 * The longest top module name TapeLoop suggests. No source gives a limit (docs/templates.md, "Top
 * module naming"), so there is none; suggestTopModule takes one for when a source does.
 */
export const TOP_MODULE_MAX_LENGTH: number | undefined = undefined;

/**
 * The suggested top module name: tt_um_, the GitHub username, then the project title, each as an
 * identifierPart. "Star-Hopp3r" and "Smol GPU" → "tt_um_star_hopp3r_smol_gpu"; without a username
 * "tt_um_smol_gpu". Over `maxLength`, the title's part is shortened first, then the username's.
 */
export function suggestTopModule(
  title: string,
  username?: string,
  maxLength: number | undefined = TOP_MODULE_MAX_LENGTH,
): string {
  let user = username ? identifierPart(username) : "";
  let project = identifierPart(title);
  if (!user && !project) project = "project";
  const join = () => TOP_MODULE_PREFIX + [user, project].filter((p) => p !== "").join("_");
  if (maxLength !== undefined) {
    const cut = (part: string, room: number) => part.slice(0, Math.max(0, room)).replace(/_+$/, "");
    if (join().length > maxLength) {
      const room = maxLength - TOP_MODULE_PREFIX.length - (user ? user.length + 1 : 0);
      project = cut(project, room);
    }
    if (join().length > maxLength) user = cut(user, maxLength - TOP_MODULE_PREFIX.length);
  }
  return join();
}

/** A suggested directory or repository name from the project title, e.g. "My Adder" -> "my-adder". */
export function suggestDirName(title: string): string {
  const parts = words(title);
  return parts.length > 0 ? parts.join("-") : "tt-project";
}

/**
 * Problems with a one-line info.yaml text field (title, author). tt-support-tools rejects empty
 * values; TapeLoop also keeps them on one line so info.yaml stays a simple quoted scalar.
 */
export function textFieldProblems(label: string, value: string): string[] {
  if (value.trim() === "") return [`${label} cannot be empty.`];
  // biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting control characters is the point.
  if (/[\u0000-\u001f\u007f]/.test(value)) return [`${label} must be a single line of text.`];
  return [];
}

/** GitHub repository name, optionally with an owner: "name" or "owner/name". */
const GITHUB_NAME = /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/)?[A-Za-z0-9_.-]{1,100}$/;

export function githubRepoProblems(repo: string): string[] {
  const name = repo.slice(repo.indexOf("/") + 1);
  if (!GITHUB_NAME.test(repo) || name === "." || name === "..") {
    return ['Use a GitHub repository name like "my-chip" or "owner/my-chip".'];
  }
  return [];
}
