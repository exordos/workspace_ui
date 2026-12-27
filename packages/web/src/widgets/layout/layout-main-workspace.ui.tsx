import React from "react";
import { Outlet } from "react-router-dom";
import { SidebarShell } from "~/applications/messenger/features/sidebar/sidebar-shell.ui";
import {
  WorkspaceAudioBar,
  WorkspaceAudioProvider,
} from "~/applications/messenger/features/timeline/workspace-message-audio.ui";
import { useChatsCatalog } from "~/applications/messenger/model/chats/chats";
import { useTranslation } from "~/i18n/i18n";
import { RightDrawer } from "~/widgets/right-panel/right-drawer.ui";
import { RightPanelShell as RightPanel } from "~/widgets/right-panel/right-panel-shell.ui";
import {
  resolveLayoutChatScreenTitle,
  resolveLayoutAccountScreenTitle,
} from "./layout-right-drawer-title.lib";
import type { LayoutMainWorkspaceProps } from "./layout-main-workspace.types";

export const LayoutMainWorkspace = React.memo(function LayoutMainWorkspace({
  shouldShowChatShell,
  pathname,
  sidebarOpen,
  sidebarSearchRef,
  rightDrawerOpen,
  rightDrawerMode,
  rightDrawerAccountScreen,
  rightDrawerChatScreen,
  onChatScreenChange,
  onMembersScroll,
  rightDrawerCanGoBack,
  onCloseRightDrawer,
  onBackRightDrawer,
  rightDrawerTitle,
  rightPanelTitle,
  participantsCount,
  onlineCount,
  workspaceRightPanelInfo,
  onOpenSettingsDrawer,
  onOpenAboutDrawer,
  onOpenPersonalInfoDrawer,
  onAccountScreenChange,
}: LayoutMainWorkspaceProps) {
  const { t } = useTranslation();
  const showRightPanel =
    rightDrawerOpen &&
    (rightDrawerMode === "settings" ||
      rightDrawerMode === "user-menu" ||
      rightDrawerMode === "about" ||
      rightDrawerMode === "personal-info" ||
      shouldShowChatShell);
  const accountDrawerTitle =
    resolveLayoutAccountScreenTitle(rightDrawerAccountScreen, t) ??
    resolveLayoutChatScreenTitle(rightDrawerChatScreen?.screen, t) ??
    rightDrawerTitle;
  const showAccountMenuRows =
    (rightDrawerMode === "user-menu" || rightDrawerMode === "settings") &&
    rightDrawerAccountScreen !== "about" &&
    rightDrawerAccountScreen !== "personal-info";
  const infoStreamUuid =
    workspaceRightPanelInfo?.kind === "channel" || workspaceRightPanelInfo?.kind === "directPrivate"
      ? workspaceRightPanelInfo.streamUuid
      : null;
  const showEncryptedMenuRows = useChatsCatalog(
    (state) =>
      rightDrawerMode === "info" &&
      infoStreamUuid != null &&
      state.streamsById[infoStreamUuid]?.encryption === true,
  );
  const showChannelInfo =
    rightDrawerMode === "info" &&
    workspaceRightPanelInfo?.kind === "channel" &&
    (rightDrawerChatScreen == null || rightDrawerChatScreen.screen === "info");

  return (
    <WorkspaceAudioProvider
      enabled={shouldShowChatShell}
      className="flex min-h-0 flex-1 items-stretch justify-center"
    >
      <div className="flex min-h-0 w-full min-w-0 gap-1">
        {shouldShowChatShell && sidebarOpen && (
          <SidebarShell
            searchRef={sidebarSearchRef}
            pathname={pathname}
            sidebarResize={{
              side: "left",
              label: t("layout.resizeSidebar"),
              name: "workspace-sidebar-width",
            }}
          />
        )}
        <main
          className="flex min-h-0 min-w-0 flex-1 items-stretch justify-start overflow-hidden"
          data-focus-zone="main"
          role="main"
          aria-label={t("nav.messenger")}
        >
          {shouldShowChatShell ? (
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              {!sidebarOpen && <WorkspaceAudioBar />}
              <Outlet />
            </div>
          ) : (
            <Outlet />
          )}
        </main>
        {showRightPanel && (
          <RightDrawer
            onClose={onCloseRightDrawer}
            onBack={rightDrawerCanGoBack ? onBackRightDrawer : undefined}
            title={accountDrawerTitle}
            contentFlush={showAccountMenuRows || showEncryptedMenuRows || showChannelInfo}
          >
            <RightPanel
              onClose={onCloseRightDrawer}
              mode={rightDrawerMode}
              title={rightPanelTitle}
              participantsCount={participantsCount}
              onlineCount={onlineCount}
              workspaceInfo={workspaceRightPanelInfo}
              accountScreen={rightDrawerAccountScreen ?? "root"}
              chatScreen={rightDrawerChatScreen?.screen}
              selectedLocalKeyUuid={rightDrawerChatScreen?.keyUuid}
              onChatScreenChange={onChatScreenChange}
              onMembersScroll={onMembersScroll}
              onAccountScreenChange={onAccountScreenChange}
              onOpenSettingsDrawer={onOpenSettingsDrawer}
              onOpenAboutDrawer={onOpenAboutDrawer}
              onOpenPersonalInfoDrawer={onOpenPersonalInfoDrawer}
            />
          </RightDrawer>
        )}
      </div>
    </WorkspaceAudioProvider>
  );
});
