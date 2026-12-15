import { create } from "zustand";
import { MESSENGER_ALL_CHATS_FOLDER_UUID } from "~/applications/messenger/model/chats/messenger-folder-system-type.lib";
import { localStore } from "~/shared/lib/local-store";
import { isWorkspaceUuid } from "~/shared/lib/workspace-reference-urn.lib";
import type { SidebarConfig, SidebarConfigState, SidebarUiState } from "./sidebar-config.types";

const DEFAULT_CONFIG: SidebarConfig = {
  selectedFolderId: MESSENGER_ALL_CHATS_FOLDER_UUID,
  activityOpen: false,
  expandedStreamUuids: [],
};

const DEFAULT_UI_STATE: SidebarUiState = {
  searchQuery: "",
  createChatOpen: false,
};

function normalizeExpandedStreamUuids(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const unique = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") continue;
    const uuid = item.trim();
    if (uuid.length === 0) continue;
    unique.add(uuid);
  }
  return [...unique];
}

function parseSidebarConfig(value: unknown): SidebarConfig {
  if (value == null || typeof value !== "object") return structuredClone(DEFAULT_CONFIG);
  return {
    selectedFolderId:
      "selectedFolderId" in value && isWorkspaceUuid(value.selectedFolderId)
        ? value.selectedFolderId
        : DEFAULT_CONFIG.selectedFolderId,
    activityOpen: "activityOpen" in value && value.activityOpen === true,
    expandedStreamUuids: normalizeExpandedStreamUuids(
      "expandedStreamUuids" in value ? value.expandedStreamUuids : null,
    ),
  };
}

const sidebar = localStore.define<SidebarConfig>({
  key: "workspace-sidebar-config",
  defaults: DEFAULT_CONFIG,
  parse: parseSidebarConfig,
  parseLegacy: (value) => ({
    ...parseSidebarConfig(value),
    selectedFolderId: DEFAULT_CONFIG.selectedFolderId,
  }),
});

export const useSidebarConfigStore = create<SidebarConfigState>((set, get) => ({
  ...DEFAULT_UI_STATE,
  ...sidebar.get(),

  setConfig: (patch) => {
    const next =
      patch.expandedStreamUuids == null
        ? patch
        : {
            ...patch,
            expandedStreamUuids: normalizeExpandedStreamUuids(patch.expandedStreamUuids),
          };
    // Update the visible panel even if the browser refused persistence.
    sidebar.patch(next);
    set(next);
  },

  setActivityOpen: (activityOpen) => get().setConfig({ activityOpen }),

  toggleExpandedStreamUuid: (uuid) => {
    const streamUuid = uuid.trim();
    if (!streamUuid) return;
    const { expandedStreamUuids, setConfig } = get();
    setConfig({
      expandedStreamUuids: expandedStreamUuids.includes(streamUuid)
        ? expandedStreamUuids.filter((value) => value !== streamUuid)
        : [...expandedStreamUuids, streamUuid],
    });
  },

  expandStreamUuid: (uuid) => {
    const streamUuid = uuid.trim();
    const { expandedStreamUuids, setConfig } = get();
    if (!streamUuid || expandedStreamUuids.includes(streamUuid)) return;
    setConfig({ expandedStreamUuids: [...expandedStreamUuids, streamUuid] });
  },

  collapseExpandedStreamsExcept: (uuid) => {
    const streamUuid = uuid.trim();
    const { expandedStreamUuids, setConfig, collapseAllExpandedStreams } = get();
    if (!streamUuid) return collapseAllExpandedStreams();
    if (expandedStreamUuids.length === 1 && expandedStreamUuids[0] === streamUuid) return;
    setConfig({ expandedStreamUuids: [streamUuid] });
  },

  collapseAllExpandedStreams: () => {
    if (get().expandedStreamUuids.length > 0) get().setConfig({ expandedStreamUuids: [] });
  },

  setSelectedFolderId: (selectedFolderId) => get().setConfig({ selectedFolderId }),
  showAllChatsTemporarily: () => set({ selectedFolderId: MESSENGER_ALL_CHATS_FOLDER_UUID }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),
  setCreateChatOpen: (createChatOpen) => set({ createChatOpen }),
}));

sidebar.subscribe((config, reason) => {
  if (reason === "write") return;
  useSidebarConfigStore.setState(reason === "owner" ? { ...DEFAULT_UI_STATE, ...config } : config);
});
