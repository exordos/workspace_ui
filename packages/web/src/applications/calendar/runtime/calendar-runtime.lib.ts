import type { WorkspaceRuntimeOwner } from "~/platform/sessions/workspace-runtime.types";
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
  const calendars = createCalendarCatalog(captureRequest, controller.signal);

  const events = createCalendarEventsModel({
    captureRequest,
    canWrite: calendars.canWrite,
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
    calendars,
    events,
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
