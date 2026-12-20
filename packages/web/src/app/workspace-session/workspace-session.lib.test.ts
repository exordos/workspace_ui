import "fake-indexeddb/auto";
import { afterEach, expect, it, vi } from "vitest";
import { getCalendarRuntime } from "~/applications/calendar/runtime/calendar-runtime.lib";
import { getMailRuntime } from "~/applications/mail/runtime/mail-runtime.lib";
import * as callInvites from "~/applications/messenger/model/calls/workspace-call-invites.model";
import { adaptMessengerStream } from "~/applications/messenger/model/chats/messenger-catalog-adapters.lib";
import { getMessengerStoreForOwner } from "~/applications/messenger/model/chats/messenger.model";
import { loadMessengerConversationMessages } from "~/applications/messenger/model/messages/history/messenger-messages-loader.lib";
import { getWorkspaceMessageStoreForOwner } from "~/applications/messenger/model/messages/message.model";
import { createMessages } from "~/applications/messenger/model/messages/messages";
import { adaptMessengerMessage } from "~/applications/messenger/model/messages/messenger-message-adapter.lib";
import { prepareMessengerSessionSnapshot } from "~/applications/messenger/runtime/sync/messenger-session-snapshot.lib";
import {
  useWorkspaceAuthStore,
  workspaceAuthLoginId,
  type WorkspaceAuthSession,
} from "~/entities/workspace-auth/workspace-auth.model";
import { createWorkspaceRealtimeBrowserCursorStorage } from "~/platform/realtime/workspace-realtime-cursor.lib";
import { createWorkspaceRealtimeTransportCore } from "~/platform/realtime/workspace-realtime-runtime.lib";
import type * as WorkspaceRealtimeRuntime from "~/platform/realtime/workspace-realtime-runtime.lib";
import { MessengerApiError } from "~/shared/api/messenger-client";
import type {
  WorkspaceMessengerMessageDto,
  WorkspaceMessengerRealtimeEventDto,
} from "~/shared/api/messenger.types";
import { WORKSPACE_AUTH_STORAGE_KEY } from "~/shared/lib/workspace-auth-storage.lib";
import {
  createWorkspaceSessionRuntimeManager,
  toWorkspaceSessionContext,
} from "./workspace-session.lib";

vi.mock("~/platform/realtime/workspace-realtime-runtime.lib", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/platform/realtime/workspace-realtime-runtime.lib")>()),
  createWorkspaceRealtimeTransportCore: vi.fn(() => ({
    start: vi.fn(() => Promise.resolve()),
    stop: vi.fn(() => Promise.resolve()),
  })),
}));

function createSession(accountId: string): WorkspaceAuthSession {
  const suffix = accountId.endsWith("a") ? "a" : "b";
  const userUuid = `11111111-1111-4111-8111-11111111111${suffix}`;
  return {
    accountId,
    instanceId: `${accountId}-instance`,
    organizationId: `${accountId}-org`,
    organizationOrigin: `https://${accountId}.example.invalid`,
    projectId: `22222222-2222-4222-8222-22222222222${suffix}`,
    userUuid,
    login: "tester",
    accessToken: "test-token",
    runtimeGeneration: 1,
    profile: {
      uuid: userUuid,
      username: "tester",
      firstName: null,
      lastName: null,
      email: null,
    },
  };
}

afterEach(() => {
  vi.clearAllMocks();
  useWorkspaceAuthStore.setState({
    sessions: [],
    reauthRequiredAccounts: [],
    currentAccountId: null,
  });
});

const STREAM_UUID = "75309057-419c-4b12-a7c1-3932429ec4a6";
const TOPIC_UUID = "4ec0b996-b778-45f8-8ef4-ef863be0c047";
const MESSAGE_UUID = "a93dca35-3061-4748-bda4-7f6f8c660ea5";
const DATE = "2026-07-07T10:00:00Z";
const CONVERSATION = `topic:${STREAM_UUID}:${TOPIC_UUID}` as const;

