import React from "react";
import { t } from "~/i18n/i18n";
import { Icon } from "~/shared/ui/icon";
import {
  TOPIC_PROMPT_BUTTON_CLASS_NAME,
  TOPIC_PROMPT_ICON_HOVER_MODE,
} from "../../pages/messenger/chat-topic-prompt-button.lib";
import { isComposerDisabled, resolveComposerPlaceholder } from "./chat-page-composer-section.lib";
import { MessageComposer } from "./message-composer.ui";
import { WorkspaceReplyTabs } from "./reply/workspace-reply.ui";
import type { ChatPageComposerSectionProps } from "./chat-page-composer-section.types";

export const ChatPageComposerSection = React.memo(function ChatPageComposerSection({
  mentionControlRef,
  onCreatePoll,
  isDmView,
  activeDmUserIds,
  dmPartnerDeactivated = false,
  activeStream,
  showTopicPrompt,
  streamSlug,
  onExpandStreamTopics,
  uploadProgress,
  onSend,
  onSendSticker,
  optimisticClearOnSend,
  sendDisabled,
  attachments,
  attachmentsBlockSend,
  onAddAttachments,
  onRemoveAttachment,
  onOpenComposerMedia,
  onComposerAttachmentsChange,
  onRetryAttachment,
  onCreateCallLink,
  onCancelUpload,
  activeTopic,
  replyQuote,
  onClearReply,
  workspaceReplySession,
  onSelectWorkspaceReplyTab,
  onRemoveWorkspaceReplyTab,
  onReorderWorkspaceReplyTab,
  outgoingBodyOverride,
  allowEmptyActiveValueSend = false,
  focusKey,
  navigationFocusKey,
  draftSessionKey,
  draftInitialValue,
  onComposerValueChange,
  onEditLastMessage,
  editSession,
  onSubmitEdit,
  onCancelEdit,
  composerCapabilities,
  secretFragments,
  resolveMention,
  onLoadWorkspaceFilePreview,
  aiMessagesContext,
  aiChatContext,
  readOnlyReason,
  mentionContext,
  joinedTop = false,
}: ChatPageComposerSectionProps) {
  // The old read-only mode remains for legacy scenarios.
  // The Workspace path passes capabilities instead: the UI is the same, but blocked actions get placeholders.
  const effectiveComposerCapabilities =
    composerCapabilities ??
    (readOnlyReason == null
      ? undefined
      : {
          upload: { mode: "unsupported" as const, unsupportedText: readOnlyReason },
          savedSnippets: { mode: "unsupported" as const, unsupportedText: readOnlyReason },
          preview: { mode: "unsupported" as const, unsupportedText: readOnlyReason },
          mentions: { mode: "unsupported" as const, unsupportedText: readOnlyReason },
          scheduledSend: { mode: "unsupported" as const, unsupportedText: readOnlyReason },
        });

  if (readOnlyReason != null) {
    return (
      <MessageComposer
        onSend={onSend}
        onSendSticker={onSendSticker}
        optimisticClearOnSend={optimisticClearOnSend}
        sendDisabled={sendDisabled}
        attachments={attachments}
        attachmentsBlockSend={attachmentsBlockSend}
        onAddAttachments={onAddAttachments}
        onRemoveAttachment={onRemoveAttachment}
        onOpenComposerMedia={onOpenComposerMedia}
        onComposerAttachmentsChange={onComposerAttachmentsChange}
        onRetryAttachment={onRetryAttachment}
        onCreateCallLink={undefined}
        onCancelUpload={onCancelUpload}
        disabled
        joinedTop={joinedTop}
        uploadProgress={uploadProgress}
        placeholder={readOnlyReason}
        activeTopic={activeTopic ?? undefined}
        replyQuote={null}
        onClearReply={onClearReply}
        initialValue={undefined}
        onValueChange={onComposerValueChange}
        onEditLastMessage={onEditLastMessage}
        editSession={null}
        onSubmitEdit={onSubmitEdit}
        onCancelEdit={onCancelEdit}
        secretFragments={secretFragments}
        capabilities={effectiveComposerCapabilities}
        resolveMention={resolveMention}
        onLoadWorkspaceFilePreview={onLoadWorkspaceFilePreview}
        aiMessagesContext={[]}
        aiChatContext={undefined}
        mentionContext={mentionContext}
      />
    );
  }

  if (showTopicPrompt) {
    return (
      <button
        type="button"
        onClick={onExpandStreamTopics}
        disabled={!streamSlug}
        data-icon-hover={TOPIC_PROMPT_ICON_HOVER_MODE}
        className={TOPIC_PROMPT_BUTTON_CLASS_NAME}
        aria-label={t("chat.selectTopic")}
      >
        <span className="mr-2 inline-flex align-middle">
          <Icon name="marker" size={20} className="text-current" />
        </span>
        <span>{t("chat.selectTopic")}</span>
      </button>
    );
  }

  const placeholder = resolveComposerPlaceholder({
    dmPartnerDeactivated,
    isDmView,
    activeDmUserIds,
    activeStream,
  });

  const showWorkspaceReplyTabs =
    (editSession == null || editSession.preserveWorkspaceReplyContext === true) &&
    workspaceReplySession != null &&
    workspaceReplySession.tabs.length > 1 &&
    onSelectWorkspaceReplyTab != null &&
    onRemoveWorkspaceReplyTab != null &&
    onReorderWorkspaceReplyTab != null;

  return (
    <MessageComposer
      mentionControlRef={mentionControlRef}
      onCreatePoll={onCreatePoll}
      onSend={onSend}
      onSendSticker={onSendSticker}
      optimisticClearOnSend={optimisticClearOnSend}
      sendDisabled={sendDisabled}
      attachments={attachments}
      attachmentsBlockSend={attachmentsBlockSend}
      onAddAttachments={onAddAttachments}
      onRemoveAttachment={onRemoveAttachment}
      onOpenComposerMedia={onOpenComposerMedia}
      onComposerAttachmentsChange={onComposerAttachmentsChange}
      onRetryAttachment={onRetryAttachment}
      onCreateCallLink={onCreateCallLink}
      onCancelUpload={onCancelUpload}
      disabled={isComposerDisabled({
        dmPartnerDeactivated,
        isDmView,
        activeDmUserIds,
        activeStream,
      })}
      joinedTop={joinedTop}
      uploadProgress={uploadProgress}
      placeholder={placeholder}
      activeTopic={activeTopic ?? undefined}
      replyQuote={replyQuote}
      onClearReply={onClearReply}
      leadingContent={
        showWorkspaceReplyTabs ? (
          <WorkspaceReplyTabs
            session={workspaceReplySession}
            onSelect={onSelectWorkspaceReplyTab}
            onRemove={onRemoveWorkspaceReplyTab}
            onReorder={onReorderWorkspaceReplyTab}
          />
        ) : null
      }
      outgoingBodyOverride={outgoingBodyOverride}
      workspaceReplyTabs={
        workspaceReplySession?.tabs.length ? workspaceReplySession.tabs : undefined
      }
      workspaceReplyActiveTabId={workspaceReplySession?.activeTabId}
      allowEmptyActiveValueSend={allowEmptyActiveValueSend}
      focusKey={focusKey}
      navigationFocusKey={navigationFocusKey}
      draftSessionKey={draftSessionKey}
      initialValue={draftInitialValue}
      onValueChange={onComposerValueChange}
      onEditLastMessage={onEditLastMessage}
      editSession={editSession}
      onSubmitEdit={onSubmitEdit}
      onCancelEdit={onCancelEdit}
      secretFragments={secretFragments}
      capabilities={effectiveComposerCapabilities}
      resolveMention={resolveMention}
      onLoadWorkspaceFilePreview={onLoadWorkspaceFilePreview}
      aiMessagesContext={aiMessagesContext}
      aiChatContext={aiChatContext}
      mentionContext={mentionContext}
    />
  );
});
