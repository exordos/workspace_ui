/**
 * Types for the message composer widget.
 */
import type { LoadWorkspaceFilePreview } from "~/applications/messenger/features/timeline/messenger-workspace-message-file-preview.hook";
import type { MessengerSendOptions } from "~/applications/messenger/model/messages/outgoing/messenger-outbox.types";
import type { AiMessageContext, AiReplyRequest } from "~/features/ai-reply/ai-reply.types";
import type {
  WorkspaceMessageFileReference,
  WorkspaceMessageMentionResolver,
} from "~/shared/lib/workspace-message-render/workspace-message-document.types";
import type { WorkspaceReplyTab } from "./reply/workspace-reply.types";
import type { RefObject, ReactNode } from "react";

interface ReplyQuoteBase {
  content: string;
  sender_full_name: string;
  permalinkUrl: string | null;
}

export type ReplyQuote =
  | (ReplyQuoteBase & {
      id: number | string;
      sender_id?: number;
      quoteFormat?: "zulip";
    })
  | (ReplyQuoteBase & {
      id: string;
      /** Workspace author UUID used to build a user mention in a reply header. */
      sender_uuid: string;
      quoteFormat: "workspace";
    });

export interface ComposerUploadProgress {
  completed: number;
  total: number;
  activeFileName: string | null;
}

export interface ScheduledComposerMessage {
  id: string;
  content: string;
  subject: string;
  files: File[];
  sendAt: number;
}

export interface ComposerEditSession {
  messageId: number;
  initialMarkdown: string;
  /** Keeps Workspace reply controls visible while editing a restored reply message. */
  preserveWorkspaceReplyContext?: boolean;
  /** Changes when the active restored reply tab changes. */
  sessionKey?: string;
}

export type MessageComposerActionMode = "enabled" | "unsupported";

export interface MessageComposerActionCapability {
  mode: MessageComposerActionMode;
  unsupportedText?: string;
}

export interface MessageComposerSendResult {
  shouldClearComposer?: boolean;
}

export type MessageComposerAttachmentStatus =
  | "validating"
  | "queued"
  | "uploading"
  | "ready"
  | "error";

export interface MessageComposerAttachmentView {
  localId: string;
  fileName: string;
  sizeBytes: number;
  contentType: string;
  previewUrl: string | null;
  mediaUrl?: string | null; // Local URL for opening image or video.
  status: MessageComposerAttachmentStatus;
  loadedBytes: number;
  totalBytes: number | null;
  error: string | null;
  retryable: boolean;
  previewMarkdown?: string;
  /** Existing Workspace file restored from the message being edited. */
  workspaceFile?: WorkspaceMessageFileReference;
}

export type MessageComposerReplyClearReason = "manual" | "submit";

// Capabilities keep the old composer layout while each backend controls action availability.
// Unsupported Workspace actions stay visible through explicit placeholders without legacy API calls.
export interface MessageComposerCapabilities {
  upload?: MessageComposerActionCapability;
  savedSnippets?: MessageComposerActionCapability;
  preview?: MessageComposerActionCapability;
  mentions?: MessageComposerActionCapability;
  scheduledSend?: MessageComposerActionCapability;
}

/**
 * Where the composer is writing, so that @mention suggestions can be ordered by
 * who is present here rather than by the order the users store happens to hold.
 */
export interface ComposerMentionContextInput {
  streamUuid?: string | null;
  conversationId?: string | null;
  selfUserUuid?: string | null;
}

