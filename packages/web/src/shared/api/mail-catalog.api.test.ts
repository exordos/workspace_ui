import { describe, expect, it, vi } from "vitest";
import {
  createFolder,
  createMailAccount,
  deleteFolder,
  listFolders,
  listMailAccounts,
  renameFolder,
} from "./mail-catalog.api";
import { WorkspaceMailResponseError } from "./mail-response.lib";
import { MessengerApiError } from "./messenger-transport.internal";

const account = {
  uuid: "1b4660ff-d505-414b-ab52-f185ed3acc96",
  provider: "imap_smtp",
  settings: { email: "work@example.test", label: "Work" },
  disabled: false,
  status: "syncing",
  error_description: null,
  capabilities: ["mail"],
};

const folder = {
  uuid: "b96d21c0-6a1a-4bfc-a2ed-0c8b3275fefa",
  external_account_uuid: null,
  name: "Inbox",
  kind: "inbox",
  unread_count: 7,
  created_at: "2026-12-01T10:00:00.001234Z",
};

function client(fetchImpl: typeof fetch) {
  return { accessToken: "token", fetchImpl };
}

describe("Mail catalog API", () => {
  it("creates an IMAP account and projects only public catalog fields", async () => {
    const settings = {
      email: account.settings.email,
      username: "mail-user",
      password: "fixture-password",
      imap: { host: "imap.example.test", port: 993, tls: "implicit" },
      smtp: { host: "smtp.example.test", port: 587, tls: "starttls" },
    } as const;
    const created = { ...account, status: "new" };
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json({ ...created, settings: { ...settings, label: "Work" } }, { status: 201 }),
      );

    await expect(createMailAccount(client(fetchImpl), settings)).resolves.toEqual(created);
    expect(fetchImpl).toHaveBeenCalledWith(
      "/api/workspace/v1/external_accounts/",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ provider: "imap_smtp", settings }),
      }),
    );
  });

  it("loads IMAP accounts with both pagination headers and passes the returned marker", async () => {
    const secondAccount = { ...account, uuid: "b51027f0-cd41-47b6-a7cb-b1186b093341" };
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json([{ ...account, settings: { ...account.settings, username: "omitted" } }], {
          headers: { "X-Pagination-Marker": "next+account", "X-Pagination-Limit": "1" },
        }),
      )
      .mockResolvedValueOnce(Response.json([secondAccount]));

    const first = await listMailAccounts(client(fetchImpl), { pageLimit: 1 });
    expect(first).toEqual({ items: [account], nextPageMarker: "next+account", pageLimit: 1 });
    await expect(
      listMailAccounts(client(fetchImpl), {
        pageMarker: first.nextPageMarker ?? undefined,
        pageLimit: 1,
      }),
    ).resolves.toEqual({ items: [secondAccount], nextPageMarker: null, pageLimit: null });
    expect(fetchImpl).toHaveBeenNthCalledWith(
      1,
      "/api/workspace/v1/external_accounts/?page_limit=1&provider=imap_smtp",
      expect.anything(),
    );
    expect(fetchImpl).toHaveBeenNthCalledWith(
      2,
      "/api/workspace/v1/external_accounts/?page_limit=1&page_marker=next%2Baccount&provider=imap_smtp",
      expect.anything(),
    );
  });

  it("preserves folder ownership, unread counts and creation timestamps", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json([folder], {
        headers: { "X-Pagination-Marker": "next-folder", "X-Pagination-Limit": "1" },
      }),
    );
    await expect(listFolders(client(fetchImpl), { pageLimit: 1 })).resolves.toEqual({
      items: [folder],
      nextPageMarker: "next-folder",
      pageLimit: 1,
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      "/api/workspace/v1/mail/folders/?page_limit=1",
      expect.anything(),
    );
  });

  it("creates a custom folder for one account, renames it and deletes it", async () => {
    const created = {
      ...folder,
      external_account_uuid: account.uuid,
      kind: "custom",
      name: "Research",
    };
    const renamed = { ...created, name: "Projects" };
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(created, { status: 201 }))
      .mockResolvedValueOnce(Response.json(renamed))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    await expect(
      createFolder(client(fetchImpl), account.uuid, created.name),
    ).resolves.toBeUndefined();
    await expect(
      renameFolder(client(fetchImpl), created.uuid, renamed.name),
    ).resolves.toBeUndefined();
    await expect(deleteFolder(client(fetchImpl), created.uuid)).resolves.toBeUndefined();
    expect(fetchImpl).toHaveBeenNthCalledWith(
      1,
      "/api/workspace/v1/mail/folders/",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          external_account_uuid: account.uuid,
          name: created.name,
          kind: "custom",
        }),
      }),
    );
    const path = `/api/workspace/v1/mail/folders/${created.uuid}`;
    expect(fetchImpl).toHaveBeenNthCalledWith(
      2,
      path,
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ name: renamed.name }),
      }),
    );
    expect(fetchImpl).toHaveBeenNthCalledWith(
      3,
      path,
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  it.each([
    { list: listMailAccounts, rows: [account, { ...account, provider: "zulip" }] },
    { list: listFolders, rows: [folder, { ...folder, unread_count: -1 }] },
  ])("rejects a page with one invalid row from $list.name", async ({ list, rows }) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json(rows));
    await expect(list(client(fetchImpl))).rejects.toBeInstanceOf(WorkspaceMailResponseError);
  });

  it("distinguishes an empty collection from access errors, fetch errors and cancellation", async () => {
    const networkError = new TypeError("Failed to fetch");
    const controller = new AbortController();
    controller.abort();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json([]))
      .mockResolvedValueOnce(Response.json({}, { status: 403 }))
      .mockRejectedValueOnce(networkError)
      .mockRejectedValueOnce(controller.signal.reason);

    await expect(listMailAccounts(client(fetchImpl))).resolves.toEqual({
      items: [],
      nextPageMarker: null,
      pageLimit: null,
    });
    const denied = listMailAccounts(client(fetchImpl));
    await expect(denied).rejects.toBeInstanceOf(MessengerApiError);
    await expect(denied).rejects.toMatchObject({ status: 403 });
    await expect(listMailAccounts(client(fetchImpl))).rejects.toBe(networkError);
    await expect(
      listMailAccounts({ ...client(fetchImpl), signal: controller.signal }),
    ).rejects.toBe(controller.signal.reason);
    expect(fetchImpl.mock.lastCall?.[1]?.signal).toBe(controller.signal);
  });
});
