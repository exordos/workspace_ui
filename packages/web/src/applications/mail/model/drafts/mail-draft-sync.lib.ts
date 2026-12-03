import { createStore } from "zustand/vanilla";
import type { WorkspaceRuntimeContextGetter } from "~/platform/sessions/workspace-runtime.lib";
import {
  createDraft,
  deleteDraft,
  getDraft,
  listDrafts,
  updateDraft,
} from "~/shared/api/mail-drafts.api";
import type { WorkspaceMailDraftContent } from "~/shared/api/mail-drafts.api";
import type { WorkspaceMailMessageDto } from "~/shared/api/mail-resource.types";
import { MessengerApiError } from "~/shared/api/messenger-client";
import type {
  WorkspaceClientOptions,
  WorkspaceCollectionPage,
} from "~/shared/api/workspace-client";
import { isWorkspaceUuid } from "~/shared/lib/workspace-reference-urn.lib";
import { captureMailRequestContext } from "../mail-request-context.lib";
import { utcMailTimestamp } from "../messages/mail-message-change.lib";
import type {
  MailDraftConfirmation,
  MailDraftFields,
  MailDraftSnapshot,
  MailDraftWorkingCopy,
} from "./mail-drafts.model";

type DraftRequest = NonNullable<ReturnType<typeof captureMailRequestContext>>;

interface DraftBinding {
  senderId: string;
  uuid: string;
  fingerprint?: string;
  updatedAt?: string;
  revision?: number;
}

interface DraftSync {
  saved: readonly DraftBinding[];
  pending?: DraftBinding;
}

export interface MailDraftServerOptions {
  getRuntimeContext: WorkspaceRuntimeContextGetter;
  signal: AbortSignal;
  getFolder: (senderId: string) => string | undefined;
  isWriteBlocked?: (uuid: string) => boolean;
}

interface DraftSyncStorage {
  read: (key: string) => string | null;
  write: (key: string, value: string | null) => void;
  snapshot: (uuid: string) => MailDraftWorkingCopy | undefined;
  acknowledge: (uuid: string, revision: number) => void;
  conflict: (uuid: string, message: WorkspaceMailMessageDto) => void;
}

interface DraftListSnapshot {
  page?: WorkspaceCollectionPage<WorkspaceMailMessageDto>;
  pending?: "refresh" | "more";
  error?: "refresh" | "more";
}

function isBinding(value: unknown): value is DraftBinding {
  return (
    value != null &&
    typeof value === "object" &&
    "uuid" in value &&
    isWorkspaceUuid(value.uuid) &&
    "senderId" in value &&
    isWorkspaceUuid(value.senderId) &&
    (!("fingerprint" in value) || typeof value.fingerprint === "string") &&
    (!("updatedAt" in value) || typeof value.updatedAt === "string") &&
    (!("revision" in value) || typeof value.revision === "number")
  );
}

function parseSync(raw: string | null): DraftSync {
  if (raw != null) {
    try {
      const value: unknown = JSON.parse(raw);
      if (
        value != null &&
        typeof value === "object" &&
        "saved" in value &&
        Array.isArray(value.saved) &&
        value.saved.every(isBinding)
      ) {
        const pending = "pending" in value ? value.pending : undefined;
        if (pending === undefined || isBinding(pending)) return { saved: value.saved, pending };
      }
    } catch {
      // Ignore an invalid saved binding.
    }
  }
  return { saved: [] };
}

function draftContent(fields: Readonly<MailDraftFields>): WorkspaceMailDraftContent {
  return {
    to_addresses: fields.to.map(({ email }) => email),
    cc_addresses: fields.cc.map(({ email }) => email),
    bcc_addresses: fields.bcc.map(({ email }) => email),
    reply_to_uuid: fields.replyToUuid,
    subject: fields.subject,
    payload: {
      kind: "multipart",
      parts: fields.bodyHtml === "" ? [] : [{ kind: "html", content: fields.bodyHtml }],
    },
    attachment_urns: fields.attachments.flatMap(({ urn }) => (urn == null ? [] : [urn])),
  };
}

