import { describe, expect, it, vi } from "vitest";
import {
  createCaldavAccount,
  disableCaldavAccount,
  getCaldavAccount,
  listCaldavAccounts,
  reconnectCaldavAccount,
  WorkspaceCaldavResponseError,
} from "./calendar-caldav.api";
import { MessengerApiError } from "./messenger-transport.internal";

const collection = "/api/workspace/v1/external_accounts/";
const uuid = "11111111-1111-4111-8111-111111111111";
const otherUuid = "22222222-2222-4222-8222-222222222222";
const url = "https://calendar.example.test/dav/";
const username = "fixture-account";
const password = "fixture-app-password";

const account = {
  uuid,
  provider: "caldav",
  settings: { url, username, label: "Calendar" },
  disabled: false,
  status: "active",
  capabilities: ["calendar"],
};

function client() {
  const fetchImpl = vi.fn<typeof fetch>();
  return { fetchImpl, options: { accessToken: "fixture-token", fetchImpl } };
}

function requestBody(init: RequestInit | undefined): unknown {
  if (typeof init?.body !== "string") throw new Error("Expected a CalDAV account request body");
  return JSON.parse(init.body);
}

describe("Workspace CalDAV account API", () => {
  it("filters by provider and forwards the response's opaque marker for the next page", async () => {
    const { fetchImpl, options } = client();
    const marker = "cursor=caldav/+?";
    fetchImpl
      .mockResolvedValueOnce(
        Response.json([account], {
          headers: { "X-Pagination-Marker": marker, "X-Pagination-Limit": "1" },
        }),
      )
      .mockResolvedValueOnce(Response.json([]));

    const first = await listCaldavAccounts(options, { pageLimit: 1 });
    expect(first).toEqual({ items: [account], nextPageMarker: marker, pageLimit: 1 });
    await expect(
      listCaldavAccounts(options, { pageLimit: 1, pageMarker: first.nextPageMarker ?? undefined }),
    ).resolves.toEqual({
      items: [],
      nextPageMarker: null,
      pageLimit: null,
    });
    expect(fetchImpl.mock.calls.map(([path]) => path)).toEqual([
      `${collection}?page_limit=1&provider=caldav`,
      `${collection}?page_limit=1&page_marker=cursor%3Dcaldav%2F%2B%3F&provider=caldav`,
    ]);
  });

  it("creates with exactly the connection fields and returns whitelisted metadata", async () => {
    const { fetchImpl, options } = client();
    fetchImpl.mockResolvedValueOnce(
      Response.json(
        {
          ...account,
          status: "new",
          token: "unexpected-secret",
          error_description: password,
          settings: {
            ...account.settings,
            password,
            access_token: "unexpected-secret",
            url: "https://ignored-user:ignored-secret@calendar.example.test/dav/?token=secret#secret",
          },
        },
        { status: 201 },
      ),
    );

    const provided = { url, username, password, extra: "ignored" };
    await expect(createCaldavAccount(options, uuid, provided)).resolves.toEqual({
      ...account,
      status: "new",
    });
    const [path, init] = fetchImpl.mock.calls[0] ?? [];
    expect(path).toBe(collection);
    expect(init?.method).toBe("POST");
    expect(requestBody(init)).toEqual({
      uuid,
      provider: "caldav",
      settings: { url, username, password },
    });
  });

  it("reads only the requested account and distinguishes a missing account from a route error", async () => {
    const { fetchImpl, options } = client();
    fetchImpl
      .mockResolvedValueOnce(Response.json(account))
      .mockResolvedValueOnce(Response.json({ ...account, uuid: otherUuid }))
      .mockResolvedValueOnce(Response.json({ type: "RecordNotFound" }, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ detail: "Not Found" }, { status: 404 }));

    await expect(getCaldavAccount(options, uuid)).resolves.toEqual(account);
    await expect(getCaldavAccount(options, uuid)).rejects.toBeInstanceOf(
      WorkspaceCaldavResponseError,
    );
    await expect(getCaldavAccount(options, uuid)).resolves.toBeNull();
    await expect(getCaldavAccount(options, uuid)).rejects.toMatchObject({
      status: 404,
      data: null,
    });
    expect(fetchImpl.mock.calls.map(([path, init]) => [path, init?.method])).toEqual(
      Array.from({ length: 4 }, () => [`${collection}${uuid}`, "GET"]),
    );
  });

  it("updates disabled state and sends a new password only when reconnecting", async () => {
    const { fetchImpl, options } = client();
    fetchImpl
      .mockResolvedValueOnce(Response.json({ ...account, disabled: true }))
      .mockResolvedValueOnce(Response.json({ ...account, status: "syncing" }));

    await expect(disableCaldavAccount(options, uuid)).resolves.toMatchObject({ disabled: true });
    await expect(reconnectCaldavAccount(options, uuid, password)).resolves.toMatchObject({
      disabled: false,
      status: "syncing",
    });
    expect(
      fetchImpl.mock.calls.map(([path, init]) => [path, init?.method, requestBody(init)]),
    ).toEqual([
      [`${collection}${uuid}`, "PUT", { disabled: true }],
      [`${collection}${uuid}`, "PUT", { disabled: false, settings: { password } }],
    ]);
  });

  it.each([401, 403])("preserves HTTP %i with credential-free error details", async (status) => {
    const { fetchImpl, options } = client();
    fetchImpl.mockImplementation(() =>
      Promise.resolve(
        Response.json(
          { echoedSettings: { password } },
          { status, headers: { "X-Extra": password } },
        ),
      ),
    );
    const result = reconnectCaldavAccount(options, uuid, password);
    await expect(result).rejects.toBeInstanceOf(MessengerApiError);
    await expect(result).rejects.toMatchObject({ status, data: null, headers: new Headers() });
  });

  it("rejects all items in a page containing a malformed account", async () => {
    const { fetchImpl, options } = client();
    fetchImpl.mockResolvedValueOnce(Response.json([account, { ...account, provider: "zulip" }]));
    await expect(listCaldavAccounts(options)).rejects.toBeInstanceOf(WorkspaceCaldavResponseError);
  });

  it("rejects an incorrect response UUID and a response that did not update disabled state", async () => {
    const { fetchImpl, options } = client();
    fetchImpl
      .mockResolvedValueOnce(Response.json({ ...account, uuid: otherUuid, disabled: true }))
      .mockResolvedValueOnce(Response.json(account));
    await expect(disableCaldavAccount(options, uuid)).rejects.toBeInstanceOf(
      WorkspaceCaldavResponseError,
    );
    await expect(disableCaldavAccount(options, uuid)).rejects.toBeInstanceOf(
      WorkspaceCaldavResponseError,
    );
  });

  it("does not reveal malformed JSON that could include a password", async () => {
    const { fetchImpl, options } = client();
    fetchImpl.mockResolvedValueOnce(new Response(password));
    const result = createCaldavAccount(options, uuid, { url, username, password });
    await expect(result).rejects.toBeInstanceOf(WorkspaceCaldavResponseError);
    await expect(result).rejects.toMatchObject({ message: "Invalid Workspace CalDAV response" });
    await expect(result).rejects.not.toHaveProperty("cause");
  });
});
