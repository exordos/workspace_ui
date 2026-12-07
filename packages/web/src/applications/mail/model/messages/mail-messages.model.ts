import { createStore } from "zustand/vanilla";
import {
  workspaceRuntimeOwnerKey,
  type WorkspaceRuntimeContextGetter,
} from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceRuntimeOwner } from "~/platform/sessions/workspace-runtime.types";
import { getMessage as fetchMessage, listMessages } from "~/shared/api/mail-messages.api";
import type { WorkspaceMailMessageDto } from "~/shared/api/mail-messages.api";
import { MessengerApiError } from "~/shared/api/messenger-client";
import { isWorkspaceRecordNotFound } from "~/shared/api/workspace-client";
import type { WorkspaceCollectionPage } from "~/shared/api/workspace-client";
import { captureMailRequestContext } from "../mail-request-context.lib";
import {
  compareMailMessageRecords,
  isNewerMailRecord,
  mailMembershipChange,
  matchesMailWindow,
  projectMailMessage,
  utcMailTimestamp,
} from "./mail-message-change.lib";
import { readMailMessageText } from "./mail-message-text.lib";
import { createMailPrefetch, shouldRefreshMailFolder } from "./mail-prefetch.lib";
import { createMailSearchIntent } from "./mail-search-intent.lib";
import type {
  MailConfirmedChange,
  MailEventPosition,
  MailMessageProjection,
  MailWindowScope,
} from "./mail-message-change.lib";
import type { MailSearchIntent, MailSearchQuery } from "./mail-search-intent.lib";
import type { MailCacheReader, MailSnapshotFreshness } from "../cache/mail-cache-read.lib";
import type { MailCache, MailCacheWriter } from "../cache/mail-cache-write.lib";
import type { StoreApi } from "zustand/vanilla";

const PAGE_LIMIT = 20;
const MESSAGE_ORDER = "created_at DESC, uuid ASC";
const LOCAL_SEARCH_BATCH_SIZE = 32;

type MailFolderScope = Pick<MailWindowScope, "externalAccountUuid" | "folderUuid" | "starred">;

export type MailMessageWindowQuery = MailFolderScope & ({ folderUuid: string } | { starred: true });

export interface MailMessageRecord {
  readonly message: Readonly<WorkspaceMailMessageDto>;
  readonly createdAtKey: string;
}

interface KnownMailMessage {
  record: MailMessageRecord;
  freshness: MailSnapshotFreshness;
  eventGeneration?: string;
}

export interface MailMessageAccess {
  getAccess(mailboxUuid: string, folderUuid?: string): "allowed" | "unknown" | "denied";
  subscribe(listener: () => void): () => void;
}

export interface MailMessageDetailSnapshot {
  readonly record: MailMessageRecord | null;
  readonly freshness: MailSnapshotFreshness | null;
  readonly pending: boolean;
  readonly unavailable: boolean;
  readonly error: unknown;
}

const EMPTY_DETAIL: MailMessageDetailSnapshot = {
  record: null,
  freshness: null,
  pending: false,
  unavailable: false,
  error: null,
};
const UNAVAILABLE_DETAIL = { ...EMPTY_DETAIL, unavailable: true };

interface MailMessageDetail {
  readonly store: StoreApi<MailMessageDetailSnapshot>;
  pending?: { isInvalidated: () => boolean; promise: Promise<void> };
  stopWaiting?: () => void;
}

export interface MailMessageWindowPage {
  readonly confirmedUuids: readonly string[];
  readonly tailUuids: readonly string[];
  readonly gapBeforeUuid: string | null;
  readonly nextPageMarker: string | null;
}

type WindowOperation = "head" | "more";

export interface MailMessageWindowSnapshot {
  readonly page: MailMessageWindowPage | null;
  readonly freshness: MailSnapshotFreshness | null;
  readonly pending: WindowOperation | null;
  readonly error: { readonly operation: WindowOperation; readonly cause: unknown } | null;
}

const EMPTY_WINDOW: MailMessageWindowSnapshot = {
  page: null,
  freshness: null,
  pending: null,
  error: null,
};

export interface MailLocalSearchSnapshot {
  readonly uuids: readonly string[];
  readonly coverage: { readonly kind: "downloaded"; readonly scannedCount: number };
  readonly status: "idle" | "searching" | "ready";
}

const EMPTY_LOCAL_SEARCH: MailLocalSearchSnapshot = {
  uuids: [],
  coverage: { kind: "downloaded", scannedCount: 0 },
  status: "idle",
};

function normalizeSearchText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

function matchesLocalSearch(
  message: WorkspaceMailMessageDto,
  query: Extract<MailSearchQuery, { mode: "local" }>,
  needle: string,
): boolean {
  if (
    (query.read != null && message.read !== query.read) ||
    (query.starred != null && message.starred !== query.starred) ||
    (query.hasAttachments != null && message.attachment_urns.length > 0 !== query.hasAttachments)
  )
    return false;
  if (needle === "") return true;
  return (
    [
      message.subject,
      message.from_address,
      ...message.to_addresses,
      ...message.cc_addresses,
      ...message.bcc_addresses,
    ].some((value) => normalizeSearchText(value).includes(needle)) ||
    normalizeSearchText(readMailMessageText(message.payload.parts)).includes(needle)
  );
}

interface MailMessageWindow {
  readonly key: string;
  readonly query: MailWindowScope;
  readonly store: StoreApi<MailMessageWindowSnapshot>;
  readonly consumedPageMarkers: Set<string>;
  latestAttempt?: Promise<void>;
  markerRecovery?: "attempted" | "blocked";
  pending?: {
    operation: WindowOperation;
    isInvalidated: () => boolean;
    promise: Promise<void>;
  };
}

export { compareMailMessageRecords } from "./mail-message-change.lib";

function toMailMessageRecord(message: WorkspaceMailMessageDto): MailMessageRecord {
  return { message, createdAtKey: utcMailTimestamp(message.created_at) };
}

