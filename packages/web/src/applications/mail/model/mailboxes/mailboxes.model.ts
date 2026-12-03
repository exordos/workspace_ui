import { subscribeWithSelector } from "zustand/middleware";
import { createStore } from "zustand/vanilla";
import { shallow } from "zustand/vanilla/shallow";
import {
  workspaceRuntimeOwnerKey,
  type WorkspaceRuntimeContextGetter,
} from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceRuntimeOwner } from "~/platform/sessions/workspace-runtime.types";
import {
  createFolder as postFolder,
  createMailAccount,
  deleteFolder as removeFolder,
  getFolder as fetchFolder,
  listFolders,
  listMailAccounts,
  removeMailAccount,
  renameFolder as putFolderName,
} from "~/shared/api/mail-catalog.api";
import type {
  MailAccountConnection,
  WorkspaceMailAccountDto,
  WorkspaceMailFolderDto,
} from "~/shared/api/mail-catalog.api";
import { MessengerApiError } from "~/shared/api/messenger-client";
import type {
  WorkspaceClientOptions,
  WorkspaceCollectionPage,
} from "~/shared/api/workspace-client";
import { captureMailRequestContext } from "../mail-request-context.lib";
import type { MailSnapshotFreshness } from "../cache/mail-cache-read.lib";
import type { MailCache } from "../cache/mail-cache-write.lib";
import type { MailEventPosition } from "../messages/mail-message-change.lib";

export interface MailCatalog {
  accounts: readonly WorkspaceMailAccountDto[];
  folders: readonly WorkspaceMailFolderDto[];
}

export function omitMailbox(catalog: MailCatalog, uuid: string): MailCatalog {
  return {
    accounts: catalog.accounts.filter((account) => account.uuid !== uuid),
    folders: catalog.folders.filter((folder) => folder.external_account_uuid !== uuid),
  };
}

interface MailStarredDestination {
  readonly externalAccountUuid: string;
  readonly starred: true;
  readonly folderUuid?: never;
  readonly workspaceDrafts?: never;
}

export type MailDestination =
  | MailStarredDestination
  | {
      readonly externalAccountUuid: string;
      readonly folderUuid: string;
      readonly starred?: never;
      readonly workspaceDrafts?: never;
    }
  | {
      readonly externalAccountUuid: string;
      readonly workspaceDrafts: true;
      readonly folderUuid?: never;
      readonly starred?: never;
    };

export type MailMessageDestination = Exclude<MailDestination, { workspaceDrafts: true }>;

export type MailDestinationResolution =
  | { status: "unknown" | "unavailable" | "empty" }
  | { status: "available"; destination: MailDestination };

export function getMailDestinationKey(destination: MailDestination): string {
  const view = destination.workspaceDrafts ? "workspace-drafts" : "starred";
  return destination.folderUuid ?? `${destination.externalAccountUuid}:${view}`;
}

export interface Mailbox {
  uuid: string;
  email: string;
  label?: string;
  status: WorkspaceMailAccountDto["status"];
  errorDescription: string | null;
  unreadCount: number;
  starred: MailStarredDestination;
  folders: readonly WorkspaceMailFolderDto[];
}

export interface MailboxTree {
  mailboxes: ReadonlyMap<string, Mailbox>;
  folders: ReadonlyMap<string, WorkspaceMailFolderDto>;
}

export interface MailboxesSnapshot {
  catalog: MailCatalog | null;
  tree: MailboxTree | null;
  freshness: MailSnapshotFreshness | null;
  isLoading: boolean;
  error: unknown;
}

export interface MailboxAccessRevocation {
  mailboxUuids: readonly string[];
  folderUuids: readonly string[];
}

export type MailFolderCommandResult = "saved" | "failed" | "notEmpty";

export type MailAccountConnectResult = "created" | "failed" | "forbidden";
export type MailAccountRemoval = "delete" | "disable";
export type MailAccountRemoveResult = "removed" | "failed" | "forbidden";

function isCatalogForbidden(error: unknown): boolean {
  return error instanceof MessengerApiError && error.status === 403;
}

