import "fake-indexeddb/auto";
import { afterEach, expect, it, vi } from "vitest";
import {
  useWorkspaceAuthStore,
  workspaceAuthLoginId,
} from "~/entities/workspace-auth/workspace-auth.model";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceMailMessageDto } from "~/shared/api/mail-resource.types";
import { closeMailCacheDb } from "../cache/mail-cache-db";
import { createMailCacheReader } from "../cache/mail-cache-read.lib";
import { createMailCacheWriter } from "../cache/mail-cache-write.lib";
import { createMailDrafts } from "../drafts/mail-drafts.model";
import { createMailMessages } from "./mail-messages.model";
import { cleanupMailOutgoingLogin, createMailOutgoing } from "./mail-outgoing.model";

const mailboxUuid = "33333333-3333-4333-8333-333333333333";
const folderUuid = "55555555-5555-4555-8555-555555555555";
const userUuid = "77777777-7777-4777-8777-777777777777";
const projectId = "88888888-8888-4888-8888-888888888888";
const fileUuid = "99999999-9999-4999-8999-999999999999";
const urn = `urn:file:${fileUuid}`;

afterEach(async () => {
  await closeMailCacheDb();
  useWorkspaceAuthStore.getState().clear();
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

async function install(fetchImpl: typeof fetch) {
  const auth = useWorkspaceAuthStore.getState();
  auth.setSession({
    accountId: crypto.randomUUID(),
    instanceId: "instance",
    organizationId: "example.test",
    organizationOrigin: "https://example.test",
    projectId,
    userUuid,
    login: "owner@example.test",
    profile: { uuid: userUuid, username: "owner", firstName: null, lastName: null, email: null },
    accessToken: "fixture-access-token",
    expiresAtMs: Date.now() + 3_600_000,
  });
  const session = auth.getCurrentSession()!;
  const ownerKey = workspaceRuntimeOwnerKey(session);
  const loginId = workspaceAuthLoginId(session);
  function getRuntimeContext() {
    const current = auth.getCurrentSession();
    return current != null && workspaceAuthLoginId(current) === loginId
      ? auth.getCurrentRuntimeContext()
      : null;
  }
  const signal = new AbortController().signal;
  vi.stubGlobal("fetch", fetchImpl);
  const reopenDrafts = (isWriteBlocked?: (uuid: string) => boolean) =>
    createMailDrafts(ownerKey, loginId, () => getRuntimeContext() != null, {
      getRuntimeContext,
      signal,
      getFolder: () => folderUuid,
      isWriteBlocked,
    });
  const drafts = reopenDrafts((uuid): boolean => outgoing.getPendingAttempt(uuid) != null);
  const writer = createMailCacheWriter(session, loginId);
  const position = await writer.capture();
  if (position == null) throw new Error("Missing test cache position");
  await writer.saveCatalog(
    position,
    {
      accounts: [
        {
          uuid: mailboxUuid,
          provider: "imap_smtp",
          settings: { email: "sender@example.test" },
          disabled: false,
          status: "active",
          capabilities: ["mail"],
        },
      ],
      folders: [
        {
          uuid: folderUuid,
          external_account_uuid: mailboxUuid,
          name: "Drafts",
          kind: "drafts",
          unread_count: 0,
        },
      ],
    },
    Date.now(),
    () => true,
  );
  const messages = createMailMessages(
    session,
    getRuntimeContext,
    { getAccess: () => "allowed", subscribe: () => () => {} },
    signal,
    { ...createMailCacheReader(session, loginId), ...writer },
  );
  const options = {
    ownerKey,
    loginId,
    projectId,
    getRuntimeContext,
    signal,
    isMailboxAvailable: () => true,
    drafts,
    captureConfirmedMutation: messages.captureConfirmedMutation,
  };
  const outgoing = createMailOutgoing(options);
  return {
    drafts,
    reopenDrafts,
    options,
    outgoing,
    session,
    messages,
  };
}

it("does not autosave a draft after replacing its login", async () => {
  const prior = await install(vi.fn<typeof fetch>());
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    prior.drafts.create(mailboxUuid, { subject: "Previous fixture draft" });
    const currentFetch = vi.fn<typeof fetch>().mockResolvedValue(Response.json({}));
    await install(currentFetch);
    await vi.advanceTimersByTimeAsync(600);
    expect(currentFetch).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

function serverDraft(
  uuid: string,
  subject: string,
  attachment_urns: string[] = [],
): WorkspaceMailMessageDto {
  return {
    uuid,
    subject,
    project_id: projectId,
    folder_uuid: folderUuid,
    external_account_uuid: mailboxUuid,
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-01T10:00:00Z",
    from_address: "sender@example.test",
    to_addresses: [],
    cc_addresses: [],
    bcc_addresses: [],
    payload: { kind: "multipart", parts: [] },
    attachment_urns,
    read: true,
    starred: false,
    draft: true,
    delivery_status: "draft",
  };
}

function outboxPage(items: WorkspaceMailMessageDto[], marker?: string): Response {
  const headers = new Headers({ "X-Pagination-Limit": "100" });
  if (marker != null) headers.set("X-Pagination-Marker", marker);
  return Response.json(items, { headers });
}

it.each(["HTTP", "event"])(
  "accepts queued once with %s first and retains newer edits",
  async (firstSource) => {
    const uploadResponse = Promise.withResolvers<Response>();
    const draftResponse = Promise.withResolvers<Response>();
    const sendResponse = Promise.withResolvers<Response>();
    const fetchImpl = vi.fn<typeof fetch>();
    const { drafts, reopenDrafts, outgoing, options, messages } = await install(fetchImpl);
    const draft = drafts.create(mailboxUuid)!;
    const first = serverDraft(draft.uuid, "Selected revision", [urn]);
    const queued = {
      ...first,
      draft: false,
      delivery_status: "queued",
    } satisfies WorkspaceMailMessageDto;
    fetchImpl
      .mockReturnValueOnce(uploadResponse.promise)
      .mockReturnValueOnce(draftResponse.promise)
      .mockReturnValueOnce(sendResponse.promise);

    drafts.edit(draft.uuid, { subject: first.subject });
    const file = new File(["attachment"], "first.txt", { type: "text/plain" });
    const upload = drafts.addAttachments(draft.uuid, [{ id: "first", name: file.name, file }]);
    const revision = drafts.snapshot(draft.uuid)!.revision;
    const sending = outgoing.sendDraft(draft.uuid, revision);
    expect(outgoing.sendDraft(draft.uuid, revision)).toBe(sending);
    expect(outgoing.isPreparing(draft.uuid, revision)).toBe(true);

    const newer = drafts.edit(draft.uuid, { subject: "Newer edit", attachments: [] })!;
    const saving = drafts.save(draft.uuid, newer.revision);
    const onSent = vi.fn();
    drafts.subscribeSent(onSent);
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1));
    expect(outgoing.getAttempts().size).toBe(0);
    expect((fetchImpl.mock.calls[0]?.[1]?.body as FormData).get("acl")).toBe('{"mode":"owner"}');

    uploadResponse.resolve(
      Response.json({
        uuid: fileUuid,
        name: file.name,
        content_type: file.type,
        size_bytes: file.size,
        stream_uuid: null,
      }),
    );
    await upload;
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));
    const [url, init] = fetchImpl.mock.calls[1]!;
    expect(url).toMatch(/\/mail\/drafts\/$/);
    expect(init?.method).toBe("POST");
    if (typeof init?.body !== "string") throw new Error("Missing draft JSON body");
    expect(JSON.parse(init.body)).toMatchObject({
      uuid: draft.uuid,
      folder_uuid: folderUuid,
      subject: first.subject,
      attachment_urns: [urn],
    });
    expect(outgoing.getAttempts().size).toBe(0);

    draftResponse.resolve(Response.json(first, { status: 201 }));
    const attempt = {
      draftUuid: draft.uuid,
      revision,
      mailboxUuid,
      serverUuid: draft.uuid,
      status: "prepared",
    };
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(3));
    const [sendUrl, sendInit] = fetchImpl.mock.calls[2]!;
    expect(sendUrl).toContain(`/mail/drafts/${draft.uuid}/actions/send/invoke`);
    expect(sendInit).toMatchObject({ method: "POST", body: "{}" });
    expect(createMailOutgoing(options).getAttempts().get(draft.uuid)).toEqual({
      ...attempt,
      status: "checking",
      subject: first.subject,
    });

    // The earlier save event must not block the rest of the journal while send is pending.
    await drafts.observeServerDraft(first, () => true);
    drafts.observeServerDraftDeletion(draft.uuid);
    expect(drafts.snapshot(draft.uuid)).toMatchObject(newer);
    async function applyEvent() {
      await messages.applyMailMessageEvent(
        { message: queued, created: true },
        { epochGeneration: "generation", epochVersion: 1 },
        () => true,
      );
      outgoing.observeMessage(queued, () => true);
    }
    if (firstSource === "event") {
      await applyEvent();
      expect(outgoing.getAttempts().get(draft.uuid)?.status).toBe("queued");
      expect(drafts.latest()?.uuid).not.toBe(draft.uuid);
    }
    sendResponse.resolve(Response.json(queued));
    await expect(sending).resolves.toEqual({
      ...attempt,
      status: "queued",
      subject: first.subject,
    });
    await applyEvent();
    await expect(saving).resolves.toBeUndefined();
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(messages.getMessage(draft.uuid)?.message).toEqual(queued);
    expect(outgoing.isPreparing(draft.uuid, revision)).toBe(false);
    expect(drafts.snapshot(draft.uuid)).toBeUndefined();
    const replacement = reopenDrafts().latest()!;
    expect(replacement.uuid).not.toBe(draft.uuid);
    expect(replacement.fields).toEqual(newer.fields);
    expect(onSent).toHaveBeenCalledExactlyOnceWith(draft.uuid, replacement.uuid, draft.uuid);
    expect(createMailOutgoing(options).getAttempts().size).toBe(1);
    expect(createMailOutgoing(options).getAttempts().get(draft.uuid)?.status).toBe("queued");
    expect(createMailOutgoing({ ...options, loginId: "another-login" }).getAttempts().size).toBe(0);
    cleanupMailOutgoingLogin(options.ownerKey, options.loginId);
    expect(createMailOutgoing(options).getAttempts().size).toBe(0);
  },
);

