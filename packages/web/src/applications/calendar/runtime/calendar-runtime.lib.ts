import {
  useWorkspaceAuthStore,
  workspaceAuthLoginId,
} from "~/entities/workspace-auth/workspace-auth.model";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceRuntimeOwner } from "~/platform/sessions/workspace-runtime.types";
import { createCalendarAccounts } from "../model/accounts/calendar-accounts.model";
import { createCalendarCatalog } from "../model/calendars/calendars.model";
import { createCalendarEventsModel } from "../model/events/calendar-events.model";
import { captureCalendarRequestContext } from "./calendar-request-context.lib";
import type { CaptureCalendarRequest } from "../model/calendar-request.types";

const runtimes = new Map<string, ReturnType<typeof createCalendarRuntime>>();

function createCalendarRuntime(owner: WorkspaceRuntimeOwner, loginId: string) {
  const controller = new AbortController();
  let openSurfaces = 0;
  const captureRequest: CaptureCalendarRequest = (signal) =>
    captureCalendarRequestContext({
      owner,
      loginId,
      routeOrganizationId: owner.organizationId,
      signal: signal == null ? controller.signal : AbortSignal.any([signal, controller.signal]),
    });
  const accounts = createCalendarAccounts(captureRequest, controller.signal);
  const calendars = createCalendarCatalog(captureRequest, controller.signal);

  function canCreateEvent(calendarId: string): boolean {
    if (calendars.canWrite(calendarId)) return true;
    const catalog = calendars.getSnapshot();
    const calendar = catalog.calendars.get(calendarId.toLowerCase());
    if (!catalog.isComplete || calendar?.externalAccountId == null || calendar.readOnly)
      return false;

    const connections = accounts.getSnapshot();
    if (connections.status !== "ready") return false;
    const accountId = calendar.externalAccountId.toLowerCase();
    const account = connections.accounts.get(accountId);
    return account?.status === "active" && !account.disabled && !connections.writing.has(accountId);
  }

  const events = createCalendarEventsModel({
    captureRequest,
    canWrite: calendars.canWrite,
    canCreateEvent,
    signal: controller.signal,
  });

  function retainSurface() {
    openSurfaces += 1;
    return () => {
      openSurfaces -= 1;
    };
  }

  function hasOpenSurface() {
    return openSurfaces > 0 && captureRequest() != null;
  }

  return {
    owner,
    loginId,
    controller,
    accounts,
    calendars,
    events,
    canCreateEvent,
    retainSurface,
    hasOpenSurface,
  };
}

useWorkspaceAuthStore.subscribe((state) => {
  for (const [key, runtime] of runtimes) {
    const session = state.getRuntimeContextForOwner(runtime.owner);
    if (session != null && workspaceAuthLoginId(session) === runtime.loginId) continue;
    runtime.controller.abort();
    runtimes.delete(key);
  }
});

export type CalendarRuntime = ReturnType<typeof createCalendarRuntime>;

export function peekCalendarRuntime(
  owner: WorkspaceRuntimeOwner,
  loginId: string,
): CalendarRuntime | undefined {
  const runtime = runtimes.get(workspaceRuntimeOwnerKey(owner));
  return runtime?.loginId === loginId ? runtime : undefined;
}

export function getCalendarRuntime(owner: WorkspaceRuntimeOwner, loginId: string): CalendarRuntime {
  const key = workspaceRuntimeOwnerKey(owner);
  const existing = runtimes.get(key);
  if (existing?.loginId === loginId) return existing;

  existing?.controller.abort();
  const { accountId, instanceId, organizationId, projectId, userUuid } = owner;
  const runtime = createCalendarRuntime(
    { accountId, instanceId, organizationId, projectId, userUuid },
    loginId,
  );
  runtimes.set(key, runtime);
  return runtime;
}
