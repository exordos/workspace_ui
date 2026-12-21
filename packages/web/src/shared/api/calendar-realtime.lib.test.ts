import { describe, expect, it, vi } from "vitest";
import {
  normalizeWorkspaceRestEvent,
  normalizeWorkspaceWebSocketFrame,
  parseWorkspaceWebSocketFrame,
} from "./messenger-realtime.api";
import { isWorkspaceRealtimeEvent } from "./messenger.types";
import { getEventsPage } from "./workspace-client";
import type { WorkspaceMessengerRawEventDto } from "./messenger.types";

const projectId = "1b4660ff-d505-414b-ab52-f185ed3acc96";
const userId = "e660fcba-0007-4a2b-9072-4c325170bf41";
const calendarId = "b96d21c0-6a1a-4bfc-a2ed-0c8b3275fefa";
const eventId = "302feefc-a03f-4aa3-8cee-c3d297e8335d";
const anotherOwnerId = "b51027f0-cd41-47b6-a7cb-b1186b093341";
const createdAt = "2026-12-04T10:00:00.001234Z";
const updatedAt = "2026-12-04T10:00:00.002345Z";
const owner = { project_id: projectId, user_uuid: userId, epoch_version: 3 };

const calendar = {
  uuid: calendarId,
  name: "Personal",
  external_account_uuid: null,
  primary: false,
  read_only: false,
  project_id: projectId,
  created_at: createdAt,
  updated_at: updatedAt,
};
const event = {
  uuid: eventId,
  calendar_uuid: calendarId,
  project_id: projectId,
  created_at: createdAt,
  updated_at: updatedAt,
  payload: {
    kind: "event",
    title: "Review",
    starts_at: "2026-12-04T10:00:00.000001Z",
    ends_at: "2026-12-04T10:00:00.000002Z",
    description: null,
    location: null,
  },
};

function envelope(
  resource: "calendar" | "event",
  action: "created" | "updated" | "deleted",
  snapshot: unknown,
): WorkspaceMessengerRawEventDto {
  return {
    uuid: "192cbd48-98e9-4cca-9011-f077a38cfb71",
    schema_version: 1,
    ...owner,
    object_type: resource === "calendar" ? "calendar" : "calendar_event",
    action,
    payload: {
      kind: `calendar.${resource}.${action}`,
      uuid: resource === "calendar" ? calendarId : eventId,
      snapshot,
    },
    created_at: createdAt,
    updated_at: updatedAt,
  };
}

function viaWebSocket(raw: unknown) {
  return normalizeWorkspaceWebSocketFrame(parseWorkspaceWebSocketFrame(JSON.stringify(raw)));
}

function accountEnvelope(
  action: "created" | "updated" | "deleted",
  snapshot: unknown,
): WorkspaceMessengerRawEventDto {
  return {
    ...envelope("calendar", action, snapshot),
    object_type: "external_account",
    payload: { kind: `external_account.${action}`, uuid: calendarId, snapshot },
  };
}

