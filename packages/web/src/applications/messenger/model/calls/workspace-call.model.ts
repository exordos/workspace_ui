import { create } from "zustand";
import { buildWorkspaceRequestOptions } from "~/entities/workspace-auth/workspace-auth.lib";
import {
  useWorkspaceAuthStore,
  workspaceAuthLoginId,
  type WorkspaceAuthSession,
} from "~/entities/workspace-auth/workspace-auth.model";
import { t } from "~/i18n/i18n";
import {
  isWorkspaceRuntimeRequestInvalidated,
  workspaceRuntimeOwnerKey,
} from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceRuntimeContext } from "~/platform/sessions/workspace-runtime.types";
import { MessengerApiError } from "~/shared/api/messenger-client";
import {
  createMeet,
  listTopicMeets,
  getMeet,
  joinMeet,
  leaveMeet,
  previewCallLink,
} from "~/shared/api/workspace-calls.api";
import type { WorkspaceClientOptions } from "~/shared/api/workspace-client";
import { appendBufferedLog } from "~/shared/lib/logger";
import { toast } from "~/shared/lib/toast/toast";
import { workspaceCallLinkId } from "~/shared/lib/workspace-call-link.lib";
import { isWorkspaceUuid } from "~/shared/lib/workspace-reference-urn.lib";
import { ensureChatDeviceIdentity } from "../crypto/chat-crypto-resources.lib";
import type { connectCallLink as linkConnector } from "./call-link.model";
import type { CallMedia, CallRoomState, WorkspaceCallRoom } from "./workspace-call-room.lib";

interface CallRequest {
  readonly topicUuid: string | null;
  readonly meetUuid?: string;
  readonly inviteUuid?: string;
  readonly title?: string;
}

export type CallError = "ended" | "access" | "unavailable" | "disconnected" | "failed";

export interface WorkspaceCallView extends CallRequest {
  ownerKey: string;
  canInvite?: boolean;
  canEnd?: boolean;
  endFailed?: boolean;
  error?: CallError;
  room?: CallRoomState;
  connectedAt?: number;
  createdAt?: string;
}

export const useWorkspaceCall = create<{
  call: WorkspaceCallView | null;
  background: readonly WorkspaceCallView[];
  minimized: boolean;
}>(() => ({ call: null, background: [], minimized: false }));

const getRuntime = () => useWorkspaceAuthStore.getState().getCurrentRuntimeContext();

function checkCurrent(runtime: WorkspaceRuntimeContext, signal?: AbortSignal) {
  if (isWorkspaceRuntimeRequestInvalidated(runtime, getRuntime, signal)) {
    throw new DOMException("Call canceled", "AbortError");
  }
}

export function callOptions(runtime: WorkspaceRuntimeContext, signal?: AbortSignal) {
  return guardedCallOptions(runtime, signal, () => checkCurrent(runtime, signal));
}

function guardedCallOptions(
  runtime: WorkspaceRuntimeContext,
  signal: AbortSignal | undefined,
  validate: () => void,
) {
  validate();
  return buildWorkspaceRequestOptions(
    runtime,
    {
      fetchImpl: (url, init) => {
        // Session refresh can yield to logout, account switch or explicit cancellation.
        validate();
        return fetch(url, { ...init, cache: "no-store" });
      },
    },
    signal,
  );
}

export async function readWorkspaceMeet(
  runtime: WorkspaceRuntimeContext,
  meetUuid: string,
  signal?: AbortSignal,
) {
  const meet = await getMeet(callOptions(runtime, signal), meetUuid);
  checkCurrent(runtime, signal);
  return meet;
}

export async function readTopicMeets(
  runtime: WorkspaceRuntimeContext,
  topicUuid: string,
  signal?: AbortSignal,
) {
  const meet = await listTopicMeets(callOptions(runtime, signal), topicUuid);
  checkCurrent(runtime, signal);
  return meet;
}

