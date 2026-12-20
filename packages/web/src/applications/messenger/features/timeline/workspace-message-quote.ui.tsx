import React, { useCallback, useMemo, useState } from "react";
import { encryptedMessageLabel } from "~/applications/messenger/features/decrypted-message/encrypted-chat-message/encrypted-message-label.lib";
import { EncryptedMessagePlaceholder } from "~/applications/messenger/features/decrypted-message/encrypted-chat-message/encrypted-message-placeholder.ui";
import { EncryptedSecretFragment } from "~/applications/messenger/features/decrypted-message/encrypted-chat-message/encrypted-secret-fragment.ui";
import {
  useMessagePresentation,
  usePreparedMessagePresentation,
  type MessagePresentation,
} from "~/applications/messenger/features/decrypted-message/message-presentation.hook";
import { isMessengerKeyPayload } from "~/applications/messenger/model/crypto/chat-e2ee-payload-adapters.lib";
import { summarizeMessengerPoll } from "~/applications/messenger/model/messages/polls/messenger-poll-text.lib";
import type { MessengerMessage } from "~/applications/messenger/model/messenger.types";
import { t } from "~/i18n/i18n";
import { useUserById } from "~/modules/users/users";
import { selectUserDisplayName } from "~/modules/users/users-selectors";
import type { User } from "~/modules/users/users-types";
import { formatMessageTimeWithDate } from "~/shared/lib/datetime.lib";
import type { WorkspaceMessageBodyQuoteSegment } from "~/shared/lib/workspace-message-render/workspace-message-document.types";
import { parseWorkspaceMessageBody } from "~/shared/lib/workspace-message-render/workspace-message-parse.lib";
import { DEFAULT_WORKSPACE_MESSAGE_RENDER_OPTIONS } from "~/shared/lib/workspace-message-render/workspace-message-render-options.lib";
import { renderWorkspaceMessageBodySegments } from "~/shared/lib/workspace-message-render/workspace-message-render.lib";
import type { WorkspaceSecretUrnReference } from "~/shared/lib/workspace-reference-urn.lib";
import { WorkspaceMessageQuoteFrame } from "~/shared/ui/workspace-message-quote-frame";
import {
  useResolvedMessengerQuoteMessage,
  type ResolvedMessengerQuoteMessage,
} from "../../model/messages/messenger-quote-resolver.hook";
import {
  WorkspaceMessageMediaThumbnail,
  type WorkspaceMessageMediaThumbnailStatus,
} from "./messenger-workspace-media-thumbnail.ui";
import {
  collectWorkspaceMessagePreviewFileReferences,
  selectWorkspaceMessageMediaPreviewReference,
} from "./messenger-workspace-message-body-files.lib";
import { WorkspaceMessageBody } from "./messenger-workspace-message-body.ui";
import {
  DEFAULT_WORKSPACE_QUOTE_MAX_DEPTH,
  DEFAULT_WORKSPACE_QUOTE_RENDER_MODE,
  type WorkspaceMessageQuoteProps,
} from "./workspace-message-quote.types";

const QUOTE_RENDER_OPTIONS = {
  ...DEFAULT_WORKSPACE_MESSAGE_RENDER_OPTIONS,
  enableCodeCopy: false,
  enableProtectedMedia: false,
  enableAttachments: false,
  enableGallery: false,
} as const;
const DECRYPTION_TITLES = {
  error: "e2ee.messageDecryptError",
  "missing-key": "e2ee.lockedTitle",
} as const;

function resolveQuoteAuthorLabel(options: {
  isForwardSnapshot: boolean;
  status: ResolvedMessengerQuoteMessage["status"];
  author: User | undefined;
  fallbackAuthorLabel: string;
}): string {
  const fallback = options.fallbackAuthorLabel.trim() || t("composer.quote");
  if (options.isForwardSnapshot || options.status === "loading") return fallback;
  return options.status === "ready" ? selectUserDisplayName(options.author, fallback) : "";
}