export interface MessageComposerProps {
  onCreatePoll?: () => void;
  onSend?: (
    content: string,
    subject?: string,
    files?: File[],
    options?: MessengerSendOptions,
  ) => void | MessageComposerSendResult | Promise<void | MessageComposerSendResult>;
  // Sends a sticker separately without consuming the current draft.
  onSendSticker?: (content: string) => void | Promise<void>;
  /** In after-acceptance mode the owner keeps the sent draft and the editor only clears its display. */
  optimisticClearOnSend?: boolean | "after-acceptance";
  onComposerAttachmentsChange?: (attachments: readonly MessageComposerAttachmentView[]) => void;
  /** Enables externally owned attachments for Workspace upload-before-send. */
  attachments?: readonly MessageComposerAttachmentView[];
  attachmentsBlockSend?: boolean;
  onAddAttachments?: (files: readonly File[]) => void;
  onRemoveAttachment?: (localId: string) => void;
  onOpenComposerMedia?: (
    localId: string,
    attachments: readonly MessageComposerAttachmentView[],
  ) => void;
  onRetryAttachment?: (localId: string) => void;
  onSubmitEdit?: (messageId: number, content: string) => void | Promise<void>;
  onCancelEdit?: () => void;
  onCreateCallLink?: () => string | null;
  onCancelUpload?: () => void;
  disabled?: boolean;
  /** Prevents terminal submit while keeping the composer input editable. */
  sendDisabled?: boolean;
  /** Visually connects a notice rendered immediately before the composer. */
  joinedTop?: boolean;
  uploadProgress?: ComposerUploadProgress | null;
  placeholder?: string;
  /** Topic comes from the sidebar selection, not chosen in the composer */
  activeTopic?: string;
  /** Reply quote (shown above the input, prepended to the body on send) */
  replyQuote?: ReplyQuote | null;
  onClearReply?: (reason?: MessageComposerReplyClearReason) => void;
  /**
   * Optional multi-reply tabs (or similar) rendered inside the reply chrome,
   * above the active quote preview and beside the global clear-reply control.
   */
  leadingContent?: ReactNode;
  /**
   * Fully assembled outgoing body supplied by the parent, for example for Workspace multi-reply.
   */
  outgoingBodyOverride?: string;
  /** Assemble quote references and serialize the editable answer in each tab. */
  workspaceReplyTabs?: readonly WorkspaceReplyTab[];
  /** Allows sending with an empty active draft when the external outgoing body has content. */
  allowEmptyActiveValueSend?: boolean;
  /** Focus the textarea when this key changes, unless the composer is unavailable or editing. */
  focusKey?: string | null;
  navigationFocusKey?: string | null;
  /** Conversation signals for @mention ranking; without it ranking uses names only. */
  mentionContext?: ComposerMentionContextInput;
  /** Pre-fill the composer (e.g. from a saved draft) */
  initialValue?: string;
  /**
   * Identifies the external draft session that owns initialValue.
   *
   * When present, initialValue is only applied when this key changes. This keeps a late
   * hydration update in the same chat or reply tab from overwriting text already entered locally.
   * Omit the key to preserve the legacy behavior where every initialValue update resets the draft.
   */
  draftSessionKey?: string | null;
  /** Called whenever the composer text changes (for draft persistence) */
  onValueChange?: (value: string) => void;
  /** Trigger edit mode for the latest own message when composer is empty. */
  onEditLastMessage?: () => void;
  /** Active message edit session routed from chat page. */
  editSession?: ComposerEditSession | null;
  capabilities?: MessageComposerCapabilities;
  /** The composer belongs to an end-to-end encrypted conversation. */
  encrypted?: boolean;
  /** Uses the chat key lifecycle; omitted where partial encryption is unavailable. */
  secretFragments?: { canRotate: boolean };
  /** Workspace-native mention resolver used by local preview render. */
  resolveMention?: WorkspaceMessageMentionResolver;
  /** Workspace-native file preview loader used by local preview render. */
  onLoadWorkspaceFilePreview?: LoadWorkspaceFilePreview;
  /** Recent chat messages used as AI context. */
  aiMessagesContext?: AiMessageContext[];
  /** Current chat metadata used by AI provider. */
  aiChatContext?: AiReplyRequest["chatContext"];
}

export interface SelectionMutation {
  text: string;
  selectionStartOffset: number;
  selectionEndOffset: number;
}

export interface FormattingToolbarProps {
  disabled?: boolean;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  onValueChange: (value: string) => void;
  fileTrigger?: ReactNode;
  emojiTrigger?: ReactNode;
  callLinkTrigger?: ReactNode;
  scheduleTrigger?: ReactNode;
  snippetsTrigger?: ReactNode;
  aiTrigger?: ReactNode;
  pollTrigger?: ReactNode;
  secretFragmentsEnabled?: boolean;
}

export type ComposerMode = "write" | "preview";

export interface ComposerModeTabsProps {
  mode: ComposerMode;
  onChange: (mode: ComposerMode) => void;
  showPreviewTab?: boolean;
}

export type MediaPickerTab = "emoji" | "sticker";

export interface MessageComposerPrefaceProps {
  imageAliases?: readonly { localId: string; visibleText: string }[];
  inlineImageLocalIds?: ReadonlySet<string>;
  uploadProgress: ComposerUploadProgress | null | undefined;
  uploadProgressPercent: number;
  separateUploadProgress?: boolean;
  files: File[];
  filePreviewUrls: (string | null)[];
  showFiles?: boolean;
  isUploadInProgress: boolean;
  onCancelUpload?: () => void;
  removeFile: (index: number) => void;
  attachments?: readonly MessageComposerAttachmentView[];
  onRemoveAttachment?: (localId: string) => void;
  onOpenComposerMedia?: (
    localId: string,
    attachments: readonly MessageComposerAttachmentView[],
  ) => void;
  onRemoveImageFromText?: (localId: string) => void;
  onRetryAttachment?: (localId: string) => void;
  onLoadWorkspaceFilePreview?: LoadWorkspaceFilePreview;
  scheduledMessages: ScheduledComposerMessage[];
  onCancelScheduled: (id: string) => void;
  replyQuote: ReplyQuote | null | undefined;
  onClearReply?: () => void;
  /**
   * Multi-reply tab strip rendered in the same chrome as the quote preview.
   * When set, the global clear-reply control moves to the tabs row (top-right).
   */
  replyLeadingContent?: ReactNode;
  isEditing?: boolean;
  showReplyWhileEditing?: boolean;
  hideEditNotice?: boolean;
  joinedTop?: boolean;
  /**
   * When true, reply chrome is the top painted surface of a rounded composer shell.
   * Parent keeps overflow-visible for popovers, so the chrome must carry top radius itself.
   */
  roundTop?: boolean;
  onCancelEdit?: () => void;
}
