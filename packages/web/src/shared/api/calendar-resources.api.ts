import { isWorkspaceUuid } from "~/shared/lib/workspace-reference-urn.lib";
import { isCalendar, isCalendarEvent, isCalendarUtcInterval } from "./calendar-resource.types";
import {
  paginationParams,
  parseDto,
  parsePaginationHeaders,
  parseStrictDtoList,
} from "./messenger-transport.internal";
import {
  isWorkspaceRecordNotFound,
  workspaceGetJsonResult,
  workspaceWriteJsonResult,
} from "./workspace-client";
import type {
  WorkspaceCalendarDto,
  WorkspaceCalendarEventDto,
  WorkspaceCalendarEventPayloadDto,
} from "./calendar-resource.types";
import type { MessengerDtoGuard, MessengerJsonResult } from "./messenger-transport.internal";
import type { WorkspaceClientOptions, WorkspaceCollectionPage } from "./workspace-client";

export type {
  WorkspaceCalendarDto,
  WorkspaceCalendarEventDto,
  WorkspaceCalendarEventPayloadDto,
} from "./calendar-resource.types";

const calendarsPath = "/calendar/calendars/";
const eventsPath = "/calendar/events/";

export interface CalendarPageQuery {
  pageLimit: number;
  pageMarker?: string;
}

export interface CalendarEventsQuery extends CalendarPageQuery {
  from: string;
  to: string;
  calendarUuid?: string;
}

export interface CreateCalendarBody {
  uuid: string;
  name: string;
}

export interface CreateCalendarEventBody {
  uuid: string;
  calendar_uuid: string;
  participants_can_edit?: boolean;
  participant_uuids?: readonly string[];
  payload: WorkspaceCalendarEventPayloadDto;
}

export class WorkspaceCalendarResponseError extends TypeError {
  constructor(cause: TypeError | SyntaxError) {
    super("Invalid Workspace Calendar API response", { cause });
    this.name = "WorkspaceCalendarResponseError";
  }
}

function calendarPageParams(query: CalendarPageQuery) {
  if (!Number.isSafeInteger(query.pageLimit) || query.pageLimit < 1) {
    throw new TypeError("Calendar page limit must be a positive integer");
  }
  return paginationParams(query);
}

function ensureResourceUuid(uuid: string): void {
  if (!isWorkspaceUuid(uuid)) throw new TypeError("Invalid Calendar resource UUID");
}

function resourcePath(collectionPath: string, uuid: string): string {
  ensureResourceUuid(uuid);
  return collectionPath + encodeURIComponent(uuid);
}

async function decodeResponse<T>(
  request: Promise<MessengerJsonResult>,
  decode: (response: MessengerJsonResult) => T,
): Promise<T> {
  const response = await request.catch((error: unknown) => {
    if (error instanceof SyntaxError) throw new WorkspaceCalendarResponseError(error);
    throw error;
  });
  try {
    return decode(response);
  } catch (error) {
    if (error instanceof TypeError) throw new WorkspaceCalendarResponseError(error);
    throw error;
  }
}

function decodePage<T>(
  request: Promise<MessengerJsonResult>,
  guard: MessengerDtoGuard<T>,
  label: string,
): Promise<WorkspaceCollectionPage<T>> {
  return decodeResponse(request, ({ data, headers }) => ({
    items: parseStrictDtoList(data, guard, label),
    ...parsePaginationHeaders(headers),
  }));
}

function decodeResource<T extends { uuid: string }>(
  request: Promise<MessengerJsonResult>,
  guard: MessengerDtoGuard<T>,
  label: string,
  uuid: string,
): Promise<T> {
  return decodeResponse(request, ({ data }) => {
    const resource = parseDto(data, guard, label);
    if (resource.uuid.toLowerCase() !== uuid.toLowerCase()) {
      throw new TypeError(`Unexpected UUID in ${label}`);
    }
    return resource;
  });
}

async function decodeEventInCalendar(
  request: Promise<MessengerJsonResult>,
  eventUuid: string,
  calendarUuid: string,
): Promise<WorkspaceCalendarEventDto> {
  const event = await decodeResource(
    request,
    isCalendarEvent,
    "calendar event response",
    eventUuid,
  );
  if (event.calendar_uuid.toLowerCase() !== calendarUuid.toLowerCase()) {
    throw new WorkspaceCalendarResponseError(new TypeError("Unexpected destination calendar UUID"));
  }
  return event;
}

function decodeDeleteResponse(request: Promise<MessengerJsonResult>): Promise<void> {
  return decodeResponse(request, ({ data }) => {
    if (data !== null) throw new TypeError("Expected an empty Calendar delete response");
  });
}

