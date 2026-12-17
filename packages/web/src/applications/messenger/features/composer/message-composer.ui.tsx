import React, {
  useState,
  useRef,
  useMemo,
  useCallback,
  useLayoutEffect,
  useImperativeHandle,
  useEffect,
  useId,
  type ReactNode,
} from "react";
import { useChatsCatalog } from "~/applications/messenger/model/chats/chats";
import { containsStickerMarkdown } from "~/applications/messenger/model/stickers/sticker.api";
import { AiComposerButton } from "~/features/ai-reply/ai-reply.ui";
import { recordMentionPick } from "~/features/mention-suggest/mention-frecency.lib";
import type { MentionSuggestion } from "~/features/mention-suggest/mention-suggest.types";
import { useSettingsStore } from "~/features/settings/settings.model";
import { t } from "~/i18n/i18n";
import AlternateEmailSvg from "~/shared/assets/icons/composer-alternate-email.svg?react";
import ChatSvg from "~/shared/assets/icons/composer-chat.svg?react";
import ScheduleSvg from "~/shared/assets/icons/composer-schedule.svg?react";
import { useViewportKeyboard } from "~/shared/lib/touch";
import { isWebView } from "~/shared/lib/webview";
import { hasWorkspaceSecretDraft } from "~/shared/lib/workspace-secret-draft.lib";
import { DropdownMenu, type DropdownMenuItem } from "~/shared/ui/dropdown-menu";
import { WidgetErrorBoundary } from "~/shared/ui/error-boundary";
import { Icon } from "~/shared/ui/icon";
import { ScrollArea } from "~/shared/ui/scroll-area";
import {
  MessageComposerAiActionMenuLayer,
  MessageComposerSmartReplyStrip,
} from "./message-composer-ai-surfaces.ui";
import {
  buildOutgoingMessageBody,
  buildWorkspaceComposerImageAliases,
  getWorkspaceComposerImageAliasLocalIds,
  insertWorkspaceMention,
  prepareAttachmentFiles,
  prepareWorkspaceComposerBody,
  removeWorkspaceComposerImageAlias,
  resolveTomorrowMorningTimestamp,
  serializeWorkspaceComposerImageAliases,
  stripWorkspaceComposerImageAliases,
} from "./message-composer-body.lib";
import {
  AI_UNAVAILABLE_POPOVER_HEIGHT,
  AI_UNAVAILABLE_POPOVER_WIDTH,
  COMPOSER_TEXTAREA_MAX_HEIGHT_PX,
  COMPOSER_TEXTAREA_MIN_HEIGHT_PX,
  COMPOSER_TEXTAREA_RESIZE_HANDLE_MIN_HEIGHT_PX,
  MEDIA_PICKER_HEIGHT,
  MEDIA_PICKER_WIDTH,
  SAVED_SNIPPETS_MENU_HEIGHT,
  SAVED_SNIPPETS_MENU_WIDTH,
  SCHEDULE_MENU_HEIGHT,
  SCHEDULE_MENU_WIDTH,
  SCHEDULE_MAX_WAKE_DELAY_MS,
  SCHEDULE_MIN_WAKE_DELAY_MS,
  SCHEDULE_RETRY_DELAY_MS,
} from "./message-composer-constants.lib";
import { useComposerDraft } from "./message-composer-draft.hook";
import { getComposerEmojiSuggestions, getComposerEmojiTrigger } from "./message-composer-emoji.lib";
import { getFloatingPickerStyle } from "./message-composer-floating.lib";
import {
  MessageComposerAttachIcon,
  MessageComposerBottomPanelCloseIcon,
  MessageComposerBottomPanelOpenIcon,
  MessageComposerEmojiIcon,
  MessageComposerSendIcon,
} from "./message-composer-icons.ui";
import { resolveComposerKeyboardInsetPx } from "./message-composer-keyboard-inset.lib";
import { MessageComposerMediaPickerPopover } from "./message-composer-media-picker-popover.ui";
import {
  useComposerMentionMembership,
  type ComposerMentionedUser,
} from "./message-composer-mention-membership.hook";
import { ConnectedComposerMentionMembershipNotice } from "./message-composer-mention-membership.ui";
import { useComposerMentions } from "./message-composer-mentions.hook";
import {
  createWorkspaceComposerMentionParser,
  type WorkspaceComposerMention,
} from "./message-composer-mentions.lib";
import { ComposerModeTabs } from "./message-composer-mode-tabs.ui";
import { MessageComposerEditNotice, MessageComposerPreface } from "./message-composer-preface.ui";
import { MessageComposerPreviewBody } from "./message-composer-preview-body.ui";
import { useMessageComposerPreview } from "./message-composer-preview.hook";
import {
  getWorkspaceComposerReferenceSuggestions,
  insertWorkspaceComposerReference,
  replaceWorkspaceComposerLinks,
  type WorkspaceComposerReference,
} from "./message-composer-reference.lib";
import { useMessageComposerResize } from "./message-composer-resize.hook";
import {
  isComposerResizeHandleVisible,
  resolveComposerHeightButtonVisibility,
} from "./message-composer-resize.lib";
import {
  MessageComposerHeightButton,
  MessageComposerResizeHandle,
} from "./message-composer-resize.ui";
import { MessageComposerSavedSnippetsDialog } from "./message-composer-saved-snippets-dialog.ui";
import { useComposerSavedSnippetsStore } from "./message-composer-saved-snippets.model";
import { MessageComposerSchedulePopover } from "./message-composer-schedule-popover.ui";
import { buildScheduledComposerMessage } from "./message-composer-schedule.lib";
import { wrapSelection } from "./message-composer-selection.lib";
import {
  COMPOSER_COMPACT_INLINE_FIELD_GAP,
  COMPOSER_COMPACT_RAIL_FIELD_GAP,
  COMPOSER_COMPACT_RAIL_STACK,
  COMPOSER_COMPACT_TRAILING_ACTIONS_GAP,
  COMPOSER_COMPACT_TRAILING_INSET,
  COMPOSER_LEADING_CONTROLS_INSET,
  COMPOSER_TOOLBAR_SEND_CLEARANCE,
  TOOLBAR_BTN,
} from "./message-composer-styles.lib";
import { FormattingToolbar } from "./message-composer-toolbar.ui";
import { useMessageComposerUpload } from "./message-composer-upload.hook";
import { MessageComposerWriteBody } from "./message-composer-write-body.ui";
import { buildWorkspaceReplyMarkdown } from "./reply/workspace-reply.lib";
import type { ComposerSendNewlineMode } from "./message-composer-input-commands.lib";
import type { ComposerSuggestion } from "./message-composer-mention-dropdown.types";
import type { SavedSnippet } from "./message-composer-saved-snippets.types";
import type { ScheduleMenuOption } from "./message-composer-schedule-popover.types";
import type {
  MessageComposerActionCapability,
  ComposerMode,
  MessageComposerProps,
  MessageComposerSendResult,
  ScheduledComposerMessage,
} from "./message-composer.types";
import type { EmojiClickData } from "emoji-picker-react";

export type { ReplyQuote } from "./message-composer.types";

// TODO: Re-enable after scheduled send uses a backend API and persists the target chat.
const ENABLE_SCHEDULED_SEND_UI = false;

const DEFAULT_ACTION_CAPABILITY: MessageComposerActionCapability = { mode: "enabled" };

function PollButton({ onClick, disabled }: Readonly<{ onClick: () => void; disabled: boolean }>) {
  return (
    <button
      type="button"
      className={TOOLBAR_BTN}
      onClick={onClick}
      disabled={disabled}
      aria-label={t("pollForm.title")}
      title={t("pollForm.title")}
    >
      <Icon name="poll" size={24} />
    </button>
  );
}

type ComposerTextEditingCommand = "cut" | "copy" | "paste" | "selectAll";

function resolveActionCapability(
  capability: MessageComposerActionCapability | undefined,
): MessageComposerActionCapability {
  return capability ?? DEFAULT_ACTION_CAPABILITY;
}

function isActionSupported(capability: MessageComposerActionCapability): boolean {
  return capability.mode === "enabled";
}

function resolveToolbarActionLabel(
  supported: boolean,
  capability: MessageComposerActionCapability,
  supportedLabel: string,
): string {
  return supported
    ? supportedLabel
    : (capability.unsupportedText ?? t("composer.actionUnsupported"));
}

interface MessageComposerToolbarRowProps {
  onCreatePoll?: () => void;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  mode: ComposerMode;
  onModeChange: (nextMode: ComposerMode) => void;
  showPreviewTab: boolean;
  modeButtonRef: React.RefObject<HTMLButtonElement | null>;
  secretFragmentsEnabled?: boolean;
  isEditing: boolean;
  disabled: boolean;
  uploadSupported: boolean;
  uploadCapability: MessageComposerActionCapability;
  scheduledSendSupported: boolean;
  scheduledSendCapability: MessageComposerActionCapability;
  savedSnippetsSupported: boolean;
  onCreateCallLink: (() => string | null | undefined) | undefined;
  onAttachClick: () => void;
  onCreateCallLinkClick: () => void;
  onToggleScheduleMenu: () => void;
  onToggleSavedSnippetsMenu: () => void;
  onToggleAiUnavailablePopover: () => void;
  onToggleMediaPicker: () => void;
  onValueChange: (value: string) => void;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  scheduleButtonRef: React.RefObject<HTMLButtonElement | null>;
  savedSnippetsButtonRef: React.RefObject<HTMLButtonElement | null>;
  aiButtonAnchorRef: React.RefObject<HTMLSpanElement | null>;
  emojiButtonRef: React.RefObject<HTMLButtonElement | null>;
  aiMenuOpen: boolean;
  mediaPickerOpen: boolean;
}

interface MessageComposerCompactLeadingControlsProps {
  onExpandedChange: (expanded: boolean) => void;
  verticalRail: boolean;
  railActions: ReactNode;
}

const MessageComposerCompactLeadingControls =
  React.memo<MessageComposerCompactLeadingControlsProps>(
    function MessageComposerCompactLeadingControls({
      onExpandedChange,
      verticalRail,
      railActions,
    }) {
      return (
        <div
          data-testid="composer-compact-controls"
          className={
            verticalRail
              ? COMPOSER_COMPACT_RAIL_STACK
              : "mb-1 flex flex-shrink-0 items-center self-end"
          }
        >
          {/* Rail actions first so the formatting toggle stays the bottom-most icon. */}
          {verticalRail ? railActions : null}
          <button
            type="button"
            className={`${TOOLBAR_BTN} text-composer-icon`}
            onClick={() => onExpandedChange(true)}
            aria-label={t("composer.expandToolbar")}
            title={t("composer.expandToolbar")}
            aria-expanded="false"
          >
            <MessageComposerBottomPanelCloseIcon />
          </button>
        </div>
      );
    },
  );

interface MessageComposerCompactActionControlsProps {
  disabled: boolean;
  uploadSupported: boolean;
  uploadCapability: MessageComposerActionCapability;
  onAttachClick: () => void;
  onToggleMediaPicker: () => void;
  emojiButtonRef: React.RefObject<HTMLButtonElement | null>;
  mediaPickerOpen: boolean;
  verticalRail?: boolean;
}

