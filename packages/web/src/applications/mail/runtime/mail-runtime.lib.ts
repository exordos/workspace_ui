import { createStore } from "zustand/vanilla";
import {
  getStoredWorkspaceAuthLoginId,
  useWorkspaceAuthStore,
  workspaceAuthLoginId,
} from "~/entities/workspace-auth/workspace-auth.model";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceRuntimeOwner } from "~/platform/sessions/workspace-runtime.types";
import type { WorkspaceMailRealtimeEvent } from "~/shared/api/mail-realtime.lib";
import { WORKSPACE_AUTH_STORAGE_KEY } from "~/shared/lib/workspace-auth-storage.lib";
import {
  hasMailCacheFallback,
  mailCacheFallbackKey,
  saveMailCacheFallback,
} from "../model/cache/mail-cache-db";
import { touchMailCacheWindow } from "../model/cache/mail-cache-eviction.lib";
import { createMailCacheReader } from "../model/cache/mail-cache-read.lib";
import { createMailCacheWriter } from "../model/cache/mail-cache-write.lib";
import { createMailDrafts } from "../model/drafts/mail-drafts.model";
import { createMailboxes } from "../model/mailboxes/mailboxes.model";
import { createMailMessageActions } from "../model/messages/mail-message-actions.model";
import {
  isReplayedMailEvent,
  type MailEventPosition,
} from "../model/messages/mail-message-change.lib";
import { createMailMessages } from "../model/messages/mail-messages.model";
import { createMailOutgoing } from "../model/messages/mail-outgoing.model";
import type { MailCacheActiveScope } from "../model/cache/mail-cache-eviction.lib";

const runtimes = new Map<string, ReturnType<typeof createMailRuntime>>();
const MAIL_ACCESS_CHANNEL = "workspace-mail-cache-access";

function hasSavedAuthState(): boolean {
  try {
    return (
      typeof window !== "undefined" &&
      window.localStorage.getItem(WORKSPACE_AUTH_STORAGE_KEY) != null
    );
  } catch {
    return false;
  }
}

useWorkspaceAuthStore.subscribe((state) => {
  for (const [ownerKey, runtime] of runtimes) {
    const session = state.getRuntimeContextForOwner(runtime.owner);
    if (session != null && workspaceAuthLoginId(session) === runtime.loginId) continue;
    runtime.controller.abort();
    runtimes.delete(ownerKey);
  }
});

