import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { EncryptedSecretFragment } from "~/applications/messenger/features/decrypted-message/encrypted-chat-message/encrypted-secret-fragment.ui";
import { StickerMessage } from "~/applications/messenger/features/sticker-message/sticker-message.ui";
import type {
  MessengerMessage,
  MessengerUuid,
} from "~/applications/messenger/model/messenger.types";
import { parseStickerFromContent } from "~/applications/messenger/model/stickers/sticker.api";
import { WorkspaceAvatar } from "~/features/workspace-avatar/workspace-avatar.ui";
import { t } from "~/i18n/i18n";
import { selectUserDisplayName } from "~/modules/users/users-selectors";
import type { UsersById } from "~/modules/users/users-types";
import { invariant } from "~/shared/lib/guards";
import { getJitsiMeetingUrl, type JitsiLinkOptions } from "~/shared/lib/jitsi";
import type {
  WorkspaceMessageBodyQuoteSegment,
  WorkspaceMessageFileReference,
} from "~/shared/lib/workspace-message-render/workspace-message-document.types";
import {
  hasWorkspaceForwardSnapshot,
  parseWorkspaceMessageBody,
} from "~/shared/lib/workspace-message-render/workspace-message-parse.lib";
import { DEFAULT_WORKSPACE_MESSAGE_RENDER_OPTIONS } from "~/shared/lib/workspace-message-render/workspace-message-render-options.lib";
import {
  collectWorkspaceMessageSecretReferences,
  hasWorkspaceMessageSecretContent,
  renderWorkspaceMessageBodySegments,
} from "~/shared/lib/workspace-message-render/workspace-message-render.lib";
import type { WorkspaceSecretUrnReference } from "~/shared/lib/workspace-reference-urn.lib";
import { Icon } from "~/shared/ui/icon";
import { WorkspaceMessageQuoteFrame } from "~/shared/ui/workspace-message-quote-frame";
import { collectWorkspaceMessageFileReferences } from "./messenger-workspace-message-body-files.lib";
import { WorkspaceMessageBody } from "./messenger-workspace-message-body.ui";
import { useWorkspaceMessageFilePreviews } from "./messenger-workspace-message-file-preview.hook";
import { handleCurrentAttachmentDownload } from "./workspace-message-attachment-download.lib";
import { WorkspaceMessageAttachmentDownload } from "./workspace-message-attachment-download.ui";
import { useWorkspaceMessageBodyInteractions } from "./workspace-message-body-interactions.hook";
import { useWorkspaceMessageInlineMeta } from "./workspace-message-bubble-inline-meta.hook";
import { WorkspaceMessageBubbleJitsiCard } from "./workspace-message-bubble-jitsi-card.ui";
import { WorkspaceMessageBubbleMenu } from "./workspace-message-bubble-menu.ui";
import { WorkspaceMessageBubbleMeta } from "./workspace-message-bubble-meta.ui";
import {
  WorkspaceMessageBubbleQuickActions,
  type WorkspaceMessageBubbleQuickAction,
} from "./workspace-message-bubble-quick-actions.ui";
import { WorkspaceMessageOutgoingDeliveryIndicator } from "./workspace-message-outgoing-delivery-indicator.ui";
import { subscribeWorkspaceMessageQuickReactionUsage } from "./workspace-message-quick-reaction-history.lib";
import {
  getWorkspaceMessageQuickReactions,
  getWorkspaceMessageQuickReactionsServerSnapshot,
  resolveWorkspaceReactionDisplayChar,
  type WorkspaceMessageQuickReaction,
} from "./workspace-message-quick-reactions.lib";
import { WorkspaceMessageQuote } from "./workspace-message-quote.ui";
import { WorkspaceMessageTimeView } from "./workspace-message-time-view.ui";

const pendingStarActions = new Set<string>();
const starActionListeners = new Set<() => void>();

function subscribeStarActions(listener: () => void): () => void {
  starActionListeners.add(listener);
  return () => starActionListeners.delete(listener);
}

function notifyStarActions(): void {
  for (const listener of starActionListeners) listener();
}
import { WorkspaceMessageTopicLink } from "./workspace-message-topic-link.ui";
import type { WorkspaceMessageBubbleProps } from "./workspace-message-bubble.types";
import type { WorkspaceMessageListItem } from "./workspace-message-list.types";

type WorkspaceMessageOwner = "own" | "peer";

interface WorkspaceMessageReactionChip {
  key: string;
  emojiName: string;
  displayChar: string;
  count: number;
  reactedByMe: boolean;
  pending: boolean;
  userUuids: readonly MessengerUuid[] | null;
}

const WORKSPACE_MESSAGE_BUBBLE_RENDER_OPTIONS = {
  ...DEFAULT_WORKSPACE_MESSAGE_RENDER_OPTIONS,
  enableCodeCopy: true,
  enableProtectedMedia: true,
  enableAttachments: true,
  enableGallery: false,
} as const;

const WORKSPACE_MESSAGE_PREVIEW_RENDER_OPTIONS = {
  ...DEFAULT_WORKSPACE_MESSAGE_RENDER_OPTIONS,
  enableCodeCopy: false,
  enableProtectedMedia: false,
  enableAttachments: false,
  enableGallery: false,
} as const;
const EMPTY_FILE_REFERENCES: readonly WorkspaceMessageFileReference[] = [];
const subscribeToNoQuickReactionUpdates = () => () => {};

const BASE_BUBBLE_CLASS_NAME =
  "max-w-[88%] rounded-[18px] px-3 py-2 text-sm text-text-primary shadow-sm";
const OWN_BUBBLE_CLASS_NAME = `${BASE_BUBBLE_CLASS_NAME} rounded-br-[6px]`;
const PEER_BUBBLE_CLASS_NAME = `${BASE_BUBBLE_CLASS_NAME} rounded-bl-[6px]`;
const COMPACT_OWN_BUBBLE_CLASS_NAME = `${BASE_BUBBLE_CLASS_NAME} rounded-r-[10px]`;
const COMPACT_PEER_BUBBLE_CLASS_NAME = `${BASE_BUBBLE_CLASS_NAME} rounded-l-[10px]`;

