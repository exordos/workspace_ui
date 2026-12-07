import { createWorkspaceRealtimeNoopApplier } from "~/platform/realtime/workspace-realtime-runtime.lib";
import type {
  WorkspaceRealtimeEventApplier,
  WorkspaceRealtimeRuntimeOwner,
} from "~/platform/realtime/workspace-realtime-runtime.lib";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceRuntimeOwner } from "~/platform/sessions/workspace-runtime.types";
import type { WorkspaceCalendarRealtimeEvent } from "~/shared/api/calendar-realtime.lib";
import { peekCalendarRuntime } from "./calendar-runtime-registry.lib";
import type { CalendarRuntime } from "./calendar-runtime.lib";
import type { CalendarEventInvalidation } from "../model/events/calendar-events.model";

const REFRESH_DELAY_MS = 50;
const FIRST_RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;

type Target = "accounts" | "catalog" | "events";

interface RefreshState {
  version: number;
  retryDelay: number;
  timer?: ReturnType<typeof setTimeout>;
}

interface CalendarPosition {
  generation: string;
  version: number;
}

interface CalendarRealtimeState {
  position: CalendarPosition | null;
  refresh: Record<Target, RefreshState>;
}

interface CalendarRealtimeOptions {
  readCurrentLogin: (owner: WorkspaceRealtimeRuntimeOwner) => string | null;
  isEpochCurrent: (owner: WorkspaceRealtimeRuntimeOwner, epochGeneration: string) => boolean;
}

const states = new WeakMap<CalendarRuntime, CalendarRealtimeState>();

function realtimeState(runtime: CalendarRuntime): CalendarRealtimeState {
  const cached = states.get(runtime);
  if (cached != null) return cached;
  const state: CalendarRealtimeState = {
    position: null,
    refresh: {
      accounts: { version: 0, retryDelay: 0 },
      catalog: { version: 0, retryDelay: 0 },
      events: { version: 0, retryDelay: 0 },
    },
  };
  states.set(runtime, state);
  runtime.controller.signal.addEventListener(
    "abort",
    () => {
      for (const refresh of Object.values(state.refresh)) clearTimeout(refresh.timer);
    },
    { once: true },
  );
  return state;
}

function scheduleRefresh(runtime: CalendarRuntime, target: Target, state: RefreshState): void {
  if (state.timer != null || !runtime.hasOpenSurface()) return;
  state.timer = setTimeout(() => {
    state.timer = undefined;
    if (!runtime.hasOpenSurface()) return;
    const version = state.version;
    const updateBackoff = (succeeded: boolean): void => {
      if (state.version !== version || !runtime.hasOpenSurface()) return;
      if (succeeded) {
        state.retryDelay = 0;
      } else {
        state.retryDelay =
          state.retryDelay === 0 ? FIRST_RETRY_MS : Math.min(MAX_RETRY_MS, state.retryDelay * 2);
        scheduleRefresh(runtime, target, state);
      }
    };

    // Calendar REST can stall indefinitely without holding the common Workspace journal.
    const refresh = {
      accounts: runtime.accounts.load,
      catalog: runtime.calendars.load,
      events: runtime.events.refreshOpen,
    }[target];
    void Promise.resolve()
      .then(() => refresh())
      .then(updateBackoff, () => updateBackoff(false));
  }, state.retryDelay || REFRESH_DELAY_MS);
}

function invalidateTarget(
  runtime: CalendarRuntime,
  state: CalendarRealtimeState,
  target: Target,
  change?: CalendarEventInvalidation,
): void {
  const refresh = state.refresh[target];
  refresh.version++;
  switch (target) {
    case "accounts":
      runtime.accounts.invalidate();
      break;
    case "catalog":
      runtime.calendars.invalidate();
      break;
    case "events":
      runtime.events.invalidate(change);
      break;
  }
  scheduleRefresh(runtime, target, refresh);
}

function invalidateEpoch(runtime: CalendarRuntime, state: CalendarRealtimeState): void {
  state.position = null;
  invalidateTarget(runtime, state, "accounts");
  invalidateTarget(runtime, state, "catalog");
  invalidateTarget(runtime, state, "events");
}

function invalidateChange(
  runtime: CalendarRuntime,
  state: CalendarRealtimeState,
  event: WorkspaceCalendarRealtimeEvent,
): void {
  switch (event.kind) {
    case "calendar.invalidated":
      invalidateTarget(runtime, state, event.target);
      return;
    case "calendar.event.deleted":
      invalidateTarget(runtime, state, "events", { kind: "deleted", id: event.snapshot.uuid });
      return;
    case "calendar.event.created":
    case "calendar.event.updated":
      invalidateTarget(runtime, state, "events");
      return;
    case "calendar.calendar.deleted":
      invalidateTarget(runtime, state, "events");
      invalidateTarget(runtime, state, "catalog");
      return;
    case "calendar.calendar.created":
    case "calendar.calendar.updated":
      invalidateTarget(runtime, state, "catalog");
      return;
    case "external_account.created":
    case "external_account.updated":
    case "external_account.deleted":
      invalidateTarget(runtime, state, "accounts");
      return;
  }
}

export function createCalendarRealtimeApplier({
  readCurrentLogin,
  isEpochCurrent,
}: CalendarRealtimeOptions): WorkspaceRealtimeEventApplier {
  return {
    ...createWorkspaceRealtimeNoopApplier(),
    applyEvent(event, { owner, ownerKey, epochGeneration, signal }) {
      if (
        event.type !== "calendar" ||
        event.project_id !== owner.projectId ||
        event.user_uuid !== owner.userUuid ||
        ownerKey !== workspaceRuntimeOwnerKey(owner) ||
        signal?.aborted ||
        epochGeneration == null ||
        !isEpochCurrent(owner, epochGeneration)
      )
        return;

      const loginId = readCurrentLogin(owner);
      if (loginId == null) return;
      const runtime = peekCalendarRuntime(owner, loginId);
      if (runtime == null || runtime.controller.signal.aborted) return;

      const state = realtimeState(runtime);
      const position = state.position;
      if (position != null) {
        if (position.generation !== epochGeneration) invalidateEpoch(runtime, state);
        else if (position.version >= event.epoch_version) return;
      }
      invalidateChange(runtime, state, event);
      state.position = { generation: epochGeneration, version: event.epoch_version };
    },
  };
}

export function markCalendarRealtimeReset(
  owner: WorkspaceRuntimeOwner,
  loginId: string,
  isCurrent: () => boolean,
): void {
  if (!isCurrent()) return;
  const runtime = peekCalendarRuntime(owner, loginId);
  if (runtime == null || runtime.controller.signal.aborted) return;
  invalidateEpoch(runtime, realtimeState(runtime));
}