it("routes live and replayed invitations only to the selected screen and refreshes on reconnect", async () => {
  const active = { ...createSession("account-a"), screenGeneration: 7 };
  const other = createSession("account-b");
  const context = { ...toWorkspaceSessionContext(active), surface: "active" } as const;
  useWorkspaceAuthStore.setState({ sessions: [active, other], currentAccountId: active.accountId });
  const chosen = useWorkspaceAuthStore.getState().getCurrentRuntimeContext();
  const refresh = vi.spyOn(callInvites, "refreshWorkspaceCallInvites").mockResolvedValue(undefined);
  const apply = vi.spyOn(callInvites, "applyWorkspaceCallInvite");
  const manager = createWorkspaceSessionRuntimeManager(
    createWorkspaceRealtimeBrowserCursorStorage(),
  );
  try {
    await manager.update([context], context.ownerKey);
    const applier = vi.mocked(createWorkspaceRealtimeTransportCore).mock.calls[0]?.[0].applier;
    if (!applier) throw new Error("Missing session applier");
    const state = (mode: "connected" | "reconnecting") =>
      applier.onTransportStateChange(
        {
          ...context,
          mode,
          lastEpochVersion: 10,
          reconnectAttempt: 0,
        },
        context,
      );
    await state("connected");
    expect(refresh).not.toHaveBeenCalled();
    const event = {
      type: "call_invite",
      kind: "call_invite.created",
      project_id: active.projectId,
      user_uuid: active.userUuid,
      epoch_version: 10,
      invite: {
        uuid: MESSAGE_UUID,
        project_id: active.projectId,
        meet_uuid: TOPIC_UUID,
        inviter_uuid: other.userUuid,
        invitee_uuid: active.userUuid,
        status: "ringing",
        can_join: true,
        ring_until: DATE,
        created_at: DATE,
        updated_at: DATE,
      },
    } as const;
    const live = { ...context, source: "websocket" } as const;
    await applier.applyEvent(event, { ...context, source: "catch_up" });
    expect(apply).toHaveBeenCalledExactlyOnceWith(
      chosen,
      expect.objectContaining({ uuid: MESSAGE_UUID, meetUuid: TOPIC_UUID, canJoin: true }),
    );
    await applier.applyEvent(
      {
        ...event,
        kind: "call_invite.updated",
        epoch_version: 11,
        invite: { ...event.invite, status: "declined", can_join: false },
      },
      live,
    );
    expect(callInvites.useWorkspaceCallInvites.getState()).toMatchObject({
      generation: 7,
      items: [{ status: "declined", canJoin: false }],
    });
    await state("reconnecting");
    await state("connected");
    await state("connected");
    expect(refresh).toHaveBeenCalledExactlyOnceWith(chosen);
    await applier.applyEvent({ ...event, user_uuid: other.userUuid }, live);
    await applier.applyEvent({ ...event, project_id: other.projectId }, live);
    await applier.applyEvent(event, { ...live, signal: AbortSignal.abort() });
    await applier.applyEvent(event, { ...live, owner: { ...context.owner, runtimeGeneration: 0 } });
    useWorkspaceAuthStore.setState({ currentAccountId: other.accountId });
    await applier.applyEvent(event, live);
    await state("reconnecting");
    await state("connected");
    expect(apply).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveBeenCalledOnce();
    expect(callInvites.useWorkspaceCallInvites.getState().items).toHaveLength(0);
  } finally {
    await manager.stopAll();
    refresh.mockRestore();
    apply.mockRestore();
  }
});

