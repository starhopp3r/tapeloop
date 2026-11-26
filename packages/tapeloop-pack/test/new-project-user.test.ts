// The suggested top module outside the TUI form (ADR 0002, Amendments, 2026-11-26): the RPC
// wizard suggests it with the GitHub username found so far, and print and JSON modes, which need
// --top-module, name it in their error.
import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { type GithubUser, loadTemplates } from "@tapeloop/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { handleNewProject, USER_WAIT_MS } from "../extensions/core/new-project.ts";

const templates = loadTemplates();
const USER: GithubUser = { login: "Star-Hopp3r", source: "noreply" };

function printCtx(mode: "print" | "json") {
  return {
    mode,
    hasUI: false,
    cwd: "/nowhere",
    shutdown: () => {},
  } as unknown as ExtensionCommandContext;
}

/** stderr, where print and JSON modes report. */
function captureStderr() {
  const lines: string[] = [];
  const spy = vi.spyOn(process.stderr, "write").mockImplementation(((
    chunk: string,
    cb?: () => void,
  ) => {
    lines.push(String(chunk));
    cb?.();
    return true;
  }) as typeof process.stderr.write);
  return { text: () => lines.join(""), restore: () => spy.mockRestore() };
}

afterEach(() => vi.restoreAllMocks());

describe("/new-project in print and JSON modes", () => {
  for (const mode of ["print", "json"] as const) {
    it(`names the suggested top module in the error (${mode})`, async () => {
      const err = captureStderr();
      const lookups: string[] = [];
      await handleNewProject('--template sky --title "Smol GPU"', printCtx(mode), {
        templates,
        githubUser: async (cwd) => {
          lookups.push(cwd);
          return USER;
        },
      });
      err.restore();
      expect(err.text()).toContain(
        `/new-project cannot ask questions in ${mode} mode. Missing --author, --description, --top-module, --pins. Suggested: --top-module tt_um_star_hopp3r_smol_gpu`,
      );
      expect(lookups).toEqual(["/nowhere"]);
    });
  }

  it("suggests the title alone when no username is found, and does not look when it needs no name", async () => {
    let err = captureStderr();
    await handleNewProject('--template sky --title "Smol GPU"', printCtx("print"), {
      templates,
      githubUser: async () => undefined,
    });
    err.restore();
    expect(err.text()).toContain("Suggested: --top-module tt_um_smol_gpu");

    err = captureStderr();
    let looked = false;
    await handleNewProject("--template sky --top-module tt_um_x", printCtx("print"), {
      templates,
      githubUser: async () => {
        looked = true;
        return USER;
      },
    });
    err.restore();
    expect(looked).toBe(false);
    expect(err.text()).not.toContain("Suggested");
  });

  it("goes without the username when the lookup is slow", async () => {
    vi.useFakeTimers();
    try {
      const err = captureStderr();
      const done = handleNewProject('--template sky --title "Smol GPU"', printCtx("json"), {
        templates,
        githubUser: () => new Promise(() => {}),
      });
      await vi.advanceTimersByTimeAsync(USER_WAIT_MS + 10);
      await done;
      err.restore();
      expect(err.text()).toContain("Suggested: --top-module tt_um_smol_gpu");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("/new-project's RPC wizard", () => {
  /** An RPC context that answers every question up to the top module, then cancels there. */
  function rpcCtx() {
    const inputs: { title: string; placeholder: string | undefined }[] = [];
    const answers = ["Smol GPU", "Octo Cat", "A GPU"];
    const ui = {
      notify: () => {},
      setStatus: () => {},
      select: async (_title: string, options: string[]) => options[0],
      input: async (title: string, placeholder?: string) => {
        inputs.push({ title, placeholder });
        return answers.shift();
      },
      confirm: async () => false,
    };
    const ctx = { mode: "rpc", hasUI: true, cwd: "/nowhere", ui, shutdown: () => {} };
    return { ctx: ctx as unknown as ExtensionCommandContext, inputs };
  }

  it("suggests the name with the username when the lookup has answered", async () => {
    const r = rpcCtx();
    await handleNewProject("--template sky", r.ctx, { templates, githubUser: async () => USER });
    const top = r.inputs[3];
    expect(top?.title).toBe(
      "Top module name. Built from your GitHub username (noreply email) and the project title.",
    );
    expect(top?.placeholder).toBe("tt_um_star_hopp3r_smol_gpu");
  });

  it("never waits for the lookup: without an answer yet, the title alone", async () => {
    const r = rpcCtx();
    await handleNewProject("--template sky", r.ctx, {
      templates,
      githubUser: () => new Promise(() => {}),
    });
    expect(r.inputs[3]?.placeholder).toBe("tt_um_smol_gpu");
    expect(r.inputs[3]?.title).toContain("adding your GitHub username keeps the name unique");
  });
});