const MessageComposerCompactSecondaryActionControls =
  React.memo<MessageComposerCompactActionControlsProps>(
    function MessageComposerCompactSecondaryActionControls({
      disabled,
      uploadSupported,
      uploadCapability,
      onAttachClick,
      onToggleMediaPicker,
      emojiButtonRef,
      mediaPickerOpen,
      verticalRail = false,
    }) {
      const attachLabel = resolveToolbarActionLabel(
        uploadSupported,
        uploadCapability,
        t("a11y.attachFile"),
      );

      return (
        <div
          data-testid={
            verticalRail ? "composer-compact-rail-actions" : "composer-compact-trailing-controls"
          }
          className={`flex flex-shrink-0 ${
            verticalRail
              ? "flex-col gap-1"
              : `mb-1 items-center ${COMPOSER_COMPACT_TRAILING_ACTIONS_GAP} self-end`
          }`}
        >
          <button
            type="button"
            className={`${TOOLBAR_BTN} text-composer-icon`}
            onClick={onAttachClick}
            disabled={disabled}
            aria-label={attachLabel}
            title={attachLabel}
          >
            <MessageComposerAttachIcon compact />
          </button>
          <button
            ref={emojiButtonRef}
            type="button"
            className={`${TOOLBAR_BTN} flex-shrink-0 ${
              mediaPickerOpen ? "text-icon-active" : "text-composer-icon"
            }`}
            onClick={onToggleMediaPicker}
            disabled={disabled}
            aria-label={t("a11y.emojiAndStickers")}
            title={t("a11y.emojiAndStickers")}
            aria-pressed={mediaPickerOpen}
          >
            <MessageComposerEmojiIcon />
          </button>
        </div>
      );
    },
  );

const MessageComposerToolbarRow = React.memo<MessageComposerToolbarRowProps>(
  function MessageComposerToolbarRow({
    onCreatePoll,
    expanded,
    onExpandedChange,
    mode,
    onModeChange,
    showPreviewTab,
    modeButtonRef,
    secretFragmentsEnabled,
    isEditing,
    disabled,
    uploadSupported,
    uploadCapability,
    scheduledSendSupported,
    scheduledSendCapability,
    savedSnippetsSupported,
    onCreateCallLink,
    onAttachClick,
    onCreateCallLinkClick,
    onToggleScheduleMenu,
    onToggleSavedSnippetsMenu,
    onToggleAiUnavailablePopover,
    onToggleMediaPicker,
    onValueChange,
    textareaRef,
    scheduleButtonRef,
    savedSnippetsButtonRef,
    aiButtonAnchorRef,
    emojiButtonRef,
    aiMenuOpen,
    mediaPickerOpen,
  }) {
    const attachLabel = resolveToolbarActionLabel(
      uploadSupported,
      uploadCapability,
      t("a11y.attachFile"),
    );
    const scheduleLabel = resolveToolbarActionLabel(
      scheduledSendSupported,
      scheduledSendCapability,
      t("a11y.messageMenu"),
    );
    const fileTrigger = (
      <button
        type="button"
        className={TOOLBAR_BTN}
        onClick={onAttachClick}
        disabled={disabled}
        aria-label={attachLabel}
        title={attachLabel}
      >
        <MessageComposerAttachIcon />
      </button>
    );
    const callLinkTrigger =
      !isEditing && onCreateCallLink != null ? (
        <button
          type="button"
          className={TOOLBAR_BTN}
          onClick={onCreateCallLinkClick}
          disabled={disabled}
          aria-label={t("call.createCallLink")}
          title={t("call.createCallLink")}
        >
          <AlternateEmailSvg
            width={24}
            height={24}
            data-composer-icon="alternate-email"
            aria-hidden
          />
        </button>
      ) : undefined;
    const scheduleTrigger =
      !isEditing && ENABLE_SCHEDULED_SEND_UI ? (
        <button
          ref={scheduleButtonRef}
          type="button"
          className={TOOLBAR_BTN}
          onClick={onToggleScheduleMenu}
          disabled={disabled}
          aria-label={scheduleLabel}
          title={scheduleLabel}
        >
          <ScheduleSvg width={24} height={24} data-composer-icon="schedule" aria-hidden />
        </button>
      ) : undefined;
    const snippetsTrigger =
      !isEditing && savedSnippetsSupported ? (
        <button
          ref={savedSnippetsButtonRef}
          type="button"
          className={TOOLBAR_BTN}
          onClick={onToggleSavedSnippetsMenu}
          disabled={disabled}
          aria-label={t("composer.savedSnippets")}
          title={t("composer.savedSnippets")}
        >
          <ChatSvg width={24} height={21.412} data-composer-icon="chat" aria-hidden />
        </button>
      ) : undefined;
    const aiTrigger = !isEditing ? (
      <span ref={aiButtonAnchorRef}>
        <AiComposerButton onClick={onToggleAiUnavailablePopover} active={aiMenuOpen} />
      </span>
    ) : undefined;

    const emojiTrigger = (
      <button
        ref={emojiButtonRef}
        type="button"
        className={`${TOOLBAR_BTN} ${mediaPickerOpen ? "text-icon-active" : "text-composer-icon"}`}
        onClick={onToggleMediaPicker}
        disabled={disabled}
        aria-label={t("a11y.emojiAndStickers")}
        title={t("a11y.emojiAndStickers")}
        aria-pressed={mediaPickerOpen}
      >
        <MessageComposerEmojiIcon />
      </button>
    );

    const toolbarToggle = (
      <button
        type="button"
        className={`${TOOLBAR_BTN} text-composer-icon disabled:opacity-40`}
        onClick={() => onExpandedChange(!expanded)}
        disabled={mode === "preview"}
        aria-label={expanded ? t("composer.collapseToolbar") : t("composer.expandToolbar")}
        title={expanded ? t("composer.collapseToolbar") : t("composer.expandToolbar")}
        aria-expanded={expanded}
      >
        <MessageComposerBottomPanelOpenIcon />
      </button>
    );

    if (!expanded) return null;

    return (
      <ScrollArea
        data-testid="composer-toolbar-row"
        axis="x"
        scrollbar="hidden"
        className="h-8 flex-shrink-0"
      >
        <div
          className={`flex w-max min-w-full items-center gap-2 ${COMPOSER_LEADING_CONTROLS_INSET}`}
        >
          {toolbarToggle}
          <ComposerModeTabs
            mode={mode}
            onChange={onModeChange}
            showPreviewTab={showPreviewTab}
            buttonRef={modeButtonRef}
          />

          {mode === "write" && (
            <FormattingToolbar
              disabled={disabled}
              secretFragmentsEnabled={secretFragmentsEnabled}
              textareaRef={textareaRef}
              onValueChange={onValueChange}
              fileTrigger={fileTrigger}
              emojiTrigger={emojiTrigger}
              callLinkTrigger={callLinkTrigger}
              scheduleTrigger={scheduleTrigger}
              snippetsTrigger={snippetsTrigger}
              aiTrigger={aiTrigger}
              pollTrigger={
                !isEditing && onCreatePoll ? (
                  <PollButton onClick={onCreatePoll} disabled={disabled} />
                ) : undefined
              }
            />
          )}
        </div>
      </ScrollArea>
    );
  },
);