it("detaches the old transport owner before acknowledging a baseline after peer logout", async () => {
  useWorkspaceAuthStore.getState().setSession(createSession("account-a"));
  const session = useWorkspaceAuthStore.getState().getCurrentSession();
  if (session == null) throw new Error("Missing test login");
  const mail = getMailRuntime(session, workspaceAuthLoginId(session));
  const isCurrent = () =>
    useWorkspaceAuthStore.getState().getRuntimeContextForOwner(session) != null;
  // The other tab has signed out, but this tab has yet to receive the storage event.
  window.localStorage.setItem(WORKSPACE_AUTH_STORAGE_KEY, "[]");
  expect(isCurrent()).toBe(true);
  await mail.prepareRealtimeSnapshot({ epochGeneration: "journal", epochVersion: 10 }, isCurrent);
  expect(isCurrent()).toBe(false);
  expect(mail.controller.signal.aborted).toBe(true);
});

it("delegates Mail in both surfaces and awaits the current owner's application", async () => {
  const a = createSession("account-a");
  const b = createSession("account-b");
  const aContext = toWorkspaceSessionContext(a);
  const bContext = toWorkspaceSessionContext(b);
  useWorkspaceAuthStore.setState({ sessions: [a, b], currentAccountId: a.accountId });
  const aApply = vi.spyOn(getMailRuntime(a, workspaceAuthLoginId(a)), "applyMailEvent");
  const bApply = vi.spyOn(getMailRuntime(b, workspaceAuthLoginId(b)), "applyMailEvent");
  const pending = Promise.withResolvers<void>();
  aApply.mockReturnValue(pending.promise);
  bApply.mockResolvedValue(undefined);
  const manager = createWorkspaceSessionRuntimeManager(
    createWorkspaceRealtimeBrowserCursorStorage(),
  );
  try {
    await manager.update([aContext, bContext], aContext.ownerKey);
    const calls = vi.mocked(createWorkspaceRealtimeTransportCore).mock.calls;
    const completed = vi.fn();
    const apply = (index: number, entry: ReturnType<typeof toWorkspaceSessionContext>) =>
      calls[index]?.[0].applier.applyEvent(
        {
          type: "mail",
          kind: "mail.message.deleted",
          epoch_version: 11,
          project_id: entry.owner.projectId,
          user_uuid: entry.owner.userUuid,
          snapshot: { uuid: MESSAGE_UUID },
        },
        { ...entry, surface: "active", source: "catch_up", epochGeneration: "journal" },
      );
    const first = Promise.resolve(apply(0, aContext)).then(completed);
    await apply(1, bContext);
    expect(aApply).toHaveBeenCalledOnce();
    expect(bApply).toHaveBeenCalledOnce();
    const context = aApply.mock.calls[0]?.[1];
    expect(context?.epochGeneration).toBe("journal");
    expect(context?.isCurrent()).toBe(true);
    expect(completed).not.toHaveBeenCalled();
    useWorkspaceAuthStore.getState().removeSession(a.accountId);
    expect(context?.isCurrent()).toBe(false);
    pending.resolve();
    await first;
  } finally {
    await manager.stopAll();
  }
});

