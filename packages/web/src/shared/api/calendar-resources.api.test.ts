import { describe, expect, it, vi } from "vitest";
import {
  createCalendar,
  createEvent,
  deleteCalendar,
  deleteEvent,
  getEvent,
  listCalendars,
  listEvents,
  moveEvent,
  renameCalendar,
  updateEvent,
  WorkspaceCalendarResponseError,
} from "./calendar-resources.api";
import { MessengerApiError } from "./messenger-transport.internal";
import type { WorkspaceCalendarDto, WorkspaceCalendarEventDto } from "./calendar-resources.api";
import type { WorkspaceClientOptions } from "./workspace-client";

const calendarsPath = "/api/workspace/v1/calendar/calendars/";
const eventsPath = "/api/workspace/v1/calendar/events/";
const calendar: WorkspaceCalendarDto = {
  uuid: "1b4660ff-d505-414b-ab52-f185ed3acc96",
  name: "Personal",
  primary: false,
  read_only: false,
  external_account_uuid: null,
};
const event: WorkspaceCalendarEventDto = {
  uuid: "b96d21c0-6a1a-4bfc-a2ed-0c8b3275fefa",
  calendar_uuid: calendar.uuid,
  payload: {
    kind: "event",
    title: "Review",
    description: null,
    starts_at: "2026-12-04T10:00:00.000001Z",
    ends_at: "2026-12-04T10:00:00.000002Z",
  },
};
const day = { from: "2026-12-04T00:00:00Z", to: "2026-12-05T00:00:00Z", pageLimit: 1 };

function client(fetchImpl: typeof fetch) {
  return { accessToken: "fixture-token", fetchImpl };
}

