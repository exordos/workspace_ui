import type { ListboxOption, ListboxSize } from "~/shared/ui/listbox";
import type { InputHTMLAttributes, Ref } from "react";

export interface InputSelectorProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "value" | "defaultValue" | "onChange" | "size" | "children"
> {
  value: string;
  onValueChange: (value: string) => void;
  /** Receives chosen option IDs separately from typed text when supplied. */
  onOptionSelect?: (value: string) => void;
  ref?: Ref<HTMLInputElement>;
  options: readonly ListboxOption[];
  searchable?: boolean;
  showToggle?: boolean;
  invalid?: boolean;
  /** Shows the open suggestions panel even when no options match. */
  emptyText?: string;
  /** Allows Enter with no active option to submit an enclosing form. Defaults to true. */
  submitOnEnter?: boolean;
  inputClassName?: string;
  size?: ListboxSize;
}
