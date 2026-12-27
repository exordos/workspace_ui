import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { subscribeRealChatKeyChanges } from "~/applications/messenger/model/crypto/chat-crypto-resources.lib";
import {
  useWorkspaceAuthStore,
  type WorkspaceAuthState,
} from "~/entities/workspace-auth/workspace-auth.model";
import {
  captureWorkspaceRuntimeRequestContext,
  workspaceRuntimeOwnerKey,
} from "~/platform/sessions/workspace-runtime.lib";
import { subscribeWorkspaceFileResourceInvalidation } from "~/shared/lib/workspace-file-loader.lib";
import type { WorkspaceMessageFileReference } from "~/shared/lib/workspace-message-render/workspace-message-document.types";
import { workspaceMessengerMessageRoute } from "~/shared/lib/workspace-messenger-route.lib";
import type { LoadWorkspaceFilePreview } from "./messenger-workspace-message-file-preview.hook";

export interface AudioQueue {
  files: readonly WorkspaceMessageFileReference[];
  messageUuid?: string;
  keyUuid?: string;
  load: LoadWorkspaceFilePreview;
  ownerKey?: string | null;
}

interface Track {
  queue: AudioQueue;
  file: WorkspaceMessageFileReference;
  media: HTMLAudioElement;
  seek: (time: number) => void;
  route?: string;
  status: "loading" | "playing" | "paused" | "error";
}

export function isAudioSelection(
  track: Track | null,
  queue: AudioQueue,
  file: WorkspaceMessageFileReference,
): track is Track {
  return (
    track?.file.fileUuid === file.fileUuid &&
    track.queue.messageUuid === queue.messageUuid &&
    track.queue.keyUuid === queue.keyUuid
  );
}

const rates = [1, 1.25, 1.5, 2, 0.75];

function attachAudio(media: HTMLAudioElement, blob: Blob) {
  media.src = URL.createObjectURL(blob);
  media.playbackRate = media.defaultPlaybackRate;
}

// Refreshing credentials keeps the selected login. Switching away and back does not.
function playbackSession(state: WorkspaceAuthState) {
  return state.runtimeSuspended ? null : state.sessionSelectionGeneration;
}

export function useAudioPlayback(enabled: boolean, audioRef: RefObject<HTMLAudioElement | null>) {
  const session = useWorkspaceAuthStore(playbackSession);
  const request = useRef<AbortController | null>(null);
  const [track, setTrack] = useState<Track | null>(null);
  const [speed, setSpeed] = useState(1);

  const close = useCallback(() => {
    request.current?.abort();
    request.current = null;
    setTrack(null);
  }, []);

  useLayoutEffect(() => close, [close, enabled, session]);

  async function start(queue: AudioQueue, file: WorkspaceMessageFileReference) {
    const media = audioRef.current;
    const auth = useWorkspaceAuthStore.getState();
    if (!enabled || media == null || session == null || playbackSession(auth) !== session) return;
    const context = captureWorkspaceRuntimeRequestContext(auth.getCurrentRuntimeContext);
    if (context == null) return;
    const ownerKey = workspaceRuntimeOwnerKey(context);
    if (queue.ownerKey != null && queue.ownerKey !== ownerKey) return;

    // Claim playback before awaiting the bytes. A slower earlier selection must never take over.
    close();
    const controller = new AbortController();
    const { signal } = controller;
    request.current = controller;
    const route =
      queue.messageUuid == null
        ? undefined
        : workspaceMessengerMessageRoute({
            orgId: context.organizationId,
            projectId: context.projectId,
            messageUuid: queue.messageUuid,
          });
    const seek = (time: number) => {
      if (!signal.aborted) media.currentTime = time;
    };
    const selection = { queue, file, media, route, seek };
    const stale = () =>
      signal.aborted || playbackSession(useWorkspaceAuthStore.getState()) !== session;
    // A decode failure can also emit "pause". Keep the retry action until a new attempt.
    let failed = false;
    const update = (status: Track["status"]) => {
      if (failed || stale()) return;
      failed = status === "error";
      setTrack({ ...selection, status });
    };
    const unsubscribe = subscribeWorkspaceFileResourceInvalidation(ownerKey, file.fileUuid, close, {
      includeDeleted: true,
    });
    const unsubscribeKey =
      queue.keyUuid == null
        ? undefined
        : subscribeRealChatKeyChanges((change) => {
            if (
              change == null ||
              (change.ownerKey === ownerKey && change.keyUuid === queue.keyUuid)
            )
              close();
          });
    signal.addEventListener(
      "abort",
      () => {
        unsubscribe();
        unsubscribeKey?.();
        if (media.src) {
          media.pause();
          URL.revokeObjectURL(media.src);
          media.removeAttribute("src");
          media.load();
        }
      },
      { once: true },
    );
    update("loading");
    try {
      const blob = await queue.load(file, signal);
      if (stale()) return;
      attachAudio(media, blob);
      media.addEventListener("play", () => update("playing"), { signal });
      media.addEventListener("pause", () => update("paused"), { signal });
      media.addEventListener("error", () => update("error"), { signal });
      await media.play();
    } catch {
      update("error");
    }
  }

  function toggle(queue: AudioQueue, file: WorkspaceMessageFileReference) {
    if (!isAudioSelection(track, queue, file) || track.status === "error") {
      void start(queue, file);
    } else if (track.status === "playing") {
      track.media.pause();
    } else if (track.status === "paused") {
      const current = request.current;
      void track.media.play().catch(() => {
        if (current != null && !current.signal.aborted) setTrack({ ...track, status: "error" });
      });
    }
  }

  function changeSpeed() {
    const next = rates[(rates.indexOf(speed) + 1) % rates.length] ?? 1;
    setSpeed(next);
    if (audioRef.current != null) {
      audioRef.current.defaultPlaybackRate = next;
      audioRef.current.playbackRate = next;
    }
  }

  const index = track?.queue.files.indexOf(track.file) ?? -1;
  const previous = track?.queue.files[index - 1];
  const next = track?.queue.files[index + 1];
  function advance() {
    if (track != null && next != null) void start(track.queue, next);
    else close();
  }

  return { track, close, toggle, speed, changeSpeed, start, previous, next, advance };
}
