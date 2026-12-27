import { Title } from "@radix-ui/react-dialog";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ringingInvites,
  useWorkspaceCallInvites,
} from "~/applications/messenger/model/calls/workspace-call-invites.model";
import type {
  CallMedia,
  CallParticipant,
  CallTrack,
} from "~/applications/messenger/model/calls/workspace-call-room.lib";
import {
  closeAllWorkspaceCalls,
  closeWorkspaceCall,
  endWorkspaceLinkedCall,
  openWorkspaceCallLink,
  minimizeWorkspaceCall,
  restoreWorkspaceCall,
  resumeWorkspaceCallAudio,
  retryWorkspaceCall,
  toggleWorkspaceCallHold,
  toggleWorkspaceCallMedia,
  useWorkspaceCall,
  type WorkspaceCallView,
} from "~/applications/messenger/model/calls/workspace-call.model";
import { useChatsCatalog } from "~/applications/messenger/model/chats/chats";
import { WorkspaceAvatar } from "~/features/workspace-avatar/workspace-avatar.ui";
import { t } from "~/i18n/i18n";
import { useUserById } from "~/modules/users/users";
import { selectUserDisplayName } from "~/modules/users/users-selectors";
import type { WorkspaceMeet } from "~/shared/api/workspace-calls.api";
import { isElectron } from "~/shared/lib/electron";
import { AppDialog, AppDialogShell } from "~/shared/ui/app-dialog";
import { AppTooltip } from "~/shared/ui/app-tooltip";
import { Button } from "~/shared/ui/button";
import { Icon } from "~/shared/ui/icon";
import { Spinner } from "~/shared/ui/loading";
import { CallDuration } from "./call-duration.ui";
import { CallLinksButton } from "./call-links.ui";
import { HoldIcon, MediaIcon, mediaAction, mediaHint } from "./call-media.ui";
import { WorkspaceCallHistory, WorkspaceIncomingAlert } from "./workspace-call-incoming.ui";
import { WorkspaceCallIndicator } from "./workspace-call-indicator.ui";
import { CallInvitePicker, CallingTile } from "./workspace-call-invite.ui";
import "./workspace-call.css";

// Audio lives outside the dialog so minimizing never interrupts remote playback.
export function RemoteAudio({ track }: Readonly<{ track: CallTrack }>) {
  const audio = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const element = audio.current;
    if (!element) return;
    track.attach(element);
    return () => {
      track.detach(element);
    };
  }, [track]);
  // Live microphone streams have no prerecorded caption track.
  // eslint-disable-next-line jsx-a11y/media-has-caption
  return <audio ref={audio} autoPlay />;
}

function CallVideo({ track, className }: Readonly<{ track: CallTrack; className: string }>) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    track.attach(element);
    return () => track.detach(element);
  }, [track]);
  return <video ref={video} autoPlay muted playsInline className={className} />;
}

function ScreenLabel({
  person,
  ownerKey,
}: Readonly<{ person: CallParticipant; ownerKey: string }>) {
  const user = useUserById(person.userUuid, ownerKey);
  const name = selectUserDisplayName(
    user,
    person.name?.trim() ? person.name.trim() : t("call.participant"),
  );
  return person.local
    ? t("workspaceCall.sharingScreen")
    : t("workspaceCall.sharedScreen", { name });
}

function SharedScreens({
  presenters,
  ownerKey,
}: Readonly<{ presenters: CallParticipant[]; ownerKey: string }>) {
  const [selected, setSelected] = useState<string>();
  const current = presenters.find((person) => person.identity === selected) ?? presenters[0];
  if (!current?.screen) return null;
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center gap-2">
      <div className="flex max-w-full shrink-0 gap-2 overflow-x-auto text-sm">
        {presenters.map((person) =>
          presenters.length === 1 ? (
            <span key={person.identity} role="status" className="truncate">
              <ScreenLabel person={person} ownerKey={ownerKey} />
            </span>
          ) : (
            <button
              type="button"
              key={person.identity}
              aria-pressed={person === current}
              className="shrink-0 cursor-pointer rounded-lg bg-white/10 px-3 py-1 hover:bg-white/20 aria-pressed:bg-[#275988]"
              onClick={() => setSelected(person.identity)}
            >
              <ScreenLabel person={person} ownerKey={ownerKey} />
            </button>
          ),
        )}
      </div>
      <CallVideo
        track={current.screen}
        className="min-h-0 w-full flex-1 rounded-lg bg-black object-contain"
      />
    </div>
  );
}