export function createMailMessages(
  owner: WorkspaceRuntimeOwner,
  getRuntimeContext: WorkspaceRuntimeContextGetter,
  access: MailMessageAccess,
  signal?: AbortSignal,
  cache?: MailCache,
  options?: {
    onFoldersChanged: (uuids: readonly string[] | null) => void;
    getActiveScope: () => { windowKey?: string; messageUuid?: string };
    refreshMissingFolder?: (mailboxUuid: string, folderUuid: string) => Promise<void> | undefined;
  },
) {
  const ownerKey = workspaceRuntimeOwnerKey(owner);
  const searchIntent = createMailSearchIntent(ownerKey, MESSAGE_ORDER, signal);
  const localSearch = createStore<MailLocalSearchSnapshot>(() => EMPTY_LOCAL_SEARCH);
  let localIntent: MailSearchIntent | null = null;
  let localSearchGeneration = 0;
  const records = new Map<string, KnownMailMessage>();
  const windows = new Map<string, MailMessageWindow>();
  const details = new Map<string, MailMessageDetail>();
  const mailboxRevocations = new Map<string, number>();
  const folderRevocations = new Map<string, number>();
  const messageRevocations = new Map<string, number>();
  const hardDeleted = new Set<string>();
  let revision = 0;
  let snapshotRevision = 0;

  function getOwnerRuntimeContext() {
    const runtime = getRuntimeContext();
    return runtime != null && workspaceRuntimeOwnerKey(runtime) === ownerKey ? runtime : null;
  }

  function getWindowKey(query: MailFolderScope): string {
    return JSON.stringify([
      ownerKey,
      "messages",
      query.externalAccountUuid,
      query.folderUuid ?? null,
      query.starred ?? null,
      MESSAGE_ORDER,
    ]);
  }

  function getOrCreateWindow(query: MailWindowScope, key = getWindowKey(query)): MailMessageWindow {
    const existing = windows.get(key);
    if (existing != null) return existing;
    const window = {
      key,
      query,
      store: createStore<MailMessageWindowSnapshot>(() => EMPTY_WINDOW),
      consumedPageMarkers: new Set<string>(),
    };
    windows.set(key, window);
    return window;
  }

  function getServerSearchWindow(intent: MailSearchIntent): MailMessageWindow | undefined {
    if (intent.query.mode === "server" && searchIntent.isSearchIntentCurrent(intent)) {
      return getOrCreateWindow(intent.query, intent.key);
    }
  }

  function getAccess(mailboxUuid?: string | null, folderUuid?: string) {
    return mailboxUuid == null ? "denied" : access.getAccess(mailboxUuid, folderUuid);
  }

  function getRecordAccess(message: WorkspaceMailMessageDto) {
    return getAccess(message.external_account_uuid, message.folder_uuid);
  }

  function wasRevoked(message: WorkspaceMailMessageDto, requestRevision: number): boolean {
    return (
      snapshotRevision > requestRevision ||
      hardDeleted.has(message.uuid) ||
      (messageRevocations.get(message.uuid) ?? 0) > requestRevision ||
      wasMailScopeRevoked(message, requestRevision)
    );
  }

  function wasMailScopeRevoked(
    scope: { external_account_uuid?: string | null; folder_uuid?: string },
    requestRevision: number,
  ): boolean {
    return (
      (mailboxRevocations.get(scope.external_account_uuid ?? "") ?? 0) > requestRevision ||
      (folderRevocations.get(scope.folder_uuid ?? "") ?? 0) > requestRevision
    );
  }

  function acceptMessages(messages: readonly WorkspaceMailMessageDto[]): void {
    publishRecords(messages.map(toMailMessageRecord), {
      source: "network",
      validatedAt: Date.now(),
    });
  }

  function publishRecords(
    accepted: Iterable<MailMessageRecord>,
    freshness: MailSnapshotFreshness,
    eventGeneration?: string,
  ): void {
    for (const record of accepted) {
      const uuid = record.message.uuid;
      records.set(uuid, { record, freshness, eventGeneration });
      const detail = details.get(uuid);
      if (detail?.store.getState().record != null) detail.store.setState({ record, freshness });
    }
  }

  function getOrCreateDetail(uuid: string): MailMessageDetail {
    const existing = details.get(uuid);
    if (existing != null) return existing;
    const detail = { store: createStore<MailMessageDetailSnapshot>(() => EMPTY_DETAIL) };
    details.set(uuid, detail);
    return detail;
  }

  function closeDetail(uuid: string, snapshot: MailMessageDetailSnapshot): void {
    const detail = details.get(uuid);
    if (detail == null) return;
    detail.pending = undefined;
    detail.stopWaiting?.();
    detail.store.setState(snapshot, true);
  }

  signal?.addEventListener(
    "abort",
    () => {
      records.clear();
      for (const uuid of details.keys()) closeDetail(uuid, EMPTY_DETAIL);
      for (const window of windows.values()) {
        window.pending = undefined;
        window.latestAttempt = undefined;
        window.consumedPageMarkers.clear();
        window.store.setState(EMPTY_WINDOW, true);
      }
      localIntent = null;
      hardDeleted.clear();
      localSearch.setState(EMPTY_LOCAL_SEARCH, true);
    },
    { once: true },
  );

  function forgetMessages(uuids: ReadonlySet<string>): void {
    if (uuids.size === 0) return;
    for (const uuid of uuids) {
      records.delete(uuid);
      closeDetail(uuid, UNAVAILABLE_DETAIL);
    }
    const localUuids = localSearch.getState().uuids;
    const retained = localUuids.filter((uuid) => !uuids.has(uuid));
    if (retained.length !== localUuids.length) localSearch.setState({ uuids: retained });
    for (const window of windows.values()) {
      const { page } = window.store.getState();
      if (page == null) continue;
      const confirmedUuids = page.confirmedUuids.filter((uuid) => !uuids.has(uuid));
      const tailUuids = page.tailUuids.filter((uuid) => !uuids.has(uuid));
      if (
        confirmedUuids.length === page.confirmedUuids.length &&
        tailUuids.length === page.tailUuids.length
      )
        continue;
      const gapBeforeUuid =
        page.gapBeforeUuid != null && uuids.has(page.gapBeforeUuid)
          ? (tailUuids[0] ?? null)
          : page.gapBeforeUuid;
      window.pending = undefined;
      window.store.setState({
        page: { ...page, confirmedUuids, tailUuids, gapBeforeUuid },
        pending: null,
      });
    }
  }

  function revokeAccess({
    mailboxUuids,
    folderUuids,
  }: {
    mailboxUuids: readonly string[];
    folderUuids: readonly string[];
  }): void {
    const revokedAt = ++revision;
    for (const uuid of mailboxUuids) mailboxRevocations.set(uuid, revokedAt);
    for (const uuid of folderUuids) folderRevocations.set(uuid, revokedAt);
    if (
      localIntent != null &&
      (mailboxRevocations.get(localIntent.query.externalAccountUuid) === revokedAt ||
        (localIntent.query.folderUuid != null &&
          folderRevocations.get(localIntent.query.folderUuid) === revokedAt))
    ) {
      localIntent = null;
      localSearch.setState(EMPTY_LOCAL_SEARCH, true);
    }
    for (const window of windows.values()) {
      const { externalAccountUuid, folderUuid } = window.query;
      if (
        mailboxRevocations.get(externalAccountUuid) !== revokedAt &&
        (folderUuid == null || folderRevocations.get(folderUuid) !== revokedAt)
      )
        continue;
      window.pending = undefined;
      window.latestAttempt = undefined;
      window.markerRecovery = undefined;
      window.consumedPageMarkers.clear();
      window.store.setState(EMPTY_WINDOW, true);
    }
    const removed = new Set<string>();
    for (const [
      uuid,
      {
        record: { message },
      },
    ] of records) {
      if (wasRevoked(message, revokedAt - 1)) removed.add(uuid);
    }
    forgetMessages(removed);
  }

  function updateChangedWindows(
    uuid: string,
    previous: MailMessageRecord | undefined,
    next: MailMessageRecord | undefined,
    candidate: MailMessageRecord | undefined,
    needsRecheck: boolean,
  ): void {
    const activeScope = options?.getActiveScope().windowKey;
    const intent = searchIntent.getSearchIntent();
    const active =
      activeScope == null || intent?.query.mode === "local"
        ? undefined
        : (intent?.key ?? activeScope);
    for (const window of windows.values()) {
      if (
        updateChangedWindow(window, uuid, previous, next, candidate, needsRecheck) &&
        window.key === active
      )
        void requestPage(window, "head", intent ?? undefined);
    }
  }

  function updateChangedWindow(
    window: MailMessageWindow,
    uuid: string,
    previous: MailMessageRecord | undefined,
    next: MailMessageRecord | undefined,
    candidate: MailMessageRecord | undefined,
    needsRecheck: boolean,
  ): boolean {
    const { query } = window;
    const { page, freshness } = window.store.getState();
    const affected = [previous, candidate].some(
      (record) => record != null && matchesMailWindow(record.message, query),
    );
    if (page == null) {
      if (!affected || window.pending == null) return false;
      window.latestAttempt = undefined;
      window.pending = undefined;
      window.store.setState({ pending: null });
      return true;
    }

    const existing = [page.confirmedUuids, page.tailUuids].findIndex((members) =>
      members.includes(uuid),
    );
    const last = page.confirmedUuids.at(-1);
    const boundary = last === uuid ? previous : records.get(last ?? "")?.record;
    const result = mailMembershipChange({
      uuid,
      existing: existing === 0 || existing === 1 ? existing : undefined,
      previous,
      next: next ?? candidate,
      query,
      coverage:
        freshness?.validatedAt == null
          ? null
          : {
              confirmedThrough:
                boundary == null
                  ? null
                  : { uuid: boundary.message.uuid, createdAtKey: boundary.createdAtKey },
              nextPageMarker: page.nextPageMarker,
              gapBeforeUuid: page.gapBeforeUuid,
            },
      needsRecheck,
    });
    const segment = next == null ? undefined : result.segment;
    const invalidate = result.invalidate || (needsRecheck && affected);
    if (existing === -1 && segment == null && !invalidate) return false;
    if (!invalidate && segment === existing && next?.createdAtKey === previous?.createdAtKey) {
      window.store.setState({ page: { ...page } });
      return false;
    }

    const confirmedUuids = page.confirmedUuids.filter((id) => id !== uuid);
    const tailUuids = page.tailUuids.filter((id) => id !== uuid);
    if (segment != null && next != null) {
      const members = segment === 0 ? confirmedUuids : tailUuids;
      const index = members.findIndex((id) => {
        const record = records.get(id)?.record;
        return record != null && compareMailMessageRecords(next, record) < 0;
      });
      members.splice(index === -1 ? members.length : index, 0, uuid);
    }
    window.latestAttempt = undefined;
    window.pending = undefined;
    window.store.setState({
      page: invalidate
        ? {
            confirmedUuids: [],
            tailUuids: [...confirmedUuids, ...tailUuids],
            gapBeforeUuid: confirmedUuids[0] ?? tailUuids[0] ?? null,
            nextPageMarker: null,
          }
        : { ...page, confirmedUuids, tailUuids },
      freshness: invalidate && freshness != null ? { ...freshness, validatedAt: null } : freshness,
      pending: null,
    });
    return invalidate;
  }

  async function applyConfirmedChange(
    change: MailConfirmedChange,
    isCurrent: () => boolean,
    captured: ReturnType<MailCacheWriter["capture"]> | undefined,
    requestRevision: number,
    event?: MailEventPosition,
  ): Promise<void> {
    if (!isCurrent() || signal?.aborted) return;
    const message = "message" in change ? change.message : undefined;
    if (message != null && message.project_id !== owner.projectId) return;
    const uuid = "message" in change ? change.message.uuid : change.uuid;
    const sourceFolder = "message" in change ? undefined : change.folderUuid;
    const sourceMailbox = "message" in change ? undefined : change.mailboxUuid;
    const scope = message ?? { external_account_uuid: sourceMailbox, folder_uuid: sourceFolder };
    const created = "message" in change && change.created === true;
    const incoming = message == null ? undefined : toMailMessageRecord(message);
    const position = await captured;
    const superseded = () =>
      event == null &&
      (snapshotRevision > requestRevision ||
        hardDeleted.has(uuid) ||
        wasMailScopeRevoked(scope, requestRevision) ||
        (incoming != null &&
          (messageRevocations.get(uuid) ?? 0) > requestRevision &&
          !isNewerMailRecord(incoming, records.get(uuid)?.record)));
    const canApply = () => isCurrent() && !signal?.aborted && !superseded();
    if (!canApply()) return;
    if (message?.external_account_uuid != null) {
      const reconciliation = options?.refreshMissingFolder?.(
        message.external_account_uuid,
        message.folder_uuid,
      );
      if (reconciliation != null) {
        await reconciliation;
        if (!canApply()) return;
      }
    }
    const validatedAt = Date.now();
    const saved =
      position == null
        ? undefined
        : await cache?.applyMessageChange?.(
            position,
            { uuid, record: incoming, mailboxUuid: sourceMailbox },
            validatedAt,
            canApply,
            event,
          );
    if (!canApply()) return;
    if (saved?.status === "duplicate") {
      const current = records.get(uuid)?.record;
      if ((!hardDeleted.has(uuid) && saved.deleted) || isNewerReplay(saved.record, current)) {
        publishConfirmedChange(
          uuid,
          sourceFolder,
          created,
          saved.record,
          {
            record: saved.record,
            previous: current,
            needsRecheck: false,
          },
          validatedAt,
          event,
        );
      }
      return;
    }
    if (
      event != null &&
      saved?.status !== "saved" &&
      (saved?.status === "conflict" || cache?.acknowledgeUnavailableRealtime?.() !== true)
    ) {
      throw new Error("Mail event has no durable projection");
    }
    if (saved?.status !== "conflict") {
      const current = records.get(uuid);
      const projection =
        saved?.status === "saved"
          ? saved
          : projectMailMessage(
              current?.record,
              hardDeleted.has(uuid) ? undefined : incoming,
              event != null && current?.eventGeneration === event.epochGeneration,
              event,
            );
      publishConfirmedChange(uuid, sourceFolder, created, incoming, projection, validatedAt, event);
    }
  }

  function isNewerReplay(
    record: MailMessageRecord | undefined,
    previous: MailMessageRecord | undefined,
  ): boolean {
    return (
      record != null &&
      (previous == null ||
        (utcMailTimestamp(record.message.updated_at) >=
          utcMailTimestamp(previous.message.updated_at) &&
          JSON.stringify(record) !== JSON.stringify(previous)))
    );
  }

  function publishConfirmedChange(
    uuid: string,
    folderUuid: string | undefined,
    created: boolean,
    incoming: MailMessageRecord | undefined,
    projection: MailMessageProjection,
    validatedAt: number,
    event: MailEventPosition | undefined,
  ): void {
    const { record, needsRecheck } = projection;
    const previous = records.get(uuid)?.record ?? projection.previous;
    const next =
      record != null && getRecordAccess(record.message) === "allowed" ? record : undefined;
    messageRevocations.set(uuid, ++revision);
    if (incoming == null) hardDeleted.add(uuid);
    if (next == null) {
      records.delete(uuid);
      closeDetail(uuid, UNAVAILABLE_DETAIL);
    } else {
      const freshness = {
        source: "network" as const,
        validatedAt: needsRecheck ? null : validatedAt,
      };
      publishRecords([next], freshness, needsRecheck ? undefined : event?.epochGeneration);
      if (details.has(uuid)) closeDetail(uuid, { ...EMPTY_DETAIL, record: next, freshness });
    }
    updateChangedWindows(uuid, previous, next, incoming, needsRecheck);
    if (
      localIntent != null &&
      [previous, next].some(
        (item) => item?.message.external_account_uuid === localIntent?.query.externalAccountUuid,
      )
    )
      void scanLocalSearch(localIntent);
    if (needsRecheck && options?.getActiveScope().messageUuid === uuid) {
      void requestDetail(uuid, true);
    }
    const source = previous?.message.folder_uuid ?? folderUuid;
    const destination = incoming?.message.folder_uuid;
    options?.onFoldersChanged(
      source == null && !created
        ? null
        : [...new Set([source, destination].filter((id): id is string => id != null))],
    );
  }

  function requestDetail(uuid: string, refresh = false): Promise<void> {
    const request = captureMailRequestContext(getOwnerRuntimeContext, signal);
    if (request == null || request.isInvalidated()) return Promise.resolve();
    const { workspaceOptions, isInvalidated } = request;
    const detail = getOrCreateDetail(uuid);
    if (detail.pending != null && !detail.pending.isInvalidated()) return detail.pending.promise;
    detail.pending = undefined;
    detail.stopWaiting?.();

    const cached = records.get(uuid);
    const approved =
      cached != null && getRecordAccess(cached.record.message) === "allowed" ? cached : null;
    if (
      approved?.freshness.source === "network" &&
      approved.freshness.validatedAt != null &&
      !refresh
    ) {
      detail.store.setState({ ...EMPTY_DETAIL, ...approved }, true);
      return Promise.resolve();
    }
    const requestRevision = revision;
    let writePosition: Awaited<ReturnType<MailCacheWriter["capture"]>>;
    const start = cache?.capture?.();
    const load = () => fetchMessage(workspaceOptions, uuid).then(applyMessage, handleError);
    const promise =
      start == null
        ? load()
        : start.then((position) => {
            writePosition = position;
            return isInvalidated() ? finish(EMPTY_DETAIL) : load();
          });
    const restore = approved == null ? cache?.readMessage(uuid).then(applyCached) : undefined;
    let waitingForNetwork = false;
    let networkFailure: { error: unknown } | undefined;

    function finish(snapshot: MailMessageDetailSnapshot): void {
      if (detail.pending?.promise === promise) closeDetail(uuid, snapshot);
    }

    function canApplyDetail(): boolean {
      return detail.pending?.promise === promise && !isInvalidated();
    }

    async function restoreConflictingDetail(cache: MailCache): Promise<void> {
      const current = await cache.readMessage(uuid);
      if (!canApplyDetail()) return finish(EMPTY_DETAIL);
      if (
        current == null ||
        !cache.isCurrent() ||
        getRecordAccess(current.record.message) !== "allowed" ||
        wasRevoked(current.record.message, requestRevision)
      ) {
        messageRevocations.set(uuid, ++revision);
        forgetMessages(new Set([uuid]));
        return;
      }
      publishRecords([current.record], { source: "disk", validatedAt: current.validatedAt });
      finish({ ...EMPTY_DETAIL, ...records.get(uuid) });
    }

    function waitForAccess(run: () => void, fromNetwork: boolean): void {
      if (detail.stopWaiting != null && (!fromNetwork || waitingForNetwork)) return;
      detail.stopWaiting?.();
      waitingForNetwork = fromNetwork;
      const stop = access.subscribe(run);
      const onAbort = () => finish(EMPTY_DETAIL);
      signal?.addEventListener("abort", onAbort, { once: true });
      detail.stopWaiting = () => {
        detail.stopWaiting = undefined;
        waitingForNetwork = false;
        stop();
        signal?.removeEventListener("abort", onAbort);
      };
    }

    async function applyMessage(message: WorkspaceMailMessageDto): Promise<void> {
      if (detail.pending?.promise !== promise) return;
      if (isInvalidated()) return finish(EMPTY_DETAIL);
      if (message.uuid !== uuid || message.project_id !== owner.projectId) {
        return handleError(new Error("Mail detail does not match the request"));
      }
      if (wasRevoked(message, requestRevision)) return finish(UNAVAILABLE_DETAIL);
      const permission = getRecordAccess(message);
      if (permission === "denied") return finish(UNAVAILABLE_DETAIL);
      if (permission === "unknown") {
        waitForAccess(() => void applyMessage(message), true);
        return;
      }
      detail.stopWaiting?.();
      const record = toMailMessageRecord(message);
      const validatedAt = Date.now();
      if (writePosition != null && cache?.saveMessage != null) {
        const result = await cache.saveMessage(
          writePosition,
          record,
          validatedAt,
          () =>
            canApplyDetail() &&
            getRecordAccess(message) === "allowed" &&
            !wasRevoked(message, requestRevision),
        );
        if (!canApplyDetail()) return finish(EMPTY_DETAIL);
        if (wasRevoked(message, requestRevision) || getRecordAccess(message) !== "allowed") {
          return finish(UNAVAILABLE_DETAIL);
        }
        if (result === "conflict") return restoreConflictingDetail(cache);
      }
      publishRecords([record], { source: "network", validatedAt });
      finish({ ...EMPTY_DETAIL, ...records.get(uuid) });
    }

    function applyCached(restored: Awaited<ReturnType<MailCacheReader["readMessage"]>>): void {
      if (detail.pending?.promise !== promise) return;
      if (isInvalidated()) return finish(EMPTY_DETAIL);
      if (restored != null && cache?.isCurrent() && !records.has(uuid)) {
        const { record, validatedAt } = restored;
        const { message } = record;
        if (
          message.uuid === uuid &&
          message.project_id === owner.projectId &&
          !wasRevoked(message, requestRevision)
        ) {
          const permission = getRecordAccess(message);
          if (permission === "unknown") {
            waitForAccess(() => applyCached(restored), false);
            return;
          }
          if (permission === "allowed") {
            const known: KnownMailMessage = { record, freshness: { source: "disk", validatedAt } };
            records.set(uuid, known);
            detail.store.setState(known);
          }
        }
      }
      if (networkFailure != null) finishWithError(networkFailure.error);
    }

    function finishWithError(error: unknown): void {
      const { record, freshness } = detail.store.getState();
      finish({ ...EMPTY_DETAIL, record, freshness, error });
    }

    async function handleError(error: unknown): Promise<void> {
      if (detail.pending?.promise !== promise) return;
      if (isInvalidated()) return finish(EMPTY_DETAIL);
      if (error instanceof MessengerApiError && (error.status === 403 || error.status === 404)) {
        if (writePosition != null && cache?.forgetMessage != null) {
          const result = await cache.forgetMessage(writePosition, uuid, canApplyDetail);
          if (!canApplyDetail()) return finish(EMPTY_DETAIL);
          if (result === "conflict") return restoreConflictingDetail(cache);
        }
        messageRevocations.set(uuid, ++revision);
        forgetMessages(new Set([uuid]));
        return;
      }
      if (restore != null) {
        networkFailure = { error };
        await restore;
        if (isInvalidated()) return finish(EMPTY_DETAIL);
        if (detail.stopWaiting != null) return;
      }
      finishWithError(error);
    }

    detail.pending = { promise, isInvalidated };
    detail.store.setState({ ...EMPTY_DETAIL, ...approved, pending: true }, true);
    return promise;
  }

  function mergePage(
    current: MailMessageWindowPage | null,
    incoming: ReadonlyMap<string, MailMessageRecord>,
    nextPageMarker: string | null,
    operation: WindowOperation,
  ): MailMessageWindowPage {
    const prefix = operation === "more" ? (current?.confirmedUuids ?? []) : [];
    const confirmedUuids = [...new Set([...prefix, ...incoming.keys()])];
    if (current == null || nextPageMarker == null) {
      return { confirmedUuids, tailUuids: [], gapBeforeUuid: null, nextPageMarker };
    }

    const previous =
      operation === "head" ? [...current.confirmedUuids, ...current.tailUuids] : current.tailUuids;
    const lastUuid = confirmedUuids.at(-1);
    const last =
      lastUuid == null ? undefined : (incoming.get(lastUuid) ?? records.get(lastUuid)?.record);
    // The response confirms membership through its last row. Older rows still need a check.
    const tailUuids =
      last == null
        ? previous
        : previous.filter((uuid) => {
            const record = incoming.get(uuid) ?? records.get(uuid)?.record;
            return record != null && compareMailMessageRecords(record, last) > 0;
          });
    const previousGap = current.gapBeforeUuid;
    const retainedGap = previousGap != null && tailUuids.includes(previousGap) ? previousGap : null;
    const newGap =
      operation === "head" && tailUuids.length === previous.length ? tailUuids[0] : null;
    return {
      confirmedUuids,
      tailUuids,
      gapBeforeUuid: retainedGap ?? newGap ?? null,
      nextPageMarker,
    };
  }

  function requestPage(
    window: MailMessageWindow,
    operation: WindowOperation,
    intent?: MailSearchIntent,
    recoveringMarker = false,
  ): Promise<void> {
    const { query } = window;
    if (getAccess(query.externalAccountUuid, query.folderUuid) !== "allowed")
      return Promise.resolve();
    const pending = window.pending;
    if (
      pending != null &&
      !pending.isInvalidated() &&
      (pending.operation === operation || operation === "more")
    ) {
      return pending.promise;
    }

    let { page } = window.store.getState();
    const pageMarker = operation === "more" ? page?.nextPageMarker : undefined;
    if (operation === "more" && (pageMarker == null || window.markerRecovery === "blocked")) {
      return Promise.resolve();
    }
    const request = captureMailRequestContext(getOwnerRuntimeContext, intent?.signal ?? signal);
    if (request == null || request.isInvalidated()) return Promise.resolve();
    const { workspaceOptions, isInvalidated } = request;
    const requestRevision = revision;

    const scope = { windowKey: window.key, mailboxUuid: query.externalAccountUuid, query };
    let writePosition: Awaited<ReturnType<MailCacheWriter["capture"]>>;
    const start = cache?.capture?.(scope);
    const load = () =>
      listMessages(workspaceOptions, query, {
        pageLimit: PAGE_LIMIT,
        pageMarker: pageMarker ?? undefined,
      }).then(applyPage, handleError);
    const promise =
      start == null
        ? load()
        : start.then((position) => {
            writePosition = position;
            return canApply() ? load() : finish();
          });

    function canApply(): boolean {
      // The captured page identifies the window version and its input marker.
      const current = window.store.getState().page;
      return (
        window.pending?.promise === promise &&
        !isInvalidated() &&
        getAccess(query.externalAccountUuid, query.folderUuid) === "allowed" &&
        current?.confirmedUuids === page?.confirmedUuids &&
        current?.tailUuids === page?.tailUuids
      );
    }

    function finish(result?: Partial<MailMessageWindowSnapshot>): void {
      if (window.pending?.promise !== promise) return;
      window.pending = undefined;
      window.store.setState({ pending: null, ...result });
    }

    function finishConflict(): void {
      finish({
        error: {
          operation: "head",
          cause: new Error("Mail page changed while loading"),
        },
      });
    }

    function collectPageRecords(
      uuids: readonly string[],
      incoming: ReadonlyMap<string, MailMessageRecord>,
    ): MailMessageRecord[] {
      return uuids.flatMap((uuid) => incoming.get(uuid) ?? records.get(uuid)?.record ?? []);
    }

    async function applyPage(
      response: WorkspaceCollectionPage<WorkspaceMailMessageDto>,
    ): Promise<void> {
      if (!canApply()) return finish();
      const { nextPageMarker } = response;
      if (
        pageMarker != null &&
        nextPageMarker != null &&
        (nextPageMarker === pageMarker || window.consumedPageMarkers.has(nextPageMarker))
      ) {
        window.markerRecovery = "blocked";
        return finish({
          error: { operation, cause: new Error("Mail page marker did not advance") },
        });
      }
      if (!recoveringMarker) window.markerRecovery = undefined;
      // A network response has arrived. An older restore must not replace the input to the write.
      window.latestAttempt = undefined;
      const incoming = new Map<string, MailMessageRecord>();
      for (const message of response.items) {
        if (wasRevoked(message, requestRevision)) return finishConflict();
        if (getRecordAccess(message) === "allowed") {
          incoming.set(message.uuid, toMailMessageRecord(message));
        }
      }
      const merged = mergePage(page, incoming, nextPageMarker, operation);
      const validatedAt = Date.now();
      if (writePosition != null && cache?.savePage != null) {
        const result = await cache.savePage(
          writePosition,
          scope,
          {
            confirmed: collectPageRecords(merged.confirmedUuids, incoming),
            tail: collectPageRecords(merged.tailUuids, incoming),
            incoming: new Set(incoming.keys()),
            pageMarker,
            nextPageMarker: merged.nextPageMarker,
            gapBeforeUuid: merged.gapBeforeUuid,
          },
          validatedAt,
          canApply,
        );
        if (!canApply()) return finish();
        if (result === "conflict") {
          const current = await cache.readWindow(scope.windowKey, scope.mailboxUuid);
          if (!canApply()) return finish();
          restoreWindow(current, true);
          return finishConflict();
        }
      }
      if (pageMarker == null || nextPageMarker == null) window.consumedPageMarkers.clear();
      else window.consumedPageMarkers.add(pageMarker);
      publishRecords(incoming.values(), { source: "network", validatedAt });
      finish({ page: merged, freshness: { source: "network", validatedAt } });
    }

    function handleError(cause: unknown): void | Promise<void> {
      if (!canApply()) return finish();
      if (cause instanceof MessengerApiError && cause.status === 403) {
        window.latestAttempt = undefined;
        window.consumedPageMarkers.clear();
        return finish({ page: null, freshness: null, error: { operation, cause } });
      }
      const missingMarker = pageMarker != null && isWorkspaceRecordNotFound(cause);
      if (missingMarker && window.markerRecovery == null) {
        window.markerRecovery = "attempted";
        return requestPage(window, "head", intent, true).finally(() => finish());
      }
      if (missingMarker || recoveringMarker) window.markerRecovery = "blocked";
      finish({ error: { operation, cause } });
    }

    function restoreWindow(
      restored: Awaited<ReturnType<MailCacheReader["readWindow"]>>,
      replace = false,
    ): void {
      const current = cache?.isCurrent() ? restored : undefined;
      const allowed = (current?.members ?? []).filter(({ record }) => {
        const { message } = replace ? record : (records.get(record.message.uuid)?.record ?? record);
        return (
          message.project_id === owner.projectId &&
          !wasRevoked(message, requestRevision) &&
          getRecordAccess(message) === "allowed"
        );
      });
      const members = allowed.filter(({ record }) => {
        const { message } = replace ? record : (records.get(record.message.uuid)?.record ?? record);
        return matchesMailWindow(message, query);
      });
      const coverage = members.length === current?.members.length ? current.coverage : null;
      const freshness: MailSnapshotFreshness = {
        source: "disk",
        validatedAt: coverage == null ? null : (current?.validatedAt ?? null),
      };
      if (replace)
        publishRecords(
          allowed.map(({ record }) => record),
          freshness,
        );
      if (coverage == null && members.length === 0) {
        if (replace) {
          window.consumedPageMarkers.clear();
          page = null;
          window.store.setState({ page, freshness: null });
        }
        return;
      }
      const confirmedUuids: string[] = [];
      const tailUuids: string[] = [];
      for (const { record, segment } of members) {
        const uuid = record.message.uuid;
        if (!records.has(uuid)) publishRecords([record], freshness);
        (coverage != null && segment === 0 ? confirmedUuids : tailUuids).push(uuid);
      }
      page = {
        confirmedUuids,
        tailUuids,
        gapBeforeUuid: coverage == null ? (tailUuids[0] ?? null) : coverage.gapBeforeUuid,
        nextPageMarker: coverage?.nextPageMarker ?? null,
      };
      window.consumedPageMarkers.clear();
      window.store.setState({ page, freshness });
    }

    window.pending = { operation, promise, isInvalidated };
    window.latestAttempt = promise;
    window.store.setState({ pending: operation, error: null });
    if (operation === "head" && page == null && cache != null) {
      void cache.readWindow(scope.windowKey, scope.mailboxUuid).then((restored) => {
        if (
          window.latestAttempt !== promise ||
          isInvalidated() ||
          getAccess(query.externalAccountUuid, query.folderUuid) !== "allowed" ||
          window.store.getState().page != null
        )
          return;
        restoreWindow(restored);
      });
    }
    return promise;
  }

  function canRefreshWindow(query: MailWindowScope, window?: MailMessageWindow): boolean {
    const pending = window?.pending;
    return (
      (pending == null || pending.isInvalidated()) &&
      getAccess(query.externalAccountUuid, query.folderUuid) === "allowed" &&
      shouldRefreshMailFolder(window?.store.getState() ?? EMPTY_WINDOW)
    );
  }

  function refreshFolder(query: MailMessageWindowQuery): Promise<void> {
    return requestPage(getOrCreateWindow(query), "head");
  }

  function retryWindow(window: MailMessageWindow, intent?: MailSearchIntent): Promise<void> {
    const { error } = window.store.getState();
    if (error == null) return Promise.resolve();
    return requestPage(
      window,
      window.markerRecovery === "blocked" ? "head" : error.operation,
      intent,
    );
  }

  function canReadLocalSearch(intent: MailSearchIntent): boolean {
    return (
      intent.query.mode === "local" &&
      searchIntent.isSearchIntentCurrent(intent) &&
      getOwnerRuntimeContext() != null &&
      getAccess(intent.query.externalAccountUuid, intent.query.folderUuid) === "allowed"
    );
  }

  function getLocalSearchSnapshot(intent: MailSearchIntent): MailLocalSearchSnapshot {
    return intent === localIntent && canReadLocalSearch(intent)
      ? localSearch.getState()
      : EMPTY_LOCAL_SEARCH;
  }

  async function scanLocalSearch(intent: MailSearchIntent): Promise<void> {
    if (intent.query.mode !== "local" || !canReadLocalSearch(intent)) return;
    const query = intent.query;
    const request = captureMailRequestContext(getOwnerRuntimeContext, intent.signal);
    if (request == null || request.isInvalidated()) return;

    const scanGeneration = ++localSearchGeneration;
    const requestRevision = revision;
    const needle = normalizeSearchText(query.text);
    const canApply = () =>
      localIntent === intent &&
      localSearchGeneration === scanGeneration &&
      !request.isInvalidated() &&
      getAccess(query.externalAccountUuid, query.folderUuid) === "allowed";
    const inScope = (message: WorkspaceMailMessageDto) =>
      message.project_id === owner.projectId &&
      message.external_account_uuid === query.externalAccountUuid &&
      (query.folderUuid == null || message.folder_uuid === query.folderUuid) &&
      !wasRevoked(message, requestRevision) &&
      getRecordAccess(message) === "allowed";
    const scanned = new Set<string>();
    const matches = new Map<string, KnownMailMessage>();

    function inspect(candidate: KnownMailMessage): void {
      const { message } = candidate.record;
      if (inScope(message)) {
        scanned.add(message.uuid);
        if (matchesLocalSearch(message, query, needle)) {
          matches.set(message.uuid, candidate);
          return;
        }
      }
      matches.delete(message.uuid);
    }

    function collectResults(): string[] {
      const results: MailMessageRecord[] = [];
      const canUseDisk = cache?.isCurrent() === true;
      for (const [uuid, match] of matches) {
        const current = records.get(uuid);
        const { record } = current ?? match;
        if (!inScope(record.message)) continue;
        if (current == null) {
          if (!canUseDisk) continue;
          publishRecords([record], match.freshness);
        } else if (current !== match && !matchesLocalSearch(record.message, query, needle)) {
          continue;
        }
        results.push(record);
      }
      results.sort(compareMailMessageRecords);
      return results.map(({ message }) => message.uuid);
    }

    localIntent = intent;
    localSearch.setState({ ...EMPTY_LOCAL_SEARCH, status: "searching" }, true);
    const diskRead = await cache?.scanMessages(
      query.externalAccountUuid,
      canApply,
      (record, validatedAt) => {
        if (!records.has(record.message.uuid)) {
          inspect({ record, freshness: { source: "disk", validatedAt } });
        }
      },
    );
    if (diskRead !== true) {
      scanned.clear();
      matches.clear();
    }

    let visited = 0;
    for (const candidate of records.values()) {
      if (visited % LOCAL_SEARCH_BATCH_SIZE === 0 && !canApply()) break;
      inspect(candidate);
      if (++visited % LOCAL_SEARCH_BATCH_SIZE === 0) {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 0);
        });
      }
    }

    if (!canApply()) {
      if (localIntent === intent && localSearchGeneration === scanGeneration)
        localSearch.setState(EMPTY_LOCAL_SEARCH, true);
      return;
    }
    const uuids = collectResults();
    if (!canApply()) return;
    localSearch.setState({
      uuids,
      coverage: { kind: "downloaded", scannedCount: scanned.size },
      status: "ready",
    });
  }

  const { warmVisible } = createMailPrefetch({
    getWindowKey,
    canSchedule: () => signal?.aborted !== true && getOwnerRuntimeContext() != null,
    shouldWarm: (query) => canRefreshWindow(query, windows.get(getWindowKey(query))),
    refreshFolder,
  });

  function invalidateRealtimeSnapshot(discardDisk = false): void {
    snapshotRevision = ++revision;
    localSearchGeneration++;
    warmVisible([]);
    for (const [uuid, known] of records) {
      if (discardDisk && known.freshness.source === "disk") records.delete(uuid);
      else records.set(uuid, { ...known, freshness: { ...known.freshness, validatedAt: null } });
    }
    if (discardDisk) localSearch.setState(EMPTY_LOCAL_SEARCH, true);
    for (const [uuid, detail] of details) {
      const current = detail.store.getState();
      const known = records.get(uuid);
      closeDetail(uuid, {
        ...current,
        record: discardDisk && known == null ? null : current.record,
        freshness: known?.freshness ?? null,
        pending: false,
      });
    }
    for (const window of windows.values()) {
      const { page, freshness } = window.store.getState();
      const tailUuids = (page == null ? [] : [...page.confirmedUuids, ...page.tailUuids]).filter(
        (uuid) => !discardDisk || records.has(uuid),
      );
      window.pending = undefined;
      window.latestAttempt = undefined;
      window.markerRecovery = undefined;
      window.consumedPageMarkers.clear();
      window.store.setState({
        page:
          page == null
            ? null
            : {
                confirmedUuids: [],
                tailUuids,
                gapBeforeUuid: tailUuids[0] ?? null,
                nextPageMarker: null,
              },
        freshness: freshness == null ? null : { ...freshness, validatedAt: null },
        pending: null,
      });
    }
  }

  return {
    ...searchIntent,
    localSearch: {
      open(intent: MailSearchIntent): MailLocalSearchSnapshot {
        if (getLocalSearchSnapshot(intent).status === "idle") void scanLocalSearch(intent);
        return getLocalSearchSnapshot(intent);
      },
      getSnapshot: getLocalSearchSnapshot,
      subscribe(intent: MailSearchIntent, listener: () => void): () => void {
        return searchIntent.isSearchIntentCurrent(intent)
          ? localSearch.subscribe(listener)
          : () => {};
      },
    },
    serverSearch: {
      open(intent: MailSearchIntent): MailMessageWindowSnapshot {
        const window = getServerSearchWindow(intent);
        if (window == null) return EMPTY_WINDOW;
        if (canRefreshWindow(window.query, window)) void requestPage(window, "head", intent);
        return window.store.getState();
      },
      getSnapshot(intent: MailSearchIntent): MailMessageWindowSnapshot {
        return getServerSearchWindow(intent)?.store.getState() ?? EMPTY_WINDOW;
      },
      subscribe(intent: MailSearchIntent, listener: () => void): () => void {
        return getServerSearchWindow(intent)?.store.subscribe(listener) ?? (() => {});
      },
      loadMore(intent: MailSearchIntent): Promise<void> {
        const window = getServerSearchWindow(intent);
        return window == null ? Promise.resolve() : requestPage(window, "more", intent);
      },
      retry(intent: MailSearchIntent): Promise<void> {
        const window = getServerSearchWindow(intent);
        return window == null ? Promise.resolve() : retryWindow(window, intent);
      },
    },
    ownerKey,
    getWindowKey,
    acceptMessages,
    revokeAccess,
    warmVisible,
    invalidateRealtimeSnapshot,

    async refreshOpenRealtimeSnapshot({
      windowKey,
      messageUuid,
    }: {
      windowKey?: string;
      messageUuid?: string;
    }) {
      const window = windowKey == null ? undefined : windows.get(windowKey);
      const intent = searchIntent.getSearchIntent();
      let searchRefresh: Promise<void> | undefined;
      if (intent?.query.mode === "local") searchRefresh = scanLocalSearch(intent);
      else if (intent != null) {
        const searchWindow = getServerSearchWindow(intent);
        if (searchWindow != null) searchRefresh = requestPage(searchWindow, "head", intent);
      }
      await Promise.all([
        window == null ? undefined : requestPage(window, "head"),
        messageUuid == null ? undefined : requestDetail(messageUuid, true),
        searchRefresh,
      ]);
    },

    applyMailMessageEvent(
      change: MailConfirmedChange,
      position: MailEventPosition,
      isCurrent: () => boolean,
    ) {
      return applyConfirmedChange(change, isCurrent, cache?.capture?.(), revision, position);
    },

    captureConfirmedMutation() {
      const request = captureMailRequestContext(getOwnerRuntimeContext, signal);
      if (request == null || request.isInvalidated()) return null;
      const captured = cache?.capture?.();
      const requestRevision = revision;
      return (change: MailConfirmedChange) =>
        applyConfirmedChange(change, () => !request.isInvalidated(), captured, requestRevision);
    },

    openMessage(uuid: string): Promise<void> {
      return requestDetail(uuid);
    },

    refreshMessage(uuid: string): Promise<void> {
      return requestDetail(uuid, true);
    },

    getMessageDetail(uuid: string): MailMessageDetailSnapshot {
      if (signal?.aborted || getOwnerRuntimeContext() == null) return EMPTY_DETAIL;
      return details.get(uuid)?.store.getState() ?? EMPTY_DETAIL;
    },

    subscribeMessage(uuid: string, listener: () => void): () => void {
      return getOrCreateDetail(uuid).store.subscribe(listener);
    },

    getMessage(uuid: string): MailMessageRecord | undefined {
      return records.get(uuid)?.record;
    },

    getWindowSnapshot(query: MailMessageWindowQuery): MailMessageWindowSnapshot {
      return windows.get(getWindowKey(query))?.store.getState() ?? EMPTY_WINDOW;
    },

    subscribeWindow(query: MailMessageWindowQuery, listener: () => void): () => void {
      return getOrCreateWindow(query).store.subscribe(listener);
    },

    openFolder(query: MailMessageWindowQuery): MailMessageWindowSnapshot {
      const window = getOrCreateWindow(query);
      if (canRefreshWindow(query, window)) void refreshFolder(query);
      return window.store.getState();
    },

    refreshFolder,

    loadMore(query: MailMessageWindowQuery): Promise<void> {
      return requestPage(getOrCreateWindow(query), "more");
    },

    retry(query: MailMessageWindowQuery): Promise<void> {
      return retryWindow(getOrCreateWindow(query));
    },
  };
}
