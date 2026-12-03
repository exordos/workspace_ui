import { createStore } from "zustand/vanilla";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { isMailMessage, type WorkspaceMailMessageDto } from "~/shared/api/mail-resource.types";
import { getWorkspaceFileMetadata, uploadWorkspaceFile } from "~/shared/api/messenger-files.api";
import { isWorkspaceUuid } from "~/shared/lib/workspace-reference-urn.lib";
import { captureMailRequestContext } from "../mail-request-context.lib";
import { mailQuoteHtml, mailReplyRecipients, mailResponseSubject } from "./mail-draft-response.lib";
import {
  createMailDraftSync,
  fieldsFromMailDraft,
  matchesMailDraftContent,
} from "./mail-draft-sync.lib";
import type { MailDraftResponseMode } from "./mail-draft-response.lib";
import type { MailDraftServerOptions } from "./mail-draft-sync.lib";

export interface MailDraftRecipient {
  readonly email: string;
  readonly name?: string;
}

export interface MailDraftAttachment {
  readonly id: string;
  readonly name: string;
  readonly type?: string;
  readonly size?: number;
  readonly file?: File;
  readonly urn?: string;
  readonly isUploading?: () => boolean;
}

export type MailDraftFile = MailDraftAttachment & { file: File };

export interface MailDraftFields {
  to: readonly MailDraftRecipient[];
  cc: readonly MailDraftRecipient[];
  bcc: readonly MailDraftRecipient[];
  senderId: string | null;
  replyToUuid?: string;
  subject: string;
  bodyHtml: string;
  attachments: readonly MailDraftAttachment[];
}

export interface MailDraftSnapshot {
  readonly uuid: string;
  readonly revision: number;
  readonly fields: Readonly<MailDraftFields>;
}

export interface MailDraftWorkingCopy extends MailDraftSnapshot {
  readonly confirmedRevision?: number;
  readonly conflict?: WorkspaceMailMessageDto;
}

export interface MailDraftConfirmation {
  readonly serverUuid: string;
  readonly snapshot: MailDraftSnapshot;
  readonly message: WorkspaceMailMessageDto;
}

export type MailDraftEdit =
  | Partial<MailDraftFields>
  | ((fields: Readonly<MailDraftFields>) => Partial<MailDraftFields>);

