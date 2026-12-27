import { useId } from "react";
import type { CallMedia } from "~/applications/messenger/model/calls/workspace-call-room.lib";
import { t } from "~/i18n/i18n";
import { Icon } from "~/shared/ui/icon";
import "./call-media.css";

export function MediaCloseButton({
  label,
  onClick,
  className = "",
  mobile = false,
}: Readonly<{ label: string; onClick: () => void; className?: string; mobile?: boolean }>) {
  return (
    <button
      type="button"
      className={`workspace-media-close focus-visible:outline-none! flex w-8 shrink-0 cursor-pointer items-center justify-center text-[#f01826] dark:text-[#ff505b] focus-visible:[&_svg]:scale-125 ${mobile ? "h-10" : "h-[22px]"} ${className}`}
      data-icon-hover="custom"
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <Icon name="close" size={10} />
    </button>
  );
}

export function HoldIcon({ held, small }: Readonly<{ held: boolean; small?: boolean }>) {
  return (
    <svg
      aria-hidden="true"
      className={small ? "size-5 shrink-0" : "size-8"}
      viewBox="0 0 32 32"
      fill="none"
      stroke="currentColor"
      strokeWidth={small ? 1.65 : 1.45}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {held ? (
        <path d="M8 5.3q0-2 2-1l17 10.1q2 1.6 0 3.2L10 27.7q-2 1-2-1Z" />
      ) : (
        <>
          <rect x="7" y="5" width="6" height="22" rx="2" />
          <rect x="19" y="5" width="6" height="22" rx="2" />
        </>
      )}
    </svg>
  );
}

export function MediaIcon({
  media,
  enabled,
  small,
}: Readonly<{
  media: CallMedia;
  enabled: boolean;
  small?: boolean;
}>) {
  const maskId = useId();
  if (media === "screen") {
    return (
      <svg
        aria-hidden="true"
        className={small ? "size-5 shrink-0" : "size-8"}
        viewBox="0 0 32 32"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect x="2.5" y="4.5" width="27" height="19" rx="2.5" />
        <path d="M16 24v4m-6 0h12" />
        {enabled ? (
          <rect x="12" y="10" width="8" height="8" rx="1" fill="currentColor" />
        ) : (
          <path d="M16 19V9m-5 5 5-5 5 5" />
        )}
      </svg>
    );
  }
  return (
    <svg
      aria-hidden="true"
      className={small ? "size-5 shrink-0" : "size-8"}
      viewBox="0 0 32 32"
      fill="none"
      stroke="currentColor"
      strokeWidth={small ? 1.65 : 1.45}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {!enabled && (
        <mask id={maskId}>
          <rect width="32" height="32" fill="white" stroke="none" />
          <path d="M2 2 30 30" stroke="black" strokeWidth="5" />
        </mask>
      )}
      <g mask={enabled ? undefined : `url(#${maskId})`}>
        {media === "microphone" ? (
          <path d="M12 15V6a4 4 0 0 1 8 0v9a4 4 0 0 1-8 0ZM6.5 15a9.5 9.5 0 0 0 19 0M16 24.5V30" />
        ) : (
          <>
            <rect x="2.5" y="5.5" width="21" height="21" rx="2" />
            <path d="M23.5 14 29 9v14l-5.5-5Z" />
          </>
        )}
      </g>
      {!enabled && <path d="M2 2 30 30" />}
    </svg>
  );
}

// eslint-disable-next-line react-refresh/only-export-components -- Both call surfaces share the icon and its accessible action.
export function mediaAction(media: CallMedia, enabled: boolean, sharedMic = false) {
  if (media === "screen")
    return t(enabled ? "workspaceCall.stopSharing" : "workspaceCall.shareScreen");
  if (media === "camera")
    return t(enabled ? "workspaceCall.disableCamera" : "workspaceCall.enableCamera");
  if (enabled && sharedMic) return t("workspaceCall.onlyMic");
  return t(enabled ? "workspaceCall.mute" : "workspaceCall.unmute");
}

// eslint-disable-next-line react-refresh/only-export-components -- Keep the shortcut discoverable on both call surfaces.
export function mediaHint(media: CallMedia, action: string) {
  return media === "microphone" ? t("workspaceCall.micShortcut", { action }) : action;
}