export const MessageComposerInner: React.FC<MessageComposerProps> = ({
  mentionControlRef,
  onCreatePoll,
  onSend,
  onSendSticker,
  optimisticClearOnSend = false,
  attachments,
  attachmentsBlockSend = false,
  onAddAttachments,
  onRemoveAttachment,
  onOpenComposerMedia,
  onComposerAttachmentsChange,
  onRetryAttachment,
  onSubmitEdit,
  onCancelEdit,
  onCreateCallLink,
  onCancelUpload,
  disabled = false,
  sendDisabled = false,
  joinedTop = false,
  uploadProgress,
  placeholder = t("chat.sendPlaceholder"),
  activeTopic,
  replyQuote,
  onClearReply,
  leadingContent,
  outgoingBodyOverride,
  workspaceReplyTabs,
  workspaceReplyActiveTabId,
  allowEmptyActiveValueSend = false,
  focusKey,
  navigationFocusKey,
  mentionContext,
  initialValue,
  draftSessionKey,
  onValueChange,
  onEditLastMessage,
  editSession,
  capabilities,
  encrypted = false,
  secretFragments,
  resolveMention,
  onLoadWorkspaceFilePreview,
  aiMessagesContext,
  aiChatContext,
}) => {
  useEffect(() => {
    onComposerAttachmentsChange?.(attachments ?? []);
  }, [attachments, onComposerAttachmentsChange]);
  useEffect(() => () => onComposerAttachmentsChange?.([]), [onComposerAttachmentsChange]);

  // Capabilities preserve the composer layout while deciding whether an action can hit the backend.
  const sendNewlineMode: ComposerSendNewlineMode = "enter-sends";
  const [mode, setMode] = useState<ComposerMode>("write");
  const isToolbarExpanded = useSettingsStore((state) => state.composerToolbarExpanded);
  const setToolbarExpanded = useSettingsStore((state) => state.setComposerToolbarExpanded);
  const [textareaContentHeight, setTextareaContentHeight] = useState(
    COMPOSER_TEXTAREA_MIN_HEIGHT_PX,
  );
  const [heightButtonVisible, setHeightButtonVisible] = useState(false);
  const [mediaPickerOpen, setMediaPickerOpen] = useState(false);
  const [mediaPickerStyle, setMediaPickerStyle] = useState<React.CSSProperties>({});
  const [scheduleMenuOpen, setScheduleMenuOpen] = useState(false);
  const [scheduleMenuStyle, setScheduleMenuStyle] = useState<React.CSSProperties>({});
  const [savedSnippetsMenuOpen, setSavedSnippetsMenuOpen] = useState(false);
  const [savedSnippetsMenuStyle, setSavedSnippetsMenuStyle] = useState<React.CSSProperties>({});
  const [aiMenuStyle, setAiMenuStyle] = useState<React.CSSProperties>({});
  const [savedSnippetsFilter, setSavedSnippetsFilter] = useState("");
  const [savedSnippetCreateMode, setSavedSnippetCreateMode] = useState(false);
  const [savedSnippetTitle, setSavedSnippetTitle] = useState("");
  const [savedSnippetContent, setSavedSnippetContent] = useState("");
  const [savedSnippetSaving, setSavedSnippetSaving] = useState(false);
  const [sendInFlight, setSendInFlight] = useState(false);
  const [createNewSecretKey, setCreateNewSecretKey] = useState(false);
  const editSubmitInFlightRef = useRef(false);
  const [unsupportedActionText, setUnsupportedActionText] = useState<string | null>(null);
  const [aiMenuNotificationText, setAiMenuNotificationText] = useState<string | null>(null);
  const uploadCapability = resolveActionCapability(capabilities?.upload);
  const savedSnippetsCapability = resolveActionCapability(capabilities?.savedSnippets);
  const previewCapability = resolveActionCapability(capabilities?.preview);
  const mentionsCapability = resolveActionCapability(capabilities?.mentions);
  const scheduledSendCapability = resolveActionCapability(capabilities?.scheduledSend);
  const uploadSupported = isActionSupported(uploadCapability);
  const controlledAttachmentsEnabled = attachments != null && onAddAttachments != null;
  const controlledAttachmentFileNames = useMemo(
    () => attachments?.map((attachment) => attachment.fileName) ?? [],
    [attachments],
  );
  const imageAliases = useMemo(
    () =>
      buildWorkspaceComposerImageAliases(
        (attachments ?? []).flatMap((attachment) => {
          const isImage =
            attachment.contentType.startsWith("image/") ||
            (attachment.workspaceFile?.kind === "media" &&
              attachment.workspaceFile.mediaKind === "image");
          if (attachment.status !== "ready" || attachment.previewMarkdown == null || !isImage) {
            return [];
          }
          return [
            {
              localId: attachment.localId,
              fileName: attachment.fileName,
              canonicalMarkdown: attachment.previewMarkdown,
            },
          ];
        }),
      ),
    [attachments],
  );
  const savedSnippetsSupported = isActionSupported(savedSnippetsCapability);
  const previewSupported = isActionSupported(previewCapability);
  const mentionsSupported = isActionSupported(mentionsCapability);
  const scheduledSendSupported = isActionSupported(scheduledSendCapability);
  // Saved snippets are intentionally local-only until Workspace exposes this contract.
  const savedSnippets = useComposerSavedSnippetsStore((s) => s.snippets);
  const savedSnippetsLoading = useComposerSavedSnippetsStore((s) => s.loadingInitial);
  const savedSnippetsErrorCode = useComposerSavedSnippetsStore((s) => s.error);
  const openSavedSnippets = useComposerSavedSnippetsStore((s) => s.openSavedSnippets);
  const createSavedSnippetAndSync = useComposerSavedSnippetsStore(
    (s) => s.createSavedSnippetAndSync,
  );
  const clearSavedSnippetsError = useComposerSavedSnippetsStore((s) => s.clearSavedSnippetsError);
  const [scheduledMessages, setScheduledMessages] = useState<ScheduledComposerMessage[]>([]);
  const [aiMenuOpen, setAiMenuOpen] = useState(false);
  const persistValueChange = useCallback(
    (nextValue: string) => {
      onValueChange?.(stripWorkspaceComposerImageAliases(nextValue, imageAliases));
    },
    [imageAliases, onValueChange],
  );
  const { value, setValue, setDisplayedValue, isEditing } = useComposerDraft({
    initialValue,
    draftSessionKey,
    editSession,
    onValueChange: persistValueChange,
    setAiMenuOpen,
    setScheduleMenuOpen,
    setSavedSnippetsMenuOpen,
    setMediaPickerOpen,
    setMode,
  });
  const secretDraftActive = hasWorkspaceSecretDraft(value);
  useEffect(() => {
    setCreateNewSecretKey(false);
  }, [draftSessionKey, editSession?.messageId, editSession?.sessionKey, secretDraftActive]);

  const inlineImageLocalIds = useMemo(
    () => getWorkspaceComposerImageAliasLocalIds(value, imageAliases),
    [imageAliases, value],
  );
  const handleRemoveAttachment = useCallback(
    (localId: string) => {
      const alias = imageAliases.find((candidate) => candidate.localId === localId);
      if (alias != null) {
        setValue((currentValue) => removeWorkspaceComposerImageAlias(currentValue, alias));
      }
      onRemoveAttachment?.(localId);
    },
    [imageAliases, onRemoveAttachment, setValue],
  );
  const handleRemoveImageFromText = useCallback(
    (localId: string) => {
      const alias = imageAliases.find((candidate) => candidate.localId === localId);
      if (alias != null)
        setValue((currentValue) => removeWorkspaceComposerImageAlias(currentValue, alias));
    },
    [imageAliases, setValue],
  );
  const {
    mentionSuggestions,
    showMentions,
    setMentionQuery,
    showMentionDropdown,
    hideMentionDropdown,
    activeMentionIndex,
    setActiveMentionIndex,
    mentionStartPos,
    setMentionStartPos,
    mentionUsers,
  } = useComposerMentions({
    enabled: mentionsSupported,
    ...(mentionContext != null ? { context: mentionContext } : {}),
  });
  const workspaceComposerMentions = useMemo<WorkspaceComposerMention[]>(() => {
    const displayNameCounts = new Map<string, number>();
    for (const user of mentionUsers) {
      displayNameCounts.set(user.displayName, (displayNameCounts.get(user.displayName) ?? 0) + 1);
    }
    return mentionUsers.map((user) => ({
      userUuid: user.userUuid,
      displayName: user.displayName,
      visibleText:
        (displayNameCounts.get(user.displayName) ?? 0) > 1
          ? `${user.displayName} (${user.username})`
          : user.displayName,
    }));
  }, [mentionUsers]);
  const workspaceComposerMentionsByUserUuid = useMemo(
    () => new Map(workspaceComposerMentions.map((mention) => [mention.userUuid, mention] as const)),
    [workspaceComposerMentions],
  );
  const parseComposerMentions = useMemo(
    () =>
      createWorkspaceComposerMentionParser(workspaceComposerMentions, {
        secretFragments: !encrypted,
      }),
    [encrypted, workspaceComposerMentions],
  );
  const messengerOwnerKey = useChatsCatalog((state) => state.ownerKey);
  const workspaceReferencesEnabled =
    capabilities?.mentions?.mode === "enabled" && messengerOwnerKey != null;
  const streamIds = useChatsCatalog((state) => state.streamIds);
  const streamsById = useChatsCatalog((state) => state.streamsById);
  const topicIds = useChatsCatalog((state) => state.topicIds);
  const topicsById = useChatsCatalog((state) => state.topicsById);
  const [showWorkspaceReferences, setShowWorkspaceReferences] = useState(false);
  const [workspaceReferenceQuery, setWorkspaceReferenceQuery] = useState("");
  const [activeWorkspaceReferenceIndex, setActiveWorkspaceReferenceIndex] = useState(0);
  const [workspaceReferenceStartPos, setWorkspaceReferenceStartPos] = useState(0);
  const resetWorkspaceReferenceState = useCallback(() => {
    setShowWorkspaceReferences(false);
    setWorkspaceReferenceQuery("");
    setActiveWorkspaceReferenceIndex(0);
    setWorkspaceReferenceStartPos(0);
  }, []);
  const workspaceReferenceSuggestions = useMemo(() => {
    if (!workspaceReferencesEnabled) return [];
    return getWorkspaceComposerReferenceSuggestions({
      streamIds,
      streamsById,
      topicIds,
      topicsById,
      query: workspaceReferenceQuery,
    });
  }, [
    streamIds,
    streamsById,
    topicIds,
    topicsById,
    workspaceReferenceQuery,
    workspaceReferencesEnabled,
  ]);
  const composerScope = useMemo(
    () => ({
      draftSessionKey,
      editKey: editSession?.sessionKey,
      editMessageId: editSession?.messageId,
    }),
    [draftSessionKey, editSession?.sessionKey, editSession?.messageId],
  );
  const [emojiTrigger, setEmojiTrigger] = useState<{
    scope: typeof composerScope;
    value: string;
    cursor: number;
    query: string;
    activeIndex: number;
  } | null>(null);
  const dismissedEmojiTrigger = useRef<{ value: string; cursor: number } | null>(null);
  const activeEmojiTrigger =
    emojiTrigger?.scope === composerScope && emojiTrigger.value === value ? emojiTrigger : null;
  const emojiQuery = activeEmojiTrigger?.query ?? null;
  const showEmojiSuggestions = activeEmojiTrigger != null;
  const emojiSuggestions = useMemo(
    () => (emojiQuery == null ? [] : getComposerEmojiSuggestions(emojiQuery)),
    [emojiQuery],
  );
  let composerSuggestions: ComposerSuggestion[] = mentionSuggestions;
  let activeComposerSuggestionIndex = activeMentionIndex;
  if (activeEmojiTrigger != null) {
    composerSuggestions = emojiSuggestions;
    activeComposerSuggestionIndex = activeEmojiTrigger.activeIndex;
  } else if (showWorkspaceReferences) {
    composerSuggestions = workspaceReferenceSuggestions;
    activeComposerSuggestionIndex = activeWorkspaceReferenceIndex;
  }
  const showComposerSuggestions = showEmojiSuggestions || showMentions || showWorkspaceReferences;
  const preservesWorkspaceReplyContext = editSession?.preserveWorkspaceReplyContext === true;
  const effectiveReplyQuote = isEditing && !preservesWorkspaceReplyContext ? null : replyQuote;
  const composerRef = useRef<HTMLDivElement>(null);
  const noticesRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const modeButtonRef = useRef<HTMLButtonElement>(null);
  const [textEditingContextAnchor, setTextEditingContextAnchor] = useState<{
    left: number;
    top: number;
    hasSelection: boolean;
  } | null>(null);
  const textEditingSelectionRef = useRef<{
    start: number;
    end: number;
    direction: SelectionDirection;
  }>({
    start: 0,
    end: 0,
    direction: "none",
  });
  const composerResize = useMessageComposerResize({
    composerRef,
    noticesRef,
    enabled: textareaContentHeight >= COMPOSER_TEXTAREA_RESIZE_HANDLE_MIN_HEIGHT_PX,
    textareaContentHeight,
    textareaRef,
  });
  const manualResizeReleaseVersionRef = useRef(composerResize.manualResizeReleaseVersion);
  const textareaId = useId();
  const inputDisabled = disabled || sendInFlight;
  const [sendFocusRequest, setSendFocusRequest] = useState(0);
  const appliedSendFocusRequestRef = useRef(0);
  const prevDisabledRef = useRef(inputDisabled);
  const suppressEnableFocusRef = useRef(false);
  const prevReplyQuoteIdRef = useRef<number | string | null>(null);
  const prevFocusKeyRef = useRef(focusKey);
  const appliedNavigationFocusKeyRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (
      navigationFocusKey == null ||
      navigationFocusKey === appliedNavigationFocusKeyRef.current ||
      inputDisabled ||
      isEditing ||
      mode !== "write"
    )
      return;
    textareaRef.current?.focus();
    appliedNavigationFocusKeyRef.current = navigationFocusKey;
  }, [inputDisabled, isEditing, mode, navigationFocusKey]);
  useLayoutEffect(() => {
    const wasDisabled = prevDisabledRef.current;
    prevDisabledRef.current = inputDisabled;
    const sendRequestedFocus = appliedSendFocusRequestRef.current !== sendFocusRequest;
    const suppressFocus = suppressEnableFocusRef.current;
    if (!inputDisabled) suppressEnableFocusRef.current = false;
    if (
      !inputDisabled &&
      !suppressFocus &&
      mode === "write" &&
      (wasDisabled || sendRequestedFocus)
    ) {
      // Focus only after React has committed the enabled textarea to the DOM.
      const textarea = textareaRef.current;
      textarea?.focus();
      if (sendRequestedFocus) textarea?.setSelectionRange(0, 0);
      appliedSendFocusRequestRef.current = sendFocusRequest;
    }
  }, [inputDisabled, mode, sendFocusRequest]);
  useLayoutEffect(() => {
    const replyId = effectiveReplyQuote?.id ?? null;
    const prevReplyId = prevReplyQuoteIdRef.current;
    prevReplyQuoteIdRef.current = replyId;
    if (replyId != null && replyId !== prevReplyId && !disabled && mode === "write") {
      textareaRef.current?.focus();
    }
  }, [effectiveReplyQuote, disabled, mode]);
  useLayoutEffect(() => {
    const previousFocusKey = prevFocusKeyRef.current;
    prevFocusKeyRef.current = focusKey;
    if (
      focusKey != null &&
      focusKey !== previousFocusKey &&
      !disabled &&
      !isEditing &&
      mode === "write"
    ) {
      textareaRef.current?.focus();
    }
  }, [disabled, focusKey, isEditing, mode]);
  const emojiButtonRef = useRef<HTMLButtonElement>(null);
  const scheduleButtonRef = useRef<HTMLButtonElement>(null);
  const savedSnippetsButtonRef = useRef<HTMLButtonElement>(null);
  const aiButtonAnchorRef = useRef<HTMLSpanElement>(null);
  const scheduledSendInFlightRef = useRef<symbol | null>(null);
  const isWebViewMode = useMemo(() => isWebView(), []);
  const viewportKeyboard = useViewportKeyboard();
  const composerKeyboardInset = useMemo(
    () =>
      resolveComposerKeyboardInsetPx({
        isWebViewMode,
        isKeyboardOpen: viewportKeyboard.isOpen,
        keyboardHeight: viewportKeyboard.keyboardHeight,
      }),
    [isWebViewMode, viewportKeyboard.isOpen, viewportKeyboard.keyboardHeight],
  );

  const {
    files,
    setFiles,
    filePreviewUrls,
    isDragOver,
    onDragOver: handleDragOver,
    onDragLeave: handleDragLeave,
    onDrop: handleDrop,
    beginFileSelectionSession,
    onFileInputChange: handleFileChangeFromHook,
    removeFileByIndex: removeFile,
    uploadProgressPercent,
    isUploadInProgress,
  } = useMessageComposerUpload({
    disabled: disabled || sendInFlight || !uploadSupported,
    uploadProgress,
    onAddFiles: controlledAttachmentsEnabled ? onAddAttachments : undefined,
    existingFileNames: controlledAttachmentFileNames,
  });
  const activeSendScopeRef = useRef(composerScope);
  useLayoutEffect(() => {
    activeSendScopeRef.current = composerScope;
    dismissedEmojiTrigger.current = null;
  }, [composerScope]);
  const latestValueRef = useRef(value);
  const latestFilesRef = useRef(files);
  useEffect(() => {
    latestValueRef.current = value;
    if (dismissedEmojiTrigger.current?.value !== value) dismissedEmojiTrigger.current = null;
  }, [value]);
  useEffect(() => {
    latestFilesRef.current = files;
  }, [files]);
  const membershipStreamUuid =
    !disabled && mentionContext?.checkChannelMembership === true
      ? (mentionContext.streamUuid ?? null)
      : null;
  const { outgoingBody, editBody, mentionedUsers } = useMemo(() => {
    const users = new Map<string, ComposerMentionedUser>();
    const preserveEditWhitespace = isEditing && !preservesWorkspaceReplyContext;
    const canonicalOnly = preserveEditWhitespace && !encrypted;
    const readReferences = membershipStreamUuid != null;
    const prepareAnswer = (answer: string) => {
      // Sending and reply assembly trim the answer, which can change its Markdown blocks.
      const source = preserveEditWhitespace ? answer : answer.trim();
      const prepared = prepareWorkspaceComposerBody(source, parseComposerMentions, {
        imageAliases,
        readReferences,
      });
      if (readReferences) {
        for (const match of prepared.mentions) {
          if (match.quoted === true || (canonicalOnly && match.kind === "text")) continue;
          const userUuid = match.userUuid.toLowerCase();
          const displayName = match.displayName;
          if (displayName.length > 0 && !users.has(userUuid))
            users.set(userUuid, { userUuid, displayName });
        }
      }
      return prepared;
    };
    if (!isEditing || preservesWorkspaceReplyContext) {
      if (workspaceReplyTabs != null) {
        const replyTabs = workspaceReplyTabs.map((tab) =>
          tab.id === workspaceReplyActiveTabId ? { ...tab, answer: value } : tab,
        );
        const replyBody = buildWorkspaceReplyMarkdown(replyTabs, {
          serializeAnswer: (answer) => prepareAnswer(answer).serialized,
        });
        return { outgoingBody: replyBody, mentionedUsers: [...users.values()] };
      }
      if (outgoingBodyOverride != null) {
        return {
          outgoingBody: serializeWorkspaceComposerImageAliases(outgoingBodyOverride, imageAliases),
          mentionedUsers: [],
        };
      }
    }
    const prepared = prepareAnswer(value);
    const editBody = canonicalOnly ? prepared.source : prepared.serialized;
    return {
      outgoingBody: buildOutgoingMessageBody(prepared.serialized, effectiveReplyQuote),
      editBody: preservesWorkspaceReplyContext ? undefined : editBody,
      mentionedUsers: [...users.values()],
    };
  }, [
    effectiveReplyQuote,
    encrypted,
    isEditing,
    membershipStreamUuid,
    outgoingBodyOverride,
    preservesWorkspaceReplyContext,
    value,
    parseComposerMentions,
    workspaceReplyActiveTabId,
    workspaceReplyTabs,
    imageAliases,
  ]);
  const mentionMembership = useComposerMentionMembership(membershipStreamUuid, mentionedUsers);
  const externalReplyBody = workspaceReplyTabs == null ? outgoingBodyOverride : outgoingBody;
  const canSendWithEmptyActiveValue =
    allowEmptyActiveValueSend && externalReplyBody != null && externalReplyBody.trim().length > 0;
  const previewOutgoingBody = useMemo(() => {
    if (!controlledAttachmentsEnabled) return outgoingBody;
    const readyMarkdown = (attachments ?? []).flatMap((attachment) =>
      attachment.status === "ready" && attachment.previewMarkdown != null
        ? [attachment.previewMarkdown]
        : [],
    );
    const missingReadyMarkdown = readyMarkdown.filter(
      (markdown) => !outgoingBody.includes(markdown),
    );
    if (missingReadyMarkdown.length === 0) return outgoingBody;
    const trimmedBody = outgoingBody.trim();
    return trimmedBody.length === 0
      ? missingReadyMarkdown.join("\n")
      : `${trimmedBody}\n${missingReadyMarkdown.join("\n")}`;
  }, [attachments, controlledAttachmentsEnabled, outgoingBody]);
  const preview = useMessageComposerPreview({
    mode,
    outgoingBody: previewOutgoingBody,
    enabled: previewSupported,
    unsupportedText: previewCapability.unsupportedText,
    resolveMention,
  });
  const scheduleOptions = useMemo<ScheduleMenuOption[]>(
    () => [
      {
        id: "10m",
        label: "10m",
        resolveSendAt: (nowMs: number) => nowMs + 10 * 60 * 1000,
      },
      {
        id: "30m",
        label: "30m",
        resolveSendAt: (nowMs: number) => nowMs + 30 * 60 * 1000,
      },
      {
        id: "1h",
        label: "1h",
        resolveSendAt: (nowMs: number) => nowMs + 60 * 60 * 1000,
      },
      {
        id: "tomorrow-morning",
        label: "09:00",
        resolveSendAt: (nowMs: number) => resolveTomorrowMorningTimestamp(nowMs),
      },
    ],
    [],
  );
  const filteredSavedSnippets = useMemo(() => {
    const normalizedFilter = savedSnippetsFilter.trim().toLowerCase();
    const snippets = [...savedSnippets].sort((left, right) =>
      left.title.localeCompare(right.title),
    );
    if (normalizedFilter.length === 0) {
      return snippets;
    }
    return snippets.filter((snippet) => {
      const haystack = `${snippet.title}\n${snippet.content}`.toLowerCase();
      return haystack.includes(normalizedFilter);
    });
  }, [savedSnippets, savedSnippetsFilter]);
  const canSaveSnippet = useMemo(
    () =>
      !savedSnippetSaving &&
      savedSnippetTitle.trim().length > 0 &&
      savedSnippetContent.trim().length > 0,
    [savedSnippetContent, savedSnippetSaving, savedSnippetTitle],
  );
  const savedSnippetsError = useMemo(() => {
    if (savedSnippetsErrorCode === "load_failed") {
      return t("composer.savedSnippetsLoadError");
    }
    if (savedSnippetsErrorCode === "create_failed") {
      return t("composer.savedSnippetsCreateError");
    }
    if (savedSnippetsErrorCode === "unsupported") {
      return t("composer.savedSnippetsUnsupported");
    }
    return null;
  }, [savedSnippetsErrorCode]);
  const showUnsupportedAction = useCallback((capability: MessageComposerActionCapability) => {
    setUnsupportedActionText(capability.unsupportedText ?? t("composer.actionUnsupported"));
  }, []);
  const showAiMenuNotice = useCallback((capability: MessageComposerActionCapability) => {
    setAiMenuNotificationText(capability.unsupportedText ?? t("composer.actionUnsupported"));
    setAiMenuOpen(false);
    setMediaPickerOpen(false);
    setScheduleMenuOpen(false);
    setSavedSnippetsMenuOpen(false);
    setAiMenuOpen(true);
  }, []);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const applyFormattingShortcut = useCallback(
    (marker: string) => {
      wrapSelection(textareaRef, marker, (nextValue) => {
        setValue(nextValue);
      });
    },
    [setValue],
  );

  const previewHtml = preview.html;
  const previewLoading = preview.loading;
  const previewError = preview.error;
  const resetMentionState = useCallback(() => {
    hideMentionDropdown();
    setMentionQuery("");
    setMentionStartPos(0);
    setActiveMentionIndex(0);
  }, [hideMentionDropdown, setActiveMentionIndex, setMentionQuery, setMentionStartPos]);
  const handleHideComposerSuggestions = useCallback(() => {
    resetMentionState();
    resetWorkspaceReferenceState();
    setEmojiTrigger(null);
  }, [resetMentionState, resetWorkspaceReferenceState]);
  const handleDismissComposerSuggestions = useCallback(() => {
    const textarea = textareaRef.current;
    if (
      showEmojiSuggestions &&
      textarea != null &&
      textarea.selectionStart === textarea.selectionEnd
    ) {
      // A selection event can run after Escape with the same text and caret.
      dismissedEmojiTrigger.current = { value: textarea.value, cursor: textarea.selectionStart };
    }
    handleHideComposerSuggestions();
  }, [handleHideComposerSuggestions, showEmojiSuggestions]);

  useEffect(() => {
    if (!workspaceReferencesEnabled) {
      resetWorkspaceReferenceState();
    }
  }, [resetWorkspaceReferenceState, workspaceReferencesEnabled]);

  const detectMention = useCallback(
    (text: string, cursorPos: number) => {
      const dismissed = dismissedEmojiTrigger.current;
      if (dismissed?.value === text && dismissed.cursor === cursorPos) return;
      dismissedEmojiTrigger.current = null;

      const emoji = getComposerEmojiTrigger(text, cursorPos);
      if (emoji != null) {
        resetMentionState();
        resetWorkspaceReferenceState();
        setEmojiTrigger((previous) =>
          previous?.scope === composerScope &&
          previous.value === text &&
          previous.cursor === cursorPos
            ? previous
            : {
                scope: composerScope,
                value: text,
                cursor: cursorPos,
                query: emoji.query,
                activeIndex: 0,
              },
        );
        return;
      }

      setEmojiTrigger(null);
      const before = text.slice(0, cursorPos);
      const match = /(?:^|[\s([{,.:;!?])([@#])(\S*)$/.exec(before);
      if (match == null) {
        resetMentionState();
        resetWorkspaceReferenceState();
        return;
      }

      const trigger = match[1];
      const query = match[2] ?? "";
      const startPos = cursorPos - query.length - 1;
      if (trigger === "@") {
        resetWorkspaceReferenceState();
        if (!mentionsSupported) {
          resetMentionState();
          return;
        }
        setMentionQuery(query);
        setMentionStartPos(startPos);
        showMentionDropdown();
        setActiveMentionIndex(0);
        return;
      }

      resetMentionState();
      if (!workspaceReferencesEnabled) {
        resetWorkspaceReferenceState();
        return;
      }
      setWorkspaceReferenceQuery(query);
      setWorkspaceReferenceStartPos(startPos);
      setShowWorkspaceReferences(true);
      setActiveWorkspaceReferenceIndex(0);
    },
    [
      composerScope,
      mentionsSupported,
      resetMentionState,
      resetWorkspaceReferenceState,
      setMentionQuery,
      setMentionStartPos,
      showMentionDropdown,
      workspaceReferencesEnabled,
    ],
  );

  const applyMention = useCallback(
    (userUuid: string, start: number, end: number, separateFromPreviousWord = false) => {
      const mention = workspaceComposerMentionsByUserUuid.get(userUuid);
      if (mention == null) return;
      // Keep encrypted picks out of the durable suggestion history.
      if (!encrypted) recordMentionPick(userUuid);
      const insertion = insertWorkspaceMention(
        value,
        start,
        end,
        mention.visibleText,
        separateFromPreviousWord,
      );
      setValue(insertion.value);
      handleHideComposerSuggestions();
      setMode("write");
      requestAnimationFrame(() => {
        if (activeSendScopeRef.current !== composerScope) return;
        const textarea = textareaRef.current;
        textarea?.focus();
        textarea?.setSelectionRange(insertion.cursorPosition, insertion.cursorPosition);
      });
    },
    [
      composerScope,
      encrypted,
      handleHideComposerSuggestions,
      setValue,
      value,
      workspaceComposerMentionsByUserUuid,
    ],
  );
  const handleMentionSelect = useCallback(
    (user: MentionSuggestion) => {
      applyMention(
        user.userUuid,
        mentionStartPos,
        textareaRef.current?.selectionStart ?? value.length,
      );
    },
    [applyMention, mentionStartPos, value.length],
  );
  useImperativeHandle(
    mentionControlRef,
    () => ({
      insertMention(userUuid) {
        if (inputDisabled || !mentionsSupported || (isEditing && !preservesWorkspaceReplyContext))
          return;
        const textarea = textareaRef.current;
        const start = textarea?.selectionStart ?? value.length;
        const end = textarea?.selectionEnd ?? start;
        applyMention(userUuid, start, end, true);
      },
    }),
    [
      applyMention,
      inputDisabled,
      isEditing,
      mentionsSupported,
      preservesWorkspaceReplyContext,
      value.length,
    ],
  );

  const handleWorkspaceReferenceSelect = useCallback(
    (reference: WorkspaceComposerReference) => {
      const insertion = insertWorkspaceComposerReference(
        value,
        workspaceReferenceStartPos,
        textareaRef.current?.selectionStart ?? value.length,
        reference,
      );
      if (insertion == null) return;
      setValue(insertion.value);
      handleHideComposerSuggestions();
      requestAnimationFrame(() => {
        textareaRef.current?.focus();
        textareaRef.current?.setSelectionRange(insertion.cursorPosition, insertion.cursorPosition);
      });
    },
    [handleHideComposerSuggestions, setValue, value, workspaceReferenceStartPos],
  );

  const handleComposerSuggestionSelect = useCallback(
    (suggestion: ComposerSuggestion) => {
      if (!("kind" in suggestion)) {
        handleMentionSelect(suggestion);
        return;
      }
      if (suggestion.kind !== "emoji") {
        handleWorkspaceReferenceSelect(suggestion);
        return;
      }

      const textarea = textareaRef.current;
      if (textarea == null || textarea.selectionStart !== textarea.selectionEnd) return;
      const trigger = getComposerEmojiTrigger(value, textarea.selectionStart);
      if (trigger == null) return;

      setValue(value.slice(0, trigger.start) + suggestion.unicode + value.slice(trigger.end));
      handleHideComposerSuggestions();
      const cursor = trigger.start + suggestion.unicode.length;
      requestAnimationFrame(() => {
        textarea.focus();
        textarea.setSelectionRange(cursor, cursor);
      });
    },
    [
      handleHideComposerSuggestions,
      handleMentionSelect,
      handleWorkspaceReferenceSelect,
      setValue,
      value,
    ],
  );

  const clearComposerInput = useCallback(() => {
    if (effectiveReplyQuote) {
      onClearReply?.("submit");
    }
    setValue("");
    setFiles([]);
  }, [onClearReply, effectiveReplyQuote, setFiles, setValue]);

  const containsDraftSticker = containsStickerMarkdown(outgoingBody);

  const scheduleMessage = useCallback(
    (sendAt: number) => {
      if (!scheduledSendSupported) {
        showUnsupportedAction(scheduledSendCapability);
        return;
      }
      if (disabled || sendDisabled || containsDraftSticker || onSend == null) return;

      const subject = activeTopic ?? "";
      const scheduledMessage = buildScheduledComposerMessage({
        id: crypto.randomUUID(),
        content: outgoingBody,
        subject,
        value,
        files,
        canSendWithEmptyActiveValue,
        sendAt,
      });
      if (scheduledMessage == null) return;

      setScheduledMessages((prev) => [...prev, scheduledMessage]);
      setScheduleMenuOpen(false);
      clearComposerInput();
    },
    [
      activeTopic,
      clearComposerInput,
      containsDraftSticker,
      disabled,
      sendDisabled,
      files,
      onSend,
      outgoingBody,
      scheduledSendCapability,
      scheduledSendSupported,
      showUnsupportedAction,
      canSendWithEmptyActiveValue,
      value,
    ],
  );

  const cancelScheduledMessage = useCallback((id: string) => {
    setScheduledMessages((prev) => prev.filter((message) => message.id !== id));
  }, []);

  const processDueScheduledMessage = useCallback(async () => {
    if (disabled || scheduledSendInFlightRef.current != null || onSend == null) return;

    const now = Date.now();
    const dueMessage = [...scheduledMessages]
      .filter((message) => message.sendAt <= now)
      .sort((left, right) => left.sendAt - right.sendAt)[0];

    if (dueMessage == null) return;

    const sendToken = Symbol("scheduled-send");
    scheduledSendInFlightRef.current = sendToken;
    try {
      await onSend(
        dueMessage.content,
        dueMessage.subject,
        dueMessage.files.length > 0 ? dueMessage.files : undefined,
      );
      setScheduledMessages((prev) => prev.filter((message) => message.id !== dueMessage.id));
    } catch {
      setScheduledMessages((prev) =>
        prev.map((message) =>
          message.id === dueMessage.id
            ? { ...message, sendAt: Date.now() + SCHEDULE_RETRY_DELAY_MS }
            : message,
        ),
      );
    } finally {
      if (scheduledSendInFlightRef.current === sendToken) {
        scheduledSendInFlightRef.current = null;
      }
    }
  }, [disabled, onSend, scheduledMessages]);

  const handleSend = async () => {
    if (containsDraftSticker) return;
    const sendScope = activeSendScopeRef.current;
    if (isEditing) {
      if (
        disabled ||
        sendDisabled ||
        sendInFlight ||
        editSubmitInFlightRef.current ||
        attachmentsBlockSend ||
        editSession == null ||
        onSubmitEdit == null
      )
        return;
      const content = editBody ?? outgoingBody;
      if (content.trim().length === 0 && (attachments?.length ?? 0) === 0) return;
      editSubmitInFlightRef.current = true;
      setSendInFlight(true);
      try {
        await onSubmitEdit(editSession.messageId, content);
      } catch {
        return;
      } finally {
        // The ref is the synchronous lock that prevents duplicate edit requests.
        // eslint-disable-next-line require-atomic-updates
        editSubmitInFlightRef.current = false;
        if (activeSendScopeRef.current !== sendScope) suppressEnableFocusRef.current = true;
        setSendInFlight(false);
      }
      return;
    }

    const hasText = value.trim().length > 0;
    const hasFiles = files.length > 0;
    const hasControlledAttachments = controlledAttachmentsEnabled && attachments.length > 0;
    const hasSendableExternalBody = canSendWithEmptyActiveValue;
    if (
      (!hasText && !hasSendableExternalBody && !hasFiles && !hasControlledAttachments) ||
      disabled ||
      sendDisabled ||
      sendInFlight ||
      attachmentsBlockSend
    )
      return;
    const subject = activeTopic ?? "";
    const bodyToSend = outgoingBody;
    const valueToSend = value;
    const filesSnapshot = files;
    const filesToSend = hasFiles ? [...files] : undefined;

    setSendInFlight(true);

    const hasSecretDraft = hasWorkspaceSecretDraft(bodyToSend);
    const clearOnAcceptance = optimisticClearOnSend === "after-acceptance" && !hasSecretDraft;
    let acceptedLocally = false;

    function clearAfterOptimisticSend(displayOnly: boolean): void {
      setSendInFlight(false);
      handleHideComposerSuggestions();
      if (displayOnly) setDisplayedValue("");
      else setValue("");
      setFiles([]);
      setMode("write");
      setSendFocusRequest((request) => request + 1);
      if (effectiveReplyQuote) {
        onClearReply?.("submit");
      }
      setAiMenuOpen(false);
      setScheduleMenuOpen(false);
      setSavedSnippetsMenuOpen(false);
      setMediaPickerOpen(false);
    }

    let sendResult: MessageComposerSendResult | void | Promise<void | MessageComposerSendResult>;
    try {
      if (hasSecretDraft) {
        sendResult = onSend?.(bodyToSend, subject, filesToSend, {
          createNewKey: createNewSecretKey,
        });
      } else if (clearOnAcceptance) {
        sendResult = onSend?.(bodyToSend, subject, filesToSend, {
          beginNextDraftOnAcceptance: true,
          onEditorAccepted: (canClear) => {
            if (activeSendScopeRef.current !== sendScope) return;
            acceptedLocally = true;
            if (canClear) clearAfterOptimisticSend(true);
            else setSendInFlight(false);
          },
        });
      } else {
        sendResult = onSend?.(bodyToSend, subject, filesToSend);
      }
    } catch {
      setSendInFlight(false);
      return;
    }

    if (clearOnAcceptance) {
      const releaseRejectedSend = () => {
        if (!acceptedLocally) {
          if (activeSendScopeRef.current !== sendScope) suppressEnableFocusRef.current = true;
          setSendInFlight(false);
        }
      };
      void Promise.resolve(sendResult).then(releaseRejectedSend, releaseRejectedSend);
      return;
    }
    if (optimisticClearOnSend === true && !hasSecretDraft) {
      clearAfterOptimisticSend(false);
      void Promise.resolve(sendResult).catch(() => undefined);
      return;
    }

    let completedSendResult: MessageComposerSendResult | void;
    try {
      completedSendResult = await sendResult;
    } catch {
      return;
    } finally {
      if (activeSendScopeRef.current !== sendScope) suppressEnableFocusRef.current = true;
      setSendInFlight(false);
    }
    if (activeSendScopeRef.current !== sendScope) return;
    handleHideComposerSuggestions();
    const shouldClearComposer = completedSendResult?.shouldClearComposer !== false;
    if (shouldClearComposer && latestValueRef.current === valueToSend) {
      setCreateNewSecretKey(false);
      setValue("");
    }
    if (latestFilesRef.current === filesSnapshot) {
      setFiles([]);
    }
    setMode("write");
    setSendFocusRequest((request) => request + 1);
    if (shouldClearComposer && effectiveReplyQuote) {
      onClearReply?.("submit");
    }
    setAiMenuOpen(false);
    setScheduleMenuOpen(false);
    setSavedSnippetsMenuOpen(false);
    setMediaPickerOpen(false);
  };

  const handleEmojiClick = (data: EmojiClickData) => {
    const emoji = data.emoji.trim();
    if (emoji.length === 0) return;
    setValue((prev) => prev + emoji);
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.focus();
    const cursorPosition = textarea.value.length;
    textarea.setSelectionRange(cursorPosition, cursorPosition);
  };

  const handlePaste = useCallback(
    (e: React.ClipboardEvent) => {
      const items = e.clipboardData?.items;

      const clipboardFiles: { file: File; fallbackMime?: string }[] = [];
      for (const item of Array.from(items ?? [])) {
        if (item.kind !== "file") continue;
        const file = item.getAsFile();
        if (file == null) continue;
        clipboardFiles.push({ file, fallbackMime: item.type });
      }

      if (uploadSupported && clipboardFiles.length > 0) {
        e.preventDefault();
        if (controlledAttachmentsEnabled) {
          onAddAttachments(
            prepareAttachmentFiles(clipboardFiles, {
              source: "clipboard",
              existingFiles: controlledAttachmentFileNames.map((name) => new File([], name)),
            }),
          );
          return;
        }
        setFiles((prev) => [
          ...prev,
          ...prepareAttachmentFiles(clipboardFiles, {
            source: "clipboard",
            existingFiles: prev,
          }),
        ]);
        return;
      }

      const pastedText = e.clipboardData?.getData("text/plain") ?? "";
      if (pastedText.length === 0) return;
      const convertedText = replaceWorkspaceComposerLinks(
        pastedText,
        { streamsById, topicsById },
        typeof window === "undefined" ? null : window.location.origin,
      );
      if (convertedText === pastedText) return;

      e.preventDefault();
      const textarea = textareaRef.current;
      const selectionStart = textarea?.selectionStart ?? value.length;
      const selectionEnd = textarea?.selectionEnd ?? value.length;
      const nextValue = value.slice(0, selectionStart) + convertedText + value.slice(selectionEnd);
      const nextCursor = selectionStart + convertedText.length;
      setValue(nextValue);
      detectMention(nextValue, nextCursor);
      requestAnimationFrame(() => {
        textarea?.focus();
        textarea?.setSelectionRange(nextCursor, nextCursor);
      });
    },
    [
      controlledAttachmentFileNames,
      controlledAttachmentsEnabled,
      detectMention,
      onAddAttachments,
      setFiles,
      setValue,
      streamsById,
      topicsById,
      uploadSupported,
      value,
    ],
  );

  const snapshotTextEditingSelection = useCallback(() => {
    const textarea = textareaRef.current;
    if (textarea == null) return;
    const selection = {
      start: textarea.selectionStart,
      end: textarea.selectionEnd,
      direction: textarea.selectionDirection,
    };
    textEditingSelectionRef.current = selection;
    return selection;
  }, []);

  const restoreTextEditingSelection = useCallback(() => {
    const textarea = textareaRef.current;
    if (textarea == null) return;
    const selection = textEditingSelectionRef.current;
    const start = Math.min(selection.start, textarea.value.length);
    const end = Math.min(selection.end, textarea.value.length);
    textarea.focus({ preventScroll: true });
    textarea.setSelectionRange(start, end, selection.direction);
  }, []);

  const executeTextEditingCommand = useCallback(
    (command: ComposerTextEditingCommand) => {
      const execute = window.electronAPI?.textEditing?.execute;
      if (execute == null) return;
      restoreTextEditingSelection();
      execute(command);
    },
    [restoreTextEditingSelection],
  );

  const handleComposerContextMenu = useCallback(
    (event: React.MouseEvent<HTMLTextAreaElement>) => {
      if (window.electronAPI?.textEditing == null) return;
      event.preventDefault();
      const selection = snapshotTextEditingSelection();
      if (selection == null) return;
      setTextEditingContextAnchor({
        left: event.clientX,
        top: event.clientY,
        hasSelection: selection.start !== selection.end,
      });
    },
    [snapshotTextEditingSelection],
  );

  const handleComposerContextMenuKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      const textarea = textareaRef.current;
      const opensContextMenu =
        event.key === "ContextMenu" || (event.shiftKey && event.key === "F10");
      if (!opensContextMenu || window.electronAPI?.textEditing == null || textarea == null) {
        return;
      }
      event.preventDefault();
      const selection = snapshotTextEditingSelection();
      if (selection == null) return;
      const bounds = textarea.getBoundingClientRect();
      setTextEditingContextAnchor({
        left: bounds.left + 12,
        top: bounds.top + 12,
        hasSelection: selection.start !== selection.end,
      });
    },
    [snapshotTextEditingSelection],
  );

  const textEditingMenuItems = useMemo<DropdownMenuItem[]>(() => {
    const hasSelection = textEditingContextAnchor?.hasSelection ?? false;
    const textEditingDisabled = disabled || sendInFlight;
    return [
      {
        type: "action",
        key: "cut",
        label: t("composer.cut"),
        disabled: textEditingDisabled || !hasSelection,
        onSelect: () => executeTextEditingCommand("cut"),
      },
      {
        type: "action",
        key: "copy",
        label: t("composer.copy"),
        disabled: textEditingDisabled || !hasSelection,
        onSelect: () => executeTextEditingCommand("copy"),
      },
      {
        type: "action",
        key: "paste",
        label: t("composer.paste"),
        disabled: textEditingDisabled,
        onSelect: () => executeTextEditingCommand("paste"),
      },
      {
        type: "action",
        key: "select-all",
        label: t("composer.selectAll"),
        disabled: textEditingDisabled || value.length === 0,
        onSelect: () => executeTextEditingCommand("selectAll"),
      },
    ];
  }, [disabled, executeTextEditingCommand, sendInFlight, textEditingContextAnchor, value.length]);

  const handleAttachClick = () => {
    if (disabled) return;
    // Upload UI остаётся на месте, но без Workspace upload contract не открываем системный выбор файла.
    if (!uploadSupported) {
      showAiMenuNotice(uploadCapability);
      return;
    }
    const fileInput = fileInputRef.current;
    if (fileInput == null) return;
    beginFileSelectionSession();
    fileInput.value = "";
    if (typeof fileInput.showPicker === "function") {
      try {
        fileInput.showPicker();
        return;
      } catch {
        // Fallback to click for environments where showPicker throws.
      }
    }
    fileInput.click();
  };

  const handleFileInputEvent = useCallback(
    (event: React.ChangeEvent<HTMLInputElement> | React.FormEvent<HTMLInputElement>) => {
      if (!uploadSupported) {
        showAiMenuNotice(uploadCapability);
        return;
      }
      handleFileChangeFromHook(event as React.ChangeEvent<HTMLInputElement>);
    },
    [handleFileChangeFromHook, showAiMenuNotice, uploadCapability, uploadSupported],
  );

  const handleCreateCallLink = useCallback(() => {
    if (disabled || isEditing || onCreateCallLink == null) {
      return;
    }
    const callLink = onCreateCallLink()?.trim();
    if (callLink == null || callLink.length === 0) {
      return;
    }

    setValue((prev) => {
      const needsLineBreak = prev.length > 0 && !prev.endsWith("\n");
      return needsLineBreak ? `${prev}\n${callLink}` : `${prev}${callLink}`;
    });
    requestAnimationFrame(() => {
      const textarea = textareaRef.current;
      if (!textarea) {
        return;
      }
      textarea.focus();
      const cursorPosition = textarea.value.length;
      textarea.setSelectionRange(cursorPosition, cursorPosition);
    });
  }, [disabled, isEditing, onCreateCallLink, setValue]);

  const resizeTextareaToContent = useCallback(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    const contentHeight = Math.max(textarea.scrollHeight, COMPOSER_TEXTAREA_MIN_HEIGHT_PX);
    setTextareaContentHeight(contentHeight);
    const autoEditorHeight = Math.min(
      Math.max(contentHeight, COMPOSER_TEXTAREA_MIN_HEIGHT_PX),
      COMPOSER_TEXTAREA_MAX_HEIGHT_PX,
    );
    let effectiveEditorHeight: number;
    if (composerResize.height != null) {
      textarea.style.height = "100%";
      const measuredEditorHeight = textarea.getBoundingClientRect().height;
      effectiveEditorHeight =
        composerResize.manualEditorHeight ??
        (measuredEditorHeight > 0 ? measuredEditorHeight : autoEditorHeight);
    } else {
      textarea.style.height = `${autoEditorHeight}px`;
      effectiveEditorHeight = autoEditorHeight;
    }
    const resetHysteresis =
      manualResizeReleaseVersionRef.current !== composerResize.manualResizeReleaseVersion;
    manualResizeReleaseVersionRef.current = composerResize.manualResizeReleaseVersion;
    setHeightButtonVisible((wasVisible) =>
      resolveComposerHeightButtonVisibility({
        effectiveEditorHeight,
        isFullHeight: composerResize.isFullHeight,
        isManualResize: composerResize.height != null,
        resetHysteresis,
        wasVisible,
      }),
    );
  }, [
    composerResize.height,
    composerResize.isFullHeight,
    composerResize.manualEditorHeight,
    composerResize.manualResizeReleaseVersion,
  ]);

  React.useLayoutEffect(() => {
    if (mode !== "write") return;
    resizeTextareaToContent();
  }, [mode, resizeTextareaToContent, value]);

  const updateMediaPickerPosition = useCallback(() => {
    setMediaPickerStyle(
      getFloatingPickerStyle(emojiButtonRef.current, MEDIA_PICKER_WIDTH, MEDIA_PICKER_HEIGHT, {
        fitHeight: true,
      }),
    );
  }, []);

  React.useEffect(() => {
    if (!mediaPickerOpen) return;
    updateMediaPickerPosition();
    window.addEventListener("resize", updateMediaPickerPosition);
    window.addEventListener("scroll", updateMediaPickerPosition, true);
    return () => {
      window.removeEventListener("resize", updateMediaPickerPosition);
      window.removeEventListener("scroll", updateMediaPickerPosition, true);
    };
  }, [mediaPickerOpen, updateMediaPickerPosition]);

  const toggleMediaPicker = useCallback(() => {
    if (mediaPickerOpen) {
      setMediaPickerOpen(false);
      return;
    }
    setAiMenuOpen(false);
    setScheduleMenuOpen(false);
    setSavedSnippetsMenuOpen(false);
    setMediaPickerOpen(true);
    updateMediaPickerPosition();
  }, [mediaPickerOpen, updateMediaPickerPosition]);

  const updateScheduleMenuPosition = useCallback(() => {
    setScheduleMenuStyle(
      getFloatingPickerStyle(scheduleButtonRef.current, SCHEDULE_MENU_WIDTH, SCHEDULE_MENU_HEIGHT),
    );
  }, []);

  React.useEffect(() => {
    if (!scheduleMenuOpen) return;
    updateScheduleMenuPosition();
    const handleWindowChange = () => updateScheduleMenuPosition();
    window.addEventListener("resize", handleWindowChange);
    window.addEventListener("scroll", handleWindowChange, true);
    return () => {
      window.removeEventListener("resize", handleWindowChange);
      window.removeEventListener("scroll", handleWindowChange, true);
    };
  }, [scheduleMenuOpen, updateScheduleMenuPosition]);

  const toggleScheduleMenu = useCallback(() => {
    // Scheduled send ещё не имеет Workspace endpoint, значит не создаём локальную отложенную отправку.
    if (!scheduledSendSupported) {
      showUnsupportedAction(scheduledSendCapability);
      return;
    }
    setScheduleMenuOpen((prevOpen) => {
      const nextOpen = !prevOpen;
      if (nextOpen) {
        setAiMenuOpen(false);
        setMediaPickerOpen(false);
        setSavedSnippetsMenuOpen(false);
        updateScheduleMenuPosition();
      }
      return nextOpen;
    });
  }, [
    scheduledSendCapability,
    scheduledSendSupported,
    showUnsupportedAction,
    updateScheduleMenuPosition,
  ]);

  const insertSavedSnippet = useCallback(
    (snippet: SavedSnippet) => {
      const content = snippet.content;
      if (content.trim().length === 0) return;

      const textarea = textareaRef.current;
      if (!textarea) {
        setValue((prev) => prev + content);
        setSavedSnippetsMenuOpen(false);
        return;
      }

      const selectionStart = textarea.selectionStart ?? value.length;
      const selectionEnd = textarea.selectionEnd ?? value.length;
      const nextValue = value.slice(0, selectionStart) + content + value.slice(selectionEnd);
      setValue(nextValue);
      setSavedSnippetsMenuOpen(false);
      requestAnimationFrame(() => {
        textarea.focus();
        const cursor = selectionStart + content.length;
        textarea.setSelectionRange(cursor, cursor);
      });
    },
    [setValue, value],
  );

  const updateSavedSnippetsMenuPosition = useCallback(() => {
    setSavedSnippetsMenuStyle(
      getFloatingPickerStyle(
        savedSnippetsButtonRef.current,
        SAVED_SNIPPETS_MENU_WIDTH,
        SAVED_SNIPPETS_MENU_HEIGHT,
      ),
    );
  }, []);

  React.useEffect(() => {
    if (!savedSnippetsMenuOpen) return;
    updateSavedSnippetsMenuPosition();
    const handleWindowChange = () => updateSavedSnippetsMenuPosition();
    window.addEventListener("resize", handleWindowChange);
    window.addEventListener("scroll", handleWindowChange, true);
    return () => {
      window.removeEventListener("resize", handleWindowChange);
      window.removeEventListener("scroll", handleWindowChange, true);
    };
  }, [savedSnippetsMenuOpen, updateSavedSnippetsMenuPosition]);

  const updateAiMenuPosition = useCallback(() => {
    setAiMenuStyle(
      getFloatingPickerStyle(
        aiButtonAnchorRef.current,
        AI_UNAVAILABLE_POPOVER_WIDTH,
        AI_UNAVAILABLE_POPOVER_HEIGHT,
      ),
    );
  }, []);

  React.useEffect(() => {
    if (!aiMenuOpen) return;
    updateAiMenuPosition();
    const handleWindowChange = () => updateAiMenuPosition();
    window.addEventListener("resize", handleWindowChange);
    window.addEventListener("scroll", handleWindowChange, true);
    return () => {
      window.removeEventListener("resize", handleWindowChange);
      window.removeEventListener("scroll", handleWindowChange, true);
    };
  }, [aiMenuOpen, updateAiMenuPosition]);

  React.useEffect(() => {
    if (!aiMenuOpen) {
      setAiMenuNotificationText(null);
    }
  }, [aiMenuOpen]);

  const toggleAiUnavailablePopover = useCallback(() => {
    setMediaPickerOpen(false);
    setScheduleMenuOpen(false);
    setSavedSnippetsMenuOpen(false);
    setAiMenuNotificationText(null);
    setAiMenuOpen((prevOpen) => {
      const nextOpen = !prevOpen;
      if (nextOpen) {
        updateAiMenuPosition();
      }
      return nextOpen;
    });
  }, [updateAiMenuPosition]);

  const toggleSavedSnippetsMenu = useCallback(() => {
    // Workspace routes show a controlled placeholder instead of legacy requests.
    if (!savedSnippetsSupported) {
      showAiMenuNotice(savedSnippetsCapability);
      setSavedSnippetsMenuOpen(false);
      return;
    }
    setSavedSnippetsMenuOpen((prevOpen) => {
      const nextOpen = !prevOpen;
      if (nextOpen) {
        setAiMenuOpen(false);
        setMediaPickerOpen(false);
        setScheduleMenuOpen(false);
        setSavedSnippetCreateMode(false);
        setSavedSnippetsFilter("");
        clearSavedSnippetsError();
        void openSavedSnippets();
        updateSavedSnippetsMenuPosition();
      }
      return nextOpen;
    });
  }, [
    clearSavedSnippetsError,
    openSavedSnippets,
    savedSnippetsCapability,
    savedSnippetsSupported,
    showAiMenuNotice,
    updateSavedSnippetsMenuPosition,
  ]);

  const startCreateSavedSnippet = useCallback(() => {
    if (hasWorkspaceSecretDraft(value)) return;
    setSavedSnippetCreateMode(true);
    setSavedSnippetTitle(savedSnippetsFilter.trim());
    setSavedSnippetContent(value.trim());
  }, [savedSnippetsFilter, value]);

  const cancelCreateSavedSnippet = useCallback(() => {
    setSavedSnippetCreateMode(false);
    setSavedSnippetTitle("");
    setSavedSnippetContent("");
  }, []);

  const submitCreateSavedSnippet = useCallback(async () => {
    if (!canSaveSnippet || hasWorkspaceSecretDraft(savedSnippetContent)) return;
    setSavedSnippetSaving(true);
    clearSavedSnippetsError();
    try {
      await createSavedSnippetAndSync({
        title: savedSnippetTitle.trim(),
        content: savedSnippetContent.trim(),
      });
      setSavedSnippetCreateMode(false);
      setSavedSnippetTitle("");
      setSavedSnippetContent("");
      setSavedSnippetsFilter("");
    } finally {
      setSavedSnippetSaving(false);
    }
  }, [
    canSaveSnippet,
    clearSavedSnippetsError,
    createSavedSnippetAndSync,
    savedSnippetContent,
    savedSnippetTitle,
  ]);

  const nextScheduledSendAt = React.useMemo(
    () =>
      scheduledMessages.reduce<number | null>(
        (earliest, message) =>
          earliest == null || message.sendAt < earliest ? message.sendAt : earliest,
        null,
      ),
    [scheduledMessages],
  );

  React.useEffect(() => {
    void processDueScheduledMessage();
    if (nextScheduledSendAt == null) return;

    // Wait for the deadline rather than polling: a message scheduled for tomorrow
    // would otherwise tick the app 86 400 times to do nothing. The wait is capped
    // and re-armed so a machine that slept through the deadline, or a send still
    // in flight, still gets picked up.
    let timeoutId: number | null = null;
    const armNextWake = () => {
      const delay = Math.min(
        Math.max(nextScheduledSendAt - Date.now(), SCHEDULE_MIN_WAKE_DELAY_MS),
        SCHEDULE_MAX_WAKE_DELAY_MS,
      );
      timeoutId = window.setTimeout(() => {
        void processDueScheduledMessage();
        armNextWake();
      }, delay);
    };
    armNextWake();

    return () => {
      if (timeoutId != null) window.clearTimeout(timeoutId);
    };
  }, [processDueScheduledMessage, nextScheduledSendAt]);

  const handleModeChange = useCallback(
    (nextMode: ComposerMode) => {
      if (nextMode === "preview" && !previewSupported) {
        showAiMenuNotice(previewCapability);
        setMode("write");
        return;
      }
      setMode(nextMode);
    },
    [previewCapability, previewSupported, showAiMenuNotice],
  );

  React.useEffect(() => {
    if (mode !== "preview" || previewSupported) return;
    setMode("write");
    showAiMenuNotice(previewCapability);
  }, [mode, previewCapability, previewSupported, showAiMenuNotice]);

  const resizeHandleVisible = isComposerResizeHandleVisible(
    textareaContentHeight,
    composerResize.height,
  );
  const isCompactWriteMode = mode === "write" && !isToolbarExpanded;
  const compactControlRailVisible = isCompactWriteMode && heightButtonVisible;
  const toolbarRow = (
    <MessageComposerToolbarRow
      onCreatePoll={onCreatePoll}
      expanded={isToolbarExpanded}
      onExpandedChange={setToolbarExpanded}
      mode={mode}
      onModeChange={handleModeChange}
      showPreviewTab={previewSupported}
      modeButtonRef={modeButtonRef}
      secretFragmentsEnabled={secretFragments != null}
      isEditing={isEditing}
      disabled={disabled}
      uploadSupported={uploadSupported}
      uploadCapability={uploadCapability}
      scheduledSendSupported={scheduledSendSupported}
      scheduledSendCapability={scheduledSendCapability}
      savedSnippetsSupported={savedSnippetsSupported}
      onCreateCallLink={onCreateCallLink}
      onAttachClick={handleAttachClick}
      onCreateCallLinkClick={handleCreateCallLink}
      onToggleScheduleMenu={toggleScheduleMenu}
      onToggleSavedSnippetsMenu={toggleSavedSnippetsMenu}
      onToggleAiUnavailablePopover={toggleAiUnavailablePopover}
      onToggleMediaPicker={toggleMediaPicker}
      onValueChange={setValue}
      textareaRef={textareaRef}
      scheduleButtonRef={scheduleButtonRef}
      savedSnippetsButtonRef={savedSnippetsButtonRef}
      aiButtonAnchorRef={aiButtonAnchorRef}
      emojiButtonRef={emojiButtonRef}
      aiMenuOpen={aiMenuOpen}
      mediaPickerOpen={mediaPickerOpen}
    />
  );
  const writeBody = (
    <div
      key="composer-write-body"
      className={`relative flex min-h-0 min-w-0 flex-1 self-stretch ${
        compactControlRailVisible ? "items-start" : "items-center"
      }`}
    >
      <MessageComposerWriteBody
        value={value}
        placeholder={placeholder}
        disabled={inputDisabled}
        textareaRef={textareaRef}
        textareaId={textareaId}
        showMentions={showComposerSuggestions}
        mentionSuggestions={composerSuggestions}
        activeMentionIndex={activeComposerSuggestionIndex}
        onActiveMentionIndexChange={(nextIndex) => {
          if (showEmojiSuggestions) {
            setEmojiTrigger((previous) =>
              previous == null
                ? null
                : {
                    ...previous,
                    activeIndex:
                      typeof nextIndex === "function" ? nextIndex(previous.activeIndex) : nextIndex,
                  },
            );
          } else if (showWorkspaceReferences) {
            setActiveWorkspaceReferenceIndex(nextIndex);
          } else {
            setActiveMentionIndex(nextIndex);
          }
        }}
        onMentionSelect={handleComposerSuggestionSelect}
        onHideMentionDropdown={handleDismissComposerSuggestions}
        onBlur={handleHideComposerSuggestions}
        onValueChange={setValue}
        onDetectMention={detectMention}
        applyFormattingShortcut={applyFormattingShortcut}
        onPaste={handlePaste}
        onContextMenu={handleComposerContextMenu}
        onContextMenuKeyDown={handleComposerContextMenuKeyDown}
        onSend={handleSend}
        sendNewlineMode={sendNewlineMode}
        onEditLastMessage={onEditLastMessage}
        isEditing={isEditing}
        onCancelEdit={onCancelEdit}
        fillAvailableHeight={composerResize.height != null}
        reserveExpandControlSpace={heightButtonVisible && !compactControlRailVisible}
        compactInline={!isToolbarExpanded}
      />
    </div>
  );
  const compactSecondaryActions = isCompactWriteMode ? (
    <MessageComposerCompactSecondaryActionControls
      disabled={disabled}
      uploadSupported={uploadSupported}
      uploadCapability={uploadCapability}
      onAttachClick={handleAttachClick}
      onToggleMediaPicker={toggleMediaPicker}
      emojiButtonRef={emojiButtonRef}
      mediaPickerOpen={mediaPickerOpen}
      verticalRail={compactControlRailVisible}
    />
  ) : null;
  // Same leading inset as the expanded toolbar so expand/collapse stay on one axis.
  const inputRowLayout = isCompactWriteMode
    ? `items-end gap-5 ${COMPOSER_LEADING_CONTROLS_INSET} ${COMPOSER_COMPACT_TRAILING_INSET}`
    : "";
  // Opaque reply chrome sits under overflow-visible; it must carry top radius itself.
  const hasEditorNotices = Boolean(mentionMembership?.users.length);
  const editorJoinedTop = joinedTop || hasEditorNotices;
  const replyChromeRoundsTop = !editorJoinedTop && !isEditing;

  const editor = (
    <div
      ref={composerRef}
      className={`relative flex flex-shrink-0 flex-col overflow-visible bg-composer-outer ${
        editorJoinedTop ? "rounded-b-xl" : "rounded-xl"
      } ${
        isEditing || editorJoinedTop ? "" : "border-t border-border-subtle"
      } ${isDragOver ? "ring-2 ring-inset ring-accent" : ""}`}
      data-focus-zone="composer"
      role="form"
      aria-label={t("a11y.messageComposer")}
      style={{
        ...(composerKeyboardInset > 0
          ? { paddingBottom: `${composerKeyboardInset}px` }
          : undefined),
        ...(composerResize.height != null ? { height: `${composerResize.height}px` } : undefined),
      }}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {window.electronAPI?.textEditing != null ? (
        <DropdownMenu
          open={textEditingContextAnchor != null}
          onOpenChange={(open) => {
            if (!open) setTextEditingContextAnchor(null);
          }}
          source="context"
          contextAnchor={textEditingContextAnchor}
          items={textEditingMenuItems}
          contentVariant="narrow"
          modal={false}
          contextContentProps={{
            onCloseAutoFocus: (event) => {
              event.preventDefault();
            },
            onEscapeKeyDown: restoreTextEditingSelection,
          }}
        />
      ) : null}
      {resizeHandleVisible && (
        <MessageComposerResizeHandle
          onPointerDown={composerResize.onResizeHandlePointerDown}
          onKeyDown={composerResize.onResizeHandleKeyDown}
        />
      )}
      {isEditing && preservesWorkspaceReplyContext ? (
        <MessageComposerEditNotice onCancelEdit={onCancelEdit} joinedTop={editorJoinedTop} />
      ) : null}
      {secretFragments != null && hasWorkspaceSecretDraft(outgoingBody) ? (
        <label className="flex items-center gap-2 px-4 pb-2 pt-6 text-sm text-text-secondary">
          <input
            type="checkbox"
            aria-label={t("composer.createSecretKey")}
            aria-describedby={`${textareaId}-secret-note`}
            checked={createNewSecretKey}
            disabled={!secretFragments.canRotate || sendInFlight || disabled || isEditing}
            onChange={(event) => setCreateNewSecretKey(event.target.checked)}
          />
          {t("composer.createSecretKey")}
          <span id={`${textareaId}-secret-note`} className="text-xs">
            {t("composer.secretDraftMemoryOnly")}
          </span>
        </label>
      ) : null}
      <MessageComposerPreface
        imageAliases={imageAliases}
        inlineImageLocalIds={inlineImageLocalIds}
        uploadProgress={uploadProgress}
        uploadProgressPercent={uploadProgressPercent}
        separateUploadProgress={Boolean(optimisticClearOnSend)}
        files={files}
        filePreviewUrls={filePreviewUrls}
        showFiles={mode === "write"}
        isUploadInProgress={isUploadInProgress}
        onCancelUpload={onCancelUpload}
        removeFile={removeFile}
        attachments={mode === "write" ? attachments : []}
        onRemoveAttachment={handleRemoveAttachment}
        onOpenComposerMedia={onOpenComposerMedia}
        onRemoveImageFromText={handleRemoveImageFromText}
        onRetryAttachment={onRetryAttachment}
        onLoadWorkspaceFilePreview={onLoadWorkspaceFilePreview}
        scheduledMessages={scheduledMessages}
        onCancelScheduled={cancelScheduledMessage}
        replyQuote={effectiveReplyQuote}
        onClearReply={onClearReply}
        replyLeadingContent={!isEditing || preservesWorkspaceReplyContext ? leadingContent : null}
        isEditing={isEditing}
        showReplyWhileEditing={preservesWorkspaceReplyContext}
        hideEditNotice={preservesWorkspaceReplyContext}
        joinedTop={editorJoinedTop}
        roundTop={replyChromeRoundsTop}
        onCancelEdit={onCancelEdit}
      />

      {!isEditing && <MessageComposerSmartReplyStrip onAccept={setValue} />}

      <div className="relative flex min-h-0 flex-1 flex-col p-2">
        {unsupportedActionText != null && (
          <div className="mb-2 px-1 text-xs text-notice-base" role="status">
            {unsupportedActionText}
          </div>
        )}
        {!isEditing && (
          <MessageComposerAiActionMenuLayer
            open={aiMenuOpen}
            draft={hasWorkspaceSecretDraft(value) ? "" : value}
            onInsert={setValue}
            onOpenChange={setAiMenuOpen}
            notificationMessage={aiMenuNotificationText ?? undefined}
            messagesContext={aiMessagesContext ?? []}
            chatContext={aiChatContext}
            popoverStyle={aiMenuStyle}
          />
        )}
        {!isEditing && scheduleMenuOpen && (
          <MessageComposerSchedulePopover
            scheduleMenuStyle={scheduleMenuStyle}
            options={scheduleOptions}
            onPick={(sendAt) => {
              scheduleMessage(sendAt);
            }}
            onCloseBackdrop={() => setScheduleMenuOpen(false)}
          />
        )}
        {!isEditing && savedSnippetsMenuOpen && (
          <MessageComposerSavedSnippetsDialog
            dialogStyle={savedSnippetsMenuStyle}
            createMode={savedSnippetCreateMode}
            savedSnippetTitle={savedSnippetTitle}
            savedSnippetContent={savedSnippetContent}
            savedSnippetsFilter={savedSnippetsFilter}
            savedSnippetsLoading={savedSnippetsLoading}
            savedSnippetsError={savedSnippetsError}
            filteredSnippets={filteredSavedSnippets}
            canSaveSnippet={canSaveSnippet}
            onCloseBackdrop={() => {
              setSavedSnippetsMenuOpen(false);
              setSavedSnippetCreateMode(false);
            }}
            onTitleChange={setSavedSnippetTitle}
            onContentChange={setSavedSnippetContent}
            onFilterChange={setSavedSnippetsFilter}
            onCancelCreate={cancelCreateSavedSnippet}
            onSubmitCreate={submitCreateSavedSnippet}
            onSelectSnippet={insertSavedSnippet}
            onStartCreate={startCreateSavedSnippet}
          />
        )}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="sr-only"
          onChange={handleFileInputEvent}
          onInput={handleFileInputEvent}
          accept="*/*"
        />

        {mediaPickerOpen && (
          <MessageComposerMediaPickerPopover
            mediaPickerStyle={mediaPickerStyle}
            onClose={() => setMediaPickerOpen(false)}
            onEmojiClick={handleEmojiClick}
            onStickerSelect={(markdown) => {
              setMediaPickerOpen(false);
              if (disabled || sendDisabled || sendInFlight || isEditing || onSendSticker == null)
                return;
              try {
                void Promise.resolve(onSendSticker(markdown)).catch(() => undefined);
              } catch {
                // The owning send flow reports errors while retaining the draft.
              }
            }}
          />
        )}

        <div className="flex min-h-0 flex-1 items-end gap-3">
          <div
            className={`relative flex min-h-10 min-w-0 flex-1 flex-col overflow-visible rounded-xl bg-bg outline-none transition-[outline-color] focus-within:outline-1 focus-within:outline-offset-0 focus-within:outline-accent-soft ${
              composerResize.height != null ? "self-stretch" : "self-end"
            }`}
          >
            {heightButtonVisible && (
              <MessageComposerHeightButton
                isFullHeight={composerResize.isFullHeight}
                onClick={composerResize.toggleFullHeight}
              />
            )}

            <div
              data-testid={isCompactWriteMode ? "composer-compact-input-row" : undefined}
              className={`relative flex min-h-0 min-w-0 flex-1 ${inputRowLayout}`}
            >
              {mode === "write" ? (
                <>
                  <div
                    className={`flex min-h-0 min-w-0 flex-1 items-end self-stretch ${
                      compactControlRailVisible
                        ? COMPOSER_COMPACT_RAIL_FIELD_GAP
                        : COMPOSER_COMPACT_INLINE_FIELD_GAP
                    }`}
                  >
                    {!isToolbarExpanded ? (
                      <MessageComposerCompactLeadingControls
                        onExpandedChange={setToolbarExpanded}
                        verticalRail={compactControlRailVisible}
                        railActions={compactSecondaryActions}
                      />
                    ) : null}
                    {writeBody}
                  </div>
                  {!isToolbarExpanded && !compactControlRailVisible
                    ? compactSecondaryActions
                    : null}
                </>
              ) : (
                <MessageComposerPreviewBody
                  fillAvailableHeight={composerResize.height != null}
                  outgoingBodyTrim={previewOutgoingBody.trim()}
                  previewLoading={previewLoading}
                  previewError={previewError}
                  previewHtml={previewHtml}
                  previewMetadata={preview.metadata}
                  fileReferences={preview.fileReferences}
                  onLoadWorkspaceFilePreview={onLoadWorkspaceFilePreview}
                  files={files}
                  filePreviewUrls={filePreviewUrls}
                  removeFile={removeFile}
                  attachments={attachments}
                  onRemoveAttachment={handleRemoveAttachment}
                  onOpenComposerMedia={onOpenComposerMedia}
                  onRetryAttachment={onRetryAttachment}
                />
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              void handleSend();
            }}
            disabled={
              disabled ||
              sendDisabled ||
              sendInFlight ||
              attachmentsBlockSend ||
              containsDraftSticker ||
              (isEditing &&
                value.trim().length === 0 &&
                !(preservesWorkspaceReplyContext && canSendWithEmptyActiveValue) &&
                (attachments?.length ?? 0) === 0)
            }
            className="flex h-10 w-10 flex-shrink-0 items-center justify-center self-end rounded-xl bg-composer-send text-on-accent transition-opacity hover:opacity-90 disabled:opacity-50"
            aria-label={isEditing ? t("common.save") : t("chat.sendPlaceholder")}
          >
            <MessageComposerSendIcon className="text-on-accent" />
          </button>
        </div>
        {containsDraftSticker && <p role="alert">{t("sticker.sendSeparately")}</p>}
        {isToolbarExpanded && (
          <div className={`${COMPOSER_TOOLBAR_SEND_CLEARANCE} mt-1`}>{toolbarRow}</div>
        )}
      </div>
    </div>
  );

  return (
    <>
      <div
        ref={noticesRef}
        className="min-w-0 shrink-0"
        data-composer-notice-area="true"
        hidden={!hasEditorNotices}
      >
        {mentionMembership != null && (
          <ConnectedComposerMentionMembershipNotice
            key={JSON.stringify([
              mentionMembership.ownerKey,
              mentionMembership.runtimeGeneration,
              membershipStreamUuid,
              mentionContext?.conversationId,
            ])}
            scope={mentionMembership}
            joinedAbove={joinedTop}
            onRestoreComposerFocus={() => (textareaRef.current ?? modeButtonRef.current)?.focus()}
          />
        )}
      </div>
      {editor}
    </>
  );
};

export const MessageComposer: React.FC<MessageComposerProps> = (props) => (
  <WidgetErrorBoundary sectionLabel={t("chat.sendPlaceholder")}>
    <MessageComposerInner {...props} />
  </WidgetErrorBoundary>
);
