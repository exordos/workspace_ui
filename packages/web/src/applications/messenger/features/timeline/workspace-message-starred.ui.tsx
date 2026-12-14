import { usePendingMessageStarred } from "~/applications/messenger/model/messages/messages-consumers";
import type { MessengerUuid } from "~/applications/messenger/model/messenger.types";
import { t } from "~/i18n/i18n";
import { Icon } from "~/shared/ui/icon";

interface WorkspaceMessageStarredProps {
  messageUuid: MessengerUuid;
  starred: boolean;
  onSetMessageStarred?: (messageUuid: MessengerUuid, starred: boolean) => void | Promise<void>;
}

export function WorkspaceMessageStarred({
  messageUuid,
  starred: confirmedStarred,
  onSetMessageStarred,
}: Readonly<WorkspaceMessageStarredProps>) {
  const pendingStarred = usePendingMessageStarred(messageUuid);
  const pending = pendingStarred !== undefined;
  const starred = pendingStarred ?? confirmedStarred;
  return (
    <div
      className="pointer-events-none absolute right-2 top-3 z-10 size-5"
      data-message-starred={starred ? "true" : "false"}
    >
      {starred ? (
        <Icon
          name="selected_bookmark_icon"
          size={22}
          className={`pointer-events-none absolute -right-px -top-px text-indicator-red ${onSetMessageStarred != null ? "group-hover/workspace-message-bubble:opacity-0 group-focus-visible/workspace-message-bubble:opacity-0 group-has-[:focus-visible]/workspace-message-bubble:opacity-0 [@media(hover:none)]:opacity-0" : ""}`}
        />
      ) : null}
      {onSetMessageStarred != null ? (
        <button
          type="button"
          className="pointer-events-none flex h-5 w-5 items-center justify-center rounded text-text-muted opacity-0 focus-visible:pointer-events-auto focus-visible:opacity-100 group-hover/workspace-message-bubble:pointer-events-auto group-hover/workspace-message-bubble:opacity-100 group-focus-visible/workspace-message-bubble:pointer-events-auto group-focus-visible/workspace-message-bubble:opacity-100 group-has-[:focus-visible]/workspace-message-bubble:pointer-events-auto group-has-[:focus-visible]/workspace-message-bubble:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100"
          aria-label={t(starred ? "message.removeFromStarred" : "message.addToStarred")}
          aria-pressed={starred}
          disabled={pending}
          aria-busy={pending || undefined}
          onClick={(event) => {
            event.stopPropagation();
            void onSetMessageStarred(messageUuid, !starred);
          }}
        >
          <Icon
            name={starred ? "selected_bookmark_icon" : "marker_outline"}
            size={starred ? 22 : 16}
            className={starred ? "text-indicator-red" : undefined}
          />
        </button>
      ) : null}
    </div>
  );
}
