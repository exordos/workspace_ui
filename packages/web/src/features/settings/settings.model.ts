/**
 * Application settings store — persisted to localStorage.
 *
 * Manages user preferences for chat sorting, notification sounds, and language.
 * Falls back to sensible defaults on parse error or missing data.
 */

import { create } from "zustand";
import type { MessengerSidebarSortMode } from "~/applications/messenger/features/sidebar/messenger-sidebar.lib";
import { getCurrentWorkspaceSessionStorageScope } from "~/entities/workspace-auth/workspace-session-storage-scope.lib";
import { setLocale } from "~/i18n/i18n";
import { normalizeHotkeyOverrides, type HotkeyOverrides } from "~/shared/lib/hotkeys";
import { localStore } from "~/shared/lib/local-store";
import { logStoreAction } from "~/shared/lib/logger";
import { resolveAuthIdleTimeout } from "./auth-idle-timeout.lib";
import type {
  AppLanguage,
  AppSettings,
  AuthIdleTimeout,
  ChatClickAction,
  ChatListDensity,
  FolderRailLayout,
  NotificationSound,
} from "./settings.types";

function resolveBrowserLanguage(): AppLanguage {
  if (typeof navigator === "undefined") return "en";

  const candidates = [
    navigator.language,
    ...(Array.isArray(navigator.languages) ? navigator.languages : []),
  ];

  for (const candidate of candidates) {
    const normalized = candidate.toLowerCase();
    if (normalized.startsWith("ru")) return "ru";
    if (normalized.startsWith("en")) return "en";
  }

  return "en";
}

function createDefaultSettings(): AppSettings {
  return {
    prioritizePersonalUnread: false,
    prioritizeUnmutedUnreadChannels: false,
    messengerSidebarSortMode: "last_message",
    notificationSound: "default",
    dockBounceEnabled: true,
    openCallsInSeparateWindow: true,
    language: resolveBrowserLanguage(),
    folderRailLayout: "vertical",
    showSystemFolders: true,
    chatListDensity: "standard",
    chatClickAction: "general",
    composerToolbarExpanded: false,
    authIdleTimeout: "3d",
    hotkeysEnabled: true,
    hotkeyOverrides: {},
  };
}

const DEFAULT_SETTINGS: AppSettings = createDefaultSettings();

const FALLBACK_SETTINGS: Omit<AppSettings, "language"> = {
  prioritizePersonalUnread: false,
  prioritizeUnmutedUnreadChannels: false,
  messengerSidebarSortMode: "last_message",
  notificationSound: "default",
  dockBounceEnabled: true,
  openCallsInSeparateWindow: DEFAULT_SETTINGS.openCallsInSeparateWindow,
  folderRailLayout: "horizontal",
  showSystemFolders: true,
  chatListDensity: "standard",
  chatClickAction: "general",
  composerToolbarExpanded: false,
  authIdleTimeout: "3d",
  hotkeysEnabled: true,
  hotkeyOverrides: {},
};

function resolveFolderRailLayout(value: unknown): FolderRailLayout {
  return value === "vertical" ? "vertical" : "horizontal";
}

function resolveNotificationSound(value: unknown): NotificationSound {
  if (
    value === "default" ||
    value === "subtle" ||
    value === "digital" ||
    value === "glass" ||
    value === "pulse" ||
    value === "none"
  ) {
    return value;
  }
  return FALLBACK_SETTINGS.notificationSound;
}

function resolveShowSystemFolders(value: unknown): boolean {
  if (value === true) return true;
  if (value === false) return false;
  return DEFAULT_SETTINGS.showSystemFolders;
}

function resolveChatListDensity(value: unknown): ChatListDensity {
  return value === "compact" ? "compact" : FALLBACK_SETTINGS.chatListDensity;
}

function resolveMessengerSidebarSortMode(value: unknown): MessengerSidebarSortMode {
  return value === "unread_first" || value === "alphabetical" ? value : "last_message";
}