function fingerprint(content: WorkspaceMailDraftContent): string {
  return JSON.stringify([
    content.to_addresses,
    content.cc_addresses,
    content.bcc_addresses,
    content.subject,
    content.payload.parts.map(({ kind, content: body }) => [kind, body]),
    content.attachment_urns,
    ...(content.reply_to_uuid == null ? [] : [content.reply_to_uuid]),
  ]);
}

export function matchesMailDraftContent(
  fields: Readonly<MailDraftFields>,
  message: WorkspaceMailMessageDto,
): boolean {
  return (
    fields.senderId === message.external_account_uuid &&
    fields.attachments.every(({ urn }) => urn != null) &&
    fingerprint(draftContent(fields)) === fingerprint(message)
  );
}

export function fieldsFromMailDraft(
  message: WorkspaceMailMessageDto,
  senderId: string,
): MailDraftFields {
  const { parts } = message.payload;
  const html = parts.find(({ kind }) => kind === "html");
  const text = parts.find(({ kind }) => kind === "text")?.content;
  const plain = document.createElement("div");
  plain.textContent = text ?? "";
  return {
    senderId,
    to: message.to_addresses.map((email) => ({ email })),
    cc: message.cc_addresses.map((email) => ({ email })),
    bcc: message.bcc_addresses.map((email) => ({ email })),
    replyToUuid: message.reply_to_uuid ?? undefined,
    subject: message.subject,
    bodyHtml: html?.content ?? plain.innerHTML.replace(/\r?\n/g, "<br>"),
    attachments: message.attachment_urns.map((urn) => ({ id: urn, name: urn, urn })),
  };
}

async function findDraft(
  options: WorkspaceClientOptions,
  uuid: string,
): Promise<WorkspaceMailMessageDto | undefined> {
  try {
    return await getDraft(options, uuid);
  } catch (error) {
    if (!(error instanceof MessengerApiError && error.status === 404)) throw error;
  }
}

async function removeDraft(options: WorkspaceClientOptions, uuid: string): Promise<void> {
  try {
    await deleteDraft(options, uuid);
  } catch (error) {
    if (!(error instanceof MessengerApiError && error.status === 404)) throw error;
  }
}

function assertBinding(message: WorkspaceMailMessageDto, binding: DraftBinding): void {
  if (message.uuid !== binding.uuid || message.external_account_uuid !== binding.senderId) {
    throw new TypeError("Mail draft response belongs to a different draft or mailbox");
  }
}