function resolveMessageOwner(
  message: WorkspaceMessageListItem,
  currentUserUuid: MessengerUuid,
): WorkspaceMessageOwner {
  return message.authorUuid === currentUserUuid || message.isOwn ? "own" : "peer";
}

function formatWorkspaceMessageTime(createdAt: string): string {
  const timestamp = Date.parse(createdAt);

  if (Number.isNaN(timestamp)) {
    return createdAt.slice(11, 16);
  }

  const date = new Date(timestamp);
  const hours = date.getHours();
  const minutes = date.getMinutes();

  return `${hours < 10 ? "0" : ""}${hours}:${minutes < 10 ? "0" : ""}${minutes}`;
}

function resolvePeerAuthorLabel(
  authorUuid: MessengerUuid,
  resolvedAuthorLabel: string | null | undefined,
): string {
  const authorLabel = resolvedAuthorLabel?.trim() ?? "";

  if (authorLabel.length > 0) {
    return authorLabel;
  }

  const safeUuidPart = authorUuid.trim().slice(0, 8);

  return safeUuidPart.length > 0 ? `#${safeUuidPart}` : "";
}

function resolveBubbleShapeClassName(owner: WorkspaceMessageOwner, isLastInGroup: boolean): string {
  if (owner === "own") {
    return isLastInGroup ? OWN_BUBBLE_CLASS_NAME : COMPACT_OWN_BUBBLE_CLASS_NAME;
  }

  return isLastInGroup ? PEER_BUBBLE_CLASS_NAME : COMPACT_PEER_BUBBLE_CLASS_NAME;
}

function resolveBubbleBackgroundClassName(
  owner: WorkspaceMessageOwner,
  isJitsiCall: boolean,
  isSelected: boolean,
  isFailedOutgoing: boolean,
): string {
  if (isFailedOutgoing) {
    return "bg-danger/20 ring-2 ring-inset ring-danger/80 shadow-lg shadow-danger/20";
  }

  if (isSelected) {
    return owner === "own" ? "bg-msg-selected" : "bg-card-bg-active";
  }

  if (isJitsiCall) {
    return "bg-msg-call-bg";
  }

  return owner === "own" ? "bg-msg-own-bg" : "bg-msg-bg";
}

function resolveBubbleClassName(
  owner: WorkspaceMessageOwner,
  isLastInGroup: boolean,
  isJitsiCall: boolean,
  isSelected: boolean,
  isFailedOutgoing: boolean,
): string {
  return `${resolveBubbleShapeClassName(owner, isLastInGroup)} ${resolveBubbleBackgroundClassName(
    owner,
    isJitsiCall,
    isSelected,
    isFailedOutgoing,
  )}`;
}

function readRequestBubbleClassName(pending: boolean): string {
  return pending ? "workspace-message-read-request-pulse" : "";
}

function hasWorkspaceReactions(message: MessengerMessage): boolean {
  return Object.values(message.reactions).some((count) => count > 0);
}

function getWorkspaceReactionChips(message: MessengerMessage): WorkspaceMessageReactionChip[] {
  return Object.entries(message.reactions)
    .filter(([emojiName, count]) => emojiName.trim().length > 0 && count > 0)
    .sort(([leftEmojiName], [rightEmojiName]) => leftEmojiName.localeCompare(rightEmojiName))
    .map(([emojiName, count]) => {
      const pendingOperation = message.pendingOwnReactionsByEmojiName?.[emojiName]?.operation;
      const serverUserUuids = message.reactionUserUuidsByEmojiName[emojiName];
      const hasOptimisticUserUuids =
        message.optimisticReactionUserUuidsByEmojiName != null &&
        Object.hasOwn(message.optimisticReactionUserUuidsByEmojiName, emojiName);
      const effectiveUserUuids = hasOptimisticUserUuids
        ? message.optimisticReactionUserUuidsByEmojiName?.[emojiName]
        : serverUserUuids;
      return {
        key: `workspace-reaction:${emojiName}`,
        emojiName,
        displayChar: resolveWorkspaceReactionDisplayChar(emojiName),
        count,
        reactedByMe:
          pendingOperation === "add" ||
          (pendingOperation !== "remove" && message.ownReactionUuidsByEmojiName[emojiName] != null),
        pending: pendingOperation != null,
        userUuids: effectiveUserUuids?.length === count ? effectiveUserUuids : null,
      };
    });
}

function resolveReactionUserLabel(userUuid: MessengerUuid, usersById: UsersById): string {
  return selectUserDisplayName(usersById[userUuid], `#${userUuid.slice(0, 8)}`);
}

interface WorkspaceMessageReactionRowProps {
  message: MessengerMessage;
  usersById: UsersById;
  passiveLoadersEnabled: boolean;
  onToggleMessageReaction?: (messageUuid: MessengerUuid, emojiName: string) => void | Promise<void>;
}

