import { useEffect, useEffectEvent, useState } from "react";
import {
  isRinging,
  joinCallInvite,
  refreshWorkspaceCallInvites,
  ringingInvites,
  startCallInviteSync,
  stopCallInvite,
  useWorkspaceCallInvites,
} from "~/applications/messenger/model/calls/workspace-call-invites.model";
import { useWorkspaceCall } from "~/applications/messenger/model/calls/workspace-call.model";
import {
  selectCurrentWorkspaceRuntimeContext,
  useWorkspaceAuthStore,
} from "~/entities/workspace-auth/workspace-auth.model";
import { useSettingsStore } from "~/features/settings/settings.model";
import { WorkspaceAvatar } from "~/features/workspace-avatar/workspace-avatar.ui";
import { t } from "~/i18n/i18n";
import { useUserById } from "~/modules/users/users";
import { selectUserDisplayName } from "~/modules/users/users-selectors";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceCallInvite } from "~/shared/api/workspace-calls.api";
import { brand } from "~/shared/lib/brand";
import { playNotificationSound } from "~/shared/lib/notification-sound";
import { AppDialog } from "~/shared/ui/app-dialog";
import { Button } from "~/shared/ui/button";
import { Icon } from "~/shared/ui/icon";

function useIncomingInvites() {
  const runtime = useWorkspaceAuthStore(selectCurrentWorkspaceRuntimeContext);
  const state = useWorkspaceCallInvites();
  const { call, background } = useWorkspaceCall();
  if (!runtime || state.ownerKey !== workspaceRuntimeOwnerKey(runtime)) return [];
  return ringingInvites(state).filter(
    (item) =>
      item.inviteeUuid === runtime.userUuid &&
      item.canJoin &&
      ![call, ...background].some((room) => room?.meetUuid === item.meetUuid && !room.error),
  );
}

interface InviteProps {
  ownerKey: string;
  invite: WorkspaceCallInvite;
}

function IncomingAlert({ ownerKey, invite }: Readonly<InviteProps>) {
  const user = useUserById(invite.inviterUuid, ownerKey);
  const name = selectUserDisplayName(user, t("call.participant"));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function decline() {
    setPending(true);
    try {
      await stopCallInvite(ownerKey, invite);
    } catch {
      setError(t("workspaceCall.inviteActionFailed"));
      setPending(false);
    }
  }
  function accept() {
    const result = joinCallInvite(ownerKey, invite, t("workspaceCall.invitedCall", { name }));
    if (result)
      setError(t(result === "busy" ? "workspaceCall.incomingBusy" : "workspaceCall.ended"));
  }
  return (
    <IncomingCallCard
      name={name}
      avatarUrl={user?.avatarUrl}
      pending={pending}
      error={error}
      onDecline={() => void decline()}
      onAccept={accept}
    />
  );
}

export function IncomingCallCard({
  name,
  avatarUrl,
  error,
  pending,
  onAccept,
  onDecline,
}: Readonly<{
  name: string;
  avatarUrl?: string | null;
  error?: string;
  pending?: boolean;
  onAccept: () => void;
  onDecline: () => void;
}>) {
  return (
    <section
      aria-label={t("call.incomingFrom", { name })}
      className="rounded-xl bg-[#333333] px-5 pt-3 text-left text-white"
    >
      <div className="flex items-center gap-1 text-[13px]">
        <img src={brand.logoUrl} alt="" className="size-[22px]" />
        {brand.appShortName}
      </div>
      <div className="mb-2 mt-3 flex items-center gap-3">
        <WorkspaceAvatar size="sm" avatarUrn={avatarUrl}>
          {name.slice(0, 1).toUpperCase()}
        </WorkspaceAvatar>
        <div role="status" className="min-w-0 flex-1 text-sm">
          <div className="flex items-center gap-1.5">
            <Icon name="businessCenter" size={19} className="shrink-0 text-[#888888]" />
            <p className="truncate font-semibold">{name}</p>
          </div>
          <p className="text-[#a8a8a8]">{t("call.incomingCall")}</p>
        </div>
        <span aria-hidden="true" className="relative shrink-0 text-[#28c636]">
          <Icon name="phone" size={30} className="text-current" />
          <svg
            className="absolute right-0 top-0 size-4"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          >
            <path d="M2 1a13 13 0 0 1 13 13M2 8a6 6 0 0 1 6 6" />
          </svg>
        </span>
      </div>
      {error && (
        <p role="alert" className="text-xs text-[#e2e2e2]">
          {error}
        </p>
      )}
      <div className="-mx-5 mb-2 flex items-center text-sm font-medium">
        <button
          type="button"
          disabled={pending}
          onClick={onDecline}
          className="h-11 flex-1 cursor-pointer rounded-lg text-[#ff7070] hover:bg-white/5 focus-visible:outline-white"
        >
          {t("call.decline")}
        </button>
        <span className="h-8 w-px bg-[#707070]" />
        <button
          type="button"
          disabled={pending}
          onClick={onAccept}
          className="h-11 flex-1 cursor-pointer rounded-lg text-[#32ce41] hover:bg-white/5 focus-visible:outline-white"
        >
          {t("call.accept")}
        </button>
      </div>
    </section>
  );
}