it("keeps a rejected draft editable and removes its provisional attempt", async () => {
  const fetchImpl = vi.fn<typeof fetch>();
  const { drafts, outgoing } = await install(fetchImpl);
  const draft = drafts.create(mailboxUuid, { subject: "Keep me" })!;
  fetchImpl
    .mockResolvedValueOnce(
      Response.json(serverDraft(draft.uuid, draft.fields.subject), { status: 201 }),
    )
    .mockResolvedValueOnce(Response.json({ type: "ValidationError" }, { status: 400 }));
  await expect(outgoing.sendDraft(draft.uuid, draft.revision)).rejects.toMatchObject({
    status: 400,
  });
  expect(outgoing.getAttempts().size).toBe(0);
  expect(drafts.edit(draft.uuid, { bodyHtml: "New text" })?.fields).toMatchObject({
    subject: "Keep me",
    bodyHtml: "New text",
  });
});

it("drops a draft confirmation after leaving and returning to the same owner", async () => {
  const response = Promise.withResolvers<Response>();
  const fetchImpl = vi.fn<typeof fetch>().mockReturnValue(response.promise);
  const { drafts, outgoing, options, session } = await install(fetchImpl);
  const draft = drafts.create(mailboxUuid)!;
  const sending = outgoing.sendDraft(draft.uuid, draft.revision);
  await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1));
  const auth = useWorkspaceAuthStore.getState();
  auth.setSession({ ...session, accountId: "another-owner" });
  auth.setCurrentAccountId(session.accountId);

  response.resolve(Response.json(serverDraft(draft.uuid, ""), { status: 201 }));
  await expect(sending).resolves.toBeUndefined();
  expect(createMailOutgoing(options).getAttempts().size).toBe(0);
});

