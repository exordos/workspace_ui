import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import {
  closeMailCacheDb,
  getMailCacheMembershipRank,
  getMailCacheWindowCoverage,
  MAIL_CACHE_DB_NAME,
  MAIL_CACHE_INDEXES,
  MAIL_CACHE_STORES,
  MAIL_CACHE_WINDOW_FORMAT,
  openMailCacheDb,
} from "./mail-cache-db";
import type {
  MailCacheMembershipRow,
  MailCacheMessageRow,
  MailCacheWindowRow,
} from "./mail-cache-db";

const scope = {
  ownerKey: "account:a:instance:instance-a:organization:org:project:project:user:user-a",
  loginId: "login-a",
  mailboxUuid: "11111111-1111-4111-8111-111111111111",
  accessGeneration: 1,
};
const now = Date.UTC(2026, 11, 2);

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(new Error("Mail cache test transaction aborted", { cause: transaction.error }));
  });
}

function cachedMessage(uuidSuffix: string, fraction: string): MailCacheMessageRow {
  const messageUuid = `00000000-0000-4000-8000-00000000000${uuidSuffix}`;
  const createdAtKey = `2026-12-01T10:00:00.${fraction}Z`;
  return {
    ...scope,
    messageUuid,
    resourceRevision: 1,
    lastAccessedAt: now,
    sizeBytes: 4,
    record: {
      createdAtKey,
      message: {
        uuid: messageUuid,
        project_id: "22222222-2222-4222-8222-222222222222",
        folder_uuid: "33333333-3333-4333-8333-333333333333",
        external_account_uuid: scope.mailboxUuid,
        created_at: createdAtKey,
        updated_at: createdAtKey,
        from_address: "sender@example.test",
        to_addresses: ["recipient@example.test"],
        cc_addresses: [],
        bcc_addresses: [],
        subject: "Mail",
        payload: { kind: "multipart", parts: [{ kind: "text", content: "Body" }] },
        attachment_urns: [],
        read: false,
        starred: true,
        draft: false,
        delivery_status: "received",
      },
    },
  };
}

function addMembership(store: IDBObjectStore, windowKey: string, row: MailCacheMessageRow): void {
  const { record, messageUuid } = row;
  if (record == null) throw new Error("Expected a cached message body");
  store.put({
    ...scope,
    windowKey,
    messageUuid,
    segment: 0,
    rank: getMailCacheMembershipRank(record),
  } satisfies MailCacheMembershipRow);
}

afterEach(async () => {
  await closeMailCacheDb();
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(MAIL_CACHE_DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(new Error("Cannot delete Mail cache", { cause: request.error }));
  });
});

describe("Mail cache schema", () => {
  it("reopens one body shared by two windows and indexes exact list order and reverse links", async () => {
    const { ownerKey } = scope;
    const shared = cachedMessage("1", "000000");
    const sameTimestamp = cachedMessage("2", "000000");
    const newer = cachedMessage("3", "000001");
    const { messages, memberships } = MAIL_CACHE_STORES;
    const db = await openMailCacheDb();
    const write = db.transaction([messages, memberships], "readwrite");
    for (const row of [sameTimestamp, shared, newer]) {
      write.objectStore(messages).put(row);
      addMembership(write.objectStore(memberships), "inbox", row);
    }
    addMembership(write.objectStore(memberships), "starred", shared);
    await transactionDone(write);
    await closeMailCacheDb();

    const reopened = await openMailCacheDb();
    const read = reopened.transaction([messages, memberships]);
    const messageStore = read.objectStore(messages);
    const membershipStore = read.objectStore(memberships);
    const bodies = messageStore.index(MAIL_CACHE_INDEXES.byOwner).getAll(ownerKey);
    const links = membershipStore
      .index(MAIL_CACHE_INDEXES.byMessage)
      .getAll([ownerKey, shared.messageUuid]) as IDBRequest<MailCacheMembershipRow[]>;
    const inbox = membershipStore
      .index(MAIL_CACHE_INDEXES.byWindowRank)
      .getAll(IDBKeyRange.bound([ownerKey, "inbox"], [ownerKey, "inbox", []])) as IDBRequest<
      MailCacheMembershipRow[]
    >;
    await transactionDone(read);

    expect(bodies.result).toEqual([shared, sameTimestamp, newer]);
    expect(links.result.map(({ windowKey }) => windowKey)).toEqual(["inbox", "starred"]);
    expect(inbox.result.map(({ messageUuid }) => messageUuid)).toEqual([
      newer.messageUuid,
      shared.messageUuid,
      sameTimestamp.messageUuid,
    ]);
  });

  it("reopens an older window format as requiring reconciliation and preserves confirmed emptiness", async () => {
    const db = await openMailCacheDb();
    const write = db.transaction(MAIL_CACHE_STORES.windows, "readwrite");
    const windowStore = write.objectStore(MAIL_CACHE_STORES.windows);
    const empty = {
      ...scope,
      windowKey: "empty",
      formatVersion: MAIL_CACHE_WINDOW_FORMAT,
      windowRevision: 1,
      coverage: {
        confirmedThrough: null,
        gapBeforeUuid: null,
        nextPageMarker: null,
        endReached: true,
      },
      validatedAt: now,
      lastAccessedAt: now,
    } satisfies MailCacheWindowRow;
    windowStore.put(empty);
    windowStore.put({
      ...empty,
      windowKey: "old-format",
      formatVersion: 0,
      coverage: { ...empty.coverage, nextPageMarker: "older-cursor", endReached: false },
    });
    await transactionDone(write);
    await closeMailCacheDb();

    const reopened = await openMailCacheDb();
    const read = reopened.transaction(MAIL_CACHE_STORES.windows);
    const store = read.objectStore(MAIL_CACHE_STORES.windows);
    const readWindow = (key: string) =>
      store.get([scope.ownerKey, key]) as IDBRequest<MailCacheWindowRow | undefined>;
    const missing = readWindow("missing");
    const confirmedEmpty = readWindow("empty");
    const incompatible = readWindow("old-format");
    await transactionDone(read);

    expect(getMailCacheWindowCoverage(missing.result)).toBeUndefined();
    expect(getMailCacheWindowCoverage(confirmedEmpty.result)).toEqual(empty.coverage);
    expect(getMailCacheWindowCoverage(incompatible.result)).toBeNull();
  });
});
