import { getStoredWorkspaceAuthLoginId } from "~/entities/workspace-auth/workspace-auth.model";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceRuntimeOwner } from "~/platform/sessions/workspace-runtime.types";
import {
  getMailCacheWindowCoverage,
  hasMailCacheFallback,
  MAIL_CACHE_INDEXES,
  MAIL_CACHE_STORES,
  mailCacheFallbackKey,
  openMailCacheDb,
  readMailCacheRequest as get,
} from "./mail-cache-db";
import type {
  MailCacheCatalogRow,
  MailCacheMailboxAccessRow,
  MailCacheMembershipRow,
  MailCacheMessageRow,
  MailCacheOwnerRow,
  MailCacheWindowRow,
} from "./mail-cache-db";

export interface MailSnapshotFreshness {
  source: "disk" | "network";
  validatedAt: number | null;
}

function walkMessageRows(
  cursor: IDBRequest<IDBCursorWithValue | null>,
  canContinue: () => boolean,
  visit: (row: MailCacheMessageRow) => void,
): Promise<boolean> {
  return new Promise((resolve) => {
    cursor.onerror = () => resolve(false);
    cursor.onsuccess = () => {
      if (!canContinue()) return resolve(false);
      const entry = cursor.result;
      if (entry == null) return resolve(true);
      visit(entry.value as MailCacheMessageRow);
      entry.continue();
    };
  });
}