export function listCalendarParticipants(
  options: WorkspaceClientOptions,
  query: CalendarPageQuery,
): Promise<WorkspaceCollectionPage<{ uuid: string }>> {
  return decodePage(
    workspaceGetJsonResult("/calendar/participants/", options, calendarPageParams(query)),
    (value): value is { uuid: string } =>
      typeof value === "object" && value !== null && "uuid" in value && isWorkspaceUuid(value.uuid),
    "calendar participants response",
  );
}

export async function listCalendars(
  options: WorkspaceClientOptions,
  query: CalendarPageQuery,
): Promise<WorkspaceCollectionPage<WorkspaceCalendarDto>> {
  return decodePage(
    workspaceGetJsonResult(calendarsPath, options, calendarPageParams(query)),
    isCalendar,
    "calendar list response",
  );
}

export async function listEvents(
  options: WorkspaceClientOptions,
  query: CalendarEventsQuery,
): Promise<WorkspaceCollectionPage<WorkspaceCalendarEventDto>> {
  if (!isCalendarUtcInterval(query.from, query.to)) {
    throw new TypeError("Calendar event window must have increasing UTC bounds");
  }
  if (query.calendarUuid !== undefined && !isWorkspaceUuid(query.calendarUuid)) {
    throw new TypeError("Invalid Calendar filter UUID");
  }

  return decodePage(
    workspaceGetJsonResult(eventsPath, options, {
      ...calendarPageParams(query),
      ends_after: query.from,
      starts_before: query.to,
      calendar_uuid: query.calendarUuid,
    }),
    isCalendarEvent,
    "calendar event list response",
  );
}

export async function getEvent(
  options: WorkspaceClientOptions,
  eventUuid: string,
): Promise<WorkspaceCalendarEventDto | null> {
  try {
    return await decodeResource(
      workspaceGetJsonResult(resourcePath(eventsPath, eventUuid), options),
      isCalendarEvent,
      "calendar event response",
      eventUuid,
    );
  } catch (error) {
    if (isWorkspaceRecordNotFound(error)) return null;
    throw error;
  }
}

export async function createCalendar(
  options: WorkspaceClientOptions,
  { uuid, name }: CreateCalendarBody,
): Promise<WorkspaceCalendarDto> {
  ensureResourceUuid(uuid);
  return decodeResource(
    workspaceWriteJsonResult("POST", calendarsPath, options, { uuid, name }),
    isCalendar,
    "calendar response",
    uuid,
  );
}

export async function renameCalendar(
  options: WorkspaceClientOptions,
  calendarUuid: string,
  name: string,
): Promise<WorkspaceCalendarDto> {
  return decodeResource(
    workspaceWriteJsonResult("PUT", resourcePath(calendarsPath, calendarUuid), options, { name }),
    isCalendar,
    "calendar response",
    calendarUuid,
  );
}

export async function deleteCalendar(
  options: WorkspaceClientOptions,
  calendarUuid: string,
): Promise<void> {
  return decodeDeleteResponse(
    workspaceWriteJsonResult("DELETE", resourcePath(calendarsPath, calendarUuid), options),
  );
}

export async function createEvent(
  options: WorkspaceClientOptions,
  {
    uuid,
    calendar_uuid,
    participant_uuids,
    participants_can_edit,
    payload,
  }: CreateCalendarEventBody,
): Promise<WorkspaceCalendarEventDto> {
  ensureResourceUuid(uuid);
  ensureResourceUuid(calendar_uuid);
  return decodeEventInCalendar(
    workspaceWriteJsonResult("POST", eventsPath, options, {
      uuid,
      calendar_uuid,
      participant_uuids,
      participants_can_edit,
      payload,
    }),
    uuid,
    calendar_uuid,
  );
}

export async function updateEvent(
  options: WorkspaceClientOptions,
  eventUuid: string,
  payload: WorkspaceCalendarEventPayloadDto,
  participant_uuids?: readonly string[],
  participants_can_edit?: boolean,
): Promise<WorkspaceCalendarEventDto> {
  return decodeResource(
    workspaceWriteJsonResult("PUT", resourcePath(eventsPath, eventUuid), options, {
      payload,
      participant_uuids,
      participants_can_edit,
    }),
    isCalendarEvent,
    "calendar event response",
    eventUuid,
  );
}

export async function moveEvent(
  options: WorkspaceClientOptions,
  eventUuid: string,
  calendarUuid: string,
): Promise<WorkspaceCalendarEventDto> {
  ensureResourceUuid(calendarUuid);
  return decodeEventInCalendar(
    workspaceWriteJsonResult(
      "POST",
      `${resourcePath(eventsPath, eventUuid)}/actions/move/invoke`,
      options,
      { calendar_uuid: calendarUuid },
    ),
    eventUuid,
    calendarUuid,
  );
}

export async function deleteEvent(
  options: WorkspaceClientOptions,
  eventUuid: string,
): Promise<void> {
  return decodeDeleteResponse(
    workspaceWriteJsonResult("DELETE", resourcePath(eventsPath, eventUuid), options),
  );
}
