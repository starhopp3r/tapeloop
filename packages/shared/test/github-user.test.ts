// The GitHub username for the suggested top module (ADR 0002, Amendments, 2026-11-26): four
// sources in order, the first answer wins, one network request per process, every command with a
// timeout, and no answer when nothing gives one.
import { afterEach, describe, expect, it } from "vitest";
import {
  findGithubUser,
  githubUserWithin,
  LOCAL_TIMEOUT_MS,
  NETWORK_TIMEOUT_MS,
  noreplyLogin,
  remoteOwner,
  resetGithubUserMemo,
  sessionGhApiLogin,
  topModuleHint,
} from "../src/project/github-user.ts";
import type { Runner, RunResult } from "../src/project/run.ts";

interface Fake {
  ghConfig?: string | undefined;
  ghApi?: string | undefined;
  githubUser?: string | undefined;
  remotes?: string | undefined;
  email?: string | undefined;
  /** Commands that take longer than their timeout. */
  slow?: string[];
  /** Commands that are not installed. */
  missing?: string[];
}

/** A runner answering like gh and git would; records each call with its timeout. */
function fakeRunner(fake: Fake) {
  const calls: { cmd: string; timeoutMs: number | undefined }[] = [];
  const run: Runner = async (command, args, options) => {
    const cmd = `${command} ${args.join(" ")}`;
    calls.push({ cmd, timeoutMs: options.timeoutMs });
    const ok = (stdout: string | undefined): RunResult =>
      stdout === undefined ? { code: 1, stdout: "", stderr: "" } : { code: 0, stdout, stderr: "" };
    if (fake.missing?.includes(command)) return { code: 127, stdout: "", stderr: "not found" };
    if (fake.slow?.some((s) => cmd.startsWith(s)))
      return { code: 124, stdout: "", stderr: `${command}: timed out` };
    if (cmd === "gh config get user -h github.com") return ok(fake.ghConfig);
    if (cmd === "gh api user --jq .login") return ok(fake.ghApi);
    if (cmd === "git config --get github.user") return ok(fake.githubUser);
    if (cmd.startsWith("git config --get-regexp")) return ok(fake.remotes);
    if (cmd === "git config --get user.email") return ok(fake.email);
    throw new Error(`unexpected command ${cmd}`);
  };
  return { run, calls };
}

const ALL: Fake = {
  ghConfig: "from-gh",
  githubUser: "from-config",
  remotes: "remote.origin.url https://github.com/from-remote/chip.git",
  email: "12345+from-noreply@users.noreply.github.com",
};

const lookup = (fake: Fake) => {
  const { run, calls } = fakeRunner(fake);
  const api = { count: 0 };
  const ghApiLogin = async () => {
    api.count++;
    const r = await run("gh", ["api", "user", "--jq", ".login"], { cwd: "/work" });
    return r.code === 0 ? r.stdout.trim() : undefined;
  };
  return { result: findGithubUser({ cwd: "/work", run, ghApiLogin }), calls, api };
};

afterEach(() => resetGithubUserMemo());

describe("findGithubUser", () => {
  it("takes gh's logged-in account first, from its own configuration, without the network", async () => {
    const { result, api } = lookup(ALL);
    expect(await result).toEqual({ login: "from-gh", source: "gh" });
    expect(api.count).toBe(0);
  });

  it("asks gh's API only when its configuration names no account", async () => {
    const { result, api } = lookup({ ...ALL, ghConfig: undefined, ghApi: "from-api" });
    expect(await result).toEqual({ login: "from-api", source: "gh" });
    expect(api.count).toBe(1);
  });

  it("then git's github.user", async () => {
    const { result } = lookup({ ...ALL, ghConfig: undefined });
    expect(await result).toEqual({ login: "from-config", source: "git-config" });
  });

  it("then the owner of the repository's GitHub remote, origin first", async () => {
    const { result } = lookup({
      ...ALL,
      ghConfig: undefined,
      githubUser: undefined,
      remotes: [
        "remote.upstream.url git@github.com:TinyTapeout/ttsky-verilog-template.git",
        "remote.origin.url git@github.com:Star-Hopp3r/smol-gpu.git",
      ].join("\n"),
    });
    expect(await result).toEqual({ login: "Star-Hopp3r", source: "remote" });
  });

  it("skips remotes on other hosts", async () => {
    const { result } = lookup({
      ...ALL,
      ghConfig: undefined,
      githubUser: undefined,
      remotes: "remote.origin.url https://gitlab.com/someone/chip.git",
    });
    expect(await result).toEqual({ login: "from-noreply", source: "noreply" });
  });

  it("last, the username in a GitHub noreply address", async () => {
    const { result } = lookup({ email: "from-noreply@users.noreply.github.com" });
    expect(await result).toEqual({ login: "from-noreply", source: "noreply" });
  });

  it("answers nothing when no source does", async () => {
    const { result, calls } = lookup({ email: "someone@example.com" });
    expect(await result).toBeUndefined();
    // Every source was tried, in order.
    expect(calls.map((c) => c.cmd)).toEqual([
      "gh config get user -h github.com",
      "gh api user --jq .login",
      "git config --get github.user",
      "git config --get-regexp ^remote\\..*\\.url$",
      "git config --get user.email",
    ]);
  });

  it("goes on without gh or git installed", async () => {
    expect(await lookup({ ...ALL, missing: ["gh"] }).result).toEqual({
      login: "from-config",
      source: "git-config",
    });
    expect(await lookup({ ...ALL, missing: ["gh", "git"] }).result).toBeUndefined();
  });

  it("gives every command a timeout, and goes on past one that runs out", async () => {
    const { result, calls } = lookup({ ...ALL, slow: ["gh "] });
    expect(await result).toEqual({ login: "from-config", source: "git-config" });
    for (const c of calls.filter((c) => !c.cmd.startsWith("gh api")))
      expect(c.timeoutMs).toBe(LOCAL_TIMEOUT_MS);
  });

  it("goes on when a source throws", async () => {
    const run: Runner = async (command) => {
      if (command === "gh") throw new Error("boom");
      return { code: 0, stdout: "from-config", stderr: "" };
    };
    expect(
      await findGithubUser({ cwd: "/", run, ghApiLogin: () => Promise.reject(new Error("x")) }),
    ).toEqual({ login: "from-config", source: "git-config" });
  });

  it("ignores answers that are not GitHub usernames", async () => {
    const { result } = lookup({ ghConfig: "not a login", githubUser: "-bad-", email: "x@y.z" });
    expect(await result).toBeUndefined();
  });
});

