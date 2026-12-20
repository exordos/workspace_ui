import type {
  WorkspaceMessengerCachedMessagePayload,
  WorkspaceMessengerComposerDraftCacheRow,
} from "./workspace-messenger-cache-db";
import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  advanceMessengerReadBoundaryCache,
  clearMessengerMessagePointerCache,
  createMessengerCatalogCacheReconcileFence,
  deleteCachedStreamMessageBuckets,
  deleteCachedMessage,
  deleteCachedTopicMessageBuckets,
  deleteOwnMessageReaction,
  deleteOwnMessageReactionsForMessage,
  deleteOwnMessageReactionsForMessages,
  deleteExpiredMessengerSearchResults,
  deleteMessengerReadBoundaryCache,
  deleteWorkspaceMessengerCacheDatabase,
  deleteWorkspaceMessengerOwnerCache,
  markCachedMessagesRead,
  openWorkspaceMessengerCacheDb,
  patchCachedMessage,
  readCachedMessagesByUuids,
  readWorkspaceComposerDraft,
  readConversationMessageWindow,
  readMessengerCatalogCache,
  readMessengerReadBoundaries,
  readOwnMessageReaction,
  readOwnMessageReactions,
  readMessengerSearchResults,
  readWorkspaceMessengerCacheDiagnostics,
  replaceOwnMessageReactionsForOwner,
  replaceOwnMessageReactionsForMessage,
  repairMessengerMessagePointerCache,
  resetWorkspaceMessengerCacheDbSingletonForTests,
  WORKSPACE_MESSENGER_CACHE_DB_NAME,
  WORKSPACE_MESSENGER_CACHE_DB_VERSION,
  workspaceMessengerMessageOrderKey,
  upsertCachedMessages,
  upsertMessengerConversationsCache,
  upsertMessengerFolderSnapshotsCache,
  upsertMessengerStreamsCache,
  upsertOwnMessageReaction,
  writeConversationMessagePage,
  writeMessengerCatalogCache,
  writeMessengerSearchResults,
  writeRealtimeCursor,
  writeRealtimeMessages,
} from "./workspace-messenger-cache-db";

const OWNER = "account:a:org:o:project:p:user:u";
const OTHER_OWNER = "account:b:org:o:project:p:user:u";
const STREAM = "stream-a";
const TOPIC = "topic-a";
const STREAM_CONVERSATION = `stream:${STREAM}`;
const TOPIC_CONVERSATION = `topic:${STREAM}:${TOPIC}`;
const USER_UUID = "user-a";

function message(uuid: string, createdAt: string) {
  return {
    uuid,
    conversationId: TOPIC_CONVERSATION,
    streamUuid: STREAM,
    topicUuid: TOPIC,
    payload: { kind: "markdown" as const, content: `Message ${uuid}` },
    createdAt,
    updatedAt: createdAt,
  };
}

function ownReaction(messageUuid: string, emojiName: string, reactionUuid: string) {
  return {
    messageUuid,
    userUuid: USER_UUID,
    reactionUuid,
    emojiName,
    createdAt: "2026-07-01T08:00:00.000Z",
    updatedAt: "2026-07-01T08:00:00.000Z",
  };
}

async function seedLegacyComposerDraft<TContent>(
  ownerKey: string,
  conversationId: string,
  draft: Omit<
    WorkspaceMessengerComposerDraftCacheRow<TContent>,
    "id" | "ownerKey" | "conversationId"
  >,
): Promise<void> {
  const db = await openWorkspaceMessengerCacheDb();
  const transaction = db.transaction("composerDrafts", "readwrite");
  transaction.objectStore("composerDrafts").put({
    id: `${ownerKey}:${conversationId}`,
    ownerKey,
    conversationId,
    ...draft,
  } satisfies WorkspaceMessengerComposerDraftCacheRow<TContent>);
  await new Promise<void>((resolve, reject) => {
    transaction.addEventListener("complete", () => resolve());
    transaction.addEventListener("error", () =>
      reject(new Error(transaction.error?.message ?? "Cannot seed legacy composer draft")),
    );
    transaction.addEventListener("abort", () =>
      reject(new Error(transaction.error?.message ?? "Cannot seed legacy composer draft")),
    );
  });
}

afterEach(async () => {
  try {
    const db = await openWorkspaceMessengerCacheDb();
    db.close();
  } catch {
    // no open DB
  }
  resetWorkspaceMessengerCacheDbSingletonForTests();
  await deleteWorkspaceMessengerCacheDatabase();
});

