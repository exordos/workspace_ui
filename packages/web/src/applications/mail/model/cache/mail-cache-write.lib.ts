import { getStoredWorkspaceAuthLoginId } from "~/entities/workspace-auth/workspace-auth.model";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceRuntimeOwner } from "~/platform/sessions/workspace-runtime.types";
import type { WorkspaceMailFolderDto } from "~/shared/api/mail-catalog.api";
import { omitMailbox, type MailCatalog } from "../mailboxes/mailboxes.model";
import {
  isNewerMailRecord,
  isReplayedMailEvent,
  mailMembershipChange,
  projectMailMessage,
} from "../messages/mail-message-change.lib";
import { cleanupMailCacheMailboxes } from "./mail-cache-access.lib";
import {
  getMailCacheMembershipRank,
  getMailCacheWindowCoverage,
  hasMailCacheFallback,
  MAIL_CACHE_INDEXES,
  MAIL_CACHE_STORES,
  MAIL_CACHE_WINDOW_FORMAT,
  mailCacheFallbackKey,
  MailCacheStorageError,
  openMailCacheDb,
  readMailCacheRequest as get,
  waitForMailCacheCommit,
} from "./mail-cache-db";
import { evictOldestMailCacheWindow } from "./mail-cache-eviction.lib";
import type {
  MailCacheCatalogRow,
  MailCacheMailboxAccessRow,
  MailCacheMembershipRow,
  MailCacheMessageRow,
  MailCacheOwnerRow,
  MailCacheWindowCoverage,
  MailCacheWindowRow,
} from "./mail-cache-db";
import type { MailCacheActiveScope } from "./mail-cache-eviction.lib";
import type { MailCacheReader } from "./mail-cache-read.lib";
import type {
  MailEventPosition,
  MailMessageProjection,
  MailWindowScope,
} from "../messages/mail-message-change.lib";
import type { MailMessageRecord } from "../messages/mail-messages.model";

type WriteResult = "saved" | "conflict" | "unavailable";
type IsValid = () => boolean;

interface MailCacheWriterOptions {
  getActiveScope?: () => MailCacheActiveScope;
  onStorageUnavailable?: () => void;
}

interface WindowScope {
  windowKey: string;
  mailboxUuid: string;
  query?: MailWindowScope;
}

interface WritePosition {
  revision: number;
  windowRevision: number;
  accessGeneration: number | undefined;
}

interface AcceptedPage {
  confirmed: readonly MailMessageRecord[];
  tail: readonly MailMessageRecord[];
  incoming: ReadonlySet<string>;
  pageMarker: string | null | undefined;
  nextPageMarker: string | null;
  gapBeforeUuid: string | null;
}

const encoder = new TextEncoder();

function isQuotaExceeded(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "QuotaExceededError") ||
    (error instanceof Error &&
      error.cause instanceof DOMException &&
      error.cause.name === "QuotaExceededError")
  );
}

function isStorageError(error: unknown): boolean {
  return error instanceof DOMException || error instanceof MailCacheStorageError;
}

