import { afterEach, describe, expect, it, vi } from "vitest";
import {
  useWorkspaceAuthStore,
  workspaceAuthLoginId,
} from "~/entities/workspace-auth/workspace-auth.model";
import type { WorkspaceRealtimeEventContext } from "~/platform/realtime/workspace-realtime-runtime.lib";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceCalendarRealtimeEvent } from "~/shared/api/calendar-realtime.lib";
import { createCalendarRealtimeApplier, markCalendarRealtimeReset } from "./calendar-realtime.lib";
import { peekCalendarRuntime } from "./calendar-runtime-registry.lib";
import { getCalendarRuntime } from "./calendar-runtime.lib";

const projectId = "11111111-1111-4111-8111-111111111111";
const userUuid = "22222222-2222-4222-8222-222222222222";
const otherUuid = "33333333-3333-4333-8333-333333333333";
const eventId = "44444444-4444-4444-8444-444444444444";

function fixture() {
  const auth = useWorkspaceAuthStore.getState();
  auth.setSession({
    accountId: "account-a",
    instanceId: "instance-a",
    organizationId: "workspace.example.com",
    organizationOrigin: "https://workspace.example.com",
    projectId,
    userUuid,
    accessToken: "fixture-token",
    login: "tester@example.com",
    profile: { uuid: userUuid, username: "tester", firstName: null, lastName: null, email: null },
  });
  const owner = auth.getCurrentSession();
  if (owner == null) throw new Error("Expected a Calendar test owner");
  const loginId = workspaceAuthLoginId(owner);
  let epoch = "journal";
  let loginAvailable = true;
  const applier = createCalendarRealtimeApplier({
    readCurrentLogin: () => (loginAvailable ? loginId : null),
    isEpochCurrent: (_owner, candidate) => candidate === epoch,
  });
  const context: WorkspaceRealtimeEventContext = {
    owner,
    ownerKey: workspaceRuntimeOwnerKey(owner),
    surface: "active",
    source: "websocket",
    epochGeneration: epoch,
  };
  const event: WorkspaceCalendarRealtimeEvent = {
    type: "calendar",
    kind: "calendar.event.deleted",
    epoch_version: 11,
    project_id: projectId,
    user_uuid: userUuid,
    snapshot: { uuid: eventId },
  };

  return {
    owner,
    loginId,
    applier,
    context,
    event,
    replaceEpoch: (next: string) => {
      epoch = next;
    },
    endLogin: () => {
      loginAvailable = false;
    },
    createRuntime(openSurface = true) {
      const runtime = getCalendarRuntime(owner, loginId);
      if (openSurface) runtime.retainSurface();
      return {
        runtime,
        invalidateAccounts: vi.spyOn(runtime.accounts, "invalidate"),
        invalidateEvents: vi.spyOn(runtime.events, "invalidate"),
        invalidateCatalog: vi.spyOn(runtime.calendars, "invalidate"),
        refreshEvents: vi.spyOn(runtime.events, "refreshOpen").mockResolvedValue(true),
        refreshCatalog: vi.spyOn(runtime.calendars, "load").mockResolvedValue(true),
        refreshAccounts: vi.spyOn(runtime.accounts, "load").mockResolvedValue(true),
      };
    },
  };
}

