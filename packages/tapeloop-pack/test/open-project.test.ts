// Opening a created project in the same TUI (ADR 0002 and ADR 0006, Amendments, 2026-11-26): the
// session file it switches to, the trust answer, the session directory, and what is said when it
// fails. The switch itself is tested in a terminal (packages/cli/test/launcher/open-project.test.ts).
import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { loadTemplates, ProjectForm, parseNewArgs } from "@tapeloop/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tempDir } from "../../shared/test/helpers.ts";
import {
  ancestorNeedsTrust,
  customSessionDir,
  hasConversation,
  markCreated,
  openFailureNote,
  prepareProjectSession,
  registerOpenProject,
  resumeCommand,
  trustAnswer,
} from "../extensions/core/open-project.ts";
import { hostedOverlay } from "../extensions/ui/panel-host.ts";
import { creationCover, formRect, formSizing } from "../extensions/ui/project-form.ts";
import { loadTheme } from "../extensions/ui/themes.ts";

let tmp: ReturnType<typeof tempDir>;
let agentDir: string;
const savedAgentDir = process.env.PI_CODING_AGENT_DIR;
beforeAll(() => {
  tmp = tempDir("tapeloop-open-");
  agentDir = join(tmp.path, "agent");
  // Pi's default session directory lives under the agent directory: keep it in the test's folder.
  process.env.PI_CODING_AGENT_DIR = agentDir;
});
afterAll(() => {
  if (savedAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = savedAgentDir;
  tmp.cleanup();
});

/** A command context with only the session manager these functions read. */
function ctxWith(sm: {
  sessionDir?: string;
  id?: string;
  entries?: unknown[];
}): Pick<ExtensionCommandContext, "sessionManager"> {
  return {
    sessionManager: {
      getSessionDir: () => sm.sessionDir ?? "",
      getSessionId: () => sm.id ?? "abc",
      getEntries: () => sm.entries ?? [],
    },
  } as unknown as Pick<ExtensionCommandContext, "sessionManager">;
}

describe("the project's session file", () => {
  it("records the project as its working directory, in Pi's default folder for it", () => {
    const project = join(tmp.path, "adder");
    mkdirSync(project);
    const file = prepareProjectSession(project, ctxWith({}));
    expect(file.startsWith(join(agentDir, "sessions"))).toBe(true);
    const lines = readFileSync(file, "utf8").trim().split("\n");
    expect(lines).toHaveLength(1);
    const header = JSON.parse(lines[0] as string);
    expect(header.type).toBe("session");
    expect(header.cwd).toBe(project);
  });

  it("goes where the current session's are when that is a configured directory", () => {
    const custom = join(tmp.path, "my-sessions");
    const project = join(tmp.path, "counter");
    mkdirSync(project);
    const file = prepareProjectSession(project, ctxWith({ sessionDir: custom }));
    expect(dirname(file)).toBe(custom);
  });

  it("tells Pi's default session folders from a configured directory", () => {
    expect(customSessionDir("")).toBeUndefined();
    expect(customSessionDir(join(agentDir, "sessions", "--Users-x-work--"))).toBeUndefined();
    expect(customSessionDir("/elsewhere/sessions")).toBe("/elsewhere/sessions");
  });

  it("removes the first empty session file even after a second project session is prepared", async () => {
    const firstProj = join(tmp.path, "proj-a");
    const secondProj = join(tmp.path, "proj-b");
    mkdirSync(firstProj);
    mkdirSync(secondProj);
    const s1 = prepareProjectSession(firstProj, ctxWith({}));
    const s2 = prepareProjectSession(secondProj, ctxWith({}));
    let shutdown: ((ev: unknown, ctx: unknown) => Promise<void>) | undefined;
    const pi = {
      on(ev: string, fn: (ev: unknown, ctx: unknown) => Promise<void>) {
        if (ev === "session_shutdown") shutdown = fn;
      },
    } as unknown as ExtensionAPI;
    registerOpenProject(pi);
    await shutdown?.(
      {},
      {
        sessionManager: {
          getSessionFile: () => s1,
          getEntries: () => [],
        },
      },
    );
    expect(existsSync(s1)).toBe(false);
    expect(existsSync(s2)).toBe(true);
  });
});

describe("trust", () => {
  it("answers yes only for a directory TapeLoop created in this process", () => {
    const created = join(tmp.path, "made");
    const other = join(tmp.path, "found");
    mkdirSync(created);
    mkdirSync(other);
    markCreated(created);
    expect(trustAnswer(created)).toEqual({ trusted: "yes" });
    expect(trustAnswer(other)).toEqual({ trusted: "undecided" });
  });

  it("leaves the question to Pi when a folder above holds skills TapeLoop did not make", () => {
    const parent = join(tmp.path, "has-skills");
    mkdirSync(join(parent, ".agents", "skills"), { recursive: true });
    const project = join(parent, "chip");
    mkdirSync(project);
    markCreated(project);
    expect(ancestorNeedsTrust(project)).toBe(true);
    expect(trustAnswer(project)).toEqual({ trusted: "undecided" });
  });
});

describe("the conversation and what is said", () => {
  it("knows a session with a user or assistant message has a conversation", () => {
    const msg = (role: string) => ({ type: "message", message: { role } });
    expect(hasConversation(ctxWith({ entries: [] }))).toBe(false);
    expect(hasConversation(ctxWith({ entries: [{ type: "model_change" }] }))).toBe(false);
    expect(hasConversation(ctxWith({ entries: [msg("user")] }))).toBe(true);
    expect(hasConversation(ctxWith({ entries: [msg("assistant")] }))).toBe(true);
  });

  it("gives the command that resumes the conversation, with a configured session directory", () => {
    expect(
      resumeCommand(ctxWith({ sessionDir: join(agentDir, "sessions", "--x--"), id: "s1" })),
    ).toBe("tapeloop --session s1");
    expect(resumeCommand(ctxWith({ sessionDir: "/my sessions", id: "s1" }))).toBe(
      "tapeloop --session-dir '/my sessions' --session s1",
    );
  });

  it("says the project is intact before the command, when opening fails", () => {
    const note = openFailureNote("/home/u/chip");
    expect(note).toBe(
      "The project in /home/u/chip was created and is intact; TapeLoop could not open it in this session. To work on it: cd /home/u/chip && tapeloop\n",
    );
  });
});

describe("the creation cover", () => {
  it("draws the form's panel where pi-tui puts the form, and nothing else", () => {
    const form = new ProjectForm(loadTemplates(), parseNewArgs([]).args, {
      cwd: realpathSync(tmp.path),
    });
    for (const [cols, rows] of [
      [100, 40],
      [60, 30],
    ] as const) {
      const cover = creationCover(form, loadTheme("tapeloop-dark"), {
        rows: () => rows,
        caps: { color: "none", glyphs: "unicode" },
      });
      cover.setLines(["Fetching the template"]);
      // Shown as the host shows it: the form's box, centred on a blank screen (hostedOverlay).
      let shown: { render(w: number): string[] } | undefined;
      hostedOverlay(
        "creation-cover",
        formSizing(form),
        cover,
        {
          terminal: { columns: cols, rows },
          requestRender() {},
          showOverlay(c: unknown) {
            shown = c as typeof shown;
            return { hide() {} };
          },
        },
        loadTheme("tapeloop-dark"),
        { color: "none", glyphs: "unicode" },
      );
      const lines = shown?.render(cols) ?? [];
      expect(lines).toHaveLength(rows);
      const rect = formRect(form, cols, rows);
      const at = lines.findIndex((l) => l.includes("New project · creating"));
      // The heading sits one padding row into the panel, two columns in (one when narrow).
      expect(at).toBe(rect.row + 1);
      expect(lines[at]?.indexOf("New project")).toBeGreaterThanOrEqual(rect.col + 1);
      expect(lines.join("\n")).toContain("Fetching the template");
      for (let r = 0; r < rows; r++)
        if (r < rect.row || r >= rect.row + rect.height)
          expect(lines[r]?.trim(), `row ${r}`).toBe("");
    }
  });
});