export function createMailCacheWriter(
  owner: WorkspaceRuntimeOwner,
  loginId: string,
  onAccessChanged?: () => void,
  { getActiveScope = () => ({}), onStorageUnavailable }: MailCacheWriterOptions = {},
) {
  const ownerKey = workspaceRuntimeOwnerKey(owner);
  const fallbackKey = mailCacheFallbackKey(ownerKey);
  const { owners, mailboxAccess, catalogs, messages, windows, memberships } = MAIL_CACHE_STORES;
  const isCurrent = () => getStoredWorkspaceAuthLoginId(owner) === loginId;
  const isFallback = () => hasMailCacheFallback(fallbackKey, loginId);
  let lastSavedPage: { revision: number; records: WeakSet<MailMessageRecord> } | undefined;

  function getOwner(tx: IDBTransaction) {
    return get<MailCacheOwnerRow | undefined>(tx.objectStore(owners).get(ownerKey));
  }

  function getAccess(tx: IDBTransaction, mailboxUuid: string) {
    return get<MailCacheMailboxAccessRow | undefined>(
      tx.objectStore(mailboxAccess).get([ownerKey, mailboxUuid]),
    );
  }

  function getWindow(tx: IDBTransaction, { windowKey }: WindowScope) {
    return get<MailCacheWindowRow | undefined>(tx.objectStore(windows).get([ownerKey, windowKey]));
  }

  function getMessage(tx: IDBTransaction, uuid: string) {
    return get<MailCacheMessageRow | undefined>(tx.objectStore(messages).get([ownerKey, uuid]));
  }

  function isAllowed<T extends MailCacheOwnerRow | MailCacheMailboxAccessRow>(
    row: T | undefined,
  ): row is T {
    return row?.loginId === loginId && !row.revoked;
  }

  function sameScope(
    row: MailCacheMessageRow | MailCacheWindowRow | MailCacheMembershipRow | undefined,
    access: Pick<MailCacheMailboxAccessRow, "mailboxUuid" | "accessGeneration">,
  ) {
    return (
      row?.loginId === loginId &&
      row.accessGeneration === access.accessGeneration &&
      row.mailboxUuid === access.mailboxUuid
    );
  }

  async function write(
    position: WritePosition,
    storeNames: string[],
    isValid: IsValid,
    run: (
      tx: IDBTransaction,
      canWrite: IsValid,
      owner: MailCacheOwnerRow | undefined,
    ) => WriteResult | Promise<WriteResult>,
    scope?: { windowKey?: string; getMessageUuids: () => ReadonlySet<string> },
  ): Promise<WriteResult> {
    const canWrite = () => isValid() && isCurrent() && !isFallback();
    if (isFallback()) return "unavailable";

    async function attempt(ownEviction?: number): Promise<WriteResult> {
      if (!canWrite()) return "conflict";
      const db = await openMailCacheDb();
      if (!canWrite()) return "conflict";
      const tx = db.transaction([owners, ...storeNames], "readwrite");
      const complete = waitForMailCacheCommit(tx);
      const apply = async () => {
        const owner = await getOwner(tx);
        const current = owner?.loginId === loginId ? owner : undefined;
        const barrier = current?.evictionRevision ?? 0;
        if (
          !canWrite() ||
          (barrier > position.revision && barrier !== ownEviction) ||
          (current?.realtimeBaseline?.revision ?? 0) > position.revision
        )
          return "conflict" as const;
        return run(tx, canWrite, owner);
      };
      const result = apply().catch((error: unknown) => {
        try {
          tx.abort();
        } catch {
          // A failed request may have already aborted the transaction.
        }
        throw error;
      });
      const [outcome, committed] = await Promise.allSettled([result, complete]);
      if (outcome.status === "rejected") throw outcome.reason;
      if (committed.status === "rejected") throw committed.reason;
      return outcome.value;
    }

    try {
      return await attempt();
    } catch (error) {
      if (!isStorageError(error)) throw error;
      if (isQuotaExceeded(error)) {
        try {
          const revision = await evictOldestMailCacheWindow({
            ownerKey,
            loginId,
            startRevision: position.revision,
            writeWindowKey: scope?.windowKey,
            writeMessageUuids: scope?.getMessageUuids(),
            getActiveScope,
            isCurrent: canWrite,
          });
          if (revision === "conflict") return "conflict";
          if (revision != null) return await attempt(revision);
        } catch (retryError) {
          if (!isStorageError(retryError)) throw retryError;
          // Mail remains available through REST if the retry cannot be saved.
        }
      }
      if (!canWrite()) return "conflict";
      onStorageUnavailable?.();
      return "unavailable";
    }
  }

  function putMessage(
    tx: IDBTransaction,
    access: MailCacheMailboxAccessRow,
    record: MailMessageRecord,
    revision: number,
    validatedAt: number,
    serialized: string,
    eventProjection?: MailEventPosition,
  ): void {
    const row: MailCacheMessageRow = {
      ownerKey,
      loginId,
      mailboxUuid: access.mailboxUuid,
      accessGeneration: access.accessGeneration,
      messageUuid: record.message.uuid,
      record,
      resourceRevision: revision,
      validatedAt,
      lastAccessedAt: validatedAt,
      sizeBytes: encoder.encode(serialized).byteLength,
      eventProjection,
    };
    tx.objectStore(messages).put(row);
  }

  function putMembership(
    links: IDBObjectStore,
    scope: Pick<MailCacheWindowRow, "windowKey" | "mailboxUuid" | "accessGeneration">,
    record: MailMessageRecord,
    segment: MailCacheMembershipRow["segment"],
    previous?: MailCacheMembershipRow,
  ): void {
    const rank = getMailCacheMembershipRank(record);
    if (previous?.segment === segment && previous.rank === rank && sameScope(previous, scope)) {
      return;
    }
    links.put({
      ...scope,
      ownerKey,
      loginId,
      messageUuid: record.message.uuid,
      segment,
      rank,
    } satisfies MailCacheMembershipRow);
  }

  function writeMailEventPosition(
    tx: IDBTransaction,
    state: MailCacheOwnerRow | undefined,
    revision: number,
    event?: MailEventPosition,
  ): void {
    tx.objectStore(owners).put({
      ...state,
      ownerKey,
      loginId,
      revoked: false,
      revision,
      catalogRevision: revision,
      catalogNeedsRecheck: true,
      mailEventPosition: event ?? state?.mailEventPosition,
    } satisfies MailCacheOwnerRow);
  }

  async function getCompleteWindowCoverage(
    tx: IDBTransaction,
    windowKey: string,
    coverage: MailCacheWindowCoverage,
  ): Promise<MailCacheWindowCoverage | null> {
    const prefix = [ownerKey, windowKey, 0];
    const last = await get(
      tx
        .objectStore(memberships)
        .index(MAIL_CACHE_INDEXES.byWindowRank)
        .openCursor(IDBKeyRange.bound(prefix, [...prefix, []]), "prev"),
    );
    if (last == null) return { ...coverage, confirmedThrough: null };
    const { messageUuid } = last.value as MailCacheMembershipRow;
    const message = await getMessage(tx, messageUuid);
    if (message?.record == null) return null;
    return {
      ...coverage,
      confirmedThrough: { uuid: messageUuid, createdAtKey: message.record.createdAtKey },
    };
  }

  async function writeEventWindow(
    tx: IDBTransaction,
    window: MailCacheWindowRow,
    existing: MailCacheMembershipRow | undefined,
    uuid: string,
    incoming: MailMessageRecord | undefined,
    projection: MailMessageProjection,
    revision: number,
    snapshotRevision: number | undefined,
  ): Promise<void> {
    const access = await getAccess(tx, window.mailboxUuid);
    if (!isAllowed(access) || !sameScope(window, access)) return;
    const { record, previous, needsRecheck } = projection;
    const coverage = getMailCacheWindowCoverage(window, snapshotRevision) ?? null;
    const legacyChangedFolder = record?.message.folder_uuid !== previous?.message.folder_uuid;
    const result =
      window.query == null
        ? {
            segment: legacyChangedFolder || record == null ? undefined : existing?.segment,
            invalidate: true,
          }
        : mailMembershipChange({
            uuid,
            existing: existing?.segment,
            previous,
            next: record ?? incoming,
            query: window.query,
            coverage,
            needsRecheck,
          });
    const links = tx.objectStore(memberships);
    const segment = record == null ? undefined : result.segment;
    if (segment == null) {
      if (existing != null) links.delete([ownerKey, window.windowKey, uuid]);
    } else if (record != null) {
      const { windowKey, mailboxUuid, accessGeneration } = window;
      putMembership(links, { windowKey, mailboxUuid, accessGeneration }, record, segment, existing);
    }
    if (
      !result.invalidate &&
      segment === existing?.segment &&
      record?.createdAtKey === previous?.createdAtKey
    )
      return;
    if (!result.invalidate && segment == null && existing == null) return;
    let updatedCoverage = result.invalidate ? null : coverage;
    if (updatedCoverage?.endReached)
      updatedCoverage = await getCompleteWindowCoverage(tx, window.windowKey, updatedCoverage);
    tx.objectStore(windows).put({ ...window, windowRevision: revision, coverage: updatedCoverage });
  }

  async function updateCachedMembership(
    tx: IDBTransaction,
    uuid: string,
    incoming: MailMessageRecord | undefined,
    projection: MailMessageProjection,
    revision: number,
    snapshotRevision: number | undefined,
  ): Promise<void> {
    const accounts = new Set(
      [
        projection.previous?.message.external_account_uuid,
        incoming?.message.external_account_uuid,
      ].filter((id): id is string => id != null),
    );
    const [existing, ...accountWindows] = await Promise.all([
      get<MailCacheMembershipRow[]>(
        tx.objectStore(memberships).index(MAIL_CACHE_INDEXES.byMessage).getAll([ownerKey, uuid]),
      ),
      ...[...accounts].map((id) =>
        get<MailCacheWindowRow[]>(
          tx.objectStore(windows).index(MAIL_CACHE_INDEXES.byMailbox).getAll([ownerKey, id]),
        ),
      ),
    ]);
    const byKey = new Map(accountWindows.flat().map((window) => [window.windowKey, window]));
    const links = new Map(
      existing.filter((link) => link.loginId === loginId).map((link) => [link.windowKey, link]),
    );
    for (const windowKey of links.keys()) {
      if (!byKey.has(windowKey)) {
        const window = await get<MailCacheWindowRow | undefined>(
          tx.objectStore(windows).get([ownerKey, windowKey]),
        );
        if (window != null) byKey.set(windowKey, window);
      }
    }
    for (const window of byKey.values()) {
      if (window.loginId === loginId)
        await writeEventWindow(
          tx,
          window,
          links.get(window.windowKey),
          uuid,
          incoming,
          projection,
          revision,
          snapshotRevision,
        );
    }
  }

  return {
    async recordRealtimeBaseline(
      position: WritePosition,
      boundary: MailEventPosition,
      isCurrent: IsValid,
    ): Promise<number | "conflict" | "unavailable"> {
      let revision = 0;
      const outcome = await write(position, [], isCurrent, (tx, _canWrite, ownerRow) => {
        const state = ownerRow?.loginId === loginId ? ownerRow : undefined;
        if (state?.revoked) return "conflict";
        if (
          state?.realtimeBaseline != null &&
          isReplayedMailEvent(state.realtimeBaseline.position, boundary)
        ) {
          revision = state.realtimeBaseline.revision;
          return "saved";
        }
        revision = (state?.revision ?? 0) + 1;
        const mailEventPosition = isReplayedMailEvent(state?.mailEventPosition, boundary)
          ? state?.mailEventPosition
          : boundary;
        tx.objectStore(owners).put({
          ...state,
          ownerKey,
          loginId,
          revoked: false,
          revision,
          catalogRevision: revision,
          catalogNeedsRecheck: true,
          realtimeBaseline: { position: boundary, revision },
          mailEventPosition,
        } satisfies MailCacheOwnerRow);
        return "saved";
      });
      return outcome === "saved" ? revision : outcome;
    },

    async capture(scope?: WindowScope): Promise<WritePosition | undefined> {
      try {
        if (!isCurrent() || isFallback()) return;
        const db = await openMailCacheDb();
        const tx = db.transaction([owners, mailboxAccess, windows]);
        const [state, access, window] = await Promise.all([
          getOwner(tx),
          scope == null ? undefined : getAccess(tx, scope.mailboxUuid),
          scope == null ? undefined : getWindow(tx, scope),
        ]);
        if (!isCurrent() || isFallback()) return;
        return {
          revision: isAllowed(state) ? state.revision : 0,
          windowRevision:
            access != null && sameScope(window, access) ? (window?.windowRevision ?? 0) : 0,
          accessGeneration: isAllowed(access) ? access.accessGeneration : undefined,
        };
      } catch (error) {
        if (!isStorageError(error)) throw error;
        // Mail remains available through REST if the disk is unavailable.
        if (isCurrent()) onStorageUnavailable?.();
        return;
      }
    },

    async saveCatalog(
      position: WritePosition,
      change: MailCatalog | { removedMailboxUuid: string } | null,
      validatedAt: number,
      isValid: IsValid,
    ): Promise<
      | { revision: number; access: readonly MailCacheMailboxAccessRow[] }
      | "conflict"
      | "unavailable"
    > {
      const revoked = new Map<string, number>();
      let accessChanged = false;
      let revision = 0;
      let access: readonly MailCacheMailboxAccessRow[] = [];
      const outcome = await write(
        position,
        [mailboxAccess, catalogs],
        isValid,
        async (tx, canWrite, state) => {
          revoked.clear();
          const accessStore = tx.objectStore(mailboxAccess);
          const catalogStore = tx.objectStore(catalogs);
          const [accessRows, previous] = await Promise.all([
            get<MailCacheMailboxAccessRow[]>(
              accessStore.index(MAIL_CACHE_INDEXES.byOwner).getAll(ownerKey),
            ),
            get<MailCacheCatalogRow | undefined>(catalogStore.get(ownerKey)),
          ]);
          if (!canWrite()) return "conflict";
          const current = state?.loginId === loginId ? state : undefined;
          if (current?.revoked || (current?.catalogRevision ?? 0) > position.revision)
            return "conflict";

          let catalog: MailCatalog | null;
          let catalogValidatedAt = validatedAt;
          const removingMailbox = change != null && "removedMailboxUuid" in change;
          if (removingMailbox) {
            if (previous?.loginId !== loginId || !previous.complete) return "conflict";
            catalog = omitMailbox(previous.catalog, change.removedMailboxUuid);
            catalogValidatedAt = previous.validatedAt;
          } else {
            catalog = change;
          }

          revision = (current?.revision ?? 0) + 1;
          access = accessRows.filter((item) => item.loginId === loginId);
          const allowed = new Set(
            (catalog?.accounts ?? []).filter(({ disabled }) => !disabled).map(({ uuid }) => uuid),
          );
          for (const row of accessRows) {
            if (row.loginId !== loginId) continue;
            if (allowed.delete(row.mailboxUuid)) {
              if (row.revoked) accessStore.put({ ...row, revoked: false, revision });
            } else if (!row.revoked) {
              revoked.set(row.mailboxUuid, row.accessGeneration);
              accessStore.put({
                ...row,
                accessGeneration: row.accessGeneration + 1,
                revoked: true,
                revision,
              });
            }
          }
          for (const mailboxUuid of allowed) {
            accessStore.put({
              ownerKey,
              loginId,
              mailboxUuid,
              accessGeneration: 1,
              revoked: false,
            } satisfies MailCacheMailboxAccessRow);
          }
          const folders = new Set(catalog?.folders.map(({ uuid }) => uuid));
          accessChanged =
            revoked.size > 0 ||
            (previous?.loginId === loginId &&
              previous.catalog.folders.some(({ uuid }) => !folders.has(uuid)));
          tx.objectStore(owners).put({
            ownerKey,
            loginId,
            revoked: false,
            revision,
            catalogRevision: revision,
            evictionRevision: current?.evictionRevision,
            ...(removingMailbox && current?.catalogNeedsRecheck
              ? { catalogNeedsRecheck: true }
              : {}),
            mailEventPosition: current?.mailEventPosition,
            realtimeBaseline: current?.realtimeBaseline,
          } satisfies MailCacheOwnerRow);
          catalogStore.put({
            ownerKey,
            loginId,
            catalog: catalog ?? { accounts: [], folders: [] },
            complete: catalog != null,
            validatedAt: catalogValidatedAt,
          } satisfies MailCacheCatalogRow);
          return "saved";
        },
      );
      if (outcome !== "saved") return outcome;
      if (accessChanged) onAccessChanged?.();
      if (revoked.size > 0)
        void cleanupMailCacheMailboxes(ownerKey, loginId, revoked).catch(() => undefined);
      return { revision, access };
    },

    async applyMessageChange(
      position: WritePosition,
      change: { uuid: string; record?: MailMessageRecord; mailboxUuid?: string },
      validatedAt: number,
      isValid: IsValid,
      event?: MailEventPosition,
    ): Promise<
      | (MailMessageProjection & { status: "saved" })
      | { status: "duplicate"; record?: MailMessageRecord; deleted?: boolean }
      | { status: "conflict" | "unavailable" }
    > {
      const { uuid, record } = change;
      let projection: MailMessageProjection | undefined;
      let replay: { record?: MailMessageRecord; deleted?: boolean } = {};
      const outcome = await write(
        position,
        [mailboxAccess, messages, windows, memberships],
        isValid,
        async (tx, canWrite, ownerRow) => {
          const state = ownerRow?.loginId === loginId ? ownerRow : undefined;
          if (state?.revoked) return "conflict";
          if (
            event != null &&
            state?.realtimeBaseline != null &&
            state.realtimeBaseline.position.epochGeneration !== event.epochGeneration
          )
            return "conflict";
          const stored = await getMessage(tx, uuid);
          const oldAccess = stored == null ? undefined : await getAccess(tx, stored.mailboxUuid);
          const previous =
            isAllowed(oldAccess) && sameScope(stored, oldAccess) ? stored : undefined;
          const wasDeleted = stored?.loginId === loginId && stored.hardDeleted;
          if (event != null && isReplayedMailEvent(state?.mailEventPosition, event)) {
            replay = { record: previous?.record ?? undefined, deleted: wasDeleted };
            return "saved";
          }
          const mailboxUuid = record?.message.external_account_uuid ?? change.mailboxUuid;
          const access = mailboxUuid == null ? undefined : await getAccess(tx, mailboxUuid);
          if (!canWrite()) return "conflict";
          const previousRecord = previous?.record ?? undefined;
          const accessChanged =
            (access?.revision ?? 0) > position.revision ||
            (change.mailboxUuid != null && !isAllowed(access));
          // A confirmed DELETE is final even when an earlier update was projected in flight.
          const resourceChanged =
            record != null &&
            (previous?.resourceRevision ?? 0) > position.revision &&
            JSON.stringify(previousRecord ?? null) !== JSON.stringify(record ?? null);
          if (
            event == null &&
            (wasDeleted ||
              accessChanged ||
              (resourceChanged && !isNewerMailRecord(record, previousRecord)))
          )
            return "conflict";

          const revision = (state?.revision ?? 0) + 1;
          projection = projectMailMessage(
            previousRecord,
            isAllowed(access) && !wasDeleted ? record : undefined,
            event != null && previous?.eventProjection?.epochGeneration === event.epochGeneration,
            event,
          );
          if (record != null && projection.record == null && !wasDeleted) {
            projection = { previous: previous?.record ?? undefined, needsRecheck: true };
          }
          const next = projection.record;
          if (next != null && isAllowed(access) && !projection.needsRecheck) {
            putMessage(tx, access, next, revision, validatedAt, JSON.stringify(next), event);
          } else if (record == null) {
            // A server-confirmed delete fences even a GET for a previously unseen UUID.
            tx.objectStore(messages).put({
              ownerKey,
              loginId,
              mailboxUuid: previous?.mailboxUuid ?? "",
              accessGeneration: previous?.accessGeneration ?? 0,
              messageUuid: uuid,
              record: null,
              resourceRevision: revision,
              lastAccessedAt: validatedAt,
              sizeBytes: 0,
              hardDeleted: true,
            } satisfies MailCacheMessageRow);
          } else if (previous != null && projection.needsRecheck) {
            tx.objectStore(messages).put({
              ...previous,
              resourceRevision: revision,
              validatedAt: undefined,
            } satisfies MailCacheMessageRow);
          }
          await updateCachedMembership(
            tx,
            uuid,
            record,
            projection,
            revision,
            state?.realtimeBaseline?.revision,
          );
          if (!canWrite()) {
            tx.abort();
            return "conflict";
          }
          writeMailEventPosition(tx, state, revision, event);
          return "saved";
        },
        { getMessageUuids: () => new Set([uuid]) },
      );
      if (outcome !== "saved") return { status: outcome };
      return projection == null
        ? { status: "duplicate", ...replay }
        : { ...projection, status: "saved" };
    },

    recordCatalogEvent(
      position: WritePosition,
      event: MailEventPosition,
      isValid: IsValid,
      deletedFolderUuid?: string,
    ) {
      return write(position, [catalogs], isValid, async (tx, canWrite, ownerRow) => {
        const state = ownerRow?.loginId === loginId ? ownerRow : undefined;
        if (state?.revoked) return "conflict";
        if (
          state?.realtimeBaseline != null &&
          state.realtimeBaseline.position.epochGeneration !== event.epochGeneration
        )
          return "conflict";
        if (isReplayedMailEvent(state?.mailEventPosition, event)) return "saved";
        const store = tx.objectStore(catalogs);
        const row =
          deletedFolderUuid == null
            ? undefined
            : await get<MailCacheCatalogRow | undefined>(store.get(ownerKey));
        if (!canWrite()) return "conflict";
        if (row?.loginId === loginId) {
          store.put({
            ...row,
            catalog: {
              ...row.catalog,
              folders: row.catalog.folders.filter(({ uuid }) => uuid !== deletedFolderUuid),
            },
          } satisfies MailCacheCatalogRow);
        }
        writeMailEventPosition(tx, state, (state?.revision ?? 0) + 1, event);
        return "saved";
      });
    },

    saveFolderCounts(
      position: WritePosition,
      updates: readonly WorkspaceMailFolderDto[],
      isValid: IsValid,
    ) {
      return write(position, [catalogs], isValid, async (tx, canWrite, state) => {
        const store = tx.objectStore(catalogs);
        const row = await get<MailCacheCatalogRow | undefined>(store.get(ownerKey));
        if (!canWrite() || (state?.catalogRevision ?? 0) > position.revision) return "conflict";
        if (!isAllowed(state) || row?.loginId !== loginId || !row.complete) return "unavailable";
        const counts = new Map(updates.map(({ uuid, unread_count }) => [uuid, unread_count]));
        const revision = state.revision + 1;
        store.put({
          ...row,
          catalog: {
            ...row.catalog,
            folders: row.catalog.folders.map((folder) => {
              const count = counts.get(folder.uuid);
              return count == null ? folder : { ...folder, unread_count: count };
            }),
          },
        } satisfies MailCacheCatalogRow);
        tx.objectStore(owners).put({ ...state, revision, catalogRevision: revision });
        return "saved";
      });
    },

    saveMessage(
      position: WritePosition,
      record: MailMessageRecord,
      validatedAt: number,
      isValid: IsValid,
    ) {
      const { external_account_uuid: mailboxUuid, uuid } = record.message;
      if (mailboxUuid == null) return Promise.resolve<WriteResult>("unavailable");
      return write(
        position,
        [mailboxAccess, messages],
        isValid,
        async (tx, canWrite, state) => {
          const [access, existing] = await Promise.all([
            getAccess(tx, mailboxUuid),
            getMessage(tx, uuid),
          ]);
          if (!canWrite()) return "conflict";
          if (state == null || access == null) return "unavailable";
          if (
            !isAllowed(state) ||
            !isAllowed(access) ||
            (access.revision ?? 0) > position.revision
          ) {
            return "conflict";
          }
          const previous = sameScope(existing, access) ? existing : undefined;
          if (existing?.loginId === loginId && existing.hardDeleted) return "conflict";
          const serialized = JSON.stringify(record);
          const unchanged = previous != null && JSON.stringify(previous.record) === serialized;
          if (
            !unchanged &&
            existing?.loginId === loginId &&
            existing.resourceRevision > position.revision
          )
            return "conflict";
          const stillFresh =
            unchanged && previous.resourceRevision >= (state.realtimeBaseline?.revision ?? 0);
          const revision = stillFresh ? previous.resourceRevision : state.revision + 1;
          putMessage(
            tx,
            access,
            record,
            revision,
            validatedAt,
            serialized,
            unchanged ? previous.eventProjection : undefined,
          );
          if (!stillFresh) tx.objectStore(owners).put({ ...state, revision });
          return "saved";
        },
        { getMessageUuids: () => new Set([uuid]) },
      );
    },

    forgetMessage(position: WritePosition, uuid: string, isValid: IsValid) {
      return write(
        position,
        [mailboxAccess, messages],
        isValid,
        async (tx, canWrite, state) => {
          const row = await getMessage(tx, uuid);
          if (state == null || row == null) return "unavailable";
          const access = await getAccess(tx, row.mailboxUuid);
          if (access == null) return "unavailable";
          if (
            !canWrite() ||
            !isAllowed(state) ||
            !isAllowed(access) ||
            (access.revision ?? 0) > position.revision ||
            !sameScope(row, access) ||
            row.resourceRevision > position.revision
          )
            return "conflict";
          const revision = state.revision + 1;
          const tombstone: MailCacheMessageRow = {
            ...row,
            record: null,
            resourceRevision: revision,
            sizeBytes: 0,
          };
          tx.objectStore(messages).put(tombstone);
          tx.objectStore(owners).put({ ...state, revision });
          return "saved";
        },
        { getMessageUuids: () => new Set([uuid]) },
      );
    },

    async savePage(
      position: WritePosition,
      scope: WindowScope,
      page: AcceptedPage,
      validatedAt: number,
      isValid: IsValid,
    ) {
      const { windowKey, mailboxUuid } = scope;
      const records = [...page.confirmed, ...page.tail];
      let savedRevision = 0;
      const outcome = await write(
        position,
        [mailboxAccess, messages, windows, memberships],
        isValid,
        async (tx, canWrite, state) => {
          const links = tx.objectStore(memberships);
          const [access, storedWindow, storedLinks] = await Promise.all([
            getAccess(tx, mailboxUuid),
            getWindow(tx, scope),
            get<MailCacheMembershipRow[]>(
              links
                .index(MAIL_CACHE_INDEXES.byWindowRank)
                .getAll(IDBKeyRange.bound([ownerKey, windowKey], [ownerKey, windowKey, []])),
            ),
          ]);
          if (!canWrite()) return "conflict";
          if (state == null || access == null) return "unavailable";
          if (!isAllowed(state) || !isAllowed(access)) return "conflict";
          if (access.accessGeneration !== position.accessGeneration) return "conflict";
          const current = sameScope(storedWindow, access) ? storedWindow : undefined;
          if ((current?.windowRevision ?? 0) !== position.windowRevision) return "conflict";
          const hasDurableInput =
            current == null ||
            page.pageMarker == null ||
            getMailCacheWindowCoverage(current, state.realtimeBaseline?.revision)
              ?.nextPageMarker === page.pageMarker;

          // A peer or a RAM-only response can change a body without changing this marker.
          const verifiedRecords =
            page.pageMarker != null &&
            hasDurableInput &&
            current?.windowRevision === state.revision &&
            lastSavedPage?.revision === state.revision
              ? lastSavedPage.records
              : undefined;
          const bodies = records.filter(
            (record) => page.incoming.has(record.message.uuid) || !verifiedRecords?.has(record),
          );
          const rows = await Promise.all(bodies.map(({ message }) => getMessage(tx, message.uuid)));
          if (!canWrite()) return "conflict";

          const revision = state.revision + 1;
          const updates = bodies.map((record, index) => {
            const uuid = record.message.uuid;
            const row = rows[index];
            const previous = sameScope(row, access) ? row : undefined;
            const serialized = JSON.stringify(record);
            const unchanged = previous != null && JSON.stringify(previous.record) === serialized;
            const incoming = page.incoming.has(uuid);
            const conflict =
              (row?.loginId === loginId && row.hardDeleted === true) ||
              (!unchanged &&
                ((row?.loginId === loginId && row.resourceRevision > position.revision) ||
                  (hasDurableInput && previous != null && !incoming)));
            return {
              record,
              serialized,
              conflict,
              writeBody: incoming || previous == null,
              bodyRevision:
                unchanged && previous.resourceRevision >= (state.realtimeBaseline?.revision ?? 0)
                  ? previous.resourceRevision
                  : revision,
              eventProjection: unchanged ? previous.eventProjection : undefined,
            };
          });
          if (updates.some(({ conflict }) => conflict)) return "conflict";
          // A prior failed write may have left RAM ahead of the durable continuation.
          if (!hasDurableInput) return "unavailable";
          for (const { record, bodyRevision, writeBody, serialized, eventProjection } of updates) {
            if (writeBody) {
              putMessage(
                tx,
                access,
                record,
                bodyRevision,
                validatedAt,
                serialized,
                eventProjection,
              );
            }
          }
          const previousLinks = new Map(storedLinks.map((link) => [link.messageUuid, link]));
          const membershipScope = {
            windowKey,
            mailboxUuid,
            accessGeneration: access.accessGeneration,
          };
          for (const [index, record] of records.entries()) {
            const { uuid } = record.message;
            const segment = index < page.confirmed.length ? 0 : 1;
            putMembership(links, membershipScope, record, segment, previousLinks.get(uuid));
            previousLinks.delete(uuid);
          }
          for (const uuid of previousLinks.keys()) links.delete([ownerKey, windowKey, uuid]);
          const last = page.confirmed.at(-1);
          tx.objectStore(windows).put({
            ownerKey,
            loginId,
            mailboxUuid,
            accessGeneration: access.accessGeneration,
            windowKey,
            formatVersion: MAIL_CACHE_WINDOW_FORMAT,
            windowRevision: revision,
            query: scope.query,
            validatedAt,
            lastAccessedAt: validatedAt,
            coverage: {
              confirmedThrough:
                last == null ? null : { uuid: last.message.uuid, createdAtKey: last.createdAtKey },
              gapBeforeUuid: page.gapBeforeUuid,
              nextPageMarker: page.nextPageMarker,
              endReached: page.nextPageMarker == null,
            },
          } satisfies MailCacheWindowRow);
          tx.objectStore(owners).put({ ...state, revision });
          savedRevision = revision;
          return "saved";
        },
        {
          windowKey: scope.windowKey,
          getMessageUuids: () => new Set(records.map(({ message }) => message.uuid)),
        },
      );
      if (outcome === "saved") {
        lastSavedPage = { revision: savedRevision, records: new WeakSet(records) };
      }
      return outcome;
    },
  };
}

export type MailCacheWriter = ReturnType<typeof createMailCacheWriter>;
export type MailCache = MailCacheReader &
  Partial<MailCacheWriter> & {
    acknowledgeUnavailableRealtime?: () => boolean;
  };