function parseSettings(value: unknown): AppSettings {
  if (value == null || typeof value !== "object" || Array.isArray(value))
    return createDefaultSettings();
  const parsed = value as Partial<AppSettings>;
  const prioritizePersonalUnread =
    typeof parsed.prioritizePersonalUnread === "boolean"
      ? parsed.prioritizePersonalUnread
      : DEFAULT_SETTINGS.prioritizePersonalUnread;
  const prioritizeUnmutedUnreadChannels =
    typeof parsed.prioritizeUnmutedUnreadChannels === "boolean"
      ? parsed.prioritizeUnmutedUnreadChannels
      : DEFAULT_SETTINGS.prioritizeUnmutedUnreadChannels;
  const language =
    parsed.language === "ru" || parsed.language === "en"
      ? parsed.language
      : resolveBrowserLanguage();
  return {
    hotkeysEnabled: typeof parsed.hotkeysEnabled === "boolean" ? parsed.hotkeysEnabled : true,
    hotkeyOverrides: normalizeHotkeyOverrides(parsed.hotkeyOverrides),
    prioritizePersonalUnread,
    prioritizeUnmutedUnreadChannels,
    messengerSidebarSortMode: resolveMessengerSidebarSortMode(parsed.messengerSidebarSortMode),
    notificationSound: resolveNotificationSound(parsed.notificationSound),
    dockBounceEnabled:
      typeof parsed.dockBounceEnabled === "boolean"
        ? parsed.dockBounceEnabled
        : DEFAULT_SETTINGS.dockBounceEnabled,
    openCallsInSeparateWindow:
      typeof parsed.openCallsInSeparateWindow === "boolean"
        ? parsed.openCallsInSeparateWindow
        : DEFAULT_SETTINGS.openCallsInSeparateWindow,
    language,
    folderRailLayout: resolveFolderRailLayout(parsed.folderRailLayout),
    showSystemFolders: resolveShowSystemFolders(parsed.showSystemFolders),
    chatListDensity: resolveChatListDensity(parsed.chatListDensity),
    chatClickAction: parsed.chatClickAction === "latestTopic" ? "latestTopic" : "general",
    composerToolbarExpanded: parsed.composerToolbarExpanded === true,
    authIdleTimeout: resolveAuthIdleTimeout(
      parsed.authIdleTimeout,
      FALLBACK_SETTINGS.authIdleTimeout,
    ),
  };
}

const settings = localStore.define<AppSettings>({
  key: "workspace-settings",
  defaults: DEFAULT_SETTINGS,
  parse: parseSettings,
  parseLegacy: parseSettings,
});

interface SettingsState extends AppSettings {
  setPrioritizePersonalUnread: (enabled: boolean) => void;
  setPrioritizeUnmutedUnreadChannels: (enabled: boolean) => void;
  setMessengerSidebarSortMode: (sortMode: MessengerSidebarSortMode) => void;
  setNotificationSound: (sound: NotificationSound) => void;
  setDockBounceEnabled: (enabled: boolean) => void;
  setOpenCallsInSeparateWindow: (enabled: boolean) => void;
  setLanguage: (language: AppLanguage) => void;
  setFolderRailLayout: (layout: FolderRailLayout) => void;
  setShowSystemFolders: (enabled: boolean) => void;
  setChatListDensity: (density: ChatListDensity) => void;
  setChatClickAction: (action: ChatClickAction) => void;
  setComposerToolbarExpanded: (expanded: boolean) => void;
  setAuthIdleTimeout: (timeout: AuthIdleTimeout) => void;
  setHotkeysEnabled: (enabled: boolean) => boolean;
  setHotkeyOverrides: (overrides: HotkeyOverrides) => boolean;
  resetToDefaults: () => void;
}

function updateSettings(patch: Partial<AppSettings>): void {
  if (!settings.patch(patch)) useSettingsStore.setState(patch);
}

