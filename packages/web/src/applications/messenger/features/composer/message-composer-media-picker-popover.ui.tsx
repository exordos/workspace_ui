import EmojiPicker, { EmojiStyle, Theme } from "emoji-picker-react";
import React, { useState } from "react";
import { StickerAdmin } from "~/applications/messenger/features/manage-stickers/sticker-admin.ui";
import { StickerPicker } from "~/applications/messenger/features/sticker-picker/sticker-picker.ui";
import { buildStickerMarkdown } from "~/applications/messenger/model/stickers/sticker.api";
import { t } from "~/i18n/i18n";
import { AnchoredPopover } from "~/shared/ui/anchored-popover";
import { Icon } from "~/shared/ui/icon";
import { EMOJI_PICKER_WIDTH, MEDIA_PICKER_CONTENT_HEIGHT } from "./message-composer-constants.lib";
import type { MessageComposerMediaPickerPopoverProps } from "./message-composer-media-picker-popover.types";

export const MessageComposerMediaPickerPopover = React.memo(
  function MessageComposerMediaPickerPopover({
    mediaPickerStyle,
    mediaPickerTab,
    onClose,
    onTabChange,
    onEmojiClick,
    onStickerSelect,
  }: MessageComposerMediaPickerPopoverProps) {
    const [adminOpen, setAdminOpen] = useState(false);
    return (
      <AnchoredPopover
        open
        onClose={() => {
          if (!adminOpen) onClose();
        }}
        panelStyle={mediaPickerStyle}
        panelClassName="max-h-[min(400px,60vh)]"
        testId="composer-media-picker"
        ariaLabel={mediaPickerTab === "emoji" ? t("a11y.emoji") : t("a11y.stickers")}
      >
        <div
          className="flex items-center gap-1 border-b border-border-subtle bg-card-bg px-2 py-1.5"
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
              onTabChange("emoji");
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
              onTabChange("sticker");
            }}
          >
            <Icon name="smile" size={18} />
          </button>
        </div>
        {mediaPickerTab === "emoji" ? (
          <EmojiPicker
            onEmojiClick={onEmojiClick}
            className="composer-emoji-picker"
            emojiStyle={EmojiStyle.NATIVE}
            theme={document.documentElement.dataset.theme === "light" ? Theme.LIGHT : Theme.DARK}
            width={Number(mediaPickerStyle.width ?? EMOJI_PICKER_WIDTH)}
            height={MEDIA_PICKER_CONTENT_HEIGHT}
            searchDisabled={false}
            previewConfig={{ showPreview: false }}
          />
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
