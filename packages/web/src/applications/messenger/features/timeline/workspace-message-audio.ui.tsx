import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Link } from "react-router-dom";
import { HoldIcon } from "~/applications/messenger/features/calls/call-media.ui";
import { useSettingsStore } from "~/features/settings/settings.model";
import { t } from "~/i18n/i18n";
import AttachmentRetryIcon from "~/shared/assets/icons/attachment-retry.svg?react";
import { formatAttachmentSize } from "~/shared/lib/attachment-card-meta.lib";
import type { WorkspaceMessageFileReference } from "~/shared/lib/workspace-message-render/workspace-message-document.types";
import type { AttachmentDownloadState } from "~/shared/ui/attachment-card";
import { Icon } from "~/shared/ui/icon";
import { Spinner } from "~/shared/ui/loading";
import {
  isAudioSelection,
  useAudioPlayback,
  type AudioQueue,
} from "./workspace-audio-playback.hook";
import "./workspace-message-audio.css";

type Player = ReturnType<typeof useAudioPlayback>;
const Playback = createContext<Player | null>(null);

function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}

function downloadIcon(download?: AttachmentDownloadState) {
  if (download?.status === "downloading") return <Spinner size="sm" />;
  if (download?.status === "error") return <AttachmentRetryIcon className="size-5" aria-hidden />;
  const downloaded =
    download?.status === "downloaded" &&
    (download.nativeActions != null || download.showConfirmation);
  return <Icon name={downloaded ? "check" : "download"} size={22} />;
}

const playbackLabels = {
  paused: "attachmentCard.playAudio",
  loading: "attachmentCard.loadingAudio",
  playing: "attachmentCard.pauseAudio",
  error: "attachmentCard.retryAudio",
} as const;

function playbackIcon(status: keyof typeof playbackLabels) {
  if (status === "loading") return <Spinner size="sm" variant="inherit" />;
  if (status === "error") return <AttachmentRetryIcon className="size-5" aria-hidden />;
  return <HoldIcon small held={status !== "playing"} />;
}

function PlayButton({
  fileName,
  status,
  onClick,
  compact = false,
}: Readonly<{
  fileName: string;
  status: keyof typeof playbackLabels;
  onClick: () => void;
  compact?: boolean;
}>) {
  const action = t(playbackLabels[status], { fileName });
  const loading = status === "loading";
  return (
    <button
      type="button"
      data-icon-hover="custom"
      aria-label={action}
      title={action}
      aria-busy={loading}
      disabled={loading}
      className={`flex shrink-0 items-center justify-center rounded-lg hover:brightness-90 focus-visible:outline-2 focus-visible:outline-text-primary disabled:cursor-wait dark:hover:brightness-110 ${
        compact
          ? "h-[34px] w-[33px] bg-[#e7edf5] text-text-primary dark:bg-[#2e313a]"
          : "size-9 bg-black/5 text-text-primary dark:bg-white/10"
      }`}
      onClick={onClick}
    >
      {playbackIcon(status)}
    </button>
  );
}

function PlaybackIndicator({ status }: Readonly<{ status: keyof typeof playbackLabels }>) {
  const enabled = useSettingsStore((s) => s.audioPlayerAnimation);
  if (!enabled || status === "loading" || status === "error") return null;
  return (
    <span aria-hidden="true" data-audio-wave={status}>
      <span />
      <span />
      <span />
      <span />
      <span />
    </span>
  );
}

