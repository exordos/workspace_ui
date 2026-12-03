import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getStoredWorkspaceAuthLoginId,
  useWorkspaceAuthStore,
} from "~/entities/workspace-auth/workspace-auth.model";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceMailMessageDto } from "~/shared/api/mail-messages.api";
import { WORKSPACE_AUTH_STORAGE_KEY } from "~/shared/lib/workspace-auth-storage.lib";
import { getMailRuntime } from "../../runtime/mail-runtime.lib";
import { createMailboxes } from "../mailboxes/mailboxes.model";
import { createMailMessages } from "../messages/mail-messages.model";
import { cleanupMailCacheLogin } from "./mail-cache-access.lib";
import {
  closeMailCacheDb,
  getMailCacheMembershipRank,
  MAIL_CACHE_DB_NAME,
  MAIL_CACHE_STORES,
  MAIL_CACHE_WINDOW_FORMAT,
  mailCacheFallbackKey,
  openMailCacheDb,
  readMailCacheRequest,
} from "./mail-cache-db";
import { createMailCacheReader } from "./mail-cache-read.lib";
import { createMailCacheWriter } from "./mail-cache-write.lib";
import type {
  MailCacheCatalogRow,
  MailCacheMailboxAccessRow,
  MailCacheMembershipRow,
  MailCacheMessageRow,
  MailCacheOwnerRow,
  MailCacheWindowRow,
} from "./mail-cache-db";
import type { MailCatalog } from "../mailboxes/mailboxes.model";

const owner = {
  accountId: "account-a",
  instanceId: "instance-a",
  organizationId: "organization-a",
  projectId: "22222222-2222-4222-8222-222222222222",
  userUuid: "11111111-1111-4111-8111-111111111111",
};
const ownerKey = workspaceRuntimeOwnerKey(owner);
const mailboxUuid = "33333333-3333-4333-8333-333333333333";
const folderUuid = "44444444-4444-4444-8444-444444444444";
const archiveUuid = "66666666-6666-4666-8666-666666666666";
const messageUuid = "55555555-5555-4555-8555-555555555555";
const inbox = { externalAccountUuid: mailboxUuid, folderUuid };
const archive = { externalAccountUuid: mailboxUuid, folderUuid: archiveUuid };
const starred = { externalAccountUuid: mailboxUuid, starred: true } as const;
const validatedAt = Date.UTC(2026, 11, 1);
const catalog: MailCatalog = {
  accounts: [
    {
      uuid: mailboxUuid,
      provider: "imap_smtp",
      settings: { email: "saved@example.test" },
      disabled: false,
      status: "active",
      capabilities: ["mail"],
    },
  ],
  folders: [
    {
      uuid: folderUuid,
      external_account_uuid: mailboxUuid,
      kind: "inbox",
      name: "Inbox",
      unread_count: 1,
    },
    {
      uuid: archiveUuid,
      external_account_uuid: mailboxUuid,
      kind: "archive",
      name: "Archive",
      unread_count: 0,
    },
  ],
};
const message: WorkspaceMailMessageDto = {
  uuid: messageUuid,
  project_id: owner.projectId,
  folder_uuid: folderUuid,
  external_account_uuid: mailboxUuid,
  created_at: "2026-11-30T12:00:00Z",
  updated_at: "2026-11-30T12:00:00Z",
  from_address: "sender@example.test",
  to_addresses: ["recipient@example.test"],
  cc_addresses: [],
  bcc_addresses: [],
  subject: "Downloaded message",
  payload: { kind: "multipart", parts: [{ kind: "text", content: "Downloaded body" }] },
  attachment_urns: [],
  read: false,
  starred: false,
  draft: false,
  delivery_status: "received",
};

function startSession(): string {
  useWorkspaceAuthStore.getState().setSession({
    ...owner,
    organizationOrigin: "https://workspace.example.test",
    login: "user@example.test",
    profile: {
      uuid: owner.userUuid,
      username: "user",
      firstName: null,
      lastName: null,
      email: null,
    },
    accessToken: "fixture-access-token",
    expiresAtMs: Date.now() + 3_600_000,
  });
  const loginId = getStoredWorkspaceAuthLoginId(owner);
  if (loginId == null) throw new Error("Expected an active saved login");
  return loginId;
}

function openModels(loginId: string, persist = false) {
  const cache = createMailCacheReader(owner, loginId);
  const repository = persist ? { ...cache, ...createMailCacheWriter(owner, loginId) } : cache;
  const runtime = useWorkspaceAuthStore.getState().getCurrentRuntimeContext;
  const mailboxes = createMailboxes(
    owner,
    runtime,
    undefined,
    (scope) => messages.revokeAccess(scope),
    repository,
  );
  const messages = createMailMessages(owner, runtime, mailboxes, undefined, repository);
  return { cache, mailboxes, messages };
}

async function seedDisk(loginId: string): Promise<void> {
  const { messages } = openModels(loginId);
  const db = await openMailCacheDb();
  const write = db.transaction(Object.values(MAIL_CACHE_STORES), "readwrite");
  const scope = { ownerKey, loginId, mailboxUuid, accessGeneration: 1 };
  write.objectStore(MAIL_CACHE_STORES.owners).put({
    ownerKey,
    loginId,
    revoked: false,
    revision: 1,
  } satisfies MailCacheOwnerRow);
  write.objectStore(MAIL_CACHE_STORES.mailboxAccess).put({
    ...scope,
    revoked: false,
  } satisfies MailCacheMailboxAccessRow);
  write.objectStore(MAIL_CACHE_STORES.catalogs).put({
    ownerKey,
    loginId,
    catalog,
    complete: true,
    validatedAt,
  } satisfies MailCacheCatalogRow);
  const record = { message, createdAtKey: "2026-11-30T12:00:00.000000Z" };
  write.objectStore(MAIL_CACHE_STORES.messages).put({
    ...scope,
    messageUuid,
    record,
    resourceRevision: 1,
    validatedAt,
    lastAccessedAt: validatedAt,
    sizeBytes: 15,
  } satisfies MailCacheMessageRow);
  const windowKey = messages.getWindowKey(inbox);
  write.objectStore(MAIL_CACHE_STORES.memberships).put({
    ...scope,
    windowKey,
    messageUuid,
    segment: 0,
    rank: getMailCacheMembershipRank(record),
  } satisfies MailCacheMembershipRow);
  const storedWindow = {
    ...scope,
    windowKey,
    formatVersion: MAIL_CACHE_WINDOW_FORMAT,
    windowRevision: 1,
    validatedAt,
    lastAccessedAt: validatedAt,
    coverage: {
      confirmedThrough: { uuid: messageUuid, createdAtKey: record.createdAtKey },
      gapBeforeUuid: null,
      nextPageMarker: "downloaded-cursor",
      endReached: false,
    },
  } satisfies MailCacheWindowRow;
  write.objectStore(MAIL_CACHE_STORES.windows).put(storedWindow);
  write.objectStore(MAIL_CACHE_STORES.windows).put({
    ...storedWindow,
    windowKey: messages.getWindowKey(starred),
    coverage: {
      confirmedThrough: null,
      gapBeforeUuid: null,
      nextPageMarker: null,
      endReached: true,
    },
  } satisfies MailCacheWindowRow);
  await new Promise<void>((resolve, reject) => {
    write.oncomplete = () => resolve();
    write.onabort = () => reject(new Error("Cannot seed Mail cache", { cause: write.error }));
  });
  await closeMailCacheDb();
}

afterEach(async () => {
  vi.unstubAllGlobals();
  useWorkspaceAuthStore.getState().clear();
  await closeMailCacheDb();
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(MAIL_CACHE_DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(new Error("Cannot delete Mail cache", { cause: request.error }));
  });
});

function mailPage(items: WorkspaceMailMessageDto[], marker?: string) {
  const headers = new Headers({ "X-Pagination-Limit": "20" });
  if (marker != null) headers.set("X-Pagination-Marker", marker);
  return Response.json(items, { headers });
}

function serveMail(
  list: (url: URL) => Response | Promise<Response>,
  detail: () => Response | Promise<Response> = () => Response.json(message),
  currentCatalog: () => MailCatalog = () => catalog,
  write?: (url: URL, init: RequestInit) => Response | Promise<Response>,
) {
  const fetch = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input, "https://workspace.example.test");
    if (write != null && init?.method != null && init.method !== "GET") return write(url, init);
    if (url.pathname.endsWith("/external_accounts/"))
      return Response.json(currentCatalog().accounts);
    if (url.pathname.endsWith("/folders/")) return Response.json(currentCatalog().folders);
    if (url.pathname.endsWith("/messages/")) return list(url);
    if (url.pathname.includes("/mail/folders/")) {
      const folder = currentCatalog().folders.find(({ uuid }) => url.pathname.endsWith(uuid));
      return folder == null ? new Response(null, { status: 404 }) : Response.json(folder);
    }
    return detail();
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