it("reconciles an accepted send with malformed image metadata without a second POST", async () => {
  const fetchImpl = vi.fn<typeof fetch>();
  const { drafts, reopenDrafts, outgoing, options, messages } = await install(fetchImpl);
  const draft = drafts.create(mailboxUuid, { subject: "Sent revision" })!;
  const saved = serverDraft(draft.uuid, draft.fields.subject);
  const queued = {
    ...saved,
    payload: { ...saved.payload, inline_images: { "logo@example.test": "broken-urn" } },
    draft: false,
    delivery_status: "queued",
  } as const;
  const lostPost = Promise.withResolvers<Response>();
  fetchImpl
    .mockResolvedValueOnce(Response.json(saved, { status: 201 }))
    .mockReturnValueOnce(lostPost.promise)
    .mockResolvedValueOnce(Response.json({}, { status: 503 }));

  const sending = outgoing.sendDraft(draft.uuid, draft.revision);
  await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));
  const newer = drafts.edit(draft.uuid, { subject: "Keep this revision" })!;
  lostPost.reject(new TypeError("response lost"));
  await expect(sending).resolves.toMatchObject({ status: "checking" });
  expect(drafts.snapshot(draft.uuid)).toEqual(newer);

  const reopenedDrafts = reopenDrafts();
  const reopened = createMailOutgoing({ ...options, drafts: reopenedDrafts });
  fetchImpl.mockResolvedValueOnce(Response.json(queued));
  await reopened.reconcileAttempts();
  expect(reopened.getAttempts().get(draft.uuid)?.status).toBe("queued");
  expect(messages.getMessage(draft.uuid)?.message).toEqual(queued);
  expect(reopenedDrafts.snapshot(draft.uuid)).toBeUndefined();
  expect(reopenedDrafts.latest()).toMatchObject({
    uuid: expect.not.stringMatching(draft.uuid),
    fields: newer.fields,
  });
  expect(fetchImpl.mock.calls.map(([, options]) => options?.method)).toEqual([
    "POST",
    "POST",
    "GET",
    "GET",
  ]);
});

