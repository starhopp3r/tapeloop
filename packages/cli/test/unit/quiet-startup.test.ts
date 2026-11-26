import { SettingsManager } from "@earendil-works/pi-coding-agent";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_QUIET_STARTUP,
  defaultQuietStartup,
  type QuietStartupReader,
} from "../../src/launch.ts";

describe("TapeLoop's default quietStartup", () => {
  const piDefault = SettingsManager.prototype.getQuietStartup;
  afterEach(() => {
    SettingsManager.prototype.getQuietStartup = piDefault;
  });

  it("is Pi's header-only startup unless the user's settings set quietStartup", () => {
    expect(DEFAULT_QUIET_STARTUP).toBe("header");
    expect(SettingsManager.inMemory({}).getQuietStartup()).toBe(false);
    defaultQuietStartup(SettingsManager.prototype);
    expect(SettingsManager.inMemory({}).getQuietStartup()).toBe("header");
    expect(SettingsManager.inMemory({ theme: "dark" }).getQuietStartup()).toBe("header");
    expect(SettingsManager.inMemory({ quietStartup: false }).getQuietStartup()).toBe(false);
    expect(SettingsManager.inMemory({ quietStartup: true }).getQuietStartup()).toBe(true);
    expect(SettingsManager.inMemory({ quietStartup: "header" }).getQuietStartup()).toBe("header");
  });

  it("follows a choice made in /settings during the session, and writes nothing itself", () => {
    defaultQuietStartup(SettingsManager.prototype);
    const settings = SettingsManager.inMemory({});
    expect(settings.getQuietStartup()).toBe("header");
    expect(settings.getGlobalSettings().quietStartup).toBeUndefined();
    settings.setQuietStartup(false);
    expect(settings.getQuietStartup()).toBe(false);
  });

  it("lets a project's Pi settings choose too", () => {
    let project: { quietStartup?: unknown } = { quietStartup: false };
    const reader: QuietStartupReader = {
      getQuietStartup: () => false,
      getGlobalSettings: () => ({}),
      getProjectSettings: () => project,
    };
    defaultQuietStartup(reader);
    expect(reader.getQuietStartup()).toBe(false);
    project = {};
    expect(reader.getQuietStartup()).toBe("header");
  });
});