function storagePrefix(ownerKey: string, loginId: string): string {
  return `workspace-mail-drafts-v1:${JSON.stringify([ownerKey, loginId])}:`;
}

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string | null): void {
  try {
    if (value == null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // A copy in memory still survives closing the editor in this login.
  }
}

export function cleanupMailDraftsLogin(ownerKey: string, loginId: string): void {
  const prefix = storagePrefix(ownerKey, loginId);
  try {
    const storage = window.localStorage;
    for (let index = storage.length - 1; index >= 0; index--) {
      const key = storage.key(index);
      if (key?.startsWith(prefix)) storage.removeItem(key);
    }
  } catch {
    // Storage may be unavailable to this window.
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === "object";
}

function isRecipient(value: unknown): value is MailDraftRecipient {
  return (
    isRecord(value) &&
    typeof value.email === "string" &&
    (value.name === undefined || typeof value.name === "string")
  );
}

function isAttachment(value: unknown): value is MailDraftAttachment {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    (value.size === undefined || typeof value.size === "number") &&
    (value.type === undefined || typeof value.type === "string") &&
    (value.urn === undefined || typeof value.urn === "string") &&
    value.file === undefined
  );
}

function isFields(value: unknown): value is MailDraftFields {
  return (
    isRecord(value) &&
    (value.senderId === null || isWorkspaceUuid(value.senderId)) &&
    (value.replyToUuid === undefined || isWorkspaceUuid(value.replyToUuid)) &&
    typeof value.subject === "string" &&
    typeof value.bodyHtml === "string" &&
    Array.isArray(value.to) &&
    value.to.every(isRecipient) &&
    Array.isArray(value.cc) &&
    value.cc.every(isRecipient) &&
    Array.isArray(value.bcc) &&
    value.bcc.every(isRecipient) &&
    Array.isArray(value.attachments) &&
    value.attachments.every(isAttachment)
  );
}

function readDraft(key: string, uuid: string): MailDraftWorkingCopy | undefined {
  const stored = readStorage(key);
  if (stored == null) return;
  try {
    const value: unknown = JSON.parse(stored);
    if (
      isRecord(value) &&
      value.uuid === uuid &&
      typeof value.revision === "number" &&
      Number.isSafeInteger(value.revision) &&
      value.revision >= 0 &&
      isFields(value.fields)
    ) {
      return {
        uuid,
        revision: value.revision,
        fields: value.fields,
        ...("confirmedRevision" in value && typeof value.confirmedRevision === "number"
          ? { confirmedRevision: value.confirmedRevision }
          : {}),
        ...("conflict" in value && isMailMessage(value.conflict)
          ? { conflict: value.conflict }
          : {}),
      };
    }
  } catch {
    // A malformed saved copy is unavailable.
  }
}

export function createMailDrafts(
  ownerKey: string,
  loginId: string,
  isCurrent: () => boolean,
  server?: MailDraftServerOptions,
) {
  const prefix = storagePrefix(ownerKey, loginId);
  const latestKey = `${prefix}latest`;
  const drafts = new Map<string, MailDraftWorkingCopy>();
  const verifiedRevisions = new Map<string, number>();
  const attachmentWork = new WeakMap<MailDraftAttachment, Promise<MailDraftAttachment>>();
  const changes = createStore(() => 0);
  const sentListeners = new Set<
    (uuid: string, replacementUuid: string | undefined, serverUuid: string) => void
  >();
  let latestUuid: string | null | undefined;
  const sync =
    server == null
      ? undefined
      : createMailDraftSync(server, {
          read: (key) => readStorage(prefix + key),
          write: (key, value) => writeStorage(prefix + key, value),
          snapshot,
          acknowledge: (uuid, revision) => {
            verifiedRevisions.set(uuid, revision);
            acknowledge(uuid, revision);
          },
          conflict: (uuid, message) => {
            const draft = snapshot(uuid);
            if (draft != null) persist({ ...draft, conflict: message }, false);
          },
        });

  function snapshot(uuid: string): MailDraftWorkingCopy | undefined {
    if (!isCurrent()) return;
    const draft = drafts.get(uuid) ?? readDraft(`${prefix}${uuid}`, uuid);
    if (draft != null) drafts.set(uuid, draft);
    return draft;
  }

  function persist(draft: MailDraftWorkingCopy, activate = true): void {
    const { fields } = draft;
    const attachments = fields.attachments.map(({ id, name, size, type, urn }) => ({
      id,
      name,
      size,
      type,
      urn,
    }));
    writeStorage(
      `${prefix}${draft.uuid}`,
      JSON.stringify({ ...draft, fields: { ...fields, attachments } }),
    );
    if (activate && latestUuid !== draft.uuid) {
      latestUuid = draft.uuid;
      writeStorage(latestKey, draft.uuid);
    }
    drafts.set(draft.uuid, draft);
    changes.setState((version) => version + 1);
  }

  function discardLocal(uuid: string): void {
    if (snapshot(uuid) == null) return;
    writeStorage(`${prefix}${uuid}`, null);
    if ((latestUuid ?? readStorage(latestKey)) === uuid) {
      latestUuid = null;
      writeStorage(latestKey, null);
    }
    drafts.delete(uuid);
    verifiedRevisions.delete(uuid);
    changes.setState((version) => version + 1);
  }

  function confirmSent(uuid: string, revision: number, message: WorkspaceMailMessageDto): void {
    if (!isCurrent()) return;
    sync?.confirmSent(uuid, message.uuid, () => {
      const draft = snapshot(uuid);
      if (draft == null) return;
      // Separate tabs can assign the same revision to different edits.
      const retain =
        draft.revision > revision ||
        draft.conflict != null ||
        !matchesMailDraftContent(draft.fields, message);
      const replacementUuid = retain ? crypto.randomUUID() : undefined;
      if (replacementUuid != null) {
        persist(
          {
            uuid: replacementUuid,
            revision: draft.revision,
            fields: draft.fields,
            conflict: draft.conflict,
          },
          (latestUuid ?? readStorage(latestKey)) === uuid,
        );
      }
      discardLocal(uuid);
      for (const listener of sentListeners) listener(uuid, replacementUuid, message.uuid);
    });
  }

  function acknowledge(uuid: string, revision: number): boolean {
    const draft = snapshot(uuid);
    if (draft == null || revision > draft.revision) return false;
    if (draft.confirmedRevision === revision) return true;
    if (verifiedRevisions.get(uuid) !== revision || (draft.confirmedRevision ?? -1) > revision)
      return false;
    persist({ ...draft, confirmedRevision: revision }, false);
    return true;
  }

  function edit(uuid: string, change: MailDraftEdit): MailDraftWorkingCopy | undefined {
    const draft = snapshot(uuid);
    if (draft == null) return;
    const patch = typeof change === "function" ? change(draft.fields) : change;
    const next = {
      ...draft,
      revision: draft.revision + 1,
      fields: { ...draft.fields, ...patch },
    };
    persist(next);
    return next;
  }

  function create(senderId: string, seed: Partial<Omit<MailDraftFields, "senderId">> = {}) {
    if (!isCurrent()) return;
    const draft: MailDraftWorkingCopy = {
      uuid: crypto.randomUUID(),
      revision: 0,
      fields: {
        senderId,
        to: [],
        cc: [],
        bcc: [],
        subject: "",
        bodyHtml: "",
        attachments: [],
        ...seed,
      },
    };
    persist(draft);
    return draft;
  }

  function trackAttachment(
    uuid: string,
    pending: MailDraftAttachment,
    operation: Promise<MailDraftAttachment>,
  ): Promise<MailDraftAttachment> {
    const result = operation.then((resolved) => {
      if (!pending.isUploading?.()) return pending;
      // The selected attachment can outlive a send that rotated its draft UUID.
      const current =
        snapshot(uuid) ??
        [...drafts.values()].find((draft) => draft.fields.attachments.includes(pending));
      if (current?.fields.attachments.includes(pending)) {
        persist(
          {
            ...current,
            fields: {
              ...current.fields,
              attachments: current.fields.attachments.map((entry) =>
                entry === pending ? resolved : entry,
              ),
            },
          },
          false,
        );
      }
      return resolved;
    });
    attachmentWork.set(pending, result);
    return result;
  }

  function currentAttachmentAttempt() {
    const selection = useWorkspaceAuthStore.getState().sessionSelectionGeneration;
    // A token refresh may retry the request within the same selected login.
    return () =>
      !server?.signal.aborted &&
      isCurrent() &&
      useWorkspaceAuthStore.getState().sessionSelectionGeneration === selection;
  }

  function createResponse(
    source: WorkspaceMailMessageDto,
    senderEmail: string,
    mode: MailDraftResponseMode,
    quote: string,
    attachmentName: (index: number) => string,
  ): MailDraftWorkingCopy | undefined {
    const senderId = source.external_account_uuid;
    if (senderId == null) return;
    const seed = {
      subject: mailResponseSubject(mode, source.subject),
      bodyHtml: mailQuoteHtml(quote),
    };
    if (mode !== "forward") {
      return create(senderId, {
        ...seed,
        ...mailReplyRecipients(source, senderEmail, mode === "replyAll"),
        replyToUuid: source.uuid,
      });
    }

    const request =
      server == null ? null : captureMailRequestContext(server.getRuntimeContext, server.signal);
    const isUploading = request == null ? undefined : currentAttachmentAttempt();
    const attachments = source.attachment_urns.flatMap((urn, index) => {
      const id = urn.slice("urn:file:".length);
      return /^urn:file:/i.test(urn) && isWorkspaceUuid(id)
        ? [{ id, name: attachmentName(index), isUploading }]
        : [];
    });
    const draft = create(senderId, { ...seed, attachments });
    if (draft != null && request != null) {
      for (const entry of attachments) {
        const { id, name } = entry;
        const operation = getWorkspaceFileMetadata(request.messengerOptions, id).then(
          (file) => ({
            id,
            name: file.name,
            size: file.size_bytes,
            type: file.content_type,
            urn: `urn:file:${id}`,
          }),
          () => ({ id, name }),
        );
        void trackAttachment(draft.uuid, entry, operation);
      }
    }
    return draft;
  }

  async function addAttachments(
    uuid: string,
    files: readonly MailDraftFile[],
    replaceId?: string,
  ): Promise<void> {
    const draft = snapshot(uuid);
    if (draft == null || files.length === 0 || server == null) return;
    const attachments = [...draft.fields.attachments];
    const index =
      replaceId == null ? attachments.length : attachments.findIndex(({ id }) => id === replaceId);
    if (index < 0) return;
    const request = captureMailRequestContext(server.getRuntimeContext, server.signal);
    if (request == null) return;

    const isUploading = currentAttachmentAttempt();
    const pending = files.map((file) => ({ ...file, isUploading }));
    const results = pending.map((entry) => {
      const { id, name, size, type, file } = entry;
      const operation = uploadWorkspaceFile(request.messengerOptions, {
        file,
        acl: { mode: "owner" },
      }).then(
        (uploaded) => ({ id, name, size, type, urn: `urn:file:${uploaded.uuid}` }),
        () => ({ id, name, size, type, file }),
      );
      return trackAttachment(uuid, entry, operation);
    });
    attachments.splice(index, replaceId == null ? 0 : 1, ...pending);
    edit(uuid, { attachments });
    await Promise.all(results);
  }

  return {
    subscribe(listener: () => void): () => void {
      return changes.subscribe(listener);
    },
    snapshot,
    confirmSent,
    matchesSavedRevision: (uuid: string, revision: number, message: WorkspaceMailMessageDto) =>
      isCurrent() && sync?.matchesSavedRevision(uuid, revision, message) === true,
    subscribeSent(
      listener: (uuid: string, replacementUuid: string | undefined, serverUuid: string) => void,
    ): () => void {
      sentListeners.add(listener);
      return () => {
        sentListeners.delete(listener);
      };
    },
    observeServerDraftDeletion(serverUuid: string) {
      if (isCurrent()) sync?.observeDeletion(serverUuid);
    },
    subscribeList: (listener: () => void) => sync?.subscribeList(listener) ?? (() => {}),
    getList: (senderId: string) => sync?.getList(senderId),
    loadList: (senderId: string, more?: boolean) => sync?.loadList(senderId, more),
    openSaved(senderId: string, serverUuid: string): MailDraftWorkingCopy | undefined {
      if (!isCurrent() || sync == null) return;
      const message = sync.getList(senderId)?.page?.items.find(({ uuid }) => uuid === serverUuid);
      if (message == null) return;
      const uuid = sync.getLocalRef(serverUuid);
      const local = snapshot(uuid);
      if (local != null) {
        void sync.observeServerDraft(message, isCurrent, false);
        if (latestUuid !== uuid) persist(local);
        return local;
      }
      const draft = {
        uuid,
        revision: 0,
        fields: fieldsFromMailDraft(message, senderId),
        confirmedRevision: 0,
      };
      sync.attach(uuid, message, senderId);
      persist(draft);
      return draft;
    },
    latest(): MailDraftWorkingCopy | undefined {
      if (!isCurrent()) return;
      latestUuid ??= readStorage(latestKey);
      return latestUuid == null ? undefined : snapshot(latestUuid);
    },
    create,
    createResponse,
    copyFailedMessage(message: WorkspaceMailMessageDto): MailDraftWorkingCopy | undefined {
      const senderId = message.external_account_uuid;
      if (senderId != null) return create(senderId, fieldsFromMailDraft(message, senderId));
    },
    edit,
    addAttachments,
    async retryAttachment(uuid: string, id: string): Promise<void> {
      const attachment = snapshot(uuid)?.fields.attachments.find((entry) => entry.id === id);
      if (attachment?.file == null || attachment.urn != null || attachment.isUploading?.()) return;
      await addAttachments(uuid, [{ ...attachment, file: attachment.file }], id);
    },
    async save(uuid: string, revision: number): Promise<MailDraftConfirmation | undefined> {
      const draft = snapshot(uuid);
      if (
        draft?.revision === revision &&
        draft.conflict == null &&
        draft.fields.attachments.every(({ urn }) => urn != null)
      ) {
        return sync?.save(uuid, () => ({ uuid, revision, fields: draft.fields }));
      }
    },
    async prepareSend(
      uuid: string,
      revision: number,
      onPrepared: (confirmation: MailDraftConfirmation) => void | Promise<void>,
    ): Promise<void> {
      const draft = snapshot(uuid);
      if (draft?.revision !== revision || draft.conflict != null || sync == null) return;
      const pending = draft.fields.attachments.map(
        (entry) => attachmentWork.get(entry) ?? Promise.resolve(entry),
      );
      await sync.save(
        uuid,
        async () => {
          const attachments = await Promise.all(pending);
          if (attachments.some(({ urn }) => urn == null)) return;
          return { uuid, revision, fields: { ...draft.fields, attachments } };
        },
        onPrepared,
      );
    },
    acknowledge,
    observeServerDraft(message: WorkspaceMailMessageDto, isEventCurrent: () => boolean) {
      return sync?.observeServerDraft(message, () => isCurrent() && isEventCurrent());
    },
    resolveConflict(uuid: string, choice: "local" | "server"): boolean {
      const draft = snapshot(uuid);
      const remote = draft?.conflict;
      const sender = remote?.external_account_uuid;
      if (
        draft == null ||
        remote == null ||
        sender == null ||
        sync == null ||
        server?.isWriteBlocked?.(uuid)
      )
        return false;
      const revision = draft.revision + 1;
      const bound = sync.hasBinding(uuid, remote.uuid);
      if (bound) sync.attach(uuid, remote, sender);
      persist(
        {
          ...draft,
          revision,
          conflict: undefined,
          ...(choice === "server"
            ? {
                fields: fieldsFromMailDraft(remote, sender),
                confirmedRevision: bound ? revision : undefined,
              }
            : {}),
        },
        false,
      );
      return true;
    },
    async discard(uuid: string): Promise<boolean> {
      if (snapshot(uuid) == null) return false;
      if (sync != null) return sync.remove(uuid, () => discardLocal(uuid));
      discardLocal(uuid);
      return true;
    },
  };
}
