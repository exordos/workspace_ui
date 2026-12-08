import { afterEach, describe, expect, it } from "vitest";
import type {
  WorkspaceRealtimeEventContext,
  WorkspaceRealtimeTransportState,
} from "~/platform/realtime/workspace-realtime-runtime.lib";
import { normalizeWorkspaceWebSocketFrame } from "~/shared/api/messenger-realtime.api";
import type {
  WorkspaceMessengerMessageDto,
  WorkspaceMessengerStreamDto,
  WorkspaceMessengerTopicDto,
} from "~/shared/api/messenger.types";
import { createActivityRealtimeApplier } from "./activity-realtime-applier.lib";
import { useActivityStore, type ActivityUnreadMention } from "./activity.model";

const OWNER_KEY = "owner-1";
const PROJECT_UUID = "11111111-1111-4111-8111-111111111111";
const STREAM_UUID = "22222222-2222-4222-8222-222222222222";
const SECOND_STREAM_UUID = "33333333-3333-4333-8333-333333333333";
const TOPIC_UUID = "44444444-4444-4444-8444-444444444444";
const SECOND_TOPIC_UUID = "55555555-5555-4555-8555-555555555555";
const USER_UUID = "66666666-6666-4666-8666-666666666666";
const MESSAGE_UUID = "77777777-7777-4777-8777-777777777777";
const DATE = "2026-08-07T10:00:00Z";

const context: WorkspaceRealtimeEventContext = {
  ownerKey: OWNER_KEY,
  owner: {
    accountId: "account-1",
    instanceId: "instance-1",
    organizationId: "organization-1",
    projectId: PROJECT_UUID,
    userUuid: USER_UUID,
    runtimeGeneration: 7,
  },
  surface: "active",
  source: "websocket",
};

function messageDto(
  overrides: Partial<WorkspaceMessengerMessageDto> = {},
): WorkspaceMessengerMessageDto {
  return {
    uuid: MESSAGE_UUID,
    project_id: PROJECT_UUID,
    stream_uuid: STREAM_UUID,
    topic_uuid: TOPIC_UUID,
    author_uuid: USER_UUID,
    payload: { kind: "markdown", content: "hello" },
    user_uuid: USER_UUID,
    read: false,
    pinned: false,
    starred: false,
    is_own: false,
    mentioned: true,
    reactions: {},
    reaction_users: {},
    created_at: DATE,
    updated_at: DATE,
    ...overrides,
  };
}

function streamDto(uuid = STREAM_UUID): WorkspaceMessengerStreamDto {
  return {
    uuid,
    name: "Stream",
    description: "",
    project_id: PROJECT_UUID,
    owner: USER_UUID,
    user_uuid: USER_UUID,
    role: "member",
    notification_mode: "all_messages",
    unread_count: 0,
    active_unread_count: 0,
    passive_unread_count: 0,
    source_name: "native",
    invite_only: false,
    announce: false,
    private: false,
    is_archived: false,
    created_at: DATE,
    updated_at: DATE,
  };
}

function topicDto(uuid = TOPIC_UUID, streamUuid = STREAM_UUID): WorkspaceMessengerTopicDto {
  return {
    uuid,
    project_id: PROJECT_UUID,
    name: "Topic",
    stream_uuid: streamUuid,
    user_uuid: USER_UUID,
    unread_count: 0,
    active_unread_count: 0,
    passive_unread_count: 0,
    is_default: false,
    is_done: false,
    notification_mode: "default",
    created_at: DATE,
    updated_at: DATE,
  };
}

function bootstrap(mentions: readonly ActivityUnreadMention[] = []): void {
  const store = useActivityStore.getState();
  const token = store.startUnreadMentionsBootstrap(OWNER_KEY, context.owner.runtimeGeneration);
  store.finishUnreadMentionsBootstrap(OWNER_KEY, context.owner.runtimeGeneration, token, mentions);
}

function transportState(
  mode: WorkspaceRealtimeTransportState["mode"],
): WorkspaceRealtimeTransportState {
  return {
    owner: context.owner,
    ownerKey: context.ownerKey,
    surface: context.surface,
    mode,
    lastEpochVersion: null,
    reconnectAttempt: mode === "reconnecting" ? 1 : 0,
  };
}

afterEach(() => {
  useActivityStore.getState().clear();
});

