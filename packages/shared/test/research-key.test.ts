// The Firecrawl key's own file (ADR 0014, Amendments, 2026-11-29): where it is read from, how it is
// written, how a key in tapeloop.json moves there, and the environment key kept in memory. Every
// test uses a throwaway home directory, never the user's.
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  envKey,
  KEY_FILE_NAME,
  keyFileExposure,
  keyFilePath,
  keyMigrationMessage,
  migrateLegacyKey,
  PI_PROJECT_CONFIG_NAMES,
  readKeyFile,
  resetEnvKey,
  resolveKey,
  SECRETS_DIR_NAME,
  type ServiceDeps,
  secretsDir,
  TAPELOOP_HOME_ENTRIES,
  takeEnvKey,
  tapeloopSettingsPath,
  webRead,
  writeKey,
} from "../src/index.ts";
import { tempDir } from "./helpers.ts";

const KEY = "fc-TESTKEY0000aaaabbbbccccdddd";
const OTHER = "fc-OTHERKEY111122223333444455";

let t: ReturnType<typeof tempDir>;
let home: string;
beforeEach(() => {
  t = tempDir("tapeloop-key-");
  home = join(t.path, "home");
  mkdirSync(join(home, ".tapeloop"), { recursive: true });
  expect(home).not.toBe(homedir());
});
afterEach(() => {
  resetEnvKey();
  t.cleanup();
});

describe("the key file", () => {
  it("is ~/.tapeloop/secrets/firecrawl-api-key, a name Pi does not read in a config directory", () => {
    expect(secretsDir(home)).toBe(join(home, ".tapeloop", "secrets"));
    expect(keyFilePath(home)).toBe(join(home, ".tapeloop", "secrets", "firecrawl-api-key"));
    expect(TAPELOOP_HOME_ENTRIES).toContain(SECRETS_DIR_NAME);
    expect(PI_PROJECT_CONFIG_NAMES).not.toContain(SECRETS_DIR_NAME);
    // No extension: nothing takes it for a document type (Keynote's is .key).
    expect(KEY_FILE_NAME).not.toContain(".");
  });

  it("is written 0600 in a 0700 directory, narrowing a wider directory, and removed", () => {
    mkdirSync(secretsDir(home), { mode: 0o755 });
    chmodSync(secretsDir(home), 0o755);
    writeKey(KEY, home);
    expect(readFileSync(keyFilePath(home), "utf8")).toBe(`${KEY}\n`);
    if (process.platform !== "win32") {
      expect(statSync(keyFilePath(home)).mode & 0o777).toBe(0o600);
      expect(statSync(secretsDir(home)).mode & 0o777).toBe(0o700);
    }
    expect(keyFileExposure(home)).toBeUndefined();
    writeKey(OTHER, home);
    expect(readKeyFile(home)).toBe(OTHER);
    writeKey(undefined, home);
    expect(readKeyFile(home)).toBeUndefined();
  });

  it.skipIf(process.platform === "win32")(
    "names the chmod that fixes a file or directory readable by others",
    () => {
      writeKey(KEY, home);
      chmodSync(keyFilePath(home), 0o644);
      chmodSync(secretsDir(home), 0o755);
      const said = keyFileExposure(home) ?? "";
      expect(said).toContain(`chmod 700 ${secretsDir(home)}`);
      expect(said).toContain(`chmod 600 ${keyFilePath(home)}`);
      expect(said).not.toContain(KEY);
    },
  );
});

describe("resolveKey", () => {
  it("takes FIRECRAWL_API_KEY first, then the key file, then a key still in tapeloop.json", () => {
    expect(resolveKey({}, home)).toBeUndefined();
    writeFileSync(tapeloopSettingsPath(home), JSON.stringify({ firecrawl: { apiKey: OTHER } }));
    expect(resolveKey({}, home)).toEqual({ key: OTHER, source: "settings" });
    writeKey(KEY, home);
    expect(resolveKey({}, home)).toEqual({ key: KEY, source: "file" });
    expect(resolveKey({ FIRECRAWL_API_KEY: ` ${OTHER} ` }, home)).toEqual({
      key: OTHER,
      source: "env",
    });
  });

  it("uses the key the launcher took out of the environment, which is then gone from it", () => {
    const env: Record<string, string | undefined> = { FIRECRAWL_API_KEY: KEY, PATH: "/bin" };
    takeEnvKey(env);
    expect(env).toEqual({ PATH: "/bin" });
    expect(envKey()).toBe(KEY);
    expect(resolveKey({}, home)).toEqual({ key: KEY, source: "env" });
    resetEnvKey();
    expect(resolveKey({}, home)).toBeUndefined();
  });
});