function ParticipantTile({
  person,
  ownerKey,
  solo,
}: Readonly<{
  person: CallParticipant;
  ownerKey: string;
  solo: boolean;
}>) {
  const user = useUserById(person.userUuid, ownerKey);
  const name = selectUserDisplayName(
    user,
    person.name?.trim() ? person.name.trim() : t("call.participant"),
  );
  return (
    <div
      className={`workspace-call-tile ${solo && !person.video ? "" : "bg-[#4b4b4b]"} ${person.speaking && !solo ? "ring-2 ring-call-green" : ""}`}
    >
      {person.video ? (
        <CallVideo
          track={person.video}
          className={`absolute inset-0 size-full object-cover ${person.local ? "-scale-x-100" : ""}`}
        />
      ) : (
        <WorkspaceAvatar
          size="xl"
          avatarUrn={user?.avatarUrl}
          className="workspace-call-avatar border-0! bg-[#868686]! text-white!"
        >
          {name.slice(0, 1).toUpperCase()}
        </WorkspaceAvatar>
      )}
      <div
        className={`workspace-call-name absolute flex max-w-full items-center gap-2 rounded-lg bg-[#303030]/90 px-3 py-1.5 text-sm sm:px-4 sm:text-base ${person.video ? "bottom-2" : "bottom-0 left-0"}`}
      >
        {person.identity.startsWith("guest:") && (
          <span className="shrink-0 rounded bg-white/15 px-1.5 py-0.5 text-xs">
            {t("workspaceCall.guest")}
          </span>
        )}
        <span className="truncate">{person.local ? t("workspaceCall.local", { name }) : name}</span>
        <span
          className={person.microphone ? "text-white" : "text-[#ff7474]"}
          role="img"
          aria-label={t(
            person.microphone ? "workspaceCall.microphoneOn" : "workspaceCall.microphoneOff",
          )}
        >
          <MediaIcon media="microphone" enabled={person.microphone} small />
        </span>
        {!person.video && (
          <span className="text-[#ff7474]" role="img" aria-label={t("workspaceCall.cameraOff")}>
            <MediaIcon media="camera" enabled={false} small />
          </span>
        )}
      </div>
    </div>
  );
}

function tileLayout(count: number) {
  if (count === 1) return "solo";
  if (count === 2) return "pair";
  return count <= 4 ? "four" : "many";
}

interface DialogProps {
  title: string;
  call: WorkspaceCallView;
  onToggle: (media: CallMedia, ctrlKey: boolean) => void;
  sharedMic?: boolean;
  onHold: () => void;
  onMinimize?: () => void;
  onRequestLeave?: () => void;
  onEnd?: () => void;
  endFailed?: boolean;
  onLeave: () => void;
  onRetry: () => void;
  onResumeAudio: () => void;
}

const CONTROL_CLASS =
  "flex h-[52px] w-12 cursor-pointer items-center justify-center rounded-lg text-white transition-colors disabled:cursor-not-allowed disabled:opacity-50 sm:w-[72px]";

const MEDIA_ERROR = {
  microphone: "workspaceCall.microphoneUnavailable",
  camera: "workspaceCall.cameraUnavailable",
  screen: "workspaceCall.screenUnavailable",
} as const;