// Only the active card and the persistent player subscribe to the playback clock.
function AudioProgress({
  file,
  active,
  compact = false,
}: Readonly<{
  file: WorkspaceMessageFileReference;
  active: Player["track"];
  compact?: boolean;
}>) {
  const media = active?.status === "loading" ? undefined : active?.media;
  const subscribe = (notify: () => void) => {
    media?.addEventListener("timeupdate", notify);
    media?.addEventListener("durationchange", notify);
    return () => {
      media?.removeEventListener("timeupdate", notify);
      media?.removeEventListener("durationchange", notify);
    };
  };
  const position = useSyncExternalStore(
    subscribe,
    () => Math.floor((media?.currentTime ?? 0) * 10) / 10,
  );
  const duration = useSyncExternalStore(subscribe, () =>
    media != null && Number.isFinite(media.duration) ? media.duration : 0,
  );
  const progress = duration > 0 ? Math.min(position / duration, 1) * 100 : 0;
  const fileName = file.name ?? t("attachmentCard.unnamedFile");
  const elapsed = active?.status === "loading" ? t("attachmentCard.loadingAudio") : clock(position);
  const total =
    duration > 0 ? clock(duration) : file.sizeBytes != null && formatAttachmentSize(file.sizeBytes);
  if (active?.status === "error") {
    return (
      <span
        role={compact ? "status" : "alert"}
        className={
          compact
            ? "row-start-3 min-w-0 pl-2.5 text-xs leading-4 text-danger"
            : "text-xs text-danger"
        }
      >
        {t("attachmentCard.audioFailed")}
      </span>
    );
  }
  return (
    <>
      <input
        type="range"
        min={0}
        max={duration}
        step={0.1}
        value={position}
        disabled={!duration}
        aria-label={t("attachmentCard.seekAudio", { fileName })}
        aria-valuetext={clock(position)}
        className={`workspace-audio-seek min-w-0 cursor-pointer appearance-none bg-transparent bg-no-repeat focus-visible:outline-2 focus-visible:outline-current disabled:cursor-default ${
          compact
            ? "workspace-audio-seek--edge col-span-full row-start-1 h-full w-full bg-top"
            : "h-4 w-full bg-center"
        }`}
        style={{
          backgroundImage: `linear-gradient(to right, currentColor ${progress}%, color-mix(in srgb, currentColor 18%, transparent) ${progress}%)`,
          backgroundSize: "100% 2px",
        }}
        onChange={({ currentTarget }) => active?.seek(currentTarget.valueAsNumber)}
      />
      <span
        className={`flex min-w-0 items-center text-xs tabular-nums ${
          compact
            ? "row-start-3 h-[18px] flex-wrap content-start gap-x-1 overflow-hidden whitespace-nowrap pl-2.5 leading-[18px] [&>span:not([data-audio-wave])]:text-[#515b6a] dark:[&>span:not([data-audio-wave])]:text-[#b1b8c5]"
            : "text-text-primary/80 justify-between"
        }`}
      >
        {compact && active && <PlaybackIndicator status={active.status} />}
        <span className="shrink-0">{elapsed}</span>
        {(!compact || duration > 0) && (
          <span className="shrink-0">
            {compact && <span aria-hidden="true">/ </span>}
            {total}
          </span>
        )}
      </span>
    </>
  );
}

function AudioTitle({ fileName, route }: Readonly<{ fileName: string; route?: string }>) {
  const textRef = useRef<HTMLSpanElement>(null);
  const enabled = useSettingsStore((s) => s.audioPlayerAnimation);

  useLayoutEffect(() => {
    const text = textRef.current;
    const viewport = text?.parentElement;
    if (!enabled || !text || !viewport || typeof ResizeObserver === "undefined") return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let motion: Animation | undefined;
    function update() {
      motion?.cancel();
      if (reduced.matches || !text?.animate || !viewport) return;
      const overflow = text.offsetWidth - viewport.clientWidth;
      if (overflow <= 0) return;

      // Travel at about 24 px/s, with a short rest at each end before reversing.
      const duration = Math.max(1400, (overflow / 24) * 1000) + 1400;
      const rest = 700 / duration;
      const end = `translateX(-${overflow}px)`;
      motion = text.animate(
        [
          { transform: "translateX(0)" },
          { transform: "translateX(0)", offset: rest, easing: "cubic-bezier(.25,.1,.75,.9)" },
          { transform: end, offset: 1 - rest },
          { transform: end },
        ],
        { duration, direction: "alternate", iterations: Infinity },
      );
    }
    const observer = new ResizeObserver(update);
    observer.observe(viewport);
    observer.observe(text);
    reduced.addEventListener("change", update);
    return () => {
      motion?.cancel();
      observer.disconnect();
      reduced.removeEventListener("change", update);
    };
  }, [enabled, fileName, route]);

  const title = (
    <span ref={textRef} className="block w-max">
      {fileName}
    </span>
  );
  const style = "min-w-0 overflow-hidden whitespace-nowrap text-sm font-[550] leading-[22px]";
  return route == null ? (
    <span className={style} title={fileName}>
      {title}
    </span>
  ) : (
    <Link
      className={`${style} hover:underline`}
      to={route}
      title={`${t("attachmentCard.audioSource")}\n${fileName}`}
    >
      {title}
    </Link>
  );
}

const controlClass =
  "flex size-8 shrink-0 items-center justify-center rounded-full text-text-primary hover:bg-card-bg-active focus-visible:outline-2 focus-visible:outline-text-primary disabled:opacity-35";