describe("Mail event projection", () => {
  it("revokes a removed mailbox on disk before a catalog refresh", async () => {
    const loginId = startSession();
    await seedDisk(loginId);
    const writer = createMailCacheWriter(owner, loginId);
    const position = await writer.capture();
    if (position == null) throw new Error("Expected a cache write position");
    await expect(
      writer.saveCatalog(position, { removedMailboxUuid: mailboxUuid }, Date.now(), () => true),
    ).resolves.toMatchObject({ revision: expect.any(Number) });
    await expect(writer.saveCatalog(position, catalog, Date.now(), () => true)).resolves.toBe(
      "conflict",
    );

    await closeMailCacheDb();
    const reader = createMailCacheReader(owner, loginId);
    await expect(reader.readCatalog()).resolves.toMatchObject({
      catalog: { accounts: [], folders: [] },
      validatedAt,
    });
    await expect(reader.readMessage(messageUuid)).resolves.toBeUndefined();
  });

  it("acknowledges a closed Mail baseline with a durable fallback when IndexedDB is blocked", async () => {
    const loginId = startSession();
    await seedDisk(loginId);
    const mail = getMailRuntime(owner, loginId);
    const request = serveMail(() => mailPage([]));
    const boundary = { epochGeneration: "fresh", epochVersion: 50 };
    const open = vi.spyOn(indexedDB, "open").mockImplementation(() => {
      throw new DOMException("fixture blocked Mail", "SecurityError");
    });
    const setItem = Storage.prototype.setItem;
    const key = mailCacheFallbackKey(ownerKey);
    const denyMarker = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      storageKey,
      value,
    ) {
      if (storageKey === key)
        throw new DOMException("fixture blocked marker", "QuotaExceededError");
      setItem.call(this, storageKey, value);
    });
    try {
      await expect(mail.prepareRealtimeSnapshot(boundary, () => true)).rejects.toThrow(
        "Mail snapshot has no durable reconciliation marker",
      );
      denyMarker.mockRestore();
      await expect(mail.prepareRealtimeSnapshot(boundary, () => true)).resolves.toBeUndefined();
      expect(window.localStorage.getItem(key)).toBe(loginId);
      expect(mail.storageLimited.getState()).toBe(true);
    } finally {
      denyMarker.mockRestore();
      open.mockRestore();
    }
    expect(request).not.toHaveBeenCalled();
    await expect(mail.hasRealtimeBaseline(boundary)).resolves.toBe(true);
    await expect(createMailCacheReader(owner, loginId).readCatalog()).resolves.toBeUndefined();
    await mail.mailboxes.refresh();
    expect(mail.mailboxes.getSnapshot().freshness?.source).toBe("network");
  });

  it("falls back after an event storage failure and never reuses the saved Mail snapshot", async () => {
    const loginId = startSession();
    await seedDisk(loginId);
    const mail = getMailRuntime(owner, loginId);
    const boundary = { epochGeneration: "fresh", epochVersion: 50 };
    const remove = {
      type: "mail",
      kind: "mail.message.deleted",
      epoch_version: 51,
      project_id: owner.projectId,
      user_uuid: owner.userUuid,
      snapshot: { uuid: messageUuid, folder_uuid: folderUuid },
    } as const;
    await mail.prepareRealtimeSnapshot(boundary, () => true);
    await expect(
      mail.applyMailEvent(remove, { epochGeneration: "old", isCurrent: () => true }),
    ).rejects.toThrow("Mail event has no durable projection");
    const key = mailCacheFallbackKey(ownerKey);
    expect(window.localStorage.getItem(key)).not.toBe(loginId);

    const put = IDBObjectStore.prototype.put;
    const invalidWrite = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (
      this: IDBObjectStore,
      value,
      key,
    ) {
      if (this.name === MAIL_CACHE_STORES.messages) throw new TypeError("fixture projection bug");
      return put.call(this, value, key);
    });
    try {
      await expect(
        mail.applyMailEvent(remove, { epochGeneration: "fresh", isCurrent: () => true }),
      ).rejects.toThrow("fixture projection bug");
      expect(window.localStorage.getItem(key)).not.toBe(loginId);
    } finally {
      invalidWrite.mockRestore();
    }

    await closeMailCacheDb();
    const open = vi.spyOn(indexedDB, "open").mockImplementation(() => {
      throw new DOMException("fixture blocked Mail", "SecurityError");
    });
    try {
      await expect(
        mail.applyMailEvent(remove, { epochGeneration: "fresh", isCurrent: () => true }),
      ).resolves.toBeUndefined();
      expect(window.localStorage.getItem(key)).toBe(loginId);
    } finally {
      open.mockRestore();
    }
    const peer = createMailCacheReader(owner, loginId);
    await expect(peer.readMessage(messageUuid)).resolves.toBeUndefined();
    await expect(
      peer.readWindow(mail.messages.getWindowKey(inbox), mailboxUuid),
    ).resolves.toBeUndefined();
  });

  it("marks closed Mail snapshots for reconciliation across a restart without fetching them", async () => {
    const loginId = startSession();
    await seedDisk(loginId);
    const mail = getMailRuntime(owner, loginId);
    const request = serveMail(() => mailPage([]));
    const boundary = { epochGeneration: "fresh", epochVersion: 50 };
    const writer = createMailCacheWriter(owner, loginId);
    const oldWrite = await writer.capture();
    if (oldWrite == null) throw new Error("Expected a cache write position");
    await expect(mail.hasRealtimeBaseline(boundary)).resolves.toBe(false);
    await mail.prepareRealtimeSnapshot(boundary, () => true);
    expect(request).not.toHaveBeenCalled();
    await expect(mail.hasRealtimeBaseline(boundary)).resolves.toBe(true);
    await expect(mail.hasRealtimeBaseline({ ...boundary, epochVersion: 49 })).resolves.toBe(false);
    await expect(writer.saveCatalog(oldWrite, catalog, Date.now(), () => true)).resolves.toBe(
      "conflict",
    );

    await closeMailCacheDb();
    const restored = createMailCacheReader(owner, loginId);
    await expect(restored.readCatalog()).resolves.toMatchObject({ validatedAt: null });
    await expect(
      restored.readWindow(mail.messages.getWindowKey(inbox), mailboxUuid),
    ).resolves.toMatchObject({
      members: [{ record: { message } }],
      coverage: null,
      validatedAt: null,
    });
    await expect(restored.readMessage(messageUuid)).resolves.toMatchObject({ validatedAt: null });
    expect(request).not.toHaveBeenCalled();
  });

  it("rechecks the open reader and Inbox on a new epoch while fencing the previous GET", async () => {
    const loginId = startSession();
    const mail = getMailRuntime(owner, loginId);
    const previousResponse = Promise.withResolvers<Response>();
    const previousStarted = Promise.withResolvers<void>();
    let phase: "initial" | "old-request" | "reset" = "initial";
    const request = serveMail(
      () => (phase === "reset" ? mailPage([]) : mailPage([message], "old-marker")),
      () => {
        if (phase === "initial") return Response.json(message);
        if (phase === "reset") return new Response(null, { status: 404 });
        previousStarted.resolve();
        return previousResponse.promise;
      },
    );
    await mail.mailboxes.refresh();
    await mail.messages.refreshFolder(inbox);
    await mail.messages.openMessage(messageUuid);
    const close = mail.setActiveCacheScope({
      windowKey: mail.messages.getWindowKey(inbox),
      messageUuid,
    });

    phase = "old-request";
    const oldDetail = mail.messages.refreshMessage(messageUuid);
    await previousStarted.promise;
    request.mockClear();
    phase = "reset";
    await mail.prepareRealtimeSnapshot({ epochGeneration: "fresh", epochVersion: 50 }, () => true);
    previousResponse.resolve(Response.json(message));
    await oldDetail;
    close();

    const requests = request.mock.calls.map(
      ([url]) => new URL(url, "https://workspace.example.test"),
    );
    expect(requests.filter(({ searchParams }) => searchParams.has("q"))).toHaveLength(1);
    expect(requests.filter(({ searchParams }) => !searchParams.has("q"))).toHaveLength(4);
    expect(mail.messages.getMessageDetail(messageUuid)).toMatchObject({
      record: null,
      unavailable: true,
    });
    expect(mail.messages.getWindowSnapshot(inbox).page).toMatchObject({
      confirmedUuids: [],
      tailUuids: [],
      nextPageMarker: null,
    });
    await closeMailCacheDb();
    await expect(
      createMailCacheReader(owner, loginId).readMessage(messageUuid),
    ).resolves.toBeUndefined();
  });

  it("publishes a peer's committed creation into a second open window", async () => {
    const loginId = startSession();
    const first = openModels(loginId, true);
    const second = openModels(loginId, true);
    serveMail(() => mailPage([]));
    await Promise.all([first.mailboxes.refresh(), second.mailboxes.refresh()]);
    await Promise.all([first.messages.refreshFolder(inbox), second.messages.refreshFolder(inbox)]);
    const event = { epochGeneration: "journal", epochVersion: 1 };
    const change = { message, created: true } as const;
    await first.messages.applyMailMessageEvent(change, event, () => true);
    expect(second.messages.getWindowSnapshot(inbox).page?.confirmedUuids).toEqual([]);
    await second.messages.applyMailMessageEvent(change, event, () => true);
    await second.messages.applyMailMessageEvent(change, event, () => true);
    expect(first.messages.getWindowSnapshot(inbox).page?.confirmedUuids).toEqual([messageUuid]);
    expect(second.messages.getWindowSnapshot(inbox).page?.confirmedUuids).toEqual([messageUuid]);
  });

  it("accepts a strictly newer command result after an earlier event for the same message", async () => {
    const loginId = startSession();
    const { mailboxes, messages } = getMailRuntime(owner, loginId);
    serveMail(() => mailPage([message]));
    await mailboxes.refresh();
    await messages.refreshFolder(inbox);
    await messages.openMessage(messageUuid);
    const confirm = messages.captureConfirmedMutation();
    expect(confirm).not.toBeNull();
    const earlier = { ...message, starred: true, updated_at: "2026-11-30T12:00:01.123456Z" };
    const confirmed = { ...earlier, read: true, updated_at: "2026-11-30T12:00:01.123457Z" };
    await messages.applyMailMessageEvent(
      { message: earlier },
      { epochGeneration: "journal", epochVersion: 1 },
      () => true,
    );
    expect(messages.getMessageDetail(messageUuid).record?.message).toEqual(earlier);
    await confirm?.({ message: confirmed });
    expect(messages.getMessageDetail(messageUuid).record?.message).toEqual(confirmed);
    await closeMailCacheDb();
    await expect(
      createMailCacheReader(owner, loginId).readMessage(messageUuid),
    ).resolves.toMatchObject({
      record: { message: confirmed },
    });
  });

  it("publishes a restored message after the in-flight catalog confirms its new folder", async () => {
    const loginId = startSession();
    const mail = getMailRuntime(owner, loginId);
    mail.setActiveCacheScope({});
    const folder = {
      uuid: "77777777-7777-4777-8777-777777777777",
      external_account_uuid: mailboxUuid,
      name: "Restored",
      kind: "custom",
      unread_count: 1,
    } as const;
    const restored = { ...message, folder_uuid: folder.uuid, updated_at: "2026-11-30T12:00:01Z" };
    const request = serveMail(() => mailPage([message]));
    await mail.mailboxes.refresh();
    await mail.messages.refreshFolder(inbox);
    await mail.messages.openMessage(messageUuid);

    const catalogStarted = Promise.withResolvers<void>();
    const catalogResponse = Promise.withResolvers<Response>();
    const normalFetch = request.getMockImplementation();
    if (normalFetch == null) throw new Error("Missing Mail fetch fixture");
    request.mockImplementation((input) => {
      if (new URL(input, "https://workspace.example.test").pathname.endsWith("/mail/folders/")) {
        catalogStarted.resolve();
        return catalogResponse.promise;
      }
      return normalFetch(input);
    });
    const envelope = {
      type: "mail",
      project_id: owner.projectId,
      user_uuid: owner.userUuid,
    } as const;
    const journal = { epochGeneration: "journal", isCurrent: () => true };
    await mail.applyMailEvent(
      {
        ...envelope,
        kind: "mail.folder.created",
        snapshot: folder,
        epoch_version: 1,
      },
      journal,
    );
    await catalogStarted.promise;
    const restore = mail.applyMailEvent(
      {
        ...envelope,
        kind: "mail.message.updated",
        snapshot: restored,
        epoch_version: 2,
      },
      journal,
    );
    const cache = createMailCacheReader(owner, loginId);
    await cache.readMessage(messageUuid);
    catalogResponse.resolve(Response.json([...catalog.folders, folder]));
    await restore;
    expect(mail.mailboxes.getFolder(folder.uuid)).toMatchObject(folder);
    expect(mail.messages.getMessageDetail(messageUuid).record?.message).toEqual(restored);
    await expect(cache.readMessage(messageUuid)).resolves.toMatchObject({
      record: { message: restored },
    });
  });

  it("applies flags, move and delete across RAM and a reopened cache while fencing older GETs", async () => {
    const loginId = startSession();
    const { mailboxes, messages, applyMailEvent, setActiveCacheScope } = getMailRuntime(
      owner,
      loginId,
    );
    setActiveCacheScope({});
    const olderInbox = Promise.withResolvers<Response>();
    const olderDetail = Promise.withResolvers<Response>();
    const pageStarted = Promise.withResolvers<void>();
    const detailStarted = Promise.withResolvers<void>();
    let holdInbox = false;
    let unread = [1, 0];
    const request = serveMail(
      (url) => {
        if (url.searchParams.get("folder_uuid") === archiveUuid || url.searchParams.has("starred"))
          return mailPage([]);
        if (!holdInbox) return mailPage([message]);
        pageStarted.resolve();
        return olderInbox.promise;
      },
      () => {
        detailStarted.resolve();
        return olderDetail.promise;
      },
      () => ({
        accounts: catalog.accounts,
        folders: catalog.folders.map((folder, index) => ({
          ...folder,
          unread_count: unread[index] ?? 0,
        })),
      }),
    );
    await mailboxes.refresh();
    await Promise.all([
      messages.refreshFolder(inbox),
      messages.refreshFolder(archive),
      messages.refreshFolder(starred),
    ]);
    await messages.openMessage(messageUuid);
    const messageContext = {
      type: "mail",
      project_id: owner.projectId,
      user_uuid: owner.userUuid,
    } as const;
    const journal = { epochGeneration: "journal", isCurrent: () => true };
    const flags = {
      ...message,
      starred: true,
      read: true,
      updated_at: "2026-11-30T12:00:01.123456Z",
    };
    unread = [0, 0];
    const confirmFlags = messages.captureConfirmedMutation();
    expect(confirmFlags).not.toBeNull();
    const flagEvent = {
      ...messageContext,
      kind: "mail.message.updated",
      epoch_version: 1,
      snapshot: flags,
    } as const;
    await applyMailEvent(flagEvent, journal);
    await confirmFlags?.({ message: flags });
    await applyMailEvent(flagEvent, journal);
    expect(messages.getMessageDetail(messageUuid).record?.message).toEqual(flags);
    expect(messages.getWindowSnapshot(starred).page?.confirmedUuids).toEqual([messageUuid]);
    await vi.waitFor(() => expect(mailboxes.getFolder(folderUuid)?.unread_count).toBe(0));
    const folderDetails = () =>
      request.mock.calls.filter(([url]) => url.includes("/mail/folders/") && !url.endsWith("/"));
    expect(folderDetails()).toHaveLength(1);

    holdInbox = true;
    const readingOld = messages.refreshMessage(messageUuid);
    const loadingOld = messages.refreshFolder(inbox);
    const applyOldAction = messages.captureConfirmedMutation();
    expect(applyOldAction).not.toBeNull();
    await Promise.all([pageStarted.promise, detailStarted.promise]);
    const moved = {
      ...flags,
      folder_uuid: archiveUuid,
      read: false,
      updated_at: "2026-11-30T12:00:02Z",
    };
    unread = [0, 1];
    await applyMailEvent(
      {
        ...messageContext,
        kind: "mail.message.updated",
        epoch_version: 2,
        snapshot: moved,
      },
      journal,
    );
    olderInbox.resolve(mailPage([message], "older-marker"));
    olderDetail.resolve(Response.json(message));
    await Promise.all([readingOld, loadingOld, applyOldAction?.({ message: flags })]);
    expect(messages.getWindowSnapshot(inbox).page?.confirmedUuids).toEqual([]);
    expect(messages.getWindowSnapshot(inbox).page?.nextPageMarker).toBeNull();
    expect(messages.getWindowSnapshot(archive).page?.confirmedUuids).toEqual([messageUuid]);
    expect(messages.getMessageDetail(messageUuid).record?.message).toEqual(moved);
    await vi.waitFor(() => expect(mailboxes.getFolder(archiveUuid)?.unread_count).toBe(1));
    expect(folderDetails().map(([url]) => url.split("/").at(-1))).toEqual([
      folderUuid,
      folderUuid,
      archiveUuid,
    ]);

    const cache = createMailCacheReader(owner, loginId);
    await closeMailCacheDb();
    expect(await cache.readWindow(messages.getWindowKey(inbox), mailboxUuid)).toMatchObject({
      members: [],
      coverage: { nextPageMarker: null, confirmedThrough: null },
    });
    expect(await cache.readWindow(messages.getWindowKey(archive), mailboxUuid)).toMatchObject({
      members: [{ record: { message: moved } }],
    });
    const movedCatalog = await cache.readCatalog();
    expect(movedCatalog?.catalog.folders.map(({ unread_count }) => unread_count)).toEqual([0, 1]);

    unread = [0, 0];
    const deleted = {
      ...messageContext,
      kind: "mail.message.deleted",
      epoch_version: 3,
      snapshot: { uuid: messageUuid, folder_uuid: archiveUuid },
    } as const;
    await applyMailEvent(deleted, journal);
    await applyMailEvent(deleted, journal);
    await applyMailEvent(
      {
        ...messageContext,
        kind: "mail.message.updated",
        epoch_version: 2,
        snapshot: moved,
      },
      journal,
    );
    expect(messages.getMessageDetail(messageUuid)).toMatchObject({
      unavailable: true,
      record: null,
    });
    expect(messages.getWindowSnapshot(archive).page?.confirmedUuids).toEqual([]);
    expect(messages.getWindowSnapshot(starred).page?.confirmedUuids).toEqual([]);
    await vi.waitFor(() => expect(mailboxes.getFolder(archiveUuid)?.unread_count).toBe(0));
    await closeMailCacheDb();
    expect(await cache.readMessage(messageUuid)).toBeUndefined();
    expect(await cache.readWindow(messages.getWindowKey(archive), mailboxUuid)).toMatchObject({
      members: [],
      coverage: { confirmedThrough: null },
    });
    const deletedCatalog = await cache.readCatalog();
    expect(deletedCatalog?.catalog.folders.map(({ unread_count }) => unread_count)).toEqual([0, 0]);
  });

  it("projects confirmed REST folder actions and keeps permanent deletion after reopening the cache", async () => {
    const loginId = startSession();
    const { mailboxes, messages, messageActions, applyMailEvent, setActiveCacheScope } =
      getMailRuntime(owner, loginId);
    setActiveCacheScope({});
    const trashUuid = "77777777-7777-4777-8777-777777777777";
    const fallbackUuid = "88888888-8888-4888-8888-888888888888";
    const otherAccountUuid = "99999999-9999-4999-8999-999999999999";
    const otherFolderUuid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const queued = {
      ...message,
      uuid: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      delivery_status: "queued",
      read: true,
    } as const;
    const trash = {
      uuid: trashUuid,
      external_account_uuid: mailboxUuid,
      kind: "trash",
      name: "Trash",
    } as const;
    let rows: MailCatalog["folders"] = [
      ...catalog.folders,
      { ...trash, unread_count: 0 },
      { ...trash, uuid: otherFolderUuid, external_account_uuid: otherAccountUuid, unread_count: 0 },
    ];
    let current: WorkspaceMailMessageDto | undefined = message;
    let version = 0;
    const deleteResponse = Promise.withResolvers<Response>();
    const request = serveMail(
      (url) => {
        const target = url.searchParams.get("folder_uuid") ?? "";
        const candidates = current == null ? [queued] : [current, queued];
        return mailPage(candidates.filter(({ folder_uuid }) => folder_uuid === target));
      },
      () => (current == null ? new Response(null, { status: 404 }) : Response.json(current)),
      () => ({
        accounts: catalog.accounts.concat({ ...catalog.accounts[0]!, uuid: otherAccountUuid }),
        folders: rows.map((row) => ({
          ...row,
          unread_count: Number(row.uuid === current?.folder_uuid),
        })),
      }),
      (url, init) => {
        if (init.method === "DELETE") return deleteResponse.promise;
        let target = trashUuid;
        if (url.pathname.endsWith("/move/invoke")) target = archiveUuid;
        if (url.pathname.endsWith("/restore/invoke")) {
          target = fallbackUuid;
          rows = rows
            .filter(({ uuid }) => uuid !== archiveUuid)
            .concat({
              ...trash,
              uuid: fallbackUuid,
              kind: "inbox",
              name: "Restored Inbox",
              unread_count: 0,
            });
        }
        current = {
          ...message,
          folder_uuid: target,
          updated_at: `2026-11-30T12:00:0${++version}Z`,
        };
        return Response.json(current);
      },
    );
    await mailboxes.refresh();
    await Promise.all([messages.refreshFolder(inbox), messages.refreshFolder(archive)]);
    request.mockClear();

    await expect(
      messageActions.changeFolder(messageUuid, { type: "move", folderUuid: otherFolderUuid }),
    ).resolves.toBe(false);
    await expect(
      messageActions.changeFolder(queued.uuid, { type: "move", folderUuid: trashUuid }),
    ).resolves.toBe(false);
    await expect(messageActions.changeFolder(queued.uuid, { type: "trash" })).resolves.toBe(false);
    await expect(messageActions.changeFolder(queued.uuid, { type: "delete" })).resolves.toBe(false);
    expect(request).not.toHaveBeenCalled();

    await expect(
      messageActions.changeFolder(messageUuid, { type: "move", folderUuid: archiveUuid }),
    ).resolves.toBe(true);
    expect(messages.getWindowSnapshot(inbox).page?.confirmedUuids).toEqual([queued.uuid]);
    expect(messages.getWindowSnapshot(archive).page?.confirmedUuids).toEqual([messageUuid]);
    await vi.waitFor(() => {
      expect(mailboxes.getFolder(folderUuid)?.unread_count).toBe(0);
      expect(mailboxes.getFolder(archiveUuid)?.unread_count).toBe(1);
    });

    await expect(messageActions.changeFolder(messageUuid, { type: "trash" })).resolves.toBe(true);
    expect(messages.getMessage(messageUuid)?.message.folder_uuid).toBe(trashUuid);
    await vi.waitFor(() => expect(mailboxes.getFolder(trashUuid)?.unread_count).toBe(1));
    await expect(messageActions.changeFolder(messageUuid, { type: "restore" })).resolves.toBe(true);
    expect(messages.getMessage(messageUuid)?.message.folder_uuid).toBe(fallbackUuid);
    expect(mailboxes.getFolder(archiveUuid)).toBeUndefined();
    await vi.waitFor(() => expect(mailboxes.getFolder(trashUuid)?.unread_count).toBe(0));
    expect(mailboxes.getFolder(fallbackUuid)?.unread_count).toBe(1);

    await expect(messageActions.changeFolder(messageUuid, { type: "trash" })).resolves.toBe(true);
    await messages.openMessage(messageUuid);
    const deleting = messageActions.changeFolder(messageUuid, { type: "delete" });
    expect(messageActions.getPending().has(messageUuid)).toBe(true);
    await applyMailEvent(
      {
        type: "mail",
        project_id: owner.projectId,
        user_uuid: owner.userUuid,
        kind: "mail.message.updated",
        epoch_version: 1,
        snapshot: {
          ...message,
          folder_uuid: trashUuid,
          starred: true,
          updated_at: "2026-11-30T12:00:05Z",
        },
      },
      { epochGeneration: "journal", isCurrent: () => true },
    );
    expect(messages.getMessage(messageUuid)?.message.starred).toBe(true);
    current = undefined;
    deleteResponse.resolve(new Response(null, { status: 204 }));
    await expect(deleting).resolves.toBe(true);
    expect(messages.getMessageDetail(messageUuid)).toMatchObject({
      unavailable: true,
      record: null,
    });
    await closeMailCacheDb();
    await expect(
      createMailCacheReader(owner, loginId).readMessage(messageUuid),
    ).resolves.toBeUndefined();
  });

  it("keeps a durable tombstone for a delete received before the mailbox opens", async () => {
    const loginId = startSession();
    const runtime = getMailRuntime(owner, loginId);
    const event = {
      type: "mail",
      kind: "mail.message.deleted",
      snapshot: { uuid: messageUuid },
      project_id: owner.projectId,
      user_uuid: owner.userUuid,
      epoch_version: 1,
    } as const;
    const request = serveMail(() => mailPage([message]));
    await runtime.applyMailEvent(event, { epochGeneration: "journal", isCurrent: () => true });
    expect(request).not.toHaveBeenCalled();

    await closeMailCacheDb();
    const reopened = openModels(loginId, true);
    await reopened.mailboxes.refresh();
    await reopened.messages.openMessage(messageUuid);
    expect(reopened.messages.getMessageDetail(messageUuid)).toMatchObject({
      unavailable: true,
      record: null,
    });
    expect(await reopened.cache.readMessage(messageUuid)).toBeUndefined();
  });

  it("reconciles a warm catalog on reopening without requests while Mail is closed", async () => {
    const loginId = startSession();
    const { mailboxes, applyMailEvent, setActiveCacheScope } = getMailRuntime(owner, loginId);
    const close = setActiveCacheScope({});
    let unread = 1;
    const request = serveMail(
      () => mailPage([]),
      undefined,
      () => ({
        ...catalog,
        folders: catalog.folders.map((folder) => ({ ...folder, unread_count: unread })),
      }),
    );
    await mailboxes.refresh();
    expect(mailboxes.getFolder(folderUuid)?.unread_count).toBe(1);
    close();
    request.mockClear();
    unread = 0;
    await applyMailEvent(
      {
        type: "mail",
        kind: "mail.message.updated",
        snapshot: { ...message, read: true },
        project_id: owner.projectId,
        user_uuid: owner.userUuid,
        epoch_version: 1,
      },
      { epochGeneration: "journal", isCurrent: () => true },
    );
    expect(request).not.toHaveBeenCalled();
    const cache = createMailCacheReader(owner, loginId);
    const cached = await cache.readCatalog();
    expect(cached?.validatedAt).toBeNull();

    setActiveCacheScope({});
    mailboxes.load();
    await mailboxes.refresh();
    expect(mailboxes.getFolder(folderUuid)?.unread_count).toBe(0);
    expect(request).toHaveBeenCalledTimes(2);
  });
});

