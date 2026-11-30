// Root app layout: window state and presentation for the selected Workspace session.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useNavigate, useLocation } from "react-router-dom";
import { useShallow } from "zustand/react/shallow";
import type { EncryptedChatInfoScreen } from "~/applications/messenger/features/chat-details/encrypted-chat-info/encrypted-chat-info.types";
import { selectMessengerSidebarActivityCounts } from "~/applications/messenger/features/sidebar/messenger-sidebar.lib";
import type {
  SidebarChat,
  SidebarSearchHandle,
  StreamWithLast,
} from "~/applications/messenger/features/sidebar/sidebar.types";
import { WorkspaceForwardMessageDialog } from "~/applications/messenger/features/timeline/forward/workspace-forward-message.ui";
import {
  selectHasUnreadPersonalDm,
  useChatsCatalog,
} from "~/applications/messenger/model/chats/chats";
import { useActivityStore } from "~/entities/activity/activity.model";
import {
  selectCurrentWorkspaceRuntimeContext,
  useWorkspaceAuthStore,
} from "~/entities/workspace-auth/workspace-auth.model";
import { JitsiActiveCallHost } from "~/features/jitsi-call/jitsi-call-shell.ui";
import { useSettingsStore } from "~/features/settings/settings.model";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import { parseWorkspaceMessengerRoute } from "~/shared/lib/workspace-messenger-route.lib";
import type { StreamEntryInternal } from "~/shared/types/sidebar-chat";
import {
  useRightDrawerStore,
  sameRightDrawerChatScope,
  type RightDrawerAccountScreen,
} from "~/widgets/right-panel/right-drawer.model";
import { useSearchModalStore } from "~/widgets/search-modal/search-modal.model";
import { getSectionFromPathname } from "~/widgets/top-bar/top-bar.lib";
import { useLayoutAppIconBadge } from "./layout-app-icon-badge.hook";
import { LayoutAppShell } from "./layout-app-shell.ui";
import { LayoutBootstrapErrorBanner } from "./layout-bootstrap-error-banner.ui";
import { shouldRenderChatShell } from "./layout-chat-shell.lib";
import { resolveLayoutConnectionBannerMessage } from "./layout-connection-banner.lib";
import { LayoutConnectionBanner } from "./layout-connection-banner.ui";
import { useConnectionHealthSnapshot } from "./layout-connection-health.hook";
import { useLayoutEscapeNavigation } from "./layout-escape-navigation.hook";
import { useLayoutLastMessengerRoutePersistence } from "./layout-last-messenger-route.hook";
import { LayoutLoadingGate } from "./layout-loading-gate.ui";
import { LayoutNotificationPermissionBanner } from "./layout-notification-permission-banner.ui";
import { shouldEnableLayoutNotificationPermission } from "./layout-notification-permission-ready.lib";
import { useLayoutNotificationPermission } from "./layout-notification-permission.hook";
import { useLayoutOnlineStatus } from "./layout-online-status.hook";
import { LayoutProfileShareLink } from "./layout-profile-share-link.ui";
import { useLayoutResetRightDrawerOnOwnerChange } from "./layout-reset-right-drawer-on-owner-change.hook";
import { useLayoutRightPanelShell } from "./layout-right-panel-shell.hook";
import { useLayoutShortcuts } from "./layout-shortcuts.hook";
import { resolveLayoutTopBannerKind } from "./layout-top-banner.lib";
import { useLayoutUnreadMentionsBootstrap } from "./layout-unread-mentions-bootstrap.hook";
import { useLayoutWindowBranding } from "./layout-window-branding.hook";
import { useLayoutWorkspaceIamCapabilities } from "./layout-workspace-iam-capabilities.hook";
import {
  useLayoutWorkspaceNotifications,
  type WorkspaceNotificationOwner,
} from "./layout-workspace-notifications.hook";
import { useZulipRateLimitCountdownSeconds } from "./layout-zulip-rate-limit-banner.hook";

const EMPTY_LEGACY_STREAMS: StreamWithLast[] = [];
const EMPTY_LEGACY_DMS: SidebarChat[] = [];
const EMPTY_LEGACY_STREAMS_MAP = new Map<number, StreamEntryInternal>();
const EMPTY_LEGACY_MUTED_STREAM_IDS = new Set<number>();
const EMPTY_USERS_MAP_FOR_RIGHT_DRAWER = new Map<number, { full_name?: string; email?: string }>();
const noBootstrapRetry = () => undefined;
const EMPTY_NOTIFICATION_OWNERS: readonly WorkspaceNotificationOwner[] = [];

