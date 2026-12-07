import { isWorkspaceUuid } from "~/shared/lib/workspace-reference-urn.lib";
import { isCalendar, isCalendarEvent } from "./calendar-resource.types";
import type { WorkspaceCalendarDto, WorkspaceCalendarEventDto } from "./calendar-resource.types";
import type { WorkspaceMessengerRawEventDto } from "./messenger.types";

type CalendarRealtimeChange =
  | {
      kind: "calendar.calendar.created" | "calendar.calendar.updated";
      snapshot: WorkspaceCalendarDto;
    }
  | {
      kind: "calendar.event.created" | "calendar.event.updated";
      snapshot: WorkspaceCalendarEventDto;
    }
  | { kind: "calendar.calendar.deleted"; snapshot: { uuid: string } }
  | { kind: "calendar.event.deleted"; snapshot: { uuid: string; calendar_uuid?: string } }
  | {
      kind: "external_account.created" | "external_account.updated" | "external_account.deleted";
      snapshot: { provider: "caldav"; uuid: string };
    };

export type WorkspaceCalendarRealtimeEvent = {
  type: "calendar";
  project_id: string;
  user_uuid: string;
  epoch_version: number;
} & (CalendarRealtimeChange | { kind: "calendar.invalidated"; target: "catalog" | "events" });

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

function matchesSnapshotOwner(snapshot: unknown, projectId: string, userUuid: string): boolean {
  if (!isRecord(snapshot)) return true;
  return (
    (snapshot.project_id === undefined || snapshot.project_id === projectId) &&
    (snapshot.user_uuid === undefined || snapshot.user_uuid === userUuid) &&
    (snapshot.owner_user_uuid === undefined || snapshot.owner_user_uuid === userUuid)
  );
}

function decodeCalendarChange(kind: unknown, snapshot: unknown): CalendarRealtimeChange | null {
  switch (kind) {
    case "calendar.calendar.created":
    case "calendar.calendar.updated":
      return isCalendar(snapshot) ? { kind, snapshot } : null;
    case "calendar.event.created":
    case "calendar.event.updated":
      return isCalendarEvent(snapshot) ? { kind, snapshot } : null;
    case "calendar.calendar.deleted":
      return isRecord(snapshot) && isWorkspaceUuid(snapshot.uuid)
        ? { kind, snapshot: { uuid: snapshot.uuid } }
        : null;
    case "calendar.event.deleted": {
      if (!isRecord(snapshot) || !isWorkspaceUuid(snapshot.uuid)) return null;
      const { uuid, calendar_uuid } = snapshot;
      if (calendar_uuid === undefined) return { kind, snapshot: { uuid } };
      return isWorkspaceUuid(calendar_uuid) ? { kind, snapshot: { uuid, calendar_uuid } } : null;
    }
    case "external_account.created":
    case "external_account.updated":
    case "external_account.deleted":
      return isRecord(snapshot) && snapshot.provider === "caldav" && isWorkspaceUuid(snapshot.uuid)
        ? { kind, snapshot: { uuid: snapshot.uuid, provider: "caldav" } }
        : null;
    default:
      return null;
  }
}

export function normalizeWorkspaceCalendarEvent(
  event: WorkspaceMessengerRawEventDto,
): WorkspaceCalendarRealtimeEvent | null {
  const { action, object_type, payload, project_id, user_uuid, epoch_version } = event;
  if (
    event.schema_version !== 1 ||
    (action !== "created" && action !== "updated" && action !== "deleted")
  ) {
    return null;
  }

  if (
    object_type !== "calendar" &&
    object_type !== "calendar_event" &&
    object_type !== "external_account"
  )
    return null;
  const resource = object_type === "calendar_event" ? "event" : object_type;
  const namespace = resource === "external_account" ? resource : `calendar.${resource}`;
  if (payload.kind !== `${namespace}.${action}`) return null;
  if (!matchesSnapshotOwner(payload.snapshot, project_id, user_uuid)) return null;

  const owner = { type: "calendar", project_id, user_uuid, epoch_version } as const;
  const change = decodeCalendarChange(payload.kind, payload.snapshot);
  if (change == null || change.snapshot.uuid !== payload.uuid) {
    if (resource === "external_account") return null;
    // Keep the owner cursor moving and ask Calendar to recheck the affected collection.
    return {
      ...owner,
      kind: "calendar.invalidated",
      target: resource === "calendar" ? "catalog" : "events",
    };
  }
  return { ...owner, ...change };
}

export function isWorkspaceCalendarRealtimeEvent(
  value: unknown,
): value is WorkspaceCalendarRealtimeEvent {
  if (
    !isRecord(value) ||
    value.type !== "calendar" ||
    !isWorkspaceUuid(value.project_id) ||
    !isWorkspaceUuid(value.user_uuid) ||
    typeof value.epoch_version !== "number" ||
    !Number.isInteger(value.epoch_version) ||
    value.epoch_version < 0
  ) {
    return false;
  }
  if (value.kind === "calendar.invalidated") {
    return value.target === "catalog" || value.target === "events";
  }
  return (
    matchesSnapshotOwner(value.snapshot, value.project_id, value.user_uuid) &&
    decodeCalendarChange(value.kind, value.snapshot) != null
  );
}
