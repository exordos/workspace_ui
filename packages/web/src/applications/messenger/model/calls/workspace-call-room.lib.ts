import {
  createLocalAudioTrack,
  createLocalScreenTracks,
  createLocalVideoTrack,
  LocalAudioTrack,
  LocalVideoTrack,
  LogLevel,
  Room,
  RoomEvent,
  setLogLevel,
  Track,
} from "livekit-client";
import { isWorkspaceUuid } from "~/shared/lib/workspace-reference-urn.lib";
import type { LocalTrack, Participant } from "livekit-client";

export type CallMedia = "microphone" | "camera" | "screen";
export interface CallTrack {
  attach(element: HTMLMediaElement): void;
  detach(element: HTMLMediaElement): void;
}

// Keep SDK objects out of application state and reuse the same binding across speaker changes.
const bindings = new WeakMap<Track, CallTrack>();
function binding(track?: Track): CallTrack | undefined {
  if (!track) return undefined;
  const existing = bindings.get(track);
  if (existing) return existing;
  const value: CallTrack = {
    attach: (element) => track.attach(element),
    detach: (element) => track.detach(element),
  };
  bindings.set(track, value);
  return value;
}

export interface CallParticipant {
  identity: string;
  userUuid: string | null;
  name?: string;
  local: boolean;
  speaking: boolean;
  microphone: boolean;
  audio?: CallTrack;
  video?: CallTrack;
  screen?: CallTrack;
}

export interface CallRoomState {
  participants: CallParticipant[];
  held?: boolean;
  reconnecting: boolean;
  audioBlocked: boolean;
  canShareScreen?: boolean;
  pending: readonly CallMedia[];
  unavailable: readonly CallMedia[];
}

function readParticipant(participant: Participant, local: boolean): CallParticipant {
  const [userUuid, deviceUuid] = participant.identity.split(":");
  const mic = participant.getTrackPublication(Track.Source.Microphone);
  const camera = participant.getTrackPublication(Track.Source.Camera);
  const screen = local ? undefined : participant.getTrackPublication(Track.Source.ScreenShare);
  return {
    identity: participant.identity,
    name: participant.name,
    userUuid: isWorkspaceUuid(userUuid) && isWorkspaceUuid(deviceUuid) ? userUuid : null,
    local,
    speaking: participant.isSpeaking,
    microphone: participant.isMicrophoneEnabled,
    audio: local ? undefined : binding(mic?.track),
    video: participant.isCameraEnabled ? binding(camera?.track) : undefined,
    screen: screen && !screen.isMuted ? binding(screen.track) : undefined,
  };
}