const WorkspaceMessageReactionRow = React.memo(function WorkspaceMessageReactionRow({
  message,
  usersById,
  passiveLoadersEnabled,
  onToggleMessageReaction,
}: WorkspaceMessageReactionRowProps): React.ReactElement | null {
  const reactionChips = getWorkspaceReactionChips(message);
  if (reactionChips.length === 0) {
    return null;
  }

  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center justify-start gap-1">
      {reactionChips.map(
        ({ key, emojiName, displayChar, count, reactedByMe, pending, userUuids }) => {
          const userLabels = userUuids?.map((userUuid) =>
            resolveReactionUserLabel(userUuid, usersById),
          );
          const label =
            userLabels == null
              ? `${displayChar} ${count}`
              : `${displayChar} ${userLabels.join(", ")}`;
          return (
            <button
              type="button"
              key={key}
              data-workspace-message-reaction-chip="true"
              data-workspace-message-reaction-pending={pending ? "true" : "false"}
              className={`inline-flex min-w-0 max-w-full items-center gap-1 rounded-lg border px-2 py-0.5 text-sm transition-colors ${
                reactedByMe
                  ? "border-accent/40 bg-accent/15 hover:border-accent/50 hover:bg-accent/25"
                  : "border-border-subtle bg-card-bg hover:bg-card-bg-active"
              } ${
                pending
                  ? "cursor-wait"
                  : onToggleMessageReaction == null
                    ? "cursor-default"
                    : "cursor-pointer hover:text-text-primary"
              }`}
              title={label}
              aria-label={label}
              aria-busy={pending}
              aria-pressed={reactedByMe}
              disabled={onToggleMessageReaction == null || pending}
              onClick={() => {
                void onToggleMessageReaction?.(message.uuid, emojiName);
              }}
            >
              <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden leading-none">
                <span className="block text-base leading-none">{displayChar}</span>
              </span>
              {userUuids == null ? (
                <span className="min-w-0 truncate text-[11px] text-text-muted">{count}</span>
              ) : (
                <span className="flex -space-x-1" data-workspace-reaction-user-list="true">
                  {userUuids.map((userUuid) => {
                    const user = usersById[userUuid];
                    const userLabel = resolveReactionUserLabel(userUuid, usersById);
                    return (
                      <span
                        key={userUuid}
                        data-reaction-user-uuid={userUuid}
                        title={userLabel}
                        className="rounded-full ring-1 ring-border-subtle"
                      >
                        <WorkspaceAvatar
                          size="xs"
                          imageLoading="eager"
                          className="!h-5 !w-5 !text-[9px]"
                          avatarUrn={passiveLoadersEnabled ? user?.avatarUrl : null}
                        >
                          {userLabel.slice(0, 1)}
                        </WorkspaceAvatar>
                      </span>
                    );
                  })}
                </span>
              )}
            </button>
          );
        },
      )}
    </div>
  );
});

interface WorkspaceMessageBubbleFooterProps {
  isJitsiCall: boolean;
  pollBody: boolean;
  useInlineMeta: boolean;
  metaRef: React.RefObject<HTMLSpanElement | null>;
  time: string;
  createdAt: string;
  deliveryIndicator: React.ReactNode;
  serverMessage: MessengerMessage | null;
  usersById: UsersById;
  passiveLoadersEnabled: boolean;
  onToggleMessageReaction?: (messageUuid: MessengerUuid, emojiName: string) => void | Promise<void>;
}

function WorkspaceMessageBubbleFooter({
  isJitsiCall,
  pollBody,
  useInlineMeta,
  metaRef,
  time,
  createdAt,
  deliveryIndicator,
  serverMessage,
  usersById,
  passiveLoadersEnabled,
  onToggleMessageReaction,
}: Readonly<WorkspaceMessageBubbleFooterProps>): React.ReactElement | null {
  if (isJitsiCall) return null;

  if (pollBody && (serverMessage == null || !hasWorkspaceReactions(serverMessage))) {
    return (
      <WorkspaceMessageBubbleMeta
        time={time}
        createdAt={createdAt}
        placement="inline"
        className="workspace-poll-message-time"
        after={deliveryIndicator}
      />
    );
  }

  if (useInlineMeta) {
    return (
      <WorkspaceMessageBubbleMeta
        ref={metaRef}
        time={time}
        createdAt={createdAt}
        placement="inline"
        after={deliveryIndicator}
      />
    );
  }

  return (
    <div
      className="mt-1 flex min-w-0 items-end justify-between gap-2"
      data-workspace-message-reaction-footer="true"
    >
      {serverMessage != null ? (
        <WorkspaceMessageReactionRow
          message={serverMessage}
          usersById={usersById}
          passiveLoadersEnabled={passiveLoadersEnabled}
          onToggleMessageReaction={onToggleMessageReaction}
        />
      ) : (
        <span className="min-w-0 flex-1" aria-hidden />
      )}
      <WorkspaceMessageBubbleMeta
        time={time}
        createdAt={createdAt}
        placement="row"
        after={deliveryIndicator}
      />
    </div>
  );
}

function getWorkspaceMessageQuickActions(
  message: MessengerMessage | null,
  actions: WorkspaceMessageBubbleProps["actions"],
  requestMessageKeyAvailable: boolean,
  readable: boolean,
  getSelectedText: () => string | undefined,
  quickReactions: readonly WorkspaceMessageQuickReaction[],
): WorkspaceMessageBubbleQuickAction[] {
  const quickActionItems: WorkspaceMessageBubbleQuickAction[] = [];
  if (message != null) {
    const messageUuid = message.uuid;
    if (requestMessageKeyAvailable && actions?.onRequestMessageKey != null) {
      quickActionItems.push({
        key: "request-message-key",
        label: t("e2ee.requestMessageKey"),
        icon: "chatLock",
        showLabel: true,
        pending: actions.requestMessageKeyPending,
        onSelect: () => {
          void actions.onRequestMessageKey?.(messageUuid);
        },
      });
    } else if (
      readable &&
      (message.payload.kind === "markdown" || message.payload.kind === "e2ee")
    ) {
      if (actions?.onReplyMessage != null) {
        quickActionItems.push({
          key: "reply",
          label: t("message.reply"),
          showLabel: true,
          onSelect: () => actions.onReplyMessage?.(messageUuid, getSelectedText()),
        });
      }
      if (actions?.onToggleMessageReaction != null) {
        const reactions = quickReactions.map(({ emojiName, labelKey, glyph }) => {
          const pending = message.pendingOwnReactionsByEmojiName?.[glyph];
          return {
            key: emojiName,
            label: t(labelKey, { emoji: glyph }),
            glyph,
            pressed:
              pending?.operation === "add" ||
              (pending?.operation !== "remove" &&
                message.ownReactionUuidsByEmojiName[glyph] != null),
            pending: pending != null,
            onSelect: () => {
              void actions.onToggleMessageReaction?.(messageUuid, glyph);
            },
          };
        });
        const firstReaction = reactions[0];
        if (firstReaction != null) {
          quickActionItems.push({
            ...firstReaction,
            key: "reaction",
            placement: "corner",
            reactions,
          });
        }
      }
    }
  }
  return quickActionItems;
}