const ForwardSnapshotHeader = React.memo(function ForwardSnapshotHeader({
  authorLabel,
  sourceLabel,
  sourceCreatedAt,
}: {
  authorLabel: string;
  sourceLabel?: string;
  sourceCreatedAt?: string;
}): React.ReactElement {
  const sourceTime = useMemo(() => {
    if (sourceCreatedAt == null) return null;
    const timestampMs = Date.parse(sourceCreatedAt);
    return Number.isFinite(timestampMs)
      ? formatMessageTimeWithDate(Math.floor(timestampMs / 1000))
      : null;
  }, [sourceCreatedAt]);

  return (
    <span className="flex min-w-0 items-baseline gap-1.5">
      <span className="shrink-0 truncate text-accent">{authorLabel}</span>
      {sourceLabel != null ? (
        <span
          className="min-w-0 truncate border-l-2 border-accent pl-1 text-text-muted"
          title={sourceLabel}
        >
          {sourceLabel}
        </span>
      ) : null}
      {sourceTime != null ? (
        <time className="ml-auto shrink-0 font-normal text-text-muted" dateTime={sourceCreatedAt}>
          {sourceTime}
        </time>
      ) : null}
    </span>
  );
});

function resolveQuotePresentation(options: {
  isForwardSnapshot: boolean;
  resolvedStatus: ResolvedMessengerQuoteMessage["status"];
  authorLabel: string;
  selectedText?: string;
  renderedSource: ReturnType<typeof renderWorkspaceMessageBodySegments> | null;
  renderedHtml: string;
  visibleSegments: ReturnType<typeof renderWorkspaceMessageBodySegments>["segments"];
  renderNestedQuote: (segment: WorkspaceMessageBodyQuoteSegment) => React.ReactNode;
  renderSecret?: (reference: WorkspaceSecretUrnReference) => React.ReactNode;
  decryption: MessagePresentation | null;
}): { headerLabel: string; messageContent: React.ReactNode } {
  if (!options.isForwardSnapshot && options.resolvedStatus === "unavailable") {
    return { headerLabel: t("message.quoteUnavailable"), messageContent: null };
  }
  if (!options.isForwardSnapshot && options.resolvedStatus === "loading") {
    return {
      headerLabel: options.authorLabel,
      messageContent: <span className="text-xs text-text-muted">{t("chat.loadingMessages")}</span>,
    };
  }
  if (options.decryption != null && options.decryption.status !== "ready") {
    const { status, retry } = options.decryption;
    if (status === "preparing") return { headerLabel: options.authorLabel, messageContent: null };
    return {
      headerLabel: options.authorLabel,
      messageContent: (
        <EncryptedMessagePlaceholder
          state={status === "missing-key" ? "locked" : status}
          title={t(DECRYPTION_TITLES[status])}
          action={
            status === "error"
              ? {
                  label: t("e2ee.messageDecryptRetry"),
                  onClick: retry,
                  disabled: options.decryption.retryPending,
                }
              : undefined
          }
        />
      ),
    };
  }
  if (options.selectedText != null) {
    return {
      headerLabel: options.authorLabel,
      messageContent: (
        <div className="whitespace-pre-wrap break-words text-sm">{options.selectedText}</div>
      ),
    };
  }
  if (options.renderedSource != null) {
    return {
      headerLabel: options.authorLabel,
      messageContent: (
        <WorkspaceMessageBody
          html={options.renderedHtml}
          segments={options.visibleSegments}
          renderQuote={options.renderNestedQuote}
          renderSecret={options.renderSecret}
          metadata={options.renderedSource.metadata}
          useInlineMeta={false}
        />
      ),
    };
  }
  return { headerLabel: options.authorLabel, messageContent: null };
}