function callError(error: unknown): CallError {
  if (error instanceof MessengerApiError) {
    if (error.status === 404) return "ended";
    if (error.status === 403 || error.status === 401) return "access";
    if (error.status === 503) return "unavailable";
  }
  return "failed";
}

async function resolveMeet(
  options: WorkspaceClientOptions,
  { topicUuid, meetUuid, inviteUuid }: CallRequest,
  createUuid: string,
) {
  // An invitation grants access to the exact meeting, never to its topic or metadata.
  if (inviteUuid || topicUuid === null) {
    return inviteUuid && meetUuid && topicUuid === null
      ? { uuid: meetUuid, createdAt: undefined }
      : null;
  }
  if (meetUuid != null) {
    const meet = await getMeet(options, meetUuid);
    return meet?.topicUuid === topicUuid ? meet : null;
  }
  try {
    return await createMeet(options, topicUuid, createUuid);
  } catch (error) {
    if (!(error instanceof MessengerApiError && error.status === 409)) throw error;
    // A previous POST may have succeeded even if its response was lost.
    const existing = await getMeet(options, createUuid);
    return existing?.topicUuid === topicUuid ? existing : null;
  }
}

// Controllers own credentials and media. The store exposes only room views.
const sessions = new Map<string, ReturnType<typeof createSession>>();
const pendingGrants = new Map<string, Promise<unknown>>();

