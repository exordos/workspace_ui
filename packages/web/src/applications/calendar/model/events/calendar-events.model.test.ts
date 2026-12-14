import { describe, expect, it, vi } from "vitest";
import type { WorkspaceCalendarEventDto } from "~/shared/api/calendar-resource.types";
import type { WorkspaceClientOptions } from "~/shared/api/workspace-client";
import { calendarEventRangeKey, createCalendarEventsModel } from "./calendar-events.model";
import type { CalendarEventFields } from "./calendar-events.model";
import type { CalendarRange } from "../calendar-ranges.lib";
import type { CalendarRequestContext } from "../calendar-request.types";

const origin = "https://workspace.example.com";
const eventsPath = "/api/workspace/v1/calendar/events/";
const firstId = "11111111-1111-4111-8111-111111111111";
const secondId = "22222222-2222-4222-8222-222222222222";
const thirdId = "33333333-3333-4333-8333-333333333333";
const personalCalendar = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const otherCalendar = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

const iso = (day: number, clock = "00:00:00"): string =>
  `2026-12-${String(day).padStart(2, "0")}T${clock}Z`;

function range(from: number, to: number): CalendarRange {
  return { from: iso(from), to: iso(to) };
}

function event(
  id: string,
  startsAtUtc = iso(3, "12:00:00"),
  endsAtUtc = iso(3, "13:00:00"),
): WorkspaceCalendarEventDto {
  return {
    uuid: id,
    calendar_uuid: personalCalendar,
    payload: { kind: "event", title: id, starts_at: startsAtUtc, ends_at: endsAtUtc },
  };
}

function fields(dto = event(firstId)): CalendarEventFields {
  return {
    title: dto.payload.title,
    startsAtUtc: dto.payload.starts_at,
    endsAtUtc: dto.payload.ends_at,
    description: dto.payload.description ?? null,
    location: dto.payload.location ?? null,
  };
}

function page(items: readonly WorkspaceCalendarEventDto[], marker?: string): Response {
  return Response.json(items, {
    headers: marker === undefined ? undefined : { "X-Pagination-Marker": marker },
  });
}

function requestQuery(input: RequestInfo | URL | undefined): URLSearchParams {
  if (typeof input !== "string") throw new Error("Expected a Calendar request URL");
  return new URL(input).searchParams;
}

function fixture(
  canWrite: (id: string) => boolean = (id) => id === personalCalendar,
  {
    canCreateEvent,
    getAccessToken,
  }: {
    canCreateEvent?: (id: string) => boolean;
    getAccessToken?: WorkspaceClientOptions["getAccessToken"];
  } = {},
) {
  const fetchImpl = vi.fn<typeof fetch>();
  const lifetime = new AbortController();
  let generation = 0;
  let selection = 0;
  const model = createCalendarEventsModel({
    canWrite,
    canCreateEvent,
    signal: lifetime.signal,
    captureRequest(signal): CalendarRequestContext | null {
      if (signal?.aborted) return null;
      const startGeneration = generation;
      const startSelection = selection;
      const isSelectionCurrent = () => signal?.aborted !== true && startSelection === selection;
      return {
        options: {
          accessToken: "fixture-token",
          baseUrl: `${origin}/api/workspace/v1`,
          getAccessToken,
          fetchImpl,
          signal,
        },
        isSelectionCurrent,
        isInvalidated: () => !isSelectionCurrent() || startGeneration !== generation,
      };
    },
  });

  return {
    model,
    fetchImpl,
    abort: () => lifetime.abort(),
    switchAwayAndBack: () => {
      selection += 2;
      generation += 2;
    },
    refreshToken: () => {
      generation++;
    },
    rangeState: (value: CalendarRange) =>
      model.getSnapshot().ranges.get(calendarEventRangeKey(value)),
    detailsState: (id: string) => model.getSnapshot().details.get(id),
  };
}