describe("workspace-messenger-cache-db", () => {
  it("reports footprint counts for the requested owner only", async () => {
    const updatedAt = "2026-07-01T08:00:00.000Z";
    await writeMessengerCatalogCache(OWNER, {
      streams: [{ uuid: STREAM, updatedAt }],
      conversations: [{ id: STREAM_CONVERSATION, streamUuid: STREAM, title: "Channel", updatedAt }],
      folders: [{ uuid: "folder-a", updatedAt }],
    });
    await upsertCachedMessages(OWNER, [message("message-a", updatedAt)]);
    await upsertCachedMessages(OTHER_OWNER, [
      message("message-a", updatedAt),
      message("message-b", updatedAt),
    ]);

    await expect(readWorkspaceMessengerCacheDiagnostics(OWNER)).resolves.toEqual({
      ownerKey: OWNER,
      hasOwnerMeta: true,
      ownerMetaLastHydratedAt: expect.any(Number),
      streamsCount: 1,
      conversationsCount: 1,
      messagesCount: 1,
      foldersCount: 1,
    });
    await expect(readWorkspaceMessengerCacheDiagnostics(OTHER_OWNER)).resolves.toEqual({
      ownerKey: OTHER_OWNER,
      hasOwnerMeta: false,
      ownerMetaLastHydratedAt: null,
      streamsCount: 0,
      conversationsCount: 0,
      messagesCount: 2,
      foldersCount: 0,
    });
  });
  it.each(["database-open", "row-read"] as const)(
    "rejects catalog writes invalidated during %s",
    async (phase) => {
      const updatedAt = "2026-07-01T08:00:00.000Z";
      const original = {
        streams: [{ uuid: STREAM, color: 0x2563eb, updatedAt }],
        conversations: [
          {
            id: STREAM_CONVERSATION,
            streamUuid: STREAM,
            title: "Original conversation",
            updatedAt,
          },
        ],
        folders: [{ uuid: "folder-a", updatedAt }],
        folderItems: [
          {
            uuid: "item-a",
            folderUuid: "folder-a",
            conversationId: STREAM_CONVERSATION,
            streamUuid: STREAM,
            chatType: "stream" as const,
            orderIndex: 1,
            updatedAt,
          },
        ],
      };
      await writeMessengerCatalogCache(OWNER, original);
      const guards = Array.from({ length: 3 }, () =>
        vi
          .fn()
          .mockReturnValueOnce(phase === "row-read")
          .mockReturnValue(false),
      );

      await Promise.all([
        upsertMessengerStreamsCache(
          OWNER,
          [{ ...original.streams[0], uuid: STREAM, color: 0xff0000 }],
          {
            shouldApply: guards[0],
          },
        ),
        upsertMessengerConversationsCache(
          OWNER,
          [
            {
              ...original.conversations[0],
              id: STREAM_CONVERSATION,
              streamUuid: STREAM,
              title: "Stale",
            },
          ],
          { shouldApply: guards[1] },
        ),
        upsertMessengerFolderSnapshotsCache(
          OWNER,
          [{ ...original.folders[0], uuid: "folder-a", updatedAt: "2026-07-01T09:00:00.000Z" }],
          [
            {
              ...original.folderItems[0],
              uuid: "item-a",
              folderUuid: "folder-a",
              conversationId: STREAM_CONVERSATION,
              streamUuid: STREAM,
              chatType: "stream",
              orderIndex: 100,
            },
          ],
          { shouldApply: guards[2] },
        ),
      ]);

      const snapshot = await readMessengerCatalogCache(OWNER);
      expect(snapshot.streams[0]?.color).toBe(0x2563eb);
      expect(snapshot.conversations[0]?.title).toBe("Original conversation");
      expect(snapshot.folders[0]?.updatedAt).toBe(updatedAt);
      expect(snapshot.folderItems[0]?.orderIndex).toBe(1);
      for (const guard of guards) {
        expect(guard.mock.calls.length).toBeGreaterThanOrEqual(phase === "row-read" ? 2 : 1);
      }
    },
  );

  it("does not fill a missing stream color after its pending row write is invalidated", async () => {
    await upsertMessengerStreamsCache(OWNER, [
      { uuid: STREAM, color: null, updatedAt: "2026-07-01T09:00:00.000Z" },
    ]);
    const shouldApply = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);

    await upsertMessengerStreamsCache(
      OWNER,
      [{ uuid: STREAM, color: 0x2563eb, updatedAt: "2026-07-01T08:00:00.000Z" }],
      { shouldApply },
    );

    expect(shouldApply).toHaveBeenCalledTimes(2);
    const cached = await readMessengerCatalogCache(OWNER);
    expect(cached.streams[0]?.color).toBeNull();
  });

  it("opens a new Workspace cache database with the current schema", async () => {
    const db = await openWorkspaceMessengerCacheDb();

    expect(db.name).toBe(WORKSPACE_MESSENGER_CACHE_DB_NAME);
    expect(db.version).toBe(WORKSPACE_MESSENGER_CACHE_DB_VERSION);
    expect([...db.objectStoreNames]).toEqual([
      "composerDrafts",
      "conversations",
      "folderItems",
      "folders",
      "messageBuckets",
      "messageWindows",
      "messages",
      "ownMessageReactions",
      "ownerMeta",
      "readBoundaries",
      "realtimeCursor",
      "searchResults",
      "streamBindings",
      "streams",
      "topics",
      "users",
    ]);

    const transaction = db.transaction("ownMessageReactions", "readonly");
    expect([...transaction.objectStore("ownMessageReactions").indexNames]).toEqual([
      "byOwner",
      "byOwnerMessage",
      "byOwnerReactionUuid",
    ]);

    const composerDraftTransaction = db.transaction("composerDrafts", "readonly");
    expect([...composerDraftTransaction.objectStore("composerDrafts").indexNames]).toEqual([
      "byOwner",
    ]);
  });

  it("reads legacy composer drafts independently by owner and conversation", async () => {
    await seedLegacyComposerDraft(OWNER, TOPIC_CONVERSATION, {
      snapshotId: "snapshot-a",
      content: { text: "Черновик" },
      updatedAt: 100,
    });
    await seedLegacyComposerDraft(OTHER_OWNER, TOPIC_CONVERSATION, {
      snapshotId: "snapshot-b",
      content: { text: "Другой владелец" },
      updatedAt: 200,
    });

    await expect(
      readWorkspaceComposerDraft<{ text: string }>(OWNER, TOPIC_CONVERSATION),
    ).resolves.toEqual({
      id: `${OWNER}:${TOPIC_CONVERSATION}`,
      ownerKey: OWNER,
      conversationId: TOPIC_CONVERSATION,
      snapshotId: "snapshot-a",
      content: { text: "Черновик" },
      updatedAt: 100,
    });
    await expect(
      readWorkspaceComposerDraft<{ text: string }>(OTHER_OWNER, TOPIC_CONVERSATION),
    ).resolves.toMatchObject({ snapshotId: "snapshot-b" });
  });

  it("removes composer drafts with the rest of an owner cache", async () => {
    await seedLegacyComposerDraft(OWNER, TOPIC_CONVERSATION, {
      snapshotId: "snapshot-a",
      content: { text: "Черновик" },
      updatedAt: 100,
    });
    await seedLegacyComposerDraft(OTHER_OWNER, TOPIC_CONVERSATION, {
      snapshotId: "snapshot-b",
      content: { text: "Другой владелец" },
      updatedAt: 100,
    });

    await deleteWorkspaceMessengerOwnerCache(OWNER);

    await expect(readWorkspaceComposerDraft(OWNER, TOPIC_CONVERSATION)).resolves.toBeNull();
    await expect(
      readWorkspaceComposerDraft(OTHER_OWNER, TOPIC_CONVERSATION),
    ).resolves.toMatchObject({
      snapshotId: "snapshot-b",
    });
  });

  it("resets a complete owner snapshot after a cursor gap without deleting drafts", async () => {
    await writeMessengerCatalogCache(
      OWNER,
      { streams: [{ uuid: STREAM }], topics: [], folders: [], folderItems: [] },
      { completeCatalog: true },
    );
    await seedLegacyComposerDraft(OWNER, TOPIC_CONVERSATION, {
      snapshotId: "unsynced-draft",
      content: { text: "Offline draft" },
      updatedAt: 100,
    });

    const invalidated = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
    await deleteWorkspaceMessengerOwnerCache(OWNER, {
      preserveDrafts: true,
      isWriteCurrent: invalidated,
    });
    expect(await readMessengerCatalogCache(OWNER)).toMatchObject({
      ownerMeta: { hasCompleteCatalog: true },
      streams: [{ uuid: STREAM }],
    });

    await deleteWorkspaceMessengerOwnerCache(OWNER, {
      preserveDrafts: true,
      isWriteCurrent: () => true,
      requireWrite: true,
    });
    expect(await readMessengerCatalogCache(OWNER)).toMatchObject({
      ownerMeta: null,
      streams: [],
    });
    await expect(readWorkspaceComposerDraft(OWNER, TOPIC_CONVERSATION)).resolves.toMatchObject({
      snapshotId: "unsynced-draft",
    });
  });

  it("writes and reads catalog snapshots without leaking between owners", async () => {
    await writeMessengerCatalogCache(OWNER, {
      streams: [{ uuid: STREAM, color: 0x2563eb, updatedAt: "2026-07-01T08:00:00.000Z" }],
      topics: [{ uuid: TOPIC, streamUuid: STREAM, updatedAt: "2026-07-01T08:01:00.000Z" }],
      conversations: [
        {
          id: TOPIC_CONVERSATION,
          streamUuid: STREAM,
          topicUuid: TOPIC,
          title: "Topic",
          unreadCount: 2,
          lastMessageUuid: "msg-2",
          updatedAt: "2026-07-01T08:02:00.000Z",
        },
      ],
      folders: [{ uuid: "folder-a", updatedAt: "2026-07-01T08:03:00.000Z" }],
      folderItems: [
        {
          uuid: "folder-item-a",
          folderUuid: "folder-a",
          conversationId: STREAM_CONVERSATION,
          streamUuid: STREAM,
          chatType: "stream",
          orderIndex: 1,
          pinnedAt: null,
          updatedAt: "2026-07-01T08:04:00.000Z",
        },
      ],
      users: [{ uuid: "user-a", updatedAt: "2026-07-01T08:05:00.000Z" }],
      streamBindings: [
        {
          uuid: "binding-a",
          streamUuid: STREAM,
          updatedAt: "2026-07-01T08:06:00.000Z",
        },
      ],
      lastHydratedAt: 42,
    });
    await writeRealtimeCursor(OWNER, 77);

    const snapshot = await readMessengerCatalogCache(OWNER);
    const otherSnapshot = await readMessengerCatalogCache(OTHER_OWNER);

    expect(snapshot.ownerMeta?.lastHydratedAt).toBe(42);
    expect(snapshot.streams).toEqual([
      { uuid: STREAM, color: 0x2563eb, updatedAt: "2026-07-01T08:00:00.000Z" },
    ]);
    expect(snapshot.topics.map((topic) => topic.uuid)).toEqual([TOPIC]);
    expect(snapshot.conversations.map((conversation) => conversation.id)).toEqual([
      TOPIC_CONVERSATION,
    ]);
    expect(snapshot.folders.map((folder) => folder.uuid)).toEqual(["folder-a"]);
    expect(snapshot.folderItems.map((item) => item.uuid)).toEqual(["folder-item-a"]);
    expect(snapshot.users).toEqual([]);
    expect(snapshot.streamBindings.map((binding) => binding.uuid)).toEqual(["binding-a"]);
    expect(snapshot.realtimeCursor?.epochVersion).toBe(77);
    expect(otherSnapshot.streams).toEqual([]);
    expect(otherSnapshot.realtimeCursor).toBeNull();
  });

  it("restores a call reference from history after realtime replay without duplicating it", async () => {
    const card = {
      ...message("call", "2026-07-01T08:00:00.000Z"),
      payload: { kind: "call" as const, meetUuid: "01000000-0000-4000-8000-000000000001" },
    };
    await writeConversationMessagePage(OWNER, TOPIC_CONVERSATION, { messages: [card] });
    await writeRealtimeMessages(OWNER, [card]);
    const window = await readConversationMessageWindow(OWNER, TOPIC_CONVERSATION);
    expect(window.messages).toEqual([card]);
    expect(await readCachedMessagesByUuids(OWNER, [card.uuid])).toEqual([card]);
    expect(await readCachedMessagesByUuids(OTHER_OWNER, [card.uuid])).toEqual([]);
  });

  it("writes and reads cached messages by uuid without creating conversation windows", async () => {
    await upsertCachedMessages(OWNER, [
      message("msg-a", "2026-07-01T08:00:00.000Z"),
      message("msg-b", "2026-07-01T08:01:00.000Z"),
    ]);

    const messages = await readCachedMessagesByUuids(OWNER, ["msg-b", "msg-missing", "msg-a"]);
    const otherOwnerMessages = await readCachedMessagesByUuids(OTHER_OWNER, ["msg-a"]);
    const topicWindow = await readConversationMessageWindow(OWNER, TOPIC_CONVERSATION);

    expect(messages.map((item) => item.uuid)).toEqual(["msg-b", "msg-a"]);
    expect(otherOwnerMessages).toEqual([]);
    expect(topicWindow.messages).toEqual([]);
    expect(topicWindow.window).toBeNull();
  });

  it("repairs only selected deleted-message pointers without replacing newer activity", async () => {
    const otherTopic = "topic-b";
    const otherTopicConversation = `topic:${STREAM}:${otherTopic}`;
    const deletedMessageUuid = "msg-deleted";
    const newerMessageUuid = "msg-newer-topic";
    const replacement = message("msg-replacement", "2026-07-01T08:10:00.000Z");
    const newerCachedReplacement = {
      ...replacement,
      payload: { kind: "markdown" as const, content: "Edited replacement" },
      updatedAt: "2026-07-01T08:40:00.000Z",
    };

    await writeMessengerCatalogCache(OWNER, {
      streams: [
        {
          uuid: STREAM,
          lastMessageUuid: newerMessageUuid,
          updatedAt: "2026-07-01T08:30:00.000Z",
        },
      ],
      topics: [
        {
          uuid: TOPIC,
          streamUuid: STREAM,
          lastMessageUuid: deletedMessageUuid,
          updatedAt: "2026-07-01T08:20:00.000Z",
        },
        {
          uuid: otherTopic,
          streamUuid: STREAM,
          lastMessageUuid: newerMessageUuid,
          updatedAt: "2026-07-01T08:30:00.000Z",
        },
      ],
      conversations: [
        {
          id: STREAM_CONVERSATION,
          streamUuid: STREAM,
          title: "Stream",
          unreadCount: 0,
          lastMessageUuid: newerMessageUuid,
          updatedAt: "2026-07-01T08:30:00.000Z",
        },
        {
          id: TOPIC_CONVERSATION,
          streamUuid: STREAM,
          topicUuid: TOPIC,
          title: "Topic A",
          unreadCount: 0,
          lastMessageUuid: deletedMessageUuid,
          updatedAt: "2026-07-01T08:20:00.000Z",
        },
        {
          id: otherTopicConversation,
          streamUuid: STREAM,
          topicUuid: otherTopic,
          title: "Topic B",
          unreadCount: 0,
          lastMessageUuid: newerMessageUuid,
          updatedAt: "2026-07-01T08:30:00.000Z",
        },
      ],
    });
    await upsertCachedMessages(OWNER, [newerCachedReplacement]);

    await clearMessengerMessagePointerCache(OWNER, deletedMessageUuid);

    const cleared = await readMessengerCatalogCache(OWNER);
    expect(cleared.topics.find((topic) => topic.uuid === TOPIC)?.lastMessageUuid).toBeNull();
    expect(
      cleared.conversations.find((conversation) => conversation.id === TOPIC_CONVERSATION)
        ?.lastMessageUuid,
    ).toBeNull();

    await repairMessengerMessagePointerCache(OWNER, replacement, {
      stream: true,
      topic: true,
      conversationIds: [STREAM_CONVERSATION, TOPIC_CONVERSATION],
    });
    await repairMessengerMessagePointerCache(
      OWNER,
      {
        ...replacement,
        uuid: "aaa-stale-same-timestamp",
        createdAt: "2026-07-01T08:30:00.000Z",
        updatedAt: "2026-07-01T08:30:00.000Z",
      },
      { stream: true, conversationIds: [STREAM_CONVERSATION] },
    );

    const repaired = await readMessengerCatalogCache(OWNER);
    expect(repaired.streams[0]?.lastMessageUuid).toBe(newerMessageUuid);
    expect(repaired.topics.find((topic) => topic.uuid === TOPIC)?.lastMessageUuid).toBe(
      replacement.uuid,
    );
    expect(repaired.topics.find((topic) => topic.uuid === otherTopic)?.lastMessageUuid).toBe(
      newerMessageUuid,
    );
    expect(
      repaired.conversations.find((conversation) => conversation.id === STREAM_CONVERSATION)
        ?.lastMessageUuid,
    ).toBe(newerMessageUuid);
    expect(
      repaired.conversations.find((conversation) => conversation.id === TOPIC_CONVERSATION)
        ?.lastMessageUuid,
    ).toBe(replacement.uuid);
    expect(
      repaired.conversations.find((conversation) => conversation.id === otherTopicConversation)
        ?.lastMessageUuid,
    ).toBe(newerMessageUuid);
    await expect(readCachedMessagesByUuids(OWNER, [replacement.uuid])).resolves.toEqual([
      newerCachedReplacement,
    ]);
  });

  it("merges catalog snapshots without deleting omitted or empty collections", async () => {
    await writeMessengerCatalogCache(OWNER, {
      folders: [{ uuid: "folder-a", updatedAt: "2026-07-01T08:03:00.000Z" }],
      folderItems: [
        {
          uuid: "folder-item-a",
          folderUuid: "folder-a",
          conversationId: STREAM_CONVERSATION,
          streamUuid: STREAM,
          chatType: "stream",
          orderIndex: 1,
          pinnedAt: null,
          updatedAt: "2026-07-01T08:04:00.000Z",
        },
      ],
    });

    await writeMessengerCatalogCache(OWNER, {
      streams: [{ uuid: STREAM, updatedAt: "2026-07-01T08:05:00.000Z" }],
      folders: [],
    });
    await writeMessengerCatalogCache(OWNER, {
      streams: [{ uuid: "stream-b", updatedAt: "2026-07-01T08:06:00.000Z" }],
    });

    const snapshot = await readMessengerCatalogCache(OWNER);

    expect(
      snapshot.streams.map((stream) => stream.uuid).sort((a, b) => a.localeCompare(b)),
    ).toEqual([STREAM, "stream-b"]);
    expect(snapshot.folders.map((folder) => folder.uuid)).toEqual(["folder-a"]);
    expect(snapshot.folderItems.map((item) => item.uuid)).toEqual(["folder-item-a"]);
  });

  it("backfills a missing stream color without replacing newer cached data", async () => {
    await writeMessengerCatalogCache(OWNER, {
      streams: [
        {
          uuid: STREAM,
          lastMessageUuid: "newer-message",
          updatedAt: "2026-07-01T08:02:00.000Z",
        },
      ],
    });

    await writeMessengerCatalogCache(OWNER, {
      streams: [
        {
          uuid: STREAM,
          color: 0x2563eb,
          lastMessageUuid: "older-message",
          updatedAt: "2026-07-01T08:01:00.000Z",
        },
      ],
    });

    const snapshot = await readMessengerCatalogCache(OWNER);

    expect(snapshot.streams).toEqual([
      {
        uuid: STREAM,
        color: 0x2563eb,
        lastMessageUuid: "newer-message",
        updatedAt: "2026-07-01T08:02:00.000Z",
      },
    ]);
  });

  it("reconciles catalog snapshots by deleting missing rows", async () => {
    await writeMessengerCatalogCache(OWNER, {
      streams: [
        { uuid: STREAM, updatedAt: "2026-07-01T08:00:00.000Z" },
        { uuid: "stream-b", updatedAt: "2026-07-01T08:00:00.000Z" },
      ],
    });

    await writeMessengerCatalogCache(
      OWNER,
      {
        streams: [{ uuid: STREAM, updatedAt: "2026-07-01T08:01:00.000Z" }],
      },
      {
        mode: "reconcile",
        reconcileFence: createMessengerCatalogCacheReconcileFence(),
      },
    );

    const snapshot = await readMessengerCatalogCache(OWNER);

    expect(snapshot.streams).toEqual([{ uuid: STREAM, updatedAt: "2026-07-01T08:01:00.000Z" }]);
  });

  it("keeps undefined collections untouched during full catalog reconcile", async () => {
    await writeMessengerCatalogCache(OWNER, {
      streams: [{ uuid: STREAM, updatedAt: "2026-07-01T08:00:00.000Z" }],
      folders: [{ uuid: "folder-a", updatedAt: "2026-07-01T08:03:00.000Z" }],
    });

    await writeMessengerCatalogCache(
      OWNER,
      {
        streams: [{ uuid: "stream-b", updatedAt: "2026-07-01T08:01:00.000Z" }],
      },
      {
        mode: "reconcile",
        reconcileFence: createMessengerCatalogCacheReconcileFence(),
      },
    );

    const snapshot = await readMessengerCatalogCache(OWNER);

    expect(snapshot.streams).toEqual([{ uuid: "stream-b", updatedAt: "2026-07-01T08:01:00.000Z" }]);
    expect(snapshot.folders).toEqual([{ uuid: "folder-a", updatedAt: "2026-07-01T08:03:00.000Z" }]);
  });

  it("clears old rows for empty collections during full catalog reconcile", async () => {
    await writeMessengerCatalogCache(OWNER, {
      users: [
        { uuid: "user-a", updatedAt: "2026-07-01T08:00:00.000Z" },
        { uuid: "user-b", updatedAt: "2026-07-01T08:00:00.000Z" },
      ],
    });

    await writeMessengerCatalogCache(
      OWNER,
      { users: [] },
      {
        mode: "reconcile",
        reconcileFence: createMessengerCatalogCacheReconcileFence(),
      },
    );

    const snapshot = await readMessengerCatalogCache(OWNER);

    expect(snapshot.users).toEqual([]);
  });

  it("keeps rows written after the reconcile fence", async () => {
    await writeMessengerCatalogCache(OWNER, {
      streams: [
        { uuid: STREAM, updatedAt: "2026-07-01T08:00:00.000Z" },
        { uuid: "stream-old-missing", updatedAt: "2026-07-01T08:00:00.000Z" },
      ],
    });

    const reconcileFence = createMessengerCatalogCacheReconcileFence();

    await writeMessengerCatalogCache(OWNER, {
      streams: [{ uuid: "stream-realtime", updatedAt: "2026-07-01T08:02:00.000Z" }],
    });

    await writeMessengerCatalogCache(
      OWNER,
      {
        streams: [{ uuid: STREAM, updatedAt: "2026-07-01T08:01:00.000Z" }],
      },
      {
        mode: "reconcile",
        reconcileFence,
      },
    );

    const snapshot = await readMessengerCatalogCache(OWNER);

    expect(
      snapshot.streams.map((stream) => stream.uuid).sort((a, b) => a.localeCompare(b)),
    ).toEqual([STREAM, "stream-realtime"]);
  });

  it("updates cached folders for equal timestamps in different formats", async () => {
    const uuid = "folder-a";
    await writeMessengerCatalogCache(OWNER, {
      folders: [{ uuid, updatedAt: "2000-01-01T00:00:00Z" }],
    });

    const updatedAt = "2000-01-01T00:00:00.000000Z";
    await upsertMessengerFolderSnapshotsCache(OWNER, [{ uuid, updatedAt }]);

    expect((await readMessengerCatalogCache(OWNER)).folders).toEqual([{ uuid, updatedAt }]);
  });

  it("keeps newer realtime catalog rows when an older snapshot arrives later", async () => {
    await writeMessengerCatalogCache(OWNER, {
      streams: [
        {
          uuid: STREAM,
          updatedAt: "2026-07-01T08:10:00.000Z",
          lastMessageUuid: "msg-new",
        },
      ],
      topics: [
        {
          uuid: TOPIC,
          streamUuid: STREAM,
          updatedAt: "2026-07-01T08:10:00.000Z",
          lastMessageUuid: "msg-new",
        },
      ],
    });

    await writeMessengerCatalogCache(OWNER, {
      streams: [
        {
          uuid: STREAM,
          updatedAt: "2026-07-01T08:00:00.000Z",
          lastMessageUuid: "msg-old",
        },
      ],
      topics: [
        {
          uuid: TOPIC,
          streamUuid: STREAM,
          updatedAt: "2026-07-01T08:00:00.000Z",
          lastMessageUuid: "msg-old",
        },
      ],
    });

    const snapshot = await readMessengerCatalogCache(OWNER);

    expect(snapshot.streams[0]).toMatchObject({ uuid: STREAM, lastMessageUuid: "msg-new" });
    expect(snapshot.topics[0]).toMatchObject({ uuid: TOPIC, lastMessageUuid: "msg-new" });
  });

  it("stores conversation pages sorted by createdAt plus uuid and deduplicates buckets", async () => {
    await writeConversationMessagePage(OWNER, TOPIC_CONVERSATION, {
      messages: [
        message("msg-c", "2026-07-01T08:02:00.000Z"),
        message("msg-a", "2026-07-01T08:01:00.000Z"),
        message("msg-b", "2026-07-01T08:01:00.000Z"),
      ],
      nextPageMarker: "marker-1",
      hasMore: true,
    });
    await writeConversationMessagePage(OWNER, TOPIC_CONVERSATION, {
      messages: [
        message("msg-c", "2026-07-01T08:02:00.000Z"),
        message("msg-a", "2026-07-01T08:01:00.000Z"),
        message("msg-b", "2026-07-01T08:01:00.000Z"),
      ],
      nextPageMarker: "marker-1",
      hasMore: true,
    });

    const topicWindow = await readConversationMessageWindow(OWNER, TOPIC_CONVERSATION);
    const streamWindow = await readConversationMessageWindow(OWNER, STREAM_CONVERSATION);

    expect(topicWindow.messages.map((item) => item.uuid)).toEqual(["msg-a", "msg-b", "msg-c"]);
    expect(streamWindow.messages.map((item) => item.uuid)).toEqual(["msg-a", "msg-b", "msg-c"]);
    expect(topicWindow.window?.nextPageMarker).toBe("marker-1");
    expect(topicWindow.window?.hasMore).toBe(true);
    expect(topicWindow.window?.windowSize).toBe(3);
    expect(workspaceMessengerMessageOrderKey(message("msg-b", "2026-07-01T08:01:00.000Z"))).toBe(
      "2026-07-01T08:01:00.000Z|msg-b",
    );
  });

  it("checks page write freshness after async reads and before opening the transaction", async () => {
    await writeConversationMessagePage(
      OWNER,
      TOPIC_CONVERSATION,
      { messages: [message("msg-stale", "2026-07-01T08:01:00.000Z")] },
      () => false,
    );

    await expect(readConversationMessageWindow(OWNER, TOPIC_CONVERSATION)).resolves.toEqual({
      messages: [],
      window: null,
    });
  });

  it("patches cached messages and recalculates bucket order when createdAt changes", async () => {
    await writeConversationMessagePage(OWNER, TOPIC_CONVERSATION, {
      messages: [
        message("msg-a", "2026-07-01T08:01:00.000Z"),
        message("msg-b", "2026-07-01T08:02:00.000Z"),
      ],
    });

    await patchCachedMessage(OWNER, message("msg-b", "2026-07-01T08:00:00.000Z"));

    const topicWindow = await readConversationMessageWindow(OWNER, TOPIC_CONVERSATION);
    expect(topicWindow.messages.map((item) => item.uuid)).toEqual(["msg-b", "msg-a"]);
  });

  it("aborts a patch invalidated while its transaction reads", async () => {
    const original = { ...message("msg-guard", "2026-07-01T08:01:00.000Z"), read: false };
    await writeConversationMessagePage(OWNER, TOPIC_CONVERSATION, { messages: [original] });
    const isCurrent = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
    await patchCachedMessage(OWNER, { ...original, read: true }, isCurrent);
    expect(isCurrent).toHaveBeenCalledTimes(2);
    expect(await readCachedMessagesByUuids(OWNER, [original.uuid])).toEqual([original]);
  });

  it("moves cached messages across streams only for their owner", async () => {
    const original = message("msg-moved", "2026-07-01T08:01:00.000Z");
    const destination = "topic:stream-b:topic-b";
    await writeConversationMessagePage(OWNER, TOPIC_CONVERSATION, { messages: [original] });
    await writeConversationMessagePage(OTHER_OWNER, TOPIC_CONVERSATION, { messages: [original] });
    await writeConversationMessagePage(OWNER, destination, { messages: [] });
    await writeConversationMessagePage(OWNER, "stream:stream-b", { messages: [] });
    const moved = {
      ...original,
      streamUuid: "stream-b",
      topicUuid: "topic-b",
      conversationId: destination,
    };
    await patchCachedMessage(OWNER, moved);
    const source = await readConversationMessageWindow(OWNER, TOPIC_CONVERSATION);
    const target = await readConversationMessageWindow(OWNER, destination);
    const sourceStream = await readConversationMessageWindow(OWNER, STREAM_CONVERSATION);
    const targetStream = await readConversationMessageWindow(OWNER, "stream:stream-b");
    const otherOwner = await readConversationMessageWindow(OTHER_OWNER, TOPIC_CONVERSATION);
    expect(source.messages).toEqual([]);
    expect(source.window).toMatchObject({
      windowSize: 0,
      oldestMessageUuid: null,
      newestMessageUuid: null,
    });
    expect(sourceStream.messages).toEqual([]);
    expect(target.messages).toEqual([moved]);
    expect(targetStream.messages).toEqual([moved]);
    expect(otherOwner.messages).toEqual([original]);
  });

  it("keeps moved history outside a paginated cached window", async () => {
    const original = message("msg-old", "2026-07-01T08:01:00.000Z");
    const destination = `topic:${STREAM}:topic-b`;
    const moved = { ...original, conversationId: destination, topicUuid: "topic-b" };
    const latest = { ...moved, uuid: "msg-new", createdAt: "2026-07-01T08:04:00.000Z" };
    await writeConversationMessagePage(OWNER, TOPIC_CONVERSATION, { messages: [original] });
    await writeConversationMessagePage(OWNER, destination, {
      messages: [latest],
      nextPageMarker: "older-messages",
      hasMore: true,
    });
    await patchCachedMessage(OWNER, moved);
    const restored = await readConversationMessageWindow(OWNER, destination);
    const cachedBodies = await readCachedMessagesByUuids(OWNER, [original.uuid]);
    expect(restored.messages).toEqual([latest]);
    expect(restored.window?.nextPageMarker).toBe("older-messages");
    expect(cachedBodies[0]).toEqual(moved);
  });

  it("keeps historical realtime creations outside a paginated cached destination", async () => {
    await writeConversationMessagePage(OWNER, TOPIC_CONVERSATION, {
      messages: [message("msg-new", "2026-07-01T08:02:00.000Z")],
      nextPageMarker: "older-messages",
      hasMore: true,
    });
    await writeRealtimeMessages(OWNER, [message("msg-old", "2026-07-01T08:01:00.000Z")]);
    const restored = await readConversationMessageWindow(OWNER, TOPIC_CONVERSATION);
    expect(restored.messages.map((item) => item.uuid)).toEqual(["msg-new"]);
    expect(restored.window?.nextPageMarker).toBe("older-messages");
  });

  it("marks cached messages read in one owner without changing bucket membership", async () => {
    await writeConversationMessagePage(OWNER, TOPIC_CONVERSATION, {
      messages: [
        { ...message("msg-a", "2026-07-01T08:01:00.000Z"), read: false },
        { ...message("msg-b", "2026-07-01T08:02:00.000Z"), read: false },
      ],
    });
    await writeConversationMessagePage(OTHER_OWNER, TOPIC_CONVERSATION, {
      messages: [{ ...message("msg-a", "2026-07-01T08:01:00.000Z"), read: false }],
    });

    await markCachedMessagesRead(OWNER, ["msg-a", "msg-b", "msg-a", "missing"]);

    const ownerTopicWindow = await readConversationMessageWindow(OWNER, TOPIC_CONVERSATION);
    const ownerStreamWindow = await readConversationMessageWindow(OWNER, STREAM_CONVERSATION);
    const otherOwnerWindow = await readConversationMessageWindow(OTHER_OWNER, TOPIC_CONVERSATION);
    expect(ownerTopicWindow.messages).toEqual([
      expect.objectContaining({ uuid: "msg-a", read: true }),
      expect.objectContaining({ uuid: "msg-b", read: true }),
    ]);
    expect(ownerStreamWindow.messages).toEqual([
      expect.objectContaining({ uuid: "msg-a", read: true }),
      expect.objectContaining({ uuid: "msg-b", read: true }),
    ]);
    expect(otherOwnerWindow.messages).toEqual([
      expect.objectContaining({ uuid: "msg-a", read: false }),
    ]);
  });

  it("marks every cached message in one conversation without loaded message uuids", async () => {
    const otherTopicConversation = `topic:${STREAM}:topic-b`;
    await writeConversationMessagePage(OWNER, TOPIC_CONVERSATION, {
      messages: [
        { ...message("msg-a", "2026-07-01T08:01:00.000Z"), read: false },
        { ...message("msg-b", "2026-07-01T08:02:00.000Z"), read: false },
      ],
    });
    await writeConversationMessagePage(OWNER, otherTopicConversation, {
      messages: [
        {
          ...message("msg-c", "2026-07-01T08:03:00.000Z"),
          conversationId: otherTopicConversation,
          topicUuid: "topic-b",
          read: false,
        },
      ],
    });
    await writeConversationMessagePage(OTHER_OWNER, TOPIC_CONVERSATION, {
      messages: [{ ...message("msg-a", "2026-07-01T08:01:00.000Z"), read: false }],
    });

    await markCachedMessagesRead(OWNER, [], [TOPIC_CONVERSATION]);

    const topicWindow = await readConversationMessageWindow(OWNER, TOPIC_CONVERSATION);
    const otherTopicWindow = await readConversationMessageWindow(OWNER, otherTopicConversation);
    const otherOwnerWindow = await readConversationMessageWindow(OTHER_OWNER, TOPIC_CONVERSATION);
    expect(topicWindow.messages).toEqual([
      expect.objectContaining({ uuid: "msg-a", read: true }),
      expect.objectContaining({ uuid: "msg-b", read: true }),
    ]);
    expect(otherTopicWindow.messages).toEqual([
      expect.objectContaining({ uuid: "msg-c", read: false }),
    ]);
    expect(otherOwnerWindow.messages).toEqual([
      expect.objectContaining({ uuid: "msg-a", read: false }),
    ]);
  });

  it("deletes message bodies only after every bucket reference is removed", async () => {
    await writeConversationMessagePage(OWNER, TOPIC_CONVERSATION, {
      messages: [message("msg-a", "2026-07-01T08:01:00.000Z")],
    });
    await upsertOwnMessageReaction(OWNER, ownReaction("msg-a", "thumbs_up", "reaction-a"));

    await deleteCachedMessage(OWNER, "msg-a", [TOPIC_CONVERSATION]);

    const topicWindowAfterDelete = await readConversationMessageWindow(OWNER, TOPIC_CONVERSATION);
    const streamWindowAfterTopicDelete = await readConversationMessageWindow(
      OWNER,
      STREAM_CONVERSATION,
    );
    expect(topicWindowAfterDelete.messages).toEqual([]);
    expect(streamWindowAfterTopicDelete.messages).toEqual([
      message("msg-a", "2026-07-01T08:01:00.000Z"),
    ]);
    expect(
      (await readOwnMessageReactions(OWNER, ["msg-a"])).map((row) => row.reactionUuid),
    ).toEqual(["reaction-a"]);

    await deleteCachedMessage(OWNER, "msg-a", [STREAM_CONVERSATION]);

    const streamWindowAfterDelete = await readConversationMessageWindow(OWNER, STREAM_CONVERSATION);
    expect(streamWindowAfterDelete.messages).toEqual([]);
    expect(await readOwnMessageReactions(OWNER, ["msg-a"])).toEqual([]);
  });

  it("deletes cached topic buckets and windows without requiring messages in memory", async () => {
    await writeConversationMessagePage(OWNER, TOPIC_CONVERSATION, {
      messages: [
        message("msg-a", "2026-07-01T08:01:00.000Z"),
        message("msg-b", "2026-07-01T08:02:00.000Z"),
      ],
    });
    await writeConversationMessagePage(OWNER, `topic:${STREAM}:topic-b`, {
      messages: [
        {
          ...message("msg-c", "2026-07-01T08:03:00.000Z"),
          conversationId: `topic:${STREAM}:topic-b`,
          topicUuid: "topic-b",
        },
      ],
    });
    await upsertOwnMessageReaction(OWNER, ownReaction("msg-a", "thumbs_up", "reaction-a"));
    await upsertOwnMessageReaction(OWNER, ownReaction("msg-b", "eyes", "reaction-b"));
    await upsertOwnMessageReaction(OWNER, ownReaction("msg-c", "heart", "reaction-c"));

    await deleteCachedTopicMessageBuckets(OWNER, STREAM, TOPIC);

    const topicWindow = await readConversationMessageWindow(OWNER, TOPIC_CONVERSATION);
    const streamWindow = await readConversationMessageWindow(OWNER, STREAM_CONVERSATION);
    const otherTopicWindow = await readConversationMessageWindow(OWNER, `topic:${STREAM}:topic-b`);

    expect(topicWindow.messages).toEqual([]);
    expect(streamWindow.messages.map((item) => item.uuid)).toEqual(["msg-c"]);
    expect(otherTopicWindow.messages.map((item) => item.uuid)).toEqual(["msg-c"]);
    expect(await readOwnMessageReactions(OWNER, ["msg-a", "msg-b"])).toEqual([]);
    expect(
      (await readOwnMessageReactions(OWNER, ["msg-c"])).map((row) => row.reactionUuid),
    ).toEqual(["reaction-c"]);
  });

  it("deletes cached stream buckets, windows, and message bodies", async () => {
    await writeConversationMessagePage(OWNER, TOPIC_CONVERSATION, {
      messages: [message("msg-a", "2026-07-01T08:01:00.000Z")],
    });
    await writeConversationMessagePage(OWNER, "topic:stream-b:topic-b", {
      messages: [
        {
          ...message("msg-b", "2026-07-01T08:02:00.000Z"),
          conversationId: "topic:stream-b:topic-b",
          streamUuid: "stream-b",
          topicUuid: "topic-b",
        },
      ],
    });
    await upsertOwnMessageReaction(OWNER, ownReaction("msg-a", "thumbs_up", "reaction-a"));
    await upsertOwnMessageReaction(OWNER, ownReaction("msg-b", "eyes", "reaction-b"));

    await deleteCachedStreamMessageBuckets(OWNER, STREAM);

    const streamWindow = await readConversationMessageWindow(OWNER, STREAM_CONVERSATION);
    const topicWindow = await readConversationMessageWindow(OWNER, TOPIC_CONVERSATION);
    const otherWindow = await readConversationMessageWindow(OWNER, "stream:stream-b");

    expect(streamWindow.messages).toEqual([]);
    expect(topicWindow.messages).toEqual([]);
    expect(otherWindow.messages.map((item) => item.uuid)).toEqual(["msg-b"]);
    expect(await readOwnMessageReactions(OWNER, ["msg-a"])).toEqual([]);
    expect(
      (await readOwnMessageReactions(OWNER, ["msg-b"])).map((row) => row.reactionUuid),
    ).toEqual(["reaction-b"]);
  });

  it("deletes cached topic and stream windows even when they have no buckets", async () => {
    await writeMessengerCatalogCache(OWNER, {
      topics: [{ uuid: TOPIC, streamUuid: STREAM, updatedAt: "2026-07-01T08:00:00.000Z" }],
    });
    await writeConversationMessagePage(OWNER, TOPIC_CONVERSATION, { messages: [] });
    await writeConversationMessagePage(OWNER, STREAM_CONVERSATION, { messages: [] });

    await deleteCachedTopicMessageBuckets(OWNER, STREAM, TOPIC);

    const topicWindowAfterDelete = await readConversationMessageWindow(OWNER, TOPIC_CONVERSATION);
    expect(topicWindowAfterDelete.window).toBeNull();

    await deleteCachedStreamMessageBuckets(OWNER, STREAM);

    const streamWindowAfterDelete = await readConversationMessageWindow(OWNER, STREAM_CONVERSATION);
    expect(streamWindowAfterDelete.window).toBeNull();
  });

  it("stores search results separately and drops expired rows", async () => {
    await writeMessengerSearchResults(OWNER, {
      queryHash: "hash-a",
      query: "hello",
      filters: { streamUuid: STREAM },
      resultMessageUuids: ["msg-a"],
      createdAt: 10,
      expiresAt: 100,
    });
    await writeMessengerSearchResults(OWNER, {
      queryHash: "hash-b",
      query: "old",
      filters: null,
      resultMessageUuids: ["msg-b"],
      createdAt: 1,
      expiresAt: 5,
    });

    expect(await readMessengerSearchResults(OWNER, "hash-a", 50)).toMatchObject({
      queryHash: "hash-a",
      resultMessageUuids: ["msg-a"],
    });
    expect(await readMessengerSearchResults(OWNER, "hash-b", 50)).toBeNull();

    await deleteExpiredMessengerSearchResults(OWNER, 50);

    expect(await readMessengerSearchResults(OWNER, "hash-a", 50)).not.toBeNull();
    expect(await readMessengerSearchResults(OWNER, "hash-b", 0)).toBeNull();
  });

  it("replaces own reactions only for the requested message", async () => {
    await upsertOwnMessageReaction(OWNER, ownReaction("msg-a", "thumbs_up", "reaction-a"));
    await upsertOwnMessageReaction(OWNER, ownReaction("msg-a", "eyes", "reaction-b"));
    await upsertOwnMessageReaction(OWNER, ownReaction("msg-b", "heart", "reaction-c"));

    await replaceOwnMessageReactionsForMessage(OWNER, "msg-a", [
      ownReaction("msg-a", "joy", "reaction-d"),
    ]);

    expect(
      (await readOwnMessageReactions(OWNER, ["msg-a"])).map((row) => [
        row.messageUuid,
        row.emojiName,
        row.reactionUuid,
      ]),
    ).toEqual([["msg-a", "joy", "reaction-d"]]);
    expect(
      (await readOwnMessageReactions(OWNER, ["msg-b"])).map((row) => [
        row.messageUuid,
        row.emojiName,
        row.reactionUuid,
      ]),
    ).toEqual([["msg-b", "heart", "reaction-c"]]);
  });

  it("replaces own reactions only for the requested owner", async () => {
    await upsertOwnMessageReaction(OWNER, ownReaction("msg-a", "thumbs_up", "reaction-a"));
    await upsertOwnMessageReaction(OWNER, ownReaction("msg-b", "eyes", "reaction-b"));
    await upsertOwnMessageReaction(
      OTHER_OWNER,
      ownReaction("msg-a", "thumbs_up", "reaction-other"),
    );

    await replaceOwnMessageReactionsForOwner(OWNER, [
      ownReaction("msg-c", "heart", "reaction-c"),
      ownReaction("msg-d", "joy", "reaction-d"),
    ]);

    expect(
      (await readOwnMessageReactions(OWNER, ["msg-a", "msg-b", "msg-c", "msg-d"])).map((row) => [
        row.messageUuid,
        row.emojiName,
        row.reactionUuid,
      ]),
    ).toEqual([
      ["msg-c", "heart", "reaction-c"],
      ["msg-d", "joy", "reaction-d"],
    ]);
    expect(
      (await readOwnMessageReactions(OTHER_OWNER, ["msg-a"])).map((row) => [
        row.messageUuid,
        row.emojiName,
        row.reactionUuid,
      ]),
    ).toEqual([["msg-a", "thumbs_up", "reaction-other"]]);
  });

  it("reads, upserts, and deletes one own reaction by message and emoji", async () => {
    await upsertOwnMessageReaction(OWNER, ownReaction("msg-a", "thumbs_up", "reaction-a"));
    await upsertOwnMessageReaction(OWNER, ownReaction("msg-a", "thumbs_up", "reaction-b"));

    expect(await readOwnMessageReaction(OWNER, "msg-a", "thumbs_up")).toMatchObject({
      messageUuid: "msg-a",
      emojiName: "thumbs_up",
      reactionUuid: "reaction-b",
      ownerKey: OWNER,
    });

    await deleteOwnMessageReaction(OWNER, "msg-a", "thumbs_up");

    expect(await readOwnMessageReaction(OWNER, "msg-a", "thumbs_up")).toBeNull();
  });

  it("deletes own reactions for only the requested messages", async () => {
    await upsertOwnMessageReaction(OWNER, ownReaction("msg-a", "thumbs_up", "reaction-a"));
    await upsertOwnMessageReaction(OWNER, ownReaction("msg-b", "eyes", "reaction-b"));
    await upsertOwnMessageReaction(OWNER, ownReaction("msg-c", "heart", "reaction-c"));

    await deleteOwnMessageReactionsForMessage(OWNER, "msg-a");
    await deleteOwnMessageReactionsForMessages(OWNER, ["msg-b"]);

    expect(
      (await readOwnMessageReactions(OWNER, ["msg-a"])).map((row) => row.reactionUuid),
    ).toEqual([]);
    expect(
      (await readOwnMessageReactions(OWNER, ["msg-b"])).map((row) => row.reactionUuid),
    ).toEqual([]);
    expect(
      (await readOwnMessageReactions(OWNER, ["msg-c"])).map((row) => row.reactionUuid),
    ).toEqual(["reaction-c"]);
  });

  it("deletes one owner cache without touching another owner", async () => {
    await writeMessengerCatalogCache(OWNER, {
      streams: [{ uuid: STREAM, updatedAt: "2026-07-01T08:00:00.000Z" }],
    });
    await writeMessengerCatalogCache(OTHER_OWNER, {
      streams: [{ uuid: "stream-b", updatedAt: "2026-07-01T08:00:00.000Z" }],
    });
    await writeConversationMessagePage(OWNER, TOPIC_CONVERSATION, {
      messages: [message("msg-a", "2026-07-01T08:01:00.000Z")],
    });
    await writeRealtimeCursor(OWNER, 10);
    await writeRealtimeCursor(OTHER_OWNER, 20);
    await advanceMessengerReadBoundaryCache({
      ownerKey: OWNER,
      streamUuid: STREAM,
      topicUuid: TOPIC,
      createdAt: "2026-07-01T08:01:00.000Z",
      messageUuid: "msg-a",
    });
    await advanceMessengerReadBoundaryCache({
      ownerKey: OTHER_OWNER,
      streamUuid: STREAM,
      topicUuid: TOPIC,
      createdAt: "2026-07-01T08:01:00.000Z",
      messageUuid: "msg-a",
    });
    await upsertOwnMessageReaction(OWNER, ownReaction("msg-a", "thumbs_up", "reaction-a"));
    await upsertOwnMessageReaction(
      OTHER_OWNER,
      ownReaction("msg-a", "thumbs_up", "reaction-other"),
    );

    await deleteWorkspaceMessengerOwnerCache(OWNER);

    const ownerCatalog = await readMessengerCatalogCache(OWNER);
    const ownerWindow = await readConversationMessageWindow(OWNER, TOPIC_CONVERSATION);
    const otherOwnerCatalog = await readMessengerCatalogCache(OTHER_OWNER);

    expect(ownerCatalog.streams).toEqual([]);
    expect(ownerWindow.messages).toEqual([]);
    expect(ownerCatalog.realtimeCursor).toBeNull();
    expect(await readOwnMessageReactions(OWNER, ["msg-a"])).toEqual([]);
    expect(await readMessengerReadBoundaries(OWNER)).toEqual([]);
    expect(await readMessengerReadBoundaries(OTHER_OWNER)).toHaveLength(1);
    expect(
      (await readOwnMessageReactions(OTHER_OWNER, ["msg-a"])).map((row) => row.reactionUuid),
    ).toEqual(["reaction-other"]);
    expect(otherOwnerCatalog.streams).toEqual([
      { uuid: "stream-b", updatedAt: "2026-07-01T08:00:00.000Z" },
    ]);
    expect(otherOwnerCatalog.realtimeCursor?.epochVersion).toBe(20);
  });

  it("deletes only the captured owner and topic read boundary", async () => {
    const boundary = {
      ownerKey: OWNER,
      streamUuid: STREAM,
      topicUuid: TOPIC,
      createdAt: "2026-07-01T08:01:00Z",
      messageUuid: "msg-a",
      epochVersion: 3,
    };
    await advanceMessengerReadBoundaryCache(boundary);
    await advanceMessengerReadBoundaryCache({ ...boundary, topicUuid: "topic-b" });
    await advanceMessengerReadBoundaryCache({ ...boundary, ownerKey: OTHER_OWNER });

    await deleteMessengerReadBoundaryCache(boundary);

    expect(await readMessengerReadBoundaries(OWNER)).toMatchObject([{ topicUuid: "topic-b" }]);
    expect(await readMessengerReadBoundaries(OTHER_OWNER)).toHaveLength(1);
  });

  it.each(["newer-message", "newer-epoch", "stale-request"])(
    "preserves the durable boundary after %s",
    async (change) => {
      const boundary = {
        ownerKey: OWNER,
        streamUuid: STREAM,
        topicUuid: TOPIC,
        createdAt: "2026-07-01T08:01:00Z",
        messageUuid: "msg-a",
        epochVersion: 3,
      };
      const current = {
        ...boundary,
        messageUuid: change === "newer-message" ? "msg-b" : boundary.messageUuid,
        epochVersion: change === "newer-epoch" ? 4 : boundary.epochVersion,
      };
      await advanceMessengerReadBoundaryCache(current);
      let checks = 0;
      await deleteMessengerReadBoundaryCache(
        boundary,
        () => change !== "stale-request" || ++checks < 2,
      );

      expect(await readMessengerReadBoundaries(OWNER)).toMatchObject([current]);
    },
  );

  it("keeps the maximum topic boundary and updates only its cached prefix", async () => {
    await writeConversationMessagePage(OWNER, TOPIC_CONVERSATION, {
      messages: [
        message("msg-a", "2026-07-01T08:01:00.000Z"),
        message("msg-b", "2026-07-01T08:01:00.000Z"),
        message("msg-c", "2026-07-01T08:02:00.000Z"),
      ],
    });
    await writeConversationMessagePage(OWNER, `topic:${STREAM}:topic-b`, {
      messages: [
        {
          ...message("other-topic", "2026-07-01T08:01:00.000Z"),
          conversationId: `topic:${STREAM}:topic-b`,
          topicUuid: "topic-b",
        },
      ],
    });

    await advanceMessengerReadBoundaryCache({
      ownerKey: OWNER,
      streamUuid: STREAM,
      topicUuid: TOPIC,
      createdAt: "2026-07-01T08:01:00.000Z",
      messageUuid: "msg-b",
      epochVersion: 3,
    });
    await advanceMessengerReadBoundaryCache({
      ownerKey: OWNER,
      streamUuid: STREAM,
      topicUuid: TOPIC,
      createdAt: "2026-07-01T08:01:00.000Z",
      messageUuid: "msg-b",
      epochVersion: 8,
    });
    await advanceMessengerReadBoundaryCache({
      ownerKey: OWNER,
      streamUuid: STREAM,
      topicUuid: TOPIC,
      createdAt: "2026-07-01T08:01:00.000Z",
      messageUuid: "msg-a",
    });

    expect(await readMessengerReadBoundaries(OWNER)).toMatchObject([
      { topicUuid: TOPIC, messageUuid: "msg-b", epochVersion: 8 },
    ]);
    expect(
      (await readConversationMessageWindow(OWNER, TOPIC_CONVERSATION)).messages.map(
        (cached) => cached.read,
      ),
    ).toEqual([true, true, undefined]);
    expect(
      (await readConversationMessageWindow(OWNER, `topic:${STREAM}:topic-b`)).messages[0]?.read,
    ).toBeUndefined();
  });
});