it("advances Workspace catch-up past a legacy account event while REST refreshes remain pending", async () => {
  const session = createSession("account-a");
  const context = toWorkspaceSessionContext(session);
  useWorkspaceAuthStore.setState({ sessions: [session], currentAccountId: session.accountId });
  const runtime = getCalendarRuntime(session, workspaceAuthLoginId(session));
  const closeCalendar = runtime.retainSurface();
  const pending = Promise.withResolvers<boolean>();
  const invalidate = vi.spyOn(runtime.events, "invalidate");
  const refresh = vi.spyOn(runtime.events, "refreshOpen").mockReturnValue(pending.promise);
  const actual = await vi.importActual<typeof WorkspaceRealtimeRuntime>(
    "~/platform/realtime/workspace-realtime-runtime.lib",
  );
  const cursors = createWorkspaceRealtimeBrowserCursorStorage();
  const before = { epochGeneration: "calendar-journal", epochVersion: 120 };
  cursors.writeSnapshotBoundary(session, before);
  const mockedCore = vi.mocked(createWorkspaceRealtimeTransportCore);
  const previousFactory = mockedCore.getMockImplementation();
  mockedCore.mockImplementation((options) =>
    actual.createWorkspaceRealtimeTransportCore({
      ...options,
      prepareSnapshots: () => Promise.resolve(before),
      getEventsPage(_client, query) {
        return Promise.resolve({
          items:
            query.afterEpochVersion === before.epochVersion
              ? [
                  {
                    schema_version: 1,
                    uuid: MESSAGE_UUID,
                    project_id: session.projectId,
                    user_uuid: session.userUuid,
                    epoch_version: 121,
                    created_at: DATE,
                    updated_at: DATE,
                    object_type: "calendar_event",
                    action: "deleted",
                    payload: {
                      kind: "calendar.event.deleted",
                      uuid: MESSAGE_UUID,
                      snapshot: { uuid: MESSAGE_UUID },
                    },
                  },
                  {
                    schema_version: 1,
                    uuid: TOPIC_UUID,
                    project_id: session.projectId,
                    user_uuid: session.userUuid,
                    epoch_version: 122,
                    created_at: DATE,
                    updated_at: DATE,
                    object_type: "external_account",
                    action: "updated",
                    payload: {
                      kind: "external_account.updated",
                      uuid: STREAM_UUID,
                      snapshot: { uuid: STREAM_UUID, provider: "caldav" },
                    },
                  },
                ]
              : [],
          nextPageMarker: null,
          pageLimit: 50,
        });
      },
      webSocketFactory: () => ({
        onopen: null,
        onmessage: null,
        onclose: null,
        onerror: null,
        send() {},
        close() {},
      }),
    }),
  );

  const manager = createWorkspaceSessionRuntimeManager(cursors);
  try {
    await manager.update([context], context.ownerKey);
    expect(invalidate).toHaveBeenCalledExactlyOnceWith({ kind: "deleted", id: MESSAGE_UUID });
    expect(cursors.read(session)).toEqual({ ...before, epochVersion: 122 });
    await vi.waitFor(() => {
      expect(refresh).toHaveBeenCalledOnce();
    });
    expect(cursors.read(session)).toEqual({ ...before, epochVersion: 122 });
  } finally {
    pending.resolve(true);
    closeCalendar();
    await manager.stopAll();
    if (previousFactory != null) mockedCore.mockImplementation(previousFactory);
    invalidate.mockRestore();
    refresh.mockRestore();
  }
});

function messageDto(session: WorkspaceAuthSession, content: string): WorkspaceMessengerMessageDto {
  return {
    uuid: MESSAGE_UUID,
    project_id: session.projectId,
    user_uuid: session.userUuid,
    stream_uuid: STREAM_UUID,
    topic_uuid: TOPIC_UUID,
    author_uuid: session.userUuid,
    payload: { kind: "markdown", content },
    read: true,
    starred: false,
    pinned: false,
    is_own: true,
    reactions: {},
    reaction_users: {},
    created_at: DATE,
    updated_at: DATE,
  };
}

function seedWarmModels(session: WorkspaceAuthSession) {
  const { ownerKey } = toWorkspaceSessionContext(session);
  const catalog = getMessengerStoreForOwner(ownerKey);
  const messages = getWorkspaceMessageStoreForOwner(ownerKey);
  if (catalog == null || messages == null) throw new Error("Missing authorized models");
  catalog.getState().replaceBootstrapState(ownerKey, {
    streams: [
      adaptMessengerStream({
        uuid: STREAM_UUID,
        project_id: session.projectId,
        user_uuid: session.userUuid,
        owner: session.userUuid,
        role: "owner",
        name: session.accountId,
        description: "",
        notification_mode: "all_messages",
        unread_count: 0,
        active_unread_count: 0,
        passive_unread_count: 0,
        invite_only: false,
        announce: false,
        private: false,
        is_archived: false,
        direct_user_uuid: null,
        created_at: DATE,
        updated_at: DATE,
      }),
    ],
    topics: [],
    streamBindings: [],
    folders: [],
    conversations: [],
  });
  messages.getState().replaceConversationWindow({
    conversationId: CONVERSATION,
    expectedRevision: null,
    capturedMutationRevision: 0,
    mode: "tail",
    anchorMessageUuid: null,
    markers: { beforePageMarker: null, afterPageMarker: null },
    messages: [adaptMessengerMessage(messageDto(session, session.accountId))],
  });
  return { catalog, messages };
}

