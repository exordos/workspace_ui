import { create } from "zustand";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { useJitsiCallStore } from "~/features/jitsi-call/jitsi-call.model";
import {
  isWorkspaceRuntimeRequestInvalidated,
  workspaceRuntimeOwnerKey,
} from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceRuntimeContext } from "~/platform/sessions/workspace-runtime.types";
import {
  cancelCallInvite,
  createCallInvite,
  declineCallInvite,
  listCallInvites,
  type WorkspaceCallInvite,
} from "~/shared/api/workspace-calls.api";
import { callOptions, openWorkspaceCall, useWorkspaceCall } from "./workspace-call.model";

interface InviteState {
  ownerKey: string | null;
  generation: number;
  items: readonly WorkspaceCallInvite[];
  checkedAt: number;
  loadFailed: boolean;
}

const empty: InviteState = {
  ownerKey: null,
  generation: -1,
  items: [],
  checkedAt: 0,
  loadFailed: false,
};
export const useWorkspaceCallInvites = create<InviteState>(() => empty);

const current = () => useWorkspaceAuthStore.getState().getCurrentRuntimeContext();

function sameOwner(state: InviteState, runtime: WorkspaceRuntimeContext) {
  return (
    state.ownerKey === workspaceRuntimeOwnerKey(runtime) &&
    state.generation === runtime.runtimeGeneration
  );
}

// Keep invitations in memory for the selected login only, including during account changes.
useWorkspaceAuthStore.subscribe(() => {
  const runtime = current();
  const state = useWorkspaceCallInvites.getState();
  if (state.ownerKey && (!runtime || !sameOwner(state, runtime))) {
    useWorkspaceCallInvites.setState(empty, true);
  }
});

function compareTimestamp(left: string, right: string) {
  const delta = Date.parse(left) - Date.parse(right);
  if (delta || left === right) return delta;
  // Date.parse drops sub-millisecond digits from Workspace timestamps.
  const fraction = (value: string) => Number(/\.\d{3}(\d+)/.exec(value)?.[1]?.padEnd(6, "0") ?? 0);
  return fraction(left) - fraction(right);
}

function canReplace(previous: WorkspaceCallInvite, next: WorkspaceCallInvite) {
  if (
    previous.meetUuid !== next.meetUuid ||
    previous.inviteeUuid !== next.inviteeUuid ||
    previous.inviterUuid !== next.inviterUuid ||
    (previous.status !== "ringing" && next.status === "ringing")
  )
    return false;
  const delta = compareTimestamp(next.updatedAt, previous.updatedAt);
  if (delta !== 0) return delta > 0;
  // A meeting can close without modifying its existing invitation records.
  return (
    (previous.status === "ringing" && next.status !== "ringing") ||
    (previous.status === next.status && previous.canJoin && !next.canJoin)
  );
}

function activeMeetUuids() {
  const { call, background } = useWorkspaceCall.getState();
  return new Set(
    [...background, call].flatMap((room) => (room?.room && room.meetUuid ? [room.meetUuid] : [])),
  );
}

function merge(
  runtime: WorkspaceRuntimeContext,
  items: readonly WorkspaceCallInvite[],
  refreshed = false,
) {
  if (isWorkspaceRuntimeRequestInvalidated(runtime, current)) return;
  const active = activeMeetUuids();
  useWorkspaceCallInvites.setState((state) => {
    const base = sameOwner(state, runtime) ? state : empty;
    const merged = new Map(base.items.map((item) => [item.uuid, item]));
    let changed = false;
    for (const item of items) {
      if (
        item.projectId !== runtime.projectId ||
        (item.inviterUuid !== runtime.userUuid &&
          item.inviteeUuid !== runtime.userUuid &&
          !active.has(item.meetUuid))
      )
        continue;
      const previous = merged.get(item.uuid);
      if (previous && !canReplace(previous, item)) continue;
      merged.set(item.uuid, item);
      changed = true;
    }
    if (!changed && !refreshed) return state;
    return {
      ownerKey: workspaceRuntimeOwnerKey(runtime),
      generation: runtime.runtimeGeneration,
      checkedAt: Date.now(),
      items: changed
        ? [...merged.values()].sort((a, b) => compareTimestamp(b.createdAt, a.createdAt))
        : base.items,
      loadFailed: !refreshed && base.loadFailed,
    };
  });
}

