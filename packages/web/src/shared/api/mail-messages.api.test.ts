import { describe, expect, it, vi } from "vitest";
import {
  changeMessageFolder,
  deleteMessage,
  getMessage,
  listMessages,
  setMessageFlag,
} from "./mail-messages.api";
import { WorkspaceMailResponseError } from "./mail-response.lib";
import type { WorkspaceMailMessageDto } from "./mail-messages.api";

const message = {
  uuid: "11111111-1111-4111-8111-111111111111",
  project_id: "22222222-2222-4222-8222-222222222222",
  folder_uuid: "33333333-3333-4333-8333-333333333333",
  external_account_uuid: "44444444-4444-4444-8444-444444444444",
  created_at: "2026-11-30T12:00:00Z",
  updated_at: "2026-11-30T12:00:00.000001Z",
  sent_at: null,
  from_address: "sender@example.test",
  to_addresses: ["recipient@example.test"],
  cc_addresses: [],
  bcc_addresses: [],
  subject: "Workspace mail",
  payload: { kind: "multipart", parts: [{ kind: "html", content: "<p>HTML only</p>" }] },
  attachment_urns: ["urn:file:55555555-5555-4555-8555-555555555555"],
  read: false,
  starred: true,
  draft: false,
  delivery_status: "received",
} satisfies WorkspaceMailMessageDto;

