import { isWorkspaceUuid } from "~/shared/lib/workspace-reference-urn.lib";

const UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.(\d{1,6}))?Z$/;

export interface WorkspaceCalendarDto {
  uuid: string;
  name: string;
  owner_user_uuid?: string | null;
  primary: boolean;
  read_only: boolean;
  external_account_uuid?: string | null;
}

export interface WorkspaceCalendarEventPayloadDto {
  kind: "event";
  title: string;
  description?: string | null;
  location?: string | null;
  starts_at: string;
  ends_at: string;
}

export interface WorkspaceCalendarEventDto {
  uuid: string;
  calendar_uuid: string;
  owner_user_uuid?: string;
  participants_can_edit?: boolean;
  participant_uuids?: readonly string[];
  payload: WorkspaceCalendarEventPayloadDto;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

function utcTimestampKey(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = UTC_TIMESTAMP.exec(value);
  if (!match || value.startsWith("0000-")) return null;

  const seconds = value.slice(0, 19);
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 19) !== seconds) {
    return null;
  }

  // Date has millisecond precision, so compare the validated microseconds separately.
  return `${seconds}.${(match[1] ?? "").padEnd(6, "0")}`;
}

export function isCalendarUtcInterval(from: unknown, to: unknown): boolean {
  const start = utcTimestampKey(from);
  const end = utcTimestampKey(to);
  return start !== null && end !== null && start < end;
}

function isBoundedText(value: unknown, min: number, max: number): value is string {
  return (
    typeof value === "string" &&
    value.length >= min &&
    (value.length <= max || Array.from(value).length <= max)
  );
}

function isEventPayload(value: unknown): value is WorkspaceCalendarEventPayloadDto {
  return (
    isRecord(value) &&
    value.kind === "event" &&
    isBoundedText(value.title, 1, 1024) &&
    (value.description == null || typeof value.description === "string") &&
    (value.location == null || isBoundedText(value.location, 0, 2048)) &&
    isCalendarUtcInterval(value.starts_at, value.ends_at)
  );
}

export function isCalendar(value: unknown): value is WorkspaceCalendarDto {
  return (
    isRecord(value) &&
    isWorkspaceUuid(value.uuid) &&
    isBoundedText(value.name, 1, 256) &&
    (value.owner_user_uuid == null || isWorkspaceUuid(value.owner_user_uuid)) &&
    typeof value.primary === "boolean" &&
    typeof value.read_only === "boolean" &&
    (value.external_account_uuid == null || isWorkspaceUuid(value.external_account_uuid))
  );
}

export function isCalendarEvent(value: unknown): value is WorkspaceCalendarEventDto {
  return (
    isRecord(value) &&
    isWorkspaceUuid(value.uuid) &&
    isWorkspaceUuid(value.calendar_uuid) &&
    (value.owner_user_uuid === undefined || isWorkspaceUuid(value.owner_user_uuid)) &&
    (value.participants_can_edit === undefined ||
      typeof value.participants_can_edit === "boolean") &&
    (value.participant_uuids === undefined ||
      (Array.isArray(value.participant_uuids) && value.participant_uuids.every(isWorkspaceUuid))) &&
    isEventPayload(value.payload)
  );
}
