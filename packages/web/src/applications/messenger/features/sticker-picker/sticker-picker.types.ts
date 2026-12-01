import type { Sticker } from "~/applications/messenger/model/stickers/sticker.types";
import type { ReactNode } from "react";

// Configure sticker selection and optional management controls.
export interface StickerPickerProps {
  onSelect: (sticker: Sticker) => void;
  onClose?: () => void;
  embedded?: boolean;
  adminAction?: ReactNode;
}