it("keeps SMTP acceptance after reopening and a queued replay from a second tab", async () => {
  const fetchImpl = vi.fn<typeof fetch>();
  const { drafts, outgoing, options, messages } = await install(fetchImpl);
  const draft = drafts.create(mailboxUuid, { subject: "SMTP accepted" })!;
  const saved = serverDraft(draft.uuid, draft.fields.subject);
  const queued = { ...saved, draft: false, delivery_status: "queued" } as const;
  const sent = {
    ...queued,
    delivery_status: "sent",
    sent_at: "2026-12-01T10:00:02Z",
    updated_at: "2026-12-01T10:00:02Z",
  } as const;
  fetchImpl
    .mockResolvedValueOnce(Response.json(saved, { status: 201 }))
    .mockResolvedValueOnce(Response.json(queued));

  await outgoing.sendDraft(draft.uuid, draft.revision);
  const secondTab = createMailOutgoing(options);
  await messages.applyMailMessageEvent(
    { message: sent },
    { epochGeneration: "smtp", epochVersion: 1 },
    () => true,
  );
  outgoing.observeMessage(sent, () => true);
  secondTab.observeMessage(queued, () => true);

  const expected = { status: "sent", sentAt: sent.sent_at, subject: sent.subject };
  expect(outgoing.getAttempts().get(draft.uuid)).toMatchObject(expected);
  expect(secondTab.getAttempts().get(draft.uuid)).toMatchObject(expected);
  const reopened = createMailOutgoing(options);
  await reopened.reconcileAttempts();
  expect(reopened.getAttempts().get(draft.uuid)).toMatchObject(expected);
  expect(fetchImpl.mock.calls.map(([, options]) => options?.method)).toEqual(["POST", "POST"]);
});

