import React from "react";
import { createPortal } from "react-dom";
import { WorkspaceAvatar } from "~/features/workspace-avatar/workspace-avatar.ui";
import { t } from "~/i18n/i18n";
import { resolveUserPresenceVisual } from "~/modules/users/users-selectors";
import { getWorkspaceComposerReferenceLabel } from "./message-composer-reference.lib";
import type { ComposerMentionDropdownProps } from "./message-composer-mention-dropdown.types";

export const ComposerMentionDropdown = React.memo(function ComposerMentionDropdown({
  suggestions,
  activeIndex,
  listboxId,
  panelRef,
  positionStyle,
  onSelect,
  onHoverIndex,
}: ComposerMentionDropdownProps) {
  const itemRefs = React.useRef<(HTMLButtonElement | null)[]>([]);
  const hidden = positionStyle?.visibility === "hidden";

  React.useEffect(() => {
    if (hidden || suggestions.length === 0) return;
    const container = panelRef.current;
    const activeItem = itemRefs.current[activeIndex];
    if (container == null || activeItem == null || !container.contains(activeItem)) return;
    if (typeof activeItem.scrollIntoView !== "function") return;
    activeItem.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
  }, [activeIndex, hidden, panelRef, suggestions]);

  const listbox = (
    <div
      ref={panelRef}
      id={listboxId}
      role="listbox"
      style={positionStyle}
      className="absolute bottom-full left-0 z-dropdown mb-1 max-h-48 w-80 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-lg border border-border-subtle bg-bg-elevated shadow-xl"
    >
      {suggestions.length > 0 ? (
        suggestions.map((suggestion, index) => {
          if ("kind" in suggestion) {
            const isEmoji = suggestion.kind === "emoji";
            const label = isEmoji
              ? `:${suggestion.shortcode}:`
              : getWorkspaceComposerReferenceLabel(suggestion);
            const emoji = isEmoji ? suggestion.unicode : null;
            const stream = suggestion.kind === "stream" ? suggestion : null;
            const topic = suggestion.kind === "topic" ? suggestion : null;
            const icon = emoji ?? stream?.streamName.slice(0, 1) ?? "›";
            const key = `${suggestion.kind}:${emoji ?? stream?.streamUuid ?? topic?.topicUuid}`;
            return (
              <button
                type="button"
                id={`${listboxId}-option-${index}`}
                role="option"
                tabIndex={-1}
                aria-selected={activeIndex === index}
                key={key}
                ref={(node) => {
                  itemRefs.current[index] = node;
                }}
                className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-text-primary transition-colors hover:bg-bg ${
                  activeIndex === index ? "bg-bg" : ""
                }`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onSelect(suggestion)}
                onMouseEnter={() => onHoverIndex(index)}
              >
                <span
                  aria-hidden={isEmoji || undefined}
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-bg text-text-secondary ${isEmoji ? "text-xl" : "text-xs"}`}
                >
                  {icon}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{label}</span>
                  {topic?.topicName ? (
                    <span className="block truncate text-[11px] text-text-secondary">
                      {topic.topicName}
                    </span>
                  ) : null}
                </span>
              </button>
            );
          }

          const user = suggestion;
          const initials = user.displayName.slice(0, 1) || user.username.slice(0, 1) || "?";
          const secondaryText = user.username ? `@${user.username}` : user.email;
          const presence = resolveUserPresenceVisual(user.status);
          return (
            <button
              type="button"
              id={`${listboxId}-option-${index}`}
              role="option"
              tabIndex={-1}
              aria-selected={activeIndex === index}
              key={user.userUuid}
              ref={(node) => {
                itemRefs.current[index] = node;
              }}
              className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-text-primary transition-colors hover:bg-bg ${
                activeIndex === index ? "bg-bg" : ""
              }`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onSelect(user)}
              onMouseEnter={() => onHoverIndex(index)}
            >
              <WorkspaceAvatar
                size="sm"
                avatarUrn={user.avatarUrl}
                className="bg-bg text-text-primary"
                presence={presence}
              >
                {initials}
              </WorkspaceAvatar>
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-center justify-between gap-2">
                  <span className="truncate font-medium">{user.displayName}</span>
                  {user.outsideChannel === true ? (
                    <span className="shrink-0 rounded bg-bg px-1.5 py-0.5 text-[10px] text-text-muted">
                      {t("composer.mentionOutsideChannel")}
                    </span>
                  ) : null}
                </span>
                {secondaryText ? (
                  <span className="block truncate text-[11px] text-text-secondary">
                    {secondaryText}
                  </span>
                ) : null}
              </span>
            </button>
          );
        })
      ) : (
        <div className="px-3 py-2 text-sm text-text-muted">{t("search.noResults")}</div>
      )}
    </div>
  );
  return positionStyle == null ? listbox : createPortal(listbox, document.body);
});