describe("Mail page cache writes", () => {
  it("appends a committed page without reading its prefix bodies or rewriting its links", async () => {
    const loginId = startSession();
    const { cache, mailboxes, messages } = openModels(loginId, true);
    const older = {
      ...message,
      uuid: "99999999-9999-4999-8999-999999999999",
      created_at: "2026-11-30T11:59:59Z",
    };
    const removed = {
      ...older,
      uuid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      created_at: "2026-11-30T11:59:58Z",
    };
    const newest = {
      ...message,
      uuid: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      created_at: "2026-11-30T12:00:01Z",
    };
    let rows = [message, older, removed];
    serveMail((url) =>
      url.searchParams.has("page_marker") ? mailPage([older]) : mailPage(rows, "next"),
    );
    await mailboxes.refresh();
    await messages.refreshFolder(inbox);
    rows = [newest, message];
    await messages.refreshFolder(inbox);
    expect(messages.getWindowSnapshot(inbox).page?.tailUuids).toEqual([older.uuid, removed.uuid]);

    const reads = vi.spyOn(IDBObjectStore.prototype, "get");
    const puts = vi.spyOn(IDBObjectStore.prototype, "put");
    const deletes = vi.spyOn(IDBObjectStore.prototype, "delete");
    const isBody = (store: unknown) =>
      (store as IDBObjectStore).name === MAIL_CACHE_STORES.messages;
    const isLink = (store: unknown) =>
      (store as IDBObjectStore).name === MAIL_CACHE_STORES.memberships;
    try {
      await messages.loadMore(inbox);
      expect(reads.mock.calls.filter((_, index) => isBody(reads.mock.contexts[index]))).toEqual([
        [[ownerKey, older.uuid]],
      ]);
      expect(puts.mock.calls.filter((_, index) => isLink(puts.mock.contexts[index]))).toEqual([
        [expect.objectContaining({ messageUuid: older.uuid, segment: 0 })],
      ]);
      expect(deletes.mock.calls.filter((_, index) => isLink(deletes.mock.contexts[index]))).toEqual(
        [[[ownerKey, messages.getWindowKey(inbox), removed.uuid]]],
      );
    } finally {
      reads.mockRestore();
      puts.mockRestore();
      deletes.mockRestore();
    }

    await closeMailCacheDb();
    expect(await cache.readWindow(messages.getWindowKey(inbox), mailboxUuid)).toMatchObject({
      members: [newest, message, older].map((message) => ({ record: { message }, segment: 0 })),
      coverage: { nextPageMarker: null, gapBeforeUuid: null },
    });
  });

  it("retries a quota failure after evicting an inactive window and rejects the earlier GET", async () => {
    const loginId = startSession();
    await seedDisk(loginId);
    const { cache, messages } = openModels(loginId);
    const scope = (query: typeof inbox | typeof starred) => ({
      mailboxUuid,
      windowKey: messages.getWindowKey(query),
    });
    const pinned = { ...message, starred: true };
    const orphan = { ...pinned, uuid: "77777777-7777-4777-8777-777777777777" };
    const detail = { ...pinned, uuid: "88888888-8888-4888-8888-888888888888" };
    const shared = {
      ...pinned,
      uuid: "99999999-9999-4999-8999-999999999999",
      folder_uuid: archiveUuid,
    };
    const record = (value: WorkspaceMailMessageDto) => ({
      message: value,
      createdAtKey: "2026-11-30T12:00:00.000000Z",
    });
    const writer = createMailCacheWriter(owner, loginId, undefined, {
      getActiveScope: () => ({ windowKey: scope(archive).windowKey, messageUuid: detail.uuid }),
    });
    async function save(
      query: typeof inbox | typeof starred,
      rows: WorkspaceMailMessageDto[],
      now: number,
    ) {
      const target = scope(query);
      const position = await writer.capture(target);
      if (position == null) throw new Error("Expected available Mail cache");
      return writer.savePage(
        position,
        target,
        {
          confirmed: rows.map(record),
          tail: [],
          incoming: new Set(rows.map(({ uuid }) => uuid)),
          pageMarker: null,
          nextPageMarker: null,
          gapBeforeUuid: null,
        },
        now,
        () => true,
      );
    }
    expect(await save(archive, [shared], validatedAt - 2)).toBe("saved");
    expect(await save(starred, [pinned, orphan, detail, shared], validatedAt - 1)).toBe("saved");
    const earlier = await writer.capture();
    if (earlier == null) throw new Error("Expected available Mail cache");

    const put = IDBObjectStore.prototype.put;
    let attempts = 0;
    const quota = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      if (this.name === MAIL_CACHE_STORES.windows && ++attempts === 1) {
        throw new DOMException("Disk is full", "QuotaExceededError");
      }
      return put.call(this, value, key);
    });
    const updated = { ...pinned, subject: "After cleanup" };
    try {
      expect(await save(inbox, [updated], validatedAt + 1)).toBe("saved");
    } finally {
      quota.mockRestore();
    }
    expect(attempts).toBe(2);
    expect(await writer.saveMessage(earlier, record(orphan), validatedAt + 2, () => true)).toBe(
      "conflict",
    );
    await closeMailCacheDb();
    expect(await cache.readWindow(scope(starred).windowKey, mailboxUuid)).toBeUndefined();
    expect(await cache.readWindow(scope(archive).windowKey, mailboxUuid)).toMatchObject({
      members: [{ record: { message: shared } }],
    });
    expect(await cache.readWindow(scope(inbox).windowKey, mailboxUuid)).toMatchObject({
      members: [{ record: { message: updated } }],
    });
    expect(await cache.readMessage(detail.uuid)).toMatchObject({ record: { message: detail } });
    expect(await cache.readMessage(orphan.uuid)).toBeUndefined();
  });

  it("keeps the previous durable page and signals RAM storage after the quota retry fails", async () => {
    const loginId = startSession();
    await seedDisk(loginId);
    const runtime = getMailRuntime(owner, loginId);
    const { mailboxes, messages, storageLimited } = runtime;
    const updated = { ...message, subject: "Only in RAM" };
    serveMail(() => mailPage([updated], "ram-cursor"));
    await mailboxes.refresh();

    const put = IDBObjectStore.prototype.put;
    let attempts = 0;
    const quota = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      if (this.name === MAIL_CACHE_STORES.windows) {
        attempts += 1;
        throw new DOMException("Disk is full", "QuotaExceededError");
      }
      return put.call(this, value, key);
    });
    try {
      await messages.refreshFolder(inbox);
    } finally {
      quota.mockRestore();
    }
    expect(attempts).toBe(2);
    expect(storageLimited.getState()).toBe(true);
    expect(messages.getWindowSnapshot(inbox).page?.nextPageMarker).toBe("ram-cursor");
    await closeMailCacheDb();
    const cache = createMailCacheReader(owner, loginId);
    expect(await cache.readWindow(messages.getWindowKey(inbox), mailboxUuid)).toMatchObject({
      members: [{ record: { message } }],
      coverage: { nextPageMarker: "downloaded-cursor" },
    });
  });

  it.each(["page-one", "page-two"])("keeps the cache after abort (%s)", async (failedMarker) => {
    const loginId = startSession();
    const { cache, mailboxes, messages } = openModels(loginId, true);
    const pinned = { ...message, starred: true };
    const replacement = { ...pinned, subject: "New subject" };
    let rows = [pinned];
    let marker = "page-one";
    serveMail((url) =>
      url.searchParams.has("starred") ? mailPage([pinned]) : mailPage(rows, marker),
    );
    await mailboxes.refresh();
    await messages.refreshFolder(inbox);
    await messages.refreshFolder(starred);

    const windowKey = messages.getWindowKey(inbox);
    const starredKey = messages.getWindowKey(starred);
    const second = { ...pinned, uuid: "99999999-9999-4999-8999-999999999999", starred: false };
    rows = [replacement, second];
    marker = failedMarker;
    const put = IDBObjectStore.prototype.put;
    const abort = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      const request = put.call(this, value, key);
      if (this.name === MAIL_CACHE_STORES.windows) this.transaction.abort();
      return request;
    });
    try {
      await messages.refreshFolder(inbox);
    } finally {
      abort.mockRestore();
    }
    expect(messages.getWindowSnapshot(inbox).page?.nextPageMarker).toBe(failedMarker);
    await closeMailCacheDb();
    expect(await cache.readCatalog()).toMatchObject({ catalog });
    expect(await cache.readWindow(windowKey, mailboxUuid)).toMatchObject({
      members: [{ record: { message: pinned }, segment: 0 }],
      coverage: { nextPageMarker: "page-one" },
    });
    expect(await cache.readMessage(second.uuid)).toBeUndefined();
    expect(await cache.readWindow(starredKey, mailboxUuid)).toMatchObject({
      members: [{ record: { message: pinned } }],
    });

    const third = { ...second, uuid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" };
    rows = [third];
    marker = "page-three";
    await messages.loadMore(inbox);
    const sameMarker = failedMarker === "page-one";
    expect(messages.getWindowSnapshot(inbox)).toMatchObject({
      page: sameMarker
        ? { confirmedUuids: [messageUuid], nextPageMarker: "page-one" }
        : {
            confirmedUuids: [messageUuid, second.uuid, third.uuid],
            nextPageMarker: "page-three",
          },
      error: sameMarker ? { operation: "head" } : null,
    });
    expect(await cache.readWindow(windowKey, mailboxUuid)).toMatchObject({
      coverage: { nextPageMarker: "page-one" },
    });

    rows = [replacement, second, third];
    await messages.refreshFolder(inbox);
    await closeMailCacheDb();
    expect(await cache.readWindow(windowKey, mailboxUuid)).toMatchObject({
      members: [
        { record: { message: replacement } },
        { record: { message: second } },
        { record: { message: third } },
      ],
      coverage: { nextPageMarker: "page-three" },
    });
    expect(await cache.readWindow(starredKey, mailboxUuid)).toMatchObject({
      members: [{ record: { message: replacement } }],
    });
    const db = await openMailCacheDb();
    expect(
      await readMailCacheRequest(
        db.transaction(MAIL_CACHE_STORES.messages).objectStore(MAIL_CACHE_STORES.messages).count(),
      ),
    ).toBe(3);
  });

  it("keeps the durable cursor after switching away and back during continuation", async () => {
    const loginId = startSession();
    const { cache, mailboxes, messages } = openModels(loginId, true);
    const windowKey = messages.getWindowKey(inbox);
    const stale = { ...message, uuid: "99999999-9999-4999-8999-999999999999" };
    const current = { ...message, uuid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" };
    const started = Promise.withResolvers<void>();
    const late = Promise.withResolvers<Response>();
    const markers: (string | null)[] = [];
    serveMail((url) => {
      const marker = url.searchParams.get("page_marker");
      markers.push(marker);
      if (marker == null) return mailPage([message], "page-one");
      if (markers.length === 2) {
        started.resolve();
        return late.promise;
      }
      return mailPage([current]);
    });

    await mailboxes.refresh();
    await messages.refreshFolder(inbox);
    const pending = messages.loadMore(inbox);
    await started.promise;
    const auth = useWorkspaceAuthStore.getState();
    const session = auth.getCurrentSession();
    if (session == null) throw new Error("Expected a current session");
    auth.setSession({ ...session, accountId: "account-b", instanceId: "instance-b" });
    auth.setCurrentAccountId(owner.accountId);

    late.resolve(mailPage([stale]));
    await pending;
    expect(messages.getWindowSnapshot(inbox).page).toMatchObject({
      confirmedUuids: [messageUuid],
      nextPageMarker: "page-one",
    });
    await closeMailCacheDb();
    expect(await cache.readWindow(windowKey, mailboxUuid)).toMatchObject({
      members: [{ record: { message } }],
      coverage: { nextPageMarker: "page-one" },
    });
    expect(await cache.readMessage(stale.uuid)).toBeUndefined();

    await messages.loadMore(inbox);
    expect(markers).toEqual([null, "page-one", "page-one"]);
    expect(messages.getWindowSnapshot(inbox).page?.confirmedUuids).toEqual([
      messageUuid,
      current.uuid,
    ]);
    await closeMailCacheDb();
    expect(await cache.readWindow(windowKey, mailboxUuid)).toMatchObject({
      members: [{ record: { message } }, { record: { message: current } }],
      coverage: { endReached: true, nextPageMarker: null },
    });
  });

  it.each(["head", "more"] as const)("fences a stale %s after a peer move", async (operation) => {
    const loginId = startSession();
    const first = openModels(loginId, true);
    const second = openModels(loginId, true);
    const archiveMessage = {
      ...message,
      uuid: "99999999-9999-4999-8999-999999999999",
      folder_uuid: archiveUuid,
    };
    const moved = { ...message, folder_uuid: archiveUuid, updated_at: "2026-11-30T12:00:01Z" };
    let inboxAnswer = () => Promise.resolve(mailPage([message], "initial"));
    serveMail(
      (url) =>
        url.searchParams.get("folder_uuid") === archiveUuid
          ? mailPage([archiveMessage])
          : inboxAnswer(),
      () => Response.json(moved),
    );
    await Promise.all([first.mailboxes.refresh(), second.mailboxes.refresh()]);
    await first.messages.refreshFolder(inbox);

    function holdPage(marker: string, rows = [message]) {
      const started = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      inboxAnswer = async () => {
        started.resolve();
        await release.promise;
        return mailPage(rows, marker);
      };
      return { started: started.promise, release: release.resolve };
    }

    const unrelated = holdPage("unchallenged");
    const refreshing = first.messages.refreshFolder(inbox);
    await unrelated.started;
    await second.messages.refreshFolder(archive);
    unrelated.release();
    await refreshing;
    expect(first.messages.getWindowSnapshot(inbox).page?.nextPageMarker).toBe("unchallenged");

    const continuation = { ...message, uuid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" };
    const stale = holdPage("stale", operation === "more" ? [continuation] : [message]);
    const loading =
      operation === "more" ? first.messages.loadMore(inbox) : first.messages.refreshFolder(inbox);
    await stale.started;
    await second.messages.openMessage(messageUuid);
    expect(second.messages.getMessageDetail(messageUuid).record?.message).toEqual(moved);
    stale.release();
    await loading;
    expect(first.messages.getMessage(messageUuid)?.message).toEqual(moved);
    expect(first.messages.getWindowSnapshot(inbox)).toMatchObject({
      page: null,
      error: { operation: "head" },
    });
    await closeMailCacheDb();
    expect(
      await first.cache.readWindow(first.messages.getWindowKey(inbox), mailboxUuid),
    ).toMatchObject({ coverage: { nextPageMarker: "unchallenged" } });
    expect(await first.cache.readMessage(messageUuid)).toMatchObject({
      record: { message: moved },
    });
    expect(await first.cache.readMessage(archiveMessage.uuid)).toMatchObject({
      record: { message: archiveMessage },
    });
    expect(await first.cache.readMessage(continuation.uuid)).toBeUndefined();
  });

  it("keeps a newer allowed detail when a previously started GET returns 404", async () => {
    const loginId = startSession();
    const first = openModels(loginId, true);
    const second = openModels(loginId, true);
    const started = Promise.withResolvers<void>();
    const lateDetail = Promise.withResolvers<Response>();
    let activeMessage = message;
    serveMail(
      () => mailPage([activeMessage]),
      () => {
        started.resolve();
        return lateDetail.promise;
      },
    );
    await Promise.all([first.mailboxes.refresh(), second.mailboxes.refresh()]);
    await first.messages.refreshFolder(inbox);
    await first.messages.openMessage(messageUuid);

    const refreshing = first.messages.refreshMessage(messageUuid);
    await started.promise;
    activeMessage = { ...message, subject: "Newer allowed subject" };
    await second.messages.refreshFolder(inbox);
    lateDetail.resolve(Response.json({ type: "RecordNotFound" }, { status: 404 }));
    await refreshing;

    expect(first.messages.getMessageDetail(messageUuid)).toMatchObject({
      record: { message: activeMessage },
      unavailable: false,
    });
    expect(first.messages.getWindowSnapshot(inbox).page?.confirmedUuids).toEqual([messageUuid]);
    await closeMailCacheDb();
    expect(await first.cache.readMessage(messageUuid)).toMatchObject({
      record: { message: activeMessage },
    });
  });
});