it.each(["matching", "different", "conflict"])(
  "confirms a send with equal revision numbers and %s content across tabs",
  async (kind) => {
    const fetchImpl = vi.fn<typeof fetch>();
    const { drafts, reopenDrafts, outgoing, options } = await install(fetchImpl);
    const draft = drafts.create(mailboxUuid, { subject: "Initial" })!;
    const initial = serverDraft(draft.uuid, "Initial");
    const edited = {
      ...initial,
      subject: "Sent edit",
      updated_at: "2026-12-01T10:00:01Z",
    };
    const queued = { ...edited, draft: false, delivery_status: "queued" } as const;
    fetchImpl
      .mockResolvedValueOnce(Response.json(initial, { status: 201 }))
      .mockResolvedValueOnce(Response.json([initial]))
      .mockResolvedValueOnce(Response.json(initial))
      .mockResolvedValueOnce(Response.json(edited))
      .mockResolvedValueOnce(Response.json(queued))
      .mockResolvedValue(Response.json([]));
    await drafts.save(draft.uuid, draft.revision);
    const second = reopenDrafts();
    const otherOutgoing = createMailOutgoing({ ...options, drafts: second });
    await second.loadList(mailboxUuid);
    expect(second.openSaved(mailboxUuid, draft.uuid)).toBeDefined();
    const firstEdit = drafts.edit(draft.uuid, { subject: edited.subject })!;
    const secondEdit = second.edit(draft.uuid, {
      subject: kind === "matching" ? edited.subject : "Keep second edit",
    })!;
    expect(secondEdit.revision).toBe(firstEdit.revision);
    await expect(outgoing.sendDraft(draft.uuid, firstEdit.revision)).resolves.toMatchObject({
      status: "queued",
    });

    if (kind === "conflict") {
      await second.observeServerDraft(edited, () => true);
      expect(second.snapshot(draft.uuid)?.conflict).toEqual(edited);
      const sent = { ...queued, delivery_status: "sent", sent_at: edited.updated_at } as const;
      outgoing.observeMessage(sent, () => true);
      fetchImpl.mockImplementation((input) => {
        const url = input instanceof Request ? input.url : input.toString();
        return Promise.resolve(
          Response.json(url.endsWith(`/mail/messages/${draft.uuid}`) ? sent : []),
        );
      });
      await otherOutgoing.reconcileAttempts();
    } else {
      expect(otherOutgoing.observeMessage(queued, () => true)).toBe(true);
    }

    expect(second.snapshot(draft.uuid)).toBeUndefined();
    if (kind === "matching") {
      expect(second.latest()).toBeUndefined();
      return;
    }
    const retained = second.latest()!;
    expect(retained.uuid).not.toBe(draft.uuid);
    expect(retained.fields).toEqual(secondEdit.fields);
    expect(reopenDrafts().latest()).toEqual(retained);
    if (kind === "conflict") {
      expect(retained.conflict).toEqual(edited);
      expect(second.resolveConflict(retained.uuid, "server")).toBe(true);
      const resolved = second.latest()!;
      expect(resolved.fields.subject).toBe(edited.subject);
      expect(resolved.confirmedRevision).toBeUndefined();
      fetchImpl.mockImplementation((_input, request) =>
        Promise.resolve(
          Response.json(
            request?.method === "POST" ? serverDraft(retained.uuid, edited.subject) : [],
          ),
        ),
      );
      await expect(second.save(resolved.uuid, resolved.revision)).resolves.toMatchObject({
        serverUuid: retained.uuid,
      });
    }
  },
);

