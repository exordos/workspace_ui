import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getSelectedWorkspaceMessageStore,
  getWorkspaceMessageStoreForOwner,
  selectWorkspaceMessagesForConversation,
  useWorkspaceMessageStore,
} from "~/applications/messenger/model/messages/message.model";
import {
  useWorkspaceAuthStore,
  type WorkspaceAuthSession,
} from "~/entities/workspace-auth/workspace-auth.model";
import type {
  WorkspaceRealtimeEventContext,
  WorkspaceRealtimeRuntimeOwner,
} from "~/platform/realtime/workspace-realtime-runtime.lib";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import { isWorkspaceMessengerMessageDto } from "~/shared/api/messenger.types";
import type {
  WorkspaceMessengerFolderDto,
  WorkspaceMessengerMessageDto,
  WorkspaceMessengerStreamBindingDto,
  WorkspaceMessengerStreamDto,
  WorkspaceMessengerTopicDto,
  WorkspaceRealtimeEvent,
} from "~/shared/api/messenger.types";
import { subscribeWorkspaceFileResourceInvalidation } from "~/shared/lib/workspace-file-loader.lib";
import {
  selectMessengerSidebarFolders,
  selectMessengerSidebarStreams,
} from "../../features/sidebar/messenger-sidebar.lib";
import { repairDeletedMessagePointers } from "../../model/chats/messenger-deleted-message-pointer-repair.lib";
import { MESSENGER_ALL_CHATS_FOLDER_UUID } from "../../model/chats/messenger-folder-system-type.lib";
import {
  getMessengerStoreForOwner,
  getSelectedMessengerStore,
  selectMessengerFolders,
  selectMessengerSidebarConversations,
  useMessengerStore,
} from "../../model/chats/messenger.model";
import { applyMessengerMessageWindow } from "../../model/messages/history/messenger-messages-loader.lib";
import { createMessages } from "../../model/messages/messages";
import { adaptMessengerMessage } from "../../model/messages/messenger-message-adapter.lib";
import {
  clearMessengerReadBoundariesForOwner,
  readMessengerReadBoundary,
} from "../../model/messages/messenger-read-boundary.lib";
import { useMessengerOutboxStore } from "../../model/messages/outgoing/messenger-outbox.model";
import { useMessengerBackgroundProjectionStore } from "./messenger-background-projection.model";
import {
  createMessengerRealtimeApplier,
  type MessengerRealtimeApplierOptions,
} from "./messenger-realtime-applier.lib";
import type { MessengerMessage } from "../../model/messenger.types";

const ACCOUNT_A = "account-a";
const INSTANCE_A = "instance-a";
const ORGANIZATION_A = "organization-a";
const PROJECT_A = "22222222-2222-4222-8222-222222222222";
const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "99999999-9999-4999-8999-999999999999";
const STREAM_A = "75309057-419c-4b12-a7c1-3932429ec4a6";
const STREAM_B = "37a28696-153d-431e-a5fb-36f0c0209765";
const STREAM_BINDING_A = "ea4364f4-96e3-4b33-b80d-fd53e5697151";
const TOPIC_A = "4ec0b996-b778-45f8-8ef4-ef863be0c047";
const TOPIC_B = "ed25f944-8106-4386-b2f9-65e9db32d465";
const FOLDER_A = "50ecadd0-9823-4d97-b54c-806cc672c210";
const FOLDER_ITEM_A = "9f41b1a7-77f9-4c12-bdc6-d3cebc5dbf50";
const FOLDER_ITEM_B = "5f5b9a9d-0e57-4775-849b-c8308f95a809";
const MESSAGE_A = "a93dca35-3061-4748-bda4-7f6f8c660ea5";
const MESSAGE_B = "78105b9e-f1ac-41f1-baf5-2975486cc7dc";
const MESSAGE_C = "cc10bcd3-8d5b-45bc-9960-40f1cf7a04de";
const DATE = "2026-06-22T10:10:00Z";
const DATE_MIDDLE = "2026-06-22T10:15:00Z";
const DATE_LATER = "2026-06-22T10:20:00Z";
type RealtimeUserPayload = Extract<WorkspaceRealtimeEvent, { kind: "user.updated" }>["user"];

function createOwner(overrides: Partial<WorkspaceRealtimeRuntimeOwner> = {}) {
  return {
    accountId: ACCOUNT_A,
    instanceId: INSTANCE_A,
    organizationId: ORGANIZATION_A,
    projectId: PROJECT_A,
    userUuid: USER_A,
    runtimeGeneration: 1,
    ...overrides,
  };
}

// These selected-store fixtures predate auth. The background cases use authorized owner stores.
function createSelectedModelApplier(options: MessengerRealtimeApplierOptions = {}) {
  return createMessengerRealtimeApplier({
    requireOwnerCatalog: false,
    getModel: () => ({
      catalog: getSelectedMessengerStore(),
      messages: getSelectedWorkspaceMessageStore(),
    }),
    ...options,
  });
}

function authorizeBackgroundModel(owner: WorkspaceRealtimeRuntimeOwner) {
  const session: WorkspaceAuthSession = {
    ...owner,
    organizationOrigin: "https://background.example.invalid",
    accessToken: "test-token",
    login: "tester",
    profile: {
      uuid: owner.userUuid,
      username: "tester",
      firstName: null,
      lastName: null,
      email: null,
    },
  };
  useWorkspaceAuthStore.setState(({ sessions }) => ({ sessions: [...sessions, session] }));
  const ownerKey = workspaceRuntimeOwnerKey(owner);
  const catalog = getMessengerStoreForOwner(ownerKey);
  const messages = getWorkspaceMessageStoreForOwner(ownerKey);
  if (catalog == null || messages == null) throw new Error("Missing authorized test model");
  catalog.getState().replaceBootstrapState(ownerKey, {
    streams: [],
    topics: [],
    streamBindings: [],
    folders: [],
    conversations: [],
  });
  return { catalog, messages };
}

function createContext(
  owner = createOwner(),
  overrides: Partial<WorkspaceRealtimeEventContext> = {},
): WorkspaceRealtimeEventContext {
  return {
    owner,
    ownerKey: workspaceRuntimeOwnerKey(owner),
    surface: "active",
    source: "websocket",
    notificationsEnabled: true,
    ...overrides,
  };
}

function createStreamDto(
  overrides: Partial<WorkspaceMessengerStreamDto> = {},
): WorkspaceMessengerStreamDto {
  return {
    uuid: STREAM_A,
    name: "Engineering",
    description: "Engineering workspace",
    project_id: PROJECT_A,
    owner: USER_A,
    user_uuid: USER_A,
    role: "owner",
    notification_mode: "all_messages",
    unread_count: 3,
    active_unread_count: 3,
    passive_unread_count: 0,
    source_name: "native",
    invite_only: false,
    announce: false,
    private: false,
    is_archived: false,
    direct_user_uuid: null,
    created_at: DATE,
    updated_at: DATE,
    ...overrides,
  };
}

function createStreamBindingDto(
  overrides: Partial<WorkspaceMessengerStreamBindingDto> = {},
): WorkspaceMessengerStreamBindingDto {
  return {
    uuid: STREAM_BINDING_A,
    project_id: PROJECT_A,
    stream_uuid: STREAM_A,
    user_uuid: USER_A,
    who_uuid: USER_A,
    role: "owner",
    notification_mode: "all_messages",
    created_at: DATE,
    updated_at: DATE,
    ...overrides,
  };
}

function createTopicDto(
  overrides: Partial<WorkspaceMessengerTopicDto> = {},
): WorkspaceMessengerTopicDto {
  return {
    uuid: TOPIC_A,
    project_id: PROJECT_A,
    name: "Releases",
    stream_uuid: STREAM_A,
    user_uuid: USER_A,
    unread_count: 2,
    active_unread_count: 2,
    passive_unread_count: 0,
    is_default: false,
    is_done: false,
    notification_mode: "default",
    created_at: DATE,
    updated_at: DATE,
    ...overrides,
  };
}

function createMessageDto(
  overrides: Partial<WorkspaceMessengerMessageDto> = {},
): WorkspaceMessengerMessageDto {
  return {
    uuid: MESSAGE_A,
    project_id: PROJECT_A,
    stream_uuid: STREAM_A,
    topic_uuid: TOPIC_A,
    author_uuid: USER_A,
    payload: {
      kind: "markdown",
      content: "Hello, workspace",
    },
    user_uuid: USER_A,
    read: true,
    pinned: false,
    starred: false,
    is_own: true,
    reactions: {},
    reaction_users: {},
    created_at: DATE,
    updated_at: DATE,
    ...overrides,
  };
}

function createUserDto(overrides: Partial<RealtimeUserPayload> = {}): RealtimeUserPayload {
  return {
    uuid: USER_A,
    username: "alice",
    source: "iam",
    avatar: `urn:gavatar:${USER_A}`,
    status: "active",
    status_emoji: null,
    status_text: null,
    first_name: "Alice",
    last_name: "Smith",
    email: "alice@example.com",
    last_ping_at: DATE,
    created_at: DATE,
    updated_at: DATE,
    ...overrides,
  };
}

function createFolderDto(
  overrides: Partial<WorkspaceMessengerFolderDto> = {},
): WorkspaceMessengerFolderDto {
  return {
    uuid: FOLDER_A,
    project_id: PROJECT_A,
    user_uuid: USER_A,
    title: "Inbox",
    background_color_value: null,
    unread_count: 3,
    system_type: "created",
    folder_items: [
      {
        uuid: FOLDER_ITEM_A,
        project_id: PROJECT_A,
        folder_uuid: FOLDER_A,
        user_uuid: USER_A,
        stream_uuid: STREAM_A,
        chat_type: "stream",
        order_index: 10,
        pinned_at: null,
        unread_count: 3,
        active_unread_count: 3,
        passive_unread_count: 0,
        created_at: DATE,
        updated_at: DATE,
      },
    ],
    created_at: DATE,
    updated_at: DATE,
    ...overrides,
  };
}

async function applyStreamAndTopicSnapshot(
  applier: ReturnType<typeof createSelectedModelApplier>,
  context: WorkspaceRealtimeEventContext,
  options: {
    stream?: Partial<WorkspaceMessengerStreamDto>;
    topic?: Partial<WorkspaceMessengerTopicDto>;
    streamEpoch?: number;
    topicEpoch?: number;
  } = {},
): Promise<void> {
  await applier.applyEvent(
    {
      epoch_version: options.streamEpoch ?? 1,
      type: "stream",
      kind: "stream.created",
      stream: createStreamDto(options.stream),
    },
    context,
  );
  await applier.applyEvent(
    {
      epoch_version: options.topicEpoch ?? 2,
      type: "topic",
      kind: "topic.created",
      topic: createTopicDto(options.topic),
    },
    context,
  );
}

