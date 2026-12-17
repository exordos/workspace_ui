import type { EncryptedChatInfoScreen } from "~/applications/messenger/features/chat-details/encrypted-chat-info/encrypted-chat-info.types";
import type { SidebarSearchHandle } from "~/applications/messenger/features/sidebar/sidebar.types";
import type {
  RightDrawerAccountScreen,
  RightDrawerChatScreen,
  RightDrawerMode,
} from "~/widgets/right-panel/right-drawer.model";
import type { WorkspaceRightPanelInfoView } from "~/widgets/right-panel/right-panel.types";
import type { RefObject } from "react";

export interface LayoutMainWorkspaceProps {
  shouldShowChatShell: boolean;
  pathname: string;
  sidebarOpen: boolean;
  sidebarSearchRef: RefObject<SidebarSearchHandle | null>;
  rightDrawerOpen: boolean;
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