it.each([false, true])(
  "rechecks the original draft before an explicit retry (changed: %s)",
  async (changed) => {
    const fetchImpl = vi.fn<typeof fetch>();
    const { drafts, outgoing } = await install(fetchImpl);
    const draft = drafts.create(mailboxUuid, { subject: "Original" })!;
    const saved = serverDraft(draft.uuid, draft.fields.subject);
    const missing = () => Response.json({ type: "RecordNotFound" }, { status: 404 });
    fetchImpl
      .mockResolvedValueOnce(Response.json(saved, { status: 201 }))
      .mockRejectedValueOnce(new TypeError("response lost"))
      .mockResolvedValueOnce(Response.json({}, { status: 404 }))
      .mockResolvedValueOnce(missing())
      .mockResolvedValueOnce(Response.json(saved));

    await expect(outgoing.sendDraft(draft.uuid, draft.revision)).resolves.toMatchObject({
      status: "checking",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    await outgoing.reconcileAttempts();
    expect(outgoing.getPendingAttempt(draft.uuid)?.status).toBe("retryable");
    const newer = drafts.edit(draft.uuid, { subject: "A local edit" })!;
    await expect(drafts.save(draft.uuid, newer.revision)).resolves.toBeUndefined();
    expect(fetchImpl).toHaveBeenCalledTimes(5);

    fetchImpl
      .mockResolvedValueOnce(missing())
      .mockResolvedValueOnce(Response.json(changed ? { ...saved, subject: "Remote edit" } : saved))
      .mockResolvedValueOnce(missing()) // The UUID was just queued before the repeat POST.
      .mockResolvedValueOnce(Response.json({ ...saved, draft: false, delivery_status: "queued" }));
    await outgoing.retrySend(draft.uuid);
    expect(outgoing.getAttempts().get(draft.uuid)?.status).toBe(changed ? "checking" : "queued");
    const dispatches = fetchImpl.mock.calls
      .map(([url]) => (url instanceof Request ? url.url : url.toString()))
      .filter((url) => url.endsWith("/send/invoke"));
    expect(dispatches).toHaveLength(changed ? 1 : 2);
    expect(dispatches.every((url) => url.includes(draft.uuid))).toBe(true);
    expect(drafts.latest()?.fields.subject).toBe(newer.fields.subject);
  },
);

it("keeps passive outbox refreshes separate from recovery and allows an explicit refresh", async () => {
  const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(outboxPage([])));
  const { outgoing } = await install(fetchImpl);
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  try {
    await outgoing.reconcileAttempts();
    expect(fetchImpl).not.toHaveBeenCalled();

    await outgoing.refreshOutboxIfStale();
    await outgoing.refreshOutboxIfStale();
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    await outgoing.refreshOutbox();
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    clock.mockReturnValue(now + 61_000);
    await outgoing.refreshOutboxIfStale();
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  } finally {
    clock.mockRestore();
  }
});

it("loads the server outbox across pages and validates a failed message before copying it", async () => {
  const fetchImpl = vi.fn<typeof fetch>();
  const { outgoing } = await install(fetchImpl);
  const queued = {
    ...serverDraft(crypto.randomUUID(), "Queued elsewhere"),
    draft: false,
    delivery_status: "queued",
  } as const;
  const failed = {
    ...serverDraft(crypto.randomUUID(), "Failed elsewhere"),
    draft: false,
    delivery_status: "failed",
    updated_at: "2026-12-01T10:00:00.000001Z",
  } as const;
  fetchImpl
    .mockResolvedValueOnce(outboxPage([queued], "page-2"))
    .mockResolvedValueOnce(outboxPage([failed, queued]))
    .mockResolvedValueOnce(Response.json(failed));

  const refreshing = outgoing.refreshOutbox();
  expect(outgoing.getOutboxLoadState()).toBe("loading");
  expect(outgoing.refreshOutbox()).toBe(refreshing);
  await refreshing;
  expect(outgoing.getOutboxLoadState()).toBe("ready");
  expect(outgoing.getAttempts().size).toBe(0);
  expect(outgoing.getOutbox().map((item) => [item.serverUuid, item.status])).toEqual([
    [failed.uuid, "failed"],
    [queued.uuid, "queued"],
  ]);
  expect(outgoing.getOutbox()).toBe(outgoing.getOutbox());
  const requests = fetchImpl.mock.calls.map(
    ([url]) => new URL(url instanceof Request ? url.url : url, "https://example.test"),
  );
  expect(requests[0]?.searchParams.get("q")).toBe(
    'delivery_status = "queued" OR delivery_status = "failed"',
  );
  expect(requests[1]?.searchParams.get("page_marker")).toBe("page-2");

  await expect(outgoing.copyFailedMessage(queued.uuid)).resolves.toBeUndefined();
  const draft = await outgoing.copyFailedMessage(failed.uuid);
  expect(draft?.uuid).not.toBe(failed.uuid);
  expect(draft?.fields.subject).toBe(failed.subject);
  expect(fetchImpl.mock.calls.at(-1)?.[0]).toContain(`/mail/messages/${failed.uuid}`);
});

it("keeps realtime mail updates over an in-flight collection and retains the list on refresh errors", async () => {
  const fetchImpl = vi.fn<typeof fetch>();
  const { outgoing } = await install(fetchImpl);
  const queued = {
    ...serverDraft(crypto.randomUUID(), "Queued elsewhere"),
    draft: false,
    delivery_status: "queued",
  } as const;
  const deleted = { ...queued, uuid: crypto.randomUUID() };
  const failed = { ...queued, delivery_status: "failed" } as const;
  const loading = Promise.withResolvers<Response>();
  fetchImpl.mockReturnValueOnce(loading.promise);
  const refresh = outgoing.refreshOutbox();
  outgoing.observeMessage(failed, () => true);
  outgoing.observeMessageDeletion(deleted.uuid, () => true);
  loading.resolve(outboxPage([queued, deleted]));
  await refresh;
  expect(outgoing.getOutbox()).toMatchObject([{ serverUuid: failed.uuid, status: "failed" }]);

  const snapshot = outgoing.getOutbox();
  outgoing.observeMessage(queued, () => true);
  expect(outgoing.getOutbox()).toBe(snapshot);
  fetchImpl.mockResolvedValueOnce(Response.json({}, { status: 503 }));
  await outgoing.refreshOutbox();
  expect(outgoing.getOutboxLoadState()).toBe("error");
  expect(outgoing.getOutbox()).toBe(snapshot);

  outgoing.observeMessageDeletion(failed.uuid, () => true);
  expect(outgoing.getOutbox()).toEqual([]);
});