export const WorkspaceMessageQuote = React.memo(function WorkspaceMessageQuote(
  props: WorkspaceMessageQuoteProps,
): React.ReactElement {
  const isForwardSnapshot = props.reference.snapshotMarkdown != null;
  const resolved = useResolvedMessengerQuoteMessage(
    props.reference.messageUuid,
    (props.loadEnabled ?? true) && !isForwardSnapshot,
  );
  const source = isForwardSnapshot ? null : resolved.message;
  if (source?.payload.kind === "e2ee")
    return <PreparedWorkspaceMessageQuote {...props} resolved={resolved} source={source} />;
  return <WorkspaceMessageQuotePresentation {...props} resolved={resolved} decryption={null} />;
});

// Plain and forwarded quotes use their existing data without subscribing to encrypted preparations.
function PreparedWorkspaceMessageQuote({
  source,
  ...props
}: WorkspaceMessageQuoteProps & {
  readonly source: MessengerMessage;
  readonly resolved: ResolvedMessengerQuoteMessage;
}) {
  const content = usePreparedMessagePresentation(source);
  if (content == null) return <LocalWorkspaceMessageQuote {...props} source={source} />;
  return <WorkspaceMessageQuotePresentation {...props} decryption={content} />;
}

function LocalWorkspaceMessageQuote({
  source,
  ...props
}: WorkspaceMessageQuoteProps & {
  readonly source: MessengerMessage;
  readonly resolved: ResolvedMessengerQuoteMessage;
}) {
  const decryption = useMessagePresentation(source);
  return <WorkspaceMessageQuotePresentation {...props} decryption={decryption} />;
}