it("restores every encrypted payload without plaintext projection and isolates owners", async () => {
  const payloads: WorkspaceMessengerCachedMessagePayload[] = [
    { kind: "e2ee", keyUuid: "generation", content: "opaque-encrypted-body" },
    {
      kind: "key_request",
      keyUuid: "generation",
      deviceId: "mac",
      deviceName: "MacBook",
      publicKey: "opaque-public-key",
    },
    { kind: "key_announced", keyUuid: "generation" },
    {
      kind: "key_grant",
      keyUuid: "generation",
      requestMessageUuid: "request",
      senderDeviceId: "admin",
      recipientDeviceId: "mac",
      content: "opaque-encrypted-key",
    },
    {
      kind: "key_reject",
      keyUuid: "generation",
      requestMessageUuid: "request",
      senderDeviceId: "admin",
      recipientDeviceId: "mac",
    },
  ];
  const messages = payloads.map((payload, index) => ({
    ...message(`encrypted-${index}`, "2026-10-02T00:00:00Z"),
    payload,
  }));
  await upsertCachedMessages(OWNER, messages);
  expect(
    await readCachedMessagesByUuids(
      OWNER,
      messages.map((item) => item.uuid),
    ),
  ).toEqual(messages);
  expect(
    await readCachedMessagesByUuids(
      OTHER_OWNER,
      messages.map((item) => item.uuid),
    ),
  ).toEqual([]);
});

