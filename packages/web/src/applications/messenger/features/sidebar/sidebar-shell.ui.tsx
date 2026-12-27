import { useCallback, useEffect, useMemo } from "react";
import { readActiveChats } from "~/applications/messenger/model/chats/chats";
import { MESSENGER_ALL_CHATS_FOLDER_UUID } from "~/applications/messenger/model/chats/messenger-folder-system-type.lib";
import { isWorkspaceSelfChat } from "~/applications/messenger/model/chats/messenger-self-chat.lib";
import type { MessengerSidebarStreamItem } from "~/applications/messenger/model/messenger.types";
import {
  selectCurrentWorkspaceRuntimeContext,
  useWorkspaceAuthStore,
} from "~/entities/workspace-auth/workspace-auth.model";
import { useSettingsStore } from "~/features/settings/settings.model";
import { useTranslation } from "~/i18n/i18n";
import { parseWorkspaceMessengerRoute } from "~/shared/lib/workspace-messenger-route.lib";
import type { SidebarResize } from "~/shared/ui/sidebar";
import { Sidebar } from "~/shared/ui/sidebar";
import { FolderRail } from "./folder-rail/folder-rail.ui";
import {
  selectMessengerSidebarActivityCounts,
  selectMessengerSidebarFolders,
  selectMessengerSidebarStreams,
  type MessengerSidebarStreamsState,
} from "./messenger-sidebar.lib";
import { useSidebarConfigStore } from "./sidebar-config.model";
import { normalizeSidebarSearchQuery } from "./sidebar-filtering.lib";
import { useSidebarProjectionSnapshot } from "./sidebar-projection.hook";
import { useSidebarStreamOrder } from "./sidebar-stream-order.hook";
import { WorkspaceSidebar } from "./sidebar-workspace.ui";
import type { SidebarSearchHandle } from "./sidebar.types";
import type React from "react";

const EMPTY_WORKSPACE_STREAMS: MessengerSidebarStreamItem[] = [];

interface SidebarShellProps {
  searchRef?: React.Ref<SidebarSearchHandle>;
  sidebarResize?: SidebarResize;
  pathname?: string;
}

