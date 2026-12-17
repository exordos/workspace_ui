import React from "react";
import { SCROLL_AREA_CLASS } from "~/shared/config/constants";
import { useAppHotkey } from "~/shared/lib/hotkeys";
import { useMessageComposerInlineImageDropCaret } from "./message-composer-inline-image-drop-caret.hook";
import { ComposerMentionDropdown } from "./message-composer-mention-dropdown.ui";
import { useComposerSuggestionPosition } from "./message-composer-suggestion-position.hook";
import { handleComposerWriteBodyKeyDown } from "./message-composer-write-body-keydown.lib";
import type { MessageComposerWriteBodyProps } from "./message-composer-write-body.types";

export const MessageComposerWriteBody = React.memo(function MessageComposerWriteBody({
  value,
  placeholder,
  disabled,
  textareaRef,
  textareaId,
  showMentions,
  mentionSuggestions,
  activeMentionIndex,
  onActiveMentionIndexChange,
  onMentionSelect,
  onHideMentionDropdown,
  onBlur,
  onValueChange,
  onDetectMention,
  applyFormattingShortcut,
  onPaste,
  onContextMenu,
  onContextMenuKeyDown,
  onSend,
  sendNewlineMode,
  onEditLastMessage,
  isEditing = false,
  onCancelEdit,
  fillAvailableHeight = false,
  reserveExpandControlSpace = false,
  compactInline = false,
}: MessageComposerWriteBodyProps) {
  const panelRef = React.useRef<HTMLDivElement>(null);
  const positionStyle = useComposerSuggestionPosition(textareaRef, panelRef, showMentions, value);
  const suggestionsVisible = showMentions && positionStyle?.visibility !== "hidden";
  useAppHotkey("composer.editLastMessage", () => onEditLastMessage?.(), {
    target: textareaRef,
    enabled:
      !disabled &&
      !suggestionsVisible &&
      !isEditing &&
      value.trim() === "" &&
      onEditLastMessage != null,
  });
  const formattingOptions = { target: textareaRef, enabled: !disabled && !suggestionsVisible };
  useAppHotkey("composer.bold", () => applyFormattingShortcut("**"), formattingOptions);
  useAppHotkey("composer.italic", () => applyFormattingShortcut("*"), formattingOptions);
  useAppHotkey("composer.strike", () => applyFormattingShortcut("~~"), formattingOptions);
  useAppHotkey("composer.code", () => applyFormattingShortcut("`"), formattingOptions);

  const inlineImageDropCaretHandlers = useMessageComposerInlineImageDropCaret(textareaRef);
  const listboxId = `${textareaId}-suggestions`;
  const activeSuggestion = mentionSuggestions[activeMentionIndex];
  const activeDescendantId =
    suggestionsVisible && activeSuggestion != null
      ? `${listboxId}-option-${activeMentionIndex}`
      : undefined;

  const refreshSuggestionsAtCursor = React.useCallback(() => {
    const textarea = textareaRef.current;
    if (textarea == null) return;
    const selectionStart = textarea.selectionStart ?? value.length;
    const selectionEnd = textarea.selectionEnd ?? selectionStart;
    if (selectionStart !== selectionEnd) {
      onHideMentionDropdown();
      return;
    }
    onDetectMention(value, selectionStart);
  }, [onDetectMention, onHideMentionDropdown, textareaRef, value]);

  return (
    <>
      {showMentions && (
        <ComposerMentionDropdown
          suggestions={mentionSuggestions}
          activeIndex={activeMentionIndex}
          listboxId={listboxId}
          panelRef={panelRef}
          positionStyle={positionStyle}
          onSelect={onMentionSelect}
          onHoverIndex={onActiveMentionIndexChange}
        />
      )}
      <textarea
        ref={textareaRef}
        value={value}
        onPaste={onPaste}
        onDragOver={inlineImageDropCaretHandlers.onDragOver}
        onDragLeave={inlineImageDropCaretHandlers.onDragLeave}
        onDrop={inlineImageDropCaretHandlers.onDrop}
        onScroll={inlineImageDropCaretHandlers.onScroll}
        onContextMenu={onContextMenu}
        onChange={(e) => {
          onValueChange(e.target.value);
          onDetectMention(e.target.value, e.target.selectionStart ?? e.target.value.length);
        }}
        onClick={refreshSuggestionsAtCursor}
        onSelect={refreshSuggestionsAtCursor}
        onBlur={showMentions ? onBlur : undefined}
        onKeyUp={(e) => {
          if (
            e.key === "ArrowLeft" ||
            e.key === "ArrowRight" ||
            e.key === "Home" ||
            e.key === "End"
          ) {
            refreshSuggestionsAtCursor();
          }
        }}
        onKeyDown={(e) => {
          onContextMenuKeyDown(e);
          if (e.defaultPrevented) return;
          handleComposerWriteBodyKeyDown({
            event: e,
            value,
            showMentions: suggestionsVisible,
            mentionSuggestions,
            activeMentionIndex,
            sendNewlineMode,
            isEditing,
            textareaRef,
            onActiveMentionIndexChange,
            onMentionSelect,
            onHideMentionDropdown,
            onValueChange,
            onDetectMention,
            onSend,
            onCancelEdit,
          });
        }}
        placeholder={placeholder}
        disabled={disabled}
        aria-controls={suggestionsVisible ? listboxId : undefined}
        aria-activedescendant={activeDescendantId}
        aria-autocomplete="list"
        aria-haspopup="listbox"
        rows={1}
        className={`${
          fillAvailableHeight ? "h-full max-h-none" : "max-h-32"
        } min-h-10 w-full min-w-0 resize-none border-0 bg-transparent text-base text-text-primary outline-none placeholder:text-composer-icon focus-visible:outline-none focus-visible:ring-0 ${
          compactInline ? "px-0 py-2" : "px-5 py-2"
        } ${reserveExpandControlSpace ? "pr-16" : ""} ${SCROLL_AREA_CLASS}`}
        style={{ display: "block" }}
      />
    </>
  );
});