function createSession(
  initialLogin: WorkspaceAuthSession,
  request: CallRequest,
  initialId: string,
  startMicrophone: boolean,
  linkId?: string,
) {
  let id = initialId;
  let linked: ReturnType<typeof linkConnector> | undefined;
  const controller = new AbortController();
  const { signal } = controller;
  const ownerKey = workspaceRuntimeOwnerKey(initialLogin);
  const loginId = workspaceAuthLoginId(initialLogin);
  const { sessionSelectionGeneration } = useWorkspaceAuthStore.getState();
  let login = initialLogin;
  let canInvite = request.topicUuid !== null;
  let createdAt: string | undefined;
  let selected = request;
  let joinedDevice: { id: string; etag: string } | undefined;
  let room: WorkspaceCallRoom | undefined;
  let connectedAt: number | undefined;
  let visibilityRetry: number | undefined;

  // A call belongs to the selected login, across credential rotations.
  function current(selectedLogin = useWorkspaceAuthStore.getState().getCurrentSession()) {
    const auth = useWorkspaceAuthStore.getState();
    return (
      !signal.aborted &&
      !auth.runtimeSuspended &&
      auth.sessionSelectionGeneration === sessionSelectionGeneration &&
      selectedLogin != null &&
      workspaceRuntimeOwnerKey(selectedLogin) === ownerKey &&
      workspaceAuthLoginId(selectedLogin) === loginId
    );
  }

  function show(view: Partial<WorkspaceCallView>) {
    if (!current()) return;
    const previousId = id;
    if (view.meetUuid && view.meetUuid !== id) {
      // The public admission resolves a reusable link to a concrete meeting.
      const session = sessions.get(id);
      if (!session) return;
      sessions.delete(id);
      id = view.meetUuid;
      sessions.set(id, session);
    }
    const next = { ...selected, meetUuid: id, createdAt, ownerKey, canInvite, ...view };
    useWorkspaceCall.setState(({ call, background, minimized }) => {
      if (call?.meetUuid === previousId) {
        return { call: next, minimized: view.room != null && minimized };
      }
      return { background: background.map((item) => (item.meetUuid === previousId ? next : item)) };
    });
  }

  function fail(error: CallError) {
    appendBufferedLog("info", "workspace-call", "Call failed", { reason: error });
    window.clearTimeout(visibilityRetry);
    room?.close();
    room = undefined;
    // A disconnected room may already have been replaced by another client.
    if (error === "disconnected") joinedDevice = undefined;
    else releaseGrant();
    connectedAt = undefined;
    if (useWorkspaceCall.getState().call?.meetUuid !== id) {
      // Losing a background room must never replace the foreground conversation.
      close("background-failure");
      return;
    }
    show({ error });
  }

  function onPageHide() {
    close("pagehide");
  }

  function close(
    reason:
      | "leave"
      | "session"
      | "pagehide"
      | "unmount"
      | "link-closed"
      | "background-failure"
      | "cancel",
  ) {
    if (signal.aborted) return;
    if (reason !== "link-closed")
      appendBufferedLog("info", "workspace-call", "Call closed", {
        reason,
        linked: Boolean(linkId),
      });
    controller.abort();
    window.clearTimeout(visibilityRetry);
    unsubscribe();
    linked?.close();
    window.removeEventListener("pagehide", onPageHide);
    room?.close();
    room = undefined;
    sessions.delete(id);
    useWorkspaceCall.setState(({ call, background }) => {
      if (call?.meetUuid !== id) {
        return { background: background.filter((item) => item.meetUuid !== id) };
      }
      return {
        call: background.at(-1) ?? null,
        background: background.slice(0, -1),
        minimized: background.length > 0,
      };
    });
    releaseGrant();
  }

  function releaseGrant() {
    const { meetUuid } = selected;
    if (!meetUuid || !joinedDevice) return;
    const { id: deviceId, etag } = joinedDevice;
    joinedDevice = undefined;
    // Use this login's captured credentials, never a new account's refresh.
    const options = buildWorkspaceRequestOptions(login, undefined, AbortSignal.timeout(6000));
    const key = meetUuid + ":" + deviceId;
    const done = leaveMeet(options, meetUuid, deviceId, etag)
      .catch(() => undefined)
      .finally(() => {
        if (pendingGrants.get(key) === done) pendingGrants.delete(key);
      });
    pendingGrants.set(key, done);
  }

  let linkOwner: WorkspaceAuthSession | undefined;
  const unsubscribe = useWorkspaceAuthStore.subscribe((state) => {
    const selectedLogin = state.getCurrentSession();
    if (!selectedLogin || !current(selectedLogin)) return close("session");
    // A refresh rotates the credentials used for leave, not the room or its grant.
    login = selectedLogin;
    if (linkOwner) {
      const owner = state.getRuntimeContextForOwner(linkOwner);
      if (!owner || workspaceAuthLoginId(owner) !== workspaceAuthLoginId(linkOwner))
        close("session");
    }
  });
  window.addEventListener("pagehide", onPageHide);

  async function checkInviteAccess(joinedRoom: WorkspaceCallRoom, delay = 1000) {
    if (!current() || joinedRoom !== room) return;
    try {
      // A guest gets a definitive 404 (null). Only retry a failed lookup.
      const runtime = getRuntime();
      if (!runtime) return;
      const visible = await readWorkspaceMeet(
        runtime,
        id,
        AbortSignal.any([signal, AbortSignal.timeout(8000)]),
      );
      if (!visible || !current() || joinedRoom !== room) return;
      canInvite = true;
      useWorkspaceCall.setState(({ call, background }) => ({
        call: call?.meetUuid === id ? { ...call, canInvite } : call,
        background: background.map((item) =>
          item.meetUuid === id ? { ...item, canInvite } : item,
        ),
      }));
    } catch (error) {
      if (!current() || joinedRoom !== room) return;
      if (
        error instanceof MessengerApiError &&
        error.status >= 400 &&
        error.status < 500 &&
        error.status !== 408 &&
        error.status !== 429
      )
        return;
      visibilityRetry = window.setTimeout(
        () => void checkInviteAccess(joinedRoom, Math.min(delay * 2, 30000)),
        delay,
      );
    }
  }

  async function startLink(targetId: string) {
    const { connectCallLink, findCallLinkSession, linkOptions } = await import("./call-link.model");
    if (!current()) return close("session");
    const { projectId } = await previewCallLink(
      targetId,
      linkOptions(login, AbortSignal.any([signal, AbortSignal.timeout(15000)])),
    );
    if (!current()) return;
    linkOwner = findCallLinkSession(useWorkspaceAuthStore.getState().sessions, login, projectId);
    if (!linkOwner) return fail("access");
    linked = connectCallLink(targetId, linkOwner, undefined, show, (status) => {
      linked = undefined;
      if (status === "failed") fail("failed");
      else close("link-closed");
    });
  }

  async function start() {
    if (!current()) return;
    show({});
    try {
      if (linkId) {
        await startLink(linkId);
        return;
      }
      const timeout = AbortSignal.any([signal, AbortSignal.timeout(30000)]);
      const options = guardedCallOptions(login, timeout, () => {
        timeout.throwIfAborted();
        if (!current()) throw new DOMException("Call canceled", "AbortError");
      });
      const meet = await resolveMeet(options, selected, id);
      if (!current()) return;
      if (!meet) {
        fail("ended");
        return;
      }
      // A retry after an RTC or join failure may only open this existing meet.
      selected = { ...selected, meetUuid: meet.uuid };
      createdAt = meet.createdAt;
      const { deviceId } = await ensureChatDeviceIdentity(login, current);
      if (!isWorkspaceUuid(deviceId) || deviceId[14] !== "4")
        throw new TypeError("Invalid call device");
      const { createWorkspaceCallRoom } = await import("./workspace-call-room.lib");
      const key = meet.uuid + ":" + deviceId;
      while (pendingGrants.has(key)) {
        await pendingGrants.get(key)?.catch(() => undefined);
      }
      if (!current()) return;
      // The fetch wrapper still checks cancellation before dispatch and retry.
      // After dispatch, keep the reply alive to release its exact grant on close.
      const admission = joinMeet(
        { ...options, signal: AbortSignal.timeout(15000) },
        meet.uuid,
        deviceId,
        selected.inviteUuid,
      );
      pendingGrants.set(key, admission);
      let access;
      try {
        access = await admission;
        joinedDevice = { id: deviceId, etag: access.etag };
        if (!current()) return releaseGrant();
      } finally {
        if (pendingGrants.get(key) === admission) pendingGrants.delete(key);
      }
      room = createWorkspaceCallRoom(
        (state) => {
          connectedAt ??= Date.now();
          show({ room: state, connectedAt });
        },
        // A replacement connection on the same device must not receive our leave.
        () => fail("disconnected"),
      );
      await room.connect(
        access.url,
        access.token,
        login.userUuid + ":" + deviceId,
        startMicrophone,
      );
      if (selected.inviteUuid && room) void checkInviteAccess(room);
    } catch (error) {
      if (current()) fail(callError(error));
    }
  }

  return {
    close,
    start,
    linkId,
    end: () => linked?.end(),
    getRoom: () => linked?.room ?? room,
    resumeAudio: () => (linked?.room ?? room)?.resumeAudio(),
  };
}

