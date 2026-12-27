import { useId } from "react";
import type { CallMedia } from "~/applications/messenger/model/calls/workspace-call-room.lib";
import type { WorkspaceCallView } from "~/applications/messenger/model/calls/workspace-call.model";
import { WorkspaceAvatar } from "~/features/workspace-avatar/workspace-avatar.ui";
import { t } from "~/i18n/i18n";
import { useUserById } from "~/modules/users/users";
import { selectUserDisplayName } from "~/modules/users/users-selectors";
import { CallDuration } from "./call-duration.ui";
import { HoldIcon, MediaCloseButton, MediaIcon, mediaAction, mediaHint } from "./call-media.ui";

interface IndicatorProps {
  call: WorkspaceCallView;
  title: string;
  mobile: boolean;
  held?: boolean;
  onHold: () => void;
  onRestore: () => void;
  onLeave: () => void;
  sharedMic?: boolean;
  onToggle: (media: CallMedia, ctrlKey: boolean) => void;
}

function ParticipantAvatar({
  ownerKey,
  userUuid,
  name,
  index,
}: Readonly<{ ownerKey: string; userUuid: string; name?: string; index: number }>) {
  const user = useUserById(userUuid, ownerKey);
  const displayName = selectUserDisplayName(user, name?.trim() ?? "");
  if (!displayName && !user?.avatarUrl) return null;
  return (
    <WorkspaceAvatar
      avatarUrn={user?.avatarUrl}
      size="sm"
      className="size-[23px]! border-2! border-inherit! text-[11px]! text-[#242531]!"
      style={{ backgroundColor: ["#b4d2ff", "#edc7b4", "#c9b9fb"][index] }}
    >
      {displayName.slice(0, 1).toUpperCase()}
    </WorkspaceAvatar>
  );
}

function ParticipantStack({ call, held }: Readonly<{ call: WorkspaceCallView; held: boolean }>) {
  const users = new Map<string, string | undefined>();
  for (const { userUuid, name } of call.room?.participants ?? []) {
    if (userUuid && !users.has(userUuid)) users.set(userUuid, name);
    if (users.size === 3) break;
  }
  if (!users.size) return null;
  return (
    <span
      aria-hidden="true"
      className={`@min-[260px]:flex hidden flex-row-reverse -space-x-[7px] space-x-reverse ${
        held ? "border-[#dfedff] opacity-75 dark:border-[#203952]" : "border-sidebar-bg"
      }`}
    >
      {Array.from(users, ([userUuid, name], index) => (
        <ParticipantAvatar
          key={userUuid}
          index={index}
          ownerKey={call.ownerKey}
          userUuid={userUuid}
          name={name}
        />
      )).reverse()}
    </span>
  );
}

function SoundIcon({ held, mobile }: Readonly<{ held: boolean; mobile: boolean }>) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 32 32"
      className={mobile ? "@min-[346px]:block hidden size-3.5" : "size-[17px]"}
      fill="none"
      stroke="currentColor"
      strokeWidth={held ? 2 : 2.75}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path
        d={
          held
            ? "M3 13v6h6l7 6V7L9 13H3Zm19 0 7 7m0-7-7 7"
            : "M3 14v4m6-10v16m7-21v26m7-19v12m6-8v4"
        }
      />
    </svg>
  );
}