export const SidebarShell: React.FC<SidebarShellProps> = ({
  searchRef,
  sidebarResize,
  pathname = "",
}) => {
  const { locale } = useTranslation();
  const folderRailLayout = useSettingsStore((s) => s.folderRailLayout);
  const messengerSidebarSortMode = useSettingsStore((s) => s.messengerSidebarSortMode);
  const mutedChatsLast = useSettingsStore((s) => s.mutedChatsLast);
  const setSelectedFolderId = useSidebarConfigStore((s) => s.setSelectedFolderId);
  const setSearchQuery = useSidebarConfigStore((s) => s.setSearchQuery);
  const workspaceSelectedFolderId = useSidebarConfigStore((s) => s.selectedFolderId);
  const workspaceSearchQuery = useSidebarConfigStore((s) => s.searchQuery);
  const workspaceRoute = useMemo(() => parseWorkspaceMessengerRoute(pathname), [pathname]);
  const sessions = useWorkspaceAuthStore((state) => state.sessions);
  const currentAccountId = useWorkspaceAuthStore((state) => state.currentAccountId);
  const workspaceRuntimeContext = useMemo(
    () => selectCurrentWorkspaceRuntimeContext({ sessions, currentAccountId }),
    [currentAccountId, sessions],
  );
  const currentUserUuid = workspaceRuntimeContext?.userUuid ?? null;
  const sidebarWorkspaceIdentity = useMemo(() => {
    if (workspaceRoute != null) {
      return { organizationId: workspaceRoute.orgId, projectId: workspaceRoute.projectId };
    }
    if (workspaceRuntimeContext != null) {
      return {
        organizationId: workspaceRuntimeContext.organizationId,
        projectId: workspaceRuntimeContext.projectId,
      };
    }
    return null;
  }, [workspaceRoute, workspaceRuntimeContext]);
  const snapshot = useSidebarProjectionSnapshot(
    workspaceRuntimeContext,
    JSON.stringify([
      pathname,
      locale,
      workspaceSelectedFolderId,
      messengerSidebarSortMode,
      mutedChatsLast,
      workspaceSearchQuery,
    ]),
  );
  const messenger = snapshot.messenger;
  const workspaceOwnerKey = messenger.ownerKey;
  const workspaceFolders = useMemo(() => selectMessengerSidebarFolders(messenger), [messenger]);
  const workspaceActivityCounts = useMemo(
    () => selectMessengerSidebarActivityCounts(messenger),
    [messenger],
  );
  const workspaceStreamIds = messenger.streamIds;
  const workspaceStreamsById = messenger.streamsById;
  const workspaceTopicIds = messenger.topicIds;
  const workspaceTopicsById = messenger.topicsById;
  const workspaceFoldersById = messenger.foldersById;
  const workspaceConversationsById = messenger.conversationsById;
  const workspaceMessagesById = snapshot.messagesById;
  const workspaceUsersById = snapshot.usersById;
  const workspaceSidebarState = useMemo<MessengerSidebarStreamsState>(
    () => ({
      ownerKey: workspaceOwnerKey,
      streamIds: workspaceStreamIds,
      streamsById: workspaceStreamsById,
      topicIds: workspaceTopicIds,
      topicsById: workspaceTopicsById,
      foldersById: workspaceFoldersById,
      conversationsById: workspaceConversationsById,
    }),
    [
      workspaceOwnerKey,
      workspaceConversationsById,
      workspaceFoldersById,
      workspaceStreamIds,
      workspaceStreamsById,
      workspaceTopicIds,
      workspaceTopicsById,
    ],
  );
  const selectedFolder = workspaceFolders.find(
    (folder) => folder.folderUuid === workspaceSelectedFolderId,
  );
  const allChats = workspaceFolders.find(
    (folder) => folder.folderUuid === MESSENGER_ALL_CHATS_FOLDER_UUID,
  );
  const workspaceEffectiveFolder = selectedFolder ?? allChats ?? workspaceFolders[0] ?? null;
  useEffect(() => {
    if (selectedFolder || !allChats || !messenger.foldersConfirmed || messenger.error) return;
    // The projected catalog can lag behind a more recent selection or owner change.
    const active = readActiveChats();
    if (
      active.foldersById !== workspaceFoldersById ||
      !active.foldersConfirmed ||
      active.error ||
      useSidebarConfigStore.getState().selectedFolderId !== workspaceSelectedFolderId
    )
      return;
    setSelectedFolderId(MESSENGER_ALL_CHATS_FOLDER_UUID);
  }, [
    selectedFolder,
    allChats,
    messenger.foldersConfirmed,
    messenger.error,
    workspaceFoldersById,
    workspaceSelectedFolderId,
    setSelectedFolderId,
  ]);
  const workspaceEffectiveFolderId = workspaceEffectiveFolder?.folderUuid ?? null;
  const workspaceSearchActive = normalizeSidebarSearchQuery(workspaceSearchQuery).length > 0;
  const workspaceAllFolderId = allChats?.folderUuid ?? null;
  const workspaceTotalStreamCount = workspaceStreamIds.filter((streamUuid) => {
    const stream = workspaceStreamsById[streamUuid];
    return stream != null && !isWorkspaceSelfChat(stream, currentUserUuid);
  }).length;
  const workspaceStreamsRaw = useMemo(
    () =>
      sidebarWorkspaceIdentity != null
        ? selectMessengerSidebarStreams(workspaceSidebarState, {
            organizationId: sidebarWorkspaceIdentity.organizationId,
            projectId: sidebarWorkspaceIdentity.projectId,
            currentUserUuid,
            selectedFolderUuid: workspaceEffectiveFolderId,
            sortMode: messengerSidebarSortMode,
            mutedChatsLast,
            messagesById: workspaceMessagesById,
            usersById: workspaceUsersById,
          })
        : EMPTY_WORKSPACE_STREAMS,
    // The selector resolves translated previews from the current locale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      locale,
      currentUserUuid,
      sidebarWorkspaceIdentity,
      workspaceEffectiveFolderId,
      workspaceMessagesById,
      messengerSidebarSortMode,
      mutedChatsLast,
      workspaceSidebarState,
      workspaceUsersById,
    ],
  );
  const workspaceAllStreamsRaw = useMemo(() => {
    if (!workspaceSearchActive) return EMPTY_WORKSPACE_STREAMS;
    if (workspaceEffectiveFolderId === MESSENGER_ALL_CHATS_FOLDER_UUID) {
      return workspaceStreamsRaw;
    }
    return sidebarWorkspaceIdentity != null && workspaceAllFolderId != null
      ? selectMessengerSidebarStreams(workspaceSidebarState, {
          organizationId: sidebarWorkspaceIdentity.organizationId,
          projectId: sidebarWorkspaceIdentity.projectId,
          currentUserUuid,
          selectedFolderUuid: workspaceAllFolderId,
          sortMode: messengerSidebarSortMode,
          mutedChatsLast,
          messagesById: workspaceMessagesById,
          usersById: workspaceUsersById,
        })
      : EMPTY_WORKSPACE_STREAMS;
    // The selector resolves translated previews from the current locale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    locale,
    currentUserUuid,
    messengerSidebarSortMode,
    mutedChatsLast,
    sidebarWorkspaceIdentity,
    workspaceAllFolderId,
    workspaceEffectiveFolderId,
    workspaceMessagesById,
    workspaceSearchActive,
    workspaceSidebarState,
    workspaceStreamsRaw,
    workspaceUsersById,
  ]);
  const isChatListRoute =
    workspaceRoute != null && ["root", "stream", "topic", "message"].includes(workspaceRoute.kind);
  const listRouteKey = isChatListRoute ? "chats" : (workspaceRoute?.kind ?? pathname);
  const listKey = JSON.stringify([
    workspaceOwnerKey,
    workspaceRuntimeContext?.runtimeGeneration,
    messenger.bootstrapRequestVersion,
    sidebarWorkspaceIdentity?.organizationId,
    sidebarWorkspaceIdentity?.projectId,
    workspaceEffectiveFolderId,
    messengerSidebarSortMode,
    mutedChatsLast,
    normalizeSidebarSearchQuery(workspaceSearchQuery),
    listRouteKey,
  ]);
  const streamOrderInput = {
    listKey,
    streamsById: workspaceStreamsById,
    topicsById: workspaceTopicsById,
    messagesById: workspaceMessagesById,
    sortMode: messengerSidebarSortMode,
    mutedChatsLast,
  };
  const workspaceStreams = useSidebarStreamOrder({
    ...streamOrderInput,
    streams: workspaceStreamsRaw,
  });
  const workspaceAllStreamsOrdered = useSidebarStreamOrder({
    ...streamOrderInput,
    streams: workspaceAllStreamsRaw,
  });
  const workspaceAllStreams =
    workspaceSearchActive && workspaceEffectiveFolderId === MESSENGER_ALL_CHATS_FOLDER_UUID
      ? workspaceStreams
      : workspaceAllStreamsOrdered;
  const workspaceLoadingRaw = messenger.isLoading;
  const workspaceError = messenger.error;
  const workspaceCatalogLoaded =
    messenger.lastLoadedAt != null ||
    messenger.streamIds.length > 0 ||
    messenger.topicIds.length > 0 ||
    messenger.folderIds.length > 0 ||
    messenger.conversationIds.length > 0;
  const workspaceLoading =
    workspaceLoadingRaw || (!workspaceCatalogLoaded && workspaceError == null);
  const workspaceRailFolders = workspaceFolders.map((folder) => ({
    id: folder.folderUuid,
    label: folder.title,
    backgroundColor: folder.backgroundColorValue ?? 0,
    badge: folder.unreadCount > 0 ? folder.unreadCount : undefined,
    systemType: folder.systemType ?? undefined,
  }));

  const sidebarFrame = (children: React.ReactNode) => (
    <Sidebar className="flex flex-shrink-0 self-stretch" resize={sidebarResize}>
      {children}
    </Sidebar>
  );

  const handleSelectWorkspaceFolder = useCallback(
    (folderId: string) => {
      if (folderId !== workspaceEffectiveFolderId) setSearchQuery("");
      setSelectedFolderId(folderId);
    },
    [setSearchQuery, setSelectedFolderId, workspaceEffectiveFolderId],
  );

  const workspaceFolderRail = (
    <FolderRail
      folders={workspaceRailFolders}
      selectedFolderId={workspaceEffectiveFolderId ?? "all"}
      onSelectFolder={handleSelectWorkspaceFolder}
      layout={folderRailLayout}
    />
  );

  if (folderRailLayout === "vertical") {
    return (
      <>
        <div className="flex min-h-0 flex-shrink-0 self-stretch">{workspaceFolderRail}</div>
        {sidebarFrame(
          <WorkspaceSidebar
            searchRef={searchRef}
            streams={workspaceStreams}
            allStreams={workspaceAllStreams}
            loading={workspaceLoading}
            error={workspaceError}
            activityCounts={workspaceActivityCounts}
            workspaceStreamCount={workspaceTotalStreamCount}
            selectedFolderSystemType={workspaceEffectiveFolder?.systemType ?? null}
          />,
        )}
      </>
    );
  }

  return sidebarFrame(
    <WorkspaceSidebar
      searchRef={searchRef}
      streams={workspaceStreams}
      allStreams={workspaceAllStreams}
      loading={workspaceLoading}
      error={workspaceError}
      activityCounts={workspaceActivityCounts}
      workspaceStreamCount={workspaceTotalStreamCount}
      selectedFolderSystemType={workspaceEffectiveFolder?.systemType ?? null}
      activityPanelBottomSlot={workspaceFolderRail}
    />,
  );
};
