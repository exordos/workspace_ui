import { afterEach, describe, expect, it, vi } from "vitest";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { getLocale } from "~/i18n/i18n";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import {
  createSession,
  resetWorkspaceSessionScope,
  setWorkspaceSessionScope,
} from "~/test/workspace-session.fixture";
import { getDockBounceEnabledForOwner, useSettingsStore } from "./settings.model";
import type { AppSettings } from "./settings.types";

const ownerA = workspaceRuntimeOwnerKey(createSession("a"));
const settingsKey = `workspace-settings:${ownerA}`;
const otherKey = `workspace-settings:${workspaceRuntimeOwnerKey(createSession("b"))}`;
const getSettings = useSettingsStore.getState;
const switchAccount = useWorkspaceAuthStore.getState().setCurrentAccountId;
const defaults: AppSettings = {
  prioritizePersonalUnread: false,
  prioritizeUnmutedUnreadChannels: false,
  messengerSidebarSortMode: "last_message",
  mutedChatsLast: true,
  notificationSound: "default",
  audioPlayerAnimation: true,
  dockBounceEnabled: true,
  language: "en",
  folderRailLayout: "vertical",
  showSystemFolders: true,
  chatListDensity: "standard",
  chatClickAction: "general",
  topicActivityHours: 24,
  minimumVisibleTopics: 3,
  composerToolbarExpanded: false,
  authIdleTimeout: "3d",
  hotkeysEnabled: true,
  hotkeyOverrides: {},
};

afterEach(() => {
  vi.restoreAllMocks();
  resetWorkspaceSessionScope();
});

