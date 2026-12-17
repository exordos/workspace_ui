import { useLayoutEffect, useRef, useState } from "react";
import { create } from "zustand";
import { chatCommands } from "~/applications/messenger/model/chats/chat-commands";
import {
  getWorkspaceStreamMemberAddRestriction,
  readActiveChats,
  selectWorkspaceStreamMemberUuids,
} from "~/applications/messenger/model/chats/chats";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { t } from "~/i18n/i18n";
import { readActiveUser } from "~/modules/users/users";
import { isSelectableWorkspaceUser } from "~/modules/users/users-selectors";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import {
  chatBottomNoticeBarClassName,
  chatBottomNoticeMarkerClassName,
} from "~/shared/lib/chat-bottom-notice-bar.lib";
import { Button } from "~/shared/ui/button";
import type {
  ComposerMissingMention,
  MembershipScope,
} from "./message-composer-mention-membership.hook";

type AddStatus = "pending" | "failed";

const ADD_STATUS_LABEL: Record<AddStatus, string> = {
  pending: "composer.mentionMembershipAdding",
  failed: "common.retry",
};

// A channel add remains pending when navigating away from its initiating topic.
const usePendingAdds = create<ReadonlyMap<string, ReadonlySet<string>>>(() => new Map());

function setPendingAdd(channelKey: string, userUuid: string, pending: boolean) {
  usePendingAdds.setState((current) => {
    const next = new Map(current);
    const users = new Set(current.get(channelKey));
    if (pending) users.add(userUuid);
    else users.delete(userUuid);
    if (users.size > 0) next.set(channelKey, users);
    else next.delete(channelKey);
    return next;
  }, true);
}

interface MentionNoticeProps {
  readonly users: readonly ComposerMissingMention[];
  readonly canAdd: boolean;
  readonly statuses?: ReadonlyMap<string, AddStatus>;
  readonly joinedAbove?: boolean;
  readonly onAdd?: (userUuid: string, button: HTMLButtonElement) => void;
}

export function MessageComposerMentionMembershipNotice({
  users,
  canAdd,
  statuses,
  joinedAbove,
  onAdd,
}: MentionNoticeProps) {
  if (users.length === 0) return null;

  return (
    <div
      className={chatBottomNoticeBarClassName({
        joinedAbove,
        joinedBelow: true,
        shellOnly: true,
        className: "relative min-w-0",
      })}
      data-composer-notice="membership"
    >
      <span
        className={`absolute bottom-2 left-0 top-2 w-1 rounded-r-full ${chatBottomNoticeMarkerClassName("warning")}`}
        aria-hidden
      />
      <ul
        className="max-h-28 w-full list-disc overflow-y-auto px-3 py-1"
        aria-label={t("composer.mentionMembershipNotice")}
      >
        {users.map(({ userUuid, displayName, canBeAdded }) => {
          const showAdd = canAdd && canBeAdded;
          const status = statuses?.get(userUuid);
          const pending = status === "pending";
          const failed = showAdd && status === "failed";
          return (
            <li key={userUuid} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-1">
              <div className="min-w-0 flex-1 basis-36 text-sm [overflow-wrap:anywhere]">
                <p className="text-text-primary" role="status">
                  {t("composer.mentionMembershipMissing", { name: displayName })}
                </p>
                {failed && (
                  <p className="text-xs text-danger" role="alert">
                    {t("composer.mentionMembershipAddFailed", { name: displayName })}
                  </p>
                )}
              </div>
              {showAdd && (
                <Button
                  type="button"
                  size="sm"
                  variant="neutral"
                  className="shrink-0 aria-disabled:opacity-50"
                  aria-label={t(
                    failed
                      ? "composer.mentionMembershipRetryUser"
                      : "composer.mentionMembershipAddUser",
                    { name: displayName },
                  )}
                  aria-disabled={pending}
                  aria-busy={pending}
                  onClick={(event) => {
                    if (!pending) onAdd?.(userUuid, event.currentTarget);
                  }}
                >
                  {t(status == null ? "composer.mentionMembershipAdd" : ADD_STATUS_LABEL[status])}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function ConnectedComposerMentionMembershipNotice({
  scope,
  joinedAbove,
  onRestoreComposerFocus,
}: {
  readonly scope: MembershipScope;
  readonly joinedAbove: boolean;
  readonly onRestoreComposerFocus: () => void;
}) {
  const { ownerKey, runtimeGeneration, streamUuid } = scope;
  const channelKey = JSON.stringify([ownerKey, runtimeGeneration, streamUuid]);
  const pendingAdds = usePendingAdds((state) => state.get(channelKey));
  const live = useRef(false);
  const [failures, setFailures] = useState<ReadonlyMap<string, AddStatus>>(() => new Map());

  useLayoutEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  function setFailed(userUuid: string, failed: boolean) {
    setFailures((current) => {
      const next = new Map(current);
      if (failed) next.set(userUuid, "failed");
      else next.delete(userUuid);
      return next;
    });
  }

  async function addMember(userUuid: string, button: HTMLButtonElement) {
    if (
      usePendingAdds.getState().get(channelKey)?.has(userUuid) ||
      !scope.users.some((user) => user.userUuid === userUuid)
    )
      return;
    const runtimeContext = useWorkspaceAuthStore.getState().getCurrentRuntimeContext();
    const catalog = readActiveChats();
    if (
      runtimeContext == null ||
      workspaceRuntimeOwnerKey(runtimeContext) !== ownerKey ||
      runtimeContext.runtimeGeneration !== runtimeGeneration ||
      !isSelectableWorkspaceUser(readActiveUser(userUuid, ownerKey)) ||
      getWorkspaceStreamMemberAddRestriction(
        catalog,
        streamUuid,
        ownerKey,
        runtimeContext.userUuid,
      ) != null
    ) {
      return;
    }
    const members = selectWorkspaceStreamMemberUuids(catalog, streamUuid);
    if (members == null || Array.from(members).some((uuid) => uuid.toLowerCase() === userUuid))
      return;

    const document = button.ownerDocument;
    let keepsFocus = document.activeElement === button;
    const loseFocus = (event: FocusEvent) => {
      if (event.target === button && event.relatedTarget == null) {
        // Chromium can fire blur just before removing the focused button.
        queueMicrotask(() => {
          if (button.isConnected) keepsFocus = false;
        });
        return;
      }
      keepsFocus = false;
    };
    if (keepsFocus) document.addEventListener("blur", loseFocus, true);
    setPendingAdd(channelKey, userUuid, true);
    setFailed(userUuid, false);
    try {
      const result = await chatCommands.addMembers({
        runtimeContext,
        streamUuid,
        userUuids: [userUuid],
      });
      if (!live.current) return;
      if (
        result.status === "applied" &&
        keepsFocus &&
        (document.activeElement === button ||
          (!button.isConnected && document.activeElement === document.body))
      ) {
        onRestoreComposerFocus();
      }
    } catch {
      if (live.current) setFailed(userUuid, true);
    } finally {
      setPendingAdd(channelKey, userUuid, false);
      document.removeEventListener("blur", loseFocus, true);
    }
  }

  const statuses = new Map(failures);
  for (const userUuid of pendingAdds ?? []) statuses.set(userUuid, "pending");

  return (
    <MessageComposerMentionMembershipNotice
      users={scope.users}
      canAdd={scope.canAdd}
      statuses={statuses}
      joinedAbove={joinedAbove}
      onAdd={(userUuid, button) => void addMember(userUuid, button)}
    />
  );
}
