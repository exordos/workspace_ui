import { describe, expect, it, vi } from "vitest";
import type { WorkspaceCalendarDto } from "~/shared/api/calendar-resources.api";
import { createCalendarCatalog } from "./calendars.model";
import type { CaptureCalendarRequest } from "../calendar-request.types";

const calendar: WorkspaceCalendarDto = {
  uuid: "1b4660ff-d505-414b-ab52-f185ed3acc96",
  name: "Personal",
  primary: false,
  read_only: false,
};
const imported: WorkspaceCalendarDto = {
  uuid: "b96d21c0-6a1a-4bfc-a2ed-0c8b3275fefa",
  name: "Imported",
  primary: false,
  read_only: false,
  external_account_uuid: "b51027f0-cd41-47b6-a7cb-b1186b093341",
};
const readOnly: WorkspaceCalendarDto = {
  uuid: "e660fcba-0007-4a2b-9072-4c325170bf41",
  name: "Read only",
  primary: true,
  read_only: true,
};
const second = { ...calendar, uuid: "302feefc-a03f-4aa3-8cee-c3d297e8335d", name: "Second" };

function page(calendars: readonly WorkspaceCalendarDto[], next?: string): Response {
  return Response.json(calendars, {
    headers: next === undefined ? undefined : { "X-Pagination-Marker": next },
  });
}

function setup(fetchImpl: typeof fetch, lifetime?: AbortSignal) {
  let selection = 0;
  let generation = 0;
  const captureRequest: CaptureCalendarRequest = (signal) => {
    const requestSelection = selection;
    const requestGeneration = generation;
    const isSelectionCurrent = () => signal?.aborted !== true && selection === requestSelection;
    return {
      options: { accessToken: "fixture-token", fetchImpl, signal },
      isInvalidated: () => !isSelectionCurrent() || generation !== requestGeneration,
      isSelectionCurrent,
    };
  };
  return {
    catalog: createCalendarCatalog(captureRequest, lifetime),
    returnToOwner: () => {
      selection += 2;
    },
    rotateCredentials: () => {
      generation++;
    },
  };
}