describe("realtime cache batching", () => {
  it("atomically retains both conversation views during concurrent historical page writes", async () => {
    const recent = [
      message("recent-a", "2026-10-20T08:01:00Z"),
      message("recent-b", "2026-10-20T08:02:00Z"),
    ];
    await writeConversationMessagePage(OWNER, TOPIC_CONVERSATION, {
      messages: recent,
      retentionLimit: 2,
    });
    await writeConversationMessagePage(OTHER_OWNER, TOPIC_CONVERSATION, { messages: recent });
    await upsertOwnMessageReaction(OWNER, ownReaction("old", "thumbs_up", "reaction-old"));
    const page = { messages: [message("old", "2026-01-01T08:00:00Z")], retentionLimit: 2 };
    await Promise.all([
      writeConversationMessagePage(OWNER, STREAM_CONVERSATION, page),
      writeConversationMessagePage(OWNER, TOPIC_CONVERSATION, page),
    ]);
    for (const conversationId of [STREAM_CONVERSATION, TOPIC_CONVERSATION]) {
      const window = await readConversationMessageWindow(OWNER, conversationId);
      expect(window.messages.map((row) => row.uuid)).toEqual(["recent-a", "recent-b"]);
      expect(window.window?.windowSize).toBe(2);
    }
    expect(await readCachedMessagesByUuids(OWNER, ["old"])).toEqual([]);
    expect(await readOwnMessageReactions(OWNER, ["old"])).toEqual([]);
    expect(await readCachedMessagesByUuids(OTHER_OWNER, ["recent-a", "recent-b"])).toHaveLength(2);
  });

  it("writes a realtime batch, both windows and its cursor in one bounded transaction", async () => {
    const messages = Array.from({ length: 100 }, (_, i) =>
      message(`batch-${String(i).padStart(3, "0")}`, "2026-10-20T08:00:00Z"),
    );
    const db = await openWorkspaceMessengerCacheDb();
    const transactions = vi.spyOn(db, "transaction");
    const reads = vi.spyOn(IDBIndex.prototype, "getAll");
    try {
      await writeRealtimeMessages(OWNER, messages, 100);
      expect(transactions).toHaveBeenCalledTimes(1);
      expect(reads.mock.calls.every((args) => args[1] === 1)).toBe(true);
    } finally {
      transactions.mockRestore();
      reads.mockRestore();
    }
    const topic = await readConversationMessageWindow(OWNER, TOPIC_CONVERSATION);
    const stream = await readConversationMessageWindow(OWNER, STREAM_CONVERSATION);
    expect(topic.messages.map((row) => row.uuid)).toEqual(messages.map((row) => row.uuid));
    expect(stream.messages).toEqual(topic.messages);
    expect((await readMessengerCatalogCache(OWNER)).realtimeCursor?.epochVersion).toBe(100);
  });

  it("rolls back messages, windows and cursor when the runtime changes inside a write", async () => {
    let checks = 0;
    await writeRealtimeMessages(
      OWNER,
      [message("stale", "2026-10-20T08:00:00Z")],
      100,
      () => ++checks < 2,
    );
    expect(await readCachedMessagesByUuids(OWNER, ["stale"])).toEqual([]);
    expect(await readConversationMessageWindow(OWNER, TOPIC_CONVERSATION)).toEqual({
      messages: [],
      window: null,
    });
    expect((await readMessengerCatalogCache(OWNER)).realtimeCursor).toBeNull();
  });

  it("reads only the newly read interval and does not re-read a repeated boundary", async () => {
    const messages = ["a", "b", "c", "d"].map((uuid) => ({
      ...message(uuid, "2026-10-20T08:00:00Z"),
      read: false,
    }));
    await writeConversationMessagePage(OWNER, TOPIC_CONVERSATION, { messages });
    const boundary = {
      ownerKey: OWNER,
      streamUuid: STREAM,
      topicUuid: TOPIC,
      createdAt: messages[0]!.createdAt,
      messageUuid: "b",
      epochVersion: 1,
    };
    await advanceMessengerReadBoundaryCache(boundary);
    const reads = vi.spyOn(IDBObjectStore.prototype, "get");
    try {
      await advanceMessengerReadBoundaryCache({ ...boundary, messageUuid: "c", epochVersion: 2 });
      await advanceMessengerReadBoundaryCache({ ...boundary, epochVersion: 3 });
      const messageReads = reads.mock.contexts.filter(
        (store) => (store as IDBObjectStore).name === "messages",
      );
      expect(messageReads).toHaveLength(1);
    } finally {
      reads.mockRestore();
    }
    const cached = await readConversationMessageWindow(OWNER, TOPIC_CONVERSATION);
    expect(cached.messages.map((row) => [row.uuid, row.read])).toEqual([
      ["a", true],
      ["b", true],
      ["c", true],
      ["d", false],
    ]);
  });

  it.each(["page", "realtime", "body", "patch"])(
    "applies a durable read boundary to a late %s write",
    async (kind) => {
      const incoming = { ...message("late", "2026-01-01T08:00:00Z"), read: false };
      await advanceMessengerReadBoundaryCache({
        ownerKey: OWNER,
        streamUuid: STREAM,
        topicUuid: TOPIC,
        createdAt: "2026-10-20T08:00:00Z",
        messageUuid: "new",
        epochVersion: 5,
      });
      if (kind === "page")
        await writeConversationMessagePage(OWNER, TOPIC_CONVERSATION, { messages: [incoming] });
      if (kind === "realtime") await writeRealtimeMessages(OWNER, [incoming], 6);
      if (kind === "body") await upsertCachedMessages(OWNER, [incoming]);
      if (kind === "patch") await patchCachedMessage(OWNER, incoming);
      expect(await readCachedMessagesByUuids(OWNER, ["late"])).toMatchObject([{ read: true }]);
      expect(await readCachedMessagesByUuids(OTHER_OWNER, ["late"])).toEqual([]);
    },
  );
  it("materializes an older client's existing read boundary before using incremental ranges", async () => {
    const incoming = { ...message("old", "2026-01-01T08:00:00Z"), read: false };
    await writeConversationMessagePage(OWNER, TOPIC_CONVERSATION, { messages: [incoming] });
    const boundary = {
      ownerKey: OWNER,
      streamUuid: STREAM,
      topicUuid: TOPIC,
      createdAt: "2026-10-20T08:00:00Z",
      messageUuid: "new",
      epochVersion: 5,
    };
    const db = await openWorkspaceMessengerCacheDb();
    const transaction = db.transaction("readBoundaries", "readwrite");
    transaction
      .objectStore("readBoundaries")
      .put({ ...boundary, id: `${OWNER}:${STREAM}:${TOPIC}` });
    await new Promise<void>((resolve) => {
      transaction.addEventListener("complete", () => resolve());
    });
    await advanceMessengerReadBoundaryCache(boundary);
    expect(await readCachedMessagesByUuids(OWNER, ["old"])).toMatchObject([{ read: true }]);
  });
});

