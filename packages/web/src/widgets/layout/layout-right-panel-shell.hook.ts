import { useCallback, useMemo, useState } from "react";
import {
  selectWorkspaceRightPanelInfoView,
  type WorkspaceRightPanelInfoView,
} from "~/applications/messenger/features/chat-details/messenger-right-panel.lib";
import type {
  SidebarChat,
  StreamWithLast,
} from "~/applications/messenger/features/sidebar/sidebar.types";
import { useChatRouteMembership } from "~/applications/messenger/model/chats/chat-commands";
import { useChatsCatalog } from "~/applications/messenger/model/chats/chats";
import { useMessageIndex } from "~/applications/messenger/model/messages/messages-consumers";
import type {
  MessengerMessage,
  MessengerUuid,
} from "~/applications/messenger/model/messenger.types";
import {
  selectCurrentWorkspaceRuntimeContext,
  useWorkspaceAuthStore,
} from "~/entities/workspace-auth/workspace-auth.model";
import { useSettingsStore } from "~/features/settings/settings.model";
import { t } from "~/i18n/i18n";
import { useUsersById, useUsersOwnerKey } from "~/modules/users/users";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceMessengerRouteMatch } from "~/shared/lib/workspace-messenger-route.lib";
import type { StreamEntryInternal } from "~/shared/types/sidebar-chat";
import type {
  RightDrawerChatScope,
  RightDrawerMode,
} from "~/widgets/right-panel/right-drawer.model";
import { useLayoutRightDrawerContext } from "./layout-right-drawer-context.hook";
import { resolveLayoutRightPanelTitle } from "./layout-right-drawer-title.lib";

const EMPTY_WORKSPACE_MESSAGES_BY_ID: Record<MessengerUuid, MessengerMessage> = {};

export interface UseLayoutRightPanelShellParams {
  streamsFromStore: StreamWithLast[];
  dmsFromStore: SidebarChat[];
  streamsMap: Map<number, StreamEntryInternal>;
  activeStreamSlug: string | undefined;
  activeTopic: string | null;
  dmIdParam: string | undefined;
  currentUserId: number | null;
  rightDrawerOpen: boolean;
  rightDrawerMode: RightDrawerMode;
  rightDrawerUserIdOverride: number | null;
  rightDrawerWorkspaceUserUuidOverride: MessengerUuid | null;
  rightDrawerChatTarget?: RightDrawerChatScope;
  mutedStreamIds: Set<number>;
  usersMapForRightDrawer: Map<number, { full_name?: string; email?: string }>;
  workspaceRoute: WorkspaceMessengerRouteMatch | null;
}

export interface LayoutRightPanelShellResult {
  /** Shell title for RightDrawer header (panel purpose). */
  rightDrawerTitle: string;
  /** Entity title for RightPanel content (channel/user name). */
  rightPanelTitleResolved: string;
  participantsCount: number;
  onlineCount: number;
  workspaceRightPanelInfo: WorkspaceRightPanelInfoView | null;
  workspaceRightPanelStreamUuid: MessengerUuid | null;
  canScrollToMembers: boolean;
}