describe("activity realtime applier", () => {
  it("records a full live mention from message.created and removes it on delete", () => {
    bootstrap();
    const applier = createActivityRealtimeApplier();
    const websocketEvent = normalizeWorkspaceWebSocketFrame({
      schema_version: 1,
      uuid: "99999999-9999-4999-8999-999999999999",
      epoch_version: 5,
      project_id: PROJECT_UUID,
      user_uuid: USER_UUID,
      object_type: "message",
      action: "created",
      payload: {
        kind: "message.created",
        ...messageDto({ payload: { kind: "markdown", content: "A live mention" } }),
      },
      created_at: DATE,
      updated_at: DATE,
    });
    if (websocketEvent == null) throw new Error("Expected a normalized message.created event");

    applier.applyEvent(websocketEvent, context);

    expect(useActivityStore.getState()).toMatchObject({
      liveMentionMessagesByUuid: {
        [MESSAGE_UUID]: {
          uuid: MESSAGE_UUID,
          projectId: PROJECT_UUID,
          streamUuid: STREAM_UUID,
          topicUuid: TOPIC_UUID,
          payload: { kind: "markdown", content: "A live mention" },
          read: false,
          mentioned: true,
        },
      },
      liveMentionMessagesLastEpochVersion: 5,
    });

    applier.applyEvent(
      {
        epoch_version: 6,
        type: "message",
        kind: "message.deleted",
        message: {
          uuid: MESSAGE_UUID,
          stream_uuid: STREAM_UUID,
          topic_uuid: TOPIC_UUID,
        },
      },
      context,
    );

    expect(useActivityStore.getState()).toMatchObject({
      liveMentionMessagesByUuid: {},
      liveMentionMessagesLastEpochVersion: 6,
    });
  });

  it("does not add non-mentions or events from an inactive surface to the live overlay", () => {
    bootstrap();
    const applier = createActivityRealtimeApplier();

    applier.applyEvent(
      {
        epoch_version: 7,
        type: "message",
        kind: "message.created",
        message: messageDto({ uuid: "88888888-8888-4888-8888-888888888888", mentioned: false }),
      },
      context,
    );
    applier.applyEvent(
      {
        epoch_version: 8,
        type: "message",
        kind: "message.created",
        message: messageDto(),
      },
      { ...context, surface: "background" },
    );

    expect(useActivityStore.getState().liveMentionMessagesByUuid).toEqual({});
  });

  it("reconciles message snapshots and treats message.read as a topic boundary", () => {
    bootstrap([
      {
        uuid: "00000000-0000-4000-8000-000000000000",
        streamUuid: STREAM_UUID,
        topicUuid: TOPIC_UUID,
        createdAt: DATE,
      },
      {
        uuid: "message-other-topic",
        streamUuid: STREAM_UUID,
        topicUuid: SECOND_TOPIC_UUID,
        createdAt: DATE,
      },
    ]);
    const applier = createActivityRealtimeApplier();

    applier.applyEvent(
      { epoch_version: 10, type: "message", kind: "message.created", message: messageDto() },
      context,
    );
    applier.applyEvent(
      {
        epoch_version: 11,
        type: "message",
        kind: "message.read",
        message: messageDto({ read: true }),
      },
      context,
    );

    expect(useActivityStore.getState()).toMatchObject({
      unreadMentionsCount: 1,
      unreadMentionsByUuid: { "message-other-topic": expect.any(Object) },
    });
  });

  it("applies exact reads, topic reads and stream reads without double counting", () => {
    bootstrap([
      { uuid: MESSAGE_UUID, streamUuid: STREAM_UUID, topicUuid: TOPIC_UUID, createdAt: DATE },
      {
        uuid: "message-topic-2",
        streamUuid: STREAM_UUID,
        topicUuid: SECOND_TOPIC_UUID,
        createdAt: DATE,
      },
      {
        uuid: "message-stream-2",
        streamUuid: SECOND_STREAM_UUID,
        topicUuid: SECOND_TOPIC_UUID,
        createdAt: DATE,
      },
    ]);
    const applier = createActivityRealtimeApplier();

    applier.applyEvent(
      { epoch_version: 20, type: "messages", kind: "messages.read", messageUuids: [MESSAGE_UUID] },
      context,
    );
    applier.applyEvent(
      {
        epoch_version: 21,
        type: "topic",
        kind: "topic.read",
        topic: topicDto(SECOND_TOPIC_UUID),
      },
      context,
    );
    applier.applyEvent(
      {
        epoch_version: 22,
        type: "stream",
        kind: "stream.read",
        stream: streamDto(SECOND_STREAM_UUID),
      },
      context,
    );

    expect(useActivityStore.getState()).toMatchObject({
      unreadMentionsCount: 0,
      unreadMentionsByUuid: {},
    });
  });

  it("buffers catch-up events during bootstrap and ignores inactive owners", () => {
    const store = useActivityStore.getState();
    const token = store.startUnreadMentionsBootstrap(OWNER_KEY, context.owner.runtimeGeneration);
    const applier = createActivityRealtimeApplier();

    applier.applyEvent(
      { epoch_version: 30, type: "message", kind: "message.created", message: messageDto() },
      context,
    );
    applier.applyEvent(
      { epoch_version: 31, type: "message", kind: "message.created", message: messageDto() },
      { ...context, surface: "background" },
    );
    store.finishUnreadMentionsBootstrap(OWNER_KEY, context.owner.runtimeGeneration, token, []);

    expect(useActivityStore.getState()).toMatchObject({
      unreadMentionsCount: 1,
      unreadMentionsLastEpochVersion: 30,
    });
  });

  it("refreshes unread mentions after reconnect but not on the initial connection", () => {
    bootstrap([
      { uuid: MESSAGE_UUID, streamUuid: STREAM_UUID, topicUuid: TOPIC_UUID, createdAt: DATE },
    ]);
    const applier = createActivityRealtimeApplier();

    applier.onTransportStateChange(transportState("connected"), context);
    expect(useActivityStore.getState()).toMatchObject({
      staleVersion: 0,
      unreadMentionsCount: 1,
      unreadMentionsStatus: "ready",
    });

    applier.onTransportStateChange(transportState("reconnecting"), context);
    applier.onTransportStateChange(transportState("catching_up"), context);
    applier.onTransportStateChange(transportState("connected"), context);

    expect(useActivityStore.getState()).toMatchObject({
      staleVersion: 1,
      unreadMentionsCount: null,
      unreadMentionsStatus: "idle",
    });
  });

  it("invalidates an open starred list after reconnect and only for membership changes", () => {
    const store = useActivityStore.getState();
    store.startStarredTracking(OWNER_KEY, context.owner.runtimeGeneration);
    const version = store.beginStarredRequest(OWNER_KEY, context.owner.runtimeGeneration);
    if (version == null) throw new Error("Expected tracking");
    store.finishStarredRequest(OWNER_KEY, context.owner.runtimeGeneration, version, [MESSAGE_UUID]);
    const applier = createActivityRealtimeApplier();
    const event = normalizeWorkspaceWebSocketFrame({
      schema_version: 1,
      uuid: "99999999-9999-4999-8999-999999999999",
      epoch_version: 5,
      project_id: PROJECT_UUID,
      user_uuid: USER_UUID,
      object_type: "message",
      action: "updated",
      payload: { kind: "message.updated", ...messageDto({ starred: true }) },
      created_at: DATE,
      updated_at: DATE,
    });
    if (event == null) throw new Error("Expected event");
    applier.applyEvent(event, context);
    expect(useActivityStore.getState().starredTracking?.version).toBe(0);
    const unstarEvent = normalizeWorkspaceWebSocketFrame({
      schema_version: 1,
      uuid: "99999999-9999-4999-8999-999999999998",
      epoch_version: 6,
      project_id: PROJECT_UUID,
      user_uuid: USER_UUID,
      object_type: "message",
      action: "updated",
      payload: { kind: "message.updated", ...messageDto({ starred: false }) },
      created_at: DATE,
      updated_at: DATE,
    });
    if (unstarEvent == null) throw new Error("Expected unstar event");
    applier.applyEvent(unstarEvent, context);
    expect(useActivityStore.getState().starredTracking?.version).toBe(1);
    applier.applyEvent(unstarEvent, context);
    expect(useActivityStore.getState().starredTracking?.version).toBe(1);
    applier.onTransportStateChange(transportState("connected"), context);
    applier.onTransportStateChange(transportState("reconnecting"), context);
    applier.onTransportStateChange(transportState("connected"), context);
    expect(useActivityStore.getState().starredTracking?.version).toBe(2);
  });

  it("forgets old membership after a fresh head snapshot", () => {
    const store = useActivityStore.getState();
    const generation = context.owner.runtimeGeneration;
    store.startStarredTracking(OWNER_KEY, generation);
    store.finishStarredRequest(OWNER_KEY, generation, 0, [MESSAGE_UUID], true);
    store.invalidateStarred(OWNER_KEY, generation);
    const version = store.beginStarredRequest(OWNER_KEY, generation);
    if (version == null) throw new Error("Expected tracking");
    store.finishStarredRequest(OWNER_KEY, generation, version, [], true);
    store.applyStarredEvent(OWNER_KEY, generation, MESSAGE_UUID, true);
    expect(useActivityStore.getState().starredTracking?.version).toBe(version + 1);
  });

  it("does not invalidate a page for unrelated unstarred updates during loading", () => {
    const store = useActivityStore.getState();
    const generation = context.owner.runtimeGeneration;
    store.startStarredTracking(OWNER_KEY, generation);
    const version = store.beginStarredRequest(OWNER_KEY, generation);
    if (version == null) throw new Error("Expected tracking");
    store.applyStarredEvent(OWNER_KEY, generation, "unrelated-1", false);
    store.applyStarredEvent(OWNER_KEY, generation, "unrelated-2", false);
    expect(useActivityStore.getState().starredTracking?.version).toBe(version);
    expect(store.finishStarredRequest(OWNER_KEY, generation, version, [MESSAGE_UUID], true)).toBe(
      true,
    );
    expect(useActivityStore.getState().starredTracking?.version).toBe(version);
  });

  it("refreshes unread mentions after an epoch-lag catch-up", () => {
    bootstrap([
      { uuid: MESSAGE_UUID, streamUuid: STREAM_UUID, topicUuid: TOPIC_UUID, createdAt: DATE },
    ]);
    const applier = createActivityRealtimeApplier();

    applier.onTransportStateChange(transportState("connected"), context);
    applier.onTransportStateChange(transportState("disconnecting"), context);
    applier.onTransportStateChange(transportState("catching_up"), context);
    applier.onTransportStateChange(transportState("connecting"), context);
    applier.onTransportStateChange(transportState("connected"), context);

    expect(useActivityStore.getState()).toMatchObject({
      staleVersion: 1,
      unreadMentionsCount: null,
      unreadMentionsStatus: "idle",
    });
  });
});