export function applyWorkspaceCallInvite(
  runtime: WorkspaceRuntimeContext,
  invite: WorkspaceCallInvite,
) {
  merge(runtime, [invite]);
}

let issuedHistory = 0;
let appliedHistory = 0;

export async function refreshWorkspaceCallInvites(runtime: WorkspaceRuntimeContext) {
  const requestId = ++issuedHistory;
  try {
    const invites = await listCallInvites(callOptions(runtime, AbortSignal.timeout(12000)), {
      inviteeUuid: runtime.userUuid,
    });
    if (requestId < appliedHistory || isWorkspaceRuntimeRequestInvalidated(runtime, current))
      return;
    appliedHistory = requestId;
    merge(runtime, invites, true);
  } catch {
    if (requestId > appliedHistory && !isWorkspaceRuntimeRequestInvalidated(runtime, current)) {
      appliedHistory = requestId;
      useWorkspaceCallInvites.setState((state) => ({
        ...(sameOwner(state, runtime) ? state : empty),
        ownerKey: workspaceRuntimeOwnerKey(runtime),
        generation: runtime.runtimeGeneration,
        loadFailed: true,
      }));
    }
  }
}

export function startCallInviteSync(runtime: WorkspaceRuntimeContext) {
  let issuedPoll = 0;
  let appliedPoll = 0;

  async function refreshRinging() {
    const pollId = ++issuedPoll;
    const before = ringingInvites(useWorkspaceCallInvites.getState());
    try {
      const invites = await listCallInvites(callOptions(runtime, AbortSignal.timeout(10000)), {
        status: "ringing",
      });
      // Slow polls can overlap. Only a newer successful snapshot supersedes this one.
      if (pollId <= appliedPoll || isWorkspaceRuntimeRequestInvalidated(runtime, current)) return;
      appliedPoll = pollId;
      // Other participants receive only ringing records, not terminal events.
      // Keep an invite that changed locally while this particular list was in flight.
      const active = new Set(invites.map((invite) => invite.uuid));
      const removed = new Set(
        before.filter(
          (invite) => invite.inviteeUuid !== runtime.userUuid && !active.has(invite.uuid),
        ),
      );
      if (removed.size)
        useWorkspaceCallInvites.setState(({ items }) => ({
          items: items.filter((invite) => !removed.has(invite)),
        }));
      merge(runtime, invites);
    } catch {
      // The local expiry remains authoritative for stopping an alert while offline.
    }
  }

  let active = activeMeetUuids();
  const refresh = () => {
    void refreshWorkspaceCallInvites(runtime);
    if (active.size) void refreshRinging();
  };
  let ringingPoll: number | undefined;
  function watchRooms() {
    window.clearInterval(ringingPoll);
    appliedPoll = issuedPoll;
    if (!active.size) return;
    void refreshRinging();
    ringingPoll = window.setInterval(() => void refreshRinging(), 5000);
  }
  const unsubscribeCalls = useWorkspaceCall.subscribe(() => {
    const next = activeMeetUuids();
    if (next.size === active.size && [...next].every((id) => active.has(id))) return;
    active = next;
    watchRooms();
  });
  let expiry: number | undefined;
  let poll: number | undefined;
  function schedule() {
    window.clearTimeout(expiry);
    window.clearInterval(poll);
    const state = useWorkspaceCallInvites.getState();
    if (!sameOwner(state, runtime)) return;
    const ringing = ringingInvites(state);
    if (!ringing.length) return;
    const stopAt = Math.min(...ringing.map((item) => Date.parse(item.ringUntil)));
    expiry = window.setTimeout(
      () => {
        if (isWorkspaceRuntimeRequestInvalidated(runtime, current)) return;
        useWorkspaceCallInvites.setState({ checkedAt: Date.now() });
        refresh();
      },
      Math.max(0, stopAt - Date.now()),
    );
    // A missed websocket update should not keep another device ringing for 30 seconds.
    if (ringing.some((invite) => invite.inviteeUuid === runtime.userUuid)) {
      poll = window.setInterval(() => void refreshWorkspaceCallInvites(runtime), 5000);
    }
  }
  const unsubscribe = useWorkspaceCallInvites.subscribe(schedule);
  window.addEventListener("focus", refresh);
  window.addEventListener("online", refresh);
  schedule();
  watchRooms();
  void refreshWorkspaceCallInvites(runtime);
  return () => {
    appliedPoll = issuedPoll;
    unsubscribe();
    unsubscribeCalls();
    window.removeEventListener("focus", refresh);
    window.removeEventListener("online", refresh);
    window.clearTimeout(expiry);
    window.clearInterval(poll);
    window.clearInterval(ringingPoll);
  };
}