describe("messenger realtime owner applier", () => {
  afterEach(() => {
    useWorkspaceAuthStore.setState({ sessions: [], currentAccountId: null });
  });

  beforeEach(() => {
    clearMessengerReadBoundariesForOwner(createContext().ownerKey);
    useMessengerStore.getState().clear();
    useWorkspaceMessageStore.getState().setOwner(null, false);
    useWorkspaceMessageStore.getState().clear();
    useMessengerOutboxStore.getState().clear();
    useMessengerBackgroundProjectionStore.getState().clear();
  });

  it("keeps the latest channel avatar or explicit reset across partial and older stream events", async () => {
    const context = createContext();
    useMessengerStore.getState().startBootstrap(context.ownerKey);
    const upsertCachedStream = vi.fn();
    const applier = createSelectedModelApplier({ cache: { upsertCachedStream } });
    const first = `urn:image:${TOPIC_A}`;
    const next = `urn:image:${TOPIC_B}`;
    for (const [epoch, avatar, revision, expected] of [
      [10, first, 1, first],
      [11, next, 2, next],
      [12, undefined, 3, next],
      [13, null, 4, null],
      [14, first, 1, null],
    ] as const) {
      await applier.applyEvent(
        {
          epoch_version: epoch,
          type: "stream",
          kind: "stream.updated",
          stream: createStreamDto({ avatar, updated_at: `2026-06-22T10:10:00.00000${revision}Z` }),
        },
        context,
      );
      expect(useMessengerStore.getState().streamsById[STREAM_A]?.avatarUrn).toBe(expected);
      expect(upsertCachedStream).toHaveBeenLastCalledWith(
        context.ownerKey,
        expect.objectContaining({ avatarUrn: expected }),
        expect.anything(),
      );
    }
  });

  it("carries the newest stream key sharing policy into the catalog and cache", async () => {
    const context = createContext();
    const store = useMessengerStore.getState();
    store.startBootstrap(context.ownerKey);
    const upsertCachedStream = vi.fn();
    const applier = createSelectedModelApplier({ cache: { upsertCachedStream } });
    for (const [index, checked, timestamp, expected] of [
      [10, false, "2026-06-22T10:10:00.000002Z", false],
      [11, true, "2026-06-22T10:10:00.000001Z", false],
      [12, undefined, "2026-06-22T10:10:00.000002Z", false],
      [13, true, "2026-06-22T10:10:00.000003Z", true],
    ] as const) {
      await applier.applyEvent(
        {
          epoch_version: index,
          type: "stream",
          kind: "stream.updated",
          stream: createStreamDto({
            encryption: true,
            allow_key_sharing_by_holders: checked,
            updated_at: timestamp,
          }),
        },
        context,
      );
      expect(useMessengerStore.getState().streamsById[STREAM_A]?.allowKeySharingByHolders).toBe(
        expected,
      );
      expect(upsertCachedStream).toHaveBeenLastCalledWith(
        context.ownerKey,
        expect.objectContaining({ allowKeySharingByHolders: expected }),
        { shouldApply: expect.any(Function) },
      );
    }
  });

  it("settles an outgoing message created outside the active chat route", () => {
    const context = createContext();
    const outgoing = useMessengerOutboxStore.getState().enqueueOutgoingMessage({
      ownerKey: context.ownerKey,
      conversationId: `topic:${STREAM_A}:${TOPIC_B}`,
      projectId: PROJECT_A,
      streamUuid: STREAM_A,
      topicUuid: TOPIC_B,
      authorUuid: USER_A,
      markdown: "Sent elsewhere",
      status: "sending",
      includeStreamConversation: false,
    });
    const applier = createSelectedModelApplier({
      cache: { writeConversationMessagePage: vi.fn(), writeRealtimeCursor: vi.fn() },
    });

    applier.applyEvent(
      {
        epoch_version: 10,
        type: "message",
        kind: "message.created",
        message: createMessageDto({
          uuid: outgoing.placementUuid,
          topic_uuid: TOPIC_B,
          payload: { kind: "markdown", content: outgoing.markdown },
        }),
      },
      context,
    );

    expect(useWorkspaceMessageStore.getState().messagesById[outgoing.placementUuid]).toBeDefined();
    expect(
      useMessengerOutboxStore.getState().outgoingMessagesByPlacementUuid[outgoing.placementUuid],
    ).toBeUndefined();
  });

  it.each(["single", "batch"] as const)(
    "keeps catalog, outbox and cache order for an active %s create",
    async (mode) => {
      const batch = mode === "batch";
      const context = createContext(createOwner(), {
        source: batch ? "catch_up" : "websocket",
        notificationsEnabled: !batch,
      });
      useMessengerStore.getState().startBootstrap(context.ownerKey);
      useWorkspaceMessageStore.getState().setOwner(context.ownerKey, false);
      let releaseMessages: (() => void) | undefined;
      const messagesWritten = new Promise<void>((resolve) => {
        releaseMessages = resolve;
      });
      const writeCreatedMessages = vi.fn(() => messagesWritten);
      const writeRealtimeCursor = vi.fn();
      const applier = createSelectedModelApplier({
        cache: { writeCreatedMessages, writeRealtimeCursor },
      });
      await applyStreamAndTopicSnapshot(applier, context);
      writeRealtimeCursor.mockClear();
      const previousEpoch = useMessengerStore.getState().lastEpochVersion;
      const readProjection = () =>
        useMessengerBackgroundProjectionStore.getState().projectionsByOwnerKey[context.ownerKey];
      const previousProjection = readProjection();
      const outgoing = useMessengerOutboxStore.getState().enqueueOutgoingMessage({
        ownerKey: context.ownerKey,
        conversationId: `topic:${STREAM_A}:${TOPIC_A}`,
        projectId: PROJECT_A,
        streamUuid: STREAM_A,
        topicUuid: TOPIC_A,
        authorUuid: USER_A,
        markdown: "Pending delivery",
        status: "sending",
        includeStreamConversation: false,
      });
      const readOutgoing = () =>
        useMessengerOutboxStore.getState().outgoingMessagesByPlacementUuid[outgoing.placementUuid];
      const pointerPublished = vi.fn();
      const unsubscribe = useMessengerStore.subscribe((state, previous) => {
        if (
          state.topicsById[TOPIC_A]?.lastMessageUuid === outgoing.placementUuid &&
          previous.topicsById[TOPIC_A]?.lastMessageUuid !== outgoing.placementUuid
        ) {
          pointerPublished({
            body: useWorkspaceMessageStore.getState().messagesById[outgoing.placementUuid],
            outgoing: readOutgoing(),
          });
        }
      });
      const event = {
        epoch_version: 12,
        type: "message",
        kind: "message.created",
        message: createMessageDto({
          uuid: outgoing.placementUuid,
          payload: { kind: "markdown", content: outgoing.markdown },
          created_at: DATE_LATER,
        }),
      } satisfies WorkspaceRealtimeEvent;
      const olderEvent = {
        ...event,
        epoch_version: 13,
        message: createMessageDto({ uuid: MESSAGE_B, created_at: DATE_MIDDLE }),
      };
      const lastEpoch = batch ? olderEvent.epoch_version : event.epoch_version;
      const completed = vi.fn();
      const application = Promise.resolve(
        batch
          ? applier.applyEvents?.([event, olderEvent], context)
          : applier.applyEvent(event, context),
      ).then(completed);

      try {
        await vi.waitFor(() => expect(writeCreatedMessages).toHaveBeenCalledOnce());
        expect(pointerPublished).toHaveBeenCalledExactlyOnceWith({
          body: expect.objectContaining({ uuid: outgoing.placementUuid }),
          outgoing: batch ? outgoing : undefined,
        });
        expect(readOutgoing()).toBeUndefined();
        expect(writeCreatedMessages).toHaveBeenCalledWith(
          context.ownerKey,
          batch
            ? [
                expect.objectContaining({ uuid: outgoing.placementUuid }),
                expect.objectContaining({ uuid: MESSAGE_B }),
              ]
            : [expect.objectContaining({ uuid: outgoing.placementUuid })],
          batch ? lastEpoch : undefined,
          expect.any(Function),
        );
        expect(writeRealtimeCursor).not.toHaveBeenCalled();
        expect(useMessengerStore.getState().lastEpochVersion).toBe(previousEpoch);
        expect(readProjection()).toBe(previousProjection);
        expect(completed).not.toHaveBeenCalled();
      } finally {
        unsubscribe();
        releaseMessages?.();
        await application;
      }

      expect(useMessengerStore.getState().lastEpochVersion).toBe(lastEpoch);
      expect(readProjection()?.lastEpochVersion).toBe(lastEpoch);
      if (batch) expect(writeRealtimeCursor).not.toHaveBeenCalled();
      else
        expect(writeRealtimeCursor).toHaveBeenCalledExactlyOnceWith(
          context.ownerKey,
          lastEpoch,
          expect.any(Function),
        );
    },
  );

  it.each(["moved", "deleted"] as const)(
    "accepts the original receipt for a %s message without projecting its stale create",
    async (change) => {
      const batch = change === "deleted";
      const context = createContext(createOwner(), {
        source: batch ? "catch_up" : "websocket",
        notificationsEnabled: !batch,
      });
      useMessengerStore.getState().startBootstrap(context.ownerKey);
      useWorkspaceMessageStore.getState().setOwner(context.ownerKey, false);
      const writeCreatedMessages = vi.fn();
      const writeRealtimeCursor = vi.fn();
      const onMessageCreated = vi.fn();
      const applier = createSelectedModelApplier({
        cache: { writeCreatedMessages, writeRealtimeCursor },
        onMessageCreated,
      });
      await applyStreamAndTopicSnapshot(applier, context);
      writeRealtimeCursor.mockClear();
      const readProjection = () =>
        useMessengerBackgroundProjectionStore.getState().projectionsByOwnerKey[context.ownerKey];
      const previousProjection = readProjection();
      const keyUuid = MESSAGE_C;
      const outgoing = useMessengerOutboxStore.getState().enqueueOutgoingMessage({
        ownerKey: context.ownerKey,
        conversationId: `topic:${STREAM_A}:${TOPIC_A}`,
        projectId: PROJECT_A,
        streamUuid: STREAM_A,
        topicUuid: TOPIC_A,
        authorUuid: USER_A,
        markdown: "Pending delivery",
        status: "sending",
        includeStreamConversation: false,
        encryption: {
          keyUuid,
          deviceId: "device-a",
          payload: { kind: "e2ee", keyUuid, content: { bytes: new Uint8Array([1, 2, 3]) } },
        },
      });
      const receipt = createMessageDto({
        uuid: outgoing.placementUuid,
        payload: { kind: "e2ee", key_uuid: keyUuid, content: "AQID" },
      });
      if (change === "moved") {
        useWorkspaceMessageStore.getState().applyLiveCreatedMessage(
          adaptMessengerMessage({
            ...receipt,
            topic_uuid: TOPIC_B,
            payload: { kind: "e2ee", key_uuid: keyUuid, content: "BAUG" },
          }),
        );
      } else {
        useWorkspaceMessageStore.getState().removeMessage(receipt.uuid);
      }
      const canonical = useWorkspaceMessageStore.getState().messagesById[receipt.uuid];
      const event = {
        type: "message",
        kind: "message.created",
        epoch_version: 12,
        message: receipt,
      } as const;
      if (batch) {
        await applier.applyEvents?.([event], context);
        expect(writeCreatedMessages).toHaveBeenCalledExactlyOnceWith(
          context.ownerKey,
          [],
          event.epoch_version,
          expect.any(Function),
        );
        expect(writeRealtimeCursor).not.toHaveBeenCalled();
      } else {
        await applier.applyEvent(event, context);
        expect(writeCreatedMessages).not.toHaveBeenCalled();
        expect(writeRealtimeCursor).toHaveBeenCalledExactlyOnceWith(
          context.ownerKey,
          event.epoch_version,
          expect.any(Function),
        );
      }
      expect(useWorkspaceMessageStore.getState().messagesById[receipt.uuid]).toBe(canonical);
      expect(
        useMessengerOutboxStore.getState().outgoingMessagesByPlacementUuid[receipt.uuid],
      ).toBeUndefined();
      expect(readProjection()).toBe(previousProjection);
      expect(onMessageCreated).not.toHaveBeenCalled();
      expect(useMessengerStore.getState().lastEpochVersion).toBe(event.epoch_version);
    },
  );

  it("retries a catch-up cache transaction with the fresh neighbors of an edited create", async () => {
    const context = createContext(createOwner(), {
      source: "catch_up",
      notificationsEnabled: false,
    });
    useMessengerStore.getState().startBootstrap(context.ownerKey);
    useWorkspaceMessageStore.getState().setOwner(context.ownerKey, false);
    let resume: (() => void) | undefined;
    const paused = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const cacheCommit = vi.fn();
    const writeCreatedMessages = vi.fn(
      async (
        _owner: string,
        _messages: readonly MessengerMessage[],
        _epoch: number | undefined,
        isCurrent: () => boolean,
      ) => {
        if (writeCreatedMessages.mock.calls.length === 1) await paused;
        cacheCommit(isCurrent());
      },
    );
    const applier = createSelectedModelApplier({ cache: { writeCreatedMessages } });
    const old = createMessageDto();
    const fresh = createMessageDto({ uuid: MESSAGE_B, created_at: DATE_LATER });
    const application = applier.applyEvents?.(
      [
        { type: "message", kind: "message.created", epoch_version: 10, message: old },
        { type: "message", kind: "message.created", epoch_version: 11, message: fresh },
      ],
      context,
    );
    try {
      await vi.waitFor(() => expect(writeCreatedMessages).toHaveBeenCalledOnce());
      expect(useMessengerStore.getState().lastEpochVersion).toBeNull();
      const edited = adaptMessengerMessage({
        ...old,
        updated_at: DATE_LATER,
        payload: { kind: "markdown", content: "Edited during the IndexedDB transaction" },
      });
      useWorkspaceMessageStore.getState().applyLiveKnownBodyMutation(edited);
    } finally {
      resume?.();
      await application;
    }
    expect(cacheCommit.mock.calls).toEqual([[false], [true]]);
    expect(writeCreatedMessages).toHaveBeenNthCalledWith(
      2,
      context.ownerKey,
      [expect.objectContaining({ uuid: fresh.uuid })],
      11,
      expect.any(Function),
    );
    expect(useMessengerStore.getState().lastEpochVersion).toBe(11);
    const projection =
      useMessengerBackgroundProjectionStore.getState().projectionsByOwnerKey[context.ownerKey];
    expect(projection?.messageIdSnapshotsById[old.uuid]).toBeUndefined();
    expect(projection?.messageIdSnapshotsById[fresh.uuid]).toBeDefined();
  });

  it("advances a read boundary and marks the loaded topic prefix", () => {
    const context = createContext();
    const cache = {
      advanceReadBoundary: vi.fn(),
      patchCachedMessage: vi.fn(),
      writeRealtimeCursor: vi.fn(),
    };
    const onMessageCreated = vi.fn();
    const applier = createSelectedModelApplier({ cache, onMessageCreated });
    useMessengerStore.getState().startBootstrap(context.ownerKey);

    for (const [uuid, createdAt] of [
      [MESSAGE_A, DATE],
      [MESSAGE_B, DATE_LATER],
    ] as const) {
      applier.applyEvent(
        {
          epoch_version: uuid === MESSAGE_A ? 10 : 11,
          type: "message",
          kind: "message.created",
          message: createMessageDto({
            uuid,
            author_uuid: USER_B,
            is_own: false,
            read: false,
            created_at: createdAt,
            updated_at: createdAt,
          }),
        },
        context,
      );
    }
    const messageState = useWorkspaceMessageStore.getState();
    messageState.replaceConversationWindow({
      conversationId: `topic:${STREAM_A}:${TOPIC_A}`,
      expectedRevision: null,
      capturedMutationRevision: messageState.messageMutationRevision,
      mode: "tail",
      anchorMessageUuid: null,
      messages: [messageState.messagesById[MESSAGE_A]!, messageState.messagesById[MESSAGE_B]!],
      markers: { beforePageMarker: null, afterPageMarker: null },
    });
    onMessageCreated.mockClear();

    applier.applyEvent(
      {
        epoch_version: 12,
        type: "message",
        kind: "message.read",
        message: createMessageDto({
          uuid: MESSAGE_B,
          author_uuid: USER_B,
          is_own: false,
          read: true,
          created_at: DATE_LATER,
          updated_at: DATE_LATER,
        }),
      },
      context,
    );

    expect(useWorkspaceMessageStore.getState().messagesById[MESSAGE_A]?.read).toBe(true);
    expect(useWorkspaceMessageStore.getState().messagesById[MESSAGE_B]?.read).toBe(true);
    expect(readMessengerReadBoundary(context.ownerKey, STREAM_A, TOPIC_A)).toMatchObject({
      messageUuid: MESSAGE_B,
      epochVersion: 12,
    });
    expect(cache.advanceReadBoundary).toHaveBeenCalledWith(
      expect.objectContaining({ messageUuid: MESSAGE_B, epochVersion: 12 }),
      expect.any(Function),
    );
    expect(onMessageCreated).not.toHaveBeenCalled();
  });

  it("waits for message cache writes and the durable cursor before completing an event", async () => {
    const context = createContext();
    let releaseMessages: (() => void) | undefined;
    let releaseCursor: (() => void) | undefined;
    const messages = new Promise<void>((resolve) => {
      releaseMessages = resolve;
    });
    const cursor = new Promise<void>((resolve) => {
      releaseCursor = resolve;
    });
    const cache = {
      writeConversationMessagePage: vi.fn(() => messages),
      writeRealtimeCursor: vi.fn(() => cursor),
    };
    const applier = createSelectedModelApplier({ cache });
    useMessengerStore.getState().startBootstrap(context.ownerKey);
    let completed = false;
    const application = Promise.resolve(
      applier.applyEvent(
        {
          epoch_version: 12,
          type: "message",
          kind: "message.created",
          message: createMessageDto(),
        },
        context,
      ),
    ).then(() => {
      completed = true;
    });

    expect(useWorkspaceMessageStore.getState().messagesById[MESSAGE_A]).toBeDefined();
    expect(cache.writeConversationMessagePage).toHaveBeenCalledTimes(2);
    expect(cache.writeRealtimeCursor).not.toHaveBeenCalled();
    expect(completed).toBe(false);
    releaseMessages?.();
    await vi.waitFor(() =>
      expect(cache.writeRealtimeCursor).toHaveBeenCalledWith(
        context.ownerKey,
        12,
        expect.any(Function),
      ),
    );
    expect(completed).toBe(false);
    releaseCursor?.();
    await application;
    expect(completed).toBe(true);
  });

  it.each(["abort", "owner-change"] as const)(
    "does not publish an event after pending cache writes outlive an %s",
    async (reason) => {
      const controller = new AbortController();
      const context = createContext(createOwner(), { signal: controller.signal });
      let current = true;
      let release: (() => void) | undefined;
      const cacheWrite = new Promise<void>((resolve) => {
        release = resolve;
      });
      const cache = {
        writeConversationMessagePage: vi.fn(() => cacheWrite),
        writeRealtimeCursor: vi.fn(),
      };
      const applier = createSelectedModelApplier({
        cache,
        isOwnerCurrent: () => current,
      });
      useMessengerStore.getState().startBootstrap(context.ownerKey);
      const application = applier.applyEvent(
        {
          epoch_version: 12,
          type: "message",
          kind: "message.created",
          message: createMessageDto(),
        },
        context,
      );
      if (reason === "abort") controller.abort();
      else current = false;
      release?.();
      await application;
      expect(cache.writeRealtimeCursor).not.toHaveBeenCalled();
      expect(useMessengerStore.getState().lastEpochVersion).toBeNull();
      expect(
        useMessengerBackgroundProjectionStore.getState().projectionsByOwnerKey[context.ownerKey],
      ).toBeUndefined();
    },
  );

  it("keeps cache failures best effort while awaiting rejected writes", async () => {
    const context = createContext();
    const cache = {
      writeConversationMessagePage: vi.fn(() => Promise.reject(new Error("cache unavailable"))),
      writeRealtimeCursor: vi.fn(() => Promise.reject(new Error("cursor unavailable"))),
    };
    const applier = createSelectedModelApplier({ cache });
    useMessengerStore.getState().startBootstrap(context.ownerKey);
    await applier.applyEvent(
      {
        epoch_version: 12,
        type: "message",
        kind: "message.created",
        message: createMessageDto(),
      },
      context,
    );
    expect(useMessengerStore.getState().lastEpochVersion).toBe(12);
    expect(cache.writeRealtimeCursor).toHaveBeenCalledWith(
      context.ownerKey,
      12,
      expect.any(Function),
    );
  });

  it("does not publish the applied epoch before the read boundary is durable", async () => {
    const context = createContext();
    let releaseBoundaryWrite: (() => void) | undefined;
    const boundaryWrite = new Promise<void>((resolve) => {
      releaseBoundaryWrite = resolve;
    });
    const applier = createSelectedModelApplier({
      cache: {
        advanceReadBoundary: vi.fn(() => boundaryWrite),
        patchCachedMessage: vi.fn(),
        writeRealtimeCursor: vi.fn(),
      },
    });
    useMessengerStore.getState().startBootstrap(context.ownerKey);

    const application = Promise.resolve(
      applier.applyEvent(
        {
          epoch_version: 12,
          type: "message",
          kind: "message.read",
          message: createMessageDto({
            uuid: MESSAGE_B,
            author_uuid: USER_B,
            is_own: false,
            read: true,
            created_at: DATE_LATER,
            updated_at: DATE_LATER,
          }),
        },
        context,
      ),
    );

    expect(useMessengerStore.getState().lastEpochVersion).toBeNull();

    releaseBoundaryWrite?.();
    await application;

    expect(useMessengerStore.getState().lastEpochVersion).toBe(12);
  });

  it("applies messages.read as an exact batch without advancing a boundary", () => {
    const context = createContext();
    const cache = { markCachedMessagesRead: vi.fn(), writeRealtimeCursor: vi.fn() };
    const applier = createSelectedModelApplier({ cache });
    useMessengerStore.getState().startBootstrap(context.ownerKey);
    applier.applyEvent(
      {
        epoch_version: 12,
        type: "message",
        kind: "message.created",
        message: createMessageDto({
          uuid: MESSAGE_A,
          author_uuid: USER_B,
          is_own: false,
          read: false,
        }),
      },
      context,
    );

    applier.applyEvent(
      {
        epoch_version: 13,
        type: "messages",
        kind: "messages.read",
        messageUuids: [MESSAGE_A],
      },
      context,
    );

    expect(useWorkspaceMessageStore.getState().messagesById[MESSAGE_A]?.read).toBe(true);
    expect(readMessengerReadBoundary(context.ownerKey, STREAM_A, TOPIC_A)).toBeNull();
    expect(cache.markCachedMessagesRead).toHaveBeenCalledWith(
      context.ownerKey,
      [MESSAGE_A],
      [],
      expect.any(Function),
    );
  });

  it("keeps a newer cursor published reentrantly while projecting an older read", () => {
    const context = createContext();
    useMessengerStore.getState().startBootstrap(context.ownerKey);
    const writeRealtimeCursor = vi.fn();
    const applier = createSelectedModelApplier({ cache: { writeRealtimeCursor } });
    const unsubscribe = useMessengerBackgroundProjectionStore.subscribe((state) => {
      if (state.projectionsByOwnerKey[context.ownerKey]?.lastEpochVersion !== 12) return;
      applier.applyEvent(
        { type: "messages", kind: "messages.read", epoch_version: 13, messageUuids: [MESSAGE_B] },
        context,
      );
    });
    try {
      applier.applyEvent(
        {
          type: "message",
          kind: "message.read",
          epoch_version: 12,
          message: createMessageDto({ read: true }),
        },
        context,
      );
    } finally {
      unsubscribe();
    }
    expect(useMessengerStore.getState().lastEpochVersion).toBe(13);
    expect(writeRealtimeCursor).toHaveBeenCalledExactlyOnceWith(
      context.ownerKey,
      13,
      expect.any(Function),
    );
  });

  it("persists a background message.read boundary without touching the active message store", async () => {
    const context = createContext(createOwner(), { surface: "background" });
    authorizeBackgroundModel(context.owner);
    const cache = { advanceReadBoundary: vi.fn(), markCachedMessagesRead: vi.fn() };
    const applier = createMessengerRealtimeApplier({ cache });

    await applier.applyEvent(
      {
        epoch_version: 14,
        type: "message",
        kind: "message.read",
        message: createMessageDto({
          uuid: MESSAGE_B,
          author_uuid: USER_B,
          is_own: false,
          read: true,
          created_at: DATE_LATER,
          updated_at: DATE_LATER,
        }),
      },
      context,
    );

    expect(useWorkspaceMessageStore.getState().messagesById[MESSAGE_B]).toBeUndefined();
    expect(readMessengerReadBoundary(context.ownerKey, STREAM_A, TOPIC_A)?.messageUuid).toBe(
      MESSAGE_B,
    );
    expect(cache.advanceReadBoundary).toHaveBeenCalledWith(
      expect.objectContaining({ messageUuid: MESSAGE_B, epochVersion: 14 }),
      expect.any(Function),
    );
  });

  it("settles the owner outbox when a background create is accepted", async () => {
    const context = createContext(createOwner(), { surface: "background" });
    authorizeBackgroundModel(context.owner);
    const outgoing = useMessengerOutboxStore.getState().enqueueOutgoingMessage({
      ownerKey: context.ownerKey,
      conversationId: `topic:${STREAM_A}:${TOPIC_A}`,
      projectId: PROJECT_A,
      streamUuid: STREAM_A,
      topicUuid: TOPIC_A,
      authorUuid: USER_A,
      markdown: "Confirmed in background",
      status: "sending",
      includeStreamConversation: false,
    });
    const applier = createMessengerRealtimeApplier({
      cache: { writeConversationMessagePage: vi.fn(), writeRealtimeCursor: vi.fn() },
    });

    await applier.applyEvent(
      {
        epoch_version: 15,
        type: "message",
        kind: "message.created",
        message: createMessageDto({
          uuid: outgoing.placementUuid,
          payload: { kind: "markdown", content: outgoing.markdown },
        }),
      },
      context,
    );

    expect(
      useWorkspaceMessageStore.getState().messagesById[outgoing.placementUuid],
    ).toBeUndefined();
    expect(
      useMessengerOutboxStore.getState().outgoingMessagesByPlacementUuid[outgoing.placementUuid],
    ).toBeUndefined();
  });

  it("keeps background message.read application pending until the boundary is durable", async () => {
    const context = createContext(createOwner(), { surface: "background" });
    authorizeBackgroundModel(context.owner);
    let releaseBoundaryWrite: (() => void) | undefined;
    const boundaryWrite = new Promise<void>((resolve) => {
      releaseBoundaryWrite = resolve;
    });
    const applier = createMessengerRealtimeApplier({
      cache: { advanceReadBoundary: vi.fn(() => boundaryWrite) },
    });

    const application = Promise.resolve(
      applier.applyEvent(
        {
          epoch_version: 14,
          type: "message",
          kind: "message.read",
          message: createMessageDto({
            uuid: MESSAGE_B,
            author_uuid: USER_B,
            is_own: false,
            read: true,
            created_at: DATE_LATER,
            updated_at: DATE_LATER,
          }),
        },
        context,
      ),
    );
    let settled = false;
    void application.then(() => {
      settled = true;
    });

    await Promise.resolve();
    expect(settled).toBe(false);

    releaseBoundaryWrite?.();
    await application;

    expect(settled).toBe(true);
  });

  it("awaits a background message cache write before publishing its lightweight projection", async () => {
    const context = createContext(createOwner(), { surface: "background" });
    authorizeBackgroundModel(context.owner);
    let releaseMessageWrite: (() => void) | undefined;
    const messageWrite = new Promise<void>((resolve) => {
      releaseMessageWrite = resolve;
    });
    const cache = {
      writeConversationMessagePage: vi.fn(() => messageWrite),
      writeRealtimeCursor: vi.fn(),
    };
    const applier = createMessengerRealtimeApplier({ cache });

    const application = Promise.resolve(
      applier.applyEvent(
        {
          epoch_version: 15,
          type: "message",
          kind: "message.created",
          message: createMessageDto({
            uuid: MESSAGE_C,
            author_uuid: USER_B,
            is_own: false,
            read: false,
          }),
        },
        context,
      ),
    );

    await vi.waitFor(() => expect(cache.writeConversationMessagePage).toHaveBeenCalledTimes(2));
    expect(
      useMessengerBackgroundProjectionStore.getState().projectionsByOwnerKey[context.ownerKey],
    ).toBeUndefined();
    expect(cache.writeRealtimeCursor).not.toHaveBeenCalled();
    expect(useWorkspaceMessageStore.getState().messagesById[MESSAGE_C]).toBeUndefined();

    releaseMessageWrite?.();
    await application;

    expect(cache.writeRealtimeCursor).toHaveBeenCalledWith(
      context.ownerKey,
      15,
      expect.any(Function),
    );
    expect(
      useMessengerBackgroundProjectionStore.getState().projectionsByOwnerKey[context.ownerKey]
        ?.messageIdSnapshotsById[MESSAGE_C],
    ).toEqual(expect.objectContaining({ messageUuid: MESSAGE_C }));
    expect(useWorkspaceMessageStore.getState().messagesById[MESSAGE_C]).toBeUndefined();
  });

  it("does not start background cache work for an initially stale owner", async () => {
    const context = createContext(createOwner(), { surface: "background" });
    authorizeBackgroundModel(context.owner);
    const cache = {
      writeConversationMessagePage: vi.fn(),
      writeRealtimeCursor: vi.fn(),
    };
    const applier = createMessengerRealtimeApplier({
      cache,
      isOwnerCurrent: () => false,
    });

    await applier.applyEvent(
      {
        epoch_version: 16,
        type: "message",
        kind: "message.created",
        message: createMessageDto(),
      },
      context,
    );

    expect(cache.writeConversationMessagePage).not.toHaveBeenCalled();
    expect(cache.writeRealtimeCursor).not.toHaveBeenCalled();
    expect(
      useMessengerBackgroundProjectionStore.getState().projectionsByOwnerKey[context.ownerKey],
    ).toBeUndefined();
  });

  it("does not start background cache work for an initially aborted owner", async () => {
    const abortController = new AbortController();
    abortController.abort();
    const context = createContext(createOwner(), {
      surface: "background",
      signal: abortController.signal,
    });
    authorizeBackgroundModel(context.owner);
    const cache = {
      writeConversationMessagePage: vi.fn(),
      writeRealtimeCursor: vi.fn(),
    };
    const applier = createMessengerRealtimeApplier({ cache });

    await applier.applyEvent(
      {
        epoch_version: 17,
        type: "message",
        kind: "message.created",
        message: createMessageDto(),
      },
      context,
    );

    expect(cache.writeConversationMessagePage).not.toHaveBeenCalled();
    expect(cache.writeRealtimeCursor).not.toHaveBeenCalled();
    expect(
      useMessengerBackgroundProjectionStore.getState().projectionsByOwnerKey[context.ownerKey],
    ).toBeUndefined();
  });

  it("does not publish a cursor or projection when the owner becomes stale during a cache write", async () => {
    const context = createContext(createOwner(), { surface: "background" });
    authorizeBackgroundModel(context.owner);
    let isCurrent = true;
    let releaseMessageWrite: (() => void) | undefined;
    const messageWrite = new Promise<void>((resolve) => {
      releaseMessageWrite = resolve;
    });
    const cache = {
      writeConversationMessagePage: vi.fn(() => messageWrite),
      writeRealtimeCursor: vi.fn(),
    };
    const applier = createMessengerRealtimeApplier({
      cache,
      isOwnerCurrent: () => isCurrent,
    });

    const application = Promise.resolve(
      applier.applyEvent(
        {
          epoch_version: 18,
          type: "message",
          kind: "message.created",
          message: createMessageDto(),
        },
        context,
      ),
    );
    await vi.waitFor(() => expect(cache.writeConversationMessagePage).toHaveBeenCalledTimes(2));

    isCurrent = false;
    releaseMessageWrite?.();
    await application;

    expect(cache.writeRealtimeCursor).not.toHaveBeenCalled();
    expect(
      useMessengerBackgroundProjectionStore.getState().projectionsByOwnerKey[context.ownerKey],
    ).toBeUndefined();
  });

  it("does not publish a cursor or projection when the owner aborts during a cache write", async () => {
    const abortController = new AbortController();
    const context = createContext(createOwner(), {
      surface: "background",
      signal: abortController.signal,
    });
    authorizeBackgroundModel(context.owner);
    let releaseMessageWrite: (() => void) | undefined;
    const messageWrite = new Promise<void>((resolve) => {
      releaseMessageWrite = resolve;
    });
    const cache = {
      writeConversationMessagePage: vi.fn(() => messageWrite),
      writeRealtimeCursor: vi.fn(),
    };
    const applier = createMessengerRealtimeApplier({ cache });

    const application = Promise.resolve(
      applier.applyEvent(
        {
          epoch_version: 19,
          type: "message",
          kind: "message.created",
          message: createMessageDto(),
        },
        context,
      ),
    );
    await vi.waitFor(() => expect(cache.writeConversationMessagePage).toHaveBeenCalledTimes(2));

    abortController.abort();
    releaseMessageWrite?.();
    await application;

    expect(cache.writeRealtimeCursor).not.toHaveBeenCalled();
    expect(
      useMessengerBackgroundProjectionStore.getState().projectionsByOwnerKey[context.ownerKey],
    ).toBeUndefined();
  });

  it("publishes initial sync readiness only after active catch-up finishes", () => {
    const context = createContext();
    const applier = createSelectedModelApplier();
    useMessengerStore.getState().startBootstrap(context.ownerKey);
    const transportState = (
      mode: "catching_up" | "connecting" | "connected" | "reconnecting" | "failed",
      reason?: string,
    ) => ({
      owner: context.owner,
      ownerKey: context.ownerKey,
      surface: "active" as const,
      mode,
      lastEpochVersion: null,
      reconnectAttempt: 0,
      ...(reason == null ? {} : { reason }),
    });

    applier.onTransportStateChange(transportState("catching_up"), context);
    expect(useMessengerStore.getState().realtimeReadyRuntimeGeneration).toBeNull();

    applier.onTransportStateChange(transportState("connecting"), context);
    expect(useMessengerStore.getState().realtimeReadyRuntimeGeneration).toBeNull();

    applier.onTransportStateChange(transportState("connected"), context);
    expect(useMessengerStore.getState().realtimeReadyRuntimeGeneration).toBe(
      context.owner.runtimeGeneration,
    );

    applier.onTransportStateChange(transportState("reconnecting", "socket_close"), context);
    expect(useMessengerStore.getState().realtimeReadyRuntimeGeneration).toBeNull();

    applier.onTransportStateChange(transportState("catching_up"), context);
    expect(useMessengerStore.getState().realtimeReadyRuntimeGeneration).toBeNull();

    applier.onTransportStateChange(transportState("failed"), context);
    expect(useMessengerStore.getState().realtimeReadyRuntimeGeneration).toBe(
      context.owner.runtimeGeneration,
    );

    applier.onTransportStateChange(transportState("reconnecting", "catch_up_failed"), context);
    expect(useMessengerStore.getState().realtimeReadyRuntimeGeneration).toBe(
      context.owner.runtimeGeneration,
    );
  });

  it("applies message created, updated, and deleted events", () => {
    const context = createContext();
    const ownerKey = context.ownerKey;
    const cache = {
      writeConversationMessagePage: vi.fn(),
      patchCachedMessage: vi.fn(),
      deleteCachedMessage: vi.fn(),
      writeRealtimeCursor: vi.fn(),
    };
    const applier = createSelectedModelApplier({ cache });
    useMessengerStore.getState().startBootstrap(ownerKey);

    applier.applyEvent(
      {
        epoch_version: 11,
        type: "message",
        message: createMessageDto(),
      },
      context,
    );

    expect(cache.writeConversationMessagePage).toHaveBeenCalledTimes(2);
    expect(cache.writeConversationMessagePage).toHaveBeenNthCalledWith(
      1,
      ownerKey,
      `topic:${STREAM_A}:${TOPIC_A}`,
      {
        messages: [expect.objectContaining({ uuid: MESSAGE_A })],
        source: "realtime",
      },
      expect.any(Function),
    );
    expect(cache.writeConversationMessagePage).toHaveBeenNthCalledWith(
      2,
      ownerKey,
      `stream:${STREAM_A}`,
      {
        messages: [expect.objectContaining({ uuid: MESSAGE_A })],
        source: "realtime",
      },
      expect.any(Function),
    );
    applier.applyEvent(
      {
        epoch_version: 12,
        type: "message",
        kind: "message.updated",
        message: createMessageDto({
          payload: { kind: "markdown", content: "Edited workspace message" },
          updated_at: "2026-06-22T10:20:00Z",
        }),
      },
      context,
    );

    expect(cache.patchCachedMessage).toHaveBeenCalledWith(
      ownerKey,
      expect.objectContaining({
        uuid: MESSAGE_A,
        payload: { kind: "markdown", content: "Edited workspace message" },
      }),
      expect.any(Function),
    );
    expect(useWorkspaceMessageStore.getState().messagesById[MESSAGE_A]).toEqual(
      expect.objectContaining({
        payload: { kind: "markdown", content: "Edited workspace message" },
        updatedAt: "2026-06-22T10:20:00Z",
      }),
    );
    expect(useMessengerStore.getState().lastEpochVersion).toBe(12);

    applier.applyEvent(
      {
        epoch_version: 13,
        type: "message",
        kind: "message.deleted",
        message: {
          uuid: MESSAGE_A,
          stream_uuid: STREAM_A,
          topic_uuid: TOPIC_A,
        },
      },
      context,
    );

    expect(useWorkspaceMessageStore.getState().messagesById[MESSAGE_A]).toBeUndefined();
    expect(useMessengerStore.getState().lastEpochVersion).toBe(13);
    expect(cache.deleteCachedMessage).toHaveBeenCalledWith(
      ownerKey,
      MESSAGE_A,
      [`stream:${STREAM_A}`, `topic:${STREAM_A}:${TOPIC_A}`],
      { allMemberships: true, isWriteCurrent: expect.any(Function) },
    );
    expect(cache.writeRealtimeCursor).toHaveBeenCalledTimes(3);
    expect(cache.writeRealtimeCursor).toHaveBeenNthCalledWith(
      1,
      ownerKey,
      11,
      expect.any(Function),
    );
    expect(cache.writeRealtimeCursor).toHaveBeenNthCalledWith(
      2,
      ownerKey,
      12,
      expect.any(Function),
    );
    expect(cache.writeRealtimeCursor).toHaveBeenNthCalledWith(
      3,
      ownerKey,
      13,
      expect.any(Function),
    );
  });

  it("notifies only the public window affected by a legacy realtime edit", async () => {
    const context = createContext();
    const runtimeContext = {
      ...context.owner,
      organizationOrigin: "https://organization-a.example.com",
      accessToken: "access-token-a",
    };
    useMessengerStore.getState().startBootstrap(context.ownerKey);
    useWorkspaceMessageStore.getState().setOwner(context.ownerKey, false);
    const visible = adaptMessengerMessage(createMessageDto());
    const unrelated = adaptMessengerMessage(
      createMessageDto({ uuid: MESSAGE_B, topic_uuid: TOPIC_B }),
    );
    for (const message of [visible, unrelated]) {
      useWorkspaceMessageStore.getState().replaceConversationWindow({
        conversationId: message.conversationId,
        expectedRevision: null,
        capturedMutationRevision: 0,
        mode: "tail",
        anchorMessageUuid: null,
        messages: [message],
        markers: { beforePageMarker: null, afterPageMarker: null },
      });
    }

    const facade = createMessages({ runtimeContext, getRuntimeContext: () => runtimeContext });
    const readVisible = () => facade.getWindow(visible.conversationId);
    const initial = readVisible();
    expect(initial.messages[0]?.uuid).toBe(visible.uuid);
    const listener = vi.fn(readVisible);
    const unsubscribe = facade.subscribeWindow(visible.conversationId, listener);
    const applier = createSelectedModelApplier({
      cache: { patchCachedMessage: vi.fn() },
    });
    const edit = (epochVersion: number, message: MessengerMessage) =>
      applier.applyEvent(
        {
          epoch_version: epochVersion,
          type: "message",
          kind: "message.updated",
          message: createMessageDto({
            uuid: message.uuid,
            topic_uuid: message.topicUuid,
            payload: { kind: "markdown", content: "Edited through realtime" },
            updated_at: DATE_LATER,
          }),
        },
        context,
      );

    try {
      await edit(11, unrelated);
      expect(readVisible()).toBe(initial);
      expect(listener).not.toHaveBeenCalled();

      await edit(12, visible);
      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener).toHaveReturnedWith(readVisible());
      expect(readVisible().messages[0]).toMatchObject({
        uuid: visible.uuid,
        payload: { kind: "markdown", content: "Edited through realtime" },
      });
    } finally {
      unsubscribe();
    }
  });

  it("repairs last-message pointers when the deleted tail arrives through realtime", async () => {
    const context = createContext();
    const runtimeContext = {
      ...context.owner,
      organizationOrigin: "https://organization-a.example.com",
      accessToken: "access-token-a",
    };
    const previousDto = createMessageDto({
      uuid: MESSAGE_A,
      created_at: "2026-06-22T10:00:00Z",
      updated_at: "2026-06-22T10:00:00Z",
    });
    const deletedDto = createMessageDto({
      uuid: MESSAGE_B,
      created_at: DATE_LATER,
      updated_at: DATE_LATER,
    });
    const getMessagesPage = vi.fn(() =>
      Promise.resolve({ items: [previousDto], nextPageMarker: null, pageLimit: 1 }),
    );
    const applier = createSelectedModelApplier({
      onMessageDeleted: (_ownerKey, _message, plan) =>
        repairDeletedMessagePointers({
          runtimeContext,
          plan,
          getRuntimeContext: () => runtimeContext,
          client: { getMessagesPage },
        }),
    });
    useMessengerStore.getState().startBootstrap(context.ownerKey);
    await applyStreamAndTopicSnapshot(applier, context, {
      stream: { last_message_uuid: MESSAGE_B, updated_at: DATE_LATER },
      topic: { last_message_uuid: MESSAGE_B, updated_at: DATE_LATER },
    });
    applier.applyEvent(
      {
        epoch_version: 3,
        type: "message",
        kind: "message.created",
        message: previousDto,
      },
      context,
    );
    applier.applyEvent(
      {
        epoch_version: 4,
        type: "message",
        kind: "message.created",
        message: deletedDto,
      },
      context,
    );

    applier.applyEvent(
      {
        epoch_version: 5,
        type: "message",
        kind: "message.deleted",
        message: { uuid: MESSAGE_B, stream_uuid: STREAM_A, topic_uuid: TOPIC_A },
      },
      context,
    );

    await vi.waitFor(() => {
      const state = useMessengerStore.getState();
      expect(state.streamsById[STREAM_A]?.lastMessageUuid).toBe(MESSAGE_A);
      expect(state.topicsById[TOPIC_A]?.lastMessageUuid).toBe(MESSAGE_A);
      expect(state.conversationsById[`stream:${STREAM_A}`]?.lastMessageUuid).toBe(MESSAGE_A);
      expect(state.conversationsById[`topic:${STREAM_A}:${TOPIC_A}`]?.lastMessageUuid).toBe(
        MESSAGE_A,
      );
    });
    expect(getMessagesPage).toHaveBeenCalledTimes(2);
  });

  it("publishes the deleted-message cursor without waiting for pointer repair", async () => {
    const context = createContext();
    let releaseRepair: (() => void) | undefined;
    const repair = new Promise<void>((resolve) => {
      releaseRepair = resolve;
    });
    const cache = { writeRealtimeCursor: vi.fn() };
    const onMessageDeleted = vi.fn(() => repair);
    const applier = createSelectedModelApplier({ cache, onMessageDeleted });
    useMessengerStore.getState().startBootstrap(context.ownerKey);

    const application = applier.applyEvent(
      {
        epoch_version: 5,
        type: "message",
        kind: "message.deleted",
        message: { uuid: MESSAGE_B, stream_uuid: STREAM_A, topic_uuid: TOPIC_A },
      },
      context,
    );

    expect(application).toBeUndefined();
    expect(onMessageDeleted).toHaveBeenCalledOnce();
    expect(useMessengerStore.getState().lastEpochVersion).toBe(5);
    expect(cache.writeRealtimeCursor).toHaveBeenCalledWith(
      context.ownerKey,
      5,
      expect.any(Function),
    );

    releaseRepair?.();
    await repair;
  });

  it("treats a rejected deleted-message pointer repair as best effort", async () => {
    const context = createContext();
    const cache = { writeRealtimeCursor: vi.fn() };
    const onMessageDeleted = vi.fn(() => Promise.reject(new Error("repair unavailable")));
    const applier = createSelectedModelApplier({ cache, onMessageDeleted });
    useMessengerStore.getState().startBootstrap(context.ownerKey);

    expect(() =>
      applier.applyEvent(
        {
          epoch_version: 5,
          type: "message",
          kind: "message.deleted",
          message: { uuid: MESSAGE_B, stream_uuid: STREAM_A, topic_uuid: TOPIC_A },
        },
        context,
      ),
    ).not.toThrow();

    await Promise.resolve();
    expect(useMessengerStore.getState().lastEpochVersion).toBe(5);
    expect(cache.writeRealtimeCursor).toHaveBeenCalledWith(
      context.ownerKey,
      5,
      expect.any(Function),
    );
  });

  it("preserves realtime body and pointers when an older fetched anchor window is applied", async () => {
    const context = createContext();
    const runtimeContext = {
      ...context.owner,
      organizationOrigin: "https://organization-a.example.com",
      accessToken: "access-token-a",
    };
    const applier = createSelectedModelApplier();
    useMessengerStore.getState().startBootstrap(context.ownerKey);
    await applyStreamAndTopicSnapshot(applier, context);
    useWorkspaceMessageStore.getState().setOwner(context.ownerKey, false);

    const window = {
      ownerKey: context.ownerKey,
      conversationId: `topic:${STREAM_A}:${TOPIC_A}` as const,
      anchorUuid: MESSAGE_A,
      messages: [
        adaptMessengerMessage(createMessageDto({ uuid: MESSAGE_A })),
        adaptMessengerMessage(
          createMessageDto({ uuid: MESSAGE_B, created_at: DATE_LATER, updated_at: DATE_LATER }),
        ),
      ],
      beforePageMarker: "older",
      afterPageMarker: "newer",
      expectedWindowRevision: null,
      capturedMutationRevision: 0,
    };

    applier.applyEvent(
      {
        epoch_version: 11,
        type: "message",
        kind: "message.created",
        message: createMessageDto({
          uuid: MESSAGE_C,
          created_at: DATE_MIDDLE,
          updated_at: DATE_MIDDLE,
        }),
      },
      context,
    );

    await expect(
      applyMessengerMessageWindow({
        runtimeContext,
        window,
        getRuntimeContext: () => runtimeContext,
        isRequestCurrent: () => true,
      }),
    ).resolves.toMatchObject({ status: "applied" });

    const messageState = useWorkspaceMessageStore.getState();
    expect(messageState.messagesById[MESSAGE_C]).toBeDefined();
    expect(
      selectWorkspaceMessagesForConversation(messageState, window.conversationId).map(
        (message) => message.uuid,
      ),
    ).toEqual([MESSAGE_A, MESSAGE_C, MESSAGE_B]);
    expect(useMessengerStore.getState().topicsById[TOPIC_A]?.lastMessageUuid).toBe(MESSAGE_C);
  });

  it("does not move last-message pointers when an older message is edited", async () => {
    const context = createContext();
    const applier = createSelectedModelApplier();
    useMessengerStore.getState().startBootstrap(context.ownerKey);
    await applyStreamAndTopicSnapshot(applier, context, {
      stream: { last_message_uuid: MESSAGE_B },
      topic: { last_message_uuid: MESSAGE_B },
    });

    applier.applyEvent(
      {
        epoch_version: 3,
        type: "message",
        kind: "message.updated",
        message: createMessageDto({
          uuid: MESSAGE_A,
          created_at: DATE_MIDDLE,
          updated_at: DATE_LATER,
        }),
      },
      context,
    );

    const state = useMessengerStore.getState();
    expect(state.streamsById[STREAM_A]?.lastMessageUuid).toBe(MESSAGE_B);
    expect(state.topicsById[TOPIC_A]?.lastMessageUuid).toBe(MESSAGE_B);
    expect(state.conversationsById[`stream:${STREAM_A}`]?.lastMessageUuid).toBe(MESSAGE_B);
    expect(state.conversationsById[`topic:${STREAM_A}:${TOPIC_A}`]?.lastMessageUuid).toBe(
      MESSAGE_B,
    );
  });

  it("updates message reaction aggregate without dropping own projection", async () => {
    const context = createContext();
    const ownerKey = context.ownerKey;
    const onMessageReactionAggregateUpdated = vi.fn();
    const cache = {
      patchCachedMessage: vi.fn(),
      writeRealtimeCursor: vi.fn(),
    };
    const applier = createSelectedModelApplier({
      cache,
      onMessageReactionAggregateUpdated,
    });
    useMessengerStore.getState().startBootstrap(ownerKey);
    await applyStreamAndTopicSnapshot(applier, context);

    applier.applyEvent(
      {
        epoch_version: 11,
        type: "message",
        message: createMessageDto({
          reactions: { thumbs_up: 1 },
          reaction_users: { thumbs_up: [USER_A] },
        }),
      },
      context,
    );
    useWorkspaceMessageStore
      .getState()
      .setOwnMessageReaction(MESSAGE_A, "thumbs_up", "20000000-0000-4000-8000-000000000001");

    applier.applyEvent(
      {
        epoch_version: 12,
        type: "message",
        kind: "message.updated",
        message: createMessageDto({
          reactions: { thumbs_up: 2, eyes: 1 },
          reaction_users: { eyes: [USER_B] },
          updated_at: DATE_LATER,
        }),
      },
      context,
    );

    expect(useWorkspaceMessageStore.getState().messagesById[MESSAGE_A]).toEqual(
      expect.objectContaining({
        reactions: { thumbs_up: 2, eyes: 1 },
        reactionUserUuidsByEmojiName: { eyes: [USER_B] },
        ownReactionUuidsByEmojiName: {
          thumbs_up: "20000000-0000-4000-8000-000000000001",
        },
      }),
    );
    expect(cache.patchCachedMessage).toHaveBeenCalledWith(
      ownerKey,
      expect.objectContaining({
        uuid: MESSAGE_A,
        reactions: { thumbs_up: 2, eyes: 1 },
        reactionUserUuidsByEmojiName: { eyes: [USER_B] },
      }),
      expect.any(Function),
    );
    expect(onMessageReactionAggregateUpdated).toHaveBeenCalledWith(
      ownerKey,
      expect.objectContaining({
        uuid: MESSAGE_A,
        reactions: { thumbs_up: 2, eyes: 1 },
      }),
      context,
    );
  });

  it("keeps the newer body and cursor after a subscriber applies a second realtime edit", async () => {
    const context = createContext();
    useMessengerStore.getState().startBootstrap(context.ownerKey);
    useWorkspaceMessageStore.getState().setOwner(context.ownerKey, false);
    useWorkspaceMessageStore
      .getState()
      .applyLiveCreatedMessage(adaptMessengerMessage(createMessageDto()));
    const patchCachedMessage = vi.fn();
    const writeRealtimeCursor = vi.fn();
    const applier = createSelectedModelApplier({
      cache: { patchCachedMessage, writeRealtimeCursor },
    });
    const newer = createMessageDto({
      updated_at: DATE_LATER,
      payload: { kind: "markdown", content: "Newer edit" },
    });
    let nested = Promise.resolve<unknown>(undefined);
    const unsubscribe = useWorkspaceMessageStore.subscribe((state) => {
      if (state.messagesById[MESSAGE_A]?.updatedAt !== DATE_MIDDLE) return;
      nested = Promise.resolve(
        applier.applyEvent(
          { type: "message", kind: "message.updated", epoch_version: 2, message: newer },
          context,
        ),
      );
    });
    try {
      await applier.applyEvent(
        {
          type: "message",
          kind: "message.updated",
          epoch_version: 1,
          message: createMessageDto({ updated_at: DATE_MIDDLE }),
        },
        context,
      );
      await nested;
    } finally {
      unsubscribe();
    }
    expect(useWorkspaceMessageStore.getState().messagesById[MESSAGE_A]?.payload).toEqual(
      newer.payload,
    );
    expect(patchCachedMessage).toHaveBeenCalledExactlyOnceWith(
      context.ownerKey,
      expect.objectContaining({ payload: newer.payload }),
      expect.any(Function),
    );
    expect(writeRealtimeCursor).toHaveBeenCalledExactlyOnceWith(
      context.ownerKey,
      2,
      expect.any(Function),
    );
    const projection =
      useMessengerBackgroundProjectionStore.getState().projectionsByOwnerKey[context.ownerKey];
    expect(projection?.messageIdSnapshotsById[MESSAGE_A]?.updatedAt).toBe(DATE_LATER);
  });

  it("notifies reaction aggregate hook when the last reaction is removed", async () => {
    const context = createContext();
    const ownerKey = context.ownerKey;
    const onMessageReactionAggregateUpdated = vi.fn();
    const applier = createSelectedModelApplier({
      onMessageReactionAggregateUpdated,
    });
    useMessengerStore.getState().startBootstrap(ownerKey);
    await applyStreamAndTopicSnapshot(applier, context);

    applier.applyEvent(
      {
        epoch_version: 11,
        type: "message",
        message: createMessageDto({
          reactions: { thumbs_up: 1 },
        }),
      },
      context,
    );

    applier.applyEvent(
      {
        epoch_version: 12,
        type: "message",
        kind: "message.updated",
        message: createMessageDto({
          reactions: {},
          updated_at: DATE_LATER,
        }),
      },
      context,
    );

    expect(onMessageReactionAggregateUpdated).toHaveBeenCalledWith(
      ownerKey,
      expect.objectContaining({
        uuid: MESSAGE_A,
        reactions: {},
      }),
      context,
    );
  });

  it("keeps repeated created events outside an unloaded visible window", async () => {
    const context = createContext();
    const ownerKey = context.ownerKey;
    const applier = createSelectedModelApplier();
    useMessengerStore.getState().startBootstrap(ownerKey);
    await applyStreamAndTopicSnapshot(applier, context);

    const event = {
      epoch_version: 11,
      type: "message",
      message: createMessageDto(),
    } satisfies WorkspaceRealtimeEvent;
    applier.applyEvent(event, { ...context, source: "catch_up" });
    applier.applyEvent({ ...event, epoch_version: 12 }, context);

    const messengerState = useMessengerStore.getState();
    const messageState = useWorkspaceMessageStore.getState();
    expect(Object.keys(messageState.messagesById)).toEqual([MESSAGE_A]);
    expect(selectWorkspaceMessagesForConversation(messageState, `stream:${STREAM_A}`)).toEqual([]);
    expect(
      selectWorkspaceMessagesForConversation(messageState, `topic:${STREAM_A}:${TOPIC_A}`),
    ).toEqual([]);
    expect(messengerState.streamsById[STREAM_A]?.lastMessageUuid).toBe(MESSAGE_A);
    expect(messengerState.topicsById[TOPIC_A]?.lastMessageUuid).toBe(MESSAGE_A);
  });

  it("stores an incoming message body without inventing stream or topic membership", async () => {
    const context = createContext();
    const ownerKey = context.ownerKey;
    const applier = createSelectedModelApplier();
    useMessengerStore.getState().startBootstrap(ownerKey);
    await applyStreamAndTopicSnapshot(applier, context);

    applier.applyEvent(
      {
        epoch_version: 11,
        type: "message",
        message: createMessageDto({ is_own: false }),
      },
      context,
    );

    const state = useWorkspaceMessageStore.getState();
    expect(state.messagesById[MESSAGE_A]).toEqual(
      expect.objectContaining({
        uuid: MESSAGE_A,
        payload: { kind: "markdown", content: "Hello, workspace" },
      }),
    );
    expect(selectWorkspaceMessagesForConversation(state, `stream:${STREAM_A}`)).toEqual([]);
    expect(selectWorkspaceMessagesForConversation(state, `topic:${STREAM_A}:${TOPIC_A}`)).toEqual(
      [],
    );
  });

  it("does not apply an active owner A event after the message store switches to owner B", () => {
    const contextA = createContext();
    const ownerB = workspaceRuntimeOwnerKey(
      createOwner({ organizationId: "organization-b", projectId: "project-b" }),
    );
    useWorkspaceMessageStore.getState().setOwner(ownerB, false);
    const applier = createSelectedModelApplier({ isOwnerCurrent: () => true });

    applier.applyEvent(
      {
        epoch_version: 11,
        type: "message",
        message: createMessageDto(),
      },
      contextA,
    );

    expect(useWorkspaceMessageStore.getState().ownerKey).toBe(ownerB);
    expect(useWorkspaceMessageStore.getState().messagesById[MESSAGE_A]).toBeUndefined();
  });

  it.each(["message.updated", "message.read"] as const)(
    "does not patch cache or create a body for unknown realtime %s",
    (kind) => {
      const context = createContext();
      const cache = {
        patchCachedMessage: vi.fn(),
        writeConversationMessagePage: vi.fn(),
        advanceReadBoundary: vi.fn(),
      };
      const applier = createSelectedModelApplier({ cache });
      useMessengerStore.getState().startBootstrap(context.ownerKey);
      const beforeRevision = useWorkspaceMessageStore.getState().messageMutationRevision;

      applier.applyEvent(
        {
          epoch_version: 11,
          type: "message",
          kind,
          message: createMessageDto(),
        },
        context,
      );

      const state = useWorkspaceMessageStore.getState();
      expect(state.messagesById[MESSAGE_A]).toBeUndefined();
      expect(state.messageMutationRevision).toBe(beforeRevision + 1);
      expect(cache.patchCachedMessage).not.toHaveBeenCalled();
      expect(cache.writeConversationMessagePage).not.toHaveBeenCalled();
      expect(cache.advanceReadBoundary).toHaveBeenCalledTimes(kind === "message.read" ? 1 : 0);
    },
  );

  it("emits message created callback with stream context for incoming DM call detection", async () => {
    const context = createContext();
    const ownerKey = context.ownerKey;
    const onMessageCreated = vi.fn();
    const applier = createSelectedModelApplier({ onMessageCreated });
    useMessengerStore.getState().startBootstrap(ownerKey);
    await applyStreamAndTopicSnapshot(applier, context, {
      stream: {
        private: true,
        invite_only: true,
        direct_user_uuid: USER_B,
      },
    });

    applier.applyEvent(
      {
        epoch_version: 11,
        type: "message",
        message: createMessageDto({
          author_uuid: USER_B,
          is_own: false,
          payload: {
            kind: "markdown",
            content: "https://meet.workspace.example.com/workspace-room-1",
          },
        }),
      },
      context,
    );
    applier.applyEvent(
      {
        epoch_version: 12,
        type: "message",
        kind: "message.updated",
        message: createMessageDto({
          author_uuid: USER_B,
          is_own: false,
          payload: {
            kind: "markdown",
            content: "https://meet.workspace.example.com/workspace-room-2",
          },
        }),
      },
      context,
    );

    expect(onMessageCreated).toHaveBeenCalledTimes(1);
    expect(onMessageCreated).toHaveBeenCalledWith(
      ownerKey,
      expect.objectContaining({
        uuid: MESSAGE_A,
        authorUuid: USER_B,
        payload: {
          kind: "markdown",
          content: "https://meet.workspace.example.com/workspace-room-1",
        },
      }),
      expect.objectContaining({
        uuid: STREAM_A,
        isPrivate: true,
        directUserUuid: USER_B,
      }),
      context,
    );
  });

  it("does not run message-created side effects before realtime is ready", () => {
    const context = createContext(createOwner(), { notificationsEnabled: false });
    const onMessageCreated = vi.fn();
    const applier = createSelectedModelApplier({ onMessageCreated });
    useMessengerStore.getState().startBootstrap(context.ownerKey);

    applier.applyEvent(
      {
        epoch_version: 13,
        type: "message",
        message: createMessageDto(),
      },
      context,
    );

    expect(useWorkspaceMessageStore.getState().messagesById[MESSAGE_A]).toBeDefined();
    expect(onMessageCreated).not.toHaveBeenCalled();
  });

  it("stores backfill messages without running message-created live side effects", () => {
    const context = createContext();
    const onMessageCreated = vi.fn();
    const applier = createSelectedModelApplier({ onMessageCreated });
    useMessengerStore.getState().startBootstrap(context.ownerKey);

    applier.applyEvent(
      {
        epoch_version: 13,
        type: "message",
        message: createMessageDto({
          provider: {
            kind: "zulip",
            account_uuid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            external_id: "message-42",
            capabilities: {},
            delivery_class: "backfill",
            notification_eligible: false,
          },
        }),
      },
      context,
    );

    expect(useWorkspaceMessageStore.getState().messagesById[MESSAGE_A]).toEqual(
      expect.objectContaining({
        uuid: MESSAGE_A,
        provider: expect.objectContaining({ delivery_class: "backfill" }),
      }),
    );
    expect(onMessageCreated).not.toHaveBeenCalled();
  });

  it("stores old live provider messages without running message-created live side effects", () => {
    const context = createContext();
    const onMessageCreated = vi.fn();
    const applier = createSelectedModelApplier({ onMessageCreated });
    const oldCreatedAt = new Date(Date.now() - 60 * 60 * 1000 - 1).toISOString();
    useMessengerStore.getState().startBootstrap(context.ownerKey);

    applier.applyEvent(
      {
        epoch_version: 13,
        type: "message",
        message: createMessageDto({
          created_at: oldCreatedAt,
          updated_at: oldCreatedAt,
          provider: {
            kind: "zulip",
            account_uuid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            external_id: "message-42",
            capabilities: {},
            delivery_class: "live",
            notification_eligible: true,
          },
        }),
      },
      context,
    );

    expect(useWorkspaceMessageStore.getState().messagesById[MESSAGE_A]).toEqual(
      expect.objectContaining({
        uuid: MESSAGE_A,
        createdAt: oldCreatedAt,
        provider: expect.objectContaining({ delivery_class: "live" }),
      }),
    );
    expect(onMessageCreated).not.toHaveBeenCalled();
  });

  it("stores delayed live message bodies without extending an unloaded window", async () => {
    const context = createContext();
    const ownerKey = context.ownerKey;
    const applier = createSelectedModelApplier();
    useMessengerStore.getState().startBootstrap(ownerKey);
    await applyStreamAndTopicSnapshot(applier, context);

    applier.applyEvent(
      {
        epoch_version: 11,
        type: "message",
        message: createMessageDto({ uuid: MESSAGE_A, created_at: DATE, updated_at: DATE }),
      },
      context,
    );
    applier.applyEvent(
      {
        epoch_version: 12,
        type: "message",
        message: createMessageDto({
          uuid: MESSAGE_B,
          payload: { kind: "markdown", content: "Later message" },
          created_at: DATE_LATER,
          updated_at: DATE_LATER,
        }),
      },
      context,
    );
    applier.applyEvent(
      {
        epoch_version: 13,
        type: "message",
        message: createMessageDto({
          uuid: MESSAGE_C,
          payload: { kind: "markdown", content: "Middle message" },
          created_at: DATE_MIDDLE,
          updated_at: DATE_MIDDLE,
        }),
      },
      context,
    );

    const state = useWorkspaceMessageStore.getState();
    expect(Object.keys(state.messagesById).sort()).toEqual(
      [MESSAGE_A, MESSAGE_B, MESSAGE_C].sort(),
    );
    expect(selectWorkspaceMessagesForConversation(state, `stream:${STREAM_A}`)).toEqual([]);
    expect(selectWorkspaceMessagesForConversation(state, `topic:${STREAM_A}:${TOPIC_A}`)).toEqual(
      [],
    );
  });

  it("updates inactive conversation sidebar preview and ordering from a fresh message event", async () => {
    const context = createContext();
    const ownerKey = context.ownerKey;
    const applier = createSelectedModelApplier();
    useMessengerStore.getState().startBootstrap(ownerKey);
    await applyStreamAndTopicSnapshot(applier, context, {
      stream: { updated_at: DATE },
      topic: { updated_at: DATE },
    });
    await applyStreamAndTopicSnapshot(applier, context, {
      stream: {
        uuid: STREAM_B,
        name: "Support",
        updated_at: DATE,
      },
      topic: {
        uuid: TOPIC_B,
        stream_uuid: STREAM_B,
        name: "Ops",
        updated_at: DATE,
      },
      streamEpoch: 3,
      topicEpoch: 4,
    });
    applier.applyEvent(
      {
        epoch_version: 5,
        type: "folder",
        kind: "folder.created",
        folder: createFolderDto({
          folder_items: [
            {
              uuid: FOLDER_ITEM_A,
              project_id: PROJECT_A,
              folder_uuid: FOLDER_A,
              user_uuid: USER_A,
              stream_uuid: STREAM_A,
              chat_type: "stream",
              order_index: null,
              pinned_at: null,
              unread_count: 0,
              active_unread_count: 0,
              passive_unread_count: 0,
              created_at: DATE,
              updated_at: DATE,
            },
            {
              uuid: FOLDER_ITEM_B,
              project_id: PROJECT_A,
              folder_uuid: FOLDER_A,
              user_uuid: USER_A,
              stream_uuid: STREAM_B,
              chat_type: "stream",
              order_index: null,
              pinned_at: null,
              unread_count: 1,
              active_unread_count: 1,
              passive_unread_count: 0,
              created_at: DATE,
              updated_at: DATE,
            },
          ],
        }),
      },
      context,
    );

    applier.applyEvent(
      {
        epoch_version: 11,
        type: "message",
        message: createMessageDto({
          uuid: MESSAGE_B,
          stream_uuid: STREAM_B,
          topic_uuid: TOPIC_B,
          payload: { kind: "markdown", content: "Fresh inactive chat" },
          is_own: false,
          created_at: DATE_LATER,
          updated_at: DATE_LATER,
        }),
      },
      context,
    );

    const messengerState = useMessengerStore.getState();
    const messageState = useWorkspaceMessageStore.getState();
    expect(messageState.messagesById[MESSAGE_B]).toEqual(
      expect.objectContaining({
        uuid: MESSAGE_B,
        payload: { kind: "markdown", content: "Fresh inactive chat" },
      }),
    );
    expect(
      selectWorkspaceMessagesForConversation(messageState, `topic:${STREAM_B}:${TOPIC_B}`),
    ).toEqual([]);
    const rows = selectMessengerSidebarStreams(messengerState, {
      organizationId: ORGANIZATION_A,
      projectId: PROJECT_A,
      selectedFolderUuid: FOLDER_A,
      messagesById: messageState.messagesById,
    });
    expect(rows.map((row) => row.streamUuid)).toEqual([STREAM_B, STREAM_A]);
    expect(rows[0]).toMatchObject({
      streamUuid: STREAM_B,
      preview: {
        messageUuid: MESSAGE_B,
        text: "Fresh inactive chat",
      },
      updatedAt: DATE_LATER,
    });
  });

  it("updates and deletes known message bodies outside an unloaded window", async () => {
    const context = createContext();
    const ownerKey = context.ownerKey;
    const applier = createSelectedModelApplier();
    useMessengerStore.getState().startBootstrap(ownerKey);
    await applyStreamAndTopicSnapshot(applier, context);
    applier.applyEvent(
      {
        epoch_version: 11,
        type: "message",
        message: createMessageDto({ uuid: MESSAGE_A }),
      },
      context,
    );
    applier.applyEvent(
      {
        epoch_version: 12,
        type: "message",
        message: createMessageDto({
          uuid: MESSAGE_B,
          payload: { kind: "markdown", content: "Second message" },
          created_at: DATE_LATER,
          updated_at: DATE_LATER,
        }),
      },
      context,
    );

    applier.applyEvent(
      {
        epoch_version: 13,
        type: "message",
        kind: "message.updated",
        message: createMessageDto({
          uuid: MESSAGE_A,
          payload: { kind: "markdown", content: "Edited first message" },
          updated_at: "2026-06-22T10:30:00Z",
        }),
      },
      context,
    );

    expect(useWorkspaceMessageStore.getState().messagesById[MESSAGE_A]).toEqual(
      expect.objectContaining({ payload: { kind: "markdown", content: "Edited first message" } }),
    );
    expect(
      selectWorkspaceMessagesForConversation(
        useWorkspaceMessageStore.getState(),
        `topic:${STREAM_A}:${TOPIC_A}`,
      ),
    ).toEqual([]);

    applier.applyEvent(
      {
        epoch_version: 14,
        type: "message",
        kind: "message.deleted",
        message: {
          uuid: MESSAGE_A,
          stream_uuid: STREAM_A,
          topic_uuid: TOPIC_A,
        },
      },
      context,
    );

    const state = useWorkspaceMessageStore.getState();
    expect(selectWorkspaceMessagesForConversation(state, `stream:${STREAM_A}`)).toEqual([]);
    expect(selectWorkspaceMessagesForConversation(state, `topic:${STREAM_A}:${TOPIC_A}`)).toEqual(
      [],
    );
    expect(state.messagesById[MESSAGE_A]).toBeUndefined();
  });

  it("removes topic messages from the stream bucket when a topic is deleted", async () => {
    const context = createContext();
    const ownerKey = context.ownerKey;
    const applier = createSelectedModelApplier();
    useMessengerStore.getState().startBootstrap(ownerKey);
    await applyStreamAndTopicSnapshot(applier, context);
    applier.applyEvent(
      {
        epoch_version: 11,
        type: "message",
        message: createMessageDto(),
      },
      context,
    );

    applier.applyEvent(
      {
        epoch_version: 12,
        type: "topic",
        kind: "topic.deleted",
        topic: { uuid: TOPIC_A, stream_uuid: STREAM_A },
      },
      context,
    );

    const state = useWorkspaceMessageStore.getState();
    expect(selectWorkspaceMessagesForConversation(state, `stream:${STREAM_A}`)).toEqual([]);
    expect(selectWorkspaceMessagesForConversation(state, `topic:${STREAM_A}:${TOPIC_A}`)).toEqual(
      [],
    );
    expect(state.messagesById[MESSAGE_A]).toBeUndefined();
  });

  it("skips unsupported active events without throwing", () => {
    const context = createContext();
    const applier = createSelectedModelApplier();
    useMessengerStore.getState().startBootstrap(context.ownerKey);

    applier.applyEvent(
      {
        epoch_version: 21,
        type: "reaction",
        kind: "reaction.created",
      } as unknown as WorkspaceRealtimeEvent,
      context,
    );
    applier.skipEvent({ epoch_version: 22 }, "unsupported_event", context);

    expect(useMessengerStore.getState().skippedRealtimeEvents).toEqual([
      { epochVersion: 21, reason: "unsupported_event" },
      { epochVersion: 22, reason: "unsupported_event" },
    ]);
    expect(useMessengerStore.getState().lastEpochVersion).toBe(22);
  });

  it("does not mark user realtime events as unsupported in messenger appliers", () => {
    const activeContext = createContext();
    const backgroundContext = createContext(createOwner(), { surface: "background" });
    const activeApplier = createSelectedModelApplier();
    const backgroundApplier = createMessengerRealtimeApplier();
    const event: WorkspaceRealtimeEvent = {
      epoch_version: 23,
      type: "user",
      kind: "user.updated",
      user: createUserDto(),
    };
    useMessengerStore.getState().startBootstrap(activeContext.ownerKey);

    activeApplier.applyEvent(event, activeContext);
    backgroundApplier.applyEvent(event, backgroundContext);

    expect(useMessengerStore.getState().skippedRealtimeEvents).toEqual([]);
    expect(useMessengerStore.getState().lastEpochVersion).toBeNull();
    expect(
      useMessengerBackgroundProjectionStore.getState().projectionsByOwnerKey[
        backgroundContext.ownerKey
      ],
    ).toBeUndefined();
  });

  it("does not mark external operation realtime events as unsupported in messenger appliers", () => {
    const activeContext = createContext();
    const backgroundContext = createContext(createOwner(), { surface: "background" });
    const activeApplier = createSelectedModelApplier();
    const backgroundApplier = createMessengerRealtimeApplier();
    const event: WorkspaceRealtimeEvent = {
      epoch_version: 24,
      type: "external_operation",
      kind: "external_operation.updated",
      external_operation: { uuid: MESSAGE_A, status: "succeeded" },
    };
    useMessengerStore.getState().startBootstrap(activeContext.ownerKey);

    activeApplier.applyEvent(event, activeContext);
    backgroundApplier.applyEvent(event, backgroundContext);

    expect(useMessengerStore.getState().skippedRealtimeEvents).toEqual([]);
    expect(useMessengerStore.getState().lastEpochVersion).toBeNull();
    expect(
      useMessengerBackgroundProjectionStore.getState().projectionsByOwnerKey[
        backgroundContext.ownerKey
      ],
    ).toBeUndefined();
  });

  it("does not write active skipped events when owner is stale", () => {
    const context = createContext();
    const cache = {
      writeConversationMessagePage: vi.fn(),
      patchCachedMessage: vi.fn(),
      deleteCachedMessage: vi.fn(),
      writeRealtimeCursor: vi.fn(),
    };
    const applier = createSelectedModelApplier({
      isOwnerCurrent: () => false,
      cache,
    });
    useMessengerStore.getState().startBootstrap(context.ownerKey);

    applier.applyEvent(
      {
        epoch_version: 31,
        type: "message",
        message: createMessageDto(),
      },
      context,
    );
    applier.skipEvent({ epoch_version: 32 }, "unsupported_event", context);

    expect(useWorkspaceMessageStore.getState().messagesById[MESSAGE_A]).toBeUndefined();
    expect(useMessengerStore.getState().skippedRealtimeEvents).toEqual([]);
    expect(useMessengerStore.getState().lastEpochVersion).toBeNull();
    expect(cache.writeConversationMessagePage).not.toHaveBeenCalled();
    expect(cache.patchCachedMessage).not.toHaveBeenCalled();
    expect(cache.deleteCachedMessage).not.toHaveBeenCalled();
    expect(cache.writeRealtimeCursor).not.toHaveBeenCalled();
  });

  it("keeps applying realtime events when the cache write fails", () => {
    const context = createContext();
    const ownerKey = context.ownerKey;
    const cache = {
      writeConversationMessagePage: vi.fn(() => {
        throw new Error("cache unavailable");
      }),
      writeRealtimeCursor: vi.fn(() => {
        throw new Error("cursor unavailable");
      }),
    };
    const applier = createSelectedModelApplier({ cache });
    useMessengerStore.getState().startBootstrap(ownerKey);

    expect(() =>
      applier.applyEvent(
        {
          epoch_version: 33,
          type: "message",
          message: createMessageDto(),
        },
        context,
      ),
    ).not.toThrow();

    expect(useWorkspaceMessageStore.getState().messagesById[MESSAGE_A]).toEqual(
      expect.objectContaining({ uuid: MESSAGE_A }),
    );
    expect(useMessengerStore.getState().lastEpochVersion).toBe(33);
    expect(cache.writeConversationMessagePage).toHaveBeenCalled();
    expect(cache.writeRealtimeCursor).toHaveBeenCalledWith(ownerKey, 33, expect.any(Function));
  });

  it("records skips in the background owner's catalog only", () => {
    const context = createContext(createOwner(), { surface: "background" });
    const { catalog } = authorizeBackgroundModel(context.owner);
    const applier = createMessengerRealtimeApplier();
    applier.skipEvent({ epoch_version: 42 }, "unsupported_event", context);

    expect(catalog.getState().skippedRealtimeEvents).toEqual([
      { epochVersion: 42, reason: "unsupported_event" },
    ]);
    expect(useMessengerStore.getState().skippedRealtimeEvents).toEqual([]);
  });

  it("waits for owner-scoped stream deletion before publishing the cursor", async () => {
    const active = createContext();
    useMessengerStore.getState().startBootstrap(active.ownerKey);
    const context = createContext(createOwner({ accountId: "background" }), {
      surface: "background",
    });
    const { catalog } = authorizeBackgroundModel(context.owner);
    let releaseCleanup: (() => void) | undefined;
    const cleanup = new Promise<void>((resolve) => {
      releaseCleanup = resolve;
    });
    const deleteCachedStream = vi.fn(() => cleanup);
    const writeRealtimeCursor = vi.fn();
    const applier = createMessengerRealtimeApplier({
      cache: { deleteCachedStream, writeRealtimeCursor },
    });
    const stream = createStreamDto();
    await applier.applyEvent(
      { epoch_version: 42, type: "stream", kind: "stream.created", stream },
      context,
    );
    expect(catalog.getState().streamsById[STREAM_A]?.uuid).toBe(STREAM_A);
    writeRealtimeCursor.mockClear();

    const applying = applier.applyEvent(
      { epoch_version: 43, type: "stream", kind: "stream.deleted", stream },
      context,
    );

    expect(deleteCachedStream).toHaveBeenCalledExactlyOnceWith(
      context.ownerKey,
      STREAM_A,
      expect.any(Function),
    );
    expect(catalog.getState().streamsById[STREAM_A]).toBeUndefined();
    expect(writeRealtimeCursor).not.toHaveBeenCalled();
    releaseCleanup?.();
    await applying;

    expect(catalog.getState().lastEpochVersion).toBe(43);
    expect(writeRealtimeCursor).toHaveBeenCalledExactlyOnceWith(
      context.ownerKey,
      43,
      expect.any(Function),
    );
    expect(useMessengerStore.getState().lastEpochVersion).toBeNull();
  });

  it("writes background stream bindings without adding a notification projection event", async () => {
    const context = createContext(createOwner(), { surface: "background" });
    const { catalog } = authorizeBackgroundModel(context.owner);
    const cache = { upsertCachedStreamBindings: vi.fn(), writeRealtimeCursor: vi.fn() };
    const applier = createMessengerRealtimeApplier({ cache });

    await applier.applyEvent(
      {
        epoch_version: 44,
        type: "stream_binding",
        kind: "stream_bindings.created",
        stream_uuid: STREAM_A,
        stream_bindings: [createStreamBindingDto()],
      },
      context,
    );

    expect(catalog.getState().streamBindingsById[STREAM_BINDING_A]?.uuid).toBe(STREAM_BINDING_A);
    expect(cache.upsertCachedStreamBindings).toHaveBeenCalledWith(
      context.ownerKey,
      [expect.objectContaining({ uuid: STREAM_BINDING_A, streamUuid: STREAM_A })],
      { shouldApply: expect.any(Function) },
    );
    expect(cache.writeRealtimeCursor).toHaveBeenCalledWith(
      context.ownerKey,
      44,
      expect.any(Function),
    );
    expect(
      useMessengerBackgroundProjectionStore.getState().projectionsByOwnerKey[context.ownerKey],
    ).toBeUndefined();
  });

  it("invalidates protected background file resources for their owner", async () => {
    const context = createContext(createOwner(), { surface: "background" });
    authorizeBackgroundModel(context.owner);
    const onFileChanged = vi.fn();
    const writeRealtimeCursor = vi.fn();
    const applier = createMessengerRealtimeApplier({
      cache: { writeRealtimeCursor },
      onFileChanged,
    });
    const event = {
      epoch_version: 45,
      type: "file",
      kind: "file.deleted",
      file: { uuid: MESSAGE_A, stream_uuid: STREAM_A },
    } as const;

    await applier.applyEvent(event, context);

    expect(onFileChanged).toHaveBeenCalledExactlyOnceWith(context.ownerKey, event);
    expect(writeRealtimeCursor).toHaveBeenCalledExactlyOnceWith(
      context.ownerKey,
      45,
      expect.any(Function),
    );
    expect(
      useMessengerBackgroundProjectionStore.getState().projectionsByOwnerKey[context.ownerKey],
    ).toBeUndefined();
  });

  it("accepts a lawful stream.created after deleting the same stream UUID", async () => {
    const context = createContext();
    const applier = createSelectedModelApplier({
      cache: {
        deleteCachedStream: vi.fn(),
        upsertCachedStream: vi.fn(),
      },
    });
    useMessengerStore.getState().startBootstrap(context.ownerKey);

    await applier.applyEvent(
      {
        epoch_version: 44,
        type: "stream",
        kind: "stream.deleted",
        stream: createStreamDto(),
      },
      context,
    );
    await applier.applyEvent(
      {
        epoch_version: 45,
        type: "stream",
        kind: "stream.created",
        stream: createStreamDto({ name: "Recreated" }),
      },
      context,
    );

    expect(useMessengerStore.getState().streamsById[STREAM_A]?.name).toBe("Recreated");
  });

  it("projects active owner realtime messages into the shared notification projection store", async () => {
    const context = createContext();
    const ownerKey = context.ownerKey;
    const applier = createSelectedModelApplier();
    useMessengerStore.getState().startBootstrap(ownerKey);

    await applyStreamAndTopicSnapshot(applier, context, {
      stream: {
        private: true,
        notification_mode: "mentions_only",
      },
      topic: {
        name: "Releases",
        notification_mode: "follow",
      },
    });

    await applier.applyEvent(
      {
        epoch_version: 3,
        type: "message",
        message: createMessageDto({
          author_uuid: USER_B,
          is_own: false,
          read: false,
          payload: {
            kind: "markdown",
            content: "Ping for active owner",
          },
        }),
      },
      context,
    );

    const projection =
      useMessengerBackgroundProjectionStore.getState().projectionsByOwnerKey[ownerKey];

    expect(projection).toEqual(
      expect.objectContaining({
        lastEpochVersion: 3,
      }),
    );
    expect(projection?.streamSnapshotsById[STREAM_A]).toEqual(
      expect.objectContaining({
        ownerKey,
        streamUuid: STREAM_A,
        isPrivate: true,
        notificationMode: "mentions_only",
      }),
    );
    expect(projection?.topicSnapshotsById[TOPIC_A]).toEqual(
      expect.objectContaining({
        ownerKey,
        topicUuid: TOPIC_A,
        streamUuid: STREAM_A,
        topicName: "Releases",
        notificationMode: "follow",
      }),
    );
    expect(projection?.messageIdSnapshotsById[MESSAGE_A]).toEqual(
      expect.objectContaining({
        ownerKey,
        messageUuid: MESSAGE_A,
        authorUuid: USER_B,
        isOwn: false,
        read: false,
      }),
    );
    expect(projection?.notificationCandidates).toEqual([
      expect.objectContaining({
        ownerKey,
        messageUuid: MESSAGE_A,
        authorUuid: USER_B,
        audience: "private",
        streamName: "Engineering",
        topicName: "Releases",
        streamNotificationMode: "mentions_only",
        topicNotificationMode: "follow",
      }),
    ]);
  });

  it("applies stream, binding, topic, folder, and delete skeleton mappings", async () => {
    const context = createContext();
    const ownerKey = context.ownerKey;
    const applier = createSelectedModelApplier();
    useMessengerStore.getState().startBootstrap(ownerKey);

    await applier.applyEvent(
      {
        epoch_version: 51,
        type: "stream",
        kind: "stream.created",
        stream: createStreamDto(),
      },
      context,
    );
    await applier.applyEvent(
      {
        epoch_version: 52,
        type: "stream_binding",
        kind: "stream_bindings.created",
        stream_uuid: STREAM_A,
        stream_bindings: [createStreamBindingDto()],
      },
      context,
    );
    await applier.applyEvent(
      {
        epoch_version: 53,
        type: "topic",
        kind: "topic.created",
        topic: createTopicDto(),
      },
      context,
    );
    await applier.applyEvent(
      {
        epoch_version: 54,
        type: "folder",
        kind: "folder.created",
        folder: createFolderDto(),
      },
      context,
    );

    await applier.applyEvent(
      {
        epoch_version: 55,
        type: "stream",
        kind: "stream.updated",
        stream: createStreamDto({
          name: "Engineering updates",
          unread_count: 4,
          active_unread_count: 4,
          passive_unread_count: 0,
          updated_at: "2026-06-22T10:20:00Z",
        }),
      },
      context,
    );
    await applier.applyEvent(
      {
        epoch_version: 56,
        type: "topic",
        kind: "topic.updated",
        topic: createTopicDto({
          name: "Release notes",
          is_done: true,
          summary: "Release scope is approved.",
          summary_last_message_uuid: MESSAGE_A,
          summary_has_new_messages: true,
          summary_enabled: true,
          updated_at: "2026-06-22T10:20:00Z",
        }),
      },
      context,
    );
    await applier.applyEvent(
      {
        epoch_version: 57,
        type: "folder",
        kind: "folder.updated",
        folder: createFolderDto({
          title: "Pinned",
          unread_count: 3,
          updated_at: "2026-06-22T10:20:00Z",
        }),
      },
      context,
    );

    expect(useMessengerStore.getState().streamsById[STREAM_A]).toEqual(
      expect.objectContaining({ name: "Engineering updates", unreadCount: 4 }),
    );
    expect(useMessengerStore.getState().streamBindingsById[STREAM_BINDING_A]).toEqual(
      expect.objectContaining({ streamUuid: STREAM_A }),
    );
    expect(useMessengerStore.getState().topicsById[TOPIC_A]).toEqual(
      expect.objectContaining({
        name: "Release notes",
        isDone: true,
        summary: "Release scope is approved.",
        summaryLastMessageUuid: MESSAGE_A,
        summaryHasNewMessages: true,
        summaryEnabled: true,
      }),
    );
    expect(selectMessengerFolders(useMessengerStore.getState())).toEqual([
      expect.objectContaining({
        uuid: FOLDER_A,
        title: "Pinned",
        items: [expect.objectContaining({ uuid: FOLDER_ITEM_A })],
      }),
    ]);

    await applier.applyEvent(
      {
        epoch_version: 58,
        type: "folder_item",
        kind: "folder_item.deleted",
        folder_item: { uuid: FOLDER_ITEM_A },
      },
      context,
    );
    await applier.applyEvent(
      {
        epoch_version: 59,
        type: "topic",
        kind: "topic.deleted",
        topic: { uuid: TOPIC_A, stream_uuid: STREAM_A },
      },
      context,
    );
    await applier.applyEvent(
      {
        epoch_version: 60,
        type: "stream",
        kind: "stream.deleted",
        stream: { uuid: STREAM_A },
      },
      context,
    );
    await applier.applyEvent(
      {
        epoch_version: 61,
        type: "folder",
        kind: "folder.deleted",
        folder: { uuid: FOLDER_A },
      },
      context,
    );

    expect(useMessengerStore.getState().foldersById[FOLDER_A]).toBeUndefined();
    expect(useMessengerStore.getState().topicsById[TOPIC_A]).toBeUndefined();
    expect(useMessengerStore.getState().streamsById[STREAM_A]).toBeUndefined();
    expect(useMessengerStore.getState().streamBindingsById[STREAM_BINDING_A]).toBeUndefined();
    expect(useMessengerStore.getState().lastEpochVersion).toBe(61);
  });

  it("uses folder realtime snapshots as the source of truth for title, counters, and items", () => {
    const context = createContext();
    const applier = createSelectedModelApplier();
    useMessengerStore.getState().startBootstrap(context.ownerKey);

    applier.applyEvent(
      {
        epoch_version: 71,
        type: "folder",
        kind: "folder.created",
        folder: createFolderDto({
          title: "Inbox",
          unread_count: 12,
          folder_items: [
            {
              uuid: FOLDER_ITEM_A,
              project_id: PROJECT_A,
              folder_uuid: FOLDER_A,
              user_uuid: USER_A,
              stream_uuid: STREAM_A,
              chat_type: "stream",
              order_index: 10,
              pinned_at: null,
              unread_count: 2,
              active_unread_count: 2,
              passive_unread_count: 0,
              created_at: DATE,
              updated_at: DATE,
            },
          ],
        }),
      },
      context,
    );
    applier.applyEvent(
      {
        epoch_version: 72,
        type: "folder",
        kind: "folder.updated",
        folder: createFolderDto({
          title: "Backend inbox",
          unread_count: 9,
          folder_items: [],
          updated_at: DATE_LATER,
        }),
      },
      context,
    );

    expect(selectMessengerFolders(useMessengerStore.getState())).toEqual([
      expect.objectContaining({
        uuid: FOLDER_A,
        title: "Backend inbox",
        unreadCount: 9,
        items: [],
        updatedAt: DATE_LATER,
      }),
    ]);
  });

  it("projects realtime stream unread snapshots into folder items and aggregate counters", () => {
    const context = createContext();
    const upsertCachedFolder = vi.fn();
    const applier = createSelectedModelApplier({
      cache: { upsertCachedFolder },
    });
    useMessengerStore.getState().startBootstrap(context.ownerKey);

    applier.applyEvent(
      {
        epoch_version: 75,
        type: "folder",
        kind: "folder.created",
        folder: createFolderDto({
          unread_count: 9,
          folder_items: [
            {
              uuid: FOLDER_ITEM_A,
              project_id: PROJECT_A,
              folder_uuid: FOLDER_A,
              user_uuid: USER_A,
              stream_uuid: STREAM_A,
              chat_type: "stream",
              order_index: 10,
              pinned_at: null,
              unread_count: 3,
              active_unread_count: 3,
              passive_unread_count: 0,
              created_at: DATE,
              updated_at: DATE,
            },
          ],
        }),
      },
      context,
    );
    upsertCachedFolder.mockClear();

    applier.applyEvent(
      {
        epoch_version: 76,
        type: "stream",
        kind: "stream.updated",
        stream: createStreamDto({
          unread_count: 5,
          active_unread_count: 5,
          passive_unread_count: 0,
          updated_at: DATE_LATER,
        }),
      },
      context,
    );

    const folder = useMessengerStore.getState().foldersById[FOLDER_A];
    expect(folder).toEqual(
      expect.objectContaining({
        unreadCount: 11,
        items: [expect.objectContaining({ unreadCount: 5 })],
      }),
    );
    expect(upsertCachedFolder).toHaveBeenCalledWith(context.ownerKey, folder, {
      shouldApply: expect.any(Function),
    });
  });

  it("removes realtime folder item membership while preserving the backend folder counter", () => {
    const context = createContext();
    const applier = createSelectedModelApplier();
    useMessengerStore.getState().startBootstrap(context.ownerKey);
    applier.applyEvent(
      {
        epoch_version: 81,
        type: "folder",
        kind: "folder.created",
        folder: createFolderDto({
          unread_count: 9,
          folder_items: [
            {
              uuid: FOLDER_ITEM_A,
              project_id: PROJECT_A,
              folder_uuid: FOLDER_A,
              user_uuid: USER_A,
              stream_uuid: STREAM_A,
              chat_type: "stream",
              order_index: 10,
              pinned_at: null,
              unread_count: 2,
              active_unread_count: 2,
              passive_unread_count: 0,
              created_at: DATE,
              updated_at: DATE,
            },
          ],
        }),
      },
      context,
    );

    applier.applyEvent(
      {
        epoch_version: 82,
        type: "folder_item",
        kind: "folder_item.deleted",
        folder_item: { uuid: FOLDER_ITEM_A },
      },
      context,
    );

    expect(useMessengerStore.getState().foldersById[FOLDER_A]).toEqual(
      expect.objectContaining({
        unreadCount: 9,
        items: [],
      }),
    );
  });

  it("adds realtime created streams to sidebar and conversation surfaces", () => {
    const context = createContext();
    const applier = createSelectedModelApplier();
    useMessengerStore.getState().startBootstrap(context.ownerKey);

    applier.applyEvent(
      {
        epoch_version: 91,
        type: "stream",
        kind: "stream.created",
        stream: createStreamDto({ name: "Realtime engineering" }),
      },
      context,
    );

    expect(
      selectMessengerSidebarStreams(useMessengerStore.getState(), {
        organizationId: ORGANIZATION_A,
        projectId: PROJECT_A,
      }),
    ).toEqual([
      expect.objectContaining({
        id: `stream:${STREAM_A}`,
        streamUuid: STREAM_A,
        title: "Realtime engineering",
      }),
    ]);
    expect(selectMessengerSidebarConversations(useMessengerStore.getState())).toEqual([
      expect.objectContaining({
        id: `stream:${STREAM_A}`,
        streamUuid: STREAM_A,
        title: "Realtime engineering",
      }),
    ]);
  });

  it("uses stream binding realtime events to refresh binding indexes and derived conversations", () => {
    const context = createContext();
    const applier = createSelectedModelApplier();
    useMessengerStore.getState().startBootstrap(context.ownerKey);
    applier.applyEvent(
      {
        epoch_version: 101,
        type: "stream",
        kind: "stream.created",
        stream: createStreamDto(),
      },
      context,
    );
    useMessengerStore.setState({
      conversationsById: {},
      conversationIds: [],
    });

    applier.applyEvent(
      {
        epoch_version: 102,
        type: "stream_binding",
        kind: "stream_bindings.created",
        stream_uuid: STREAM_A,
        stream_bindings: [createStreamBindingDto()],
      },
      context,
    );

    const state = useMessengerStore.getState();
    expect(state.streamBindingIds).toEqual([STREAM_BINDING_A]);
    expect(state.streamBindingIdsByStreamId[STREAM_A]).toEqual([STREAM_BINDING_A]);
    expect(selectMessengerSidebarConversations(state)).toEqual([
      expect.objectContaining({ id: `stream:${STREAM_A}`, streamUuid: STREAM_A }),
    ]);
  });

  it("upserts updated stream bindings and removes deleted bindings from state and cache", () => {
    const context = createContext();
    const cache = {
      upsertCachedStreamBindings: vi.fn(),
      deleteCachedStreamBinding: vi.fn(),
    };
    const applier = createSelectedModelApplier({ cache });
    useMessengerStore.getState().startBootstrap(context.ownerKey);

    applier.applyEvent(
      {
        epoch_version: 103,
        type: "stream_binding",
        kind: "stream_binding.updated",
        stream_binding: createStreamBindingDto({
          role: "moderator",
          notification_mode: "mentions_only",
          updated_at: DATE_LATER,
        }),
      },
      context,
    );

    expect(useMessengerStore.getState().streamBindingsById[STREAM_BINDING_A]).toEqual(
      expect.objectContaining({
        role: "moderator",
        notificationMode: "mentions_only",
        updatedAt: DATE_LATER,
      }),
    );
    expect(cache.upsertCachedStreamBindings).toHaveBeenCalledWith(
      context.ownerKey,
      [expect.objectContaining({ uuid: STREAM_BINDING_A, role: "moderator" })],
      { shouldApply: expect.any(Function) },
    );

    applier.applyEvent(
      {
        epoch_version: 104,
        type: "stream_binding",
        kind: "stream_binding.deleted",
        stream_binding: {
          uuid: STREAM_BINDING_A,
          stream_uuid: STREAM_A,
          user_uuid: USER_A,
        },
      },
      context,
    );

    expect(useMessengerStore.getState().streamBindingsById[STREAM_BINDING_A]).toBeUndefined();
    expect(useMessengerStore.getState().streamBindingIdsByStreamId[STREAM_A]).toEqual([]);
    expect(cache.deleteCachedStreamBinding).toHaveBeenCalledWith(
      context.ownerKey,
      STREAM_BINDING_A,
      expect.any(Function),
    );
  });

  it("invalidates file resources for created, updated, and deleted file events", () => {
    const context = createContext();
    const onFileChanged = vi.fn();
    const applier = createSelectedModelApplier({ onFileChanged });
    useMessengerStore.getState().startBootstrap(context.ownerKey);
    const file = {
      uuid: "9c24cf53-2d2d-473f-aacd-97662627a9d4",
      project_id: PROJECT_A,
      user_uuid: USER_A,
      stream_uuid: STREAM_A,
      name: "release-notes.pdf",
      description: "",
      content_type: "application/pdf",
      size_bytes: 128,
      hash: "sha256:123",
      created_at: DATE,
      updated_at: DATE,
    };

    const onResourceInvalidated = vi.fn();
    const unsubscribe = subscribeWorkspaceFileResourceInvalidation(
      context.ownerKey,
      file.uuid,
      onResourceInvalidated,
    );

    applier.applyEvent({ epoch_version: 105, type: "file", kind: "file.created", file }, context);
    applier.applyEvent(
      {
        epoch_version: 106,
        type: "file",
        kind: "file.updated",
        file: { ...file, updated_at: DATE_LATER },
      },
      context,
    );
    applier.applyEvent(
      {
        epoch_version: 107,
        type: "file",
        kind: "file.deleted",
        file: { uuid: file.uuid, stream_uuid: STREAM_A },
      },
      context,
    );

    expect(onFileChanged).toHaveBeenCalledTimes(3);
    expect(onResourceInvalidated).toHaveBeenCalledTimes(2);
    unsubscribe();
    expect(onFileChanged).toHaveBeenNthCalledWith(
      3,
      context.ownerKey,
      expect.objectContaining({
        kind: "file.deleted",
        file: { uuid: file.uuid, stream_uuid: STREAM_A },
      }),
    );
    expect(useMessengerStore.getState().lastEpochVersion).toBe(107);
    expect(useMessengerStore.getState().skippedRealtimeEvents).toEqual([]);
  });

  it("keeps system folders stable after realtime folder updates", () => {
    const context = createContext();
    const applier = createSelectedModelApplier();
    useMessengerStore.getState().startBootstrap(context.ownerKey);

    applier.applyEvent(
      {
        epoch_version: 111,
        type: "folder",
        kind: "folder.created",
        folder: createFolderDto({
          uuid: MESSENGER_ALL_CHATS_FOLDER_UUID,
          title: "All chats",
          unread_count: 12,
          system_type: "all",
          folder_items: [],
        }),
      },
      context,
    );
    applier.applyEvent(
      {
        epoch_version: 112,
        type: "folder",
        kind: "folder.updated",
        folder: createFolderDto({
          uuid: MESSENGER_ALL_CHATS_FOLDER_UUID,
          title: "All chats",
          unread_count: 7,
          system_type: "all",
          folder_items: [
            {
              uuid: FOLDER_ITEM_A,
              project_id: PROJECT_A,
              folder_uuid: MESSENGER_ALL_CHATS_FOLDER_UUID,
              user_uuid: USER_A,
              stream_uuid: STREAM_A,
              chat_type: "stream",
              order_index: 10,
              pinned_at: null,
              unread_count: 1,
              active_unread_count: 1,
              passive_unread_count: 0,
              created_at: DATE,
              updated_at: DATE_LATER,
            },
          ],
          updated_at: DATE_LATER,
        }),
      },
      context,
    );

    expect(selectMessengerSidebarFolders(useMessengerStore.getState())).toEqual([
      expect.objectContaining({
        folderUuid: MESSENGER_ALL_CHATS_FOLDER_UUID,
        title: "All chats",
        unreadCount: 7,
        systemType: "all",
        items: [expect.objectContaining({ uuid: FOLDER_ITEM_A, unreadCount: 1 })],
      }),
    ]);
  });
  it.each(["loaded", "missing", "empty"] as const)(
    "preserves message chronology and previous snapshots with a %s tail during catch-up",
    async (tail) => {
      const context = createContext(createOwner(), {
        source: "catch_up",
        notificationsEnabled: false,
      });
      useMessengerStore.getState().startBootstrap(context.ownerKey);
      useWorkspaceMessageStore.getState().setOwner(context.ownerKey, false);
      const applier = createSelectedModelApplier({
        cache: { writeCreatedMessages: vi.fn() },
      });
      const lastMessageUuid = tail === "empty" ? null : MESSAGE_A;
      const metadataUpdatedAt = "2026-06-22T12:00:00Z";
      await applyStreamAndTopicSnapshot(applier, context, {
        stream: { last_message_uuid: lastMessageUuid, updated_at: metadataUpdatedAt },
        topic: { last_message_uuid: lastMessageUuid, updated_at: metadataUpdatedAt },
      });
      if (tail === "loaded") {
        useWorkspaceMessageStore
          .getState()
          .applyLiveCreatedMessage(adaptMessengerMessage(createMessageDto()));
      }
      const before = useMessengerStore.getState();

      await applier.applyEvents?.(
        [
          {
            type: "message",
            kind: "message.created",
            epoch_version: 3,
            message: createMessageDto({ uuid: MESSAGE_C, created_at: DATE_LATER }),
          },
          {
            type: "message",
            kind: "message.created",
            epoch_version: 4,
            message: createMessageDto({ uuid: MESSAGE_B, created_at: DATE_MIDDLE }),
          },
        ],
        context,
      );

      const after = useMessengerStore.getState();
      const expected = tail === "missing" ? MESSAGE_A : MESSAGE_C;
      expect(after.streamsById[STREAM_A]?.lastMessageUuid).toBe(expected);
      expect(after.topicsById[TOPIC_A]?.lastMessageUuid).toBe(expected);
      for (const id of [`stream:${STREAM_A}`, `topic:${STREAM_A}:${TOPIC_A}`]) {
        expect(after.conversationsById[id]?.lastMessageUuid).toBe(expected);
        expect(before.conversationsById[id]?.lastMessageUuid).toBe(lastMessageUuid);
      }
      expect(after.streamsById[STREAM_A]?.updatedAt).toBe(metadataUpdatedAt);
      expect(after.topicsById[TOPIC_A]?.updatedAt).toBe(metadataUpdatedAt);
      expect(before.streamsById[STREAM_A]?.lastMessageUuid).toBe(lastMessageUuid);
      expect(before.topicsById[TOPIC_A]?.lastMessageUuid).toBe(lastMessageUuid);
    },
  );

  it("batches adjacent creates and flushes before edit, read and delete events", async () => {
    const context = createContext(createOwner(), {
      source: "catch_up",
      notificationsEnabled: false,
    });
    useMessengerStore.getState().startBootstrap(context.ownerKey);
    useWorkspaceMessageStore.getState().setOwner(context.ownerKey, false);
    const calls: string[] = [];
    const cache = {
      writeCreatedMessages: vi.fn((_owner: string, messages: readonly { uuid: string }[]) => {
        calls.push(`create:${messages.map((message) => message.uuid).join(",")}`);
      }),
      patchCachedMessage: vi.fn(() => {
        calls.push("patch");
      }),
      advanceReadBoundary: vi.fn(() => {
        calls.push("read");
      }),
      deleteCachedMessage: vi.fn(() => {
        calls.push("delete");
      }),
      writeRealtimeCursor: vi.fn(),
    };
    const applier = createSelectedModelApplier({ cache });
    const events: WorkspaceRealtimeEvent[] = [
      { type: "message", kind: "message.created", epoch_version: 1, message: createMessageDto() },
      {
        type: "message",
        kind: "message.created",
        epoch_version: 2,
        message: createMessageDto({ uuid: MESSAGE_B }),
      },
      {
        type: "message",
        kind: "message.updated",
        epoch_version: 3,
        message: createMessageDto({ payload: { kind: "markdown", content: "edited" } }),
      },
      { type: "message", kind: "message.read", epoch_version: 4, message: createMessageDto() },
      {
        type: "message",
        kind: "message.deleted",
        epoch_version: 5,
        message: { uuid: MESSAGE_A, stream_uuid: STREAM_A, topic_uuid: TOPIC_A },
      },
      {
        type: "message",
        kind: "message.created",
        epoch_version: 6,
        message: createMessageDto({ uuid: MESSAGE_C }),
      },
    ];
    await applier.applyEvents?.(events, context);
    expect(calls).toEqual([
      `create:${MESSAGE_A},${MESSAGE_B}`,
      "patch",
      "read",
      "patch",
      "delete",
      `create:${MESSAGE_C}`,
    ]);
    expect(cache.writeCreatedMessages).toHaveBeenCalledTimes(2);
    expect(cache.writeCreatedMessages.mock.calls[0]?.[1]).toHaveLength(2);
    expect(useWorkspaceMessageStore.getState().messagesById[MESSAGE_A]).toBeUndefined();
    expect(useMessengerStore.getState().lastEpochVersion).toBe(6);
    expect(cache.writeRealtimeCursor).toHaveBeenCalledTimes(3);
  });

  it.each(["stale", "abort"])(
    "does not publish a created batch after %s invalidation",
    async (change) => {
      const controller = new AbortController();
      const context = createContext(createOwner(), {
        source: "catch_up",
        signal: controller.signal,
      });
      useMessengerStore.getState().startBootstrap(context.ownerKey);
      useWorkspaceMessageStore.getState().setOwner(context.ownerKey, false);
      let current = true;
      let release: (() => void) | undefined;
      const pending = new Promise<void>((resolve) => {
        release = resolve;
      });
      const writeCreatedMessages = vi.fn(() => pending);
      const applier = createSelectedModelApplier({
        cache: { writeCreatedMessages },
        isOwnerCurrent: () => current,
      });
      const application = applier.applyEvents?.(
        [
          {
            type: "message",
            kind: "message.created",
            epoch_version: 1,
            message: createMessageDto(),
          },
        ],
        context,
      );
      await vi.waitFor(() => expect(writeCreatedMessages).toHaveBeenCalledOnce());
      if (change === "abort") controller.abort();
      else current = false;
      release?.();
      await application;
      expect(useMessengerStore.getState().lastEpochVersion).toBeNull();
      expect(
        useMessengerBackgroundProjectionStore.getState().projectionsByOwnerKey[context.ownerKey],
      ).toBeUndefined();
    },
  );
  it("batches background creates without writing into the active owner's stores", async () => {
    const active = createContext();
    useMessengerStore.getState().startBootstrap(active.ownerKey);
    useWorkspaceMessageStore.getState().setOwner(active.ownerKey, false);
    const background = createContext(createOwner({ projectId: "background-project" }), {
      surface: "background",
      source: "catch_up",
      notificationsEnabled: false,
    });
    const writeCreatedMessages = vi.fn();
    const { messages } = authorizeBackgroundModel(background.owner);
    const applier = createMessengerRealtimeApplier({
      cache: { writeCreatedMessages },
      requireOwnerCatalog: false,
    });
    const events: WorkspaceRealtimeEvent[] = [
      { type: "message", kind: "message.created", epoch_version: 1, message: createMessageDto() },
      {
        type: "message",
        kind: "message.created",
        epoch_version: 2,
        message: createMessageDto({ uuid: MESSAGE_B }),
      },
    ];
    await applier.applyEvents?.(events, background);
    expect(writeCreatedMessages).toHaveBeenCalledOnce();
    expect(writeCreatedMessages).toHaveBeenCalledWith(
      background.ownerKey,
      expect.arrayContaining([
        expect.objectContaining({ uuid: MESSAGE_A }),
        expect.objectContaining({ uuid: MESSAGE_B }),
      ]),
      2,
      expect.any(Function),
    );
    expect(useWorkspaceMessageStore.getState().messagesById).toEqual({});
    expect(Object.keys(messages.getState().messagesById)).toEqual(
      expect.arrayContaining([MESSAGE_A, MESSAGE_B]),
    );
    expect(useMessengerStore.getState().lastEpochVersion).toBeNull();
    expect(
      useMessengerBackgroundProjectionStore.getState().projectionsByOwnerKey[background.ownerKey]
        ?.lastEpochVersion,
    ).toBe(2);
  });
  it("bounds created batches when a catch-up page contains more than 100 events", async () => {
    const context = createContext(createOwner(), {
      source: "catch_up",
      notificationsEnabled: false,
    });
    useMessengerStore.getState().startBootstrap(context.ownerKey);
    useWorkspaceMessageStore.getState().setOwner(context.ownerKey, false);
    const writeCreatedMessages = vi.fn();
    const applier = createSelectedModelApplier({ cache: { writeCreatedMessages } });
    const events: WorkspaceRealtimeEvent[] = Array.from({ length: 105 }, (_, index) => ({
      type: "message",
      kind: "message.created",
      epoch_version: index + 1,
      message: createMessageDto(),
    }));
    await applier.applyEvents?.(events, context);
    expect(writeCreatedMessages).toHaveBeenCalledTimes(2);
    expect(writeCreatedMessages).toHaveBeenNthCalledWith(
      1,
      context.ownerKey,
      expect.any(Array),
      100,
      expect.any(Function),
    );
    expect(writeCreatedMessages).toHaveBeenNthCalledWith(
      2,
      context.ownerKey,
      expect.any(Array),
      105,
      expect.any(Function),
    );
  });
});

