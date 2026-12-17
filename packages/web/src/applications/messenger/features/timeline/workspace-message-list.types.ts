import type { EncryptedChatServiceState } from "~/applications/messenger/features/decrypted-message/encrypted-chat-message/encrypted-chat-service-actions.lib";
import type { OutgoingMessageView } from "~/applications/messenger/model/messages/messages-consumers";
import type {
  MessengerConversationId,
  MessengerMessage,
  MessengerUuid,
} from "~/applications/messenger/model/messenger.types";
import type {
  WorkspaceMessageFileReference,
  WorkspaceMessageMentionResolver,
} from "~/shared/lib/workspace-message-render/workspace-message-document.types";
import type {
  WorkspaceSecretUrnReference,
  WorkspaceUrnReference,
} from "~/shared/lib/workspace-reference-urn.lib";
import type { WorkspaceMessageBubbleQuickActionsConfig } from "./workspace-message-bubble-quick-actions.ui";
import type { WorkspaceQuoteRenderMode } from "./workspace-message-quote.types";

export interface WorkspaceMessageAnchorFocusTarget {
  intentId: number;
  messageUuid: MessengerUuid;
  focusAttempt: number;
}

export interface WorkspaceMessageAnchorPreviewPresentation {
  intentId: number;
  messageUuid: MessengerUuid;
  phase: "staged" | "loading-window" | "awaiting-dom" | "failed";
  previewMessage: MessengerMessage | null;
}

export type WorkspaceMessageConversationReference = Extract<
  WorkspaceUrnReference,
  { kind: "stream" } | { kind: "topic" }
>;

export interface WorkspaceMessageMediaGalleryItem {
  messageUuid: MessengerUuid;
  file: WorkspaceMessageFileReference;
  encryptedSource?: { streamUuid: MessengerUuid; keyUuid: MessengerUuid };
}

export interface WorkspaceMessageMediaGalleryOpenRequest {
  items: readonly WorkspaceMessageMediaGalleryItem[];
  startIndex: number;
  subscribeInvalidation?: (invalidate: () => void) => () => void;
}

export interface WorkspaceMessageListActions {
  jitsiServerBaseUrl?: string | null;
  jitsiLocationName?: string | null;
  getKeyRequestActions?: (
    message: MessengerMessage,
  ) => readonly { label: string; onClick: () => void; disabled?: boolean }[];
  getKeyServiceState?: (message: MessengerMessage) => EncryptedChatServiceState | null;
  resolveKeyRequestMessage?: (messageUuid: MessengerUuid) => MessengerMessage | null;
  onRequestMessageKey?: (messageUuid: MessengerUuid) => void | Promise<void>;
  onRequestSecretKey?: (
    messageUuid: MessengerUuid,
    reference: WorkspaceSecretUrnReference,
    allowUsableKey?: boolean,
  ) => void | Promise<void>;
  requestMessageKeyPending?: boolean;
  onReplyMessage?: (messageUuid: MessengerUuid, selectedText?: string) => void;
  onAddReplyMessage?: (messageUuid: MessengerUuid, selectedText?: string) => void;
  onForwardMessage?: (messageUuid: MessengerUuid, selectedText?: string) => void;
  messageWebOrigin?: string | null;
  onOpenMessagePermalink?: (path: string) => void;
  onOpenMessageInChat?: (messageUuid: MessengerUuid) => void;
  onOpenWorkspaceReference?: (reference: WorkspaceMessageConversationReference) => void;
  onOpenAuthorProfile?: (userUuid: MessengerUuid) => void;
  onMentionAuthor?: (userUuid: MessengerUuid) => void;
  onOpenJitsiCall?: (url: string, locationName?: string) => void;
  onToggleMessageSelection?: (messageUuid: MessengerUuid) => void;
  onEditMessage?: (messageUuid: MessengerUuid) => void;
  onRequestDeleteMessage?: (messageUuid: MessengerUuid) => void;
  onCopyMessageLink?: (messageUuid: MessengerUuid) => void | Promise<void>;
  onCopyMessageText?: (messageUuid: MessengerUuid, selectedText?: string) => void | Promise<void>;
  onToggleMessageReaction?: (messageUuid: MessengerUuid, emojiName: string) => void | Promise<void>;
  onSetMessageStarred?: (messageUuid: MessengerUuid, starred: boolean) => void | Promise<void>;
  onOpenMentionUser?: (userUuid: MessengerUuid) => void;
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
}

export interface WorkspaceMessageListServerItem {
  kind: "server";
  key: string;
  message: MessengerMessage;
  createdAt: string;
  authorUuid: MessengerUuid;
  isOwn: boolean;
  read: boolean;
}

export interface WorkspaceMessageListOutgoingItem {
  kind: "outgoing";
  key: string;
  message: OutgoingMessageView;
  createdAt: string;
  authorUuid: MessengerUuid;
  isOwn: true;
  read: true;
}

export type WorkspaceMessageListItem =
  WorkspaceMessageListServerItem | WorkspaceMessageListOutgoingItem;

export interface WorkspaceMessageListPresentation {
  serviceMessages?: "all" | "account";
  topicDividers?: boolean;
  topicLabels?: boolean;
  quoteRenderMode?: WorkspaceQuoteRenderMode;
  quickActions?: WorkspaceMessageBubbleQuickActionsConfig;
}

export interface WorkspaceMessageListProps {
  messages: readonly MessengerMessage[];
  outgoingMessages?: readonly OutgoingMessageView[];
  currentUserUuid: MessengerUuid;
  conversationId: MessengerConversationId;
  initialPositionReady?: boolean;
  initialPositionCancelled?: boolean;
  onUserScrollInput?: () => void;
  scrollToBottomKey?: string;
  scrollToBottomAfterSendNonce?: number;
  firstUnreadUuid?: MessengerUuid;
  unreadCount?: number;
  focusedMessageTarget?: WorkspaceMessageAnchorFocusTarget | null;
  anchorHandoffPending?: boolean;
  anchorNavigationActive?: boolean;
  onFocusedMessageApplied?: (target: WorkspaceMessageAnchorFocusTarget) => void;
  onFocusedMessageMissing?: (target: WorkspaceMessageAnchorFocusTarget) => void;
  onReplySelectedMessages?: () => void;
  selectionMode?: boolean;
  selectedMessageUuids?: ReadonlySet<MessengerUuid>;
  readRequestBoundaryMessageUuids?: ReadonlySet<MessengerUuid>;
  isLoadingOlder?: boolean;
  isLoadingNewer?: boolean;
  hasOlderMessages?: boolean;
  hasNewerMessages?: boolean;
  lastMessageUuid?: MessengerUuid | null;
  onLoadOlder?: () => void;
  onLoadNewer?: () => void;
  onLoadLatestWindow?: (lastMessageUuid: MessengerUuid) => void | Promise<void>;
  onCancelLatestWindowLoad?: (lastMessageUuid: MessengerUuid) => void;
  onTailNavigationRequested?: () => void;
  onUnreadMessagesVisible?: (messageUuids: MessengerUuid[]) => void;
  onUnreadMessagesAtBottom?: (messageUuids: MessengerUuid[]) => void;
  resolveAuthorLabel?: (authorUuid: MessengerUuid) => string | null | undefined;
  resolveTopicLabel?: (topicUuid: MessengerUuid) => string | null | undefined;
  presentation?: WorkspaceMessageListPresentation;
  resolveMention?: WorkspaceMessageMentionResolver;
  actions?: WorkspaceMessageListActions;
}
