export interface OpenRightDrawerInfoOptions {
  streamUuid?: string;
  section?: "members";
}

export interface RightDrawerContextValue {
  open: boolean;
  chatInfoOpen?: boolean;
  setOpen: (open: boolean) => void;
  toggleChatInfo: () => void;
  closeCurrent: () => void;
  openInfo?: (options?: OpenRightDrawerInfoOptions) => void;
  openUserProfile?: (userId: number) => void;
  openWorkspaceUserProfile?: (userUuid: string) => void;
}