describe("migrateLegacyKey", () => {
  const settings = () => tapeloopSettingsPath(home);

  it("does nothing without a settings file, without a key in it, or when it is not JSON", () => {
    expect(migrateLegacyKey(home)).toEqual({ status: "none" });
    writeFileSync(settings(), JSON.stringify({ ui: { exit: "keep" } }));
    expect(migrateLegacyKey(home)).toEqual({ status: "none" });
    writeFileSync(settings(), "{ not json");
    expect(migrateLegacyKey(home)).toEqual({ status: "none" });
    expect(readFileSync(settings(), "utf8")).toBe("{ not json");
  });

  it("moves the key to the key file and removes it from tapeloop.json, keeping every other setting and the file's mode", () => {
    const before = {
      telemetry: true,
      ui: { exit: "keep", corners: "square" },
      firecrawl: { apiKey: KEY, note: "kept" },
      research: { creditCap: 20 },
      subagents: { maxConcurrent: 3 },
    };
    writeFileSync(settings(), JSON.stringify(before), { mode: 0o640 });
    chmodSync(settings(), 0o640);
    const m = migrateLegacyKey(home);
    expect(m).toEqual({ status: "moved", from: settings(), to: keyFilePath(home) });
    expect(readKeyFile(home)).toBe(KEY);
    if (process.platform !== "win32") expect(statSync(keyFilePath(home)).mode & 0o777).toBe(0o600);
    const after = JSON.parse(readFileSync(settings(), "utf8"));
    expect(after).toEqual({ ...before, firecrawl: { note: "kept" } });
    expect(Object.keys(after)).toEqual(Object.keys(before));
    if (process.platform !== "win32") expect(statSync(settings()).mode & 0o777).toBe(0o640);
    expect(readFileSync(settings(), "utf8")).not.toContain(KEY);
    const said = keyMigrationMessage(m) ?? "";
    expect(said).toContain("moved the Firecrawl key");
    expect(said).not.toContain(KEY);
    // Done once: the next start finds nothing to move.
    expect(migrateLegacyKey(home)).toEqual({ status: "none" });
  });

  it("drops an emptied firecrawl object", () => {
    writeFileSync(settings(), JSON.stringify({ firecrawl: { apiKey: KEY } }), { mode: 0o600 });
    migrateLegacyKey(home);
    expect(JSON.parse(readFileSync(settings(), "utf8"))).toEqual({});
  });

  it("keeps a key file that already holds a key, and removes the copy in tapeloop.json", () => {
    writeKey(KEY, home);
    writeFileSync(settings(), JSON.stringify({ firecrawl: { apiKey: OTHER } }), { mode: 0o600 });
    expect(migrateLegacyKey(home).status).toBe("removed");
    expect(readKeyFile(home)).toBe(KEY);
    expect(readFileSync(settings(), "utf8")).not.toContain(OTHER);
  });

  it("replaces the target of a symbolically linked tapeloop.json and keeps the link", () => {
    const real = join(t.path, "dotfiles-tapeloop.json");
    writeFileSync(real, JSON.stringify({ ui: { exit: "keep" }, firecrawl: { apiKey: KEY } }), {
      mode: 0o600,
    });
    symlinkSync(real, settings());
    expect(migrateLegacyKey(home).status).toBe("moved");
    expect(lstatSync(settings()).isSymbolicLink()).toBe(true);
    expect(readlinkSync(settings())).toBe(real);
    expect(JSON.parse(readFileSync(real, "utf8"))).toEqual({ ui: { exit: "keep" } });
    expect(readKeyFile(home)).toBe(KEY);
  });

  it("leaves the key where it was and says why when the key file cannot be written", () => {
    writeFileSync(settings(), JSON.stringify({ firecrawl: { apiKey: KEY } }), { mode: 0o600 });
    // A file where the directory should be: mkdir fails.
    writeFileSync(secretsDir(home), "");
    const m = migrateLegacyKey(home);
    expect(m.status).toBe("failed");
    expect(JSON.stringify(m)).not.toContain(KEY);
    expect(JSON.parse(readFileSync(settings(), "utf8"))).toEqual({ firecrawl: { apiKey: KEY } });
    expect(resolveKey({}, home)).toEqual({ key: KEY, source: "settings" });
    expect(keyMigrationMessage(m)).toContain("could not move");
  });
});

describe("tt_web_read and the key file", () => {
  it("refuses the key file and its directory however they are named, before reading anything", async () => {
    writeKey(KEY, home);
    const d = { cwd: join(home, "project"), home } as unknown as ServiceDeps;
    for (const target of [
      keyFilePath(home),
      `file://${keyFilePath(home)}`,
      "~/.tapeloop/secrets/firecrawl-api-key",
      "../.tapeloop/secrets/firecrawl-api-key",
      "~/.TapeLoop/Secrets/FIRECRAWL-API-KEY",
      secretsDir(home),
    ]) {
      const out = await webRead(d, { target });
      expect(out, target).toContain("Not read");
      expect(out, target).toContain("key file");
      expect(out, target).not.toContain(KEY);
    }
  });
});
