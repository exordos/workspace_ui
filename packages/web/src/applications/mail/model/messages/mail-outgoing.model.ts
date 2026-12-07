import { createStore } from "zustand/vanilla";
import type { WorkspaceRuntimeContextGetter } from "~/platform/sessions/workspace-runtime.lib";
import { getDraft, sendDraft as invokeDraftSend } from "~/shared/api/mail-drafts.api";
import { getMessage, listOutgoingMessages } from "~/shared/api/mail-messages.api";
import type { WorkspaceMailMessageDto } from "~/shared/api/mail-resource.types";
import { MessengerApiError } from "~/shared/api/messenger-client";
import { isWorkspaceRecordNotFound } from "~/shared/api/workspace-client";
import { visitWorkspacePages } from "~/shared/api/workspace-pagination.lib";
import { isWorkspaceUuid } from "~/shared/lib/workspace-reference-urn.lib";
import { captureMailRequestContext } from "../mail-request-context.lib";
import { utcMailTimestamp } from "./mail-message-change.lib";
import type { createMailMessages } from "./mail-messages.model";
import type { createMailDrafts } from "../drafts/mail-drafts.model";

export interface MailOutgoingAttempt {
  readonly draftUuid: string;
  readonly revision: number;
  readonly mailboxUuid: string;
  readonly serverUuid: string;
  readonly status: "prepared" | "checking" | "retryable" | "queued" | "sent" | "failed";
  readonly subject?: string;
  readonly sentAt?: string;
}

export interface MailOutboxItem {
  readonly serverUuid: string;
  readonly mailboxUuid: string;
  readonly status: Exclude<MailOutgoingAttempt["status"], "sent">;
  readonly subject?: string;
  readonly updatedAt?: string;
}

export function needsMailOutboxAttention(item: Pick<MailOutboxItem, "status">): boolean {
  return item.status === "retryable" || item.status === "failed";
}

type OutboxLoadState = "idle" | "loading" | "ready" | "error";
type ServerOutboxItem = MailOutboxItem & { status: "queued" | "failed"; updatedAt: string };
type OutgoingRequest = NonNullable<ReturnType<typeof captureMailRequestContext>>;
const EMPTY_OUTBOX: readonly MailOutboxItem[] = [];
const OUTBOX_PAGE_LIMIT = 100;
const OUTBOX_REFRESH_INTERVAL_MS = 60_000;
const RESPONSE_TIMEOUT_MS = 30_000;

interface OutgoingOptions {
  ownerKey: string;
  loginId: string;
  projectId: string;
  getRuntimeContext: WorkspaceRuntimeContextGetter;
  signal: AbortSignal;
  isMailboxAvailable: (mailboxUuid: string) => boolean;
  drafts: Pick<
    ReturnType<typeof createMailDrafts>,
    "snapshot" | "prepareSend" | "confirmSent" | "matchesSavedRevision" | "copyFailedMessage"
  >;
  captureConfirmedMutation: ReturnType<typeof createMailMessages>["captureConfirmedMutation"];
}

function isTerminal(status: MailOutgoingAttempt["status"]): boolean {
  return status === "sent" || status === "failed";
}

function isAccepted(
  status: MailOutgoingAttempt["status"] | WorkspaceMailMessageDto["delivery_status"],
): status is "queued" | "sent" | "failed" {
  return status === "queued" || status === "sent" || status === "failed";
}

function toServerOutboxItem(message: WorkspaceMailMessageDto): ServerOutboxItem | undefined {
  const { delivery_status: status, external_account_uuid: mailboxUuid } = message;
  if (mailboxUuid == null || (status !== "queued" && status !== "failed")) return;
  return {
    serverUuid: message.uuid,
    mailboxUuid,
    status,
    subject: message.subject,
    updatedAt: message.updated_at,
  };
}

function isSameOutboxItem(left: MailOutboxItem | undefined, right: MailOutboxItem): boolean {
  return (
    left?.serverUuid === right.serverUuid &&
    left.mailboxUuid === right.mailboxUuid &&
    left.status === right.status &&
    left.subject === right.subject &&
    left.updatedAt === right.updatedAt
  );
}