export function isRinging(invite: WorkspaceCallInvite, now: number) {
  return invite.status === "ringing" && Date.parse(invite.ringUntil) > now;
}

// A later attempt supersedes ringing only. Earlier accepted or missed invitations
// can still admit the recipient to this meeting from another device.
export function ringingInvites({ items, checkedAt }: InviteState) {
  const seen = new Set<string>();
  return items.filter((invite) => {
    const key = invite.meetUuid + ":" + invite.inviteeUuid;
    if (seen.has(key)) return false;
    seen.add(key);
    return isRinging(invite, checkedAt);
  });
}

function requireRuntime(ownerKey: string) {
  const runtime = current();
  if (!runtime || workspaceRuntimeOwnerKey(runtime) !== ownerKey)
    throw new Error("Inactive call owner");
  return runtime;
}

export async function inviteCallUsers(
  ownerKey: string,
  meetUuid: string,
  userUuids: readonly string[],
) {
  const runtime = requireRuntime(ownerKey);
  const call = useWorkspaceCall.getState().call;
  if (!call?.room || !call.canInvite || call.meetUuid !== meetUuid || call.ownerKey !== ownerKey)
    throw new Error("Inactive call");
  const excluded = new Set(call.room.participants.map((person) => person.userUuid));
  excluded.add(runtime.userUuid);
  for (const item of ringingInvites(useWorkspaceCallInvites.getState())) {
    if (item.meetUuid === meetUuid) excluded.add(item.inviteeUuid);
  }
  const targets = [...new Set(userUuids)].filter((id) => !excluded.has(id));
  const options = callOptions(runtime, AbortSignal.timeout(15000));
  const results = await Promise.allSettled(
    targets.map(async (inviteeUuid) => {
      const invite = await createCallInvite(options, {
        uuid: crypto.randomUUID(),
        meetUuid,
        inviteeUuid,
      });
      applyWorkspaceCallInvite(runtime, invite);
    }),
  );
  return targets.filter((_, index) => results[index]?.status === "rejected");
}

export async function stopCallInvite(ownerKey: string, invite: WorkspaceCallInvite) {
  const runtime = requireRuntime(ownerKey);
  const incoming = invite.inviteeUuid === runtime.userUuid;
  if (
    runtime.projectId !== invite.projectId ||
    (!incoming && invite.inviterUuid !== runtime.userUuid)
  )
    throw new Error("Inactive call invitation");
  const action = incoming ? declineCallInvite : cancelCallInvite;
  try {
    await action(callOptions(runtime, AbortSignal.timeout(10000)), invite.uuid);
    applyWorkspaceCallInvite(runtime, {
      ...invite,
      status: incoming ? "declined" : "cancelled",
      canJoin: false,
    });
  } catch (error) {
    void refreshWorkspaceCallInvites(runtime);
    throw error;
  }
}

export function joinCallInvite(ownerKey: string, invite: WorkspaceCallInvite, title: string) {
  const runtime = current();
  if (
    !runtime ||
    workspaceRuntimeOwnerKey(runtime) !== ownerKey ||
    runtime.projectId !== invite.projectId ||
    runtime.userUuid !== invite.inviteeUuid ||
    !invite.canJoin ||
    invite.status === "declined" ||
    invite.status === "cancelled"
  )
    return "ended";
  if (useJitsiCallStore.getState().activeCall) return "busy";
  return openWorkspaceCall(runtime, {
    topicUuid: null,
    meetUuid: invite.meetUuid,
    inviteUuid: invite.uuid,
    title,
  });
}