function createMailRuntime(owner: WorkspaceRuntimeOwner, loginId: string) {
  const ownerKey = workspaceRuntimeOwnerKey(owner);
  const fallbackKey = mailCacheFallbackKey(ownerKey);
  const controller = new AbortController();
  const { signal } = controller;
  let activeCacheScope: MailCacheActiveScope | undefined;
  let baselineRevision = 0;
  let fallbackApplied = false;
  const storageLimited = createStore(() => hasMailCacheFallback(fallbackKey, loginId));
  const channel =
    typeof window !== "undefined" && typeof window.BroadcastChannel === "function"
      ? new window.BroadcastChannel(MAIL_ACCESS_CHANNEL)
      : undefined;
  const cache = {
    ...createMailCacheReader(owner, loginId),
    ...createMailCacheWriter(
      owner,
      loginId,
      () => {
        if (!signal.aborted) channel?.postMessage({ ownerKey, loginId });
      },
      {
        getActiveScope: () => activeCacheScope ?? {},
        onStorageUnavailable: () => storageLimited.setState(true),
      },
    ),
    acknowledgeUnavailableRealtime,
  };
  const usesSavedAuth = hasSavedAuthState();

  function isCurrentLogin(): boolean {
    const stored = getStoredWorkspaceAuthLoginId(owner);
    return stored === loginId || (stored == null && !usesSavedAuth);
  }

  function getRuntimeContext() {
    if (signal.aborted || !isCurrentLogin()) return null;
    const auth = useWorkspaceAuthStore.getState();
    const session = auth.getCurrentSession();
    return session != null &&
      workspaceRuntimeOwnerKey(session) === ownerKey &&
      workspaceAuthLoginId(session) === loginId
      ? auth.getCurrentRuntimeContext()
      : null;
  }

  function setActiveCacheScope(scope: MailCacheActiveScope): () => void {
    activeCacheScope = scope;
    const canTouch = () =>
      getRuntimeContext() != null && !hasMailCacheFallback(fallbackKey, loginId);
    if (scope.windowKey != null && canTouch()) {
      void touchMailCacheWindow(ownerKey, loginId, scope.windowKey, canTouch).catch(
        () => undefined,
      );
    }
    return () => {
      if (activeCacheScope === scope) activeCacheScope = undefined;
    };
  }
  const mailboxes = createMailboxes(
    owner,
    getRuntimeContext,
    signal,
    (revocation) => messages.revokeAccess(revocation),
    cache,
    () => activeCacheScope != null,
  );
  const drafts = createMailDrafts(ownerKey, loginId, () => getRuntimeContext() != null, {
    getRuntimeContext,
    signal,
    getFolder: mailboxes.getDraftFolder,
    isWriteBlocked: (uuid): boolean => outgoing.getPendingAttempt(uuid) != null,
  });
  const messageStore = createMailMessages(owner, getRuntimeContext, mailboxes, signal, cache, {
    onFoldersChanged: mailboxes.reconcileFolders,
    getActiveScope: () => activeCacheScope ?? {},
    refreshMissingFolder: mailboxes.refreshMissingFolder,
  });
  const { sendDraft, ...outgoing } = createMailOutgoing({
    ownerKey,
    loginId,
    projectId: owner.projectId,
    getRuntimeContext,
    signal,
    isMailboxAvailable: (uuid) => mailboxes.getAccess(uuid) === "allowed",
    drafts,
    captureConfirmedMutation: messageStore.captureConfirmedMutation,
  });
  const messages = { ...messageStore, sendDraft, outgoing };
  const messageActions = createMailMessageActions(messages, mailboxes, getRuntimeContext, signal);

  async function applyMailEvent(
    event: WorkspaceMailRealtimeEvent,
    context: { epochGeneration: string; isCurrent: () => boolean },
  ): Promise<void> {
    const isCurrent = () => context.isCurrent() && verifyLogin();
    if (!isCurrent() || event.project_id !== owner.projectId || event.user_uuid !== owner.userUuid)
      return;
    const position = {
      epochGeneration: context.epochGeneration,
      epochVersion: event.epoch_version,
    };
    switch (event.kind) {
      case "mail.message.created":
      case "mail.message.updated":
        await messages.applyMailMessageEvent(
          {
            message: event.snapshot,
            created: event.kind === "mail.message.created" ? true : undefined,
          },
          position,
          isCurrent,
        );
        outgoing.observeMessage(event.snapshot, isCurrent);
        return;
      case "mail.message.deleted":
        await messages.applyMailMessageEvent(
          {
            uuid: event.snapshot.uuid,
            folderUuid: event.snapshot.folder_uuid ?? undefined,
          },
          position,
          isCurrent,
        );
        outgoing.observeMessageDeletion(event.snapshot.uuid, isCurrent);
        return;
      case "mail.folder.created":
      case "mail.folder.updated":
      case "mail.folder.deleted":
        return mailboxes.applyFolderEvent(
          position,
          isCurrent,
          event.kind === "mail.folder.deleted" ? event.snapshot.uuid : undefined,
        );
      case "mail.draft.created":
      case "mail.draft.updated":
        await drafts.observeServerDraft(event.snapshot, isCurrent);
        return mailboxes.applyFolderEvent(position, isCurrent);
      case "mail.draft.deleted":
        drafts.observeServerDraftDeletion(event.snapshot.uuid);
        return mailboxes.applyFolderEvent(position, isCurrent);
    }
  }

  async function refreshOpenRealtimeSnapshot(isCurrent: () => boolean): Promise<void> {
    if (activeCacheScope == null || getRuntimeContext() == null) return;
    await mailboxes.refresh();
    if (isCurrent() && activeCacheScope != null) {
      void outgoing.reconcileAttempts();
      void outgoing.refreshOutbox();
      await messages.refreshOpenRealtimeSnapshot(activeCacheScope);
    }
  }

  async function applyRealtimeBaseline(revision: number, isCurrent: () => boolean): Promise<void> {
    if (revision <= baselineRevision || !isCurrent()) return;
    baselineRevision = revision;
    mailboxes.invalidateRealtimeSnapshot();
    messages.invalidateRealtimeSnapshot();
    await refreshOpenRealtimeSnapshot(isCurrent);
  }

  function readRealtimeFallback(reset = false): boolean {
    if (!hasMailCacheFallback(fallbackKey, loginId)) return false;
    if (!fallbackApplied || reset) {
      const discardDisk = !fallbackApplied;
      fallbackApplied = true;
      storageLimited.setState(true);
      mailboxes.invalidateRealtimeSnapshot(discardDisk);
      messages.invalidateRealtimeSnapshot(discardDisk);
      void refreshOpenRealtimeSnapshot(verifyLogin);
    }
    return true;
  }

  function acknowledgeUnavailableRealtime(): boolean {
    if (!verifyLogin()) return false;
    if (readRealtimeFallback()) return true;
    // A real disk failure may advance the shared cursor only after disabling this login's disk snapshots.
    return (
      storageLimited.getState() &&
      saveMailCacheFallback(fallbackKey, loginId) &&
      readRealtimeFallback()
    );
  }

  async function hasRealtimeBaseline(cursor: MailEventPosition): Promise<boolean> {
    if (!verifyLogin()) return false;
    if (readRealtimeFallback()) return true;
    const baseline = await cache.readRealtimeBaseline();
    return (
      verifyLogin() &&
      (readRealtimeFallback() ||
        (baseline != null && isReplayedMailEvent(cursor, baseline.position)))
    );
  }

  async function prepareRealtimeSnapshot(
    boundary: MailEventPosition,
    isTransportCurrent: () => boolean,
  ): Promise<void> {
    const isCurrent = () => isTransportCurrent() && verifyLogin();
    if (!isCurrent() || readRealtimeFallback(true)) return;
    const position = await cache.capture();
    const revision =
      position == null
        ? undefined
        : await cache.recordRealtimeBaseline(position, boundary, isCurrent);
    if (!isCurrent()) return;
    if (typeof revision !== "number") {
      if (revision !== "conflict" && acknowledgeUnavailableRealtime()) return;
      throw new Error("Mail snapshot has no durable reconciliation marker");
    }
    channel?.postMessage({ ownerKey, loginId, realtimeBaseline: true });
    await applyRealtimeBaseline(revision, isCurrent);
  }

  function verifyLogin(): boolean {
    if (signal.aborted) return false;
    if (isCurrentLogin()) return true;
    const auth = useWorkspaceAuthStore.getState();
    const session = auth.getRuntimeContextForOwner(owner);
    if (session != null && workspaceAuthLoginId(session) === loginId) {
      auth.removeSession(owner.accountId);
    }
    controller.abort();
    return false;
  }

  if (typeof window !== "undefined") {
    window.addEventListener(
      "storage",
      (event) => {
        if (event.key == null || event.key === WORKSPACE_AUTH_STORAGE_KEY) verifyLogin();
        if (event.key === fallbackKey && verifyLogin()) readRealtimeFallback();
      },
      { signal },
    );
    const reconcileBaseline = async () => {
      const baseline = await cache.readRealtimeBaseline();
      if (baseline != null)
        await applyRealtimeBaseline(baseline.revision, () => !signal.aborted && isCurrentLogin());
    };
    const resume = () => {
      if (!verifyLogin() || readRealtimeFallback()) return;
      void mailboxes.reconcileCachedAccess();
      void reconcileBaseline();
    };
    window.addEventListener("focus", resume, { signal });
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "visible") resume();
      },
      { signal },
    );
    channel?.addEventListener(
      "message",
      (event: MessageEvent<unknown>) => {
        const notice = event.data;
        if (
          notice != null &&
          typeof notice === "object" &&
          "ownerKey" in notice &&
          notice.ownerKey === ownerKey &&
          "loginId" in notice &&
          notice.loginId === loginId
        ) {
          if (!verifyLogin()) return;
          if ("realtimeBaseline" in notice) void reconcileBaseline();
          else void mailboxes.reconcileCachedAccess();
        }
      },
      { signal },
    );
    signal.addEventListener("abort", () => channel?.close(), { once: true });
  }
  return {
    owner,
    loginId,
    ownerKey,
    controller,
    getRuntimeContext,
    applyMailEvent,
    hasRealtimeBaseline,
    prepareRealtimeSnapshot,
    mailboxes,
    messages,
    messageActions,
    drafts,
    storageLimited,
    setActiveCacheScope,
  };
}

export function getMailRuntime(
  { accountId, instanceId, organizationId, projectId, userUuid }: WorkspaceRuntimeOwner,
  loginId: string,
) {
  const owner = { accountId, instanceId, organizationId, projectId, userUuid };
  const ownerKey = workspaceRuntimeOwnerKey(owner);
  const existing = runtimes.get(ownerKey);
  if (existing?.loginId === loginId) return existing;
  existing?.controller.abort();
  const runtime = createMailRuntime(owner, loginId);
  runtimes.set(ownerKey, runtime);
  return runtime;
}