describe("workspace settings", () => {
  it.each([
    ["prioritizePersonalUnread", true, () => getSettings().setPrioritizePersonalUnread(true)],
    [
      "prioritizeUnmutedUnreadChannels",
      true,
      () => getSettings().setPrioritizeUnmutedUnreadChannels(true),
    ],
    [
      "messengerSidebarSortMode",
      "unread_first",
      () => getSettings().setMessengerSidebarSortMode("unread_first"),
    ],
    ["notificationSound", "none", () => getSettings().setNotificationSound("none")],
    ["audioPlayerAnimation", false, () => getSettings().setAudioPlayerAnimation(false)],
    ["dockBounceEnabled", false, () => getSettings().setDockBounceEnabled(false)],
    ["language", "ru", () => getSettings().setLanguage("ru")],
    ["folderRailLayout", "horizontal", () => getSettings().setFolderRailLayout("horizontal")],
    ["showSystemFolders", false, () => getSettings().setShowSystemFolders(false)],
    ["chatListDensity", "compact", () => getSettings().setChatListDensity("compact")],
    ["chatClickAction", "latestTopic", () => getSettings().setChatClickAction("latestTopic")],
    ["topicActivityHours", 168, () => getSettings().setTopicActivityHours(168)],
    ["minimumVisibleTopics", 1, () => getSettings().setMinimumVisibleTopics(1)],
    ["composerToolbarExpanded", true, () => getSettings().setComposerToolbarExpanded(true)],
    ["authIdleTimeout", "7d", () => getSettings().setAuthIdleTimeout("7d")],
  ] as const)("saves %s without changing other fields", (key, value, update) => {
    setWorkspaceSessionScope();
    update();
    const expected = { ...defaults, [key]: value };
    expect(getSettings()).toMatchObject(expected);
    expect(JSON.parse(localStorage.getItem(settingsKey)!)).toEqual(expected);
    expect(localStorage.getItem("workspace-settings")).toBeNull();
  });

  it("restores multiple changes per account and reads Dock settings in the background", () => {
    setWorkspaceSessionScope();
    getSettings().setMessengerSidebarSortMode("alphabetical");
    getSettings().setMutedChatsLast(false);
    getSettings().setTopicActivityHours(48);
    getSettings().setMinimumVisibleTopics(4);
    getSettings().setDockBounceEnabled(false);
    getSettings().setChatClickAction("latestTopic");
    switchAccount("account-b");
    expect(getDockBounceEnabledForOwner(ownerA)).toBe(false);
    expect(getSettings()).toMatchObject(defaults);
    switchAccount("account-a");
    expect(getSettings()).toMatchObject({
      messengerSidebarSortMode: "alphabetical",
      mutedChatsLast: false,
      topicActivityHours: 48,
      minimumVisibleTopics: 4,
      dockBounceEnabled: false,
      chatClickAction: "latestTopic",
    });
  });

  it("resets settings and locale for the active account only", () => {
    setWorkspaceSessionScope();
    getSettings().setNotificationSound("subtle");
    switchAccount("account-b");
    getSettings().setLanguage("ru");
    getSettings().setChatClickAction("latestTopic");
    expect(getLocale()).toBe("ru");
    getSettings().resetToDefaults();
    expect(getSettings()).toMatchObject(defaults);
    expect(getLocale()).toBe("en");
    expect(JSON.parse(localStorage.getItem(otherKey)!)).toEqual(defaults);
    switchAccount("account-a");
    expect(getSettings().notificationSound).toBe("subtle");
  });

  it("keeps changes in memory while logged out", () => {
    getSettings().setNotificationSound("none");
    expect(getSettings().notificationSound).toBe("none");
    expect(localStorage.getItem("workspace-settings")).toBeNull();
    expect(localStorage.getItem(settingsKey)).toBeNull();
  });

  it("reads legacy settings but only updates the owner record", () => {
    const legacy = JSON.stringify({ notificationSound: "pulse", language: "ru" });
    localStorage.setItem("workspace-settings:instance-a", legacy);
    setWorkspaceSessionScope();
    expect(getSettings().notificationSound).toBe("pulse");
    getSettings().setNotificationSound("glass");
    expect(JSON.parse(localStorage.getItem(settingsKey)!)).toMatchObject({
      notificationSound: "glass",
      language: "ru",
    });
    expect(localStorage.getItem("workspace-settings:instance-a")).toBe(legacy);
  });

  it.each([true, false])("preserves the independent locale with saved settings = %s", (saved) => {
    localStorage.setItem(`workspace-locale:${ownerA}`, "ru");
    if (saved) localStorage.setItem(settingsKey, JSON.stringify({ language: "en" }));
    setWorkspaceSessionScope();
    expect(getSettings().language).toBe("en");
    expect(getLocale()).toBe("ru");
  });

  it("restores hotkeys per owner and sanitizes corrupt overrides", () => {
    setWorkspaceSessionScope();
    const hotkeyOverrides = {
      "composer.editLastMessage": "Alt+U",
      "interface.mentionMessageAuthor": "Mod+Click",
    } as const;
    expect(getSettings().setHotkeysEnabled(false)).toBe(true);
    expect(getSettings().setHotkeyOverrides(hotkeyOverrides)).toBe(true);
    localStorage.setItem(
      otherKey,
      JSON.stringify({
        hotkeyOverrides: { unknown: "Ctrl+X", "interface.mentionMessageAuthor": "Ctrl+Click" },
      }),
    );
    switchAccount("account-b");
    expect(getSettings()).toMatchObject({ hotkeysEnabled: true, hotkeyOverrides: {} });
    switchAccount("account-a");
    expect(getSettings()).toMatchObject({ hotkeysEnabled: false, hotkeyOverrides });
  });

  it("rejects hotkey changes when saving fails", () => {
    setWorkspaceSessionScope();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota exceeded");
    });
    expect(getSettings().setHotkeysEnabled(false)).toBe(false);
    expect(getSettings().setHotkeyOverrides({ "composer.editLastMessage": "Alt+U" })).toBe(false);
    expect(getSettings()).toMatchObject({ hotkeysEnabled: true, hotkeyOverrides: {} });
  });

  it.each([
    ["chatClickAction", "latestTopic", "latestTopic"],
    ["chatClickAction", "unknown", "general"],
    ["chatClickAction", undefined, "general"],
    ["topicActivityHours", undefined, 24],
    ["topicActivityHours", 0, 24],
    ["topicActivityHours", 1.5, 24],
    ["topicActivityHours", 168, 168],
    ["minimumVisibleTopics", -1, 3],
    ["minimumVisibleTopics", "7", 3],
    ["minimumVisibleTopics", Number.MAX_SAFE_INTEGER + 1, 3],
    ["minimumVisibleTopics", 1, 1],
    ["audioPlayerAnimation", false, false],
    ["audioPlayerAnimation", undefined, true],
    ["audioPlayerAnimation", "false", true],
    ["dockBounceEnabled", false, false],
    ["dockBounceEnabled", true, true],
    ["dockBounceEnabled", undefined, true],
    ["dockBounceEnabled", "false", true],
    ["dockBounceEnabled", null, true],
    ["authIdleTimeout", undefined, "3d"],
    ["authIdleTimeout", "1y", "3d"],
    ["authIdleTimeout", "12h", "12h"],
    ["authIdleTimeout", "never", "never"],
    ["messengerSidebarSortMode", "alphabetical", "alphabetical"],
    ["messengerSidebarSortMode", "invalid", "last_message"],
    ["mutedChatsLast", undefined, true],
    ["mutedChatsLast", "false", true],
    ["mutedChatsLast", false, false],
    ["showSystemFolders", false, false],
  ] as const)("loads %s = %s as %s", (key, saved, expected) => {
    localStorage.setItem(settingsKey, JSON.stringify({ [key]: saved }));
    setWorkspaceSessionScope();
    expect(getSettings()[key]).toBe(expected);
  });

  it.each([null, "invalid JSON"])("uses defaults on startup with %s", async (raw) => {
    if (raw != null) localStorage.setItem(settingsKey, raw);
    expect(await reloadSettings()).toMatchObject(defaults);
  });

  it("restores saved settings on startup", async () => {
    const saved = {
      ...defaults,
      language: "ru",
      authIdleTimeout: "never",
      notificationSound: "none",
      chatListDensity: "compact",
    };
    localStorage.setItem(settingsKey, JSON.stringify(saved));
    expect(await reloadSettings()).toMatchObject(saved);
  });

  it("derives the default language from the browser", async () => {
    vi.spyOn(window.navigator, "language", "get").mockReturnValue("ru-RU");
    expect(await reloadSettings()).toMatchObject({ language: "ru" });
  });
});

async function reloadSettings() {
  vi.resetModules();
  const { setWorkspaceSessionScope: signIn } = await import("~/test/workspace-session.fixture");
  signIn();
  const { useSettingsStore: freshStore } = await import("./settings.model");
  return freshStore.getState();
}
