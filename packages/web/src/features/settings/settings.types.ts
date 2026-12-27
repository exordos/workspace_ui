/**
 * Application settings type definitions.
 *
 * Persisted to localStorage. Controls chat sorting order,
 * notification sound preference, and UI language.
 */

import type { MessengerSidebarSortMode } from "~/applications/messenger/features/sidebar/messenger-sidebar.lib";
import type { HotkeyOverrides } from "~/shared/lib/hotkeys";

export type NotificationSound = "default" | "subtle" | "digital" | "glass" | "pulse" | "none";
export type AppLanguage = "en" | "ru";
export type FolderRailLayout = "vertical" | "horizontal";
export type ChatListDensity = "standard" | "compact";
export type ChatClickAction = "general" | "latestTopic";
export type AuthIdleTimeout = "6h" | "12h" | "24h" | "3d" | "7d" | "never";

export interface AppSettings {
  prioritizePersonalUnread: boolean;
  prioritizeUnmutedUnreadChannels: boolean;
  messengerSidebarSortMode: MessengerSidebarSortMode;
  mutedChatsLast: boolean;
  notificationSound: NotificationSound;
  audioPlayerAnimation: boolean;
  dockBounceEnabled: boolean;
  language: AppLanguage;
  folderRailLayout: FolderRailLayout;
  showSystemFolders: boolean;
  chatListDensity: ChatListDensity;
  chatClickAction: ChatClickAction;
  topicActivityHours: number;
  minimumVisibleTopics: number;
  composerToolbarExpanded: boolean;
  authIdleTimeout: AuthIdleTimeout;
  hotkeysEnabled: boolean;
  hotkeyOverrides: HotkeyOverrides;
}
