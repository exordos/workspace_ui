import { isCalendarUtcInterval } from "~/shared/api/calendar-resource.types";
import type {
  WorkspaceCalendarEventDto,
  WorkspaceCalendarEventPayloadDto,
} from "~/shared/api/calendar-resource.types";
import type { CalendarRange } from "../calendar-ranges.lib";

export interface CalendarEventFields {
  title: string;
  startsAtUtc: string;
  endsAtUtc: string;
  description: string | null;
  participantsCanEdit?: boolean;
  participantIds?: readonly string[];
  location: string | null;
}

export interface CalendarEventRecord extends CalendarEventFields {
  id: string;
  calendarId: string;
  authorId?: string;
}

interface CalendarEventTimes {
  startsAtUtc: string;
  endsAtUtc: string;
}

export function calendarEventFromDto({
  uuid,
  calendar_uuid,
  owner_user_uuid,
  participant_uuids,
  participants_can_edit,
  payload,
}: WorkspaceCalendarEventDto): CalendarEventRecord {
  return {
    id: uuid.toLowerCase(),
    calendarId: calendar_uuid.toLowerCase(),
    authorId: owner_user_uuid?.toLowerCase(),
    participantsCanEdit: participants_can_edit,
    participantIds: participant_uuids?.map((id) => id.toLowerCase()),
    title: payload.title,
    startsAtUtc: payload.starts_at,
    endsAtUtc: payload.ends_at,
    description: payload.description ?? null,
    location: payload.location ?? null,
  };
}

export function calendarEventPayload(
  fields: CalendarEventFields,
): WorkspaceCalendarEventPayloadDto {
  return {
    kind: "event",
    title: fields.title,
    starts_at: fields.startsAtUtc,
    ends_at: fields.endsAtUtc,
    description: fields.description,
    location: fields.location,
  };
}

export function isValidCalendarEventFields(fields: CalendarEventFields): boolean {
  return (
    fields.title.trim() !== "" &&
    Array.from(fields.title).length <= 1024 &&
    (fields.location == null || Array.from(fields.location).length <= 2048) &&
    isCalendarUtcInterval(fields.startsAtUtc, fields.endsAtUtc)
  );
}

// The API validates UTC strings with up to six fractional digits. Date truncates three of them.
function utcKey(value: string): string {
  return `${value.slice(0, 19)}.${value.slice(20, -1).padEnd(6, "0")}`;
}

function compareUtc(a: string, b: string): number {
  const first = utcKey(a);
  const second = utcKey(b);
  if (first === second) return 0;
  return first < second ? -1 : 1;
}

export function calendarEventRangeKey({ from, to }: CalendarRange): string {
  return `${utcKey(from)}|${utcKey(to)}`;
}

export function calendarEventOverlapsRange(
  event: CalendarEventTimes,
  range: CalendarRange,
): boolean {
  return compareUtc(event.startsAtUtc, range.to) < 0 && compareUtc(event.endsAtUtc, range.from) > 0;
}

export function compareCalendarEvents(a: CalendarEventRecord, b: CalendarEventRecord): number {
  return (
    compareUtc(a.startsAtUtc, b.startsAtUtc) ||
    compareUtc(a.endsAtUtc, b.endsAtUtc) ||
    a.id.localeCompare(b.id)
  );
}

export function calendarEventFieldsMatch(a: CalendarEventFields, b: CalendarEventFields): boolean {
  return (
    a.title === b.title &&
    a.description === b.description &&
    a.location === b.location &&
    (a.participantsCanEdit ?? false) === (b.participantsCanEdit ?? false) &&
    (a.participantIds ?? []).join() === (b.participantIds ?? []).join() &&
    compareUtc(a.startsAtUtc, b.startsAtUtc) === 0 &&
    compareUtc(a.endsAtUtc, b.endsAtUtc) === 0
  );
}