// The app runtime owns retries. The shell only forwards the user's action.
export const Layout: React.FC<{
  retryWorkspaceBootstrap?: () => void;
  notificationOwners?: readonly WorkspaceNotificationOwner[];
}> = ({
  retryWorkspaceBootstrap = noBootstrapRetry,
  notificationOwners = EMPTY_NOTIFICATION_OWNERS,
}) => {
  const location = useLocation();
  const navigate = useNavigate();
  const {
    streamSlug,
    topicName,
    dmId: dmIdParam,
  } = useParams<{
    streamSlug?: string;
    topicName?: string;
    dmId?: string;
  }>();
  const activeStreamSlug = streamSlug ?? undefined;
  const activeTopic = topicName ?? null;

  const workspaceActivityCounts = useChatsCatalog(selectMessengerSidebarActivityCounts);
  const bootstrapError = useChatsCatalog((state) => state.error);
  const openCallsInSeparateWindow = useSettingsStore((state) => state.openCallsInSeparateWindow);
  const currentUserId = null;
  const streamsFromStore = EMPTY_LEGACY_STREAMS;
  const dmsFromStore = EMPTY_LEGACY_DMS;
  const streamsMap = EMPTY_LEGACY_STREAMS_MAP;
  const usersMapForRightDrawer = EMPTY_USERS_MAP_FOR_RIGHT_DRAWER;
  const mutedStreamIds = EMPTY_LEGACY_MUTED_STREAM_IDS;
  const unreadCountForCurrentInstance = workspaceActivityCounts.inboxCount ?? 0;
  const hasUnreadPersonalDm = useChatsCatalog(selectHasUnreadPersonalDm);
  const unreadMentionsOwnerKey = useActivityStore((state) => state.unreadMentionsOwnerKey);
  const unreadMentionsCount = useActivityStore((state) => state.unreadMentionsCount);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const sidebarSearchRef = useRef<SidebarSearchHandle>(null);
  const rightDrawerOpen = useRightDrawerStore((s) => s.open);
  const setRightDrawerOpen = useRightDrawerStore((s) => s.setOpen);
  const closeCurrentRightDrawer = useRightDrawerStore((s) => s.closeCurrent);
  const clearRightDrawer = useRightDrawerStore((s) => s.clearAll);
  const backRightDrawer = useRightDrawerStore((s) => s.back);
  const toggleRightDrawerChatInfo = useRightDrawerStore((s) => s.toggleChatInfo);
  const rightDrawerMode = useRightDrawerStore((s) => s.mode);
  const rightDrawerAccountScreen = useRightDrawerStore((s) => s.accountScreen);
  const rightDrawerChatScreen = useRightDrawerStore((s) => s.chatScreen);
  const openRightDrawerChatScreen = useRightDrawerStore((s) => s.openChatScreen);
  const resetRightDrawerChatScreens = useRightDrawerStore((s) => s.resetChatScreens);
  const rightDrawerActiveLayerKind = useRightDrawerStore((s) => s.layers.at(-1)?.kind ?? null);
  const rightDrawerCanGoBack = useRightDrawerStore(
    (s) => (s.layers.at(-1)?.screens.length ?? 0) > 1,
  );
  const rightDrawerUserIdOverride = useRightDrawerStore((s) => s.userIdOverride);
  const rightDrawerWorkspaceUserUuidOverride = useRightDrawerStore(
    (s) => s.workspaceUserUuidOverride,
  );
  const rightDrawerWorkspaceUserOwnerKey = useRightDrawerStore((s) => s.workspaceUserOwnerKey);
  const openRightDrawerInfo = useRightDrawerStore((s) => s.openInfo);
  const openRightDrawerUserProfile = useRightDrawerStore((s) => s.openUserProfile);
  const openWorkspaceUserProfile = useRightDrawerStore((s) => s.openWorkspaceUserProfile);
  const openRightDrawerSettings = useRightDrawerStore((s) => s.openSettings);
  const openRightDrawerPersonalInfo = useRightDrawerStore((s) => s.openPersonalInfo);
  const openRightDrawerAccountScreen = useRightDrawerStore((s) => s.openAccountScreen);

  const online = useLayoutOnlineStatus();
  const rateLimitSeconds = useZulipRateLimitCountdownSeconds(online);
  const connectionHealth = useConnectionHealthSnapshot();
  const connectionBannerMessage = useMemo(
    () => resolveLayoutConnectionBannerMessage(online, connectionHealth, rateLimitSeconds),
    [connectionHealth, online, rateLimitSeconds],
  );
  const workspaceMessengerRoute = useMemo(
    () => parseWorkspaceMessengerRoute(location.pathname),
    [location.pathname],
  );
  const workspaceMessengerActive = workspaceMessengerRoute != null;
  const currentReauthAccount = useWorkspaceAuthStore((state) =>
    state.reauthRequiredAccounts.find((account) => account.accountId === state.currentAccountId),
  );
  const currentWorkspaceRuntimeContext = useWorkspaceAuthStore(
    useShallow(selectCurrentWorkspaceRuntimeContext),
  );
  const workspaceRouteReady =
    workspaceMessengerRoute != null &&
    workspaceMessengerRoute.orgId === currentWorkspaceRuntimeContext?.organizationId &&
    workspaceMessengerRoute.projectId === currentWorkspaceRuntimeContext.projectId;
  const workspaceInstanceId = currentWorkspaceRuntimeContext?.instanceId ?? null;
  const currentWorkspaceOwnerKey =
    currentWorkspaceRuntimeContext == null
      ? null
      : workspaceRuntimeOwnerKey(currentWorkspaceRuntimeContext);
  const mentionsUnreadCount =
    unreadMentionsOwnerKey === currentWorkspaceOwnerKey ? (unreadMentionsCount ?? 0) : 0;

  useLayoutUnreadMentionsBootstrap(currentWorkspaceRuntimeContext);
  useLayoutWorkspaceIamCapabilities(currentWorkspaceRuntimeContext);

  useLayoutWindowBranding({
    unreadCount: currentReauthAccount == null ? unreadCountForCurrentInstance : 0,
    activeChatWindowTitle: "",
  });

  useLayoutAppIconBadge({
    personalDmUnread: hasUnreadPersonalDm ? 1 : 0,
    mentionsUnread: mentionsUnreadCount,
  });

  const openSearch = useSearchModalStore((s) => s.openModal);
  const handleAccountScreenChange = useCallback(
    (screen: RightDrawerAccountScreen) => {
      if (screen === "root") {
        backRightDrawer();
        return;
      }
      openRightDrawerAccountScreen(screen);
    },
    [backRightDrawer, openRightDrawerAccountScreen],
  );
  const handleOpenAccountAbout = useCallback(() => {
    openRightDrawerAccountScreen("about");
  }, [openRightDrawerAccountScreen]);

  useLayoutResetRightDrawerOnOwnerChange({
    currentOwnerKey: currentWorkspaceOwnerKey,
    closeRightDrawer: clearRightDrawer,
  });

  const showFullscreenLoader = false;
  const showConnectionBlocked = false;

  useLayoutWorkspaceNotifications({
    enabled:
      workspaceRouteReady ||
      (workspaceMessengerRoute != null &&
        workspaceMessengerRoute.orgId === currentReauthAccount?.organizationId &&
        workspaceMessengerRoute.projectId === currentReauthAccount.projectId),
    conversationVisible: currentReauthAccount == null,
    owners: notificationOwners,
    navigate,
    pathname: location.pathname,
  });

  const workspaceNotificationScopeKey =
    workspaceRouteReady && currentWorkspaceRuntimeContext != null
      ? workspaceRuntimeOwnerKey(currentWorkspaceRuntimeContext)
      : null;
  const notificationPermissionReady = shouldEnableLayoutNotificationPermission({
    workspaceScopeKey: workspaceNotificationScopeKey,
    workspaceMessengerActive,
  });

  const notificationPermission = useLayoutNotificationPermission({
    enabled: notificationPermissionReady,
    organizationId: workspaceMessengerActive ? workspaceNotificationScopeKey : null,
  });

  useLayoutLastMessengerRoutePersistence(workspaceInstanceId);

  const activeSection = getSectionFromPathname(location.pathname);
  const shouldShowChatShell =
    currentReauthAccount == null && shouldRenderChatShell(location.pathname, activeSection);
  useLayoutShortcuts({
    enabled: shouldShowChatShell,
    activeSection,
    rightDrawerOpen,
    setRightDrawerOpen,
    setSidebarOpen,
    sidebarOpen,
    sidebarSearchRef,
  });

  useLayoutEscapeNavigation({
    enabled: shouldShowChatShell,
    pathname: location.pathname,
    navigate,
    sidebarSearchRef,
  });

  const {
    rightDrawerTitle,
    rightPanelTitleResolved,
    participantsCount,
    onlineCount,
    workspaceRightPanelInfo,
  } = useLayoutRightPanelShell({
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
    rightDrawerWorkspaceUserOwnerKey,
    mutedStreamIds,
    usersMapForRightDrawer,
    workspaceRoute: workspaceMessengerRoute,
  });

  let rightDrawerChatStreamUuid: string | null | undefined = null;
  if (workspaceMessengerRoute?.kind === "stream" || workspaceMessengerRoute?.kind === "topic") {
    rightDrawerChatStreamUuid = workspaceMessengerRoute.streamUuid;
  } else if (
    workspaceRightPanelInfo?.kind === "channel" ||
    workspaceRightPanelInfo?.kind === "directPrivate"
  ) {
    rightDrawerChatStreamUuid = workspaceRightPanelInfo.streamUuid;
  }
  const rightDrawerRuntimeGeneration = currentWorkspaceRuntimeContext?.runtimeGeneration;
  const rightDrawerChatScope = useMemo(
    () =>
      workspaceRouteReady &&
      currentWorkspaceOwnerKey != null &&
      rightDrawerRuntimeGeneration != null &&
      rightDrawerChatStreamUuid != null
        ? {
            ownerKey: currentWorkspaceOwnerKey,
            runtimeGeneration: rightDrawerRuntimeGeneration,
            streamUuid: rightDrawerChatStreamUuid,
          }
        : null,
    [
      workspaceRouteReady,
      currentWorkspaceOwnerKey,
      rightDrawerRuntimeGeneration,
      rightDrawerChatStreamUuid,
    ],
  );
  const scopedRightDrawerChatScreen = sameRightDrawerChatScope(
    rightDrawerChatScreen,
    rightDrawerChatScope,
  )
    ? rightDrawerChatScreen
    : null;
  useEffect(() => {
    resetRightDrawerChatScreens(rightDrawerChatScope);
  }, [resetRightDrawerChatScreens, rightDrawerChatScope]);
  const handleChatScreenChange = useCallback(
    (screen: EncryptedChatInfoScreen, keyUuid?: string) => {
      if (rightDrawerChatScope != null)
        openRightDrawerChatScreen({ ...rightDrawerChatScope, screen, keyUuid });
    },
    [rightDrawerChatScope, openRightDrawerChatScreen],
  );

  const topBannerKind = useMemo(
    () => resolveLayoutTopBannerKind(connectionBannerMessage, notificationPermission.visible),
    [connectionBannerMessage, notificationPermission.visible],
  );

  return (
    <div className="relative flex h-screen max-h-[100dvh] min-h-app-shell w-full min-w-app-shell-min flex-col overflow-hidden bg-bg text-text-primary">
      {topBannerKind === "connection" ? (
        <LayoutConnectionBanner
          online={online}
          health={connectionHealth}
          rateLimitSeconds={rateLimitSeconds}
        />
      ) : null}
      <LayoutBootstrapErrorBanner
        error={shouldShowChatShell ? bootstrapError : null}
        onRetry={retryWorkspaceBootstrap}
      />
      {topBannerKind === "notification-permission" ? (
        <LayoutNotificationPermissionBanner
          enabling={notificationPermission.enabling}
          onEnable={notificationPermission.enable}
          onDismiss={notificationPermission.dismiss}
        />
      ) : null}
      <JitsiActiveCallHost
        openInSeparateWindow={openCallsInSeparateWindow}
        ownerKey={currentWorkspaceOwnerKey}
      />
      <LayoutProfileShareLink
        runtimeContext={currentWorkspaceRuntimeContext}
        routeReady={workspaceRouteReady}
      />
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <LayoutLoadingGate
          showFullscreenLoader={showFullscreenLoader}
          showConnectionBlocked={showConnectionBlocked}
        >
          <LayoutAppShell
            reauthAccount={currentReauthAccount}
            openSearch={openSearch}
            rightDrawerOpen={rightDrawerOpen}
            rightDrawerChatInfoOpen={rightDrawerOpen && rightDrawerActiveLayerKind === "chat-info"}
            setRightDrawerOpen={setRightDrawerOpen}
            toggleRightDrawerChatInfo={toggleRightDrawerChatInfo}
            closeCurrentRightDrawer={closeCurrentRightDrawer}
            openRightDrawerInfo={openRightDrawerInfo}
            openRightDrawerUserProfile={openRightDrawerUserProfile}
            openWorkspaceUserProfile={openWorkspaceUserProfile}
            shouldShowChatShell={shouldShowChatShell}
            pathname={location.pathname}
            sidebarOpen={sidebarOpen}
            sidebarSearchRef={sidebarSearchRef}
            rightDrawerMode={rightDrawerMode}
            rightDrawerAccountScreen={rightDrawerAccountScreen}
            rightDrawerChatScreen={scopedRightDrawerChatScreen}
            onChatScreenChange={handleChatScreenChange}
            rightDrawerCanGoBack={rightDrawerCanGoBack}
            onCloseRightDrawer={closeCurrentRightDrawer}
            onBackRightDrawer={rightDrawerCanGoBack ? backRightDrawer : undefined}
            rightDrawerTitle={rightDrawerTitle}
            rightPanelTitle={rightPanelTitleResolved}
            participantsCount={participantsCount}
            onlineCount={onlineCount}
            workspaceRightPanelInfo={workspaceRightPanelInfo}
            onOpenSettingsDrawer={openRightDrawerSettings}
            onOpenAboutDrawer={handleOpenAccountAbout}
            onOpenPersonalInfoDrawer={openRightDrawerPersonalInfo}
            onAccountScreenChange={handleAccountScreenChange}
          />
        </LayoutLoadingGate>
      </div>
      {currentReauthAccount == null && <WorkspaceForwardMessageDialog />}
    </div>
  );
};
