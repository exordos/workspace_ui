import React from "react";
import { t } from "~/i18n/i18n";
import { Icon } from "~/shared/ui/icon";
import type { ChatHeaderActionsProps } from "./chat-header.types";

// Keep header action buttons visually consistent.
const HEADER_ICON_BUTTON_CLASS =
  "cursor-pointer rounded-lg p-2 text-text-muted hover:bg-card-bg-active hover:text-text-primary";

const ChatHeaderActions: React.FC<ChatHeaderActionsProps> = ({
  onCallClick,
  callActive,
  onOpenSearch,
  onToggleRightPanel,
  rightPanelOpen = true,
  infoLabel,
}) => (
  <div className="flex shrink-0 items-center gap-1">
    {onCallClick != null && (
      <button
        type="button"
        onClick={onCallClick}
        className={
          callActive
            ? "flex cursor-pointer items-center gap-2 rounded-lg bg-call-bg px-3 py-2 text-sm font-medium text-text-primary hover:brightness-95"
            : HEADER_ICON_BUTTON_CLASS
        }
        aria-label={callActive ? t("call.joinCall") : t("call.call")}
        data-icon-hover="custom"
      >
        <Icon name="phone" size={20} className={callActive ? "text-call-green" : "text-current"} />
        {callActive && <span className="hidden sm:inline">{t("workspaceCall.join")}</span>}
      </button>
    )}
    {onOpenSearch != null && (
      <button
        type="button"
        onClick={onOpenSearch}
        hidden
        className={`hidden ${HEADER_ICON_BUTTON_CLASS}`}
        aria-label={t("search.search")}
      >
        {/* This icon fills its view box to match the side panel icon weight. */}
        <Icon name="search" size={20} className="text-current" />
      </button>
    )}
    {onToggleRightPanel != null && (
      <button
        type="button"
        onClick={onToggleRightPanel}
        className={HEADER_ICON_BUTTON_CLASS}
        aria-label={rightPanelOpen ? t("a11y.hidePanel") : infoLabel}
      >
        {/* The side panel icon makes the open and close action explicit. */}
        <Icon name="sidePanel" size={20} className="text-current" />
      </button>
    )}
  </div>
);

interface ChatHeaderShellProps extends ChatHeaderActionsProps {
  /** Channel title or direct partner content. */
  children: React.ReactNode;
  headerClassName?: string;
}

/** Shared header shell with content and actions. */
export const ChatHeaderShell: React.FC<ChatHeaderShellProps> = ({
  children,
  headerClassName = "py-2",
  ...actions
}) => (
  <header
    className={`flex flex-shrink-0 items-center justify-between rounded-lg bg-bg-elevated px-5 ${headerClassName}`}
  >
    <div className="flex min-w-0 flex-1 flex-col">{children}</div>
    <ChatHeaderActions {...actions} />
  </header>
);