describe("Calendar catalog reads", () => {
  it("publishes only a complete paginated catalog and deduplicates UUIDs", async () => {
    const next = Promise.withResolvers<Response>();
    const marker = "0001+opaque/marker=";
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(page([calendar], marker))
      .mockReturnValueOnce(next.promise);
    const { catalog } = setup(fetchImpl);

    expect(catalog.getSnapshot()).toMatchObject({ status: "idle", isComplete: false });
    const pending = catalog.load();
    expect(catalog.load()).toBe(pending);
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));
    expect(catalog.getSnapshot()).toMatchObject({
      status: "loading",
      isComplete: false,
      calendars: new Map(),
    });
    expect(fetchImpl).toHaveBeenNthCalledWith(
      2,
      `/api/workspace/v1/calendar/calendars/?page_limit=100&page_marker=${encodeURIComponent(marker)}`,
      expect.anything(),
    );

    next.resolve(page([{ ...calendar, name: "Renamed" }, imported, readOnly]));
    await expect(pending).resolves.toBe(true);
    const state = catalog.getSnapshot();
    expect(state).toMatchObject({ status: "ready", isComplete: true, error: null });
    expect([...state.calendars.keys()]).toEqual([calendar.uuid, imported.uuid, readOnly.uuid]);
    expect(state.calendars.get(calendar.uuid)).toMatchObject({
      name: "Renamed",
      externalAccountId: null,
    });
    expect(state.calendars.get(imported.uuid)).toMatchObject({
      externalAccountId: imported.external_account_uuid,
    });
    expect(catalog.canWrite(calendar.uuid)).toBe(true);
    expect(catalog.canWrite(imported.uuid)).toBe(false);
    expect(catalog.canWrite(readOnly.uuid)).toBe(false);
  });

  it("retains the last complete catalog after a page error or cycle, then recovers to confirmed empty", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(page([calendar]))
      .mockResolvedValueOnce(page([imported], "first"))
      .mockRejectedValueOnce(new TypeError("Network failure"))
      .mockResolvedValueOnce(page([imported], "first"))
      .mockResolvedValueOnce(page([readOnly], "second"))
      .mockResolvedValueOnce(page([], "first"))
      .mockResolvedValueOnce(page([]));
    const { catalog } = setup(fetchImpl);
    await expect(catalog.load()).resolves.toBe(true);
    const previous = catalog.getSnapshot().calendars;

    await expect(catalog.load()).resolves.toBe(false);
    expect(catalog.getSnapshot()).toMatchObject({ status: "error", isComplete: true });
    expect(catalog.getSnapshot().calendars).toBe(previous);
    await expect(catalog.load()).resolves.toBe(false);
    expect(catalog.getSnapshot().error).toMatchObject({
      message: "Calendar page marker did not advance",
    });
    expect(catalog.getSnapshot().calendars).toBe(previous);

    await expect(catalog.load()).resolves.toBe(true);
    expect(catalog.getSnapshot()).toMatchObject({
      status: "ready",
      isComplete: true,
      calendars: new Map(),
      error: null,
    });
  });

  it("clears the catalog if Workspace denies its access", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(page([calendar]))
      .mockResolvedValueOnce(Response.json({ type: "PermissionDenied" }, { status: 403 }));
    const { catalog } = setup(fetchImpl);
    await catalog.load();

    await expect(catalog.load()).resolves.toBe(false);
    expect(catalog.getSnapshot()).toMatchObject({
      status: "error",
      isComplete: false,
      calendars: new Map(),
    });
    expect(catalog.canWrite(calendar.uuid)).toBe(false);
  });

  it("rejects an older read after returning to the same owner", async () => {
    const old = Promise.withResolvers<Response>();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce(page([imported]));
    const { catalog, returnToOwner } = setup(fetchImpl);
    const older = catalog.load();
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1));
    returnToOwner();

    await expect(catalog.load()).resolves.toBe(true);
    old.resolve(page([calendar], "unused"));
    await expect(older).resolves.toBe(false);
    expect([...catalog.getSnapshot().calendars.keys()]).toEqual([imported.uuid]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });

  it("fences an in-flight read immediately on invalidation and permits a fresh load", async () => {
    const old = Promise.withResolvers<Response>();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(page([calendar]))
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce(page([imported]));
    const { catalog } = setup(fetchImpl);
    await catalog.load();
    const older = catalog.load();
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));

    catalog.invalidate();
    expect(fetchImpl.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
    expect(catalog.getSnapshot()).toMatchObject({ status: "idle", isComplete: false });
    expect(catalog.canWrite(calendar.uuid)).toBe(false);
    await expect(catalog.load()).resolves.toBe(true);
    old.resolve(page([calendar]));
    await expect(older).resolves.toBe(false);
    expect([...catalog.getSnapshot().calendars.keys()]).toEqual([imported.uuid]);
  });

  it("uses a fresh credential generation after discarding its old read", async () => {
    const old = Promise.withResolvers<Response>();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce(page([imported]));
    const { catalog, rotateCredentials } = setup(fetchImpl);
    const pending = catalog.load();
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1));

    rotateCredentials();
    old.resolve(page([calendar]));
    await expect(pending).resolves.toBe(true);
    expect([...catalog.getSnapshot().calendars.keys()]).toEqual([imported.uuid]);
  });

  it("clears and aborts work when the login lifetime ends", async () => {
    const lifetime = new AbortController();
    const old = Promise.withResolvers<Response>();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(page([calendar]))
      .mockReturnValueOnce(old.promise);
    const { catalog } = setup(fetchImpl, lifetime.signal);
    await catalog.load();
    const pending = catalog.load();
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));

    lifetime.abort();
    old.resolve(page([imported]));
    await expect(pending).resolves.toBe(false);
    await expect(catalog.load()).resolves.toBe(false);
    await expect(catalog.create({ id: second.uuid, name: second.name })).resolves.toEqual({
      status: "stale",
    });
    expect(catalog.getSnapshot()).toMatchObject({
      status: "idle",
      isComplete: false,
      calendars: new Map(),
    });
    expect(fetchImpl.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
  });
});

