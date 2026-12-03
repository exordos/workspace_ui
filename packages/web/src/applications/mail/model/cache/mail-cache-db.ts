import type { MailCatalog } from "../mailboxes/mailboxes.model";
import type { MailEventPosition, MailWindowScope } from "../messages/mail-message-change.lib";
import type { MailMessageRecord } from "../messages/mail-messages.model";

export const MAIL_CACHE_DB_NAME = "workspace-mail-cache";
export const MAIL_CACHE_DB_VERSION = 1;
export const MAIL_CACHE_WINDOW_FORMAT = 1;

export class MailCacheStorageError extends Error {}

export function mailCacheFallbackKey(ownerKey: string): string {
  return `workspace-mail:realtime-fallback:${ownerKey}`;
}

export function hasMailCacheFallback(key: string, loginId: string): boolean {
  try {
    return window.localStorage.getItem(key) === loginId;
  } catch {
    return false;
  }
}

export function saveMailCacheFallback(key: string, loginId: string): boolean {
  try {
    window.localStorage.setItem(key, loginId);
    return true;
  } catch {
    return false;
  }
}

export const MAIL_CACHE_STORES = {
  owners: "owners",
  mailboxAccess: "mailboxAccess",
  catalogs: "catalogs",
  messages: "messages",
  windows: "windows",
  memberships: "memberships",
} as const;

export const MAIL_CACHE_INDEXES = {
  byOwner: "byOwner",
  byMailbox: "byMailbox",
  byLastAccess: "byLastAccess",
  byWindowRank: "byWindowRank",
  byMessage: "byMessage",
} as const;

interface MailCacheLoginRow {
  ownerKey: string;
  loginId: string;
}

interface MailCacheMailboxScope extends MailCacheLoginRow {
  mailboxUuid: string;
  accessGeneration: number;
}

export interface MailCacheOwnerRow extends MailCacheLoginRow {
  revoked: boolean;
  revision: number;
  catalogRevision?: number;
  evictionRevision?: number;
  needsReconciliation: boolean;
  mailEventPosition?: MailEventPosition;
  realtimeBaseline?: { position: MailEventPosition; revision: number };
  catalogNeedsRecheck?: boolean;
}

export interface MailCacheMailboxAccessRow extends MailCacheMailboxScope {
  revoked: boolean;
  revision?: number;
}

export interface MailCacheCatalogRow extends MailCacheLoginRow {
  catalog: MailCatalog;
  complete: boolean;
  validatedAt: number;
}

export interface MailCacheMessageRow extends MailCacheMailboxScope {
  messageUuid: string;
  record: MailMessageRecord | null; // A deletion keeps its revision without the body.
  resourceRevision: number;
  validatedAt?: number;
  lastAccessedAt: number;
  sizeBytes: number;
  eventProjection?: MailEventPosition;
  hardDeleted?: boolean;
}

export interface MailCacheWindowCoverage {
  confirmedThrough: { createdAtKey: string; uuid: string } | null;
  gapBeforeUuid: string | null;
  nextPageMarker: string | null;
  endReached: boolean;
}

export interface MailCacheWindowRow extends MailCacheMailboxScope {
  windowKey: string;
  formatVersion: number;
  windowRevision: number;
  query?: MailWindowScope;
  coverage: MailCacheWindowCoverage | null;
  validatedAt: number;
  lastAccessedAt: number;
}

export interface MailCacheMembershipRow extends MailCacheMailboxScope {
  windowKey: string;
  messageUuid: string;
  segment: 0 | 1; // Confirmed prefix, then the previously saved tail.
  rank: string;
}

// IDB sorts ascending. Invert the fixed-width UTC digits and keep UUIDs ascending.
export function getMailCacheMembershipRank({ message, createdAtKey }: MailMessageRecord): string {
  return `${createdAtKey.replace(/\d/g, (digit) => String(9 - Number(digit)))}:${message.uuid}`;
}

// An incompatible window cannot confirm membership or a continuation marker.
export function getMailCacheWindowCoverage(
  row: MailCacheWindowRow | undefined,
  snapshotRevision = 0,
): MailCacheWindowCoverage | null | undefined {
  if (row === undefined) return undefined;
  return row.formatVersion === MAIL_CACHE_WINDOW_FORMAT && row.windowRevision >= snapshotRevision
    ? row.coverage
    : null;
}

export function readMailCacheRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(new MailCacheStorageError("Mail cache request failed", { cause: request.error }));
  });
}

export function waitForMailCacheCommit(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () =>
      reject(new MailCacheStorageError("Mail cache transaction aborted", { cause: tx.error }));
  });
}

function createSchema(db: IDBDatabase): void {
  const { owners, mailboxAccess, catalogs, messages, windows, memberships } = MAIL_CACHE_STORES;
  const { byOwner, byMailbox, byLastAccess, byWindowRank, byMessage } = MAIL_CACHE_INDEXES;

  db.createObjectStore(owners, { keyPath: "ownerKey" });
  db.createObjectStore(catalogs, { keyPath: "ownerKey" });
  db.createObjectStore(mailboxAccess, { keyPath: ["ownerKey", "mailboxUuid"] }).createIndex(
    byOwner,
    "ownerKey",
  );

  const messageStore = db.createObjectStore(messages, { keyPath: ["ownerKey", "messageUuid"] });
  messageStore.createIndex(byOwner, "ownerKey");
  messageStore.createIndex(byMailbox, ["ownerKey", "mailboxUuid"]);

  const windowStore = db.createObjectStore(windows, { keyPath: ["ownerKey", "windowKey"] });
  windowStore.createIndex(byOwner, "ownerKey");
  windowStore.createIndex(byMailbox, ["ownerKey", "mailboxUuid"]);
  windowStore.createIndex(byLastAccess, ["ownerKey", "lastAccessedAt"]);

  const membershipStore = db.createObjectStore(memberships, {
    keyPath: ["ownerKey", "windowKey", "messageUuid"],
  });
  membershipStore.createIndex(byOwner, "ownerKey");
  membershipStore.createIndex(byMessage, ["ownerKey", "messageUuid"]);
  membershipStore.createIndex(byWindowRank, ["ownerKey", "windowKey", "segment", "rank"]);
}

let dbPromise: Promise<IDBDatabase> | undefined;

export function openMailCacheDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new MailCacheStorageError("IndexedDB is unavailable"));
  }
  if (dbPromise != null) return dbPromise;

  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    let blocked = false;
    const request = indexedDB.open(MAIL_CACHE_DB_NAME, MAIL_CACHE_DB_VERSION);
    request.onupgradeneeded = (event) => {
      if (event.oldVersion === 0) createSchema(request.result);
    };
    request.onerror = () =>
      reject(new MailCacheStorageError("Cannot open Mail cache", { cause: request.error }));
    request.onblocked = () => {
      blocked = true;
      reject(new MailCacheStorageError("Mail cache upgrade is blocked"));
    };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) {
        db.close();
        return;
      }
      db.onversionchange = () => {
        db.close();
        if (dbPromise === opening) dbPromise = undefined;
      };
      resolve(db);
    };
  });
  dbPromise = opening;
  void opening.catch(() => {
    if (dbPromise === opening) dbPromise = undefined;
  });
  return opening;
}

export async function closeMailCacheDb(): Promise<void> {
  const opening = dbPromise;
  dbPromise = undefined;
  const db = await opening;
  db?.close();
}
