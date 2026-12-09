import type { IconName } from "~/shared/ui/icon";
import type { ReactNode } from "react";

export interface PanelMenuRowProps {
  label: ReactNode;
  truncateLabel?: boolean;
  icon?: IconName;
  leading?: ReactNode;
  /** Override default 22px glyph size (e.g. looser viewBox icons). */
  iconSize?: number;
  subtitle?: ReactNode;
  right?: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  /** Danger styling for destructive actions (logout). */
  tone?: "default" | "danger";
  variant?: "root" | "nested";
  density?: "regular" | "compact";
  id?: string;
  testId?: string;
  ariaLabel?: string;
  role?: "switch" | "checkbox";
  "aria-checked"?: boolean;
  "aria-pressed"?: boolean;
  "aria-controls"?: string;
  "aria-describedby"?: string;
  "aria-expanded"?: boolean;
}
