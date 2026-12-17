import React, { useRef } from "react";
import { t } from "~/i18n/i18n";
import { useAppPointerHotkey } from "~/shared/lib/hotkeys";
import {
  DropdownMenu,
  isContextMenuKeyboardEvent,
  useDropdownContextMenuAnchor,
} from "~/shared/ui/dropdown-menu";

interface WorkspaceMessageAuthorAvatarProps {
  authorUuid: string;
  displayName: string;
  className: string;
  children: React.ReactNode;
  onOpenProfile?: (userUuid: string) => void;
  onMention?: (userUuid: string) => void;
}

export function WorkspaceMessageAuthorAvatar({
  authorUuid,
  displayName,
  className,
  children,
  onOpenProfile,
  onMention,
}: WorkspaceMessageAuthorAvatarProps) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const restoreFocusOnClose = useRef(false);
  const {
    menuOpen,
    contextAnchor,
    handleContextMenuCapture,
    handleKeyboardContextMenu,
    handleMenuOpenChange,
  } = useDropdownContextMenuAnchor();
  const canOpenMenu = onOpenProfile != null || onMention != null;

  const mention = onMention == null ? undefined : () => onMention(authorUuid);
  const handleModifiedClick = useAppPointerHotkey("interface.mentionMessageAuthor", mention);
  const handleMiddleClick = useAppPointerHotkey("fixed.mentionMessageAuthor", mention);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={className}
        aria-label={t("a11y.openUserProfile", { name: displayName })}
        aria-haspopup={canOpenMenu ? "menu" : undefined}
        data-workspace-peer-avatar="true"
        onClick={(event) => {
          if (!handleModifiedClick(event)) onOpenProfile?.(authorUuid);
        }}
        onMouseDown={handleMiddleClick}
        onAuxClick={handleMiddleClick}
        onContextMenu={(event) => {
          if (!canOpenMenu) return;
          restoreFocusOnClose.current = false;
          handleContextMenuCapture(event);
        }}
        onKeyDown={(event) => {
          if (!canOpenMenu || !isContextMenuKeyboardEvent(event)) return;
          event.preventDefault();
          event.stopPropagation();
          restoreFocusOnClose.current = false;
          handleKeyboardContextMenu(event);
        }}
      >
        {children}
      </button>
      {menuOpen && (
        <DropdownMenu
          source="context"
          open={menuOpen}
          onOpenChange={handleMenuOpenChange}
          contextAnchor={contextAnchor}
          items={[
            {
              type: "action",
              label: t("workspaceMessenger.mentionInComposer"),
              disabled: onMention == null,
              onSelect: () => onMention?.(authorUuid),
            },
            {
              type: "action",
              label: t("workspaceMessenger.openAuthorProfile"),
              disabled: onOpenProfile == null,
              onSelect: () => onOpenProfile?.(authorUuid),
            },
          ]}
          contextContentProps={{
            align: "start",
            onEscapeKeyDown: () => {
              restoreFocusOnClose.current = true;
            },
            onCloseAutoFocus: (event) => {
              event.preventDefault();
              if (restoreFocusOnClose.current) buttonRef.current?.focus();
            },
          }}
        />
      )}
    </>
  );
}