function getScreenMessages() {
  const getRuntimeContext = () => useWorkspaceAuthStore.getState().getCurrentRuntimeContext();
  const runtimeContext = getRuntimeContext();
  if (runtimeContext == null) throw new Error("Missing screen context");
  return createMessages({ runtimeContext, getRuntimeContext });
}

it("keeps both transports and their same-UUID windows warm through A → B → A", async () => {
  const a = createSession("account-a");
  const b = createSession("account-b");
  const aContext = toWorkspaceSessionContext(a);
  const bContext = toWorkspaceSessionContext(b);
  useWorkspaceAuthStore.setState({ sessions: [a, b], currentAccountId: a.accountId });
  const aModels = seedWarmModels(a);
  const bModels = seedWarmModels(b);
  const manager = createWorkspaceSessionRuntimeManager(
    createWorkspaceRealtimeBrowserCursorStorage(),
  );
  const applierInputs = vi.mocked(createWorkspaceRealtimeTransportCore).mock.calls;
  const runtimes = vi.mocked(createWorkspaceRealtimeTransportCore).mock.results;
  const oldA = getScreenMessages();
  try {
    await manager.update([aContext, bContext], aContext.ownerKey);
    await applierInputs[1]?.[0].applier.applyEvent(
      {
        type: "message",
        kind: "message.updated",
        epoch_version: 11,
        message: {
          ...messageDto(b, "B updated in background"),
          updated_at: "2026-07-07T10:01:00Z",
        },
      },
      { ...bContext, surface: "background", source: "catch_up" },
    );
    expect(oldA.getWindow(CONVERSATION).messages[0]?.payload).toMatchObject({
      content: a.accountId,
    });
    expect(bModels.messages.getState().messagesById[MESSAGE_UUID]?.payload).toMatchObject({
      content: "B updated in background",
    });

    useWorkspaceAuthStore.getState().setCurrentAccountId(b.accountId);
    await manager.update([aContext, bContext], bContext.ownerKey);
    expect(getScreenMessages().getWindow(CONVERSATION).messages[0]?.payload).toMatchObject({
      content: "B updated in background",
    });
    await applierInputs[0]?.[0].applier.applyEvent(
      {
        type: "message",
        kind: "message.updated",
        epoch_version: 12,
        message: {
          ...messageDto(a, "A updated in background"),
          updated_at: "2026-07-07T10:01:00Z",
        },
      },
      { ...aContext, surface: "active", source: "catch_up" },
    );
    expect(aModels.messages.getState().messagesById[MESSAGE_UUID]?.payload).toMatchObject({
      content: "A updated in background",
    });
    expect(bModels.catalog.getState().lastEpochVersion).toBe(11);

    useWorkspaceAuthStore.getState().setCurrentAccountId(a.accountId);
    await manager.update([aContext, bContext], aContext.ownerKey);
    expect(oldA.getWindow(CONVERSATION).messages).toEqual([]);
    expect(getScreenMessages().getWindow(CONVERSATION).messages[0]?.payload).toMatchObject({
      content: "A updated in background",
    });
    expect(runtimes[0]?.value.start).toHaveBeenCalledOnce();
    expect(runtimes[1]?.value.start).toHaveBeenCalledOnce();

    useWorkspaceAuthStore.getState().removeSession(b.accountId);
    await manager.update([aContext], aContext.ownerKey);
    expect(runtimes[0]?.value.stop).not.toHaveBeenCalled();
    expect(runtimes[1]?.value.stop).toHaveBeenCalledWith("manager_remove");
    expect(getWorkspaceMessageStoreForOwner(bContext.ownerKey)).toBeNull();
    expect(getMessengerStoreForOwner(aContext.ownerKey)).toBe(aModels.catalog);
  } finally {
    await manager.stopAll();
  }
});