function buildMailboxTree(catalog: MailCatalog, previous: MailboxTree | null): MailboxTree {
  const accounts = catalog.accounts.filter(({ disabled }) => !disabled);
  const foldersByMailbox = new Map<string, WorkspaceMailFolderDto[]>(
    accounts.map(({ uuid }) => [uuid, []]),
  );
  const folders = new Map<string, WorkspaceMailFolderDto>();
  for (const folder of catalog.folders) {
    const siblings = foldersByMailbox.get(folder.external_account_uuid ?? "");
    if (siblings == null) continue;
    const old = previous?.folders.get(folder.uuid);
    const current = old != null && shallow(old, folder) ? old : folder;
    folders.set(current.uuid, current);
    siblings.push(current);
  }

  const mailboxes = new Map<string, Mailbox>();
  for (const account of accounts) {
    const currentFolders = foldersByMailbox.get(account.uuid) ?? [];
    const old = previous?.mailboxes.get(account.uuid);
    const mailbox: Mailbox = {
      uuid: account.uuid,
      email: account.settings.email,
      label: account.settings.label,
      status: account.status,
      errorDescription: account.error_description ?? null,
      unreadCount: currentFolders.reduce((sum, folder) => sum + folder.unread_count, 0),
      starred: old?.starred ?? { externalAccountUuid: account.uuid, starred: true },
      folders: old != null && shallow(old.folders, currentFolders) ? old.folders : currentFolders,
    };
    mailboxes.set(account.uuid, old != null && shallow(old, mailbox) ? old : mailbox);
  }
  return { mailboxes, folders };
}

function isAvailable(tree: MailboxTree, mailboxUuid: string, folderUuid?: string): boolean {
  return folderUuid == null
    ? tree.mailboxes.has(mailboxUuid)
    : tree.folders.get(folderUuid)?.external_account_uuid === mailboxUuid;
}