export function createMailCacheReader(owner: WorkspaceRuntimeOwner, loginId: string) {
  const ownerKey = workspaceRuntimeOwnerKey(owner);
  const fallbackKey = mailCacheFallbackKey(ownerKey);
  const { owners, mailboxAccess, catalogs, messages, windows, memberships } = MAIL_CACHE_STORES;
  const isCurrent = () =>
    getStoredWorkspaceAuthLoginId(owner) === loginId && !hasMailCacheFallback(fallbackKey, loginId);

  async function read<T>(
    storeNames: string[],
    select: (
      tx: IDBTransaction,
      owner: MailCacheOwnerRow,
    ) => T | undefined | Promise<T | undefined>,
  ): Promise<T | undefined> {
    if (!isCurrent()) return;
    try {
      const db = await openMailCacheDb();
      if (!isCurrent()) return;
      const tx = db.transaction([owners, ...storeNames]);
      const complete = new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(new Error("Mail cache read aborted", { cause: tx.error }));
      });
      const result = async () => {
        const row = await get<MailCacheOwnerRow | undefined>(tx.objectStore(owners).get(ownerKey));
        if (row?.loginId !== loginId || row.revoked) return;
        return select(tx, row);
      };
      const [snapshot] = await Promise.all([result(), complete]);
      if (isCurrent()) return snapshot;
    } catch {
      // An unavailable disk leaves REST and the in-memory snapshot usable.
      return;
    }
  }

  function getMailboxAccess(tx: IDBTransaction, mailboxUuid: string) {
    return get<MailCacheMailboxAccessRow | undefined>(
      tx.objectStore(mailboxAccess).get([ownerKey, mailboxUuid]),
    );
  }

  function isAllowed(
    access: MailCacheMailboxAccessRow | undefined,
    row: MailCacheWindowRow | MailCacheMembershipRow | MailCacheMessageRow,
  ): boolean {
    return (
      row.loginId === loginId &&
      access?.loginId === loginId &&
      !access.revoked &&
      access.accessGeneration === row.accessGeneration
    );
  }

  function getMessageRow(tx: IDBTransaction, uuid: string) {
    return get<MailCacheMessageRow | undefined>(tx.objectStore(messages).get([ownerKey, uuid]));
  }

  function readCatalogAccess() {
    return read([catalogs, mailboxAccess], async (tx, ownerRow) => {
      const [row, accessRows] = await Promise.all([
        get<MailCacheCatalogRow | undefined>(tx.objectStore(catalogs).get(ownerKey)),
        get<MailCacheMailboxAccessRow[]>(
          tx.objectStore(mailboxAccess).index(MAIL_CACHE_INDEXES.byOwner).getAll(ownerKey),
        ),
      ]);
      if (row?.loginId !== loginId) return;
      const access = accessRows.filter((item) => item.loginId === loginId);
      const allowed = new Set(
        access.filter((item) => !item.revoked).map((item) => item.mailboxUuid),
      );
      return {
        catalog: row.complete
          ? {
              accounts: row.catalog.accounts.filter((account) => allowed.has(account.uuid)),
              folders: row.catalog.folders.filter(
                (folder) =>
                  folder.external_account_uuid == null || allowed.has(folder.external_account_uuid),
              ),
            }
          : null,
        validatedAt: ownerRow.catalogNeedsRecheck ? null : row.validatedAt,
        revision: ownerRow.catalogRevision ?? 0,
        access,
      };
    });
  }

  return {
    isCurrent,
    readCatalogAccess,
    readRealtimeBaseline: () => read([], (_tx, row) => row.realtimeBaseline),

    async readCatalog() {
      const state = await readCatalogAccess();
      if (state?.catalog == null) return;
      return { catalog: state.catalog, validatedAt: state.validatedAt, revision: state.revision };
    },

    readWindow(windowKey: string, mailboxUuid: string) {
      return read([mailboxAccess, windows, memberships, messages], async (tx, ownerRow) => {
        const [row, access, links] = await Promise.all([
          get<MailCacheWindowRow | undefined>(tx.objectStore(windows).get([ownerKey, windowKey])),
          getMailboxAccess(tx, mailboxUuid),
          get<MailCacheMembershipRow[]>(
            tx
              .objectStore(memberships)
              .index(MAIL_CACHE_INDEXES.byWindowRank)
              .getAll(IDBKeyRange.bound([ownerKey, windowKey], [ownerKey, windowKey, []])),
          ),
        ]);
        if (row?.mailboxUuid !== mailboxUuid || !isAllowed(access, row)) return;
        const bodies = await Promise.all(links.map((link) => getMessageRow(tx, link.messageUuid)));
        const members = links.flatMap((link, index) => {
          const body = bodies[index];
          return body?.record != null &&
            body.mailboxUuid === mailboxUuid &&
            link.mailboxUuid === mailboxUuid &&
            isAllowed(access, link) &&
            isAllowed(access, body)
            ? [{ record: body.record, segment: link.segment }]
            : [];
        });
        const coverage =
          members.length === links.length
            ? (getMailCacheWindowCoverage(row, ownerRow.realtimeBaseline?.revision) ?? null)
            : null;
        return { members, coverage, validatedAt: coverage == null ? null : row.validatedAt };
      });
    },

    readMessage(uuid: string) {
      return read([mailboxAccess, messages], async (tx, ownerRow) => {
        const row = await getMessageRow(tx, uuid);
        if (row?.record == null) return;
        const access = await getMailboxAccess(tx, row.mailboxUuid);
        if (!isAllowed(access, row)) return;
        const fresh = row.resourceRevision >= (ownerRow.realtimeBaseline?.revision ?? 0);
        return { record: row.record, validatedAt: fresh ? (row.validatedAt ?? null) : null };
      });
    },

    scanMessages(
      mailboxUuid: string,
      canContinue: () => boolean,
      visit: (
        record: NonNullable<MailCacheMessageRow["record"]>,
        validatedAt: number | null,
      ) => void,
    ) {
      return read([mailboxAccess, messages], async (tx, ownerRow) => {
        const access = await getMailboxAccess(tx, mailboxUuid);
        if (access?.loginId !== loginId || access.revoked || !canContinue()) return;
        const cursor = tx
          .objectStore(messages)
          .index(MAIL_CACHE_INDEXES.byMailbox)
          .openCursor([ownerKey, mailboxUuid]);
        return walkMessageRows(
          cursor,
          () => canContinue() && isCurrent(),
          (row) => {
            if (row.record != null && isAllowed(access, row)) {
              const fresh = row.resourceRevision >= (ownerRow.realtimeBaseline?.revision ?? 0);
              visit(row.record, fresh ? (row.validatedAt ?? null) : null);
            }
          },
        );
      });
    },
  };
}

export type MailCacheReader = ReturnType<typeof createMailCacheReader>;