export function WorkspaceAudioBar({ sidebar = false }: Readonly<{ sidebar?: boolean }>) {
  const player = useContext(Playback);
  if (!player) return null;
  const { track, previous, next } = player;
  if (track == null) return null;
  const { queue, file, status, route } = track;
  const fileName = file.name ?? t("attachmentCard.unnamedFile");
  const held = status === "paused";
  const control =
    "flex h-[34px] w-8 shrink-0 items-center justify-center rounded-lg text-text-primary enabled:hover:bg-black/5 focus-visible:outline-current disabled:opacity-30 dark:enabled:hover:bg-white/10";
  return (
    <section
      aria-label={t("attachmentCard.audioPlayer")}
      className={`grid h-16 w-full min-w-0 shrink-0 grid-cols-[minmax(0,1fr)_auto] grid-rows-[8px_22px_34px] items-center ${sidebar ? "" : "border-b border-border-subtle"} ${
        held
          ? "bg-[#dfedff] text-[#15558a] dark:bg-[#203952] dark:text-[#a9d8ff]"
          : "bg-sidebar-bg text-[#116b22] dark:text-[#57de79]"
      }`}
    >
      <div className="col-span-full row-start-2 flex min-w-0 items-center justify-between gap-1 pl-2.5 pr-2">
        <AudioTitle fileName={fileName} route={route} />
        <button
          type="button"
          className="flex h-[22px] w-8 shrink-0 items-center justify-center rounded-lg text-text-secondary hover:bg-black/5 dark:hover:bg-white/10"
          data-icon-hover="custom"
          aria-label={t("attachmentCard.closeAudio")}
          onClick={player.close}
        >
          <Icon name="close" size={10} />
        </button>
      </div>
      <AudioProgress file={file} active={track} compact />
      <div className="col-start-2 row-start-3 flex items-center pr-2">
        <button
          type="button"
          className="h-[34px] min-w-8 shrink-0 rounded-lg px-1 text-xs font-medium tabular-nums text-text-primary hover:bg-black/5 dark:hover:bg-white/10"
          aria-label={t("attachmentCard.speedAudio", { speed: player.speed })}
          onClick={player.changeSpeed}
        >
          {player.speed}×
        </button>
        {queue.files.length > 1 && (
          <button
            type="button"
            className={control}
            data-icon-hover="custom"
            disabled={!previous}
            aria-label={t("attachmentCard.previousAudio")}
            onClick={() => previous && void player.start(queue, previous)}
          >
            <Icon name="chevron-right" className="rotate-180" size={18} />
          </button>
        )}
        <PlayButton
          compact
          fileName={fileName}
          status={status}
          onClick={() => player.toggle(queue, file)}
        />
        {queue.files.length > 1 && (
          <button
            type="button"
            className={control}
            data-icon-hover="custom"
            disabled={!next}
            aria-label={t("attachmentCard.nextAudio")}
            onClick={player.advance}
          >
            <Icon name="chevron-right" size={18} />
          </button>
        )}
      </div>
    </section>
  );
}

export function WorkspaceAudioProvider({
  children,
  className,
  enabled = true,
}: Readonly<{ children: ReactNode; className?: string; enabled?: boolean }>) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const player = useAudioPlayback(enabled, audioRef);
  return (
    <Playback.Provider value={player}>
      <div className={className}>
        {/* eslint-disable-next-line jsx-a11y/media-has-caption -- Uploaded audio has no associated caption track. */}
        <audio ref={audioRef} data-workspace-audio preload="none" onEnded={player.advance} />

        {children}
      </div>
    </Playback.Provider>
  );
}

export function WorkspaceMessageAudio({
  reference,
  queue,
  downloadLabel,
  download,
}: Readonly<{
  reference: WorkspaceMessageFileReference;
  queue: AudioQueue;
  downloadLabel: string;
  download?: AttachmentDownloadState;
}>) {
  const player = useContext(Playback);
  const active = player && isAudioSelection(player.track, queue, reference) ? player.track : null;
  const nativeActions = download?.status === "downloaded" ? download.nativeActions : undefined;
  const fileName = reference.name ?? t("attachmentCard.unnamedFile");
  return (
    <span className="flex w-80 max-w-full items-center gap-3 p-1 text-text-primary">
      <PlayButton
        fileName={fileName}
        status={active?.status ?? "paused"}
        onClick={() => player?.toggle(queue, reference)}
      />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-sm font-medium" title={fileName}>
          {fileName}
        </span>
        <AudioProgress file={reference} active={active} />
      </span>
      <button
        type="button"
        data-icon-hover="custom"
        data-audio-download={nativeActions == null ? "" : undefined}
        onClick={nativeActions?.onOpen}
        aria-label={downloadLabel}
        title={downloadLabel}
        disabled={download?.status === "downloading"}
        className="flex size-8 shrink-0 items-center justify-center rounded-full text-text-primary hover:bg-bg focus-visible:outline-2 focus-visible:outline-text-primary"
      >
        {downloadIcon(download)}
      </button>
      {nativeActions && (
        <button
          type="button"
          className={controlClass}
          aria-label={`${t("downloads.reveal")} ${fileName}`}
          title={t("downloads.reveal")}
          onClick={nativeActions.onReveal}
        >
          <Icon name="folder_open" size={20} />
        </button>
      )}
    </span>
  );
}