export function createWorkspaceCallRoom(
  update: (state: CallRoomState) => void,
  disconnected: () => void,
) {
  // SDK diagnostics can contain participant identifiers and signaling details.
  setLogLevel(LogLevel.silent);
  const room = new Room({ disconnectOnPageLeave: false });
  let active = true;
  let connected = false;
  let reconnecting = false;
  let held = false;
  const captureGeneration: Record<CallMedia, number> = { microphone: 0, camera: 0, screen: 0 };
  const pending = new Set<CallMedia>();
  const unavailable = new Set<CallMedia>();
  const tracks = new Map<CallMedia, LocalTrack>();

  function canShareScreen() {
    const permissions = room.localParticipant.permissions;
    if (!permissions?.canPublish) return false;
    const sources = permissions.canPublishSources;
    return sources.length === 0 || sources.includes(Track.sourceToProto(Track.Source.ScreenShare));
  }

  function publish() {
    if (!active || !connected) return;
    const local = readParticipant(room.localParticipant, true);
    // The SDK's unpublish event can trail a synchronous capture stop.
    if (!tracks.has("microphone")) local.microphone = false;
    if (!tracks.has("camera")) local.video = undefined;
    // Let the user stop capture while publication is still in flight.
    local.screen = binding(tracks.get("screen"));
    update({
      participants: [
        local,
        ...Array.from(room.remoteParticipants.values(), (participant) =>
          readParticipant(participant, false),
        ),
      ],
      held,
      reconnecting,
      audioBlocked: !room.canPlaybackAudio,
      canShareScreen: canShareScreen(),
      pending: [...pending],
      unavailable: [...unavailable],
    });
  }

  function reconnect() {
    reconnecting = true;
    publish();
  }

  room
    .on(RoomEvent.ParticipantConnected, publish)
    .on(RoomEvent.ParticipantPermissionsChanged, publish)
    .on(RoomEvent.ParticipantDisconnected, publish)
    .on(RoomEvent.TrackSubscribed, publish)
    .on(RoomEvent.TrackUnsubscribed, publish)
    .on(RoomEvent.TrackUnpublished, publish)
    .on(RoomEvent.TrackMuted, publish)
    .on(RoomEvent.TrackUnmuted, publish)
    .on(RoomEvent.LocalTrackPublished, publish)
    .on(RoomEvent.LocalTrackUnpublished, (publication) => {
      for (const [media, track] of tracks) {
        if (track.sid !== publication.trackSid) continue;
        // LiveKit can temporarily unpublish a live screen during reconnection.
        if (media === "screen" && reconnecting && track.mediaStreamTrack.readyState === "live")
          continue;
        tracks.delete(media);
      }
      publish();
    })
    .on(RoomEvent.ActiveSpeakersChanged, publish)
    .on(RoomEvent.AudioPlaybackStatusChanged, publish)
    .on(RoomEvent.Reconnecting, reconnect)
    .on(RoomEvent.SignalReconnecting, reconnect)
    .on(RoomEvent.Reconnected, () => {
      reconnecting = false;
      publish();
    })
    .on(RoomEvent.Disconnected, () => {
      if (active && connected) disconnected();
    });

  function cloneTrack(media: "camera" | "microphone", source: MediaStreamTrack) {
    const track =
      media === "camera"
        ? new LocalVideoTrack(source.clone(), undefined, true)
        : new LocalAudioTrack(source.clone(), undefined, true);
    track.source = media === "camera" ? Track.Source.Camera : Track.Source.Microphone;
    return track;
  }

  async function captureScreen() {
    const [video] = await createLocalScreenTracks({
      audio: false,
      selfBrowserSurface: "exclude",
      systemAudio: "exclude",
    });
    if (!video) throw new Error("Missing screen video");
    return video;
  }

  function capture(media: CallMedia) {
    if (media === "screen") return captureScreen();
    return media === "camera" ? createLocalVideoTrack() : createLocalAudioTrack();
  }

  async function startTrack(media: CallMedia, generation: number, shared?: MediaStreamTrack) {
    // Clone devices synchronously before the other room releases them.
    const track = shared && media !== "screen" ? cloneTrack(media, shared) : await capture(media);
    if (!active || generation !== captureGeneration[media]) {
      track.stop();
      return;
    }
    tracks.set(media, track);
    if (media === "screen") publish();
    await room.localParticipant.publishTrack(track);
    // LiveKit handles the browser's stop button after publication. Also cover
    // a source that closed before the SDK attached its ended listener.
    const ended = media === "screen" && track.mediaStreamTrack.readyState === "ended";
    if (active && (generation !== captureGeneration[media] || ended)) {
      tracks.delete(media);
      await room.localParticipant.unpublishTrack(track);
    }
  }

  async function toggle(media: CallMedia, shared?: MediaStreamTrack) {
    if (!active || !connected || held) return;
    if (media === "screen" && !tracks.has(media) && !canShareScreen()) return;
    if (pending.has(media)) {
      if (media === "screen" && tracks.has(media)) stop(media);
      return;
    }
    const generation = captureGeneration[media];
    pending.add(media);
    unavailable.delete(media);
    publish();
    try {
      const current = tracks.get(media);
      if (current) {
        tracks.delete(media);
        current.stop();
        if (media === "screen") publish();
        await room.localParticipant.unpublishTrack(current);
      } else {
        await startTrack(media, generation, shared);
      }
    } catch (error) {
      const dismissed =
        media === "screen" &&
        !tracks.has(media) &&
        error instanceof DOMException &&
        (error.name === "AbortError" || error.name === "NotAllowedError");
      tracks.get(media)?.stop();
      tracks.delete(media);
      if (!dismissed && active && generation === captureGeneration[media]) unavailable.add(media);
    } finally {
      pending.delete(media);
      publish();
    }
  }

  // A transfer can supersede an earlier permission prompt or a publish in flight.
  // Invalidate only the selected source, leaving the other device alone.
  function stop(media: CallMedia) {
    captureGeneration[media]++;
    const track = tracks.get(media);
    if (!track) return;
    if (pending.has(media)) {
      tracks.delete(media);
      track.stop();
      publish();
    } else {
      void toggle(media);
    }
  }

  return {
    async connect(url: string, token: string, expectedIdentity: string, startMicrophone: boolean) {
      await room.connect(url, token);
      if (!active) return;
      // Each admission has its own identity so a late disconnect cannot evict a replacement.
      const identity = room.localParticipant.identity;
      const prefix = expectedIdentity + ":";
      if (
        identity !== expectedIdentity &&
        !(identity.startsWith(prefix) && isWorkspaceUuid(identity.slice(prefix.length)))
      ) {
        throw new Error("Unexpected call identity");
      }
      connected = true;
      if (startMicrophone) void toggle("microphone");
      else publish();
    },
    track: (media: CallMedia) => tracks.get(media)?.mediaStreamTrack,
    pending: (media: CallMedia) => pending.has(media),
    toggleHold() {
      if (held) {
        held = false;
        publish();
        return;
      }
      stop("microphone");
      stop("camera");
      stop("screen");
      held = true;
      publish();
    },
    stop,
    toggle,
    get held() {
      return held;
    },
    resumeAudio: () => room.startAudio().catch(publish),
    close() {
      if (!active) return;
      active = false;
      for (const track of tracks.values()) track.stop();
      tracks.clear();
      void room.dispose().catch(() => undefined);
    },
  };
}

export type WorkspaceCallRoom = ReturnType<typeof createWorkspaceCallRoom>;
