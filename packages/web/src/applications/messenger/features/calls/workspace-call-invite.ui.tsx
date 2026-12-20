import { useState } from "react";
import {
  inviteCallUsers,
  stopCallInvite,
} from "~/applications/messenger/model/calls/workspace-call-invites.model";
import type { WorkspaceCallView } from "~/applications/messenger/model/calls/workspace-call.model";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { WorkspaceAvatar } from "~/features/workspace-avatar/workspace-avatar.ui";
import { t } from "~/i18n/i18n";
import { useUserById, useUsersById, useUsersOwnerKey } from "~/modules/users/users";
import {
  isSelectableWorkspaceUser,
  resolveUserPresenceVisual,
  selectUserDisplayName,
} from "~/modules/users/users-selectors";
import type { WorkspaceCallInvite } from "~/shared/api/workspace-calls.api";
import { buildUserPickerOptions, toggleUserPickerSelection } from "~/shared/lib/user-picker";
import { AppDialog, DialogCancelButton, DialogPrimaryButton } from "~/shared/ui/app-dialog";
import { Icon } from "~/shared/ui/icon";
import { UserPickerList } from "~/shared/ui/user-picker-list";

export function CallInvitePicker({
  call,
  ringing,
  onClose,
}: Readonly<{
  call: WorkspaceCallView;
  ringing: readonly WorkspaceCallInvite[];
  onClose: () => void;
}>) {
  const users = useUsersById();
  const ownerKey = useUsersOwnerKey();
  const self = useWorkspaceAuthStore((state) => state.getCurrentRuntimeContext()?.userUuid);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const unavailable = new Set(call.room?.participants.map((person) => person.userUuid));
  if (self) unavailable.add(self);
  for (const invite of ringing) unavailable.add(invite.inviteeUuid);
  const options = buildUserPickerOptions({
    candidates:
      ownerKey === call.ownerKey
        ? Object.values(users)
            .filter(isSelectableWorkspaceUser)
            .filter((user) => !unavailable.has(user.uuid))
            .map((user) => ({
              userId: user.uuid,
              fullName: selectUserDisplayName(user, user.username),
              username: user.username,
              email: user.email ?? "",
              presence: resolveUserPresenceVisual(user.status),
            }))
        : [],
    selectedUserIds: selected,
  });
  const targets = selected.filter(
    (id) => !unavailable.has(id) && users[id] != null && ownerKey === call.ownerKey,
  );
  async function submit() {
    if (!call.meetUuid || pending || !targets.length) return;
    setPending(true);
    setFailed(false);
    try {
      const remaining = await inviteCallUsers(call.ownerKey, call.meetUuid, targets);
      if (!remaining.length) onClose();
      else {
        setSelected(remaining);
        setQuery("");
        setFailed(true);
      }
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }
  return (
    <AppDialog
      open
      title={t("workspaceCall.invitePeople")}
      description={t("workspaceCall.inviteNotice")}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onEscapeKeyDown={(event) => event.stopPropagation()}
      scrollBody
      positionClassName="top-1/2 -translate-y-1/2"
      footer={
        <>
          <DialogCancelButton>{t("common.cancel")}</DialogCancelButton>
          <DialogPrimaryButton
            onClick={() => void submit()}
            disabled={!targets.length}
            isSubmitting={pending}
          >
            {t("workspaceCall.invite")}
            {targets.length > 0 && ` (${targets.length})`}
          </DialogPrimaryButton>
        </>
      }
    >
      <UserPickerList
        options={options}
        selectedUserIds={new Set(targets)}
        query={query}
        onQueryChange={setQuery}
        onToggle={(uuid) => {
          if (!pending) setSelected((previous) => toggleUserPickerSelection(previous, uuid));
        }}
        listClassName="h-[min(42dvh,24rem)] overflow-y-auto rounded-lg border border-border-subtle"
      />
      {failed && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {t("workspaceCall.inviteFailed")}
        </p>
      )}
    </AppDialog>
  );
}

export function CallingTile({
  invite,
  ownerKey,
}: Readonly<{ invite: WorkspaceCallInvite; ownerKey: string }>) {
  const self = useWorkspaceAuthStore((state) => state.getCurrentRuntimeContext()?.userUuid);
  const user = useUserById(invite.inviteeUuid, ownerKey);
  const name = selectUserDisplayName(user, t("call.participant"));
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  async function cancel() {
    setPending(true);
    try {
      await stopCallInvite(ownerKey, invite);
    } catch {
      setPending(false);
      setFailed(true);
    }
  }
  return (
    <div className="workspace-call-tile flex-col gap-1 bg-[#383838] p-1 text-center text-sm text-white">
      <WorkspaceAvatar
        avatarUrn={user?.avatarUrl}
        size="lg"
        className="border-0! bg-[#868686]! text-white! max-h-[36cqh] max-w-[36cqh]"
      >
        {name.slice(0, 1).toUpperCase()}
      </WorkspaceAvatar>
      <p className="max-w-full truncate font-medium">{name}</p>
      <p className="text-xs text-white/80" role="status">
        {t("workspaceCall.ringing")}
      </p>
      {failed && (
        <p className="text-xs text-[#ff7474]" role="alert">
          {t("workspaceCall.inviteActionFailed")}
        </p>
      )}
      {self === invite.inviterUuid && (
        <button
          type="button"
          aria-label={t("workspaceCall.cancelInvite", { name })}
          title={t("call.cancel")}
          disabled={pending}
          className="absolute right-1 top-1 flex size-9 cursor-pointer items-center justify-center rounded-full bg-call-red text-white hover:brightness-110 disabled:opacity-60"
          data-icon-hover="custom"
          onClick={() => void cancel()}
        >
          <Icon name="phone" className="rotate-[135deg] text-current" size={18} />
        </button>
      )}
    </div>
  );
}