export const useSettingsStore = create<SettingsState>(() => ({
  ...settings.get(),

  setPrioritizePersonalUnread(enabled) {
    logStoreAction("settings", "setPrioritizePersonalUnread", { enabled });
    updateSettings({ prioritizePersonalUnread: enabled });
  },

  setPrioritizeUnmutedUnreadChannels(enabled) {
    logStoreAction("settings", "setPrioritizeUnmutedUnreadChannels", { enabled });
    updateSettings({ prioritizeUnmutedUnreadChannels: enabled });
  },

  setMessengerSidebarSortMode(messengerSidebarSortMode) {
    logStoreAction("settings", "setMessengerSidebarSortMode", { messengerSidebarSortMode });
    updateSettings({ messengerSidebarSortMode });
  },

  setNotificationSound(sound) {
    logStoreAction("settings", "setNotificationSound", { sound });
    updateSettings({ notificationSound: sound });
  },

  setDockBounceEnabled(dockBounceEnabled) {
    logStoreAction("settings", "setDockBounceEnabled", { dockBounceEnabled });
    updateSettings({ dockBounceEnabled });
  },

  setOpenCallsInSeparateWindow(openCallsInSeparateWindow) {
    logStoreAction("settings", "setOpenCallsInSeparateWindow", { openCallsInSeparateWindow });
    updateSettings({ openCallsInSeparateWindow });
  },

  setLanguage(language) {
    logStoreAction("settings", "setLanguage", { language });
    updateSettings({ language });
    setLocale(language);
  },

  setFolderRailLayout(folderRailLayout) {
    logStoreAction("settings", "setFolderRailLayout", { folderRailLayout });
    updateSettings({ folderRailLayout });
  },

  setShowSystemFolders(showSystemFolders) {
    logStoreAction("settings", "setShowSystemFolders", { showSystemFolders });
    updateSettings({ showSystemFolders });
  },

  setChatListDensity(chatListDensity) {
    logStoreAction("settings", "setChatListDensity", { chatListDensity });
    updateSettings({ chatListDensity });
  },

  setComposerToolbarExpanded(composerToolbarExpanded) {
    logStoreAction("settings", "setComposerToolbarExpanded", { composerToolbarExpanded });
    updateSettings({ composerToolbarExpanded });
  },

  setChatClickAction(chatClickAction) {
    logStoreAction("settings", "setChatClickAction", { chatClickAction });
    updateSettings({ chatClickAction });
  },

  setAuthIdleTimeout(authIdleTimeout) {
    logStoreAction("settings", "setAuthIdleTimeout", { authIdleTimeout });
    updateSettings({ authIdleTimeout });
  },

  setHotkeysEnabled(hotkeysEnabled) {
    // Save first so the screen does not show a change that was not stored.
    return settings.patch({ hotkeysEnabled });
  },

  setHotkeyOverrides(value) {
    const hotkeyOverrides = normalizeHotkeyOverrides(value);
    // Reject the whole change if any entry was removed or changed by validation.
    const entries = Object.entries(value);
    if (
      entries.length !== Object.keys(hotkeyOverrides).length ||
      entries.some(([key, binding]) => hotkeyOverrides[key as keyof HotkeyOverrides] !== binding)
    ) {
      return false;
    }
    return settings.patch({ hotkeyOverrides });
  },

  resetToDefaults() {
    logStoreAction("settings", "resetToDefaults", {});
    const defaults = createDefaultSettings();
    if (!settings.set(defaults)) useSettingsStore.setState(defaults);
    setLocale(defaults.language);
  },
}));

export function getDockBounceEnabledForOwner(ownerKey: string): boolean {
  if (getCurrentWorkspaceSessionStorageScope().ownerKey === ownerKey) {
    return useSettingsStore.getState().dockBounceEnabled;
  }

  return settings.getForOwner(ownerKey).dockBounceEnabled;
}

settings.subscribe((next) => useSettingsStore.setState(next));
