import EmojiPicker, { EmojiStyle, Theme } from "emoji-picker-react";
import React, { useState } from "react";
import { StickerAdmin } from "~/applications/messenger/features/manage-stickers/sticker-admin.ui";
import { StickerPicker } from "~/applications/messenger/features/sticker-picker/sticker-picker.ui";
import { buildStickerMarkdown } from "~/applications/messenger/model/stickers/sticker.api";
import { t } from "~/i18n/i18n";
import { AnchoredPopover } from "~/shared/ui/anchored-popover";
import { Icon } from "~/shared/ui/icon";
import { MEDIA_PICKER_TAB_STORAGE_KEY } from "./message-composer-constants.lib";
import type { MessageComposerMediaPickerPopoverProps } from "./message-composer-media-picker-popover.types";
import type { MediaPickerTab } from "./message-composer.types";

let unsavedTab: MediaPickerTab | undefined;

function readLastMediaPickerTab(): MediaPickerTab {
  if (unsavedTab !== undefined) return unsavedTab;
  try {
    return window.localStorage.getItem(MEDIA_PICKER_TAB_STORAGE_KEY) === "sticker"
      ? "sticker"
      : "emoji";
  } catch {
    return "emoji";
  }
}

function rememberMediaPickerTab(tab: MediaPickerTab): void {
  try {
    window.localStorage.setItem(MEDIA_PICKER_TAB_STORAGE_KEY, tab);
    unsavedTab = undefined;
  } catch {
    // Keep the preference for this window if storage is unavailable.
    unsavedTab = tab;
  }
}

export const MessageComposerMediaPickerPopover = React.memo(
  function MessageComposerMediaPickerPopover({
    mediaPickerStyle,
    onClose,
    onEmojiClick,
    onStickerSelect,
  }: MessageComposerMediaPickerPopoverProps) {
    const [adminOpen, setAdminOpen] = useState(false);
    const [mediaPickerTab, setMediaPickerTab] = useState(readLastMediaPickerTab);
    const selectTab = (tab: MediaPickerTab) => {
      setMediaPickerTab(tab);
      rememberMediaPickerTab(tab);
    };
    return (
      <AnchoredPopover
        open
        onClose={() => {
          if (!adminOpen) onClose();
        }}
        panelStyle={mediaPickerStyle}
        panelClassName="flex flex-col"
        testId="composer-media-picker"
        ariaLabel={mediaPickerTab === "emoji" ? t("a11y.emoji") : t("a11y.stickers")}
      >
        <div
          className="flex shrink-0 items-center gap-1 border-b border-border-subtle bg-card-bg px-2 py-1.5"
          role="tablist"
        >
          <button
            type="button"
            role="tab"
            aria-label={t("a11y.emoji")}
            aria-selected={mediaPickerTab === "emoji"}
            className={`flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
              mediaPickerTab === "emoji"
                ? "bg-bg text-text-primary"
                : "text-text-muted hover:bg-bg hover:text-text-primary"
            }`}
            onClick={() => {
              selectTab("emoji");
            }}
          >
            <Icon name="mood" size={18} />
          </button>
          <button
            type="button"
            role="tab"
            aria-label={t("a11y.stickers")}
            aria-selected={mediaPickerTab === "sticker"}
            className={`flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
              mediaPickerTab === "sticker"
                ? "bg-bg text-text-primary"
                : "text-text-muted hover:bg-bg hover:text-text-primary"
            }`}
            onClick={() => {
              selectTab("sticker");
            }}
          >
            <Icon name="smile" size={18} />
          </button>
        </div>
        {mediaPickerTab === "emoji" ? (
          <div className="min-h-0 flex-1">
            <EmojiPicker
              onEmojiClick={onEmojiClick}
              className="composer-emoji-picker"
              emojiStyle={EmojiStyle.NATIVE}
              theme={document.documentElement.dataset.theme === "light" ? Theme.LIGHT : Theme.DARK}
              width="100%"
              height="100%"
              searchDisabled={false}
              previewConfig={{ showPreview: false }}
            />
          </div>
        ) : (
          <StickerPicker
            adminAction={<StickerAdmin onOpenChange={setAdminOpen} />}
            embedded
            onSelect={(sticker) => {
              onStickerSelect(buildStickerMarkdown(sticker));
            }}
            onClose={onClose}
          />
        )}
      </AnchoredPopover>
    );
  },
);
