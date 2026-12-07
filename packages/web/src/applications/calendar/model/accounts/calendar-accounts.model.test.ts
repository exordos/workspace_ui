import { describe, expect, it, vi } from "vitest";
import { createCalendarAccounts } from "./calendar-accounts.model";
import type { CaptureCalendarRequest } from "../calendar-request.types";

const fixture = {
  uuid: "11111111-1111-4111-8111-111111111111",
  provider: "caldav",
  status: "active",
  disabled: false,
  capabilities: ["calendar"],
  settings: {
    url: "https://userinfo:secret@dav.example.test/private-path/?key=secret#anything",
    username: "fixture-account",
    password: "fixture-password",
  },
};
const connection = {
  url: "https://dav.example.test/",
  username: "fixture-account",
  password: fixture.settings.password,
};
const accountsPath = "/api/workspace/v1/external_accounts/";

function createdUuid(init: RequestInit | undefined): string {
  const body = init?.body;
  if (typeof body !== "string") throw new Error("Missing CalDAV request body");
  const { uuid } = JSON.parse(body) as { uuid: string };
  return uuid;
}

function missingAccount(): Response {
  return Response.json({ type: "RecordNotFound" }, { status: 404 });
}

function setup(fetchImpl: typeof fetch) {
  let selection = 0;
  let credentials = 0;
  const capture: CaptureCalendarRequest = (signal) => {
    const captured = selection;
    const capturedCredentials = credentials;
    const isSelectionCurrent = () => selection === captured && !signal?.aborted;
    return {
      options: { accessToken: "fixture-token", fetchImpl, signal },
      isInvalidated: () => !isSelectionCurrent() || capturedCredentials !== credentials,
      isSelectionCurrent,
    };
  };
  return {
    accounts: createCalendarAccounts(capture),
    changeSelection: () => {
      selection += 1;
    },
    refreshCredentials: () => {
      credentials += 1;
    },
  };
}