describe("Workspace Mail messages API", () => {
  it("preserves HTML-only multipart, file URNs and exact UTC strings in list and detail", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json([message], {
          headers: { "X-Pagination-Marker": message.uuid, "X-Pagination-Limit": "20" },
        }),
      )
      .mockResolvedValueOnce(Response.json(message));
    const options = { accessToken: "token", fetchImpl };

    const page = await listMessages(
      options,
      {
        folderUuid: message.folder_uuid,
        externalAccountUuid: message.external_account_uuid,
        starred: true,
      },
      { pageLimit: 20 },
    );
    const detail = await getMessage(options, message.uuid);

    expect(page).toEqual({ items: [message], nextPageMarker: message.uuid, pageLimit: 20 });
    expect(detail).toEqual(message);
    const [input] = fetchImpl.mock.calls[0]!;
    const listUrl = new URL(
      input instanceof Request ? input.url : input,
      "https://workspace.example.test",
    );
    expect(listUrl.pathname).toBe("/api/workspace/v1/mail/messages/");
    expect(Object.fromEntries(listUrl.searchParams)).toEqual({
      folder_uuid: message.folder_uuid,
      external_account_uuid: message.external_account_uuid,
      starred: "true",
      page_limit: "20",
    });
    expect(fetchImpl.mock.calls[1]?.[0]).toBe(`/api/workspace/v1/mail/messages/${message.uuid}`);
  });

  it("normalizes the backend SQL sent_at in list and detail without losing precision", async () => {
    const imported = {
      ...message,
      created_at: "2026-12-02T04:03:13.578392Z",
      updated_at: "2026-12-02T04:03:13.578393Z",
      sent_at: "2026-12-02 04:02:13.000000",
    };
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json([imported]))
      .mockResolvedValueOnce(Response.json(imported));
    const options = { accessToken: "token", fetchImpl };
    const expected = { ...imported, sent_at: "2026-12-02T04:02:13.000000Z" };

    const page = await listMessages(options, {}, {});
    expect(page.items).toEqual([expected]);
    expect(await getMessage(options, imported.uuid)).toEqual(expected);
  });

  it("keeps list and detail usable with malformed optional inline image metadata", async () => {
    const imported = {
      ...message,
      payload: {
        ...message.payload,
        inline_images: { "logo@example.test": message.attachment_urns[0] },
      },
    };
    const malformed = {
      ...message,
      uuid: "22222222-2222-4222-8222-222222222222",
      payload: { ...message.payload, inline_images: { "logo@example.test": "report.png" } },
    };
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json([imported, malformed], {
          headers: { "X-Pagination-Marker": malformed.uuid, "X-Pagination-Limit": "20" },
        }),
      )
      .mockResolvedValueOnce(Response.json(malformed));
    const options = { accessToken: "token", fetchImpl };

    await expect(listMessages(options, {}, { pageLimit: 20 })).resolves.toEqual({
      items: [imported, malformed],
      nextPageMarker: malformed.uuid,
      pageLimit: 20,
    });
    await expect(getMessage(options, malformed.uuid)).resolves.toEqual(malformed);
  });

  it("encodes exact search criteria and accepts an empty final page with a clamped limit", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json([], { headers: { "X-Pagination-Limit": "10" } }));
    const subject = 'План "на завтра" & ревью + итог';
    const fromAddress = "sender+qa@example.test";
    const page = await listMessages(
      { accessToken: "token", fetchImpl },
      {
        externalAccountUuid: message.external_account_uuid,
        read: false,
        starred: true,
        subject,
        fromAddress,
      },
      { pageLimit: 20, pageMarker: message.uuid },
    );

    expect(page).toEqual({ items: [], nextPageMarker: null, pageLimit: 10 });
    const [input] = fetchImpl.mock.calls[0]!;
    const url = new URL(
      input instanceof Request ? input.url : input,
      "https://workspace.example.test",
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      external_account_uuid: message.external_account_uuid,
      read: "false",
      starred: "true",
      subject,
      from_address: fromAddress,
      page_limit: "20",
      page_marker: message.uuid,
    });
  });

  it.each([null, "invalid", "0"])(
    "rejects a requested page with pagination limit %s",
    async (limit) => {
      const headers = limit == null ? undefined : { "X-Pagination-Limit": limit };
      const fetchImpl = vi
        .fn<typeof fetch>()
        .mockResolvedValue(Response.json([message], { headers }));

      await expect(
        listMessages({ accessToken: "token", fetchImpl }, {}, { pageLimit: 20 }),
      ).rejects.toBeInstanceOf(WorkspaceMailResponseError);
    },
  );

  it("rejects the whole page when a row has an invalid multipart body", async () => {
    const broken = { ...message, payload: { kind: "multipart", parts: [{ kind: "html" }] } };
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json([message, broken]));

    await expect(listMessages({ accessToken: "token", fetchImpl }, {}, {})).rejects.toBeInstanceOf(
      WorkspaceMailResponseError,
    );
  });

  it.each([
    ["read", true, "read"],
    ["read", false, "unread"],
    ["starred", true, "star"],
    ["starred", false, "unstar"],
  ] as const)("sets %s to %s with the %s action", async (flag, value, action) => {
    const updated = { ...message, [flag]: value };
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json(updated));

    await expect(
      setMessageFlag({ accessToken: "token", fetchImpl }, message.uuid, flag, value),
    ).resolves.toEqual(updated);
    expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(
      `/api/workspace/v1/mail/messages/${message.uuid}/actions/${action}/invoke`,
      expect.objectContaining({ method: "POST", body: undefined }),
    );
  });

  it("uses the distinct move, trash, restore and permanent delete endpoints", async () => {
    const fetchImpl = vi.fn<typeof fetch>((_input, options) =>
      Promise.resolve(
        options?.method === "DELETE" ? new Response(null, { status: 204 }) : Response.json(message),
      ),
    );
    const options = { accessToken: "token", fetchImpl };
    const base = `/api/workspace/v1/mail/messages/${message.uuid}`;
    const folderUuid = message.folder_uuid;

    await changeMessageFolder(options, message.uuid, { type: "move", folderUuid });
    await changeMessageFolder(options, message.uuid, { type: "trash" });
    await changeMessageFolder(options, message.uuid, { type: "restore" });
    await deleteMessage(options, message.uuid);

    expect(fetchImpl.mock.calls.map(([url, init]) => [url, init?.method, init?.body])).toEqual([
      [`${base}/actions/move/invoke`, "POST", JSON.stringify({ folder_uuid: folderUuid })],
      [`${base}/actions/trash/invoke`, "POST", undefined],
      [`${base}/actions/restore/invoke`, "POST", undefined],
      [base, "DELETE", undefined],
    ]);
  });
});