function selectedSession() {
  const { call } = useWorkspaceCall.getState();
  return call?.meetUuid ? sessions.get(call.meetUuid) : undefined;
}

function selectCall(next: WorkspaceCallView, minimized: boolean) {
  // Never show the next conversation to the previous room, even if a picker is still open.
  selectedSession()?.getRoom()?.stop("screen");
  useWorkspaceCall.setState(({ call, background }) => ({
    call: next,
    minimized,
    background: [
      ...background.filter((item) => item.meetUuid !== next.meetUuid),
      ...(call ? [call] : []),
    ],
  }));
}

export function openWorkspaceCall(
  runtime: WorkspaceRuntimeContext,
  request: CallRequest,
  linkId?: string,
): "busy" | undefined {
  if (isWorkspaceRuntimeRequestInvalidated(runtime, getRuntime)) return;
  if (linkId) {
    for (const [id, session] of sessions) {
      if (session.linkId === linkId) return restoreWorkspaceCall(id);
    }
  }
  const id = request.meetUuid ?? crypto.randomUUID();
  const previous = useWorkspaceCall.getState().call;
  // A failed attempt retains its original invite. Rejoin with the selected one.
  if (request.inviteUuid && previous?.error && previous.meetUuid === id) closeWorkspaceCall();
  if (sessions.has(id)) return restoreWorkspaceCall(id);
  const { call } = useWorkspaceCall.getState();
  if (call && !call.room) return "busy";
  const login = useWorkspaceAuthStore.getState().getCurrentSession();
  if (!login) return;
  const session = createSession(login, request, id, !call, linkId);
  sessions.set(id, session);
  selectCall({ ...request, meetUuid: id, ownerKey: workspaceRuntimeOwnerKey(runtime) }, false);
  void session.start();
}