it("applies a personalized poll update through the message guard and realtime applier", async () => {
  useMessengerStore.getState().clear();
  useWorkspaceMessageStore.getState().clear();
  const context = createContext();
  useMessengerStore.getState().startBootstrap(context.ownerKey);
  const payload = {
    kind: "poll" as const,
    questions: [{ uuid: MESSAGE_B, text: "Q", options: [{ uuid: MESSAGE_C, text: "A" }] }],
    multiple_answers: false,
    is_anonymous: false,
    allow_revote: true,
    results_visibility: "after_vote" as const,
  };
  const initial = createMessageDto({
    payload,
    poll_state: { revision: 1, is_closed: false, voter_count: 0, questions: [], my_votes: [] },
  });
  const update = {
    ...initial,
    poll_state: {
      revision: 2,
      is_closed: false,
      voter_count: 1,
      questions: [
        {
          question_uuid: MESSAGE_B,
          voter_count: 1,
          option_counts: { [MESSAGE_C]: 1 },
          option_voter_previews: { [MESSAGE_C]: [initial.user_uuid] },
        },
      ],
      my_votes: [{ question_uuid: MESSAGE_B, option_uuids: [MESSAGE_C] }],
    },
  };
  expect(isWorkspaceMessengerMessageDto(update)).toBe(true);
  const cache = { writeConversationMessagePage: vi.fn(), patchCachedMessage: vi.fn() };
  const applier = createSelectedModelApplier({ cache });
  await applier.applyEvent(
    { epoch_version: 1, type: "message", kind: "message.created", message: initial },
    context,
  );
  await applier.applyEvent(
    { epoch_version: 2, type: "message", kind: "message.updated", message: update },
    context,
  );
  expect(useWorkspaceMessageStore.getState().messagesById[MESSAGE_A]?.pollState).toMatchObject({
    revision: 2,
    myVotes: [{ questionUuid: MESSAGE_B, optionUuids: [MESSAGE_C] }],
    questions: [{ optionVoterPreviews: { [MESSAGE_C]: [initial.user_uuid] } }],
  });
  expect(cache.patchCachedMessage).toHaveBeenCalledWith(
    context.ownerKey,
    expect.objectContaining({
      pollState: expect.objectContaining({
        revision: 2,
        questions: [
          expect.objectContaining({ optionVoterPreviews: { [MESSAGE_C]: [initial.user_uuid] } }),
        ],
      }),
    }),
    expect.any(Function),
  );

  useWorkspaceMessageStore.getState().setOwnMessageReaction(MESSAGE_A, "eyes", MESSAGE_B);
  await applier.applyEvent(
    { epoch_version: 3, type: "message", kind: "message.updated", message: initial },
    context,
  );
  expect(cache.patchCachedMessage).toHaveBeenLastCalledWith(
    context.ownerKey,
    expect.objectContaining({
      pollState: expect.objectContaining({ revision: 2 }),
      ownReactionUuidsByEmojiName: { eyes: MESSAGE_B },
    }),
    expect.any(Function),
  );
});