export function WorkspaceCallDialog({
  call,
  title,
  onToggle,
  sharedMic,
  onHold,
  onMinimize,
  onRequestLeave,
  onEnd,
  endFailed,
  onLeave,
  onRetry,
  onResumeAudio,
}: Readonly<DialogProps>) {
  const { room, error } = call;
  const holdLabel = t(room?.held ? "workspaceCall.resume" : "workspaceCall.hold");
  const local = room?.participants.find((person) => person.local);
  const presenters = room?.participants.filter((person) => person.screen) ?? [];
  const canShare =
    room?.canShareScreen && typeof navigator.mediaDevices?.getDisplayMedia === "function";
  const [picking, setPicking] = useState(false);
  const invites = useWorkspaceCallInvites();
  const ringing =
    invites.ownerKey === call.ownerKey
      ? ringingInvites(invites).filter(
          (invite) =>
            invite.meetUuid === call.meetUuid &&
            !room?.participants.some((person) => person.userUuid === invite.inviteeUuid),
        )
      : [];
  const count = (room?.participants.length ?? 0) + ringing.length;
  const opener = useRef<HTMLElement | null>(null);
  const canRetry = error !== "ended" && error !== "access";
  return (
    <AppDialogShell
      open
      onOpenChange={(open) => {
        if (open) return;
        // Escape can reach the call while the nested picker is taking focus.
        if (picking) setPicking(false);
        else if (!room) onLeave();
        else if (onMinimize) onMinimize();
        else onRequestLeave?.();
      }}
      onOpenAutoFocus={() => {
        opener.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
      }}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        opener.current?.focus({ preventScroll: true });
      }}
      onEscapeKeyDown={(event) => event.stopPropagation()}
      contentClassName="workspace-call fixed inset-0 z-modal flex flex-col gap-3 bg-[#1b1b1d] p-3 text-white sm:gap-5 sm:p-5"
    >
      {onMinimize && <WorkspaceIncomingAlert />}
      <div className="relative flex shrink-0 flex-col items-center gap-1 px-20 text-center sm:gap-2">
        <Title className="max-w-full truncate text-lg font-medium sm:text-xl">{title}</Title>
        <div className="min-h-5 text-sm text-white/80 sm:text-base">
          {room?.reconnecting
            ? t("workspaceCall.reconnecting")
            : call.connectedAt != null && <CallDuration connectedAt={call.connectedAt} />}
        </div>
        <div className="absolute -top-1 right-0 flex">
          {room && onMinimize && (
            <button
              type="button"
              aria-label={t("call.minimize")}
              title={t("call.minimize")}
              className="flex size-10 cursor-pointer items-center justify-center rounded-lg hover:bg-white/10"
              onClick={onMinimize}
            >
              <span aria-hidden="true" className="mt-2 h-px w-4 bg-current" />
            </button>
          )}
          <button
            type="button"
            aria-label={t("call.closeCall")}
            data-icon-hover="custom"
            className="flex size-10 cursor-pointer items-center justify-center rounded-lg text-white hover:bg-white/10"
            onClick={onLeave}
          >
            <Icon name="close" size={18} className="text-current" />
          </button>
        </div>
      </div>
      <div className="workspace-call-stage" data-sharing={presenters.length > 0}>
        {presenters.length > 0 && (
          <SharedScreens presenters={presenters} ownerKey={call.ownerKey} />
        )}
        {room ? (
          <div className="workspace-call-tiles" data-layout={tileLayout(count)}>
            {room.participants.map((person) => (
              <ParticipantTile
                key={person.identity}
                ownerKey={call.ownerKey}
                person={person}
                solo={count === 1}
              />
            ))}
            {ringing.map((invite) => (
              <CallingTile key={invite.uuid} invite={invite} ownerKey={call.ownerKey} />
            ))}
          </div>
        ) : (
          <div
            role="status"
            className="m-auto flex max-w-md flex-col items-center gap-5 text-center text-base text-white/80"
          >
            {error ? (
              <>
                <p>{t(`workspaceCall.${error}`)}</p>
                {canRetry && <Button onClick={onRetry}>{t("app.retry")}</Button>}
              </>
            ) : (
              <>
                <Spinner size="lg" variant="inherit" />
                {t("workspaceCall.connecting")}
              </>
            )}
          </div>
        )}
      </div>
      {room && !room.held && (room.unavailable.length > 0 || room.audioBlocked) && (
        <div
          className="flex flex-wrap items-center justify-center gap-2 text-center text-sm text-white/90"
          role="status"
        >
          {room.unavailable.map((media) => (
            <p key={media}>{t(MEDIA_ERROR[media])}</p>
          ))}
          {room.audioBlocked && (
            <Button onClick={onResumeAudio}>{t("workspaceCall.playAudio")}</Button>
          )}
        </div>
      )}
      <div className="flex shrink-0 flex-wrap items-center gap-1 sm:gap-2">
        {(["camera", "microphone", "screen"] as const).map((media) => {
          if (media === "screen" && !canShare && !local?.screen) return null;
          const enabled = Boolean(media === "camera" ? local?.video : local?.[media]);
          const sharing = media === "screen" && enabled;
          const hint = mediaAction(media, enabled, sharedMic);
          return (
            <AppTooltip
              key={media}
              content={onMinimize ? mediaHint(media, hint) : hint}
              closeOnClick
              align="start"
              side="top"
            >
              <button
                type="button"
                aria-label={hint}
                aria-pressed={enabled}
                disabled={!room || room.held === true || (!sharing && room.pending.includes(media))}
                data-icon-hover="custom"
                className={`${CONTROL_CLASS} ${sharing ? "bg-[#275988] hover:bg-[#316da5]" : "bg-[#383838] hover:bg-[#505050]"}`}
                onClick={(event) => onToggle(media, event.ctrlKey)}
              >
                <MediaIcon media={media} enabled={enabled} />
              </button>
            </AppTooltip>
          );
        })}
        {room && (
          <AppTooltip content={holdLabel} side="top" closeOnClick>
            <button
              type="button"
              aria-label={holdLabel}
              aria-pressed={!!room.held}
              data-icon-hover="custom"
              className={`${CONTROL_CLASS} ${room.held ? "bg-[#275988] hover:bg-[#316da5]" : "bg-[#383838] hover:bg-[#505050]"}`}
              onClick={onHold}
            >
              <HoldIcon held={!!room.held} />
            </button>
          </AppTooltip>
        )}
        {room && call.canInvite && (
          <AppTooltip content={t("workspaceCall.invitePeople")} side="top" closeOnClick>
            <button
              type="button"
              className={`${CONTROL_CLASS} bg-[#383838] hover:bg-[#505050]`}
              data-icon-hover="custom"
              aria-label={t("workspaceCall.invitePeople")}
              onClick={() => setPicking(true)}
            >
              <Icon name="person_add" size={27} className="text-current" />
            </button>
          </AppTooltip>
        )}
        <div className="ml-auto flex min-w-0 items-center gap-2">
          {room && onEnd && (
            <Button
              appearance="ghost"
              variant="danger"
              className="h-auto! text-[#ff8585]! max-sm:px-1! py-1 text-center max-sm:text-xs max-sm:leading-4"
              onClick={onEnd}
            >
              {t("workspaceCall.end")}
            </Button>
          )}
          <AppTooltip content={t("workspaceCall.leave")} side="top" closeOnClick>
            <button
              type="button"
              data-icon-hover="custom"
              className={`${CONTROL_CLASS} bg-call-red hover:brightness-110`}
              aria-label={t("workspaceCall.leave")}
              onClick={onLeave}
            >
              <Icon name="phone" size={26} className="rotate-[135deg] text-current" />
            </button>
          </AppTooltip>
        </div>
      </div>
      {endFailed && (
        <p role="alert" className="text-center text-sm text-[#ff8585]">
          {t("workspaceCall.endFailed")}
        </p>
      )}
      {picking && room && call.canInvite && (
        <CallInvitePicker call={call} ringing={ringing} onClose={() => setPicking(false)} />
      )}
    </AppDialogShell>
  );
}

