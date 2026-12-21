import type { CalendarEventDraft } from "../features/meeting";
import type { CalendarColor, CalendarEvent } from "../model/calendar.types";
import type {
  CalendarEventFields,
  CalendarEventRecord,
} from "../model/events/calendar-event.types";

const calendarColors = ["blue", "purple", "green", "orange", "red", "yellow"] as const;

export function calendarColor(id: string): CalendarColor {
  let slot = 0;
  for (const character of id) slot = (31 * slot + character.charCodeAt(0)) % calendarColors.length;
  return calendarColors[slot] ?? "blue";
}

function displayCalendarEnd(utc: string): Date {
  const end = new Date(utc);
  // Date truncates fractions beyond milliseconds. A nonzero remainder still overlaps that millisecond.
  if (/\.\d{3}\d{0,2}[1-9]\d{0,2}Z$/.test(utc)) end.setTime(end.getTime() + 1);
  return end;
}

export function projectCalendarEvent(
  record: CalendarEventRecord,
  calendarName?: string,
): CalendarEvent {
  return {
    id: record.id,
    authorId: record.authorId,
    participantIds: record.participantIds,
    calendarId: record.calendarId,
    calendarName,
    color: calendarColor(record.calendarId),
    title: record.title,
    location: record.location ?? undefined,
    startsAt: new Date(record.startsAtUtc),
    endsAt: displayCalendarEnd(record.endsAtUtc),
  };
}

export function createCalendarEventDraft(record: CalendarEventRecord): CalendarEventDraft {
  return {
    title: record.title,
    participantIds: record.participantIds,
    participantsCanEdit: record.participantsCanEdit,
    description: record.description ?? "",
    location: record.location ?? "",
    calendarId: record.calendarId,
    startsAt: new Date(record.startsAtUtc),
    endsAt: displayCalendarEnd(record.endsAtUtc),
  };
}

export function calendarEventFieldsFromDraft(
  draft: CalendarEventDraft,
  baseline?: CalendarEventRecord,
): CalendarEventFields {
  const unchanged = baseline == null ? null : createCalendarEventDraft(baseline);
  return {
    title: draft.title.trim(),
    participantIds: draft.participantIds,
    participantsCanEdit: draft.participantsCanEdit,
    description: draft.description === "" ? null : draft.description,
    location: draft.location.trim() || null,
    startsAtUtc:
      baseline != null && unchanged?.startsAt.getTime() === draft.startsAt.getTime()
        ? baseline.startsAtUtc
        : draft.startsAt.toISOString(),
    endsAtUtc:
      baseline != null && unchanged?.endsAt.getTime() === draft.endsAt.getTime()
        ? baseline.endsAtUtc
        : draft.endsAt.toISOString(),
  };
}