describe("Calendar catalog writes", () => {
  it("keeps the first confirmed personal calendar selected if the catalog refresh fails", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(page([imported, readOnly]))
      .mockResolvedValueOnce(Response.json(calendar, { status: 201 }))
      .mockRejectedValueOnce(new TypeError("Network failure"));
    const { catalog } = setup(fetchImpl);
    await catalog.load();

    await expect(
      catalog.create({ id: calendar.uuid, name: ` ${calendar.name} ` }),
    ).resolves.toMatchObject({
      status: "confirmed",
      value: { id: calendar.uuid, name: calendar.name },
    });
    await vi.waitFor(() => expect(catalog.getSnapshot().status).toBe("error"));
    expect(catalog.getSnapshot()).toMatchObject({
      isComplete: true,
      preferredCalendarId: calendar.uuid,
    });
    expect(catalog.canWrite(calendar.uuid)).toBe(true);
    expect(catalog.canWrite(imported.uuid)).toBe(false);
  });

  it("denies imported and read-only writes and preserves the catalog after a server rejection", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(page([calendar, imported, readOnly]))
      .mockResolvedValueOnce(Response.json({ type: "ValidationError" }, { status: 400 }));
    const { catalog } = setup(fetchImpl);
    await catalog.load();

    await expect(catalog.rename(imported.uuid, "New name")).resolves.toMatchObject({
      status: "failed",
    });
    await expect(catalog.remove(readOnly.uuid)).resolves.toMatchObject({ status: "failed" });
    await expect(catalog.create({ id: second.uuid, name: " " })).resolves.toMatchObject({
      status: "failed",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await expect(catalog.remove(calendar.uuid)).resolves.toMatchObject({
      status: "failed",
      error: { status: 400 },
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(catalog.getSnapshot().calendars.has(calendar.uuid)).toBe(true);
  });

  it("deduplicates the same calendar write and lets a different calendar write proceed", async () => {
    const first = Promise.withResolvers<Response>();
    const next = Promise.withResolvers<Response>();
    const renamed = { ...calendar, name: "New name" };
    const renamedSecond = { ...second, name: "Second name" };
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(page([calendar, second]))
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(next.promise)
      .mockImplementation(() => Promise.resolve(page([renamed, renamedSecond])));
    const { catalog } = setup(fetchImpl);
    await catalog.load();

    const firstWrite = catalog.rename(calendar.uuid, renamed.name);
    expect(catalog.rename(calendar.uuid, renamed.name)).toBe(firstWrite);
    await expect(catalog.remove(calendar.uuid)).resolves.toMatchObject({ status: "failed" });
    const secondWrite = catalog.rename(second.uuid, renamedSecond.name);
    expect([...catalog.getSnapshot().writing]).toEqual([calendar.uuid, second.uuid]);
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(3));

    next.resolve(Response.json(renamedSecond));
    first.resolve(Response.json(renamed));
    await expect(firstWrite).resolves.toMatchObject({ status: "confirmed" });
    await expect(secondWrite).resolves.toMatchObject({ status: "confirmed" });
    expect(catalog.getSnapshot().writing.size).toBe(0);
    expect(fetchImpl.mock.calls.filter(([, init]) => init?.method === "PUT")).toHaveLength(2);
  });

  it("confirms a lost create response from the full catalog using the original UUID and name", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(page([]))
      .mockRejectedValueOnce(new TypeError("Lost response"))
      .mockResolvedValueOnce(page([imported], "next"))
      .mockResolvedValueOnce(page([calendar]));
    const { catalog } = setup(fetchImpl);
    await catalog.load();

    await expect(catalog.create({ id: calendar.uuid, name: calendar.name })).resolves.toMatchObject(
      {
        status: "confirmed",
        value: { id: calendar.uuid, name: calendar.name },
      },
    );
    expect(catalog.getSnapshot().preferredCalendarId).toBe(calendar.uuid);
    expect(fetchImpl.mock.calls.map(([, init]) => init?.method)).toEqual([
      "GET",
      "POST",
      "GET",
      "GET",
    ]);
  });

  it("holds an uncertain rename until a later read matches its original attempt", async () => {
    const lost = new TypeError("Lost response");
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(page([calendar]))
      .mockRejectedValueOnce(lost)
      .mockResolvedValueOnce(page([calendar]))
      .mockResolvedValueOnce(page([{ ...calendar, name: "New name" }]));
    const { catalog } = setup(fetchImpl);
    await catalog.load();

    await expect(catalog.rename(calendar.uuid, "New name")).resolves.toMatchObject({
      status: "unknown",
      error: lost,
    });
    expect(catalog.getSnapshot().calendars.get(calendar.uuid)?.name).toBe(calendar.name);
    expect(catalog.getSnapshot().writing.size).toBe(0);
    await expect(catalog.reconcileWrite(calendar.uuid)).resolves.toMatchObject({
      status: "confirmed",
      value: { name: "New name" },
    });
    expect(fetchImpl.mock.calls.map(([, init]) => init?.method)).toEqual([
      "GET",
      "PUT",
      "GET",
      "GET",
    ]);
  });

  it("confirms lost deletion only when the calendar is absent from the whole catalog", async () => {
    const lost = new TypeError("Lost response");
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(page([calendar]))
      .mockRejectedValueOnce(lost)
      .mockResolvedValueOnce(page([imported], "next"))
      .mockResolvedValueOnce(page([calendar]))
      .mockResolvedValueOnce(page([imported]));
    const { catalog } = setup(fetchImpl);
    await catalog.load();

    await expect(catalog.remove(calendar.uuid)).resolves.toMatchObject({
      status: "unknown",
      error: lost,
    });
    expect(catalog.getSnapshot().calendars.has(calendar.uuid)).toBe(true);
    await expect(catalog.remove(calendar.uuid)).resolves.toMatchObject({ status: "confirmed" });
    expect(catalog.getSnapshot().calendars.has(calendar.uuid)).toBe(false);
    expect(fetchImpl.mock.calls.map(([, init]) => init?.method)).toEqual([
      "GET",
      "DELETE",
      "GET",
      "GET",
      "GET",
    ]);
  });

  it("revalidates an old credential response through a new read during the same login", async () => {
    const old = Promise.withResolvers<Response>();
    const renamed = { ...calendar, name: "New name" };
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(page([calendar]))
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce(page([renamed]));
    const { catalog, rotateCredentials } = setup(fetchImpl);
    await catalog.load();
    const pending = catalog.rename(calendar.uuid, renamed.name);
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));

    rotateCredentials();
    old.resolve(Response.json(calendar));
    await expect(pending).resolves.toMatchObject({
      status: "confirmed",
      value: { name: renamed.name },
    });
    expect(fetchImpl.mock.calls.map(([, init]) => init?.method)).toEqual(["GET", "PUT", "GET"]);
  });

  it("discards a late write after A to B to A without changing the new screen", async () => {
    const old = Promise.withResolvers<Response>();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(page([calendar]))
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce(page([second]));
    const { catalog, returnToOwner } = setup(fetchImpl);
    await catalog.load();
    const pending = catalog.rename(calendar.uuid, "New name");
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));

    returnToOwner();
    await catalog.load();
    old.resolve(Response.json({ ...calendar, name: "New name" }));
    await expect(pending).resolves.toMatchObject({ status: "stale" });
    expect([...catalog.getSnapshot().calendars.keys()]).toEqual([second.uuid]);
    expect(catalog.getSnapshot().writing.size).toBe(0);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("skips a queued write if the selection changes before dispatch", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(page([calendar]));
    const { catalog, returnToOwner } = setup(fetchImpl);
    await catalog.load();

    const pending = catalog.remove(calendar.uuid);
    returnToOwner();
    await expect(pending).resolves.toEqual({ status: "stale" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(catalog.getSnapshot().writing.size).toBe(0);
  });
});
