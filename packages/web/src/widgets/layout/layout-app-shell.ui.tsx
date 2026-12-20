import React from "react";
import { WorkspaceCallInvitesHost } from "~/applications/messenger/features/calls/workspace-call-incoming.ui";
import { WorkspaceCallHost } from "~/applications/messenger/features/calls/workspace-call.ui";
import type { EncryptedChatInfoScreen } from "~/applications/messenger/features/chat-details/encrypted-chat-info/encrypted-chat-info.types";
import type { SidebarSearchHandle } from "~/applications/messenger/features/sidebar/sidebar.types";
import type { WorkspaceReauthRequiredAccount } from "~/entities/workspace-auth/workspace-auth.model";
import { JitsiIncomingInviteHost } from "~/features/jitsi-call/jitsi-call-shell.ui";
import { MediaViewerOverlay } from "~/features/media-viewer/media-viewer-overlay.ui";
import { WorkspaceLoginForm } from "~/features/workspace-login/workspace-login-form.ui";
import { OpenSearchContext } from "~/shared/contexts/open-search";
import { RightDrawerContext } from "~/shared/contexts/right-drawer";
import type { OpenRightDrawerInfoOptions } from "~/shared/contexts/right-drawer.types";
import { brand } from "~/shared/lib/brand";
import type {
  RightDrawerAccountScreen,
  RightDrawerChatScreen,
  RightDrawerMode,
} from "~/widgets/right-panel/right-drawer.model";
import type { WorkspaceRightPanelInfoView } from "~/widgets/right-panel/right-panel.types";
import { TopBar } from "~/widgets/top-bar/top-bar.ui";
import { LayoutMainWorkspace } from "./layout-main-workspace.ui";

export interface LayoutAppShellProps {
  reauthAccount?: WorkspaceReauthRequiredAccount | null;
  openSearch: () => void;
  rightDrawerOpen: boolean;
  rightDrawerChatInfoOpen: boolean;
  setRightDrawerOpen: (open: boolean) => void;
  toggleRightDrawerChatInfo: () => void;
  closeCurrentRightDrawer: () => void;
  openRightDrawerInfo: (options?: OpenRightDrawerInfoOptions) => void;
  openRightDrawerUserProfile: (userId: number) => void;
  openWorkspaceUserProfile: (userUuid: string) => void;
  shouldShowChatShell: boolean;
  pathname: string;
  sidebarOpen: boolean;
  sidebarSearchRef: React.RefObject<SidebarSearchHandle | null>;
  rightDrawerMode: RightDrawerMode;
  rightDrawerAccountScreen: RightDrawerAccountScreen | null;
  rightDrawerChatScreen?: RightDrawerChatScreen | null;
  onChatScreenChange?: (screen: EncryptedChatInfoScreen, keyUuid?: string) => void;
  onMembersScroll?: () => void;
  rightDrawerCanGoBack: boolean;
  onCloseRightDrawer: () => void;
  /** Shell back control for the active layer's internal screen history. */
  onBackRightDrawer?: () => void;
  /** Shell title shown next to the drawer close button. */
  rightDrawerTitle: string;
  rightPanelTitle: string;
  participantsCount: number;
  onlineCount: number;
  workspaceRightPanelInfo: WorkspaceRightPanelInfoView | null;
  onOpenSettingsDrawer: () => void;
  onOpenAboutDrawer: () => void;
  onOpenPersonalInfoDrawer?: () => void;
  onAccountScreenChange: (screen: RightDrawerAccountScreen) => void;
}

export const LayoutAppShell = React.memo<LayoutAppShellProps>(function LayoutAppShell({
  reauthAccount,
  openSearch,
  rightDrawerOpen,
  rightDrawerChatInfoOpen,
  setRightDrawerOpen,
  toggleRightDrawerChatInfo,
  closeCurrentRightDrawer,
  openRightDrawerInfo,
  openRightDrawerUserProfile,
  openWorkspaceUserProfile,
  shouldShowChatShell,
  pathname,
  sidebarOpen,
  sidebarSearchRef,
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
}) {
  return (
    <OpenSearchContext.Provider value={openSearch}>
      <RightDrawerContext.Provider
        value={{
          open: rightDrawerOpen,
          chatInfoOpen: rightDrawerChatInfoOpen,
          setOpen: setRightDrawerOpen,
          toggleChatInfo: toggleRightDrawerChatInfo,
          closeCurrent: closeCurrentRightDrawer,
          openInfo: openRightDrawerInfo,
          openUserProfile: openRightDrawerUserProfile,
          openWorkspaceUserProfile,
        }}
      >
        <div
          className="flex min-h-0 w-full flex-1 flex-col items-stretch overflow-hidden bg-bg text-text-primary"
          role="application"
          aria-label={brand.appName}
        >
          {reauthAccount == null && <MediaViewerOverlay />}
          {reauthAccount == null && <JitsiIncomingInviteHost />}
          {reauthAccount == null && <WorkspaceCallInvitesHost />}
          <TopBar reauthRequired={reauthAccount != null} />
          {reauthAccount == null && (
            <WorkspaceCallHost hasSidebar={shouldShowChatShell && sidebarOpen} />
          )}
          {reauthAccount != null ? (
            <main
              id="main-content"
              tabIndex={-1}
              className="flex min-h-0 flex-1 flex-col overflow-y-auto"
            >
              <WorkspaceLoginForm key={reauthAccount.accountId} reauthAccount={reauthAccount} />
            </main>
          ) : (
            <LayoutMainWorkspace
              shouldShowChatShell={shouldShowChatShell}
              pathname={pathname}
              sidebarOpen={sidebarOpen}
              sidebarSearchRef={sidebarSearchRef}
              rightDrawerOpen={rightDrawerOpen}
              rightDrawerMode={rightDrawerMode}
              rightDrawerAccountScreen={rightDrawerAccountScreen}
              rightDrawerChatScreen={rightDrawerChatScreen}
              onChatScreenChange={onChatScreenChange}
              onMembersScroll={onMembersScroll}
              rightDrawerCanGoBack={rightDrawerCanGoBack}
              onCloseRightDrawer={onCloseRightDrawer}
              onBackRightDrawer={onBackRightDrawer}
              rightDrawerTitle={rightDrawerTitle}
              rightPanelTitle={rightPanelTitle}
              participantsCount={participantsCount}
              onlineCount={onlineCount}
              workspaceRightPanelInfo={workspaceRightPanelInfo}
              onOpenSettingsDrawer={onOpenSettingsDrawer}
              onOpenAboutDrawer={onOpenAboutDrawer}
              onOpenPersonalInfoDrawer={onOpenPersonalInfoDrawer}
              onAccountScreenChange={onAccountScreenChange}
            />
          )}
        </div>
      </RightDrawerContext.Provider>
    </OpenSearchContext.Provider>
  );
});
