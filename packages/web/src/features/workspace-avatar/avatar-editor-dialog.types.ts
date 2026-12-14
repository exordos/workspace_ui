import type { ReactNode } from "react";

export interface AvatarEditorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
  title?: string;
  hasAvatar: boolean;
  busy?: boolean;
  error?: string | null;
  onErrorChange: (error: string | null) => void;
  changesDisabled?: boolean;
  maxSizeMb?: number;
  warnings?: readonly string[];
  confirmLabel?: string;
  preview: {
    name: string;
    avatarUrn?: string | null;
    resetAvatarUrn?: string;
    localUrl?: string;
    backgroundColor?: string;
    fallback: ReactNode;
  };
  onApply: (file: File | null) => void;
}