describe("Calendar API reads", () => {
  it("loads one calendar page at a time and preserves an opaque marker", async () => {
    const marker = "0001+next/marker=";
    const imported = {
      ...calendar,
      uuid: "b51027f0-cd41-47b6-a7cb-b1186b093341",
      name: "Imported",
      external_account_uuid: "e660fcba-0007-4a2b-9072-4c325170bf41",
      read_only: true,
    };
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json([calendar], {
          headers: { "X-Pagination-Marker": marker, "X-Pagination-Limit": "1" },
        }),
      )
      .mockResolvedValueOnce(Response.json([imported]));

    const first = await listCalendars(client(fetchImpl), { pageLimit: 1 });
    expect(first).toEqual({ items: [calendar], pageLimit: 1, nextPageMarker: marker });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenNthCalledWith(
      1,
      `${calendarsPath}?page_limit=1`,
      expect.objectContaining({ method: "GET" }),
    );
    await expect(
      listCalendars(client(fetchImpl), { pageLimit: 1, pageMarker: first.nextPageMarker! }),
    ).resolves.toEqual({ items: [imported], pageLimit: null, nextPageMarker: null });
    expect(fetchImpl).toHaveBeenNthCalledWith(
      2,
      `${calendarsPath}?page_limit=1&page_marker=0001%2Bnext%2Fmarker%3D`,
      expect.anything(),
    );
  });

  it("loads event pages with strict overlap bounds and the optional calendar filter", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json([event], {
          headers: { "X-Pagination-Marker": event.uuid, "X-Pagination-Limit": "1" },
        }),
      )
      .mockResolvedValueOnce(Response.json([]));
    const options = { ...client(fetchImpl), baseUrl: "https://workspace.example/api/workspace/v1" };
    const query = { ...day, calendarUuid: calendar.uuid };

    const first = await listEvents(options, query);
    expect(first).toEqual({ items: [event], pageLimit: 1, nextPageMarker: event.uuid });
    await expect(
      listEvents(options, { ...query, pageMarker: first.nextPageMarker! }),
    ).resolves.toEqual({ items: [], pageLimit: null, nextPageMarker: null });

    const url = `https://workspace.example${eventsPath}`;
    const filters = `ends_after=${encodeURIComponent(day.from)}&starts_before=${encodeURIComponent(day.to)}&calendar_uuid=${calendar.uuid}`;
    expect(fetchImpl).toHaveBeenNthCalledWith(
      1,
      `${url}?page_limit=1&${filters}`,
      expect.anything(),
    );
    expect(fetchImpl).toHaveBeenNthCalledWith(
      2,
      `${url}?page_limit=1&page_marker=${event.uuid}&${filters}`,
      expect.anything(),
    );
  });

  it("passes the Workspace token provider and signal through the shared client", async () => {
    const controller = new AbortController();
    const getAccessToken = vi.fn().mockResolvedValue("active-token");
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json(event));

    await expect(
      getEvent({ ...client(fetchImpl), getAccessToken, signal: controller.signal }, event.uuid),
    ).resolves.toEqual(event);
    expect(getAccessToken).toHaveBeenCalledWith({ force: false, signal: controller.signal });
    expect(fetchImpl).toHaveBeenCalledWith(
      `${eventsPath}${event.uuid}`,
      expect.objectContaining({
        method: "GET",
        headers: expect.objectContaining({ Authorization: "Bearer active-token" }),
        signal: controller.signal,
      }),
    );
  });

  it("returns null for a missing event and surfaces collection and proxy 404s", async () => {
    const missing = () => Response.json({ type: "RecordNotFound" }, { status: 404 });
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(missing())
      .mockResolvedValueOnce(new Response("Unknown path", { status: 404 }))
      .mockResolvedValueOnce(missing());
    await expect(getEvent(client(fetchImpl), event.uuid)).resolves.toBeNull();
    await expect(getEvent(client(fetchImpl), event.uuid)).rejects.toMatchObject({ status: 404 });
    await expect(listEvents(client(fetchImpl), day)).rejects.toMatchObject({ status: 404 });
  });

  it("rejects malformed or mixed list responses instead of dropping bad rows", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ items: [] }))
      .mockResolvedValueOnce(Response.json([calendar, { ...calendar, read_only: "false" }]))
      .mockResolvedValueOnce(Response.json([event, { ...event, payload: { kind: "recurrence" } }]))
      .mockResolvedValueOnce(new Response("broken JSON"));

    for (let request = 0; request < 2; request++) {
      await expect(listCalendars(client(fetchImpl), { pageLimit: 1 })).rejects.toBeInstanceOf(
        WorkspaceCalendarResponseError,
      );
    }
    await expect(listEvents(client(fetchImpl), day)).rejects.toBeInstanceOf(
      WorkspaceCalendarResponseError,
    );
    await expect(getEvent(client(fetchImpl), event.uuid)).rejects.toBeInstanceOf(
      WorkspaceCalendarResponseError,
    );
  });

  it("rejects a different event UUID in the detail response", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json(event));
    await expect(getEvent(client(fetchImpl), calendar.uuid)).rejects.toBeInstanceOf(
      WorkspaceCalendarResponseError,
    );
  });

  it.each([
    { ...day, from: "2026-12-04T00:00:00+00:00" },
    { ...day, from: "2026-02-30T00:00:00Z" },
    { ...day, from: day.to },
    { ...day, from: "2026-12-06T00:00:00Z" },
    { ...day, from: "2026-12-05T00:00:00.000001Z" },
    { ...day, pageLimit: 0 },
    { ...day, pageLimit: 0.5 },
  ])("rejects an invalid event collection query %# before fetching", async (query) => {
    const fetchImpl = vi.fn<typeof fetch>();
    await expect(listEvents(client(fetchImpl), query)).rejects.toBeInstanceOf(TypeError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("preserves cancellation, network and HTTP errors separately from decoding errors", async () => {
    const abort = new DOMException("Cancelled", "AbortError");
    const network = new TypeError("Network failure");
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(abort)
      .mockRejectedValueOnce(network)
      .mockResolvedValueOnce(Response.json({ type: "PermissionDenied" }, { status: 403 }));

    await expect(getEvent(client(fetchImpl), event.uuid)).rejects.toBe(abort);
    await expect(getEvent(client(fetchImpl), event.uuid)).rejects.toBe(network);
    await expect(getEvent(client(fetchImpl), event.uuid)).rejects.toBeInstanceOf(MessengerApiError);
  });
});

describe("Calendar API writes", () => {
  it("creates with the caller's UUID, renames and deletes a calendar", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(calendar, { status: 201 }))
      .mockResolvedValueOnce(Response.json({ ...calendar, name: "Work" }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const createBody = { uuid: calendar.uuid, name: calendar.name };
    const options = client(fetchImpl);

    await expect(createCalendar(options, createBody)).resolves.toEqual(calendar);
    await expect(renameCalendar(options, calendar.uuid, "Work")).resolves.toEqual({
      ...calendar,
      name: "Work",
    });
    await expect(deleteCalendar(options, calendar.uuid)).resolves.toBeUndefined();
    expect(fetchImpl).toHaveBeenNthCalledWith(
      1,
      calendarsPath,
      expect.objectContaining({ method: "POST", body: JSON.stringify(createBody) }),
    );
    expect(fetchImpl).toHaveBeenNthCalledWith(
      2,
      `${calendarsPath}${calendar.uuid}`,
      expect.objectContaining({ method: "PUT", body: JSON.stringify({ name: "Work" }) }),
    );
    expect(fetchImpl).toHaveBeenNthCalledWith(
      3,
      `${calendarsPath}${calendar.uuid}`,
      expect.objectContaining({ method: "DELETE", body: undefined }),
    );
  });

  it("sends the full event payload on create and update, then moves and deletes separately", async () => {
    const createBody = {
      uuid: event.uuid,
      calendar_uuid: calendar.uuid,
      payload: event.payload,
    };
    const updated = {
      ...event,
      payload: { ...event.payload, title: "Updated", location: "Office" },
    };
    const destination = "e660fcba-0007-4a2b-9072-4c325170bf41";
    const moved = { ...updated, calendar_uuid: destination };
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(event, { status: 201 }))
      .mockResolvedValueOnce(Response.json(updated))
      .mockResolvedValueOnce(Response.json(moved))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const options = client(fetchImpl);

    await expect(createEvent(options, createBody)).resolves.toEqual(event);
    await expect(updateEvent(options, event.uuid, updated.payload)).resolves.toEqual(updated);
    await expect(moveEvent(options, event.uuid, destination)).resolves.toEqual(moved);
    await expect(deleteEvent(options, event.uuid)).resolves.toBeUndefined();
    expect(fetchImpl).toHaveBeenNthCalledWith(
      1,
      eventsPath,
      expect.objectContaining({ method: "POST", body: JSON.stringify(createBody) }),
    );
    expect(fetchImpl).toHaveBeenNthCalledWith(
      2,
      `${eventsPath}${event.uuid}`,
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ payload: updated.payload }),
      }),
    );
    expect(fetchImpl).toHaveBeenNthCalledWith(
      3,
      `${eventsPath}${event.uuid}/actions/move/invoke`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ calendar_uuid: destination }),
      }),
    );
    expect(fetchImpl).toHaveBeenNthCalledWith(
      4,
      `${eventsPath}${event.uuid}`,
      expect.objectContaining({ method: "DELETE", body: undefined }),
    );
  });

  it("preserves a server rejection and reports an invalid successful response as a contract error", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ type: "ValidationError" }, { status: 400 }))
      .mockResolvedValueOnce(Response.json(event));
    const options = client(fetchImpl);

    await expect(deleteCalendar(options, calendar.uuid)).rejects.toMatchObject({
      status: 400,
      data: { type: "ValidationError" },
    });
    await expect(
      moveEvent(options, event.uuid, "e660fcba-0007-4a2b-9072-4c325170bf41"),
    ).rejects.toBeInstanceOf(WorkspaceCalendarResponseError);
  });

  it.each([
    {
      name: "update",
      write: (options: WorkspaceClientOptions) => updateEvent(options, event.uuid, event.payload),
    },
    {
      name: "move",
      write: (options: WorkspaceClientOptions) => moveEvent(options, event.uuid, calendar.uuid),
    },
    {
      name: "delete",
      write: (options: WorkspaceClientOptions) => deleteEvent(options, event.uuid),
    },
  ])("does not repeat an ambiguous $name after losing the response", async ({ write }) => {
    const network = new TypeError("Network failure");
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(network);

    await expect(write(client(fetchImpl))).rejects.toBe(network);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