function useBaseTitle(call: WorkspaceCallView | null) {
  const topic = useChatsCatalog((state) => {
    if (!call?.topicUuid) return undefined;
    return call.ownerKey === state.ownerKey ? state.topicsById[call.topicUuid] : undefined;
  });
  const stream = useChatsCatalog((state) => {
    if (!topic || !call) return undefined;
    return call.ownerKey === state.ownerKey ? state.streamsById[topic.streamUuid] : undefined;
  });
  const partner = useUserById(stream?.isPrivate ? stream.directUserUuid : null, call?.ownerKey);
  if (partner) return selectUserDisplayName(partner, t("call.callMessage"));
  if (topic?.isDefault && stream?.name.trim()) return stream.name;
  if (call?.title?.trim()) return call.title;
  return topic?.name.trim() ? topic.name : t("call.callMessage");
}

function callTime(createdAt: string) {
  return new Date(createdAt).toLocaleTimeString(undefined, { hour12: false });
}

function useCallTitle(call: WorkspaceCallView | null) {
  const title = useBaseTitle(call);
  const duplicate = useWorkspaceCall(
    (state) =>
      call != null &&
      [...state.background, state.call].some(
        (item) => item?.topicUuid === call.topicUuid && item.meetUuid !== call.meetUuid,
      ),
  );
  return duplicate && call?.createdAt ? `${callTime(call.createdAt)} · ${title}` : title;
}

export function EncryptedCallPicker({
  meets,
  onRetry,
  onChoose,
  onClose,
}: Readonly<{
  meets: readonly WorkspaceMeet[] | null | undefined;
  onRetry: () => void;
  onChoose: (id?: string) => void;
  onClose: () => void;
}>) {
  return (
    <AppDialog
      open
      title={t("workspaceCall.stack")}
      description={t("workspaceCall.encryptedNotice")}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      scrollBody
    >
      <div className="flex flex-col gap-2">
        {meets === undefined && <p role="status">{t("app.loading")}</p>}
        {meets === null && (
          <>
            <p role="alert">{t("app.loadFailed")}</p>
            <Button onClick={onRetry}>{t("app.retry")}</Button>
          </>
        )}
        {meets?.map((meet) => (
          <Button variant="neutral" key={meet.uuid} onClick={() => onChoose(meet.uuid)}>
            {t("workspaceCall.joinAt", { time: callTime(meet.createdAt) })}
          </Button>
        ))}
        {meets != null && <Button onClick={() => onChoose()}>{t("workspaceCall.newCall")}</Button>}
      </div>
    </AppDialog>
  );
}

