import React from "react";
import { Icon } from "~/shared/ui/icon";
import { PanelMenuList, PanelMenuRow } from "~/shared/ui/panel-menu-row";

/** Shared hover/focus treatment for sidebar list rows and selector options. */
export const RIGHT_PANEL_OPTION_INTERACTION_CLASS =
  "transition-colors hover:bg-card-bg-active focus-visible:bg-card-bg-active";

export interface RightPanelOptionButtonProps {
  label: React.ReactNode;
  subtitle?: string;
  active: boolean;
  onClick: () => void;
  testId?: string;
}

/** Selector option row shared by every nested Settings/Appearance list. */
export const RightPanelOptionButton = React.memo(function RightPanelOptionButton({
  label,
  subtitle,
  active,
  onClick,
  testId,
}: RightPanelOptionButtonProps): React.ReactElement {
  const textId = React.useId();
  return (
    <PanelMenuRow
      label={label}
      subtitle={subtitle ? <span id={textId}>{subtitle}</span> : undefined}
      ariaLabel={subtitle && typeof label === "string" ? label : undefined}
      aria-describedby={subtitle ? textId : undefined}
      aria-pressed={active}
      onClick={onClick}
      testId={testId}
      right={active ? <Icon name="check" size={16} className="shrink-0 text-accent" /> : undefined}
    />
  );
});

interface RightPanelOptionListProps {
  children: React.ReactNode;
  className?: string;
  id?: string;
  "aria-labelledby"?: string;
  role?: React.AriaRole;
  testId?: string;
  variant?: "default" | "spaced";
}

/** Shared bordered option surface for compact right-panel lists. */
export const RightPanelOptionList = React.memo(function RightPanelOptionList({
  children,
  className = "",
  id,
  "aria-labelledby": ariaLabelledBy,
  role,
  testId,
  variant = "default",
}: RightPanelOptionListProps): React.ReactElement {
  return (
    <PanelMenuList
      as="ul"
      inset={variant === "spaced" ? "compact" : "none"}
      className={`overflow-hidden rounded-lg border border-border-subtle bg-bg-elevated ${className}`.trim()}
      id={id}
      aria-labelledby={ariaLabelledBy}
      role={role}
      data-testid={testId}
    >
      {children}
    </PanelMenuList>
  );
});