describe("Workspace Calendar realtime", () => {
  it("accepts a participant snapshot only for its intended project and audience", () => {
    const snapshot = { ...event, owner_user_uuid: anotherOwnerId, participant_uuids: [userId] };
    const raw = envelope("event", "updated", snapshot);
    expect(normalizeWorkspaceRestEvent(raw)).toEqual({
      type: "calendar",
      ...owner,
      kind: "calendar.event.updated",
      snapshot,
    });
    expect(isWorkspaceRealtimeEvent(viaWebSocket(raw))).toBe(true);
    for (const override of [
      { participant_uuids: [] },
      { project_id: anotherOwnerId },
      { user_uuid: anotherOwnerId },
    ]) {
      expect(
        normalizeWorkspaceRestEvent(envelope("event", "updated", { ...snapshot, ...override })),
      ).toBeNull();
    }
  });

  it.each([
    { resource: "calendar", action: "created", snapshot: calendar },
    { resource: "calendar", action: "updated", snapshot: calendar },
    { resource: "event", action: "created", snapshot: event },
    { resource: "event", action: "updated", snapshot: event },
  ] as const)(
    "shares normalization of $resource.$action across REST and WebSocket",
    ({ resource, action, snapshot }) => {
      const raw = envelope(resource, action, snapshot);
      const expected = { type: "calendar", ...owner, kind: raw.payload.kind, snapshot };
      expect(normalizeWorkspaceRestEvent(raw)).toEqual(expected);
      expect(viaWebSocket(raw)).toEqual(expected);
      expect(isWorkspaceRealtimeEvent(expected)).toBe(true);
    },
  );

  it.each([
    { resource: "calendar", rawSnapshot: calendar, expectedSnapshot: { uuid: calendarId } },
    {
      resource: "calendar",
      rawSnapshot: { uuid: calendarId },
      expectedSnapshot: { uuid: calendarId },
    },
    {
      resource: "event",
      rawSnapshot: event,
      expectedSnapshot: { uuid: eventId, calendar_uuid: calendarId },
    },
    { resource: "event", rawSnapshot: { uuid: eventId }, expectedSnapshot: { uuid: eventId } },
  ] as const)(
    "decodes the identity of a deleted $resource from either snapshot shape %#",
    ({ resource, rawSnapshot, expectedSnapshot }) => {
      const raw = envelope(resource, "deleted", rawSnapshot);
      const expected = {
        type: "calendar",
        ...owner,
        kind: raw.payload.kind,
        snapshot: expectedSnapshot,
      };
      expect(normalizeWorkspaceRestEvent(raw)).toEqual(expected);
      expect(viaWebSocket(raw)).toEqual(expected);
      expect(isWorkspaceRealtimeEvent(expected)).toBe(true);
    },
  );

  it("keeps malformed known calendar events available to catch-up as owner invalidations", async () => {
    const good = envelope("event", "created", event);
    const badSnapshot = envelope("calendar", "updated", { uuid: calendarId });
    const badUuid = {
      ...good,
      payload: { ...good.payload, kind: "calendar.event.deleted", uuid: "broken UUID" },
      action: "deleted",
    };
    const mismatchingUuid = envelope("event", "deleted", { uuid: calendarId });
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json([badSnapshot, badUuid, mismatchingUuid, good]));
    const result = await getEventsPage({ accessToken: "fixture-token", fetchImpl });

    const catalogRefresh = {
      type: "calendar",
      ...owner,
      kind: "calendar.invalidated",
      target: "catalog",
    };
    const eventRefresh = {
      type: "calendar",
      ...owner,
      kind: "calendar.invalidated",
      target: "events",
    };
    expect(result.items.map(normalizeWorkspaceRestEvent)).toEqual([
      catalogRefresh,
      eventRefresh,
      eventRefresh,
      { type: "calendar", ...owner, kind: "calendar.event.created", snapshot: event },
    ]);
    expect(viaWebSocket(badSnapshot)).toEqual(catalogRefresh);
    expect(viaWebSocket(badUuid)).toEqual(eventRefresh);
    expect(viaWebSocket(mismatchingUuid)).toEqual(eventRefresh);
    expect(isWorkspaceRealtimeEvent(catalogRefresh)).toBe(true);
    expect(isWorkspaceRealtimeEvent(eventRefresh)).toBe(true);
  });

  it("skips Calendar object/action mismatches, unknown kinds, and a mismatched snapshot owner", () => {
    const raw = envelope("event", "created", event);
    const ignored = [
      { ...raw, object_type: "calendar" },
      { ...raw, object_type: "mail_message" },
      { ...raw, action: "deleted" },
      { ...raw, payload: { ...raw.payload, kind: "calendar.event.folded" } },
      { ...raw, schema_version: 2 },
      envelope("event", "created", { ...event, project_id: anotherOwnerId }),
      envelope("event", "created", { ...event, owner_user_uuid: anotherOwnerId }),
    ];
    for (const candidate of ignored) {
      expect(normalizeWorkspaceRestEvent(candidate)).toBeNull();
      expect(viaWebSocket(candidate)).toBeNull();
    }
  });

  it("does not give a malformed routing owner an invalidation", () => {
    const raw = envelope("event", "deleted", null);
    for (const candidate of [
      { ...raw, project_id: "unknown" },
      { ...raw, user_uuid: "unknown" },
    ]) {
      expect(normalizeWorkspaceRestEvent(candidate)).toBeNull();
      expect(() => viaWebSocket(candidate)).toThrow(TypeError);
    }
  });

  it.each(["created", "updated", "deleted"] as const)(
    "ignores legacy external_account.%s events on both transports",
    async (action) => {
      const raw = accountEnvelope(action, { uuid: calendarId, provider: "caldav" });
      const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json([raw]));
      const response = await getEventsPage({ accessToken: "fixture-token", fetchImpl });
      expect(response.items.map(normalizeWorkspaceRestEvent)).toEqual([null]);
      expect(viaWebSocket(raw)).toBeNull();
      expect(
        isWorkspaceRealtimeEvent({
          type: "calendar",
          ...owner,
          kind: raw.payload.kind,
          snapshot: raw.payload.snapshot,
        }),
      ).toBe(false);
    },
  );

  it("ignores settings-free updates for other providers and mismatched account identity", () => {
    const snapshot = { uuid: calendarId, provider: "caldav", project_id: projectId };
    const candidates = [
      accountEnvelope("updated", { ...snapshot, provider: "imap_smtp" }),
      accountEnvelope("updated", { ...snapshot, provider: "zulip" }),
      accountEnvelope("updated", { ...snapshot, provider: "caldav-other" }),
      accountEnvelope("updated", { ...snapshot, uuid: eventId }),
      accountEnvelope("updated", { ...snapshot, project_id: anotherOwnerId }),
      accountEnvelope("updated", { ...snapshot, user_uuid: anotherOwnerId }),
      { ...accountEnvelope("updated", snapshot), action: "created" },
    ];
    for (const raw of candidates) {
      expect(normalizeWorkspaceRestEvent(raw)).toBeNull();
      expect(viaWebSocket(raw)).toBeNull();
    }
  });
});
