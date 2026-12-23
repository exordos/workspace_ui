import { buildWorkspaceRequestOptions } from "~/entities/workspace-auth/workspace-auth.lib";
import {
  useWorkspaceAuthStore,
  workspaceAuthLoginId,
  type WorkspaceAuthSession,
} from "~/entities/workspace-auth/workspace-auth.model";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import {
  anonymousCallOptions,
  endLinkedMeet,
  joinCallLink,
  leaveMeet,
} from "~/shared/api/workspace-calls.api";
import { appendBufferedLog } from "~/shared/lib/logger";
import { isWorkspaceUuid } from "~/shared/lib/workspace-reference-urn.lib";
import { ensureChatDeviceIdentity } from "../crypto/chat-crypto-resources.lib";
import { nextMemberJoinOrder } from "./call-link-admission.lib";
import { createWorkspaceCallRoom, type WorkspaceCallRoom } from "./workspace-call-room.lib";
import type { WorkspaceCallView } from "./workspace-call.model";

export interface GuestEntry {
  name: string;
  microphone: boolean;
  camera: boolean;
}

export type LinkStatus = "left" | "failed" | "closed";
export interface LinkView extends WorkspaceCallView {
  canEnd?: boolean;
  endFailed?: boolean;
}

export function findCallLinkSession(
  sessions: readonly WorkspaceAuthSession[],
  selected: WorkspaceAuthSession,
  projectId: string | null | undefined,
) {
  return sessions.find(
    (session) =>
      session.projectId === projectId &&
      session.userUuid === selected.userUuid &&
      session.organizationId === selected.organizationId &&
      session.organizationOrigin === selected.organizationOrigin,
  );
}

// A link may use a background project. Token refresh is allowed within the
// same login, but a delayed request must never use a replacement login.
export function linkOptions(session: WorkspaceAuthSession, signal?: AbortSignal) {
  function sameLogin() {
    const current = useWorkspaceAuthStore.getState().getRuntimeContextForOwner(session);
    return current && workspaceAuthLoginId(current) === workspaceAuthLoginId(session)
      ? current
      : null;
  }

  // Leave does not retry or refresh, so capture the latest token for this login.
  return buildWorkspaceRequestOptions(
    sameLogin() ?? session,
    {
      fetchImpl: (url, init) => {
        if (signal?.aborted || !sameLogin()) {
          throw new DOMException("Call canceled", "AbortError");
        }
        return fetch(url, {
          ...init,
          cache: "no-store",
          redirect: "error",
          referrerPolicy: "no-referrer",
        });
      },
    },
    signal,
  );
}

// Credentials and the admission tag live in this controller only. A stale
// grant always leaves by its own ETag, even if a newer request has finished.
export function connectCallLink(
  id: string,
  runtime: WorkspaceAuthSession | null,
  guest: GuestEntry | undefined,
  update: (view: LinkView) => void,
  finish: (status: LinkStatus) => void,
) {
  const abort = new AbortController();
  const current = () => !abort.signal.aborted;
  let room: WorkspaceCallRoom | undefined;
  let release: (() => Promise<void>) | undefined;
  let view: LinkView = {
    ownerKey: runtime ? workspaceRuntimeOwnerKey(runtime) : "guest",
    topicUuid: null,
  };
  const endRequest = { pending: false };

  function close(
    status?: LinkStatus,
    reason: LinkStatus | "pagehide" | "end" | "unmount" | undefined = status,
  ) {
    if (!current()) return;
    // The in-app host records its own dismissal reason when it disposes this controller.
    if (reason) appendBufferedLog("info", "workspace-call", "Call link closed", { reason });
    abort.abort();
    room?.close();
    // The server already closed or replaced this grant on a remote disconnect.
    if (release && status !== "closed") void release().catch(() => undefined);
    if (status) finish(status);
  }

  async function enter() {
    if (!isWorkspaceUuid(id) || Boolean(runtime) === Boolean(guest))
      throw new Error("Missing identity");
    const chat = runtime ? await ensureChatDeviceIdentity(runtime, current) : null;
    // Each guest entry owns a fresh device and an in-memory leave credential.
    const device = chat?.deviceId ?? crypto.randomUUID();
    if (!current()) return;
    const entry = guest ? { name: guest.name } : { order: await nextMemberJoinOrder() };
    if (!current()) return;
    const options = runtime
      ? linkOptions(runtime, abort.signal)
      : anonymousCallOptions(abort.signal);
    // Keep a dispatched join alive so cancellation can release the exact grant.
    const grant = await joinCallLink(
      { ...options, signal: AbortSignal.timeout(15000) },
      id,
      device,
      entry,
    );
    release = () => {
      const timeout = AbortSignal.timeout(6000);
      return leaveMeet(
        runtime ? linkOptions(runtime, timeout) : anonymousCallOptions(timeout, grant.guestToken),
        grant.meetUuid,
        device,
        grant.etag,
        "link",
      );
    };
    if (!current()) {
      await release();
      return;
    }
    view = { ...view, meetUuid: grant.meetUuid, canEnd: grant.canEnd };
    room = createWorkspaceCallRoom(
      (state) => {
        if (!current()) return;
        view = { ...view, room: state, connectedAt: view.connectedAt ?? Date.now() };
        update(view);
      },
      () => close("closed"),
    );
    await room.connect(grant.url, grant.token, grant.identity, guest?.microphone ?? false);
    if (current() && guest?.camera) await room.toggle("camera");
  }
  async function end() {
    if (!current() || !view.canEnd || !view.meetUuid || !runtime || endRequest.pending) return;
    endRequest.pending = true;
    try {
      await endLinkedMeet(linkOptions(runtime, abort.signal), view.meetUuid);
      release = undefined;
      close("closed", "end");
    } catch {
      if (current()) {
        // Only one end request can run, and the controller is still active.
        // eslint-disable-next-line require-atomic-updates
        endRequest.pending = false;
        view = { ...view, endFailed: true };
        update(view);
      }
    }
  }
  update(view);
  void enter().catch(() => close("failed"));
  return {
    close,
    end,
    get room() {
      return room;
    },
  };
}