it("keeps the newest poll revision across page and realtime writes without losing read state", async () => {
  const original = {
    ...message("poll", "2026-07-01T08:00:00Z"),
    payload: {
      kind: "poll" as const,
      questions: [
        { uuid: "q", text: "Latest", options: [{ uuid: "a", text: "A" }], correctOptionUuids: [] },
      ],
      multipleAnswers: false,
      isAnonymous: false,
      allowRevote: false,
      resultsVisibility: "always" as const,
      allowAddingOptions: false,
      closesAt: null,
      closedAt: null,
    },
    pollState: {
      revision: 3,
      isClosed: true,
      voterCount: 1,
      questions: [
        {
          questionUuid: "q",
          voterCount: 1,
          optionCounts: { a: 1 },
          optionVoterPreviews: { a: ["voter"] },
        },
      ],
      myVotes: [],
    },
    read: false,
  };
  await writeConversationMessagePage(OWNER, TOPIC_CONVERSATION, { messages: [original] });
  await patchCachedMessage(OWNER, {
    ...original,
    read: true,
    payload: { ...original.payload, questions: [] },
    pollState: { ...original.pollState, revision: 2, isClosed: false, questions: [] },
  });
  expect(await readCachedMessagesByUuids(OWNER, [original.uuid])).toMatchObject([
    { read: true, payload: original.payload, pollState: original.pollState },
  ]);
  await writeConversationMessagePage(OWNER, TOPIC_CONVERSATION, {
    messages: [{ ...original, read: true, pollState: { ...original.pollState, isClosed: false } }],
  });
  expect(await readCachedMessagesByUuids(OWNER, [original.uuid])).toMatchObject([
    { pollState: { revision: 3, isClosed: true } },
  ]);
});