it("rejects a late screen history response after A → B → A, with identical conversation UUIDs", async () => {
  const a = createSession("account-a");
  const b = createSession("account-b");
  useWorkspaceAuthStore.setState({ sessions: [a, b], currentAccountId: a.accountId });
  const aModels = seedWarmModels(a);
  const bModels = seedWarmModels(b);
  const getRuntimeContext = () => useWorkspaceAuthStore.getState().getCurrentRuntimeContext();
  const runtimeContext = getRuntimeContext();
  if (runtimeContext == null) throw new Error("Missing old screen");
  let release: (() => void) | undefined;
  const response = new Promise<void>((resolve) => {
    release = resolve;
  });
  const loadPage = vi.fn(async () => {
    await response;
    return { items: [messageDto(a, "stale A history")], nextPageMarker: null, pageLimit: 50 };
  });
  const loading = loadMessengerConversationMessages({
    runtimeContext,
    getRuntimeContext,
    conversationId: CONVERSATION,
    store: aModels.messages,
    client: { getMessagesPage: loadPage },
    cache: {
      readConversationMessageWindow: () =>
        Promise.resolve({ messages: [], window: null, nextPageMarker: null, hasMore: false }),
    },
  });
  await vi.waitFor(() => expect(loadPage).toHaveBeenCalledOnce());
  useWorkspaceAuthStore.getState().setCurrentAccountId(b.accountId);
  useWorkspaceAuthStore.getState().setCurrentAccountId(a.accountId);
  release?.();
  await expect(loading).resolves.toMatchObject({ status: "skipped", reason: "stale-owner" });
  expect(aModels.messages.getState().messagesById[MESSAGE_UUID]?.payload).toMatchObject({
    content: a.accountId,
  });
  expect(bModels.messages.getState().messagesById[MESSAGE_UUID]?.payload).toMatchObject({
    content: b.accountId,
  });
});