export function createMailDraftSync(server: MailDraftServerOptions, storage: DraftSyncStorage) {
  const bindings = new Map<string, DraftSync>();
  const queues = new Map<string, Promise<void>>();
  const activeUpdates = new Map<string, string>();
  const lists = createStore(() => new Map<string, DraftListSnapshot>());
  const capture = () => captureMailRequestContext(server.getRuntimeContext, server.signal);

  function getSync(uuid: string): DraftSync {
    const sync = bindings.get(uuid) ?? parseSync(storage.read(`sync:${uuid}`));
    bindings.set(uuid, sync);
    return sync;
  }

  function setSync(uuid: string, sync: DraftSync): void {
    bindings.set(uuid, sync);
    storage.write(`sync:${uuid}`, JSON.stringify(sync));
  }

  function remember(uuid: string, binding: DraftBinding, sync: DraftSync): DraftSync {
    const next = {
      saved: [...sync.saved.filter((item) => item.uuid !== binding.uuid), binding],
      pending: sync.pending?.uuid === binding.uuid ? undefined : sync.pending,
    };
    storage.write(`ref:${binding.uuid}`, uuid);
    setSync(uuid, next);
    return next;
  }

  function rememberServer(
    uuid: string,
    binding: DraftBinding,
    message: WorkspaceMailMessageDto,
    sync: DraftSync,
  ): DraftSync {
    return remember(
      uuid,
      { ...binding, fingerprint: fingerprint(message), updatedAt: message.updated_at },
      sync,
    );
  }

  function forget(uuid: string, binding: DraftBinding, sync: DraftSync): DraftSync {
    const next = { ...sync, saved: sync.saved.filter((item) => item.uuid !== binding.uuid) };
    storage.write(`ref:${binding.uuid}`, null);
    setSync(uuid, next);
    return next;
  }

  function enqueue<T>(uuid: string, operation: () => Promise<T> | T): Promise<T> {
    const result = (queues.get(uuid) ?? Promise.resolve()).then(operation);
    const tail = result.then(
      () => undefined,
      () => undefined,
    );
    queues.set(uuid, tail);
    void tail.then(() => {
      if (queues.get(uuid) === tail) queues.delete(uuid);
    });
    return result;
  }

  function setList(senderId: string, snapshot: DraftListSnapshot): void {
    lists.setState((current) => new Map(current).set(senderId, snapshot), true);
  }

  async function loadList(senderId: string, more = false): Promise<void> {
    const request = capture();
    if (request == null || request.isInvalidated()) return;
    const previous = lists.getState().get(senderId);
    const marker = previous?.page?.nextPageMarker;
    if (more && (marker == null || previous?.pending != null)) return;

    const operation = more ? "more" : "refresh";
    const pending = { page: previous?.page, pending: operation } satisfies DraftListSnapshot;
    setList(senderId, pending);
    const isCurrent = () => lists.getState().get(senderId) === pending && !request.isInvalidated();
    try {
      const page = await listDrafts(
        request.workspaceOptions,
        { externalAccountUuid: senderId },
        {
          pageLimit: 20,
          pageMarker: more ? (marker ?? undefined) : undefined,
        },
      );
      if (!isCurrent()) return;
      const items = page.items.filter((item) => item.external_account_uuid === senderId);
      setList(senderId, {
        page: {
          ...page,
          items: more ? [...(previous?.page?.items ?? []), ...items] : items,
        },
      });
    } catch (error) {
      if (!isCurrent()) return;
      const forbidden = error instanceof MessengerApiError && error.status === 403;
      setList(senderId, { page: forbidden ? undefined : previous?.page, error: operation });
    }
  }

  function refreshLoadedList(senderId: string): void {
    if (lists.getState().has(senderId)) void loadList(senderId);
  }

  function observeDeletion(serverUuid: string, senderHint?: string): void {
    for (const [senderId, list] of lists.getState()) {
      const { page, pending } = list;
      const items = page?.items.filter(({ uuid }) => uuid !== serverUuid);
      if (items?.length === page?.items.length && (senderId !== senderHint || pending == null))
        continue;
      setList(senderId, { page: page == null ? undefined : { ...page, items: items ?? [] } });
      refreshLoadedList(senderId);
    }
  }

  async function post(
    request: DraftRequest,
    binding: DraftBinding,
    folderUuid: string,
    content: WorkspaceMailDraftContent,
  ): Promise<WorkspaceMailMessageDto | undefined> {
    try {
      return await createDraft(request.workspaceOptions, {
        uuid: binding.uuid,
        folder_uuid: folderUuid,
        ...content,
      });
    } catch (error) {
      if (request.isInvalidated()) return;
      // The server may have committed the UUID before the response was lost.
      const recovered = await findDraft(request.workspaceOptions, binding.uuid);
      if (recovered == null) throw error;
      return recovered;
    }
  }

  async function recoverPending(
    uuid: string,
    sync: DraftSync,
    request: DraftRequest,
  ): Promise<{ sync: DraftSync; recovered?: WorkspaceMailMessageDto } | undefined> {
    const pending = sync.pending;
    if (pending == null) return { sync };
    const recovered = await findDraft(request.workspaceOptions, pending.uuid);
    if (request.isInvalidated()) return;
    if (recovered == null) {
      const next = { saved: sync.saved };
      storage.write(`ref:${pending.uuid}`, null);
      setSync(uuid, next);
      return { sync: next };
    }

    assertBinding(recovered, pending);
    const next = rememberServer(uuid, pending, recovered, sync);
    if (pending.fingerprint != null && pending.fingerprint !== fingerprint(recovered)) {
      storage.conflict(uuid, recovered);
      return;
    }
    return { sync: next, recovered };
  }

  async function put(
    uuid: string,
    binding: DraftBinding,
    content: WorkspaceMailDraftContent,
    request: DraftRequest,
    recovered: WorkspaceMailMessageDto | undefined,
  ): Promise<WorkspaceMailMessageDto | undefined> {
    // Check for a remote edit before PUT. The API has no conditional update.
    const remote = recovered ?? (await getDraft(request.workspaceOptions, binding.uuid));
    if (request.isInvalidated()) return;
    assertBinding(remote, binding);
    const expected = fingerprint(content);
    const actual = fingerprint(remote);
    if (actual === expected && recovered != null) return recovered;
    if (actual !== expected && binding.fingerprint != null && actual !== binding.fingerprint) {
      storage.conflict(uuid, remote);
      return;
    }
    activeUpdates.set(binding.uuid, expected);
    try {
      return await updateDraft(request.workspaceOptions, binding.uuid, content);
    } finally {
      activeUpdates.delete(binding.uuid);
    }
  }

  async function saveNow(
    draft: MailDraftSnapshot,
    content: WorkspaceMailDraftContent,
    request: DraftRequest,
  ): Promise<MailDraftConfirmation | undefined> {
    const { uuid, fields, revision } = draft;
    const { senderId } = fields;
    const folderUuid = senderId == null ? undefined : server.getFolder(senderId);
    if (senderId == null || folderUuid == null) throw new Error("Mail draft has no sender folder");

    const expected = fingerprint(content);
    const original = getSync(uuid);
    const pending = original.pending;
    const retryUuid = pending?.senderId === senderId ? pending.uuid : undefined;
    const recovery = await recoverPending(uuid, original, request);
    if (recovery == null || request.isInvalidated()) return;
    let { sync } = recovery;

    const existing = sync.saved.find((item) => item.senderId === senderId);
    const binding = existing ?? {
      senderId,
      uuid: retryUuid ?? (sync.saved.length === 0 ? uuid : crypto.randomUUID()),
    };
    let saved: WorkspaceMailMessageDto | undefined;
    if (existing == null) {
      setSync(uuid, { ...sync, pending: { ...binding, fingerprint: expected } });
      storage.write(`ref:${binding.uuid}`, uuid);
      saved = await post(request, binding, folderUuid, content);
    } else {
      const recovered = recovery.recovered?.uuid === binding.uuid ? recovery.recovered : undefined;
      saved = await put(uuid, binding, content, request, recovered);
    }
    if (saved == null || request.isInvalidated()) return;
    assertBinding(saved, binding);
    sync = rememberServer(uuid, { ...binding, revision }, saved, sync);
    refreshLoadedList(senderId);
    if (fingerprint(saved) !== expected) {
      storage.conflict(uuid, saved);
      return;
    }

    for (const old of sync.saved.filter((item) => item.uuid !== saved.uuid)) {
      if (storage.snapshot(uuid)?.revision !== revision) break;
      await removeDraft(request.workspaceOptions, old.uuid);
      if (request.isInvalidated()) return;
      sync = forget(uuid, old, sync);
      refreshLoadedList(old.senderId);
    }
    storage.acknowledge(uuid, revision);
    return { serverUuid: saved.uuid, snapshot: draft, message: saved };
  }

  function getLocalRef(serverUuid: string): string {
    for (const [uuid, sync] of bindings) {
      if (
        sync.pending?.uuid === serverUuid ||
        sync.saved.some((binding) => binding.uuid === serverUuid)
      )
        return uuid;
    }
    return storage.read(`ref:${serverUuid}`) ?? serverUuid;
  }

  function observe(uuid: string, message: WorkspaceMailMessageDto): boolean {
    const sync = getSync(uuid);
    const binding = sync.saved.find((item) => item.uuid === message.uuid);
    if (binding == null || storage.snapshot(uuid) == null) return true;
    assertBinding(message, binding);
    if (
      fingerprint(message) === binding.fingerprint ||
      (binding.updatedAt != null &&
        utcMailTimestamp(message.updated_at) < utcMailTimestamp(binding.updatedAt))
    ) {
      return false;
    }
    const conflict = storage.snapshot(uuid)?.conflict;
    if (
      conflict?.uuid === message.uuid &&
      utcMailTimestamp(message.updated_at) < utcMailTimestamp(conflict.updated_at)
    ) {
      return false;
    }
    storage.conflict(uuid, message);
    return true;
  }

  return {
    getList: (senderId: string) => lists.getState().get(senderId),
    subscribeList: (listener: () => void) => lists.subscribe(listener),
    loadList,
    getLocalRef,
    observeDeletion,
    hasBinding(uuid: string, serverUuid?: string) {
      const sync = getSync(uuid);
      return serverUuid == null
        ? sync.saved.length > 0 || sync.pending != null
        : sync.saved.some((binding) => binding.uuid === serverUuid);
    },
    forgetDeletedBinding(uuid: string, serverUuid: string, senderId: string): boolean {
      const sync = getSync(uuid);
      const binding = sync.saved.find(
        (item) => item.uuid === serverUuid && item.senderId === senderId,
      );
      if (binding == null) return false;
      forget(uuid, binding, sync);
      return true;
    },
    confirmSent(uuid: string, serverUuid: string, consume: () => void) {
      const sync = getSync(uuid);
      const binding = sync.saved.find((item) => item.uuid === serverUuid);
      consume();
      if (binding == null) return;
      forget(uuid, binding, sync);
      observeDeletion(serverUuid, binding.senderId);
    },
    matchesSavedRevision(uuid: string, revision: number, message: WorkspaceMailMessageDto) {
      const saved = getSync(uuid).saved.find((item) => item.uuid === message.uuid);
      return (
        saved?.revision === revision &&
        saved.senderId === message.external_account_uuid &&
        saved.fingerprint === fingerprint(message)
      );
    },
    attach(uuid: string, message: WorkspaceMailMessageDto, senderId: string) {
      rememberServer(uuid, { uuid: message.uuid, senderId }, message, getSync(uuid));
    },
    observeServerDraft(message: WorkspaceMailMessageDto, isCurrent: () => boolean, refresh = true) {
      if (!isCurrent() || message.external_account_uuid == null) return Promise.resolve();
      const senderId = message.external_account_uuid;
      const uuid = getLocalRef(message.uuid);
      const sync = getSync(uuid);
      const binding = sync.saved.find((item) => item.uuid === message.uuid);
      const pending = sync.pending?.uuid === message.uuid ? sync.pending : undefined;
      const observed = fingerprint(message);
      // An echo of our save must not hold up the send event behind that same save lane.
      if (
        observed === binding?.fingerprint ||
        observed === pending?.fingerprint ||
        observed === activeUpdates.get(message.uuid)
      )
        return Promise.resolve();
      return enqueue(uuid, () => {
        if (isCurrent() && observe(uuid, message) && refresh) refreshLoadedList(senderId);
      });
    },
    save(
      uuid: string,
      resolveDraft: () => MailDraftSnapshot | undefined | Promise<MailDraftSnapshot | undefined>,
      onPrepared?: (confirmation: MailDraftConfirmation) => void | Promise<void>,
    ) {
      const request = capture();
      return enqueue(uuid, async () => {
        const current = storage.snapshot(uuid);
        if (
          request == null ||
          request.isInvalidated() ||
          current == null ||
          current.conflict != null ||
          server.isWriteBlocked?.(uuid)
        )
          return;
        try {
          const draft = await resolveDraft();
          if (draft == null || request.isInvalidated()) return;
          const confirmation = await saveNow(draft, draftContent(draft.fields), request);
          // Sending uses the same server revision until its continuation releases this queue.
          if (confirmation != null && !request.isInvalidated()) await onPrepared?.(confirmation);
          return confirmation;
        } catch (error) {
          if (!request.isInvalidated()) throw error;
        }
      });
    },
    remove(uuid: string, discard: () => void) {
      const request = capture();
      return enqueue(uuid, async () => {
        if (request == null || request.isInvalidated() || server.isWriteBlocked?.(uuid))
          return false;
        const sync = getSync(uuid);
        try {
          for (const binding of [...sync.saved, ...(sync.pending == null ? [] : [sync.pending])]) {
            await removeDraft(request.workspaceOptions, binding.uuid);
            if (request.isInvalidated()) return false;
            storage.write(`ref:${binding.uuid}`, null);
            refreshLoadedList(binding.senderId);
          }
        } catch (error) {
          if (request.isInvalidated()) return false;
          throw error;
        }
        bindings.delete(uuid);
        storage.write(`sync:${uuid}`, null);
        discard();
        return true;
      });
    },
  };
}