describe("Mail cache access changes", () => {
  it("reconciles once when a newer catalog write races a confirmed disconnection", async () => {
    const loginId = startSession();
    const peer = openModels(loginId, true);
    const disconnecting = openModels(loginId, true);
    serveMail(() => mailPage([message]));
    await peer.mailboxes.refresh();
    await disconnecting.mailboxes.refresh();

    const started = Promise.withResolvers<void>();
    const disconnected = Promise.withResolvers<Response>();
    const retryStarted = Promise.withResolvers<void>();
    const retry = Promise.withResolvers<Response>();
    let accountRequests = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (
          !new URL(input, "https://workspace.example.test").pathname.endsWith("/external_accounts/")
        )
          return Response.json(catalog.folders);
        accountRequests += 1;
        if (accountRequests === 1) {
          started.resolve();
          return disconnected.promise;
        }
        if (accountRequests === 2) return Response.json(catalog.accounts);
        retryStarted.resolve();
        return retry.promise;
      }),
    );

    const refresh = disconnecting.mailboxes.refresh();
    await started.promise;
    await peer.mailboxes.refresh();
    disconnected.resolve(Response.json([]));
    await retryStarted.promise;
    const joined = disconnecting.mailboxes.refresh();
    expect(disconnecting.mailboxes.getAccess(mailboxUuid)).toBe("allowed");
    retry.resolve(Response.json([]));
    await Promise.all([refresh, joined]);

    expect(accountRequests).toBe(3);
    expect(disconnecting.mailboxes.getAccess(mailboxUuid)).toBe("denied");
    await closeMailCacheDb();
    expect(await peer.cache.readCatalog()).toMatchObject({ catalog: { accounts: [] } });
  });

  it("discards an old tab's late reply and keeps a new login's copy through late cleanup", async () => {
    const oldLogin = startSession();
    const active = getMailRuntime(owner, oldLogin);
    const obsolete = { ...message, uuid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" };
    const started = Promise.withResolvers<void>();
    const lateDetail = Promise.withResolvers<Response>();
    serveMail(
      () => mailPage([message, obsolete]),
      () => {
        started.resolve();
        return lateDetail.promise;
      },
    );
    await active.mailboxes.refresh();
    await active.messages.refreshFolder(inbox);
    await active.messages.openMessage(messageUuid);
    expect(active.messages.getMessageDetail(messageUuid).record?.message).toEqual(message);

    const pending = active.messages.refreshMessage(messageUuid);
    await started.promise;
    localStorage.setItem(WORKSPACE_AUTH_STORAGE_KEY, "[]");
    lateDetail.resolve(Response.json({ ...message, subject: "Late response" }));
    await pending;
    window.dispatchEvent(new Event("focus"));
    expect(active.controller.signal.aborted).toBe(true);
    expect(active.messages.getMessageDetail(messageUuid).record).toBeNull();
    expect(active.messages.getWindowSnapshot(inbox).page).toBeNull();
    expect(useWorkspaceAuthStore.getState().getCurrentSession()).toBeNull();

    const newLogin = startSession();
    expect(newLogin).not.toBe(oldLogin);
    const newMessage = { ...message, subject: "New login's copy" };
    serveMail(() => mailPage([newMessage]));
    const next = getMailRuntime(owner, newLogin);
    await next.mailboxes.refresh();
    await next.messages.refreshFolder(inbox);
    await cleanupMailCacheLogin(ownerKey, oldLogin);
    await closeMailCacheDb();

    const reader = createMailCacheReader(owner, newLogin);
    expect(await reader.readMessage(messageUuid)).toMatchObject({
      record: { message: newMessage },
    });
    const db = await openMailCacheDb();
    const messageStore = db
      .transaction(MAIL_CACHE_STORES.messages)
      .objectStore(MAIL_CACHE_STORES.messages);
    expect(await readMailCacheRequest(messageStore.getAll())).toMatchObject([
      { loginId: newLogin, messageUuid, record: { message: newMessage } },
    ]);
  });

  it("revokes only the missing mailbox, including when a peer misses the notice", async () => {
    const loginId = startSession();
    const active = getMailRuntime(owner, loginId);
    const peer = openModels(loginId, true);
    const mailboxB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const folderB = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const inboxB = { externalAccountUuid: mailboxB, folderUuid: folderB };
    const messageB = {
      ...message,
      uuid: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      external_account_uuid: mailboxB,
      folder_uuid: folderB,
    };
    const account = catalog.accounts[0];
    const folder = catalog.folders[0];
    if (account == null || folder == null) throw new Error("Missing test fixture");
    const both = {
      accounts: [...catalog.accounts, { ...account, uuid: mailboxB }],
      folders: [...catalog.folders, { ...folder, uuid: folderB, external_account_uuid: mailboxB }],
    };
    let remoteCatalog: MailCatalog = both;
    const started = Promise.withResolvers<void>();
    const latePage = Promise.withResolvers<Response>();
    const detailStarted = Promise.withResolvers<void>();
    const lateDetail = Promise.withResolvers<Response>();
    let holdInbox = false;
    serveMail(
      (url) => {
        if (url.searchParams.get("folder_uuid") === folderB) return mailPage([messageB]);
        if (!holdInbox) return mailPage([message]);
        started.resolve();
        return latePage.promise;
      },
      () => {
        detailStarted.resolve();
        return lateDetail.promise;
      },
      () => remoteCatalog,
    );
    await active.mailboxes.refresh();
    await active.messages.refreshFolder(inbox);
    await active.messages.refreshFolder(inboxB);
    await active.messages.openMessage(messageUuid);
    const availableB = active.messages.getWindowSnapshot(inboxB);
    const writer = createMailCacheWriter(owner, loginId);
    const oldCatalog = await writer.capture();
    if (oldCatalog == null) throw new Error("Could not capture catalog revision");

    holdInbox = true;
    const refreshing = active.messages.refreshFolder(inbox);
    const reading = active.messages.refreshMessage(messageUuid);
    await Promise.all([started.promise, detailStarted.promise]);
    remoteCatalog = {
      accounts: both.accounts.filter(({ uuid }) => uuid === mailboxB),
      folders: both.folders.filter(({ uuid }) => uuid === folderB),
    };
    await peer.mailboxes.refresh();
    expect(await writer.saveCatalog(oldCatalog, both, validatedAt, () => true)).toBe("conflict");
    latePage.resolve(mailPage([{ ...message, subject: "Late response" }]));
    lateDetail.resolve(Response.json({ ...message, subject: "Late detail" }));
    await Promise.all([refreshing, reading]);
    expect(active.messages.getMessage(messageUuid)).toBeUndefined();
    await active.messages.openMessage(messageUuid);
    expect(active.messages.getMessageDetail(messageUuid).record).toBeNull();

    window.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => {
      expect(active.mailboxes.getAccess(mailboxUuid)).toBe("denied");
      expect(active.messages.getMessageDetail(messageUuid).record).toBeNull();
    });
    expect(active.messages.getWindowSnapshot(inboxB)).toBe(availableB);
    await vi.waitFor(async () => {
      const db = await openMailCacheDb();
      const store = db
        .transaction(MAIL_CACHE_STORES.messages)
        .objectStore(MAIL_CACHE_STORES.messages);
      expect(await readMailCacheRequest(store.get([ownerKey, messageUuid]))).toBeUndefined();
    });
    await closeMailCacheDb();
    await expect(peer.cache.readMessage(messageUuid)).resolves.toBeUndefined();
    expect(await peer.cache.readMessage(messageB.uuid)).toMatchObject({
      record: { message: messageB },
    });
    const db = await openMailCacheDb();
    const access = db
      .transaction(MAIL_CACHE_STORES.mailboxAccess)
      .objectStore(MAIL_CACHE_STORES.mailboxAccess);
    expect(await readMailCacheRequest(access.getAll())).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ mailboxUuid, revoked: true, accessGeneration: 2 }),
        expect.objectContaining({ mailboxUuid: mailboxB, revoked: false, accessGeneration: 1 }),
      ]),
    );
  });
});

