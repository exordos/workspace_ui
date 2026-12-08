import type { Messages } from "~/applications/messenger/model/messages/messages";
import type { OutgoingMessageView } from "~/applications/messenger/model/messages/messages-consumers";
import type {
  MessengerConversationId,
  MessengerMessage,
  MessengerUuid,
} from "~/applications/messenger/model/messenger.types";
import type { WorkspaceMessageAnchorFocusTarget } from "~/applications/messenger/pages/messenger/anchor-navigation/workspace-message-anchor-navigation.types";
import type {
  WorkspaceMessageFileReference,
  WorkspaceMessageMentionResolver,
} from "~/shared/lib/workspace-message-render/workspace-message-document.types";
import type {
  WorkspaceMessageListActions,
  WorkspaceMessageConversationReference,
  WorkspaceMessageMediaGalleryOpenRequest,
  WorkspaceMessageListPresentation,
} from "./workspace-message-list.types";

export type WorkspaceChatMessagesLoadErrorKind = "initial" | "refresh";

export interface ChatPageWorkspaceMessageListSectionProps {
  messagesLoading: boolean;
  hasInitialPayload: boolean;
  initialPositionReady: boolean;
  initialPositionCancelled?: boolean;
  onUserScrollInput?: () => void;
  messages: readonly MessengerMessage[]; // Снимок маршрута для состояний загрузки секции.
  messagesModel: Pick<Messages, "getWindow" | "subscribeWindow"> | null; // Подписка на текущее окно.
  outgoingMessages?: readonly OutgoingMessageView[];
  currentUserUuid: MessengerUuid;
  conversationId: MessengerConversationId;
  scrollToBottomKey: string | undefined;
  onLoadOlder: () => void;
  isLoadingOlder: boolean;
  isLoadingNewer: boolean;
  onLoadNewer: () => void;
  hasOlderMessages: boolean;
  hasNewerMessages: boolean;
  lastMessageUuid: MessengerUuid | null;
  onLoadLatestWindow: (lastMessageUuid: MessengerUuid) => Promise<void>;
  onCancelLatestWindowLoad: (targetMessageUuid: MessengerUuid) => void;
  onTailNavigationRequested: () => void;
  firstUnreadUuid: MessengerUuid | undefined;
  unreadCount: number;
  focusedMessageTarget?: WorkspaceMessageAnchorFocusTarget | null;
  anchorHandoffPending?: boolean;
  anchorNavigationActive?: boolean;
  onFocusedMessageApplied?: (target: WorkspaceMessageAnchorFocusTarget) => void;
  onFocusedMessageMissing?: (target: WorkspaceMessageAnchorFocusTarget) => void;
  selectionMode?: boolean;
  selectedMessageUuids?: ReadonlySet<MessengerUuid>;
  readRequestBoundaryMessageUuids?: ReadonlySet<MessengerUuid>;
  onUnreadMessagesVisible?: (messageUuids: MessengerUuid[]) => void;
  onUnreadMessagesAtBottom?: (messageUuids: MessengerUuid[]) => void;
  onRequestMessageKey?: WorkspaceMessageListActions["onRequestMessageKey"];
  onRequestSecretKey?: WorkspaceMessageListActions["onRequestSecretKey"];
  requestMessageKeyPending?: boolean;
  getKeyRequestActions?: WorkspaceMessageListActions["getKeyRequestActions"];
  getKeyServiceState?: WorkspaceMessageListActions["getKeyServiceState"];
  onReplySelectedMessages?: () => void;
  onReplyMessage?: (messageUuid: MessengerUuid, selectedText?: string) => void;
  onAddReplyMessage?: (messageUuid: MessengerUuid, selectedText?: string) => void;
  onForwardMessage?: (messageUuid: MessengerUuid, selectedText?: string) => void;
  messageWebOrigin?: string | null;
  onOpenMessagePermalink?: (path: string) => void;
  onOpenMessageInChat?: (messageUuid: MessengerUuid) => void;
  onOpenWorkspaceReference?: (reference: WorkspaceMessageConversationReference) => void;
  jitsiServerBaseUrl?: string | null;
  jitsiLocationName?: string | null;
  onOpenJitsiCall?: (url: string, locationName?: string) => void;
  onOpenMentionUser?: (userUuid: MessengerUuid) => void;
  onToggleMessageSelection?: (messageUuid: MessengerUuid) => void;
  onEditMessage?: (messageUuid: MessengerUuid) => void;
  onRequestDeleteMessage?: (messageUuid: MessengerUuid) => void;
  onCopyMessageLink?: (messageUuid: MessengerUuid) => void | Promise<void>;
  onCopyMessageText?: (messageUuid: MessengerUuid, selectedText?: string) => void | Promise<void>;
  onToggleMessageReaction?: (messageUuid: MessengerUuid, emojiName: string) => void | Promise<void>;
  onSetMessageStarred?: WorkspaceMessageListActions["onSetMessageStarred"];
  starredActionScope?: string;
  onDownloadFile?: (file: WorkspaceMessageFileReference) => void | Promise<void>;
  downloadOwnerKey?: string | null;
  onLoadWorkspaceFilePreview?: (
    file: WorkspaceMessageFileReference,
    signal: AbortSignal,
  ) => Promise<Blob>;
  onOpenWorkspaceMedia?: (
    file: WorkspaceMessageFileReference,
    gallery?: WorkspaceMessageMediaGalleryOpenRequest,
  ) => void | Promise<void>;
  onOpenUnsupportedFilePreview?: (file: WorkspaceMessageFileReference) => void;
  onRetryOutgoingMessage?: (placementUuid: MessengerUuid) => void;
  onRemoveOutgoingMessage?: (placementUuid: MessengerUuid) => void;
  messagesLoadError: WorkspaceChatMessagesLoadErrorKind | null;
  onRetryMessagesLoad: () => void;
  boundaryLoadFailed: boolean;
  onRetryBoundaryLoad: () => void;
  scrollToBottomAfterSendNonce: number;
  resolveAuthorLabel?: (authorUuid: MessengerUuid) => string | null | undefined;
  resolveTopicLabel?: (topicUuid: MessengerUuid) => string | null | undefined;
  presentation?: WorkspaceMessageListPresentation;
  resolveMention?: WorkspaceMessageMentionResolver;
}
