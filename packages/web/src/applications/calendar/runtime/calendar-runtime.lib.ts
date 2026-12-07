import type { WorkspaceRuntimeOwner } from "~/platform/sessions/workspace-runtime.types";
import { createCalendarAccounts } from "../model/accounts/calendar-accounts.model";
import { createCalendarCatalog } from "../model/calendars/calendars.model";
import { createCalendarEventsModel } from "../model/events/calendar-events.model";
import { captureCalendarRequestContext } from "./calendar-request-context.lib";
import { getOrCreateCalendarRuntime } from "./calendar-runtime-registry.lib";
import type { CaptureCalendarRequest } from "../model/calendar-request.types";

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

export type CalendarRuntime = ReturnType<typeof createCalendarRuntime>;

export function getCalendarRuntime(owner: WorkspaceRuntimeOwner, loginId: string): CalendarRuntime {
  return getOrCreateCalendarRuntime(owner, loginId, () => {
    const { accountId, instanceId, organizationId, projectId, userUuid } = owner;
    return createCalendarRuntime(
      { accountId, instanceId, organizationId, projectId, userUuid },
      loginId,
    );
  });
}
