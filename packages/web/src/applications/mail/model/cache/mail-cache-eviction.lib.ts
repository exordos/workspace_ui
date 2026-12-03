import {
  MAIL_CACHE_INDEXES,
  MAIL_CACHE_STORES,
  openMailCacheDb,
  readMailCacheRequest as get,
  waitForMailCacheCommit,
} from "./mail-cache-db";
import type {
  MailCacheMembershipRow,
  MailCacheMessageRow,
  MailCacheOwnerRow,
  MailCacheWindowRow,
} from "./mail-cache-db";

export interface MailCacheActiveScope {
  windowKey?: string;
  messageUuid?: string;
}

interface EvictionOptions {
  ownerKey: string;
  loginId: string;
  startRevision: number;
  writeWindowKey?: string;
  writeMessageUuids?: ReadonlySet<string>;
  getActiveScope: () => MailCacheActiveScope;
  isCurrent: () => boolean;
}

export async function touchMailCacheWindow(
  ownerKey: string,
  loginId: string,
  windowKey: string,
  isCurrent: () => boolean,
): Promise<void> {
  if (!isCurrent()) return;
  const { owners, windows } = MAIL_CACHE_STORES;
  const db = await openMailCacheDb();
  if (!isCurrent()) return;
  const tx = db.transaction([owners, windows], "readwrite");
  const done = waitForMailCacheCommit(tx);
  async function touch(): Promise<void> {
    const windowStore = tx.objectStore(windows);
    const [owner, row] = await Promise.all([
      get<MailCacheOwnerRow | undefined>(tx.objectStore(owners).get(ownerKey)),
      get<MailCacheWindowRow | undefined>(windowStore.get([ownerKey, windowKey])),
    ]);
    if (isCurrent() && owner?.loginId === loginId && !owner.revoked && row?.loginId === loginId) {
      windowStore.put({ ...row, lastAccessedAt: Date.now() } satisfies MailCacheWindowRow);
    }
  }
  await Promise.all([touch(), done]);
}

export async function evictOldestMailCacheWindow({
  ownerKey,
  loginId,
  startRevision,
  writeWindowKey,
  writeMessageUuids,
  getActiveScope,
  isCurrent,
}: EvictionOptions): Promise<number | "conflict" | undefined> {
  if (!isCurrent()) return "conflict";
  const { owners, windows, memberships, messages } = MAIL_CACHE_STORES;
  const db = await openMailCacheDb();
  if (!isCurrent()) return "conflict";
  const tx = db.transaction([owners, windows, memberships, messages], "readwrite");
  const complete = waitForMailCacheCommit(tx);

  async function evict(): Promise<number | "conflict" | undefined> {
    const ownerStore = tx.objectStore(owners);
    const windowStore = tx.objectStore(windows);
    const [owner, candidates] = await Promise.all([
      get<MailCacheOwnerRow | undefined>(ownerStore.get(ownerKey)),
      get<MailCacheWindowRow[]>(
        windowStore
          .index(MAIL_CACHE_INDEXES.byLastAccess)
          .getAll(IDBKeyRange.bound([ownerKey], [ownerKey, []])),
      ),
    ]);
    if (!isCurrent()) return "conflict";
    if (owner == null) return;
    if (owner.loginId !== loginId || owner.revoked || (owner.evictionRevision ?? 0) > startRevision)
      return "conflict";

    const activeWindowKey = getActiveScope().windowKey;
    const candidate = candidates.find(
      (row) =>
        row.loginId === loginId &&
        row.windowKey !== activeWindowKey &&
        row.windowKey !== writeWindowKey,
    );
    if (candidate == null) return;

    const { windowKey } = candidate;
    const membershipStore = tx.objectStore(memberships);
    const messageStore = tx.objectStore(messages);
    const links = await get<MailCacheMembershipRow[]>(
      membershipStore
        .index(MAIL_CACHE_INDEXES.byWindowRank)
        .getAll(IDBKeyRange.bound([ownerKey, windowKey], [ownerKey, windowKey, []])),
    );
    const bodies = await Promise.all(
      links.map(async ({ messageUuid }) => {
        const [count, body] = await Promise.all([
          get(membershipStore.index(MAIL_CACHE_INDEXES.byMessage).count([ownerKey, messageUuid])),
          get<MailCacheMessageRow | undefined>(messageStore.get([ownerKey, messageUuid])),
        ]);
        return count === 1 && body?.loginId === loginId && body.record != null
          ? messageUuid
          : undefined;
      }),
    );
    if (!isCurrent()) return "conflict";
    const active = getActiveScope();
    if (active.windowKey === windowKey) return;

    for (const { messageUuid } of links) membershipStore.delete([ownerKey, windowKey, messageUuid]);
    for (const messageUuid of bodies) {
      if (
        messageUuid != null &&
        messageUuid !== active.messageUuid &&
        !writeMessageUuids?.has(messageUuid)
      ) {
        messageStore.delete([ownerKey, messageUuid]);
      }
    }
    windowStore.delete([ownerKey, windowKey]);
    const revision = owner.revision + 1;
    ownerStore.put({ ...owner, revision, evictionRevision: revision } satisfies MailCacheOwnerRow);
    return revision;
  }

  const eviction = evict().catch((error: unknown) => {
    try {
      tx.abort();
    } catch {
      // The failing request may have already aborted the transaction.
    }
    throw error;
  });
  const [revision] = await Promise.all([eviction, complete]);
  return revision;
}