function compareText(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function getDefaultDestination(tree: MailboxTree): MailDestination | undefined {
  const mailbox = [...tree.mailboxes.values()]
    .filter(({ folders }) => folders.length > 0)
    .sort(
      (left, right) => compareText(left.email, right.email) || compareText(left.uuid, right.uuid),
    )[0];
  if (mailbox == null) return undefined;

  const orderedFolders = [...mailbox.folders].sort(
    (left, right) => compareText(left.name, right.name) || compareText(left.uuid, right.uuid),
  );
  const folder = orderedFolders.find(({ kind }) => kind === "inbox") ?? orderedFolders[0];
  return folder == null
    ? undefined
    : { externalAccountUuid: mailbox.uuid, folderUuid: folder.uuid };
}

async function readCollection<T>(
  listPage: (pageMarker?: string) => Promise<WorkspaceCollectionPage<T>>,
  isInvalidated: () => boolean,
): Promise<T[]> {
  const items: T[] = [];
  let marker: string | undefined;
  do {
    const page = await listPage(marker);
    if (isInvalidated()) return items;
    items.push(...page.items);
    marker = page.nextPageMarker ?? undefined;
  } while (marker != null);
  return items;
}

export function createMailboxes(
  owner: WorkspaceRuntimeOwner,
  getRuntimeContext: WorkspaceRuntimeContextGetter,
  signal?: AbortSignal,
  onAccessRevoked?: (revocation: MailboxAccessRevocation) => void,
  cache?: MailCache,
  isMailOpen = () => true,
) {
  const ownerKey = workspaceRuntimeOwnerKey(owner);
  const store = createStore<MailboxesSnapshot>()(
    subscribeWithSelector<MailboxesSnapshot>(() => ({
      catalog: null,
      tree: null,
      freshness: null,
      isLoading: false,
      error: null,
    })),
  );
  let pending: { isInvalidated: () => boolean; promise: Promise<void> } | null = null;
  let latestAttempt: Promise<void> | null = null;
  let catalogRevision = 0;
  const dirtyFolders = new Set<string>();
  let fullCatalogNeeded = false;
  let folderSync: Promise<void> | undefined;
  let folderChange = 0;

  function applyCatalog(
    catalog: MailCatalog | null,
    freshness: MailSnapshotFreshness | null,
    error: unknown,
    changedMailboxUuids: readonly string[] = [],
  ): void {
    const previous = store.getState().tree;
    const tree = catalog == null ? null : buildMailboxTree(catalog, previous);
    store.setState({ catalog, tree, freshness, isLoading: pending != null, error });
    if (previous == null || onAccessRevoked == null) return;
    const mailboxUuids = [...previous.mailboxes.keys()].filter(
      (id) => !tree?.mailboxes.has(id) || changedMailboxUuids.includes(id),
    );
    const folderUuids = [...previous.folders.keys()].filter((id) => !tree?.folders.has(id));
    if (mailboxUuids.length > 0 || folderUuids.length > 0) {
      onAccessRevoked({ mailboxUuids, folderUuids });
    }
  }

  async function reconcileCachedAccess(): Promise<void> {
    if (cache == null || signal?.aborted) return;
    const revision = catalogRevision;
    const current = await cache.readCatalogAccess();
    if (signal?.aborted || !cache.isCurrent()) return;
    if (current == null) {
      // Lost access metadata cannot authorize an already rendered disk snapshot.
      if (catalogRevision === revision && store.getState().freshness?.source === "disk") {
        applyCatalog(null, null, null);
        void refresh();
      }
      return;
    }
    if (current.revision <= catalogRevision) return;
    const changed = current.access
      .filter(({ revision }) => (revision ?? 0) > catalogRevision)
      .map(({ mailboxUuid }) => mailboxUuid);
    catalogRevision = current.revision;
    applyCatalog(
      current.catalog,
      current.catalog == null ? null : { source: "disk", validatedAt: current.validatedAt },
      current.catalog == null
        ? new MessengerApiError("Mail catalog access revoked", 403, null)
        : null,
      changed,
    );
  }

  signal?.addEventListener(
    "abort",
    () => {
      pending = null;
      latestAttempt = null;
      applyCatalog(null, null, null);
    },
    { once: true },
  );

  function getOwnerRuntimeContext() {
    const runtime = getRuntimeContext();
    return runtime != null && workspaceRuntimeOwnerKey(runtime) === ownerKey ? runtime : null;
  }

  function getAccess(mailboxUuid: string, folderUuid?: string): "allowed" | "unknown" | "denied" {
    const { tree, error } = store.getState();
    if (tree == null) return isCatalogForbidden(error) ? "denied" : "unknown";
    return isAvailable(tree, mailboxUuid, folderUuid) ? "allowed" : "denied";
  }

  function refresh(retryOnConflict = true): Promise<void> {
    if (pending != null && !pending.isInvalidated()) return pending.promise;
    const request = captureMailRequestContext(getOwnerRuntimeContext, signal);
    if (request == null || request.isInvalidated()) return Promise.resolve();
    const { workspaceOptions, isInvalidated } = request;

    const start = cache?.capture?.();
    let position: Awaited<NonNullable<typeof start>>;
    const load = () =>
      Promise.all([
        readCollection(
          (pageMarker) => listMailAccounts(workspaceOptions, { pageMarker }),
          isInvalidated,
        ),
        readCollection(
          (pageMarker) => listFolders(workspaceOptions, { pageMarker }),
          isInvalidated,
        ),
      ]).then(
        ([accounts, folders]) => settle({ accounts, folders }, null),
        (error: unknown) => settle(null, error),
      );
    const promise: Promise<void> =
      start == null
        ? load()
        : start.then((captured) => {
            position = captured;
            if (isInvalidated()) return settle(null, null);
            return load();
          });

    async function settle(catalog: MailCatalog | null, error: unknown): Promise<void> {
      if (pending?.promise !== promise) return;
      const validatedAt = Date.now();
      let changedMailboxUuids: readonly string[] = [];
      if (
        (catalog != null || isCatalogForbidden(error)) &&
        !isInvalidated() &&
        cache?.saveCatalog != null &&
        position != null
      ) {
        const result = await cache.saveCatalog(
          position,
          catalog,
          validatedAt,
          () => pending?.promise === promise && !isInvalidated(),
        );
        if (pending?.promise !== promise) return;
        if (typeof result === "object") {
          changedMailboxUuids = result.access
            .filter(({ revision }) => (revision ?? 0) > catalogRevision)
            .map(({ mailboxUuid }) => mailboxUuid);
          catalogRevision = Math.max(catalogRevision, result.revision);
        } else if (result === "conflict") {
          return settleConflict();
        }
      }
      if (pending?.promise !== promise) return;
      pending = null;
      if (isInvalidated()) {
        store.setState({ isLoading: false });
        return;
      }
      if (catalog == null && !isCatalogForbidden(error)) {
        store.setState({ isLoading: false, error });
        return;
      }

      applyCatalog(
        catalog,
        catalog == null ? null : { source: "network", validatedAt },
        error,
        changedMailboxUuids,
      );
    }

    async function settleConflict(): Promise<void> {
      if (!isInvalidated()) await reconcileCachedAccess();
      if (pending?.promise !== promise) return;
      pending = null;
      if (retryOnConflict && !isInvalidated()) return refresh(false);
      store.setState({ isLoading: false });
    }

    pending = { isInvalidated, promise };
    latestAttempt = promise;
    store.setState({ isLoading: true, error: null });
    if (cache != null && store.getState().catalog == null) {
      void cache.readCatalog().then((restored) => {
        const current = store.getState();
        if (
          restored == null ||
          latestAttempt !== promise ||
          isInvalidated() ||
          !cache.isCurrent() ||
          current.catalog != null ||
          isCatalogForbidden(current.error)
        )
          return;
        catalogRevision = restored.revision;
        applyCatalog(restored.catalog, { source: "disk", validatedAt: restored.validatedAt }, null);
      });
    }
    return promise;
  }

  async function changeFolder(
    mailboxUuid: string,
    folderUuid: string | undefined,
    write: (options: WorkspaceClientOptions) => Promise<void>,
    deleting = false,
  ): Promise<MailFolderCommandResult> {
    if (getAccess(mailboxUuid, folderUuid) !== "allowed") return "failed";
    if (folderUuid != null && store.getState().tree?.folders.get(folderUuid)?.kind !== "custom") {
      return "failed";
    }
    const request = captureMailRequestContext(getOwnerRuntimeContext, signal);
    if (request == null || request.isInvalidated()) return "failed";
    try {
      await write(request.workspaceOptions);
    } catch (error) {
      return !request.isInvalidated() &&
        deleting &&
        error instanceof MessengerApiError &&
        error.status === 400
        ? "notEmpty"
        : "failed";
    }
    if (!request.isInvalidated()) {
      // A refresh started before the write may still contain the old tree.
      pending = null;
      await refresh();
    }
    return "saved";
  }

  function reconcileFolders(uuids: readonly string[] | null): void {
    folderChange++;
    if (uuids == null) fullCatalogNeeded = true;
    else uuids.forEach((uuid) => dirtyFolders.add(uuid));
    if (
      !isMailOpen() ||
      folderSync != null ||
      store.getState().catalog == null ||
      getOwnerRuntimeContext() == null
    )
      return;
    folderSync = Promise.resolve()
      .then(syncFolders)
      .finally(() => {
        folderSync = undefined;
        if (fullCatalogNeeded || dirtyFolders.size > 0) reconcileFolders([]);
      });
  }

  async function syncFolders(): Promise<void> {
    if (!isMailOpen()) return;
    const request = captureMailRequestContext(getOwnerRuntimeContext, signal);
    if (request == null || request.isInvalidated()) return;
    const revision = folderChange;
    const uuids = [...dirtyFolders];
    const full =
      fullCatalogNeeded || uuids.some((uuid) => !store.getState().tree?.folders.has(uuid));
    dirtyFolders.clear();
    fullCatalogNeeded = false;
    if (full) {
      await refresh();
      return;
    }

    const position = await cache?.capture?.();
    const isCurrent = () => isMailOpen() && !request.isInvalidated() && folderChange === revision;
    if (!isCurrent()) {
      if (!request.isInvalidated()) uuids.forEach((uuid) => dirtyFolders.add(uuid));
      return;
    }
    try {
      const updates = await Promise.all(
        uuids.map((uuid) => fetchFolder(request.workspaceOptions, uuid)),
      );
      if (!isCurrent()) {
        if (!request.isInvalidated()) uuids.forEach((uuid) => dirtyFolders.add(uuid));
        return;
      }
      if (updates.some(({ uuid }, index) => uuid !== uuids[index])) return;
      const written =
        position == null
          ? undefined
          : await cache?.saveFolderCounts?.(position, updates, isCurrent);
      if (!isCurrent()) {
        if (!request.isInvalidated()) uuids.forEach((uuid) => dirtyFolders.add(uuid));
        return;
      }
      if (written === "conflict") return refresh();
      const snapshot = store.getState();
      if (snapshot.catalog == null) return;
      const counts = new Map(updates.map(({ uuid, unread_count }) => [uuid, unread_count]));
      applyCatalog(
        {
          ...snapshot.catalog,
          folders: snapshot.catalog.folders.map((folder) => {
            const count = counts.get(folder.uuid);
            return count == null ? folder : { ...folder, unread_count: count };
          }),
        },
        snapshot.freshness,
        null,
      );
    } catch (error) {
      if (
        !request.isInvalidated() &&
        error instanceof MessengerApiError &&
        (error.status === 403 || error.status === 404)
      )
        await refresh();
    }
  }

  return {
    invalidateRealtimeSnapshot(discardDisk = false) {
      pending = null;
      latestAttempt = null;
      folderChange++;
      const { freshness } = store.getState();
      if (discardDisk && freshness?.source === "disk") {
        store.setState({ catalog: null, tree: null, freshness: null, isLoading: false });
        return;
      }
      store.setState({
        freshness: freshness == null ? null : { ...freshness, validatedAt: null },
        isLoading: false,
      });
    },
    load() {
      const { catalog, freshness } = store.getState();
      if (
        catalog == null ||
        freshness?.validatedAt == null ||
        fullCatalogNeeded ||
        dirtyFolders.size > 0
      ) {
        fullCatalogNeeded = false;
        dirtyFolders.clear();
        void refresh();
      }
      return store.getState();
    },
    refresh,
    async connectAccount(settings: MailAccountConnection): Promise<MailAccountConnectResult> {
      const request = captureMailRequestContext(getOwnerRuntimeContext, signal);
      if (request == null || request.isInvalidated()) return "failed";
      let account: WorkspaceMailAccountDto;
      try {
        account = await createMailAccount(request.workspaceOptions, settings);
      } catch (error) {
        return isCatalogForbidden(error) ? "forbidden" : "failed";
      }
      if (!request.isInvalidated()) {
        // A catalog read started before the write cannot replace the acknowledged account.
        pending = null;
        const { catalog, freshness } = store.getState();
        if (catalog != null && !catalog.accounts.some(({ uuid }) => uuid === account.uuid)) {
          applyCatalog({ ...catalog, accounts: [...catalog.accounts, account] }, freshness, null);
        }
        void refresh();
      }
      return "created";
    },
    async removeAccount(
      uuid: string,
      action: MailAccountRemoval,
    ): Promise<MailAccountRemoveResult> {
      if (getAccess(uuid) !== "allowed") return "failed";
      const request = captureMailRequestContext(getOwnerRuntimeContext, signal);
      if (request == null || request.isInvalidated()) return "failed";

      try {
        await removeMailAccount(request.workspaceOptions, uuid, action);
      } catch (error) {
        return isCatalogForbidden(error) ? "forbidden" : "failed";
      }
      if (request.isInvalidated()) return "failed";

      // Discard catalog reads that started before the acknowledged removal.
      pending = null;
      latestAttempt = null;
      const { catalog, freshness } = store.getState();
      if (catalog != null) applyCatalog(omitMailbox(catalog, uuid), freshness, null);

      const position = await cache?.capture?.();
      if (request.isInvalidated()) return "failed";
      if (position != null) {
        const saved = await cache?.saveCatalog?.(
          position,
          { removedMailboxUuid: uuid },
          Date.now(),
          () => !request.isInvalidated(),
        );
        if (request.isInvalidated()) return "failed";
        if (typeof saved === "object") catalogRevision = Math.max(catalogRevision, saved.revision);
      }
      void refresh();
      return "removed";
    },
    createFolder(mailboxUuid: string, name: string) {
      return changeFolder(mailboxUuid, undefined, (options) =>
        postFolder(options, mailboxUuid, name),
      );
    },
    renameFolder(mailboxUuid: string, folderUuid: string, name: string) {
      return changeFolder(mailboxUuid, folderUuid, (options) =>
        putFolderName(options, folderUuid, name),
      );
    },
    deleteFolder(mailboxUuid: string, folderUuid: string) {
      return changeFolder(
        mailboxUuid,
        folderUuid,
        (options) => removeFolder(options, folderUuid),
        true,
      );
    },
    refreshMissingFolder(mailboxUuid: string, folderUuid: string) {
      if (
        isMailOpen() &&
        getAccess(mailboxUuid) === "allowed" &&
        !store.getState().tree?.folders.has(folderUuid)
      ) {
        return refresh();
      }
    },
    reconcileFolders,
    async applyFolderEvent(event: MailEventPosition, isCurrent: () => boolean, deleted?: string) {
      if (!isCurrent()) return;
      const position = await cache?.capture?.();
      if (!isCurrent()) return;
      const result =
        position == null
          ? undefined
          : await cache?.recordCatalogEvent?.(position, event, isCurrent, deleted);
      if (!isCurrent()) return;
      if (
        result !== "saved" &&
        (result === "conflict" || cache?.acknowledgeUnavailableRealtime?.() !== true)
      ) {
        throw new Error("Mail folder event has no durable projection");
      }
      const { catalog, freshness } = store.getState();
      if (catalog != null && deleted != null) {
        applyCatalog(
          { ...catalog, folders: catalog.folders.filter(({ uuid }) => uuid !== deleted) },
          freshness,
          null,
        );
      }
      reconcileFolders(null);
    },
    reconcileCachedAccess,
    getSnapshot: store.getState,
    subscribe(listener: (snapshot: MailboxesSnapshot, previous: MailboxesSnapshot) => void) {
      return store.subscribe(listener);
    },
    getMailbox(uuid: string) {
      return store.getState().tree?.mailboxes.get(uuid);
    },
    getDraftFolder(senderId: string): string | undefined {
      const folders = store.getState().tree?.mailboxes.get(senderId)?.folders;
      return (
        folders?.find(({ kind }) => kind === "drafts") ??
        folders?.find(({ kind }) => kind === "inbox") ??
        folders?.[0]
      )?.uuid;
    },
    getAccess,
    getFolder(uuid: string) {
      return store.getState().tree?.folders.get(uuid);
    },
    resolveDestination(
      explicit?: MailDestination | null,
      last?: MailDestination | null,
    ): MailDestinationResolution {
      if (explicit != null) {
        const access = getAccess(explicit.externalAccountUuid, explicit.folderUuid);
        return access === "allowed"
          ? { status: "available", destination: explicit }
          : { status: access === "denied" ? "unavailable" : "unknown" };
      }
      const { tree } = store.getState();
      if (tree == null) return { status: "unknown" };
      const destination =
        last != null && isAvailable(tree, last.externalAccountUuid, last.folderUuid)
          ? last
          : getDefaultDestination(tree);
      return destination == null ? { status: "empty" } : { status: "available", destination };
    },
    subscribeMailbox(uuid: string, listener: () => void) {
      return store.subscribe((state) => state.tree?.mailboxes.get(uuid), listener);
    },
    subscribeFolder(uuid: string, listener: () => void) {
      return store.subscribe((state) => state.tree?.folders.get(uuid), listener);
    },
  };
}