describe("Calendar realtime", () => {
  afterEach(() => {
    useWorkspaceAuthStore.getState().clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("does not create models for owners who have never opened Calendar", () => {
    const { owner, loginId, event, context, applier } = fixture();
    applier.applyEvent(event, context);
    markCalendarRealtimeReset(owner, loginId, () => true);
    expect(peekCalendarRuntime(owner, loginId)).toBeUndefined();
  });

  it("releases a registered calendar runtime when its login ends", () => {
    const { owner, loginId, createRuntime } = fixture();
    const { runtime } = createRuntime(false);
    expect(peekCalendarRuntime(owner, loginId)).toBe(runtime);

    useWorkspaceAuthStore.getState().clear();

    expect(runtime.controller.signal.aborted).toBe(true);
    expect(peekCalendarRuntime(owner, loginId)).toBeUndefined();
  });

  it("rejects wrong owners, aborted frames, stale epochs and an ended login", () => {
    const { event, context, applier, createRuntime, endLogin } = fixture();
    const { invalidateEvents, invalidateCatalog } = createRuntime();
    applier.applyEvent({ ...event, project_id: otherUuid }, context);
    applier.applyEvent({ ...event, user_uuid: otherUuid }, context);
    applier.applyEvent(event, { ...context, ownerKey: "different owner" });
    applier.applyEvent(event, { ...context, signal: AbortSignal.abort() });
    applier.applyEvent(event, { ...context, epochGeneration: "older" });
    endLogin();
    applier.applyEvent(event, context);
    expect(invalidateEvents).not.toHaveBeenCalled();
    expect(invalidateCatalog).not.toHaveBeenCalled();
  });

  it("fences deletion immediately, deduplicates replay and coalesces REST asynchronously", async () => {
    vi.useFakeTimers();
    const { event, context, applier, createRuntime } = fixture();
    const { invalidateEvents, refreshEvents } = createRuntime();
    const pending = Promise.withResolvers<boolean>();
    refreshEvents.mockReturnValue(pending.promise);

    expect(applier.applyEvent(event, context)).toBeUndefined();
    expect(invalidateEvents).toHaveBeenCalledExactlyOnceWith({ kind: "deleted", id: eventId });
    expect(refreshEvents).not.toHaveBeenCalled();
    applier.applyEvent(event, { ...context, source: "catch_up" });
    expect(invalidateEvents).toHaveBeenCalledOnce();
    applier.applyEvent({ ...event, epoch_version: 12 }, context);
    expect(invalidateEvents).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(50);
    expect(refreshEvents).toHaveBeenCalledOnce();
    pending.resolve(true);
  });

  it("applies a lower position after replacing the epoch and marks background data without fetching", async () => {
    vi.useFakeTimers();
    const { event, context, applier, createRuntime, replaceEpoch } = fixture();
    const { invalidateEvents, invalidateCatalog, refreshEvents, refreshCatalog } =
      createRuntime(false);
    applier.applyEvent(event, { ...context, surface: "background" });
    replaceEpoch("replacement");
    applier.applyEvent(
      { ...event, epoch_version: 1 },
      { ...context, epochGeneration: "replacement", surface: "background" },
    );
    applier.applyEvent({ ...event, epoch_version: 12 }, context);

    expect(invalidateCatalog).toHaveBeenCalledOnce();
    expect(invalidateEvents).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(refreshEvents).not.toHaveBeenCalled();
    expect(refreshCatalog).not.toHaveBeenCalled();
  });

  it("refreshes the invalidated collection after a failure using one backoff timer", async () => {
    vi.useFakeTimers();
    const { event, context, applier, createRuntime } = fixture();
    const { invalidateEvents, invalidateCatalog, refreshEvents, refreshCatalog } = createRuntime();
    refreshCatalog.mockRejectedValueOnce(new Error("Offline"));
    const malformed: WorkspaceCalendarRealtimeEvent = {
      type: "calendar",
      project_id: projectId,
      user_uuid: userUuid,
      epoch_version: event.epoch_version,
      kind: "calendar.invalidated",
      target: "catalog",
    };
    applier.applyEvent(malformed, context);
    expect(invalidateCatalog).toHaveBeenCalledOnce();
    expect(invalidateEvents).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(50);
    expect(refreshCatalog).toHaveBeenCalledOnce();

    applier.applyEvent({ ...malformed, epoch_version: malformed.epoch_version + 1 }, context);
    await vi.advanceTimersByTimeAsync(999);
    expect(refreshCatalog).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(refreshCatalog).toHaveBeenCalledTimes(2);
    expect(refreshEvents).not.toHaveBeenCalled();
  });

  it("invalidates an existing reset owner before coalescing both refreshes and refuses stale resets", async () => {
    vi.useFakeTimers();
    const { owner, loginId, createRuntime } = fixture();
    const {
      invalidateEvents,
      invalidateCatalog,
      invalidateAccounts,
      refreshEvents,
      refreshCatalog,
      refreshAccounts,
    } = createRuntime();
    markCalendarRealtimeReset(owner, loginId, () => false);
    expect(invalidateEvents).not.toHaveBeenCalled();
    markCalendarRealtimeReset(owner, loginId, () => true);
    markCalendarRealtimeReset(owner, loginId, () => true);
    expect(invalidateEvents).toHaveBeenCalledTimes(2);
    expect(invalidateCatalog).toHaveBeenCalledTimes(2);
    expect(invalidateAccounts).toHaveBeenCalledTimes(2);
    expect(refreshEvents).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(50);
    expect(refreshEvents).toHaveBeenCalledOnce();
    expect(refreshCatalog).toHaveBeenCalledOnce();
    expect(refreshAccounts).toHaveBeenCalledOnce();
  });

  it("refreshes only CalDAV account metadata for an external account status change", async () => {
    vi.useFakeTimers();
    const { event, context, applier, createRuntime } = fixture();
    const {
      invalidateAccounts,
      invalidateCatalog,
      invalidateEvents,
      refreshAccounts,
      refreshCatalog,
      refreshEvents,
    } = createRuntime();
    const statusChange: WorkspaceCalendarRealtimeEvent = {
      type: "calendar",
      project_id: projectId,
      user_uuid: userUuid,
      epoch_version: event.epoch_version,
      kind: "external_account.updated",
      snapshot: { uuid: eventId, provider: "caldav" },
    };

    expect(applier.applyEvent(statusChange, context)).toBeUndefined();
    expect(invalidateAccounts).toHaveBeenCalledOnce();
    expect(invalidateCatalog).not.toHaveBeenCalled();
    expect(invalidateEvents).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(50);
    expect(refreshAccounts).toHaveBeenCalledOnce();
    expect(refreshCatalog).not.toHaveBeenCalled();
    expect(refreshEvents).not.toHaveBeenCalled();
  });
});