function WorkspaceMessageQuotePresentation({
  resolved,
  decryption,
  reference,
  mode = DEFAULT_WORKSPACE_QUOTE_RENDER_MODE,
  depth = 0,
  maxDepth = DEFAULT_WORKSPACE_QUOTE_MAX_DEPTH,
  visitedMessageUuids = new Set<string>(),
  resolveMention,
  enableMentions = false,
  onOpenMessage,
  onLoadWorkspaceFilePreview,
  loadEnabled = true,
  secretMessageUuid,
  onRequestSecretKey,
  requestSecretKeyPending,
}: WorkspaceMessageQuoteProps & {
  readonly resolved: ResolvedMessengerQuoteMessage;
  readonly decryption: MessagePresentation | null;
}): React.ReactElement {
  const isForwardSnapshot = reference.snapshotMarkdown != null;
  const sourceMessage = isForwardSnapshot ? null : resolved.message;
  const encryptedSource = sourceMessage?.payload.kind === "e2ee" ? sourceMessage : null;
  const sourceLocked = encryptedSource != null && decryption?.status !== "ready";
  const [readyMediaFileUuid, setReadyMediaFileUuid] = useState<string | null>(null);
  const handleMediaThumbnailStatusChange = useCallback(
    (fileUuid: string, status: WorkspaceMessageMediaThumbnailStatus) => {
      setReadyMediaFileUuid(status === "ready" ? fileUuid : null);
    },
    [],
  );
  const author = useUserById(resolved.message?.authorUuid);
  const authorLabel = resolveQuoteAuthorLabel({
    isForwardSnapshot,
    status: resolved.status,
    author,
    fallbackAuthorLabel: reference.fallbackAuthorLabel,
  });
  const header = isForwardSnapshot ? (
    <ForwardSnapshotHeader
      authorLabel={authorLabel}
      sourceLabel={reference.sourceLabel}
      sourceCreatedAt={reference.sourceCreatedAt}
    />
  ) : (
    authorLabel
  );
  let sourceMarkdown =
    reference.snapshotMarkdown ??
    (sourceMessage?.payload.kind === "markdown" ? sourceMessage.payload.content : "");
  if (decryption?.status === "ready" && decryption.kind === "markdown")
    sourceMarkdown = decryption.markdown;
  const sourceDocument = useMemo(() => {
    if (
      sourceLocked ||
      (!isForwardSnapshot && resolved.status !== "ready") ||
      reference.selectedText != null
    ) {
      return null;
    }
    const document = parseWorkspaceMessageBody(sourceMarkdown, { resolveMention });
    const previewReferences = collectWorkspaceMessagePreviewFileReferences(document);
    return {
      document,
      mediaReference: isForwardSnapshot
        ? null
        : selectWorkspaceMessageMediaPreviewReference(document),
      mediaFileUuids: new Set(
        previewReferences
          .filter((reference) => reference.kind === "media")
          .map((reference) => reference.fileUuid),
      ),
    };
  }, [
    isForwardSnapshot,
    reference.selectedText,
    resolveMention,
    resolved.status,
    sourceLocked,
    sourceMarkdown,
  ]);
  const renderedSource = useMemo(() => {
    if (sourceDocument == null) return null;
    const { document, mediaFileUuids, mediaReference } = sourceDocument;
    const renderOptions =
      readyMediaFileUuid != null &&
      mediaReference?.fileUuid === readyMediaFileUuid &&
      onLoadWorkspaceFilePreview != null
        ? { ...QUOTE_RENDER_OPTIONS, hiddenWorkspaceMediaFileUuids: mediaFileUuids }
        : QUOTE_RENDER_OPTIONS;
    return renderWorkspaceMessageBodySegments(document, { ...renderOptions, enableMentions });
  }, [enableMentions, onLoadWorkspaceFilePreview, readyMediaFileUuid, sourceDocument]);
  const isCycle = visitedMessageUuids.has(reference.messageUuid);
  const canExpandNestedQuotes =
    mode === "full-history" && !isCycle && depth < Math.max(0, maxDepth);
  const nextVisitedMessageUuids = useMemo(() => {
    const next = new Set(visitedMessageUuids);
    next.add(reference.messageUuid);
    return next;
  }, [reference.messageUuid, visitedMessageUuids]);
  const visibleSegments = useMemo(
    () =>
      renderedSource?.segments.filter(
        (segment) => segment.kind === "html" || canExpandNestedQuotes,
      ) ?? [],
    [canExpandNestedQuotes, renderedSource?.segments],
  );
  const renderedHtml = useMemo(
    () =>
      visibleSegments
        .filter((segment) => segment.kind === "html")
        .map((segment) => segment.html)
        .join(""),
    [visibleSegments],
  );
  const renderNestedQuote = useCallback(
    (segment: WorkspaceMessageBodyQuoteSegment): React.ReactNode => (
      <WorkspaceMessageQuote
        reference={segment.reference}
        mode={mode}
        depth={depth + 1}
        maxDepth={maxDepth}
        visitedMessageUuids={nextVisitedMessageUuids}
        resolveMention={resolveMention}
        enableMentions={enableMentions}
        onOpenMessage={onOpenMessage}
        onLoadWorkspaceFilePreview={onLoadWorkspaceFilePreview}
        loadEnabled={loadEnabled}
        secretMessageUuid={sourceMessage?.uuid ?? secretMessageUuid}
        onRequestSecretKey={onRequestSecretKey}
        requestSecretKeyPending={requestSecretKeyPending}
      />
    ),
    [
      depth,
      enableMentions,
      loadEnabled,
      maxDepth,
      mode,
      nextVisitedMessageUuids,
      onLoadWorkspaceFilePreview,
      onOpenMessage,
      resolveMention,
      sourceMessage,
      secretMessageUuid,
      onRequestSecretKey,
      requestSecretKeyPending,
    ],
  );
  const openMessage = useCallback(() => {
    onOpenMessage?.(reference.messageUuid);
  }, [onOpenMessage, reference.messageUuid]);
  const handleBlockClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (onOpenMessage == null) return;

      const target = event.target;
      if (!(target instanceof Element)) return;
      const interactiveTarget = target.closest(
        "a, button, input, textarea, select, [role='button'], [role='link']",
      );
      if (interactiveTarget != null && interactiveTarget !== event.currentTarget) {
        return;
      }
      if (target.closest("[data-workspace-quote='true']") !== event.currentTarget) return;
      const selection = window.getSelection();
      if (selection != null && !selection.isCollapsed) return;

      event.stopPropagation();
      openMessage();
    },
    [onOpenMessage, openMessage],
  );
  const handleBlockKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (onOpenMessage == null || event.key !== "Enter") {
        return;
      }

      const target = event.target;
      if (!(target instanceof Element)) return;
      const interactiveTarget = target.closest(
        "a, button, input, textarea, select, [role='button'], [role='link']",
      );
      if (interactiveTarget !== event.currentTarget) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      openMessage();
    },
    [onOpenMessage, openMessage],
  );
  const renderSecret = useCallback(
    (secret: WorkspaceSecretUrnReference) => (
      <EncryptedSecretFragment
        message={sourceMessage}
        reference={secret}
        requestPending={requestSecretKeyPending}
        onRequestKey={
          onRequestSecretKey == null || (sourceMessage?.uuid ?? secretMessageUuid) == null
            ? undefined
            : (allowUsableKey) =>
                onRequestSecretKey(
                  sourceMessage?.uuid ?? secretMessageUuid!,
                  secret,
                  allowUsableKey,
                )
        }
      />
    ),
    [sourceMessage, secretMessageUuid, onRequestSecretKey, requestSecretKeyPending],
  );
  const { headerLabel, messageContent } = resolveQuotePresentation({
    isForwardSnapshot,
    resolvedStatus: resolved.status,
    authorLabel,
    selectedText:
      sourceMessage?.payload.kind === "call"
        ? t("workspaceMessenger.callCard.title")
        : reference.selectedText,
    renderedSource,
    renderedHtml,
    visibleSegments,
    renderNestedQuote,
    renderSecret: loadEnabled ? renderSecret : undefined,
    decryption: encryptedSource == null ? null : decryption,
  });

  return (
    <WorkspaceMessageQuoteFrame
      header={isForwardSnapshot ? header : headerLabel}
      headerMuted={!isForwardSnapshot && resolved.status === "unavailable"}
      fullWidthBody={visibleSegments.some((segment) => segment.kind === "quote")}
      leading={
        !isForwardSnapshot &&
        sourceDocument?.mediaReference != null &&
        onLoadWorkspaceFilePreview != null ? (
          <WorkspaceMessageMediaThumbnail
            key={sourceDocument.mediaReference.fileUuid}
            reference={sourceDocument.mediaReference}
            onLoadWorkspaceFilePreview={onLoadWorkspaceFilePreview}
            onStatusChange={handleMediaThumbnailStatusChange}
          />
        ) : null
      }
      headerProps={{
        "data-workspace-quote-open": "true",
        className: isForwardSnapshot ? "mb-1" : "",
      }}
      className={onOpenMessage == null ? "" : "cursor-pointer"}
      data-workspace-quote="true"
      data-workspace-quote-mode={mode}
      data-workspace-quote-message-uuid={reference.messageUuid}
      data-workspace-quote-status={isForwardSnapshot ? "snapshot" : resolved.status}
      role="link"
      tabIndex={onOpenMessage == null ? -1 : 0}
      aria-disabled={onOpenMessage == null}
      aria-label={t("message.openInChat")}
      onClick={onOpenMessage == null ? undefined : handleBlockClick}
      onKeyDown={onOpenMessage == null ? undefined : handleBlockKeyDown}
    >
      {sourceMessage?.payload.kind === "poll" && reference.selectedText == null ? (
        <div className="whitespace-pre-wrap break-words text-sm">
          {summarizeMessengerPoll(sourceMessage.payload, sourceMessage.pollState)}
        </div>
      ) : sourceMessage != null && isMessengerKeyPayload(sourceMessage.payload) ? (
        encryptedMessageLabel(sourceMessage.payload)
      ) : (
        messageContent
      )}
    </WorkspaceMessageQuoteFrame>
  );
}