function compareOutboxItems(left: MailOutboxItem, right: MailOutboxItem): number {
  const leftTime = left.updatedAt == null ? "" : utcMailTimestamp(left.updatedAt);
  const rightTime = right.updatedAt == null ? "" : utcMailTimestamp(right.updatedAt);
  if (leftTime !== rightTime) return leftTime > rightTime ? -1 : 1;
  return left.serverUuid.localeCompare(right.serverUuid);
}

function storagePrefix(ownerKey: string, loginId: string): string {
  return `workspace-mail-outgoing-v1:${JSON.stringify([ownerKey, loginId])}:`;
}

function storedKeys(storage: Storage, prefix: string): string[] {
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (key?.startsWith(prefix)) keys.push(key);
  }
  return keys;
}

function readAttempt(raw: string | null, serverUuid: string): MailOutgoingAttempt | undefined {
  if (raw == null || !isWorkspaceUuid(serverUuid)) return;
  try {
    const value: unknown = JSON.parse(raw);
    if (
      value != null &&
      typeof value === "object" &&
      "serverUuid" in value &&
      value.serverUuid === serverUuid &&
      "draftUuid" in value &&
      isWorkspaceUuid(value.draftUuid) &&
      "mailboxUuid" in value &&
      isWorkspaceUuid(value.mailboxUuid) &&
      "revision" in value &&
      typeof value.revision === "number" &&
      Number.isSafeInteger(value.revision) &&
      value.revision >= 0 &&
      "status" in value &&
      (value.status === "prepared" ||
        value.status === "queued" ||
        value.status === "sent" ||
        value.status === "failed")
    ) {
      return {
        draftUuid: value.draftUuid,
        revision: value.revision,
        mailboxUuid: value.mailboxUuid,
        serverUuid,
        status: value.status === "prepared" ? "checking" : value.status,
        subject:
          "subject" in value && typeof value.subject === "string" ? value.subject : undefined,
        sentAt:
          "sentAt" in value &&
          typeof value.sentAt === "string" &&
          Number.isFinite(Date.parse(value.sentAt))
            ? value.sentAt
            : undefined,
      };
    }
  } catch {
    // A damaged record is unavailable.
  }
}

function readAttempts(prefix: string): ReadonlyMap<string, MailOutgoingAttempt> {
  const attempts = new Map<string, MailOutgoingAttempt>();
  try {
    const storage = window.localStorage;
    for (const key of storedKeys(storage, prefix)) {
      const attempt = readAttempt(storage.getItem(key), key.slice(prefix.length));
      if (attempt != null) attempts.set(attempt.serverUuid, attempt);
    }
  } catch {
    // Storage can be unavailable until the next runtime.
  }
  return attempts;
}

function readStoredAttempt(prefix: string, serverUuid: string): MailOutgoingAttempt | undefined {
  try {
    return readAttempt(window.localStorage.getItem(prefix + serverUuid), serverUuid);
  } catch {
    // Storage can be unavailable to this window.
  }
}

export function cleanupMailOutgoingLogin(ownerKey: string, loginId: string): void {
  try {
    const storage = window.localStorage;
    for (const key of storedKeys(storage, storagePrefix(ownerKey, loginId))) {
      storage.removeItem(key);
    }
  } catch {
    // Storage can be unavailable to this window.
  }
}