function hasSharedMicrophone(calls: readonly WorkspaceCallView[]) {
  return (
    calls.filter((item) =>
      item.room?.participants.some((person) => person.local && person.microphone),
    ).length > 1
  );
}

function MinimizedCall({
  call,
  mobile,
  sharedMic,
}: Readonly<{ call: WorkspaceCallView; mobile: boolean; sharedMic: boolean }>) {
  const title = useCallTitle(call);
  return (
    <WorkspaceCallIndicator
      call={call}
      title={title}
      mobile={mobile}
      held={call.room?.held}
      onHold={() => toggleWorkspaceCallHold(call.meetUuid)}
      onLeave={() => {
        if (call.meetUuid) closeWorkspaceCall(call.meetUuid);
      }}
      onRestore={() => {
        if (call.meetUuid) restoreWorkspaceCall(call.meetUuid);
      }}
      sharedMic={sharedMic}
      onToggle={(media, ctrlKey) => toggleWorkspaceCallMedia(media, call.meetUuid, ctrlKey)}
    />
  );
}

export function WorkspaceCallCards({ compact = false }: Readonly<{ compact?: boolean }>) {
  const { call, background, minimized } = useWorkspaceCall();
  if (!call || !minimized) return null;
  // Keep the controls under the pointer when the user switches rooms.
  const calls = [...background, call].sort((a, b) => (a.connectedAt ?? 0) - (b.connectedAt ?? 0));
  const sharedMic = hasSharedMicrophone(calls);
  // An unavailable link or loading screen can render without its usual sidebar.
  const compactClass = `shrink-0 order-last flex max-h-[34dvh] w-full max-w-md self-start px-3 py-2 md:group-has-[.workspace-call-sidebar]/call-layout:hidden ${isElectron() ? "" : "max-md:pointer-coarse:order-none"}`;
  return (
    <section
      aria-label={t("workspaceCall.stack")}
      className={`flex-col overflow-y-auto overscroll-contain ${compact ? compactClass : "workspace-call-sidebar hidden max-h-[45%] min-h-0 md:flex"}`}
    >
      {calls.map((item) => (
        <MinimizedCall key={item.meetUuid} call={item} mobile={compact} sharedMic={sharedMic} />
      ))}
    </section>
  );
}

export function WorkspaceCallSidebar() {
  return (
    <>
      <WorkspaceCallCards />
      <WorkspaceCallHistory />
      <CallLinksButton />
    </>
  );
}

export function WorkspaceCallHost() {
  const { call, minimized, background } = useWorkspaceCall();
  const title = useCallTitle(call);
  useLayoutEffect(() => closeAllWorkspaceCalls, []);
  useEffect(() => {
    function follow(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey ||
        !(event.target instanceof Element)
      )
        return;
      const link = event.target.closest<HTMLAnchorElement>("a[href]");
      if (link && !link.hasAttribute("download") && openWorkspaceCallLink(link.href)) {
        event.preventDefault();
      }
    }
    document.addEventListener("click", follow, true);
    return () => document.removeEventListener("click", follow, true);
  }, []);
  if (!call) return null;
  return (
    <>
      {[...background, call].flatMap((item) =>
        item.room && !item.room.held
          ? item.room.participants.flatMap((person) =>
              person.audio
                ? [<RemoteAudio key={`${item.meetUuid}:${person.identity}`} track={person.audio} />]
                : [],
            )
          : [],
      )}
      {!minimized && (
        <WorkspaceCallDialog
          key={call.meetUuid}
          call={call}
          title={title}
          sharedMic={hasSharedMicrophone([...background, call])}
          onToggle={(media, ctrlKey) => toggleWorkspaceCallMedia(media, call.meetUuid, ctrlKey)}
          onHold={() => toggleWorkspaceCallHold()}
          onMinimize={minimizeWorkspaceCall}
          onEnd={call.canEnd ? endWorkspaceLinkedCall : undefined}
          endFailed={call.endFailed}
          onLeave={() => closeWorkspaceCall(call.meetUuid)}
          onRetry={retryWorkspaceCall}
          onResumeAudio={resumeWorkspaceCallAudio}
        />
      )}
      {minimized && <WorkspaceCallCards compact />}
    </>
  );
}