// A modal call window traps focus. Mount this alert inside that window while it is open.
export function WorkspaceIncomingAlert() {
  const invites = useIncomingInvites();
  const ownerKey = useWorkspaceCallInvites((state) => state.ownerKey);
  if (!invites.length || !ownerKey) return null;
  return (
    <div className="pointer-events-auto fixed right-3 top-14 z-toast grid max-h-[calc(100dvh-6rem)] w-[366px] max-w-[calc(100vw-1.5rem)] gap-2 overflow-y-auto overscroll-contain rounded-xl shadow-xl sm:right-5 sm:top-20">
      {invites.map((invite) => (
        <IncomingAlert key={invite.uuid} ownerKey={ownerKey} invite={invite} />
      ))}
    </div>
  );
}

export function WorkspaceCallInvitesHost() {
  const runtime = useWorkspaceAuthStore(selectCurrentWorkspaceRuntimeContext);
  const inDialog = useWorkspaceCall(({ call, minimized }) => !!call && !minimized);
  const invites = useIncomingInvites();
  const ringing = invites.length > 0;
  const playRing = useEffectEvent(() => {
    if (
      invites.some((invite) => isRinging(invite, Date.now())) &&
      useSettingsStore.getState().notificationSound !== "none"
    ) {
      playNotificationSound("soft_call");
    }
  });
  useEffect(() => {
    if (runtime) return startCallInviteSync(runtime);
  }, [runtime]);
  useEffect(() => {
    if (!ringing) return;
    playRing();
    const interval = window.setInterval(() => playRing(), 1500);
    return () => window.clearInterval(interval);
  }, [ringing]);
  return inDialog ? null : <WorkspaceIncomingAlert />;
}

function HistoryItem({ ownerKey, invite, onJoin }: Readonly<InviteProps & { onJoin: () => void }>) {
  const user = useUserById(invite.inviterUuid, ownerKey);
  const name = selectUserDisplayName(user, t("call.participant"));
  const [error, setError] = useState(false);
  const missed = invite.status !== "accepted";
  return (
    <li className="flex items-center gap-3 py-3 text-sm text-text-primary">
      <WorkspaceAvatar avatarUrn={user?.avatarUrl} size="sm">
        {name.slice(0, 1).toUpperCase()}
      </WorkspaceAvatar>
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{name}</p>
        <p className="text-xs text-text-secondary">
          <span className={missed ? "text-danger" : undefined}>
            {t(missed ? "workspaceCall.missed" : "workspaceCall.accepted")}
          </span>
          {" · "}
          <time dateTime={invite.createdAt}>
            {new Date(invite.createdAt).toLocaleString(undefined, {
              dateStyle: "short",
              timeStyle: "short",
            })}
          </time>
        </p>
        {error && (
          <p role="alert" className="text-xs">
            {t("workspaceCall.incomingBusy")}
          </p>
        )}
      </div>
      {invite.canJoin ? (
        <Button
          size="sm"
          variant="neutral"
          onClick={() => {
            const result = joinCallInvite(
              ownerKey,
              invite,
              t("workspaceCall.invitedCall", { name }),
            );
            if (result) setError(true);
            else onJoin();
          }}
        >
          {t(missed ? "workspaceCall.join" : "workspaceCall.rejoin")}
        </Button>
      ) : (
        <span className="max-w-24 text-right text-xs text-text-secondary">
          {t("workspaceCall.unavailableInvite")}
        </span>
      )}
    </li>
  );
}

export function WorkspaceCallHistory() {
  const runtime = useWorkspaceAuthStore(selectCurrentWorkspaceRuntimeContext);
  const { items, ownerKey, checkedAt, loadFailed } = useWorkspaceCallInvites();
  const [open, setOpen] = useState(false);
  if (!runtime || ownerKey !== workspaceRuntimeOwnerKey(runtime)) return null;
  const recent = items.filter(
    (item) =>
      item.inviteeUuid === runtime.userUuid &&
      (item.status === "accepted" ||
        item.status === "missed" ||
        (item.status === "ringing" && !isRinging(item, checkedAt))),
  );
  if (!recent.length && !loadFailed && !open) return null;
  const title = t("workspaceCall.history");
  return (
    <>
      <button
        type="button"
        title={title}
        aria-label={title}
        className="flex h-11 w-full shrink-0 cursor-pointer items-center gap-2 rounded-lg px-4 text-sm text-text-primary hover:bg-sidebar-hover"
        onClick={() => {
          setOpen(true);
          void refreshWorkspaceCallInvites(runtime);
        }}
      >
        <Icon name="phone" size={20} className="text-current" />
        {title}
      </button>
      {open && (
        <AppDialog
          open
          title={title}
          scrollBody
          positionClassName="top-1/2 -translate-y-1/2"
          onOpenChange={setOpen}
        >
          {loadFailed && (
            <Button variant="neutral" onClick={() => void refreshWorkspaceCallInvites(runtime)}>
              {t("app.retry")}
            </Button>
          )}
          <ul className="divide-y divide-border-subtle">
            {recent.map((item) => (
              <HistoryItem
                key={item.uuid}
                ownerKey={ownerKey}
                invite={item}
                onJoin={() => setOpen(false)}
              />
            ))}
          </ul>
          {!recent.length && !loadFailed && <p>{t("workspaceCall.noInvites")}</p>}
        </AppDialog>
      )}
    </>
  );
}