describe("calendar event reading", () => {
  it("publishes complete pages together, with opaque cursors and strict microsecond boundaries", async () => {
    const { model, fetchImpl, rangeState } = fixture();
    const window = range(2, 4);
    const opaque = "search=1+2/marker";
    const secondPage = Promise.withResolvers<Response>();
    fetchImpl
      .mockResolvedValueOnce(page([event(secondId, iso(2, "00:00:00.000002"), iso(3))], opaque))
      .mockReturnValueOnce(secondPage.promise);

    model.openRange(window);
    const loading = model.retryRange(window);
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));
    expect(rangeState(window)).toMatchObject({ status: "loading", complete: false, events: [] });
    expect(requestQuery(fetchImpl.mock.calls[1]?.[0]).get("page_marker")).toBe(opaque);

    secondPage.resolve(
      page([
        event(firstId, iso(1, "23:59:59.999999"), iso(2, "00:00:00.000001")),
        event(thirdId, iso(1), iso(2)),
      ]),
    );
    await loading;
    expect(rangeState(window)).toMatchObject({
      status: "ready",
      complete: true,
      events: [{ id: firstId, endsAtUtc: iso(2, "00:00:00.000001") }, { id: secondId }],
    });
  });

  it("holds the previous result on a repeated marker or later-page error and recovers on retry", async () => {
    const { model, fetchImpl, rangeState } = fixture();
    const window = range(2, 4);
    fetchImpl.mockResolvedValueOnce(page([event(firstId)]));
    model.openRange(window);
    await model.retryRange(window);

    fetchImpl
      .mockResolvedValueOnce(page([event(secondId)], "repeat"))
      .mockResolvedValueOnce(page([], "repeat"));
    await model.retryRange(window);
    expect(rangeState(window)).toMatchObject({ status: "error", events: [{ id: firstId }] });
    expect(rangeState(window)?.error).toMatchObject({
      message: expect.stringMatching(/marker repeated/),
    });

    fetchImpl
      .mockResolvedValueOnce(page([event(secondId)], "next"))
      .mockRejectedValueOnce(new TypeError("Offline"));
    await model.retryRange(window);
    expect(rangeState(window)).toMatchObject({ status: "error", events: [{ id: firstId }] });

    fetchImpl.mockResolvedValueOnce(page([event(thirdId)]));
    await model.retryRange(window);
    expect(rangeState(window)).toMatchObject({
      status: "ready",
      events: [{ id: thirdId }],
      complete: true,
    });
  });

  it.each([401, 403])(
    "clears cached ranges and details after a collection HTTP %s",
    async (status) => {
      const { model, fetchImpl, rangeState, detailsState } = fixture();
      const week = range(2, 5);
      const agenda = range(3, 8);
      const cachedEvent = event(firstId);
      fetchImpl.mockImplementation(() => Promise.resolve(page([cachedEvent])));
      model.openRange(week);
      model.openRange(agenda);
      await Promise.all([model.retryRange(week), model.retryRange(agenda)]);
      model.openDetails(firstId);

      const previous = Promise.withResolvers<Response>();
      fetchImpl
        .mockReturnValueOnce(previous.promise)
        .mockResolvedValueOnce(page([event(secondId)], "next"))
        .mockImplementation(() =>
          Promise.resolve(Response.json({ detail: "Access denied" }, { status })),
        );
      const overlappingRetry = model.retryRange(agenda);
      await model.retryRange(week);

      previous.resolve(page([cachedEvent]));
      await overlappingRetry;
      for (const window of [week, agenda]) {
        expect(rangeState(window)).toMatchObject({
          status: "error",
          complete: false,
          events: [],
          error: { status },
        });
      }
      expect(detailsState(firstId)).toMatchObject({
        status: "error",
        event: null,
        accessDenied: true,
      });

      fetchImpl.mockImplementation(() => Promise.resolve(page([cachedEvent])));
      await model.retryRange(week);
      expect(rangeState(week)).toMatchObject({ status: "ready", events: [{ id: firstId }] });
    },
  );

  it("removes a detail denied by the server from the grid without hiding unrelated events", async () => {
    const { model, fetchImpl, rangeState, detailsState } = fixture();
    const week = range(2, 5);
    fetchImpl.mockResolvedValueOnce(page([event(firstId), event(secondId)]));
    model.openRange(week);
    await model.retryRange(week);
    model.openDetails(firstId);

    fetchImpl.mockResolvedValueOnce(Response.json({ detail: "Access denied" }, { status: 403 }));
    await model.retryDetails(firstId);
    expect(detailsState(firstId)).toMatchObject({
      status: "error",
      event: null,
      accessDenied: true,
    });
    expect(rangeState(week)?.events).toMatchObject([{ id: secondId }]);

    fetchImpl.mockRejectedValueOnce(new TypeError("Offline"));
    const retry = model.retryDetails(firstId);
    expect(detailsState(firstId)).toMatchObject({ status: "loading", accessDenied: true });
    await retry;
    expect(detailsState(firstId)).toMatchObject({ status: "error", accessDenied: true });

    fetchImpl
      .mockResolvedValueOnce(Response.json(event(firstId)))
      .mockResolvedValueOnce(page([event(firstId), event(secondId)]));
    await model.retryDetails(firstId);
    expect(detailsState(firstId)).toMatchObject({
      status: "ready",
      event: { id: firstId },
      accessDenied: false,
    });
  });

  it("fences an earlier overlapping GET and rechecks the affected window without reverting the record", async () => {
    const { model, fetchImpl, rangeState, detailsState } = fixture();
    const earlier = range(2, 5);
    const later = range(3, 8);
    const earlierResponse = Promise.withResolvers<Response>();
    const moved = event(firstId, iso(6), iso(7));
    fetchImpl
      .mockReturnValueOnce(earlierResponse.promise)
      .mockResolvedValueOnce(page([moved]))
      .mockResolvedValueOnce(page([]));

    model.openRange(earlier);
    model.openRange(later);
    await model.retryRange(later);
    model.openDetails(firstId);
    expect(detailsState(firstId)).toMatchObject({
      status: "ready",
      event: { startsAtUtc: iso(6) },
    });
    earlierResponse.resolve(page([event(firstId)]));
    await vi.waitFor(() =>
      expect(rangeState(earlier)).toMatchObject({ status: "ready", complete: true, events: [] }),
    );
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(rangeState(later)?.events).toMatchObject([{ id: firstId, startsAtUtc: iso(6) }]);
    expect(detailsState(firstId)?.event?.startsAtUtc).toBe(iso(6));
  });

  it("keeps independent memberships when a range omits an event present in another range", async () => {
    const { model, fetchImpl, rangeState } = fixture();
    const earlier = range(2, 5);
    const later = range(3, 8);
    fetchImpl
      .mockResolvedValueOnce(page([event(firstId)]))
      .mockResolvedValueOnce(page([event(firstId)]))
      .mockResolvedValueOnce(page([]));

    model.openRange(earlier);
    model.openRange(later);
    await Promise.all([model.retryRange(earlier), model.retryRange(later)]);
    await model.retryRange(earlier);
    expect(rangeState(earlier)?.events).toEqual([]);
    expect(rangeState(later)?.events).toMatchObject([{ id: firstId }]);
  });

  it("rechecks an empty earlier snapshot when a newer overlapping range proves a membership", async () => {
    const { model, fetchImpl, rangeState } = fixture();
    const earlier = range(2, 5);
    const later = range(3, 8);
    const old = Promise.withResolvers<Response>();
    const moved = event(firstId, iso(4), iso(5));
    fetchImpl
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce(page([moved]))
      .mockResolvedValueOnce(page([moved]));
    model.openRange(earlier);
    model.openRange(later);
    await model.retryRange(later);
    old.resolve(page([]));

    await vi.waitFor(() =>
      expect(rangeState(earlier)).toMatchObject({
        status: "ready",
        complete: true,
        events: [{ startsAtUtc: iso(4) }],
      }),
    );
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("rechecks a complete earlier range when a later range first discovers an overlapping event", async () => {
    const { model, fetchImpl, rangeState } = fixture();
    const earlier = range(2, 5);
    const later = range(3, 8);
    const newlyVisible = event(firstId, iso(4), iso(5));
    fetchImpl
      .mockResolvedValueOnce(page([]))
      .mockResolvedValueOnce(page([newlyVisible]))
      .mockResolvedValueOnce(page([newlyVisible]));
    model.openRange(earlier);
    await model.retryRange(earlier);
    expect(rangeState(earlier)).toMatchObject({ status: "ready", complete: true, events: [] });

    model.openRange(later);
    await model.retryRange(later);
    await vi.waitFor(() =>
      expect(rangeState(earlier)).toMatchObject({
        status: "ready",
        complete: true,
        events: [{ startsAtUtc: iso(4) }],
      }),
    );
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("retains open and last closed ranges, keeping a record until its open detail closes", async () => {
    const { model, fetchImpl, rangeState, detailsState } = fixture();
    const earlier = range(2, 5);
    const later = range(8, 10);
    fetchImpl
      .mockResolvedValueOnce(page([event(firstId)]))
      .mockResolvedValueOnce(page([]))
      .mockResolvedValueOnce(Response.json(event(firstId)));

    const releaseEarlier = model.openRange(earlier);
    const anotherEarlier = model.openRange(earlier);
    const releaseLater = model.openRange(later);
    await Promise.all([model.retryRange(earlier), model.retryRange(later)]);
    const releaseDetails = model.openDetails(firstId);
    expect(detailsState(firstId)?.event?.id).toBe(firstId);
    releaseEarlier();
    expect(rangeState(earlier)?.events).toMatchObject([{ id: firstId }]);
    anotherEarlier();
    expect(rangeState(earlier)?.events).toMatchObject([{ id: firstId }]);
    releaseLater();
    await Promise.resolve();
    expect(rangeState(earlier)).toBeUndefined();
    expect(detailsState(firstId)?.event?.id).toBe(firstId);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    releaseDetails();
    expect(detailsState(firstId)).toBeUndefined();

    model.openDetails(firstId);
    await model.retryDetails(firstId);
    expect(fetchImpl.mock.calls[2]?.[0]).toBe(`${origin}${eventsPath}${firstId}`);
  });

  it("reuses the previous range when React cleanup and reopening happen in one transition", async () => {
    const { model, fetchImpl, rangeState } = fixture();
    const earlier = range(2, 5);
    const later = range(8, 10);
    const currentResponse = Promise.withResolvers<Response>();
    fetchImpl
      .mockResolvedValueOnce(page([event(firstId)]))
      .mockReturnValueOnce(currentResponse.promise);

    const closeEarlier = model.openRange(earlier);
    await model.retryRange(earlier);
    closeEarlier();
    const closeLater = model.openRange(later);
    const loadingLater = model.retryRange(later);
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));

    closeLater();
    const closeReopened = model.openRange(earlier);
    await Promise.resolve();
    expect(fetchImpl.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(rangeState(earlier)).toMatchObject({ complete: true, events: [{ id: firstId }] });
    expect(model.getSnapshot().ranges.size).toBe(2);

    currentResponse.resolve(page([event(secondId, iso(8), iso(9))]));
    await loadingLater;
    expect(rangeState(later)?.events).toEqual([]);
    closeReopened();
    await Promise.resolve();
    expect(model.getSnapshot().ranges.size).toBe(1);
    expect(rangeState(later)).toBeUndefined();
  });

  it.each([
    ["page", () => page([event(firstId, iso(7), iso(9))], "stale-third-page")],
    ["error", () => Response.json({ type: "Forbidden" }, { status: 403 })],
  ] as const)(
    "aborts only the released range and ignores a late pagination %s after re-entry",
    async (_, lateResponse) => {
      const { model, fetchImpl, rangeState } = fixture();
      const evicted = range(1, 8);
      const retained = range(8, 15);
      const entering = range(15, 22);
      const oldPage = Promise.withResolvers<Response>();
      const retainedPage = Promise.withResolvers<Response>();
      const onAbort = vi.fn();
      fetchImpl
        .mockResolvedValueOnce(page([event(thirdId)], "second-page"))
        .mockImplementationOnce((_, options) => {
          options?.signal?.addEventListener("abort", onAbort, { once: true });
          return oldPage.promise;
        })
        .mockReturnValueOnce(retainedPage.promise)
        .mockResolvedValueOnce(page([]))
        .mockResolvedValueOnce(page([event(secondId)]));

      const closeEvicted = model.openRange(evicted);
      const closeShared = model.openRange(evicted);
      const oldLoad = model.retryRange(evicted);
      await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));
      expect(requestQuery(fetchImpl.mock.calls[1]?.[0]).get("page_marker")).toBe("second-page");
      expect(rangeState(evicted)?.events).toEqual([]);

      model.openRange(retained);
      const retainedLoad = model.retryRange(retained);
      await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(3));
      closeEvicted();
      expect(onAbort).not.toHaveBeenCalled();
      closeShared();
      expect(onAbort).toHaveBeenCalledOnce();
      expect(fetchImpl.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
      expect(fetchImpl.mock.calls[2]?.[1]?.signal?.aborted).toBe(false);

      const closeEntering = model.openRange(entering);
      await model.retryRange(entering);
      closeEntering();
      model.openRange(evicted);
      await model.retryRange(evicted);
      expect(requestQuery(fetchImpl.mock.calls[4]?.[0]).has("page_marker")).toBe(false);

      // Simulate a transport that still completes after receiving the abort signal.
      oldPage.resolve(lateResponse());
      await oldLoad;
      expect(rangeState(evicted)).toMatchObject({
        status: "ready",
        complete: true,
        events: [{ id: secondId }],
      });
      expect(rangeState(retained)).toMatchObject({ status: "loading", events: [] });

      retainedPage.resolve(page([event(thirdId, iso(10), iso(11))]));
      await retainedLoad;
      expect(rangeState(retained)).toMatchObject({
        status: "ready",
        complete: true,
        events: [{ id: thirdId }],
      });
      expect(fetchImpl).toHaveBeenCalledTimes(5);
    },
  );

  it("revalidates a closed range on reopening after invalidating the event cache", async () => {
    const { model, fetchImpl, rangeState } = fixture();
    const earlier = range(2, 5);
    const later = range(8, 10);
    const reopenedResponse = Promise.withResolvers<Response>();
    fetchImpl
      .mockResolvedValueOnce(page([event(firstId)]))
      .mockResolvedValueOnce(page([]))
      .mockResolvedValueOnce(page([]))
      .mockReturnValueOnce(reopenedResponse.promise);

    const closeEarlier = model.openRange(earlier);
    await model.retryRange(earlier);
    closeEarlier();
    const closeLater = model.openRange(later);
    await model.retryRange(later);

    model.invalidate();
    await model.refreshOpen();
    expect(fetchImpl.mock.calls.map(([url]) => requestQuery(url).get("ends_after"))).toEqual([
      earlier.from,
      later.from,
      later.from,
    ]);

    closeLater();
    model.openRange(earlier);
    expect(rangeState(earlier)).toMatchObject({
      status: "loading",
      complete: false,
      events: [{ id: firstId }],
    });
    reopenedResponse.resolve(page([]));
    await vi.waitFor(() =>
      expect(rangeState(earlier)).toMatchObject({ status: "ready", complete: true, events: [] }),
    );
    expect(requestQuery(fetchImpl.mock.calls[3]?.[0]).get("ends_after")).toBe(earlier.from);
  });

  it("discards a late response from A → B → A and accepts only a new request", async () => {
    const { model, fetchImpl, switchAwayAndBack, rangeState } = fixture();
    const window = range(2, 5);
    const old = Promise.withResolvers<Response>();
    fetchImpl.mockReturnValueOnce(old.promise).mockResolvedValueOnce(page([event(secondId)]));
    model.openRange(window);
    const oldLoad = model.retryRange(window);
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce());

    switchAwayAndBack();
    old.resolve(page([event(firstId)]));
    await oldLoad;
    expect(rangeState(window)).toMatchObject({ status: "idle", complete: false, events: [] });
    await model.retryRange(window);
    expect(rangeState(window)?.events).toMatchObject([{ id: secondId }]);
  });

  it("restarts pagination from the beginning in the same login after token refresh", async () => {
    const { model, fetchImpl, refreshToken, rangeState } = fixture();
    const window = range(2, 5);
    fetchImpl
      .mockImplementationOnce(() => {
        refreshToken();
        return Promise.resolve(page([event(firstId)], "untrusted-old-marker"));
      })
      .mockResolvedValueOnce(page([event(secondId)]));
    model.openRange(window);
    await model.retryRange(window);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(requestQuery(fetchImpl.mock.calls[1]?.[0]).has("page_marker")).toBe(false);
    expect(rangeState(window)?.events).toMatchObject([{ id: secondId }]);
  });

  it("immediately applies deletion and ignores responses started before invalidation", async () => {
    const { model, fetchImpl, rangeState, detailsState, abort } = fixture();
    const window = range(2, 5);
    const older = Promise.withResolvers<Response>();
    fetchImpl.mockResolvedValueOnce(page([event(firstId)])).mockReturnValueOnce(older.promise);
    model.openRange(window);
    await model.retryRange(window);
    model.openDetails(firstId);
    const pending = model.retryRange(window);
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));

    model.invalidate({ kind: "deleted", id: firstId });
    expect(rangeState(window)).toMatchObject({ complete: false, events: [] });
    expect(detailsState(firstId)).toMatchObject({ status: "missing", event: null });
    expect(fetchImpl.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
    older.resolve(page([event(firstId)]));
    await pending;
    expect(rangeState(window)?.events).toEqual([]);
    abort();
    expect(model.getSnapshot().ranges.size).toBe(0);
    expect(model.getSnapshot().details.size).toBe(0);
  });
});