describe("Mail recovery", () => {
  it("searches the saved mailbox offline and keeps coverage for an empty result", async () => {
    const loginId = startSession();
    await seedDisk(loginId);
    const { mailboxes, messages } = openModels(loginId);
    const offline = vi.fn().mockRejectedValue(new TypeError("Offline"));
    vi.stubGlobal("fetch", offline);
    await mailboxes.refresh();
    await vi.waitFor(() => expect(mailboxes.getAccess(mailboxUuid, folderUuid)).toBe("allowed"));
    offline.mockClear();
    expect(messages.getMessage(messageUuid)).toBeUndefined();
    const query = { ...inbox, mode: "local" } as const;
    const superseded = messages.setSearchQuery({ ...query, text: "downloaded body" })!;
    expect(messages.localSearch.open(superseded).status).toBe("searching");
    const empty = messages.setSearchQuery({ ...query, text: "absent" })!;
    messages.localSearch.open(empty);
    await vi.waitFor(() =>
      expect(messages.localSearch.getSnapshot(empty)).toEqual({
        uuids: [],
        coverage: { kind: "downloaded", scannedCount: 1 },
        status: "ready",
      }),
    );
    expect(superseded.signal.aborted).toBe(true);
    expect(messages.getMessage(messageUuid)).toBeUndefined();
    expect(messages.localSearch.getSnapshot(superseded).status).toBe("idle");

    const match = messages.setSearchQuery({ ...query, text: "LOADED body" })!;
    const notify = vi.fn();
    const unsubscribe = messages.localSearch.subscribe(match, notify);
    messages.localSearch.open(match);
    await vi.waitFor(() =>
      expect(messages.localSearch.getSnapshot(match)).toMatchObject({
        uuids: [messageUuid],
        coverage: { scannedCount: 1 },
        status: "ready",
      }),
    );
    expect(notify).toHaveBeenCalled();
    unsubscribe();
    expect(messages.getMessage(messageUuid)?.message).toEqual(message);
    expect(offline).not.toHaveBeenCalled();
  });

  it("shows a saved catalog, range and detail before REST, then keeps them offline", async () => {
    const loginId = startSession();
    await seedDisk(loginId);
    const { mailboxes, messages } = openModels(loginId);
    const network = Promise.withResolvers<void>();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        await network.promise;
        throw new TypeError("Offline");
      }),
    );

    const refreshing = mailboxes.refresh();
    const reading = messages.openMessage(messageUuid);
    await vi.waitFor(() => {
      expect(mailboxes.getSnapshot()).toMatchObject({
        catalog,
        freshness: { source: "disk", validatedAt },
        isLoading: true,
      });
      expect(messages.getMessageDetail(messageUuid)).toMatchObject({
        record: { message },
        freshness: { source: "disk", validatedAt },
        pending: true,
      });
    });

    const loading = messages.refreshFolder(inbox);
    await vi.waitFor(() => {
      expect(messages.getWindowSnapshot(inbox)).toMatchObject({
        page: { confirmedUuids: [messageUuid], nextPageMarker: "downloaded-cursor" },
        freshness: { source: "disk", validatedAt },
        pending: "head",
      });
    });
    network.resolve();
    await Promise.all([
      refreshing,
      reading,
      loading,
      messages.refreshFolder(starred),
      messages.refreshFolder(archive),
    ]);

    expect(mailboxes.getSnapshot()).toMatchObject({
      catalog,
      isLoading: false,
      error: expect.any(TypeError),
    });
    expect(messages.getMessageDetail(messageUuid)).toMatchObject({
      record: { message },
      pending: false,
      error: expect.any(TypeError),
    });
    expect(messages.getWindowSnapshot(inbox).page?.nextPageMarker).toBe("downloaded-cursor");
    await vi.waitFor(() =>
      expect(messages.getWindowSnapshot(starred)).toMatchObject({
        page: { confirmedUuids: [], tailUuids: [], nextPageMarker: null },
        freshness: { source: "disk", validatedAt },
      }),
    );
    expect(messages.getWindowSnapshot(archive).page).toBeNull();
  });

  it("keeps the accepted network snapshots when older disk reads finish late", async () => {
    const loginId = startSession();
    await seedDisk(loginId);
    const { cache, mailboxes, messages } = openModels(loginId);
    const disk = Promise.withResolvers<void>();
    const readCatalog = cache.readCatalog;
    const readMessage = cache.readMessage;
    const readWindow = cache.readWindow;
    vi.spyOn(cache, "readCatalog").mockImplementation(async () => {
      const saved = await readCatalog();
      await disk.promise;
      return saved;
    });
    vi.spyOn(cache, "readMessage").mockImplementation(async (uuid) => {
      const saved = await readMessage(uuid);
      await disk.promise;
      return saved;
    });
    vi.spyOn(cache, "readWindow").mockImplementation(async (key, mailbox) => {
      const saved = await readWindow(key, mailbox);
      await disk.promise;
      return saved;
    });
    const liveMessage = { ...message, subject: "Current message" };
    const liveAccounts = catalog.accounts.map((account) => ({
      ...account,
      settings: { email: "current@example.test" },
    }));
    vi.stubGlobal(
      "fetch",
      vi.fn((input: string) => {
        const { pathname } = new URL(input, "https://workspace.example.test");
        if (pathname.endsWith("/external_accounts/"))
          return Promise.resolve(Response.json(liveAccounts));
        if (pathname.endsWith("/folders/")) return Promise.resolve(Response.json(catalog.folders));
        if (pathname.endsWith("/messages/")) return Promise.resolve(mailPage([liveMessage]));
        return Promise.resolve(Response.json(liveMessage));
      }),
    );

    const reading = messages.openMessage(messageUuid);
    await mailboxes.refresh();
    await Promise.all([reading, messages.refreshFolder(inbox)]);
    const liveCatalog = mailboxes.getSnapshot();
    const liveWindow = messages.getWindowSnapshot(inbox);
    const liveDetail = messages.getMessageDetail(messageUuid);
    expect(liveCatalog).toMatchObject({
      catalog: { accounts: liveAccounts },
      freshness: { source: "network" },
    });
    expect(liveWindow).toMatchObject({
      page: { confirmedUuids: [messageUuid], nextPageMarker: null },
      freshness: { source: "network" },
    });
    expect(liveDetail).toMatchObject({
      record: { message: liveMessage },
      freshness: { source: "network" },
    });
    disk.resolve();
    await Promise.all(
      [cache.readCatalog, cache.readWindow, cache.readMessage].flatMap((read) =>
        vi.mocked(read).mock.results.map(({ value }) => value),
      ),
    );

    expect(mailboxes.getSnapshot()).toBe(liveCatalog);
    expect(messages.getWindowSnapshot(inbox)).toBe(liveWindow);
    expect(messages.getMessageDetail(messageUuid)).toBe(liveDetail);
  });

  it("closes disk access when the saved login has been removed in another tab", async () => {
    const loginId = startSession();
    await seedDisk(loginId);
    const { cache, messages } = openModels(loginId);
    expect(await cache.readMessage(messageUuid)).toMatchObject({ record: { message } });
    localStorage.removeItem(WORKSPACE_AUTH_STORAGE_KEY);
    expect(useWorkspaceAuthStore.getState().getCurrentSession()).not.toBeNull();

    await expect(cache.readCatalog()).resolves.toBeUndefined();
    await expect(
      cache.readWindow(messages.getWindowKey(inbox), mailboxUuid),
    ).resolves.toBeUndefined();
    await expect(cache.readMessage(messageUuid)).resolves.toBeUndefined();
  });
});