export function createMailOutgoing({
  ownerKey,
  loginId,
  projectId,
  getRuntimeContext,
  signal,
  isMailboxAvailable,
  drafts,
  captureConfirmedMutation,
}: OutgoingOptions) {
  const prefix = storagePrefix(ownerKey, loginId);
  const changes = createStore(() => 0);
  let attempts = readAttempts(prefix);
  let serverOutbox: ReadonlyMap<string, ServerOutboxItem> = new Map();
  let hasOutboxSnapshot = false;
  let outboxLoadState: OutboxLoadState = "idle";
  let lastOutboxRequestAt: number | undefined;
  let pendingOutbox:
    | {
        promise: Promise<void>;
        isInvalidated: () => boolean;
        changes: Map<string, ServerOutboxItem | undefined>;
      }
    | undefined;
  let previousOutboxInputs:
    { attempts: typeof attempts; server: typeof serverOutbox; hasSnapshot: boolean } | undefined;
  let outbox: readonly MailOutboxItem[] = EMPTY_OUTBOX;
  const preparing = new Map<
    string,
    {
      revision: number;
      result: Promise<MailOutgoingAttempt | undefined>;
      isInvalidated: () => boolean;
    }
  >();
  const checks = new Map<string, () => boolean>();
  const notify = () => changes.setState((version) => version + 1);
  const capture = () => {
    const request = captureMailRequestContext(getRuntimeContext, signal);
    if (request?.loginId === loginId && !request.isInvalidated()) return request;
  };
  const withDeadline = (request: OutgoingRequest) => ({
    ...request.workspaceOptions,
    signal: AbortSignal.any([signal, AbortSignal.timeout(RESPONSE_TIMEOUT_MS)]),
  });

  function getOutbox(): readonly MailOutboxItem[] {
    if (signal.aborted || getRuntimeContext() == null) return EMPTY_OUTBOX;
    if (
      previousOutboxInputs?.attempts === attempts &&
      previousOutboxInputs.server === serverOutbox &&
      previousOutboxInputs.hasSnapshot === hasOutboxSnapshot
    ) {
      return outbox;
    }
    previousOutboxInputs = { attempts, server: serverOutbox, hasSnapshot: hasOutboxSnapshot };
    const items = new Map<string, MailOutboxItem>(serverOutbox);
    for (const [uuid, { serverUuid, mailboxUuid, status, subject }] of attempts) {
      const server = items.get(uuid);
      if (status === "sent") items.delete(uuid);
      else if (
        (server == null && (!hasOutboxSnapshot || !isAccepted(status))) ||
        (server?.status === "queued" && status === "failed")
      ) {
        items.set(uuid, { serverUuid, mailboxUuid, status, subject });
      }
    }
    const sorted = [...items.values()].sort(compareOutboxItems);
    if (
      sorted.length !== outbox.length ||
      sorted.some((item, index) => !isSameOutboxItem(outbox[index], item))
    ) {
      outbox = sorted;
    }
    return outbox;
  }

  function reflectOutboxItem(uuid: string, item: ServerOutboxItem | undefined): boolean {
    pendingOutbox?.changes.set(uuid, item);
    const previous = serverOutbox.get(uuid);
    if (item == null ? previous == null : isSameOutboxItem(previous, item)) return false;
    const next = new Map(serverOutbox);
    if (item == null) next.delete(uuid);
    else next.set(uuid, item);
    serverOutbox = next;
    return true;
  }

  function reflectOutboxMessage(message: WorkspaceMailMessageDto): boolean {
    const previous = serverOutbox.get(message.uuid);
    if (
      previous != null &&
      (utcMailTimestamp(previous.updatedAt) > utcMailTimestamp(message.updated_at) ||
        (previous.status === "failed" && message.delivery_status === "queued"))
    )
      return false;
    return reflectOutboxItem(message.uuid, toServerOutboxItem(message));
  }

  function refreshOutbox(): Promise<void> {
    if (pendingOutbox?.isInvalidated() === false) return pendingOutbox.promise;
    const request = capture();
    if (request == null) return Promise.resolve();
    lastOutboxRequestAt = Date.now();
    const updates = new Map<string, ServerOutboxItem | undefined>();
    const promise = load(request).then(
      (items) => {
        if (items == null || request.isInvalidated() || pendingOutbox?.promise !== promise) return;
        // Events that arrive during pagination supersede the collection response.
        for (const [uuid, item] of updates) {
          const listed = items.get(uuid);
          if (item == null) items.delete(uuid);
          else if (
            listed == null ||
            utcMailTimestamp(listed.updatedAt) <= utcMailTimestamp(item.updatedAt)
          ) {
            items.set(uuid, item);
          }
        }
        serverOutbox = items;
        hasOutboxSnapshot = true;
        finish("ready");
      },
      (error: unknown) => {
        if (request.isInvalidated() || pendingOutbox?.promise !== promise) return;
        if (error instanceof MessengerApiError && (error.status === 401 || error.status === 403)) {
          serverOutbox = new Map();
          hasOutboxSnapshot = true;
        }
        finish("error");
      },
    );
    pendingOutbox = { promise, isInvalidated: request.isInvalidated, changes: updates };
    outboxLoadState = "loading";
    notify();
    return promise;

    async function load(request: OutgoingRequest) {
      const items = new Map<string, ServerOutboxItem>();
      const completed = await visitWorkspacePages(
        (pageMarker) =>
          listOutgoingMessages(withDeadline(request), {
            pageLimit: OUTBOX_PAGE_LIMIT,
            pageMarker,
          }),
        request.isInvalidated,
        (page) => {
          for (const message of page) {
            if (message.project_id !== projectId || message.draft) continue;
            const item = toServerOutboxItem(message);
            if (item != null && !items.has(item.serverUuid)) items.set(item.serverUuid, item);
          }
        },
      );
      return completed ? items : undefined;
    }

    function finish(state: OutboxLoadState) {
      pendingOutbox = undefined;
      outboxLoadState = state;
      notify();
    }
  }

  function setAttempt(attempt: MailOutgoingAttempt): void {
    attempts = new Map(attempts).set(attempt.serverUuid, attempt);
    notify();
  }

  function storeAttempt(attempt: MailOutgoingAttempt): void {
    window.localStorage.setItem(prefix + attempt.serverUuid, JSON.stringify(attempt));
    setAttempt(attempt);
  }

  function getPendingAttempt(uuid: string): MailOutgoingAttempt | undefined {
    for (const attempt of attempts.values()) {
      if (attempt.draftUuid === uuid && !isAccepted(attempt.status)) return attempt;
    }
  }

  function observeMessage(message: WorkspaceMailMessageDto, isCurrent: () => boolean): boolean {
    const status = message.delivery_status;
    if (!isCurrent() || message.project_id !== projectId || message.draft || !isAccepted(status))
      return false;
    const local = attempts.get(message.uuid);
    const stored = readStoredAttempt(prefix, message.uuid);
    const attempt = stored != null && (local == null || isTerminal(stored.status)) ? stored : local;
    if (attempt == null || attempt.mailboxUuid !== message.external_account_uuid) {
      if (reflectOutboxMessage(message)) notify();
      return false;
    }
    const sentAt = status === "sent" ? (message.sent_at ?? undefined) : undefined;
    if (isTerminal(attempt.status) && attempt.status !== status) {
      if (attempt.status !== local?.status) setAttempt(attempt);
    } else {
      const changed = reflectOutboxMessage(message);
      if (
        attempt.status !== status ||
        attempt.subject !== message.subject ||
        attempt.sentAt !== sentAt
      ) {
        storeAttempt({ ...attempt, status, subject: message.subject, sentAt });
      } else if (local?.status !== attempt.status) {
        setAttempt(attempt);
      } else if (changed) notify();
    }
    drafts.confirmSent(attempt.draftUuid, attempt.revision, message);
    return true;
  }

  async function submit(attempt: MailOutgoingAttempt, request: OutgoingRequest): Promise<boolean> {
    const apply = captureConfirmedMutation();
    if (request.isInvalidated()) return true;
    let message: WorkspaceMailMessageDto;
    try {
      message = await invokeDraftSend(withDeadline(request), attempt.serverUuid);
    } catch (error) {
      const current = attempts.get(attempt.serverUuid);
      if (request.isInvalidated() || (current != null && isAccepted(current.status))) return true;
      if (error instanceof MessengerApiError && error.status === 400) {
        window.localStorage.removeItem(prefix + attempt.serverUuid);
        const next = new Map(attempts);
        next.delete(attempt.serverUuid);
        attempts = next;
        notify();
        throw error;
      }
      return false;
    }
    if (request.isInvalidated()) return true;
    if (
      message.uuid !== attempt.serverUuid ||
      !observeMessage(message, () => !request.isInvalidated())
    )
      return false;
    await apply?.({ message, created: true });
    return true;
  }

  async function checkAttempt(
    attempt: MailOutgoingAttempt,
    request: OutgoingRequest,
    isCurrent: () => boolean,
  ): Promise<boolean> {
    const { serverUuid, draftUuid, revision } = attempt;
    const apply = captureConfirmedMutation();
    try {
      const message = await getMessage(withDeadline(request), serverUuid);
      if (message.uuid === serverUuid && observeMessage(message, isCurrent))
        await apply?.({ message, created: true });
    } catch (error) {
      if (isAccepted(attempt.status) || !isWorkspaceRecordNotFound(error) || !isCurrent())
        return false;
      try {
        const draft = await getDraft(withDeadline(request), serverUuid);
        return (
          isCurrent() &&
          draft.uuid === serverUuid &&
          draft.project_id === projectId &&
          draft.external_account_uuid === attempt.mailboxUuid &&
          drafts.matchesSavedRevision(draftUuid, revision, draft)
        );
      } catch {
        // Check again when this mailbox becomes reachable.
      }
    }
    return false;
  }

  async function recover(
    attempt: MailOutgoingAttempt,
    request: OutgoingRequest,
    retry = false,
  ): Promise<void> {
    const { serverUuid } = attempt;
    if (checks.get(serverUuid)?.() === false) return;
    const invalidated = request.isInvalidated;
    const status = isAccepted(attempt.status) ? attempt.status : "checking";
    const isCurrent = () => !invalidated() && attempts.get(serverUuid)?.status === status;
    checks.set(serverUuid, invalidated);
    if (attempt.status !== status) setAttempt({ ...attempt, status });
    try {
      if (!(await checkAttempt(attempt, request, isCurrent)) || !isCurrent()) return;
      if (retry && (await submit(attempt, request))) return;
      if (retry && !(await checkAttempt(attempt, request, isCurrent))) return;
      if (isCurrent()) setAttempt({ ...attempt, status: "retryable" });
    } finally {
      if (checks.get(serverUuid) === invalidated) checks.delete(serverUuid);
    }
  }

  function sendDraft(uuid: string, revision: number): Promise<MailOutgoingAttempt | undefined> {
    const request = capture();
    if (request == null) return Promise.resolve(undefined);
    const pending = preparing.get(uuid);
    if (pending != null && !pending.isInvalidated())
      return pending.revision === revision ? pending.result : Promise.resolve(undefined);
    if (getPendingAttempt(uuid) != null) return Promise.resolve(undefined);

    const draft = drafts.snapshot(uuid);
    const mailboxUuid = draft?.fields.senderId;
    if (draft?.revision !== revision || draft.conflict != null || mailboxUuid == null) {
      return Promise.resolve(undefined);
    }

    let confirmedServerUuid: string | undefined;
    const preparation = drafts.prepareSend(uuid, revision, async (confirmation) => {
      if (request.isInvalidated()) return;
      const { serverUuid, snapshot, message } = confirmation;
      if (
        snapshot.uuid !== uuid ||
        snapshot.revision !== revision ||
        snapshot.fields.senderId !== mailboxUuid ||
        message.uuid !== serverUuid ||
        message.external_account_uuid !== mailboxUuid
      ) {
        throw new TypeError("Mail send preparation confirmed a different draft or mailbox");
      }

      const attempt: MailOutgoingAttempt = {
        draftUuid: uuid,
        revision,
        mailboxUuid,
        serverUuid,
        status: "prepared",
        subject: message.subject,
      };
      // Transport can proceed only once the operation survives a restart.
      storeAttempt(attempt);
      confirmedServerUuid = serverUuid;
      if (!(await submit(attempt, request))) await recover(attempt, request);
    });
    const result = preparation
      .then(() =>
        request.isInvalidated() || confirmedServerUuid == null
          ? undefined
          : attempts.get(confirmedServerUuid),
      )
      .finally(() => {
        if (preparing.get(uuid)?.result === result) {
          preparing.delete(uuid);
          notify();
        }
      });
    preparing.set(uuid, { revision, result, isInvalidated: request.isInvalidated });
    notify();
    return result;
  }

  return {
    sendDraft,
    observeMessage,
    observeMessageDeletion(uuid: string, isCurrent: () => boolean) {
      if (!isCurrent()) return;
      const removed = reflectOutboxItem(uuid, undefined);
      const attempt = attempts.get(uuid);
      if (attempt != null && isAccepted(attempt.status)) {
        try {
          window.localStorage.removeItem(prefix + uuid);
        } catch {
          // The server collection still excludes the deleted message.
        }
        const next = new Map(attempts);
        next.delete(uuid);
        attempts = next;
        notify();
      } else if (removed) notify();
    },
    getPendingAttempt,
    getOutbox,
    getOutboxLoadState: () => outboxLoadState,
    refreshOutbox,
    refreshOutboxIfStale(): Promise<void> {
      if (pendingOutbox?.isInvalidated() === false) return pendingOutbox.promise;
      if (
        lastOutboxRequestAt == null ||
        Date.now() - lastOutboxRequestAt >= OUTBOX_REFRESH_INTERVAL_MS
      ) {
        return refreshOutbox();
      }
      return Promise.resolve();
    },
    async reconcileAttempts(): Promise<void> {
      const request = capture();
      if (request == null) return;
      for (const stored of readAttempts(prefix).values()) {
        const local = attempts.get(stored.serverUuid);
        if (
          local == null ||
          (!isAccepted(local.status) && isAccepted(stored.status)) ||
          (!isTerminal(local.status) && isTerminal(stored.status))
        ) {
          setAttempt(stored);
        }
      }
      await Promise.all(
        [...attempts.values()].map(async (attempt) => {
          const { status, draftUuid } = attempt;
          if (
            status === "queued" ||
            status === "checking" ||
            (isTerminal(status) && drafts.snapshot(draftUuid) != null) ||
            (status === "prepared" && preparing.get(draftUuid)?.isInvalidated() !== false)
          ) {
            await recover(attempt, request);
          }
        }),
      );
    },
    async retrySend(serverUuid: string): Promise<void> {
      const request = capture();
      const attempt = attempts.get(serverUuid);
      if (
        request != null &&
        attempt?.status === "retryable" &&
        isMailboxAvailable(attempt.mailboxUuid)
      ) {
        await recover(attempt, request, true);
      }
    },
    async copyFailedMessage(serverUuid: string) {
      const request = capture();
      const attempt = getOutbox().find((item) => item.serverUuid === serverUuid);
      if (
        request == null ||
        attempt?.status !== "failed" ||
        !isMailboxAvailable(attempt.mailboxUuid)
      )
        return;
      try {
        const message = await getMessage(withDeadline(request), serverUuid);
        if (
          !request.isInvalidated() &&
          isMailboxAvailable(attempt.mailboxUuid) &&
          message.uuid === serverUuid &&
          message.project_id === projectId &&
          message.external_account_uuid === attempt.mailboxUuid &&
          !message.draft &&
          message.delivery_status === "failed" &&
          getOutbox().some((item) => item.serverUuid === serverUuid && item.status === "failed")
        ) {
          return drafts.copyFailedMessage(message);
        }
      } catch (error) {
        if (!request.isInvalidated()) throw error;
      }
    },
    isPreparing(uuid: string, revision?: number) {
      const current = preparing.get(uuid);
      return (
        current?.isInvalidated() === false && (revision == null || current.revision === revision)
      );
    },
    getAttempts: () => attempts,
    subscribe: (listener: () => void) => changes.subscribe(listener),
  };
}