describe("calendar event writes", () => {
  it("deduplicates double submit and reads by the original UUID after a lost create response", async () => {
    const { model, fetchImpl } = fixture();
    const created = event(firstId, iso(3, "12:00:00.000000"));
    fetchImpl
      .mockRejectedValueOnce(new TypeError("Connection lost"))
      .mockResolvedValueOnce(Response.json(created));
    const input = { id: firstId, calendarId: personalCalendar, ...fields() };
    const first = model.create(input);
    expect(model.create(input)).toBe(first);
    expect(model.getSnapshot().writing.has(firstId)).toBe(true);
    await expect(first).resolves.toMatchObject({ status: "confirmed", value: { id: firstId } });
    expect(model.getSnapshot().writing.size).toBe(0);
    expect(fetchImpl.mock.calls.map(([url, init]) => [url, init?.method])).toEqual([
      [`${origin}${eventsPath}`, "POST"],
      [`${origin}${eventsPath}${firstId}`, "GET"],
    ]);
    const body = fetchImpl.mock.calls[0]?.[1]?.body;
    if (typeof body !== "string") throw new Error("Expected a Calendar request body");
    expect(JSON.parse(body)).toMatchObject({ uuid: firstId });
  });

  it("retains an uncertain edit and rechecks without replaying the PUT", async () => {
    const { model, fetchImpl } = fixture();
    const edited = event(firstId, iso(5, "12:00:00"), iso(5, "13:00:00"));
    fetchImpl.mockResolvedValueOnce(Response.json(event(firstId)));
    const release = model.openDetails(firstId);
    await model.retryDetails(firstId);
    fetchImpl
      .mockRejectedValueOnce(new TypeError("Connection lost"))
      .mockRejectedValueOnce(new TypeError("Still offline"));

    await expect(model.update(firstId, fields(edited))).resolves.toMatchObject({
      status: "unknown",
    });
    release();
    fetchImpl.mockResolvedValueOnce(Response.json(edited));
    await expect(model.reconcileWrite(firstId)).resolves.toMatchObject({
      status: "confirmed",
      value: { startsAtUtc: iso(5, "12:00:00") },
    });
    expect(fetchImpl.mock.calls.map(([, init]) => init?.method)).toEqual([
      "GET",
      "PUT",
      "GET",
      "GET",
    ]);
  });

  it("does not borrow a new A → B → A selection before the submit microtask", async () => {
    const { model, fetchImpl, switchAwayAndBack } = fixture();
    const pending = model.create({ id: firstId, calendarId: personalCalendar, ...fields() });
    switchAwayAndBack();
    await expect(pending).resolves.toEqual({ status: "stale" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("requires write permission for both calendars and leaves a definite server rejection intact", async () => {
    const { model, fetchImpl, detailsState } = fixture();
    fetchImpl
      .mockResolvedValueOnce(Response.json(event(firstId)))
      .mockResolvedValueOnce(Response.json({ detail: "Forbidden" }, { status: 403 }));
    model.openDetails(firstId);
    await model.retryDetails(firstId);
    await expect(model.move(firstId, otherCalendar)).resolves.toMatchObject({ status: "failed" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await expect(model.remove(firstId)).resolves.toMatchObject({
      status: "failed",
      error: { status: 403 },
    });
    expect(detailsState(firstId)?.event?.calendarId).toBe(personalCalendar);
    expect(fetchImpl.mock.calls.map(([, init]) => init?.method)).toEqual(["GET", "DELETE"]);
  });

  it("applies a confirmed move and invalidates earlier reads before loading the new calendar state", async () => {
    const { model, fetchImpl, rangeState } = fixture(() => true);
    const window = range(2, 5);
    const old = event(firstId);
    const moved = { ...old, calendar_uuid: otherCalendar };
    const olderRead = Promise.withResolvers<Response>();
    fetchImpl
      .mockResolvedValueOnce(page([old]))
      .mockReturnValueOnce(olderRead.promise)
      .mockResolvedValueOnce(Response.json(moved))
      .mockResolvedValueOnce(page([moved]));
    model.openRange(window);
    await model.retryRange(window);
    const pending = model.retryRange(window);
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));

    await expect(model.move(firstId, otherCalendar)).resolves.toMatchObject({
      status: "confirmed",
    });
    olderRead.resolve(page([old]));
    await pending;
    await vi.waitFor(() =>
      expect(rangeState(window)).toMatchObject({
        complete: true,
        events: [{ calendarId: otherCalendar }],
      }),
    );
    expect(fetchImpl.mock.calls[2]?.[0]).toBe(
      `${origin}${eventsPath}${firstId}/actions/move/invoke`,
    );
  });
});

describe("CalDAV event creation", () => {
  const canCreateEvent = (id: string) => id === otherCalendar;
  const importedEvent = { ...event(firstId), calendar_uuid: otherCalendar };
  const input = { id: firstId, calendarId: otherCalendar, ...fields() };
  const missing = () => Response.json({ type: "RecordNotFound" }, { status: 404 });

  it("keeps creation permission separate from update, move and delete", async () => {
    const { model, fetchImpl } = fixture(undefined, { canCreateEvent });
    fetchImpl
      .mockResolvedValueOnce(Response.json(importedEvent))
      .mockResolvedValueOnce(Response.json(importedEvent));

    await expect(model.create(input)).resolves.toMatchObject({
      status: "confirmed",
      value: { calendarId: otherCalendar },
    });
    model.openDetails(firstId);
    await model.retryDetails(firstId);
    await expect(model.update(firstId, fields())).resolves.toMatchObject({ status: "failed" });
    await expect(model.move(firstId, personalCalendar)).resolves.toMatchObject({
      status: "failed",
    });
    await expect(model.remove(firstId)).resolves.toMatchObject({ status: "failed" });
    expect(fetchImpl.mock.calls.map(([, options]) => options?.method)).toEqual(["POST", "GET"]);
  });

  it("rechecks the connection permission when dispatch follows an async token", async () => {
    const token = Promise.withResolvers<string>();
    const started = Promise.withResolvers<void>();
    let active = true;
    const { model, fetchImpl } = fixture(undefined, {
      canCreateEvent: (id) => active && canCreateEvent(id),
      getAccessToken: () => {
        started.resolve();
        return token.promise;
      },
    });
    const saving = model.create(input);
    await started.promise;
    active = false;
    token.resolve("fixture-token");
    await expect(saving).resolves.toMatchObject({ status: "failed" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("requires fresh verification before repeating the original calendar and payload", async () => {
    const { model, fetchImpl } = fixture(undefined, { canCreateEvent });
    fetchImpl
      .mockRejectedValueOnce(new TypeError("Lost response"))
      .mockResolvedValueOnce(missing());

    const saving = model.create(input);
    expect(model.create(input)).toBe(saving);
    await expect(saving).resolves.toMatchObject({ status: "failed" });
    expect(model.canRetryVerifiedCreate(firstId)).toBe(true);
    expect(fetchImpl.mock.calls.map(([, options]) => options?.method)).toEqual(["POST", "GET"]);
    await expect(model.create({ ...input, title: "Changed title" })).resolves.toMatchObject({
      status: "failed",
    });
    await expect(model.create({ ...input, calendarId: personalCalendar })).resolves.toMatchObject({
      status: "failed",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    fetchImpl.mockResolvedValueOnce(missing()).mockResolvedValueOnce(Response.json(importedEvent));
    await expect(
      model.create({ ...input, startsAtUtc: iso(3, "12:00:00.000000") }),
    ).resolves.toMatchObject({ status: "confirmed" });
    expect(fetchImpl.mock.calls.map(([, options]) => options?.method)).toEqual([
      "POST",
      "GET",
      "GET",
      "POST",
    ]);
    expect(fetchImpl.mock.calls[0]?.[1]?.body).toBe(fetchImpl.mock.calls[3]?.[1]?.body);
    expect(model.canRetryVerifiedCreate(firstId)).toBe(false);
  });

  it("settles a delayed provider creation from GET without repeating the POST", async () => {
    const { model, fetchImpl } = fixture(undefined, { canCreateEvent });
    fetchImpl
      .mockRejectedValueOnce(new TypeError("Lost response"))
      .mockResolvedValueOnce(missing())
      .mockResolvedValueOnce(Response.json(importedEvent));
    await expect(model.create(input)).resolves.toMatchObject({ status: "failed" });

    await expect(model.create(input)).resolves.toMatchObject({ status: "confirmed" });
    expect(fetchImpl.mock.calls.map(([, options]) => options?.method)).toEqual([
      "POST",
      "GET",
      "GET",
    ]);
    expect(model.canRetryVerifiedCreate(firstId)).toBe(false);
  });

  it("ends the verified retry when the form discards it", async () => {
    const { model, fetchImpl } = fixture(undefined, { canCreateEvent });
    fetchImpl
      .mockRejectedValueOnce(new TypeError("Lost response"))
      .mockResolvedValueOnce(missing());
    await model.create(input);
    expect(model.canRetryVerifiedCreate(firstId)).toBe(true);
    model.discardVerifiedCreate(firstId);
    expect(model.canRetryVerifiedCreate(firstId)).toBe(false);
    await expect(model.reconcileWrite(firstId)).resolves.toMatchObject({ status: "failed" });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("keeps a differing provider event available without enabling the verified create retry", async () => {
    const { model, fetchImpl } = fixture(undefined, { canCreateEvent });
    const changed = {
      ...importedEvent,
      payload: { ...importedEvent.payload, title: "Changed on provider" },
    };
    fetchImpl
      .mockRejectedValueOnce(new TypeError("Lost response"))
      .mockResolvedValueOnce(Response.json(changed));

    await expect(model.create(input)).resolves.toMatchObject({ status: "failed" });
    expect(model.canRetryVerifiedCreate(firstId)).toBe(false);
    expect(model.hasVerifiedCreateConflict(firstId)).toBe(true);
    await expect(model.create({ ...input, title: "Edit draft" })).resolves.toMatchObject({
      status: "failed",
    });
    model.discardVerifiedCreate(firstId);
    expect(model.hasVerifiedCreateConflict(firstId)).toBe(false);
    fetchImpl.mockResolvedValueOnce(Response.json(changed));
    const closeDetails = model.openDetails(firstId);
    await vi.waitFor(() => {
      expect(model.getSnapshot().details.get(firstId)?.event?.title).toBe("Changed on provider");
    });
    closeDetails();
    expect(fetchImpl.mock.calls.map(([, options]) => options?.method)).toEqual([
      "POST",
      "GET",
      "GET",
    ]);
  });

  it("never reconciles or publishes a provider write from an ended selection", async () => {
    const { model, fetchImpl, switchAwayAndBack } = fixture(undefined, { canCreateEvent });
    const response = Promise.withResolvers<Response>();
    fetchImpl.mockReturnValueOnce(response.promise);
    const saving = model.create(input);
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce());
    switchAwayAndBack();
    response.resolve(Response.json(importedEvent));
    await expect(saving).resolves.toEqual({ status: "stale" });
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(model.canRetryVerifiedCreate(firstId)).toBe(false);
  });
});