export function useLayoutRightPanelShell(
  params: UseLayoutRightPanelShellParams,
): LayoutRightPanelShellResult {
  const {
    streamsFromStore,
    dmsFromStore,
    streamsMap,
    activeStreamSlug,
    activeTopic,
    dmIdParam,
    currentUserId,
    rightDrawerOpen,
    rightDrawerMode,
    rightDrawerUserIdOverride,
    rightDrawerWorkspaceUserUuidOverride,
    rightDrawerChatTarget,
    usersMapForRightDrawer,
    workspaceRoute,
  } = params;
  const workspaceMessengerActive = workspaceRoute != null;

  const rightDrawerOverrideUser =
    rightDrawerUserIdOverride != null
      ? usersMapForRightDrawer.get(rightDrawerUserIdOverride)
      : null;
  const rightDrawerOverrideUserName = rightDrawerOverrideUser?.full_name?.trim();

  const { title: rightDrawerTitle } = useLayoutRightDrawerContext({
    streams: streamsFromStore,
    dms: dmsFromStore,
    streamsMap,
    activeStreamSlug,
    activeTopic,
    dmIdParam,
    currentUserId,
    rightDrawerMode,
    rightDrawerUserIdOverride,
    rightDrawerOverrideUserName,
    rightDrawerOpen,
  });

  const workspaceConversationsById = useChatsCatalog((state) => state.conversationsById);
  const workspaceStreamsById = useChatsCatalog((state) => state.streamsById);
  const workspaceCatalogOwnerKey = useChatsCatalog((state) => state.ownerKey);
  const workspaceTopicsById = useChatsCatalog((state) => state.topicsById);
  const workspaceTopicIds = useChatsCatalog((state) => state.topicIds);
  const workspaceStreamBindingsById = useChatsCatalog((state) => state.streamBindingsById);
  const workspaceStreamBindingIdsByStreamId = useChatsCatalog(
    (state) => state.streamBindingIdsByStreamId,
  );
  const workspaceUsersById = useUsersById();
  const workspaceUsersOwnerKey = useUsersOwnerKey();
  const workspaceSessions = useWorkspaceAuthStore((state) => state.sessions);
  const workspaceCurrentAccountId = useWorkspaceAuthStore((state) => state.currentAccountId);
  const workspaceRuntimeContext = useMemo(
    () =>
      selectCurrentWorkspaceRuntimeContext({
        sessions: workspaceSessions,
        currentAccountId: workspaceCurrentAccountId,
      }),
    [workspaceCurrentAccountId, workspaceSessions],
  );
  const workspaceCurrentUserUuid = workspaceRuntimeContext?.userUuid ?? null;
  const workspaceOwnerKey =
    workspaceRuntimeContext == null ? null : workspaceRuntimeOwnerKey(workspaceRuntimeContext);
  const workspacePanelRoute = useMemo<WorkspaceMessengerRouteMatch | null>(() => {
    if (rightDrawerChatTarget == null) return workspaceRoute;
    if (
      workspaceRoute == null ||
      workspaceRuntimeContext == null ||
      workspaceOwnerKey == null ||
      workspaceRoute.orgId !== workspaceRuntimeContext.organizationId ||
      workspaceRoute.projectId !== workspaceRuntimeContext.projectId ||
      workspaceCatalogOwnerKey !== workspaceOwnerKey
    ) {
      return null;
    }

    const { streamUuid } = rightDrawerChatTarget;
    if (
      rightDrawerChatTarget.ownerKey !== workspaceOwnerKey ||
      workspaceStreamsById[streamUuid] == null
    ) {
      return null;
    }
    if (
      (workspaceRoute.kind === "stream" || workspaceRoute.kind === "topic") &&
      workspaceRoute.streamUuid === streamUuid
    ) {
      return workspaceRoute;
    }
    return {
      kind: "stream",
      orgId: workspaceRoute.orgId,
      projectId: workspaceRoute.projectId,
      streamUuid,
    };
  }, [
    rightDrawerChatTarget,
    workspaceRoute,
    workspaceCatalogOwnerKey,
    workspaceOwnerKey,
    workspaceRuntimeContext,
    workspaceStreamsById,
  ]);
  const workspaceRightPanelStreamUuid =
    workspacePanelRoute?.kind === "stream" || workspacePanelRoute?.kind === "topic"
      ? workspacePanelRoute.streamUuid
      : null;
  const membersLoaded = useChatsCatalog(
    (state) =>
      workspaceRightPanelStreamUuid != null &&
      state.streamBindingsLoadedByStreamId[workspaceRightPanelStreamUuid] === true,
  );
  const [settledChatTarget, setSettledChatTarget] = useState<RightDrawerChatScope>();
  const onMembershipSettled = useCallback(
    () => setSettledChatTarget(rightDrawerChatTarget),
    [rightDrawerChatTarget],
  );
  useChatRouteMembership({
    route: workspacePanelRoute,
    enabled: rightDrawerOpen && rightDrawerChatTarget != null && rightDrawerMode === "info",
    onSettled: onMembershipSettled,
  });
  const canSelectWorkspaceProfile =
    workspaceRuntimeContext != null &&
    workspaceRoute?.orgId === workspaceRuntimeContext.organizationId &&
    workspaceRoute.projectId === workspaceRuntimeContext.projectId &&
    workspaceUsersOwnerKey === workspaceOwnerKey;
  const hasUnavailableProfileOverride =
    (rightDrawerWorkspaceUserUuidOverride?.trim().length ?? 0) > 0 && !canSelectWorkspaceProfile;
  const shouldSelectWorkspaceTopicMessages =
    workspaceMessengerActive && rightDrawerOpen && rightDrawerMode === "info";
  const workspaceMessagesById = useMessageIndex((state) =>
    shouldSelectWorkspaceTopicMessages &&
    workspaceOwnerKey != null &&
    state.ownerKey === workspaceOwnerKey
      ? state.messagesById
      : EMPTY_WORKSPACE_MESSAGES_BY_ID,
  );
  const workspaceTopicSortMode = useSettingsStore((state) => state.messengerSidebarSortMode);
  // Workspace right panel reads chat structure from messenger store and user cards
  // from the new user store.
  const workspaceRightPanelInfo = useMemo(() => {
    if (hasUnavailableProfileOverride) return null;
    return selectWorkspaceRightPanelInfoView(
      {
        conversationsById: workspaceConversationsById,
        streamsById: workspaceStreamsById,
        topicsById: workspaceTopicsById,
        topicIds: workspaceTopicIds,
        streamBindingsById: workspaceStreamBindingsById,
        streamBindingIdsByStreamId: workspaceStreamBindingIdsByStreamId,
      },
      {
        route: rightDrawerWorkspaceUserUuidOverride == null ? workspacePanelRoute : workspaceRoute,
        usersById: workspaceUsersById,
        fallbackTitle: rightDrawerTitle || t("chat.generalChat"),
        currentUserUuid: workspaceCurrentUserUuid,
        messagesById: workspaceMessagesById,
        sortMode: workspaceTopicSortMode,
        workspaceUserUuidOverride: rightDrawerWorkspaceUserUuidOverride,
        temporarilyNotConnectedText: t("workspaceMessenger.temporarilyNotConnected"),
      },
    );
  }, [
    hasUnavailableProfileOverride,
    rightDrawerTitle,
    workspaceConversationsById,
    workspacePanelRoute,
    workspaceRoute,
    workspaceStreamBindingIdsByStreamId,
    workspaceStreamBindingsById,
    workspaceStreamsById,
    workspaceTopicIds,
    workspaceTopicsById,
    workspaceCurrentUserUuid,
    workspaceMessagesById,
    workspaceTopicSortMode,
    rightDrawerWorkspaceUserUuidOverride,
    workspaceUsersById,
  ]);
  const effectiveWorkspaceRightPanelInfo = useMemo<WorkspaceRightPanelInfoView | null>(() => {
    if (!workspaceMessengerActive) return null;
    if (workspaceRightPanelInfo != null) return workspaceRightPanelInfo;
    return {
      kind: "channel",
      streamUuid: null,
      notificationMode: null,
      title: t("workspaceMessenger.temporarilyNotConnected"),
      color: null,
      description: null,
      participantsCount: 0,
      onlineCount: 0,
      members: [],
      topics: [],
    };
  }, [workspaceMessengerActive, workspaceRightPanelInfo]);

  const rightDrawerShellTitle = resolveLayoutRightPanelTitle(
    rightDrawerMode,
    t,
    effectiveWorkspaceRightPanelInfo?.kind ?? null,
  );
  const workspaceParticipantsCount =
    effectiveWorkspaceRightPanelInfo?.kind === "channel"
      ? effectiveWorkspaceRightPanelInfo.participantsCount
      : null;
  const workspaceOnlineCount =
    effectiveWorkspaceRightPanelInfo?.kind === "channel"
      ? effectiveWorkspaceRightPanelInfo.onlineCount
      : null;

  return {
    rightDrawerTitle: rightDrawerShellTitle,
    // Entity name for panel body; chat-context title is the fallback when info is absent.
    rightPanelTitleResolved: effectiveWorkspaceRightPanelInfo?.title ?? rightDrawerTitle,
    participantsCount: workspaceParticipantsCount ?? 0,
    onlineCount: workspaceOnlineCount ?? 0,
    workspaceRightPanelInfo: effectiveWorkspaceRightPanelInfo,
    workspaceRightPanelStreamUuid,
    canScrollToMembers:
      rightDrawerChatTarget == null || membersLoaded || settledChatTarget === rightDrawerChatTarget,
  };
}