function MediaControls({
  call,
  held = false,
  mobile,
  onHold,
  onToggle,
  sharedMic,
}: Readonly<
  Pick<IndicatorProps, "call" | "held" | "mobile" | "onHold" | "onToggle" | "sharedMic">
>) {
  const { room } = call;
  const local = room?.participants.find((person) => person.local);
  const errorId = useId();
  const holdLabel = t(held ? "workspaceCall.resume" : "workspaceCall.hold");
  const control = `relative flex shrink-0 cursor-pointer items-center justify-center rounded-lg transition-colors focus-visible:-outline-offset-2 focus-visible:outline-current ${
    mobile ? "h-10 w-[33px] @min-[346px]:w-9" : "h-[34px] w-[33px] @min-[288px]:w-9"
  }`;
  return (
    <div className={mobile ? "mr-1 flex shrink-0" : "absolute bottom-1 right-2 flex gap-0.5"}>
      {local?.screen && (
        <button
          type="button"
          className={`${control} bg-[#15558a] text-white hover:brightness-110`}
          aria-label={t("workspaceCall.stopSharing")}
          title={t("workspaceCall.stopSharing")}
          data-icon-hover="custom"
          onClick={() => onToggle("screen", false)}
        >
          <MediaIcon media="screen" enabled small />
        </button>
      )}
      {(["microphone", "camera"] as const).map((media) => {
        const enabled = !held && Boolean(media === "camera" ? local?.video : local?.microphone);
        const pending = room?.pending.includes(media);
        const hint = mediaAction(media, enabled, sharedMic);
        const errorKey =
          media === "camera"
            ? "workspaceCall.cameraUnavailable"
            : "workspaceCall.microphoneUnavailable";
        const issue = !held && room?.unavailable.includes(media) ? t(errorKey) : undefined;
        return (
          <button
            key={media}
            type="button"
            aria-label={hint}
            aria-describedby={issue ? `${errorId}-${media}` : undefined}
            aria-pressed={enabled}
            aria-busy={pending}
            title={issue ?? mediaHint(media, hint)}
            disabled={held || !local || pending}
            data-icon-hover="custom"
            className={`${control} text-text-primary enabled:hover:bg-black/5 disabled:cursor-not-allowed disabled:text-[#727c89] aria-pressed:text-[#116b22] dark:enabled:hover:bg-white/10 dark:disabled:text-[#969da9] dark:aria-pressed:text-[#57de79]`}
            onClick={(event) => onToggle(media, event.ctrlKey)}
          >
            <MediaIcon media={media} enabled={enabled} small />
            {issue && (
              <>
                <span id={`${errorId}-${media}`} className="sr-only">
                  {issue}
                </span>
                <span
                  aria-hidden="true"
                  className="absolute right-0.5 top-0.5 size-3.5 rounded-full bg-[#ac2424] text-center text-xs font-bold leading-[14px] text-white"
                >
                  !
                </span>
              </>
            )}
          </button>
        );
      })}
      <button
        type="button"
        aria-label={holdLabel}
        aria-pressed={held}
        title={holdLabel}
        data-icon-hover="custom"
        className={`${control} hover:brightness-90 dark:hover:brightness-110 ${
          held
            ? "bg-[#15558a] text-[#dfedff] dark:bg-[#a9d8ff] dark:text-[#203952]"
            : "bg-[#e7edf5] text-text-primary dark:bg-[#2e313a]"
        }`}
        onClick={onHold}
      >
        <HoldIcon held={held} small />
      </button>
    </div>
  );
}

export function WorkspaceCallIndicator({
  call,
  title,
  mobile,
  held = false,
  onHold,
  onRestore,
  onLeave,
  onToggle,
  sharedMic,
}: Readonly<IndicatorProps>) {
  const durationId = useId();
  const statusId = useId();
  const label = t("workspaceCall.restore", { title });
  const sharing = call.room?.participants.some((person) => person.local && person.screen);
  const controlSpace = sharing
    ? "@min-[288px]:pr-[152px] pr-[140px]"
    : "@min-[288px]:pr-[114px] pr-[104px]";
  return (
    <div
      role="group"
      aria-label={title}
      aria-describedby={held ? statusId : undefined}
      className={`workspace-media-card @container relative flex w-full min-w-0 shrink-0 items-center overflow-hidden border-border-subtle ${
        mobile
          ? "h-[50px] border-x border-b first:rounded-t-xl first:border-t last:rounded-b-xl"
          : "h-16 border-t"
      } ${held ? "bg-[#dfedff] text-[#15558a] dark:bg-[#203952] dark:text-[#a9d8ff]" : "bg-sidebar-bg text-[#116b22] dark:text-[#57de79]"}`}
    >
      {held && (
        <span id={statusId} role="status" className="sr-only">
          {t("workspaceCall.onHold")}
        </span>
      )}
      <button
        type="button"
        aria-label={label}
        aria-describedby={call.connectedAt != null ? durationId : undefined}
        title={label}
        onClick={onRestore}
        data-icon-hover="custom"
        className={`flex h-full min-w-0 flex-1 cursor-pointer text-left transition-colors hover:bg-black/5 focus-visible:-outline-offset-2 focus-visible:outline-current dark:hover:bg-white/5 ${
          mobile
            ? "@min-[346px]:pl-[11px] @min-[346px]:pr-2.5 items-center gap-[5px] pl-[9px] pr-2 text-[13px]"
            : "@min-[288px]:pl-3 flex-col justify-center px-2.5 text-sm"
        }`}
      >
        <span className={`truncate font-[550] leading-[22px] ${mobile ? "flex-1" : "w-full pr-8"}`}>
          {title}
        </span>
        <span
          className={
            mobile
              ? "flex shrink-0 items-center gap-[3px] text-xs"
              : `flex h-[34px] w-full items-center gap-1.5 overflow-hidden text-sm ${controlSpace}`
          }
        >
          <SoundIcon held={held} mobile={mobile} />
          {call.connectedAt != null && (
            <span id={durationId} className="shrink-0 text-[#515b6a] dark:text-[#b1b8c5]">
              <CallDuration connectedAt={call.connectedAt} mobile />
            </span>
          )}
          {!mobile && !sharing && <ParticipantStack call={call} held={held} />}
        </span>
      </button>
      <MediaControls
        sharedMic={sharedMic}
        call={call}
        held={held}
        mobile={mobile}
        onHold={onHold}
        onToggle={onToggle}
      />
      <MediaCloseButton
        label={t("workspaceCall.leaveNamed", { title })}
        onClick={onLeave}
        mobile={mobile}
        className={mobile ? "mr-1" : "absolute right-2 top-[3px]"}
      />
    </div>
  );
}