describe("calendar connection model", () => {
  it("publishes a complete catalog and stores only display metadata", async () => {
    const next = Promise.withResolvers<Response>();
    const marker = "caldav/+?=";
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json([fixture], { headers: { "X-Pagination-Marker": marker } }),
      )
      .mockReturnValueOnce(next.promise);
    const { accounts } = setup(fetchImpl);
    const result = accounts.load();
    expect(accounts.load()).toBe(result);
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));
    expect(accounts.getSnapshot().accounts.size).toBe(0);
    expect(fetchImpl).toHaveBeenLastCalledWith(
      `/api/workspace/v1/external_accounts/?page_limit=100&page_marker=${encodeURIComponent(marker)}&provider=caldav`,
      expect.anything(),
    );
    next.resolve(Response.json([{ ...fixture, status: "syncing" }]));
    await expect(result).resolves.toBe(true);
    expect([...accounts.getSnapshot().accounts.values()]).toEqual([
      {
        id: fixture.uuid,
        name: "dav.example.test · fixture-account",
        disabled: false,
        status: "syncing",
      },
    ]);
  });

  it("ignores a late result after changing selection", async () => {
    const late = Promise.withResolvers<Response>();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockReturnValueOnce(late.promise)
      .mockResolvedValueOnce(Response.json([]));
    const { accounts, changeSelection } = setup(fetchImpl);
    const pending = accounts.load();
    changeSelection();
    await expect(accounts.load()).resolves.toBe(true);
    late.resolve(Response.json([fixture]));
    await expect(pending).resolves.toBe(false);
    expect(accounts.getSnapshot()).toMatchObject({ status: "ready", accounts: new Map() });
  });

  it("confirms a committed connection by UUID after losing the create response", async () => {
    let id: string | undefined;
    const fetchImpl = vi.fn<typeof fetch>((path, init) => {
      if (init?.method === "POST") {
        id = createdUuid(init);
        return Promise.reject(new TypeError("Lost response"));
      }
      const account = { ...fixture, uuid: id };
      return Promise.resolve(Response.json(path === accountsPath + id ? account : [account]));
    });
    const { accounts } = setup(fetchImpl);
    await expect(accounts.connect(connection)).resolves.toMatchObject({
      status: "confirmed",
      value: { id: expect.any(String), name: "dav.example.test · fixture-account" },
    });
    await vi.waitFor(() => expect(accounts.getSnapshot().status).toBe("ready"));
    expect(fetchImpl.mock.calls.map(([path, init]) => [path, init?.method])).toEqual([
      [accountsPath, "POST"],
      [accountsPath + id, "GET"],
      [expect.stringContaining("?"), "GET"],
    ]);
    expect(accounts.getSnapshot().writing.size).toBe(0);
  });

  it("reuses the UUID when a manual retry races the original connection", async () => {
    let id: string | undefined;
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce((_path, init) => {
        id = createdUuid(init);
        return Promise.reject(new TypeError("Lost response"));
      })
      .mockResolvedValueOnce(missingAccount())
      .mockResolvedValueOnce(Response.json([]))
      .mockResolvedValueOnce(missingAccount())
      .mockResolvedValueOnce(Response.json({ type: "ConflictRecords" }, { status: 409 }))
      .mockImplementationOnce(() => Promise.resolve(Response.json({ ...fixture, uuid: id })))
      .mockImplementationOnce(() => Promise.resolve(Response.json([{ ...fixture, uuid: id }])));
    const { accounts } = setup(fetchImpl);

    await expect(accounts.connect(connection)).resolves.toEqual({ status: "unknown", error: null });
    expect(fetchImpl.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
    await expect(accounts.connect(connection)).resolves.toMatchObject({
      status: "confirmed",
      value: { id },
    });
    expect(fetchImpl.mock.calls.map(([path, init]) => [path, init?.method])).toEqual([
      [accountsPath, "POST"],
      [accountsPath + id, "GET"],
      [expect.stringContaining("?"), "GET"],
      [accountsPath + id, "GET"],
      [accountsPath, "POST"],
      [accountsPath + id, "GET"],
      [expect.stringContaining("?"), "GET"],
    ]);
    expect(
      fetchImpl.mock.calls
        .filter(([, init]) => init?.method === "POST")
        .map(([, init]) => createdUuid(init)),
    ).toEqual([id, id]);
  });

  it("does not reuse a stale response or resend after an unverified lookup", async () => {
    const write = Promise.withResolvers<Response>();
    let id: string | undefined;
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce((_path, init) => {
        id = createdUuid(init);
        return write.promise;
      })
      .mockResolvedValueOnce(Response.json([]))
      .mockResolvedValueOnce(Response.json({}, { status: 404 }))
      .mockResolvedValueOnce(Response.json({}, { status: 403 }))
      .mockImplementationOnce(() => Promise.resolve(Response.json({ ...fixture, uuid: id })))
      .mockImplementationOnce(() => Promise.resolve(Response.json([{ ...fixture, uuid: id }])));
    const { accounts, refreshCredentials } = setup(fetchImpl);

    const result = accounts.connect(connection);
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1));
    refreshCredentials();
    write.resolve(Response.json({ ...fixture, uuid: id }, { status: 201 }));
    await expect(result).resolves.toEqual({ status: "unknown", error: null });
    await expect(accounts.connect(connection)).resolves.toMatchObject({ status: "failed" });
    await expect(accounts.connect(connection)).resolves.toMatchObject({ status: "failed" });
    await expect(accounts.connect(connection)).resolves.toMatchObject({
      status: "confirmed",
      value: { id },
    });
    expect(fetchImpl.mock.calls.map(([path, init]) => [path, init?.method])).toEqual([
      [accountsPath, "POST"],
      [expect.stringContaining("?"), "GET"],
      [accountsPath + id, "GET"],
      [accountsPath + id, "GET"],
      [accountsPath + id, "GET"],
      [expect.stringContaining("?"), "GET"],
    ]);
  });
});
