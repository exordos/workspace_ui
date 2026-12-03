import type { RefObject } from "react";

export interface ListboxOption {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
  group?: { id: string; label: string };
}

export type ListboxSize = "default" | "compact";

export interface ListboxProps {
  id: string;
  /** Omit to render the list in place with caller-owned positioning and dismissal. */
  anchorRef?: RefObject<HTMLElement | null>;
  options: readonly ListboxOption[];
  /** Without a committed value, selection follows the active suggestion. */
  value?: string;
  activeValue: string | null;
  emptyText?: string;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  className?: string;
  optionClassName?: string;
  onActiveChange?: (value: string) => void;
  onSelect: (value: string) => void;
  onClose?: () => void;
}
