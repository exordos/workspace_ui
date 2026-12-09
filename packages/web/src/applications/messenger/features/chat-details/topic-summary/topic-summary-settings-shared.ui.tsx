import React from "react";
import { PanelMenuRow } from "~/shared/ui/panel-menu-row";

export interface SwitchRowProps {
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly label: string;
  readonly description?: string;
  readonly onChange: (checked: boolean) => void;
}

export const SwitchRow = React.memo(function SwitchRow({
  checked,
  disabled,
  label,
  description,
  onChange,
}: SwitchRowProps) {
  const descriptionId = React.useId();
  return (
    <PanelMenuRow
      label={label}
      subtitle={description ? <span id={descriptionId}>{description}</span> : undefined}
      ariaLabel={label}
      aria-describedby={description ? descriptionId : undefined}
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      right={
        <span
          aria-hidden="true"
          className={`relative block h-5 w-9 shrink-0 rounded-full transition-colors ${checked ? "bg-accent" : "bg-border-subtle"}`}
        >
          <span
            className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${checked ? "translate-x-4" : ""}`}
          />
        </span>
      }
    />
  );
});