export function openWorkspaceCallLink(href: string): boolean {
  const runtime = getRuntime();
  if (!runtime) return false;
  const linkId = workspaceCallLinkId(href, runtime.organizationOrigin);
  if (!linkId) return false;
  if (openWorkspaceCall(runtime, { topicUuid: null }, linkId) === "busy") {
    toast.info(t("workspaceCall.incomingBusy"), {
      deduplicate: false,
      action: {
        label: t("app.retry"),
        onSelect: () => {
          if (!isWorkspaceRuntimeRequestInvalidated(runtime, getRuntime))
            openWorkspaceCallLink(href);
        },
      },
    });
  }
  return true;
}

export function endWorkspaceLinkedCall() {
  void selectedSession()?.end();
}

export function minimizeWorkspaceCall() {
  if (useWorkspaceCall.getState().call?.room) useWorkspaceCall.setState({ minimized: true });
}

export function restoreWorkspaceCall(id: string): "busy" | undefined {
  const { call, background, minimized } = useWorkspaceCall.getState();
  if (call?.meetUuid === id) {
    if (minimized) useWorkspaceCall.setState({ minimized: false });
    return;
  }
  const next = background.find((item) => item.meetUuid === id);
  if (!next) return;
  if (!call?.room) return "busy";
  selectCall(next, false);
}

export function cancelPendingWorkspaceCall() {
  const { call } = useWorkspaceCall.getState();
  // Only a topic-initiated join belongs to the conversation being unmounted.
  if (call?.topicUuid && !call.room && !call.error) selectedSession()?.close("cancel");
}

export function retryWorkspaceCall() {
  if (useWorkspaceCall.getState().call?.error) void selectedSession()?.start();
}

export function closeWorkspaceCall(id = useWorkspaceCall.getState().call?.meetUuid) {
  if (id) sessions.get(id)?.close("leave");
}

export function closeAllWorkspaceCalls() {
  for (const session of sessions.values()) session.close("unmount");
}

export function toggleWorkspaceCallHold(id = useWorkspaceCall.getState().call?.meetUuid) {
  if (!id) return;
  sessions.get(id)?.getRoom()?.toggleHold();
}

export function toggleWorkspaceCallMedia(
  media: CallMedia,
  id = useWorkspaceCall.getState().call?.meetUuid,
  ctrlKey = false,
) {
  if (!id) return;
  const room = sessions.get(id)?.getRoom();
  if (!room || room.held) return;
  if (media === "screen") {
    if (id === useWorkspaceCall.getState().call?.meetUuid) void room.toggle(media);
    return;
  }
  if (room.pending(media)) return;
  const independent = media === "microphone" && ctrlKey;
  const others: WorkspaceCallRoom[] = [];
  let source: MediaStreamTrack | undefined;
  for (const session of sessions.values()) {
    const other = session.getRoom();
    if (!other || other === room) continue;
    const track = other.track(media);
    if (track && track.readyState !== "ended") source ??= track;
    others.push(other);
  }

  // Clone the current track before stopping the other senders and pending captures.
  // When several mics are live, a plain click keeps only the selected mic.
  if (independent || !source || !room.track(media)) void room.toggle(media, source);
  if (!independent) for (const other of others) other.stop(media);
}

export function resumeWorkspaceCallAudio() {
  void selectedSession()?.resumeAudio();
}