it("keeps applying A events while B recovers a pruned cursor into its own model", async () => {
  const a = createSession("account-a");
  const b = createSession("account-b");
  const aContext = toWorkspaceSessionContext(a);
  const bContext = toWorkspaceSessionContext(b);
  useWorkspaceAuthStore.setState({ sessions: [a, b], currentAccountId: a.accountId });
  const aModels = seedWarmModels(a);
  const bModels = seedWarmModels(b);
  const actual = await vi.importActual<
    typeof import("~/platform/realtime/workspace-realtime-runtime.lib")
  >("~/platform/realtime/workspace-realtime-runtime.lib");
  const cursors = createWorkspaceRealtimeBrowserCursorStorage();
  const cursor = (epochVersion: number) => ({ epochGeneration: "generation", epochVersion });
  cursors.write(a, cursor(120));
  cursors.write(b, cursor(200));
  let releaseSnapshot: (() => void) | undefined;
  const pendingSnapshot = new Promise<void>((resolve) => {
    releaseSnapshot = resolve;
  });
  const bStreams = vi.fn(async () => {
    await pendingSnapshot;
    return [];
  });
  let replayA = false;
  const event = (
    session: WorkspaceAuthSession,
    epochVersion: number,
    content: string,
  ): WorkspaceMessengerRealtimeEventDto => ({
    schema_version: 1,
    uuid: MESSAGE_UUID,
    project_id: session.projectId,
    user_uuid: session.userUuid,
    epoch_version: epochVersion,
    created_at: DATE,
    updated_at: DATE,
    object_type: "message",
    action: epochVersion === 301 ? "created" : "updated",
    payload: {
      kind: epochVersion === 301 ? "message.created" : "message.updated",
      ...messageDto(session, content),
      updated_at: "2026-07-07T10:01:00Z",
    },
  });

  const mockedCore = vi.mocked(createWorkspaceRealtimeTransportCore);
  const previousFactory = mockedCore.getMockImplementation();
  mockedCore.mockImplementation((options) => {
    const isA = options.clientOptions.projectId === a.projectId;
    return actual.createWorkspaceRealtimeTransportCore({
      ...options,
      reconnectDelayMs: () => 1,
      webSocketFactory: () => ({
        onopen: null,
        onmessage: null,
        onclose: null,
        onerror: null,
        send() {},
        close() {},
      }),
      async prepareSnapshots(context, { savedCursor, resetRequired }) {
        if (!resetRequired && savedCursor != null) return savedCursor;
        const result = await prepareMessengerSessionSnapshot({
          runtimeContext: b,
          getRuntimeContext: () => useWorkspaceAuthStore.getState().getRuntimeContextForOwner(b),
          signal: context.signal,
          surface: "background",
          reset: true,
          client: {
            getStreams: bStreams,
            getTopics: () => Promise.resolve([]),
            getFolders: () => Promise.resolve([]),
          },
        });
        if (result.status !== "applied") throw new Error("B recovery did not apply");
        return cursor(300);
      },
      getEventsPage(_client, query) {
        const after = query.afterEpochVersion ?? 0;
        if (!isA && after === 200) {
          return Promise.reject(
            new MessengerApiError("cursor expired", 410, {
              type: "EventsCursorExpiredError",
              code: 410,
              error: "epoch_pruned",
              message: "fixture cursor expired",
              reason: "epoch_pruned",
              epoch_generation: "generation",
              current_epoch_version: 300,
              minimum_epoch_version: 250,
            }),
          );
        }
        const items =
          isA && replayA && after === 120
            ? [event(a, 121, "A advanced during recovery")]
            : !isA && after === 300
              ? [event(b, 301, "B catch-up on new boundary")]
              : [];
        return Promise.resolve({ items, nextPageMarker: null, pageLimit: 50 });
      },
    });
  });
  const manager = createWorkspaceSessionRuntimeManager(cursors);
  const starting = manager.update([aContext, bContext], aContext.ownerKey);
  try {
    await vi.waitFor(() => expect(bStreams).toHaveBeenCalledOnce());
    expect(cursors.isSnapshotResetRequired(b)).toBe(true);
    expect(cursors.read(a)).toEqual(cursor(120));
    replayA = true;
    const active = mockedCore.mock.results[0]?.value;
    await active?.reconnect("test_owner_a");
    expect(cursors.read(a)).toEqual(cursor(121));
    expect(aModels.messages.getState().messagesById[MESSAGE_UUID]?.payload).toMatchObject({
      content: "A advanced during recovery",
    });
    expect(cursors.isSnapshotResetRequired(b)).toBe(true);

    releaseSnapshot?.();
    await starting;
    await vi.waitFor(() => expect(cursors.read(b)).toEqual(cursor(301)));
    expect(bModels.catalog.getState().lastEpochVersion).toBe(301);
    expect(bModels.messages.getState().messagesById[MESSAGE_UUID]?.payload).toMatchObject({
      content: "B catch-up on new boundary",
    });
    expect(aModels.catalog.getState().lastEpochVersion).toBe(121);
    expect(aModels.messages.getState().conversationWindowsById[CONVERSATION]?.messageUuids).toEqual(
      [MESSAGE_UUID],
    );
    expect(bModels.messages.getState().conversationWindowsById[CONVERSATION]).toBeUndefined();
  } finally {
    releaseSnapshot?.();
    await manager.stopAll();
    if (previousFactory != null) mockedCore.mockImplementation(previousFactory);
  }
});