interface WorkspaceMessageBubblePresentationProps extends WorkspaceMessageBubbleProps {
  readonly onPollSettings?: () => void;
  readonly onPollClose?: () => void;
  readonly pollBody?: boolean;
  /** Decrypted text lives only in this scoped render, never in a synthetic message payload. */
  readonly bodyMarkdown?: string;
  readonly bodyOverride?: React.ReactNode;
  readonly locked?: boolean;
  readonly authorOutside?: boolean;
  readonly requestMessageKeyAvailable?: boolean;
}

export const WorkspaceMessageBubblePresentation: React.FC<WorkspaceMessageBubblePresentationProps> =
  React.memo(function WorkspaceMarkdownMessageBubble({
    message,
    currentUserUuid,
    isFirstInGroup,
    isLastInGroup,
    isSelected = false,
    readRequestPending = false,
    resolveAuthorLabel,
    usersById,
    topicLabel,
    resolveMention,
    quoteRenderMode,
    actions,
    presentationMode = "message",
    passiveLoadersEnabled = true,
    quickActions,
    bodyMarkdown,
    bodyOverride,
    locked = false,
    authorOutside = false,
    requestMessageKeyAvailable = false,
    onPollSettings,
    onPollClose,
    pollBody = false,
  }): React.ReactElement {
    const [quickActionsHoverRetained, setQuickActionsHoverRetained] = useState(false);
    const quickActionsHideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const cancelQuickActionsHide = () => {
      if (quickActionsHideTimer.current != null) clearTimeout(quickActionsHideTimer.current);
      quickActionsHideTimer.current = null;
    };
    const retainQuickActionsHover = () => {
      cancelQuickActionsHide();
      setQuickActionsHoverRetained(true);
      // A reaction can replace the pointer target before its leave event reaches the bubble.
      // CSS hover keeps controls visible inside; this grace period must always expire.
      quickActionsHideTimer.current = setTimeout(() => {
        quickActionsHideTimer.current = null;
        setQuickActionsHoverRetained(false);
      }, 200);
    };
    useEffect(
      () => () => {
        if (quickActionsHideTimer.current != null) clearTimeout(quickActionsHideTimer.current);
      },
      [],
    );
    const isPreview = presentationMode === "preview";
    const interactiveActions = isPreview ? undefined : actions;
    const owner = resolveMessageOwner(message, currentUserUuid);
    const isOwn = owner === "own";
    const serverMessage = message.kind === "server" ? message.message : null;
    const starActionKey = JSON.stringify([actions?.starredActionScope, serverMessage?.uuid]);
    const starPending = React.useSyncExternalStore(
      subscribeStarActions,
      () => pendingStarActions.has(starActionKey),
      () => false,
    );
    const passiveContentEnabled = !isPreview && !locked && passiveLoadersEnabled;
    const interactiveServerMessage = isPreview ? null : serverMessage;
    const outgoingMessage = message.kind === "outgoing" ? message.message : null;
    const canShowQuickReactions =
      !isPreview &&
      !locked &&
      !requestMessageKeyAvailable &&
      interactiveServerMessage != null &&
      (interactiveServerMessage.payload.kind === "markdown" ||
        interactiveServerMessage.payload.kind === "e2ee") &&
      interactiveActions?.onToggleMessageReaction != null;
    const quickReactions = React.useSyncExternalStore(
      canShowQuickReactions
        ? subscribeWorkspaceMessageQuickReactionUsage
        : subscribeToNoQuickReactionUpdates,
      getWorkspaceMessageQuickReactions,
      getWorkspaceMessageQuickReactionsServerSnapshot,
    );
    const effectiveReadRequestPending =
      !isPreview && serverMessage != null && !serverMessage.read && readRequestPending;
    const displayMessage = serverMessage ?? outgoingMessage;
    invariant(displayMessage != null, "WorkspaceMessageBubble expects message payload");
    const time = formatWorkspaceMessageTime(displayMessage.createdAt);
    const markdown =
      bodyMarkdown ??
      (serverMessage?.payload.kind === "markdown"
        ? serverMessage.payload.content
        : (outgoingMessage?.markdown ?? ""));
    const stickerReference = useMemo(
      () => (bodyOverride == null && !pollBody ? parseStickerFromContent(markdown) : null),
      [bodyOverride, markdown, pollBody],
    );
    const showStarredMarker =
      stickerReference == null &&
      !isPreview &&
      serverMessage != null &&
      (serverMessage.starred || interactiveActions?.onSetMessageStarred != null);
    const jitsiLinkOptions = useMemo<JitsiLinkOptions>(
      () => ({ serverBaseUrl: interactiveActions?.jitsiServerBaseUrl }),
      [interactiveActions?.jitsiServerBaseUrl],
    );
    const jitsiUrl = useMemo(
      () => getJitsiMeetingUrl(markdown, jitsiLinkOptions),
      [jitsiLinkOptions, markdown],
    );
    const isJitsiCall = jitsiUrl != null;
    const jitsiLocationName = interactiveActions?.jitsiLocationName?.trim() ?? "";
    const handleOpenJitsiCall = useMemo(() => {
      if (jitsiUrl == null || interactiveActions?.onOpenJitsiCall == null) return undefined;
      return () => {
        interactiveActions.onOpenJitsiCall?.(jitsiUrl, jitsiLocationName);
      };
    }, [interactiveActions, jitsiLocationName, jitsiUrl]);
    const peerAuthorLabel =
      owner === "peer" && isFirstInGroup
        ? resolvePeerAuthorLabel(
            displayMessage.authorUuid,
            resolveAuthorLabel?.(displayMessage.authorUuid),
          )
        : "";
    const normalizedTopicLabel = isFirstInGroup ? (topicLabel?.trim() ?? "") : "";
    const authorLabel = resolvePeerAuthorLabel(
      displayMessage.authorUuid,
      resolveAuthorLabel?.(displayMessage.authorUuid),
    );
    const isFailedOutgoing = outgoingMessage?.status === "failed";
    const pollBubbleBackground = isSelected ? "bg-card-bg-active" : "bg-bg-elevated";
    const bubbleClassName =
      stickerReference != null
        ? `max-w-[88%] text-sm text-text-primary ${isFailedOutgoing ? "rounded-xl ring-2 ring-danger/80" : isSelected ? "rounded-xl ring-2 ring-accent/70" : ""}`
        : pollBody
          ? `workspace-poll-message-bubble w-[360px] max-w-[88%] rounded-lg px-3 py-2 text-sm text-text-primary ${pollBubbleBackground}`
          : resolveBubbleClassName(owner, isLastInGroup, isJitsiCall, isSelected, isFailedOutgoing);
    const bodyRef = useRef<HTMLDivElement>(null);
    const metaRef = useRef<HTMLSpanElement>(null);
    const renderedBody = useMemo(() => {
      const document = parseWorkspaceMessageBody(markdown, { resolveMention });
      const segmented = renderWorkspaceMessageBodySegments(document, {
        ...(isPreview
          ? WORKSPACE_MESSAGE_PREVIEW_RENDER_OPTIONS
          : WORKSPACE_MESSAGE_BUBBLE_RENDER_OPTIONS),
        // Enable interactive mentions only when the current surface exposes a
        // UUID-only callback. Otherwise keep `@Name` as plain text instead of
        // swapping the action back to the old number-based direct-message/profile path.
        enableMentions: interactiveActions?.onOpenMentionUser != null,
      });
      return {
        ...segmented,
        hasForwardSnapshot: hasWorkspaceForwardSnapshot(document),
        hasQuoteSegments: segmented.segments.some((segment) => segment.kind === "quote"),
        html: segmented.segments
          .filter((segment) => segment.kind === "html")
          .map((segment) => segment.html)
          .join(""),
        // Concatenated html alone cannot tell "tail" from "quote + same tail",
        // while React replaces the tail paragraph between those two variants.
        structureKey: segmented.segments
          .map((segment) =>
            segment.kind === "html" ? `h:${segment.html}` : `q:${segment.reference.messageUuid}`,
          )
          .join("\u0000"),
        fileReferences: collectWorkspaceMessageFileReferences(document),
        secretReferences: collectWorkspaceMessageSecretReferences(document),
        hasSecrets: hasWorkspaceMessageSecretContent(document),
      };
    }, [interactiveActions?.onOpenMentionUser, isPreview, markdown, resolveMention]);
    const fileReferences = passiveContentEnabled
      ? renderedBody.fileReferences
      : EMPTY_FILE_REFERENCES;
    const downloadOwnerKey = interactiveActions?.downloadOwnerKey;
    const onDownloadFile = interactiveActions?.onDownloadFile;
    const handleDownloadFile = useCallback(
      (file: WorkspaceMessageFileReference) => {
        if (
          file.kind === "attachment" &&
          downloadOwnerKey != null &&
          handleCurrentAttachmentDownload(downloadOwnerKey, file.fileUuid)
        ) {
          return;
        }
        return onDownloadFile?.(file);
      },
      [downloadOwnerKey, onDownloadFile],
    );
    const renderAttachment = useCallback(
      (reference: WorkspaceMessageFileReference, host: HTMLElement) =>
        downloadOwnerKey != null && onDownloadFile != null ? (
          <WorkspaceMessageAttachmentDownload
            reference={reference}
            host={host}
            ownerKey={downloadOwnerKey}
          />
        ) : null,
      [downloadOwnerKey, onDownloadFile],
    );
    const {
      menuOpen,
      contextMenuAnchor,
      contextLinkUrl,
      contextImageFile,
      getSelectedText: getRawSelectedText,
      handleBodyClick,
      handleContextMenu,
      handleKeyDown,
      handleMenuOpenChange,
      timeView,
      closeTimeView,
    } = useWorkspaceMessageBodyInteractions({
      bodyRef,
      renderedHtml: renderedBody.html,
      enableCodeCopy:
        !isPreview && !locked && WORKSPACE_MESSAGE_BUBBLE_RENDER_OPTIONS.enableCodeCopy,
      fileReferences,
      onOpenMentionUser: interactiveActions?.onOpenMentionUser,
      onOpenMessageInChat: interactiveActions?.onOpenMessageInChat,
      onOpenMessagePermalink: interactiveActions?.onOpenMessagePermalink,
      messageWebOrigin: interactiveActions?.messageWebOrigin,
      onOpenWorkspaceReference: interactiveActions?.onOpenWorkspaceReference,
      onDownloadFile: onDownloadFile == null ? undefined : handleDownloadFile,
      onOpenWorkspaceMedia: interactiveActions?.onOpenWorkspaceMedia,
      onOpenUnsupportedFilePreview: interactiveActions?.onOpenUnsupportedFilePreview,
    });
    // DOM selection can contain revealed text. Domain actions keep canonical encrypted URNs.
    const getSelectedText = useCallback(
      () => (renderedBody.hasSecrets ? undefined : getRawSelectedText()),
      [renderedBody.hasSecrets, getRawSelectedText],
    );
    const requestSecretKeys = useCallback(async () => {
      if (serverMessage == null) return;
      const seen = new Set<string>();
      for (const reference of renderedBody.secretReferences) {
        const scope = `${reference.streamUuid}:${reference.keyUuid}`;
        if (seen.has(scope)) continue;
        seen.add(scope);
        await interactiveActions?.onRequestSecretKey?.(serverMessage.uuid, reference);
      }
    }, [interactiveActions, renderedBody.secretReferences, serverMessage]);
    const renderSecret = useCallback(
      (reference: WorkspaceSecretUrnReference) =>
        !isPreview && serverMessage != null ? (
          <EncryptedSecretFragment
            message={serverMessage}
            reference={reference}
            requestPending={interactiveActions?.requestMessageKeyPending}
            onRequestKey={
              interactiveActions?.onRequestSecretKey == null
                ? undefined
                : (allowUsableKey) =>
                    interactiveActions.onRequestSecretKey?.(
                      serverMessage.uuid,
                      reference,
                      allowUsableKey,
                    )
            }
          />
        ) : null,
      [isPreview, serverMessage, interactiveActions],
    );
    useWorkspaceMessageFilePreviews({
      bodyRef,
      renderedHtml: renderedBody.html,
      fileReferences,
      onLoadWorkspaceFilePreview: passiveContentEnabled
        ? interactiveActions?.onLoadWorkspaceFilePreview
        : undefined,
      onDownloadWorkspaceFile: interactiveActions?.onDownloadFile,
    });
    useLayoutEffect(() => {
      if (!isPreview || bodyRef.current == null) return;
      for (const spoiler of bodyRef.current.querySelectorAll(".spoiler-block, .inline-spoiler")) {
        spoiler.classList.add("open");
      }
      for (const header of bodyRef.current.querySelectorAll(".spoiler-header")) {
        header.removeAttribute("role");
        header.removeAttribute("tabindex");
      }
    }, [isPreview, renderedBody.structureKey]);
    const preferInlineMeta =
      bodyOverride == null &&
      stickerReference == null &&
      !isJitsiCall &&
      !(serverMessage != null && hasWorkspaceReactions(serverMessage)) &&
      renderedBody.metadata.preferredMetaPlacement === "inline";
    const measuredInlineMeta = useWorkspaceMessageInlineMeta({
      bodyRef,
      metaRef,
      preferInline: preferInlineMeta,
      contentKey: renderedBody.structureKey,
    });
    const useInlineMeta = !pollBody && (bodyOverride != null || measuredInlineMeta);
    const renderQuote = useCallback(
      (segment: WorkspaceMessageBodyQuoteSegment): React.ReactNode =>
        isPreview && segment.reference.snapshotMarkdown != null ? (
          <WorkspaceMessageQuote
            reference={segment.reference}
            mode={quoteRenderMode}
            visitedMessageUuids={serverMessage == null ? undefined : new Set([serverMessage.uuid])}
            resolveMention={resolveMention}
            loadEnabled={false}
          />
        ) : isPreview ? (
          <WorkspaceMessageQuoteFrame header={segment.reference.fallbackAuthorLabel}>
            {segment.reference.selectedText}
          </WorkspaceMessageQuoteFrame>
        ) : (
          <WorkspaceMessageQuote
            reference={segment.reference}
            mode={quoteRenderMode}
            visitedMessageUuids={serverMessage == null ? undefined : new Set([serverMessage.uuid])}
            resolveMention={resolveMention}
            onOpenMessage={interactiveActions?.onOpenMessageInChat}
            enableMentions={interactiveActions?.onOpenMentionUser != null}
            onLoadWorkspaceFilePreview={
              passiveContentEnabled ? interactiveActions?.onLoadWorkspaceFilePreview : undefined
            }
            loadEnabled={passiveContentEnabled}
            secretMessageUuid={serverMessage?.uuid}
            onRequestSecretKey={interactiveActions?.onRequestSecretKey}
            requestSecretKeyPending={interactiveActions?.requestMessageKeyPending}
          />
        ),
      [
        interactiveActions?.onOpenMessageInChat,
        interactiveActions?.onOpenMentionUser,
        interactiveActions?.onLoadWorkspaceFilePreview,
        interactiveActions?.onRequestSecretKey,
        interactiveActions?.requestMessageKeyPending,
        isPreview,
        quoteRenderMode,
        resolveMention,
        serverMessage,
        passiveContentEnabled,
      ],
    );

    const containsInteractiveBody =
      isJitsiCall ||
      (stickerReference == null &&
        (renderedBody.metadata.hasLinks ||
          (renderedBody.metadata.hasMentions && interactiveActions?.onOpenMentionUser != null) ||
          renderedBody.metadata.hasMedia ||
          renderedBody.metadata.hasAttachments ||
          renderedBody.hasQuoteSegments ||
          (!isPreview &&
            WORKSPACE_MESSAGE_BUBBLE_RENDER_OPTIONS.enableCodeCopy &&
            renderedBody.metadata.hasCodeBlocks)));
    const deliveryIndicator =
      outgoingMessage == null ? null : (
        <WorkspaceMessageOutgoingDeliveryIndicator
          message={outgoingMessage}
          onRetry={interactiveActions?.onRetryOutgoingMessage}
          onRemove={interactiveActions?.onRemoveOutgoingMessage}
        />
      );

    const authorHeader =
      peerAuthorLabel.length > 0 || normalizedTopicLabel.length > 0 ? (
        <div
          className={`flex min-w-0 items-baseline gap-1.5 text-xs font-medium ${pollBody ? "mb-1.5 gap-[3px] leading-[15px]" : "mb-1"}`}
          style={pollBody ? { fontFamily: '"Helvetica Neue", Arial, sans-serif' } : undefined}
        >
          {peerAuthorLabel.length > 0 && interactiveActions?.onOpenAuthorProfile != null ? (
            <button
              type="button"
              className={`min-w-0 truncate rounded-sm transition-colors hover:text-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-soft ${pollBody ? "text-accent" : "text-text-muted"}`}
              data-peer-author-label="true"
              aria-label={t("a11y.openUserProfile", { name: peerAuthorLabel })}
              onClick={() => interactiveActions.onOpenAuthorProfile?.(displayMessage.authorUuid)}
            >
              {peerAuthorLabel}
            </button>
          ) : peerAuthorLabel.length > 0 ? (
            <span
              className={`min-w-0 truncate ${pollBody ? "text-accent" : "text-text-muted"}`}
              data-peer-author-label="true"
            >
              {peerAuthorLabel}
            </span>
          ) : null}
          {pollBody && peerAuthorLabel.length > 0 && normalizedTopicLabel.length > 0 ? (
            <span className="text-accent" aria-hidden="true">
              ·
            </span>
          ) : null}
          {normalizedTopicLabel.length > 0 ? (
            // accent (not accent-soft): soft is a wash bg and disappears on bubbles across palettes
            <span className="min-w-0 truncate text-accent" data-topic-label="true">
              <WorkspaceMessageTopicLink
                label={normalizedTopicLabel}
                streamUuid={displayMessage.streamUuid}
                topicUuid={displayMessage.topicUuid}
                onOpenWorkspaceReference={interactiveActions?.onOpenWorkspaceReference}
              />
            </span>
          ) : null}
        </div>
      ) : null;

    const quickActionItems = getWorkspaceMessageQuickActions(
      interactiveServerMessage,
      interactiveActions,
      requestMessageKeyAvailable,
      !locked,
      getSelectedText,
      quickReactions,
    );
    const quickActionsVisibility = requestMessageKeyAvailable
      ? (quickActions?.missingKey ?? "always")
      : (quickActions?.message ?? "hover");
    const hasQuickActions =
      quickActionItems.length > 0 && quickActionsVisibility !== "disabled" && !isPreview;
    // Reserve horizontal room for the reaction outside the bubble's corner.
    const quickActionsMaxWidth = hasQuickActions ? "min(88%, calc(100% - 3rem))" : undefined;

    const bubble = (
      // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- Hover reveals controls; focus keeps context-menu access without a primary click action.
      <div
        className={`group/workspace-message-bubble relative ${bubbleClassName} ${authorOutside ? "!max-w-full" : ""} ${showStarredMarker ? "!pr-9" : ""} transition-colors ${readRequestBubbleClassName(
          effectiveReadRequestPending,
        )}`}
        style={{
          maxWidth: authorOutside ? undefined : quickActionsMaxWidth,
        }}
        data-workspace-message-bubble="true"
        data-message-has-secrets={renderedBody.hasSecrets ? "true" : undefined}
        data-hotkey-reply-eligible={
          quickActionItems.some((action) => action.key === "reply") || undefined
        }
        data-sticker-only-bubble={stickerReference != null ? "true" : undefined}
        data-workspace-message-interactive-body={containsInteractiveBody ? "true" : "false"}
        data-payload-kind={serverMessage?.payload.kind}
        data-encrypted-message-locked={locked ? "true" : undefined}
        data-outgoing-delivery-status={outgoingMessage?.status}
        data-read-request-pending={effectiveReadRequestPending ? "true" : undefined}
        data-message-owner={owner}
        data-first-in-group={isFirstInGroup ? "true" : "false"}
        data-last-in-group={isLastInGroup ? "true" : "false"}
        aria-busy={effectiveReadRequestPending ? true : undefined}
        onContextMenu={isPreview ? undefined : handleContextMenu}
        onKeyDown={isPreview ? undefined : handleKeyDown}
        onMouseEnter={hasQuickActions ? retainQuickActionsHover : undefined}
        onMouseLeave={hasQuickActions ? retainQuickActionsHover : undefined}
        tabIndex={isPreview || containsInteractiveBody ? undefined : 0}
      >
        {showStarredMarker && serverMessage != null ? (
          <div
            className="absolute right-2 top-3 z-10"
            data-message-starred={serverMessage.starred ? "true" : "false"}
          >
            {serverMessage.starred ? (
              <Icon
                name="selected_bookmark_icon"
                size={22}
                className={`pointer-events-none absolute -right-px -top-px text-indicator-red ${interactiveActions?.onSetMessageStarred != null ? "group-hover/workspace-message-bubble:opacity-0 group-focus-visible/workspace-message-bubble:opacity-0 group-has-[:focus-visible]/workspace-message-bubble:opacity-0 [@media(hover:none)]:opacity-0" : ""}`}
              />
            ) : null}
            {interactiveActions?.onSetMessageStarred != null ? (
              <button
                type="button"
                className="pointer-events-none flex h-5 w-5 items-center justify-center rounded text-text-muted opacity-0 focus-visible:pointer-events-auto focus-visible:opacity-100 group-hover/workspace-message-bubble:pointer-events-auto group-hover/workspace-message-bubble:opacity-100 group-focus-visible/workspace-message-bubble:pointer-events-auto group-focus-visible/workspace-message-bubble:opacity-100 group-has-[:focus-visible]/workspace-message-bubble:pointer-events-auto group-has-[:focus-visible]/workspace-message-bubble:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100"
                aria-label={t(
                  serverMessage.starred ? "message.removeFromStarred" : "message.addToStarred",
                )}
                aria-pressed={serverMessage.starred}
                disabled={starPending}
                aria-busy={starPending || undefined}
                onClick={async (event) => {
                  event.stopPropagation();
                  if (pendingStarActions.has(starActionKey)) return;
                  pendingStarActions.add(starActionKey);
                  notifyStarActions();
                  try {
                    await interactiveActions.onSetMessageStarred?.(
                      serverMessage.uuid,
                      !serverMessage.starred,
                    );
                  } finally {
                    pendingStarActions.delete(starActionKey);
                    notifyStarActions();
                  }
                }}
              >
                <Icon
                  name={serverMessage.starred ? "selected_bookmark_icon" : "marker_outline"}
                  size={serverMessage.starred ? 22 : 16}
                  className={serverMessage.starred ? "text-indicator-red" : undefined}
                />
              </button>
            ) : null}
          </div>
        ) : null}
        <WorkspaceMessageBubbleQuickActions
          actions={quickActionItems}
          visibility={quickActionsVisibility}
          condition={!isPreview && !menuOpen}
          isOwn={isOwn}
          hoverRetained={quickActionsHoverRetained}
        />
        {interactiveServerMessage != null ? (
          <WorkspaceMessageBubbleMenu
            message={interactiveServerMessage}
            onPollSettings={onPollSettings}
            onPollClose={onPollClose}
            isOwn={isOwn}
            open={menuOpen}
            contextAnchor={contextMenuAnchor}
            contextLinkUrl={contextLinkUrl}
            contextImageFile={contextImageFile}
            onOpenChange={handleMenuOpenChange}
            onRequestMessageKey={
              locked
                ? interactiveActions?.onRequestMessageKey
                : renderedBody.secretReferences.length > 0 &&
                    interactiveActions?.onRequestSecretKey != null
                  ? requestSecretKeys
                  : undefined
            }
            requestMessageKeyPending={interactiveActions?.requestMessageKeyPending}
            onReplyMessage={locked ? undefined : interactiveActions?.onReplyMessage}
            onAddReplyMessage={locked ? undefined : interactiveActions?.onAddReplyMessage}
            onForwardMessage={locked ? undefined : interactiveActions?.onForwardMessage}
            onToggleMessageSelection={
              locked ? undefined : interactiveActions?.onToggleMessageSelection
            }
            onEditMessage={
              locked || renderedBody.hasForwardSnapshot
                ? undefined
                : interactiveActions?.onEditMessage
            }
            onRequestDeleteMessage={locked ? undefined : interactiveActions?.onRequestDeleteMessage}
            onCopyMessageLink={interactiveActions?.onCopyMessageLink}
            onCopyMessageText={locked ? undefined : interactiveActions?.onCopyMessageText}
            onToggleMessageReaction={
              locked ? undefined : interactiveActions?.onToggleMessageReaction
            }
            onLoadWorkspaceFilePreview={
              passiveContentEnabled ? interactiveActions?.onLoadWorkspaceFilePreview : undefined
            }
            onDownloadFile={interactiveActions?.onDownloadFile}
            getSelectedText={getSelectedText}
          />
        ) : null}
        {!authorOutside ? authorHeader : null}
        {bodyOverride ??
          (isJitsiCall ? (
            <WorkspaceMessageBubbleJitsiCard
              messageKey={message.key}
              authorLabel={authorLabel}
              jitsiUrl={jitsiUrl}
              jitsiLinkOptions={jitsiLinkOptions}
              locationName={jitsiLocationName}
              isOwn={isOwn}
              time={time}
              createdAt={displayMessage.createdAt}
              deliveryIndicator={deliveryIndicator}
              onOpenJitsiCall={
                handleOpenJitsiCall == null ? undefined : interactiveActions?.onOpenJitsiCall
              }
              interactive={!isPreview}
            />
          ) : stickerReference != null ? (
            <div ref={bodyRef} data-message-body="true" data-message-content-kind="sticker">
              <div
                className="relative inline-flex max-w-full align-bottom"
                data-sticker-media-frame="true"
              >
                <StickerMessage reference={stickerReference} loadEnabled={passiveContentEnabled} />
                <div
                  className="pointer-events-none absolute bottom-1.5 right-1.5 z-base"
                  data-sticker-message-meta-overlay="true"
                >
                  <WorkspaceMessageBubbleMeta
                    time={time}
                    createdAt={displayMessage.createdAt}
                    placement="row"
                    after={deliveryIndicator}
                    className="pointer-events-auto !ml-0 rounded-md bg-black/65 px-1.5 py-0.5 !text-white shadow-sm backdrop-blur-sm"
                  />
                </div>
              </div>
            </div>
          ) : (
            <WorkspaceMessageBody
              bodyRef={bodyRef}
              html={renderedBody.html}
              fileReferences={renderedBody.fileReferences}
              segments={renderedBody.hasQuoteSegments ? renderedBody.segments : undefined}
              renderQuote={renderQuote}
              renderSecret={!isPreview && serverMessage != null ? renderSecret : undefined}
              renderAttachment={
                downloadOwnerKey != null && onDownloadFile != null ? renderAttachment : undefined
              }
              metadata={renderedBody.metadata}
              onBodyClick={isPreview ? undefined : handleBodyClick}
              useInlineMeta={useInlineMeta}
            />
          ))}
        {stickerReference != null ? (
          serverMessage != null && hasWorkspaceReactions(serverMessage) ? (
            <div
              className="mt-1 flex min-w-0 items-center"
              data-sticker-reaction-footer="true"
              data-workspace-message-reaction-footer="true"
            >
              <WorkspaceMessageReactionRow
                message={serverMessage}
                usersById={usersById}
                passiveLoadersEnabled={passiveContentEnabled}
                onToggleMessageReaction={interactiveActions?.onToggleMessageReaction}
              />
            </div>
          ) : null
        ) : (
          <WorkspaceMessageBubbleFooter
            isJitsiCall={isJitsiCall}
            pollBody={pollBody}
            useInlineMeta={useInlineMeta}
            metaRef={metaRef}
            time={time}
            createdAt={displayMessage.createdAt}
            deliveryIndicator={deliveryIndicator}
            serverMessage={locked ? null : serverMessage}
            usersById={usersById}
            passiveLoadersEnabled={passiveContentEnabled}
            onToggleMessageReaction={interactiveActions?.onToggleMessageReaction}
          />
        )}
        {timeView != null ? (
          <WorkspaceMessageTimeView
            anchor={timeView.anchor}
            utc={timeView.utc}
            onClose={closeTimeView}
          />
        ) : null}
      </div>
    );
    return authorOutside ? (
      <div
        className="flex max-w-[88%] flex-col items-start gap-1"
        style={{ maxWidth: quickActionsMaxWidth }}
      >
        {authorHeader}
        {bubble}
      </div>
    ) : (
      bubble
    );
  });
