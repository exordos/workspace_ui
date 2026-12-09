import React from "react";
import "./panel-menu-list.css";

type PanelMenuListProps = React.HTMLAttributes<HTMLElement> & {
  as?: "div" | "ul";
  inset?: "regular" | "compact" | "none";
};

/** A section of rows with consistent inset dividers. */
export function PanelMenuList({
  as: Element = "div",
  inset = "regular",
  className = "",
  children,
  ...props
}: Readonly<PanelMenuListProps>): React.ReactElement {
  return (
    <Element
      {...props}
      className={`panel-menu-list ${className}`.trim()}
      data-divider-inset={inset}
    >
      {children}
    </Element>
  );
}

type PanelMenuListItemProps = React.HTMLAttributes<HTMLElement> & {
  as?: "div" | "li";
  details?: React.ReactNode;
};

/** Keeps expanded content with its trigger while leaving the trigger as the hover target. */
export function PanelMenuListItem({
  as: Element = "div",
  details,
  className = "",
  children,
  ...props
}: Readonly<PanelMenuListItemProps>): React.ReactElement {
  return (
    <Element {...props} className={`panel-menu-list-item ${className}`.trim()}>
      <div className="panel-menu-list-trigger">{children}</div>
      {details}
    </Element>
  );
}