it("fences an old background transport when auth publishes tokens before reconciliation", async () => {
  const active = createSession("account-a");
  const background = createSession("account-b");
  const activeContext = toWorkspaceSessionContext(active);
  const backgroundContext = toWorkspaceSessionContext(background);
  useWorkspaceAuthStore.setState({
    sessions: [active, background],
    currentAccountId: active.accountId,
  });
  const manager = createWorkspaceSessionRuntimeManager(
    createWorkspaceRealtimeBrowserCursorStorage(),
  );
  try {
    await manager.update([activeContext, backgroundContext], activeContext.ownerKey);
    const calls = vi.mocked(createWorkspaceRealtimeTransportCore).mock.calls;
    const first = calls[0]?.[0];
    const second = calls[1]?.[0];
    expect(first?.isOwnerCurrent?.(activeContext.owner)).toBe(true);
    expect(second?.isOwnerCurrent?.(backgroundContext.owner)).toBe(true);

    // Credential rotation invalidates only B. The selected owner A stays valid.
    useWorkspaceAuthStore
      .getState()
      .updateTokens(background.accountId, { accessToken: "rotated-token" });
    const rotated = useWorkspaceAuthStore.getState().sessions[1];
    expect(rotated?.runtimeGeneration).not.toBe(background.runtimeGeneration);
    expect(second?.isOwnerCurrent?.(backgroundContext.owner)).toBe(false);
    expect(first?.isOwnerCurrent?.(activeContext.owner)).toBe(true);
    if (rotated == null) throw new Error("Missing rotated background session");

    await manager.update(
      [activeContext, toWorkspaceSessionContext(rotated)],
      activeContext.ownerKey,
    );
    expect(calls[2]?.[0].isOwnerCurrent?.(toWorkspaceSessionContext(rotated).owner)).toBe(true);
    expect(second?.isOwnerCurrent?.(backgroundContext.owner)).toBe(false);
  } finally {
    await manager.stopAll();
  }
});

it("keeps background sync running while the selected account reauthorizes", async () => {
  const selected = createSession("account-a");
  const background = createSession("account-b");
  const selectedContext = toWorkspaceSessionContext(selected);
  const backgroundContext = toWorkspaceSessionContext(background);
  useWorkspaceAuthStore.setState({
    sessions: [selected, background],
    currentAccountId: selected.accountId,
  });
  const manager = createWorkspaceSessionRuntimeManager(
    createWorkspaceRealtimeBrowserCursorStorage(),
  );
  const transports = vi.mocked(createWorkspaceRealtimeTransportCore);
  try {
    await manager.update([selectedContext, backgroundContext], selectedContext.ownerKey);

    useWorkspaceAuthStore.getState().requireReauthorization(selected.accountId);
    const locked = useWorkspaceAuthStore.getState().reauthRequiredAccounts[0];
    if (locked == null) throw new Error("Missing saved account");
    expect(transports.mock.calls[0]?.[0].isOwnerCurrent?.(selectedContext.owner)).toBe(false);
    expect(transports.mock.calls[1]?.[0].isOwnerCurrent?.(backgroundContext.owner)).toBe(true);

    await manager.update([backgroundContext], null);
    expect(transports.mock.results[0]?.value.stop).toHaveBeenCalledWith("manager_remove");
    expect(transports.mock.results[1]?.value.stop).not.toHaveBeenCalled();

    const auth = useWorkspaceAuthStore.getState();
    expect(auth.restoreReauthorizedSession(locked, { ...selected, accessToken: "new-token" })).toBe(
      true,
    );
    const restored = useWorkspaceAuthStore.getState().getCurrentSession();
    if (restored == null) throw new Error("Missing restored session");
    const restoredContext = toWorkspaceSessionContext(restored);
    expect(restoredContext.ownerKey).toBe(selectedContext.ownerKey);
    await manager.update([backgroundContext, restoredContext], restoredContext.ownerKey);
    expect(transports).toHaveBeenCalledTimes(3);
    expect(transports.mock.calls[2]?.[0].isOwnerCurrent?.(restoredContext.owner)).toBe(true);
    expect(transports.mock.results[1]?.value.start).toHaveBeenCalledTimes(1);
  } finally {
    await manager.stopAll();
  }
});
