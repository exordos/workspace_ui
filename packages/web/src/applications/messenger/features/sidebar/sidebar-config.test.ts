import { afterEach, describe, expect, it, vi } from "vitest";
import { MESSENGER_ALL_CHATS_FOLDER_UUID as ALL_CHATS } from "~/applications/messenger/model/chats/messenger-folder-system-type.lib";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import {
  resetWorkspaceSessionScope,
  setWorkspaceSessionScope,
} from "~/test/workspace-session.fixture";
import { useSidebarConfigStore } from "./sidebar-config.model";

const TEAM_FOLDER = "443a91a9-a55b-430e-a463-f2a20ab7f98f";
const sidebar = useSidebarConfigStore.getState;

describe("sidebarConfigStore", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    resetWorkspaceSessionScope();
  });

  it("normalizes expanded streams and supports toggling and collapsing them", () => {
    setWorkspaceSessionScope();
    sidebar().setConfig({ expandedStreamUuids: [" engineering ", "", "engineering"] });
    sidebar().expandStreamUuid("engineering");
    sidebar().toggleExpandedStreamUuid("product");
    expect(sidebar().expandedStreamUuids).toEqual(["engineering", "product"]);
    sidebar().toggleExpandedStreamUuid("engineering");
    expect(sidebar().expandedStreamUuids).toEqual(["product"]);
    sidebar().expandStreamUuid("support");
    sidebar().collapseExpandedStreamsExcept("support");
    expect(sidebar().expandedStreamUuids).toEqual(["support"]);
    sidebar().collapseAllExpandedStreams();
    expect(sidebar().expandedStreamUuids).toEqual([]);
  });

  it("restores the project's explicit choice, excluding search, dialogs and temporary redirects", () => {
    const { sessionA } = setWorkspaceSessionScope();
    const { setSession } = useWorkspaceAuthStore.getState();
    sidebar().setSelectedFolderId(TEAM_FOLDER);
    sidebar().showAllChatsTemporarily();
    sidebar().setActivityOpen(true);
    sidebar().expandStreamUuid("engineering");
    sidebar().setSearchQuery("query");
    sidebar().setCreateChatOpen(true);

    setSession({ ...sessionA, projectId: "other" });
    expect(sidebar()).toMatchObject({
      selectedFolderId: ALL_CHATS,
      activityOpen: false,
      expandedStreamUuids: [],
      searchQuery: "",
      createChatOpen: false,
    });
    setSession(sessionA);
    expect(sidebar()).toMatchObject({
      selectedFolderId: TEAM_FOLDER,
      activityOpen: true,
      expandedStreamUuids: ["engineering"],
    });
  });

  it("keeps the selection usable when storage is denied", () => {
    setWorkspaceSessionScope();
    vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {
      throw new Error("unavailable");
    });
    sidebar().setSelectedFolderId(TEAM_FOLDER);
    expect(sidebar().selectedFolderId).toBe(TEAM_FOLDER);
  });

  it("only imports legacy sidebar fields and saves changes under the current owner", () => {
    const legacy = {
      activityOpen: true,
      expandedStreamUuids: ["team"],
      selectedFolderId: TEAM_FOLDER,
    };
    localStorage.setItem("workspace-sidebar-config:instance-a", JSON.stringify(legacy));
    const { sessionA } = setWorkspaceSessionScope();
    expect(sidebar()).toMatchObject({ ...legacy, selectedFolderId: ALL_CHATS });
    sidebar().setActivityOpen(false);
    const saved = localStorage.getItem(
      `workspace-sidebar-config:${workspaceRuntimeOwnerKey(sessionA)}`,
    );
    expect(JSON.parse(saved!)).toEqual({
      activityOpen: false,
      expandedStreamUuids: ["team"],
      selectedFolderId: ALL_CHATS,
    });
  });
});
