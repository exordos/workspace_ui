import type { EmojiClickData } from "emoji-picker-react";
import type { CSSProperties } from "react";

export interface MessageComposerMediaPickerPopoverProps {
  mediaPickerStyle: CSSProperties;
  onClose: () => void;
  onEmojiClick: (data: EmojiClickData) => void;
  onStickerSelect: (markdown: string) => void;
}
