import { MAIL_CACHE_STORES, openMailCacheDb, readMailCacheRequest } from "./mail-cache-db";
import type {
  MailCacheCatalogRow,
  MailCacheMailboxAccessRow,
  MailCacheMembershipRow,
  MailCacheMessageRow,
  MailCacheOwnerRow,
  MailCacheWindowRow,
} from "./mail-cache-db";

type MailboxRow =
  | MailCacheMailboxAccessRow
  | MailCacheMembershipRow
  | MailCacheMessageRow
  | MailCacheWindowRow;

const DELETE_BATCH_SIZE = 100;
const { owners, mailboxAccess, catalogs, messages, windows, memberships } = MAIL_CACHE_STORES;

function complete(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(new Error("Mail cache cleanup aborted", { cause: tx.error }));
  });
}

async function deleteRows(
  db: IDBDatabase,
  name: string,
  ownerKey: string,
  shouldDelete: (row: MailboxRow) => boolean,
): Promise<void> {
  let after: IDBValidKey | undefined;
  do {
    const tx = db.transaction(name, "readwrite");
    const done = complete(tx);
    const range = IDBKeyRange.bound(after ?? [ownerKey], [ownerKey, []], after != null);
    const request = tx.objectStore(name).openCursor(range);
    let remaining = DELETE_BATCH_SIZE;
    const next = new Promise<IDBValidKey | undefined>((resolve, reject) => {
      request.onerror = () => reject(new Error("Cannot scan Mail cache", { cause: request.error }));
      request.onsuccess = () => {
        const cursor = request.result;
        if (cursor == null) return resolve(undefined);
        if (shouldDelete(cursor.value as MailboxRow)) cursor.delete();
        if (--remaining === 0) return resolve(cursor.primaryKey);
        cursor.continue();
      };
    });
    [after] = await Promise.all([next, done]);
  } while (after != null);
}

export async function cleanupMailCacheLogin(ownerKey: string, loginId: string): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openMailCacheDb();
  const tx = db.transaction([owners, catalogs], "readwrite");
  const done = complete(tx);
  const ownerStore = tx.objectStore(owners);
  const catalogStore = tx.objectStore(catalogs);
  const revoke = async () => {
    const [ownerRow, catalog] = await Promise.all([
      readMailCacheRequest<MailCacheOwnerRow | undefined>(ownerStore.get(ownerKey)),
      readMailCacheRequest<MailCacheCatalogRow | undefined>(catalogStore.get(ownerKey)),
    ]);
    if (ownerRow?.loginId === loginId) ownerStore.put({ ...ownerRow, revoked: true });
    if (catalog?.loginId === loginId) catalogStore.delete(ownerKey);
  };
  await Promise.all([revoke(), done]);
  for (const name of [mailboxAccess, messages, windows, memberships]) {
    await deleteRows(db, name, ownerKey, (row) => row.loginId === loginId);
  }
}

export async function cleanupMailCacheMailboxes(
  ownerKey: string,
  loginId: string,
  revoked: ReadonlyMap<string, number>,
): Promise<void> {
  const db = await openMailCacheDb();
  for (const name of [messages, windows, memberships]) {
    await deleteRows(
      db,
      name,
      ownerKey,
      (row) => row.loginId === loginId && revoked.get(row.mailboxUuid) === row.accessGeneration,
    );
  }
}