describe("the network request", () => {
  it("is made at most once per process, with a short timeout", async () => {
    const { run, calls } = fakeRunner({ ghApi: "octocat" });
    expect(await sessionGhApiLogin(run, "/work")).toBe("octocat");
    expect(await sessionGhApiLogin(run, "/work")).toBe("octocat");
    expect(await findGithubUser({ cwd: "/a", run })).toEqual({ login: "octocat", source: "gh" });
    expect(await findGithubUser({ cwd: "/b", run })).toEqual({ login: "octocat", source: "gh" });
    const api = calls.filter((c) => c.cmd.startsWith("gh api"));
    expect(api).toHaveLength(1);
    expect(api[0]?.timeoutMs).toBe(NETWORK_TIMEOUT_MS);
  });

  it("is not asked again after it failed", async () => {
    const { run, calls } = fakeRunner({ slow: ["gh api"] });
    expect(await sessionGhApiLogin(run, "/work")).toBeUndefined();
    expect(await sessionGhApiLogin(run, "/work")).toBeUndefined();
    expect(calls.filter((c) => c.cmd.startsWith("gh api"))).toHaveLength(1);
  });
});

describe("githubUserWithin", () => {
  it("gives the answer when it comes in time, and nothing when it does not", async () => {
    const user = { login: "octocat", source: "gh" as const };
    expect(await githubUserWithin(Promise.resolve(user), 1000)).toEqual(user);
    const never = new Promise<undefined>(() => {});
    const t = Date.now();
    expect(await githubUserWithin(never, 50)).toBeUndefined();
    expect(Date.now() - t).toBeLessThan(1000);
    expect(await githubUserWithin(Promise.reject(new Error("x")), 1000)).toBeUndefined();
  });
});

describe("parsing", () => {
  it("reads the owner of https, ssh and scp-like GitHub remotes", () => {
    expect(remoteOwner("https://github.com/Star-Hopp3r/smol-gpu.git")).toBe("Star-Hopp3r");
    expect(remoteOwner("https://user@github.com/octocat/chip")).toBe("octocat");
    expect(remoteOwner("git@github.com:octocat/chip.git")).toBe("octocat");
    expect(remoteOwner("ssh://git@github.com/octocat/chip.git")).toBe("octocat");
    expect(remoteOwner("https://gitlab.com/octocat/chip.git")).toBeUndefined();
    expect(remoteOwner("https://github.com.evil.example/octocat/chip.git")).toBeUndefined();
  });

  it("reads both forms of GitHub noreply address", () => {
    expect(noreplyLogin("12345+Star-Hopp3r@users.noreply.github.com")).toBe("Star-Hopp3r");
    expect(noreplyLogin("octocat@users.noreply.github.com")).toBe("octocat");
    expect(noreplyLogin("octocat@example.com")).toBeUndefined();
  });

  it("says where a suggestion came from, or how to make the name unique", () => {
    expect(topModuleHint({ login: "x", source: "gh" })).toBe(
      "Built from your GitHub username (gh login) and the project title.",
    );
    expect(topModuleHint({ login: "x", source: "noreply" })).toContain("(noreply email)");
    expect(topModuleHint(undefined)).toBe(
      "Starts with tt_um_; adding your GitHub username keeps the name unique.",
    );
  });
});
