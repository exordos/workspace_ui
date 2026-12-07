import { getEvent, listEvents } from "~/shared/api/calendar-resources.api";
import { calendarEventFromDto } from "./calendar-event.types";
import type { CalendarEventRecord } from "./calendar-event.types";
import type { CalendarRange } from "../calendar-ranges.lib";
import type { CalendarRequestContext } from "../calendar-request.types";

type CalendarEventReadResult<T> =
  | { status: "ready"; value: T; request: CalendarRequestContext }
  | { status: "error"; error: unknown }
  | { status: "stale" };

export async function readInCalendarSelection<T>(
  initialRequest: CalendarRequestContext,
  recapture: () => CalendarRequestContext | null,
  load: (request: CalendarRequestContext) => Promise<T>,
): Promise<CalendarEventReadResult<T>> {
  let request = initialRequest;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!initialRequest.isSelectionCurrent()) return { status: "stale" };
    try {
      const value = await load(request);
      if (!request.isInvalidated()) return { status: "ready", value, request };
    } catch (error) {
      if (!request.isInvalidated()) return { status: "error", error };
    }
    if (!initialRequest.isSelectionCurrent()) return { status: "stale" };
    const refreshed = recapture();
    if (refreshed == null) return { status: "stale" };
    request = refreshed;
  }
  return { status: "error", error: new Error("Calendar credentials changed during loading") };
}

export async function readCalendarRange(
  request: CalendarRequestContext,
  range: CalendarRange,
  pageLimit: number,
): Promise<Map<string, CalendarEventRecord>> {
  const items = new Map<string, CalendarEventRecord>();
  const markers = new Set<string>();
  let pageMarker: string | undefined;
  do {
    const page = await listEvents(request.options, { ...range, pageLimit, pageMarker });
    if (request.isInvalidated()) throw new DOMException("Calendar request expired", "AbortError");
    for (const dto of page.items) {
      const event = calendarEventFromDto(dto);
      items.set(event.id, event);
    }
    pageMarker = page.nextPageMarker ?? undefined;
    if (pageMarker !== undefined) {
      if (markers.has(pageMarker)) throw new Error("Calendar event pagination marker repeated");
      markers.add(pageMarker);
    }
  } while (pageMarker !== undefined);

  return items;
}

export async function readCalendarDetails(
  request: CalendarRequestContext,
  id: string,
): Promise<CalendarEventRecord | null> {
  const dto = await getEvent(request.options, id);
  return dto == null ? null : calendarEventFromDto(dto);
}
