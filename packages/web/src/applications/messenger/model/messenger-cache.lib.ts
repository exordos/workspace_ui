import {
  advanceMessengerReadBoundaryCache,
  clearMessengerMessagePointerCache,
  createMessengerCatalogCacheReconcileFence,
  deleteCachedMessage,
  deleteCachedStreamMessageBuckets,
  deleteCachedTopicMessageBuckets,
  deleteMessengerFolderCatalogCache,
  deleteMessengerFolderItemCatalogCache,
  deleteMessengerStreamBindingCatalogCache,
  deleteMessengerReadBoundaryCache,
  deleteOwnMessageReaction,
  deleteOwnMessageReactionsForMessage,
  deleteOwnMessageReactionsForMessages,
  deleteMessengerStreamCatalogCache,
  deleteMessengerTopicCatalogCache,
  markCachedMessagesRead,
  patchCachedMessage,
  readCachedMessagesByUuids,
  readConversationMessageWindow,
  readMessengerCatalogCache,
  readMessengerReadBoundaries,
  readOwnMessageReaction,
  readOwnMessageReactions,
  repairMessengerMessagePointerCache,
  replaceOwnMessageReactionsForOwner,
  replaceOwnMessageReactionsForMessage,
  upsertCachedMessages,
  upsertMessengerConversationsCache,
  upsertMessengerFolderSnapshotsCache,
  upsertMessengerStreamBindingsCache as upsertMessengerStreamBindingsCatalogCache,
  upsertMessengerStreamsCache,
  upsertMessengerTopicsCache,
  upsertOwnMessageReaction,
  writeConversationMessagePage,
  writeMessengerCatalogCache,
  writeRealtimeCursor,
  writeRealtimeMessages,
} from "~/shared/lib/workspace-messenger-cache-db";
import type {
  WorkspaceMessengerCatalogCacheSnapshot,
  WorkspaceMessengerCatalogCacheWriteOptions,
  WorkspaceMessengerCatalogCacheWriteSnapshot,
  WorkspaceMessengerCachedMessage,
  WorkspaceMessengerConversationMessagePage,
  WorkspaceMessengerCachedConversation,
  WorkspaceMessengerOwnMessageReactionCacheRow,
  WorkspaceMessengerOwnMessageReactionCacheWrite,
} from "~/shared/lib/workspace-messenger-cache-db";
import {
  conversationIdForStream,
  conversationIdForTopic,
  parseMessengerConversationId,
} from "./messenger-ids.lib";
import type { MessengerReadBoundary } from "./messages/messenger-read-boundary.lib";
import type {
  MessengerBootstrapPayload,
  MessengerConversation,
  MessengerConversationId,
  MessengerFolder,
  MessengerFolderItem,
  MessengerMessage,
  MessengerStream,
  MessengerStreamBinding,
  MessengerTopic,
  MessengerUuid,
} from "./messenger.types";

export interface MessengerCatalogCachePayload {
  payload: MessengerBootstrapPayload;
  epochVersion: number | null;
  hasCompleteCatalog?: boolean; // Older cached projections can still render while a new baseline loads.
}

export interface MessengerCatalogPayloadCacheWriteOptions extends WorkspaceMessengerCatalogCacheWriteOptions {
  reconcileFolders?: boolean;
}

export interface MessengerConversationCacheWindow {
  messages: MessengerMessage[];
  nextPageMarker: string | null;
  hasMore: boolean;
}

// Strip fields that belong only to a live reaction request.
export function withoutRuntimeReactionState(message: MessengerMessage): MessengerMessage {
  const snapshot = { ...message };
  delete snapshot.pendingOwnReactionsByEmojiName;
  delete snapshot.optimisticReactionUserUuidsByEmojiName;
  return snapshot;
}

// A body fallback may start from the live store while an own reaction is pending.
export function withoutOptimisticMessageReactionCounts(
  message: MessengerMessage,
): MessengerMessage {
  const pending = message.pendingOwnReactionsByEmojiName;
  const optimisticUsers = message.optimisticReactionUserUuidsByEmojiName;
  if (pending == null || optimisticUsers == null) return message;
  const reactions = { ...message.reactions };
  for (const emojiName of Object.keys(optimisticUsers)) {
    const previousCount = pending[emojiName]?.previousCount;
    if (previousCount === 0) delete reactions[emojiName];
    else if (previousCount != null) reactions[emojiName] = previousCount;
  }
  return { ...message, reactions };
}

function normalizeCachedMessages(
  messages: readonly WorkspaceMessengerCachedMessage[],
): MessengerMessage[] {
  return messages.map((cachedMessage) => {
    const message = cachedMessage as unknown as MessengerMessage;
    return withoutRuntimeReactionState({
      ...message,
      reactionUserUuidsByEmojiName: message.reactionUserUuidsByEmojiName ?? {},
    });
  });
}

const removedStreamCacheKeys = new Map<string, symbol>();

function streamCacheKey(ownerKey: string, streamUuid: MessengerUuid): string {
  return `${ownerKey}\0${streamUuid}`;
}

function isStreamCacheRemoved(ownerKey: string, streamUuid: MessengerUuid): boolean {
  return removedStreamCacheKeys.has(streamCacheKey(ownerKey, streamUuid));
}

export function markMessengerStreamCacheRemoved(ownerKey: string, streamUuid: MessengerUuid): void {
  removedStreamCacheKeys.set(streamCacheKey(ownerKey, streamUuid), Symbol());
}

// Compare the cache fence with the one observed before loading the snapshot.
export function captureMessengerStreamCacheRemovalCheck(
  ownerKey: string,
): (streamUuid: MessengerUuid) => boolean {
  const captured = new Map(removedStreamCacheKeys);
  return (streamUuid) => {
    const key = streamCacheKey(ownerKey, streamUuid);
    return removedStreamCacheKeys.get(key) === captured.get(key);
  };
}

export function restoreMessengerStreamCache(ownerKey: string, streamUuid: MessengerUuid): void {
  removedStreamCacheKeys.delete(streamCacheKey(ownerKey, streamUuid));
}

// Stream tombstones belong to one authorized incarnation, not to the next login.
export function releaseMessengerStreamCacheFences(ownerKey: string): void {
  for (const key of removedStreamCacheKeys.keys()) {
    if (key.startsWith(`${ownerKey}\0`)) removedStreamCacheKeys.delete(key);
  }
}

function keepCachedMessage(
  ownerKey: string,
  message: Pick<MessengerMessage, "streamUuid">,
): boolean {
  return !isStreamCacheRemoved(ownerKey, message.streamUuid);
}

async function purgeRemovedStreamCaches(
  ownerKey: string,
  streamUuids: readonly MessengerUuid[],
  isWriteCurrent: () => boolean = () => true,
): Promise<void> {
  const removedStreamUuids = [...new Set(streamUuids)].filter((streamUuid) =>
    isStreamCacheRemoved(ownerKey, streamUuid),
  );
  await Promise.all(
    removedStreamUuids.flatMap((streamUuid) => {
      const isRemovalCurrent = () => isWriteCurrent() && isStreamCacheRemoved(ownerKey, streamUuid);
      return [
        deleteMessengerStreamCatalogCache(ownerKey, streamUuid, isRemovalCurrent),
        deleteCachedStreamMessageBuckets(ownerKey, streamUuid, isRemovalCurrent),
      ];
    }),
  );
}

function withoutRemovedCachedFolderItems(
  ownerKey: string,
  folder: MessengerFolder,
): MessengerFolder {
  const items = folder.items.filter((item) => !isStreamCacheRemoved(ownerKey, item.streamUuid));
  return items.length === folder.items.length
    ? folder
    : {
        ...folder,
        items,
        unreadCount: items.reduce(
          (total, item) => total + (item.activeUnreadCount ?? item.unreadCount),
          0,
        ),
      };
}

function projectStreamUnreadIntoCachedFolders(
  folders: readonly MessengerFolder[],
  stream: Pick<
    MessengerStream,
    "uuid" | "unreadCount" | "activeUnreadCount" | "passiveUnreadCount"
  >,
): MessengerFolder[] {
  const activeUnreadCount = stream.activeUnreadCount ?? stream.unreadCount;
  const passiveUnreadCount = stream.passiveUnreadCount ?? 0;

  return folders.map((folder) => {
    let unreadDelta = 0;
    let nextItems: MessengerFolderItem[] | null = null;

    for (const [index, item] of folder.items.entries()) {
      if (item.streamUuid !== stream.uuid) continue;
      const previousActiveUnreadCount = item.activeUnreadCount ?? item.unreadCount;
      if (
        item.unreadCount === stream.unreadCount &&
        previousActiveUnreadCount === activeUnreadCount &&
        (item.passiveUnreadCount ?? 0) === passiveUnreadCount
      ) {
        continue;
      }

      nextItems ??= [...folder.items];
      nextItems[index] = {
        ...item,
        unreadCount: stream.unreadCount,
        activeUnreadCount,
        passiveUnreadCount,
      };
      unreadDelta += activeUnreadCount - previousActiveUnreadCount;
    }

    return nextItems == null
      ? folder
      : {
          ...folder,
          unreadCount: Math.max(0, folder.unreadCount + unreadDelta),
          items: nextItems,
        };
  });
}

function recalculateCachedFolderUnread(folder: MessengerFolder): MessengerFolder {
  const unreadCount = folder.items.reduce(
    (total, item) => total + (item.activeUnreadCount ?? item.unreadCount),
    0,
  );
  return unreadCount === folder.unreadCount ? folder : { ...folder, unreadCount };
}

// Entity-слой оставляет низкоуровневую IndexedDB-схему внутри shared/lib, но
// отдает будущим action/loaders уже доменно названные helpers для своих реакций.
export type MessengerOwnMessageReactionCacheRow = WorkspaceMessengerOwnMessageReactionCacheRow;
export type MessengerOwnMessageReactionCacheWrite = WorkspaceMessengerOwnMessageReactionCacheWrite;

function hasCatalogData(snapshot: WorkspaceMessengerCatalogCacheSnapshot): boolean {
  return (
    snapshot.streams.length > 0 ||
    snapshot.topics.length > 0 ||
    snapshot.conversations.length > 0 ||
    snapshot.folders.length > 0 ||
    snapshot.streamBindings.length > 0
  );
}

function catalogWriteSnapshot(
  payload: MessengerBootstrapPayload,
  options: MessengerCatalogPayloadCacheWriteOptions = {},
): WorkspaceMessengerCatalogCacheWriteSnapshot {
  const shouldWriteFolders = options.mode !== "reconcile" || options.reconcileFolders === true;
  const shouldWriteStreamBindings =
    options.mode !== "reconcile" || payload.streamBindings.length > 0;
  return {
    streams: payload.streams,
    streamBindings: shouldWriteStreamBindings ? payload.streamBindings : undefined,
    topics: payload.topics,
    conversations: payload.conversations,
    folders: shouldWriteFolders ? payload.folders : undefined,
    folderItems: shouldWriteFolders ? payload.folders.flatMap((folder) => folder.items) : undefined,
  };
}

function snapshotPayload(
  snapshot: WorkspaceMessengerCatalogCacheSnapshot,
): MessengerBootstrapPayload {
  return {
    streams: snapshot.streams as unknown as MessengerStream[],
    streamBindings: snapshot.streamBindings as unknown as MessengerStreamBinding[],
    topics: snapshot.topics as unknown as MessengerTopic[],
    conversations: snapshot.conversations as unknown as MessengerConversation[],
    folders: snapshot.folders as unknown as MessengerFolder[],
  };
}

export async function readMessengerCatalogPayloadCache(
  ownerKey: string,
): Promise<MessengerCatalogCachePayload | null> {
  const snapshot = await readMessengerCatalogCache(ownerKey);
  const hasCompleteCatalog = snapshot.ownerMeta?.hasCompleteCatalog === true;
  if (!hasCompleteCatalog && !hasCatalogData(snapshot)) return null;

  return {
    payload: snapshotPayload(snapshot),
    epochVersion: snapshot.realtimeCursor?.epochVersion ?? null,
    hasCompleteCatalog,
  };
}

export async function writeMessengerCatalogPayloadCache(
  ownerKey: string,
  payload: MessengerBootstrapPayload,
  options: MessengerCatalogPayloadCacheWriteOptions = {},
): Promise<void> {
  const safePayload: MessengerBootstrapPayload = {
    streams: payload.streams.filter((stream) => !isStreamCacheRemoved(ownerKey, stream.uuid)),
    streamBindings: payload.streamBindings.filter(
      (binding) => !isStreamCacheRemoved(ownerKey, binding.streamUuid),
    ),
    topics: payload.topics.filter((topic) => !isStreamCacheRemoved(ownerKey, topic.streamUuid)),
    conversations: payload.conversations.filter(
      (conversation) => !isStreamCacheRemoved(ownerKey, conversation.streamUuid),
    ),
    folders: payload.folders.map((folder) => withoutRemovedCachedFolderItems(ownerKey, folder)),
  };
  await writeMessengerCatalogCache(ownerKey, catalogWriteSnapshot(safePayload, options), options);
  if (options.isWriteCurrent?.() === false) return;
  await purgeRemovedStreamCaches(
    ownerKey,
    payload.streams.map((stream) => stream.uuid),
    options.isWriteCurrent,
  );
}

export { createMessengerCatalogCacheReconcileFence };

function conversationFromStream(stream: MessengerStream): MessengerConversation {
  return {
    id: conversationIdForStream(stream.uuid),
    streamUuid: stream.uuid,
    title: stream.name,
    audience: stream.audience,
    isPrivate: stream.isPrivate,
    unreadCount: stream.unreadCount,
    activeUnreadCount: stream.activeUnreadCount,
    passiveUnreadCount: stream.passiveUnreadCount,
    isArchived: stream.isArchived,
    directUserUuid: stream.directUserUuid,
    lastMessageUuid: stream.lastMessageUuid,
    notificationMode: stream.notificationMode,
  };
}

function cachedConversation(
  conversation: MessengerConversation,
  updatedAt: string | null | undefined,
): WorkspaceMessengerCachedConversation {
  return { ...conversation, updatedAt };
}

function conversationFromTopic(
  topic: MessengerTopic,
  stream: MessengerStream,
): MessengerConversation {
  return {
    id: conversationIdForTopic(stream.uuid, topic.uuid),
    streamUuid: stream.uuid,
    topicUuid: topic.uuid,
    title: topic.name,
    audience: stream.audience,
    isPrivate: stream.isPrivate,
    unreadCount: topic.unreadCount,
    activeUnreadCount: topic.activeUnreadCount,
    passiveUnreadCount: topic.passiveUnreadCount,
    isArchived: stream.isArchived,
    directUserUuid: stream.directUserUuid,
    lastMessageUuid: topic.lastMessageUuid,
    notificationMode: topic.notificationMode,
    isDone: topic.isDone,
    isDefaultTopic: topic.isDefault,
  };
}

export async function writeMessengerFolderSnapshotCache(
  ownerKey: string,
  folder: MessengerFolder,
  options: { shouldApply?: () => boolean } = {},
): Promise<void> {
  const safeFolder = withoutRemovedCachedFolderItems(ownerKey, folder);
  await upsertMessengerFolderSnapshotsCache(ownerKey, [safeFolder], safeFolder.items, options);
  await purgeRemovedStreamCaches(
    ownerKey,
    folder.items.map((item) => item.streamUuid),
    options.shouldApply,
  );
}

export async function replaceMessengerFolderSnapshotsCache(
  ownerKey: string,
  folders: MessengerFolder[],
  isWriteCurrent?: () => boolean,
): Promise<void> {
  const safeFolders = folders.map((folder) => withoutRemovedCachedFolderItems(ownerKey, folder));
  await writeMessengerCatalogCache(
    ownerKey,
    {
      folders: safeFolders,
      folderItems: safeFolders.flatMap((folder) => folder.items),
    },
    { mode: "reconcile", isWriteCurrent },
  );
  if (isWriteCurrent?.() === false) return;
  await purgeRemovedStreamCaches(
    ownerKey,
    folders.flatMap((folder) => folder.items.map((item) => item.streamUuid)),
    isWriteCurrent,
  );
}

export async function upsertMessengerStreamCache(
  ownerKey: string,
  stream: MessengerStream,
  options: { shouldApply?: () => boolean; settingsOnly?: boolean } = {},
): Promise<void> {
  if (options.shouldApply?.() === false || isStreamCacheRemoved(ownerKey, stream.uuid)) return;
  if (options.settingsOnly) {
    // Neither setting changes conversation pointers, folders or topic projections.
    return upsertMessengerStreamsCache(ownerKey, [stream], {
      settingsOnly: true,
      shouldApply: () =>
        options.shouldApply?.() !== false && !isStreamCacheRemoved(ownerKey, stream.uuid),
    });
  }
  const snapshot = await readMessengerCatalogCache(ownerKey);
  if (options.shouldApply?.() === false || isStreamCacheRemoved(ownerKey, stream.uuid)) return;
  const topics = snapshot.topics.filter((topic) => topic.streamUuid === stream.uuid);
  const cachedFolders = snapshot.folders as unknown as MessengerFolder[];
  const projectedFolders = projectStreamUnreadIntoCachedFolders(cachedFolders, stream);
  const changedFolders = projectedFolders.filter(
    (folder, index) => folder !== cachedFolders[index],
  );
  await Promise.all([
    upsertMessengerStreamsCache(ownerKey, [stream], options),
    upsertMessengerConversationsCache(
      ownerKey,
      [
        cachedConversation(conversationFromStream(stream), stream.updatedAt),
        ...topics.map((topic) =>
          cachedConversation(
            conversationFromTopic(topic as unknown as MessengerTopic, stream),
            topic.updatedAt ?? stream.updatedAt,
          ),
        ),
      ],
      options,
    ),
    changedFolders.length === 0
      ? Promise.resolve()
      : upsertMessengerFolderSnapshotsCache(
          ownerKey,
          changedFolders,
          changedFolders.flatMap((folder) => folder.items),
          options,
        ),
  ]);
  await purgeRemovedStreamCaches(ownerKey, [stream.uuid], options.shouldApply);
}

export async function deleteMessengerStreamCache(
  ownerKey: string,
  streamUuid: MessengerUuid,
  isWriteCurrent: () => boolean = () => true,
): Promise<void> {
  if (!isWriteCurrent()) return;
  markMessengerStreamCacheRemoved(ownerKey, streamUuid);
  const key = streamCacheKey(ownerKey, streamUuid);
  const removal = removedStreamCacheKeys.get(key);
  const isRemovalCurrent = () => isWriteCurrent() && removedStreamCacheKeys.get(key) === removal;
  await Promise.all([
    deleteMessengerStreamCatalogCache(ownerKey, streamUuid, isRemovalCurrent),
    deleteCachedStreamMessageBuckets(ownerKey, streamUuid, isRemovalCurrent),
  ]);
  const snapshot = await readMessengerCatalogCache(ownerKey);
  if (!isRemovalCurrent()) return;
  const cachedFolders = snapshot.folders as unknown as MessengerFolder[];
  const recalculatedFolders = cachedFolders.map(recalculateCachedFolderUnread);
  const changedFolders = recalculatedFolders.filter(
    (folder, index) => folder !== cachedFolders[index],
  );
  if (changedFolders.length > 0) {
    await upsertMessengerFolderSnapshotsCache(
      ownerKey,
      changedFolders,
      changedFolders.flatMap((folder) => folder.items),
      { shouldApply: isRemovalCurrent },
    );
  }
}

export async function upsertMessengerStreamBindingsCache(
  ownerKey: string,
  streamBindings: readonly MessengerStreamBinding[],
  options: { shouldApply?: () => boolean } = {},
): Promise<void> {
  await upsertMessengerStreamBindingsCatalogCache(
    ownerKey,
    streamBindings.filter((binding) => !isStreamCacheRemoved(ownerKey, binding.streamUuid)),
    options,
  );
  await purgeRemovedStreamCaches(
    ownerKey,
    streamBindings.map((binding) => binding.streamUuid),
    options.shouldApply,
  );
}

export async function deleteMessengerStreamBindingCache(
  ownerKey: string,
  streamBindingUuid: MessengerUuid,
  isWriteCurrent?: () => boolean,
): Promise<void> {
  await deleteMessengerStreamBindingCatalogCache(ownerKey, streamBindingUuid, isWriteCurrent);
}

export async function upsertMessengerTopicCache(
  ownerKey: string,
  topic: MessengerTopic,
  options: { shouldApply?: () => boolean } = {},
): Promise<void> {
  if (options.shouldApply?.() === false || isStreamCacheRemoved(ownerKey, topic.streamUuid)) return;
  const snapshot = await readMessengerCatalogCache(ownerKey);
  if (options.shouldApply?.() === false || isStreamCacheRemoved(ownerKey, topic.streamUuid)) return;
  const stream = snapshot.streams.find((item) => item.uuid === topic.streamUuid);
  const conversations =
    stream == null
      ? []
      : [
          cachedConversation(
            conversationFromTopic(topic, stream as unknown as MessengerStream),
            topic.updatedAt,
          ),
        ];
  await Promise.all([
    upsertMessengerTopicsCache(ownerKey, [topic], options),
    upsertMessengerConversationsCache(ownerKey, conversations, options),
  ]);
  await purgeRemovedStreamCaches(ownerKey, [topic.streamUuid], options.shouldApply);
}

export async function deleteMessengerTopicCache(
  ownerKey: string,
  topicUuid: MessengerUuid,
  streamUuid: MessengerUuid,
  isWriteCurrent?: () => boolean,
): Promise<void> {
  await Promise.all([
    deleteMessengerTopicCatalogCache(ownerKey, topicUuid, streamUuid, isWriteCurrent),
    deleteCachedTopicMessageBuckets(ownerKey, streamUuid, topicUuid, isWriteCurrent),
  ]);
}

export async function deleteMessengerFolderCache(
  ownerKey: string,
  folderUuid: MessengerUuid,
  isWriteCurrent?: () => boolean,
): Promise<void> {
  await deleteMessengerFolderCatalogCache(ownerKey, folderUuid, isWriteCurrent);
}

export async function deleteMessengerFolderItemCache(
  ownerKey: string,
  folderItemUuid: MessengerUuid,
  isWriteCurrent?: () => boolean,
): Promise<void> {
  await deleteMessengerFolderItemCatalogCache(ownerKey, folderItemUuid, isWriteCurrent);
}

export async function readMessengerConversationWindowCache(
  ownerKey: string,
  conversationId: MessengerConversationId,
): Promise<MessengerConversationCacheWindow> {
  const cached = await readConversationMessageWindow(ownerKey, conversationId);
  return {
    messages: normalizeCachedMessages(cached.messages),
    nextPageMarker: cached.window?.nextPageMarker ?? null,
    hasMore: cached.window?.hasMore ?? false,
  };
}

export async function readMessengerMessageBodyCache(
  ownerKey: string,
  messageUuids: readonly MessengerUuid[],
): Promise<MessengerMessage[]> {
  const cached = await readCachedMessagesByUuids(ownerKey, messageUuids);
  return normalizeCachedMessages(cached);
}

export async function writeMessengerMessageBodyCache(
  ownerKey: string,
  messages: readonly MessengerMessage[],
  isWriteCurrent?: () => boolean,
): Promise<void> {
  await upsertCachedMessages(
    ownerKey,
    messages
      .filter((message) => keepCachedMessage(ownerKey, message))
      .map(withoutRuntimeReactionState),
    isWriteCurrent,
  );
  if (isWriteCurrent?.() === false) return;
  await purgeRemovedStreamCaches(
    ownerKey,
    messages.map((message) => message.streamUuid),
    isWriteCurrent,
  );
}

export async function writeMessengerConversationWindowCache(
  ownerKey: string,
  conversationId: MessengerConversationId,
  page: WorkspaceMessengerConversationMessagePage,
  isWriteCurrent?: () => boolean,
): Promise<void> {
  const parsed = parseMessengerConversationId(conversationId);
  if (parsed != null && isStreamCacheRemoved(ownerKey, parsed.streamUuid)) return;
  await writeConversationMessagePage(
    ownerKey,
    conversationId,
    {
      ...page,
      messages: page.messages.filter((message) => keepCachedMessage(ownerKey, message)),
    },
    isWriteCurrent,
  );
  await purgeRemovedStreamCaches(
    ownerKey,
    parsed == null ? [] : [parsed.streamUuid],
    isWriteCurrent,
  );
}

export async function writeMessengerLiveMessageCache(
  ownerKey: string,
  conversationId: MessengerConversationId,
  page: { messages: readonly MessengerMessage[] },
  isWriteCurrent: () => boolean = () => true,
): Promise<void> {
  const parsed = parseMessengerConversationId(conversationId);
  if (parsed != null && isStreamCacheRemoved(ownerKey, parsed.streamUuid)) return;
  await writeMessengerRealtimeMessagesCache(ownerKey, page.messages, undefined, isWriteCurrent);
}

export async function writeMessengerRealtimeMessagesCache(
  ownerKey: string,
  messages: readonly MessengerMessage[],
  epochVersion?: number,
  isWriteCurrent: () => boolean = () => true,
): Promise<void> {
  await writeRealtimeMessages(
    ownerKey,
    messages
      .filter((message) => keepCachedMessage(ownerKey, message))
      .map(withoutRuntimeReactionState),
    epochVersion,
    isWriteCurrent,
  );
  await purgeRemovedStreamCaches(
    ownerKey,
    messages.map((message) => message.streamUuid),
  );
}

export async function patchMessengerCachedMessage(
  ownerKey: string,
  message: MessengerMessage,
  isWriteCurrent: () => boolean = () => true,
  currentPoll?: () => MessengerMessage | undefined,
): Promise<void> {
  if (isStreamCacheRemoved(ownerKey, message.streamUuid)) return;
  let liveFallback: MessengerMessage | undefined;
  let cacheFallback: MessengerMessage | undefined;
  // Reuse the sanitized snapshot until the live fallback changes during the transaction.
  const getPollFallback =
    currentPoll == null
      ? undefined
      : () => {
          const latest = currentPoll();
          if (latest !== liveFallback) {
            liveFallback = latest;
            cacheFallback =
              latest == null
                ? undefined
                : withoutRuntimeReactionState(withoutOptimisticMessageReactionCounts(latest));
          }
          return cacheFallback;
        };
  await patchCachedMessage(
    ownerKey,
    withoutRuntimeReactionState(message),
    () => isWriteCurrent() && !isStreamCacheRemoved(ownerKey, message.streamUuid),
    getPollFallback,
  );
  if (isStreamCacheRemoved(ownerKey, message.streamUuid)) {
    await purgeRemovedStreamCaches(ownerKey, [message.streamUuid]);
  }
}

export interface MessengerMessagePointerCacheTargets {
  stream?: boolean;
  topic?: boolean;
  conversationIds?: readonly MessengerConversationId[];
}

// Scoped repair can use a cached replacement only while its body still exists.
export interface MessengerMessagePointerCacheRepairOptions {
  isWriteCurrent?: () => boolean; // Runtime and replacement validity at commit.
  requireExistingBody?: boolean; // Cached fallback cannot recreate a deleted body.
  replacingDeletedUuid?: MessengerUuid; // An acknowledged delete can still be clearing its old pointer.
}

// Reuses cached catalog priority checks for network and local repairs.
export type MessengerMessagePointerCacheRepair = (
  ownerKey: string,
  message: MessengerMessage,
  targets: MessengerMessagePointerCacheTargets,
  options?: MessengerMessagePointerCacheRepairOptions,
) => Promise<void> | void;

// An authoritative delete removes every membership of this UUID for one live owner.
export interface MessengerMessageCacheDeleteOptions {
  allMemberships?: boolean; // Default to the explicitly supplied conversation memberships.
  isWriteCurrent: () => boolean; // Runtime and tombstone validity at commit.
}

// Legacy bucket-filtered callers omit the authoritative deletion options.
export type MessengerMessageCacheDeletion = (
  ownerKey: string,
  messageUuid: MessengerUuid,
  conversationIds: readonly MessengerConversationId[],
  options?: MessengerMessageCacheDeleteOptions,
) => Promise<void> | void;

interface CachedDeletedMessagePointerRepair {
  replacement: MessengerMessage;
  targets: MessengerMessagePointerCacheTargets;
}

function latestCachedMessageExcluding(
  messages: readonly MessengerMessage[],
  excludedMessageUuid: MessengerUuid,
): MessengerMessage | null {
  let latest: MessengerMessage | null = null;
  for (const message of messages) {
    if (message.uuid === excludedMessageUuid) continue;
    if (
      latest == null ||
      message.createdAt > latest.createdAt ||
      (message.createdAt === latest.createdAt && message.uuid > latest.uuid)
    ) {
      latest = message;
    }
  }
  return latest;
}

async function captureCachedDeletedMessagePointerRepairs(
  ownerKey: string,
  messageUuid: MessengerUuid,
  conversationIds: readonly MessengerConversationId[],
): Promise<CachedDeletedMessagePointerRepair[]> {
  const uniqueConversationIds = [...new Set(conversationIds)];
  const [catalog, ...windows] = await Promise.all([
    readMessengerCatalogCache(ownerKey),
    ...uniqueConversationIds.map((conversationId) =>
      readConversationMessageWindow(ownerKey, conversationId),
    ),
  ]);

  return uniqueConversationIds.flatMap((conversationId, index) => {
    const parsed = parseMessengerConversationId(conversationId);
    const replacement = latestCachedMessageExcluding(
      normalizeCachedMessages(windows[index]?.messages ?? []),
      messageUuid,
    );
    if (parsed == null || replacement == null) return [];

    const conversationTarget = catalog.conversations.some(
      (conversation) =>
        conversation.id === conversationId && conversation.lastMessageUuid === messageUuid,
    );
    const targets: MessengerMessagePointerCacheTargets = {
      stream:
        parsed.kind === "stream" &&
        catalog.streams.some(
          (stream) => stream.uuid === parsed.streamUuid && stream.lastMessageUuid === messageUuid,
        ),
      topic:
        parsed.kind === "topic" &&
        catalog.topics.some(
          (topic) => topic.uuid === parsed.topicUuid && topic.lastMessageUuid === messageUuid,
        ),
      conversationIds: conversationTarget ? [conversationId] : [],
    };
    if (
      targets.stream !== true &&
      targets.topic !== true &&
      targets.conversationIds?.length === 0
    ) {
      return [];
    }
    return [{ replacement, targets }];
  });
}

export async function repairMessengerCachedMessagePointers(
  ownerKey: string,
  message: MessengerMessage,
  targets: MessengerMessagePointerCacheTargets,
  {
    isWriteCurrent = () => true,
    requireExistingBody = false,
    replacingDeletedUuid,
  }: MessengerMessagePointerCacheRepairOptions = {},
): Promise<void> {
  const isCurrent = () => isWriteCurrent() && !isStreamCacheRemoved(ownerKey, message.streamUuid);
  if (!isCurrent()) return;
  await repairMessengerMessagePointerCache(
    ownerKey,
    withoutRuntimeReactionState(message),
    targets,
    { isWriteCurrent: isCurrent, requireExistingBody, replacingDeletedUuid },
  );
  if (isWriteCurrent() && isStreamCacheRemoved(ownerKey, message.streamUuid)) {
    await purgeRemovedStreamCaches(ownerKey, [message.streamUuid]);
  }
}

export async function markMessengerCachedMessagesRead(
  ownerKey: string,
  messageUuids: readonly MessengerUuid[],
  conversationIds: readonly MessengerConversationId[] = [],
  isWriteCurrent?: () => boolean,
): Promise<void> {
  await markCachedMessagesRead(ownerKey, messageUuids, conversationIds, isWriteCurrent);
}

export async function readMessengerCachedReadBoundaries(
  ownerKey: string,
): Promise<MessengerReadBoundary[]> {
  const rows = await readMessengerReadBoundaries(ownerKey);
  return rows.map((row) => ({
    ownerKey: row.ownerKey,
    streamUuid: row.streamUuid,
    topicUuid: row.topicUuid,
    createdAt: row.createdAt,
    messageUuid: row.messageUuid,
    epochVersion: row.epochVersion,
  }));
}

export async function advanceMessengerCachedReadBoundary(
  boundary: MessengerReadBoundary,
  isWriteCurrent?: () => boolean,
): Promise<void> {
  await advanceMessengerReadBoundaryCache(boundary, isWriteCurrent);
}

export async function deleteMessengerCachedReadBoundary(
  boundary: MessengerReadBoundary,
  isWriteCurrent: () => boolean,
): Promise<void> {
  await deleteMessengerReadBoundaryCache(boundary, isWriteCurrent);
}

export async function deleteMessengerCachedMessage(
  ownerKey: string,
  messageUuid: MessengerUuid,
  conversationIds: readonly MessengerConversationId[],
  options?: MessengerMessageCacheDeleteOptions,
): Promise<void> {
  const isWriteCurrent = options?.isWriteCurrent ?? (() => true);
  const allMemberships = options?.allMemberships === true;
  if (!isWriteCurrent()) return;
  const [cachedBody] = allMemberships
    ? await readMessengerMessageBodyCache(ownerKey, [messageUuid])
    : [];
  if (!isWriteCurrent()) return;
  const repairs = await captureCachedDeletedMessagePointerRepairs(
    ownerKey,
    messageUuid,
    cachedBody == null
      ? conversationIds
      : [
          ...conversationIds,
          cachedBody.conversationId,
          conversationIdForStream(cachedBody.streamUuid),
        ],
  );
  if (!isWriteCurrent()) return;
  await deleteCachedMessage(
    ownerKey,
    messageUuid,
    allMemberships ? [] : conversationIds,
    isWriteCurrent,
  );
  if (!isWriteCurrent()) return;
  await clearMessengerMessagePointerCache(ownerKey, messageUuid, isWriteCurrent);
  for (const repair of repairs) {
    if (!isWriteCurrent()) return;
    await repairMessengerCachedMessagePointers(ownerKey, repair.replacement, repair.targets, {
      isWriteCurrent,
      requireExistingBody: allMemberships,
    });
  }
}

// Эти helpers хранят не сами счетчики reactions, а только локальную карту
// "моя emojiName -> reactionUuid". Счетчики остаются правдой backend message DTO.
export async function readMessengerOwnMessageReactionsCache(
  ownerKey: string,
  messageUuids: readonly MessengerUuid[],
): Promise<MessengerOwnMessageReactionCacheRow[]> {
  return readOwnMessageReactions(ownerKey, messageUuids);
}

// Точечное чтение нужно remove/toggle сценарию после reload, когда message store
// еще не обогащен ownReactionUuidsByEmojiName.
export async function readMessengerOwnMessageReactionCache(
  ownerKey: string,
  messageUuid: MessengerUuid,
  emojiName: string,
): Promise<MessengerOwnMessageReactionCacheRow | null> {
  return readOwnMessageReaction(ownerKey, messageUuid, emojiName);
}

// Reconcile ограничен одним сообщением: пустой rows очищает только это
// сообщение, а не весь owner cache и не весь видимый window.
export async function replaceMessengerOwnMessageReactionsForMessageCache(
  ownerKey: string,
  messageUuid: MessengerUuid,
  rows: readonly MessengerOwnMessageReactionCacheWrite[],
): Promise<void> {
  await replaceOwnMessageReactionsForMessage(ownerKey, messageUuid, rows);
}

export async function replaceMessengerOwnMessageReactionsForOwnerCache(
  ownerKey: string,
  rows: readonly MessengerOwnMessageReactionCacheWrite[],
): Promise<void> {
  await replaceOwnMessageReactionsForOwner(ownerKey, rows);
}

// Upsert вызывается после create/revalidate и сохраняет reactionUuid, нужный
// для последующего DELETE /message_reactions/{reaction_uuid}.
export async function upsertMessengerOwnMessageReactionCache(
  ownerKey: string,
  row: MessengerOwnMessageReactionCacheWrite,
): Promise<void> {
  await upsertOwnMessageReaction(ownerKey, row);
}

// Удаление одной emojiName отражает успешное удаление своей реакции через API.
export async function deleteMessengerOwnMessageReactionCache(
  ownerKey: string,
  messageUuid: MessengerUuid,
  emojiName: string,
): Promise<void> {
  await deleteOwnMessageReaction(ownerKey, messageUuid, emojiName);
}

// Эти функции нужны cleanup-сценариям message/topic/stream. Они принимают только
// явные UUID сообщений, чтобы не удалять реакции сообщений вне текущего события.
export async function deleteMessengerOwnMessageReactionsForMessageCache(
  ownerKey: string,
  messageUuid: MessengerUuid,
): Promise<void> {
  await deleteOwnMessageReactionsForMessage(ownerKey, messageUuid);
}

export async function deleteMessengerOwnMessageReactionsForMessagesCache(
  ownerKey: string,
  messageUuids: readonly MessengerUuid[],
): Promise<void> {
  await deleteOwnMessageReactionsForMessages(ownerKey, messageUuids);
}

export async function writeMessengerRealtimeCursorCache(
  ownerKey: string,
  epochVersion: number,
  isWriteCurrent?: () => boolean,
): Promise<void> {
  await writeRealtimeCursor(ownerKey, epochVersion, isWriteCurrent);
}

export const messengerMessageActionCache = {
  advanceReadBoundary: advanceMessengerCachedReadBoundary,
  patchCachedMessage: patchMessengerCachedMessage,
  repairMessagePointers: repairMessengerCachedMessagePointers,
  markCachedMessagesRead: markMessengerCachedMessagesRead,
  deleteCachedMessage: deleteMessengerCachedMessage,
  writeConversationMessagePage: writeMessengerLiveMessageCache,
  writeCreatedMessages: writeMessengerRealtimeMessagesCache,
};

export const messengerRealtimeCache = {
  advanceReadBoundary: advanceMessengerCachedReadBoundary,
  markCachedMessagesRead: markMessengerCachedMessagesRead,
  patchCachedMessage: patchMessengerCachedMessage,
  repairMessagePointers: repairMessengerCachedMessagePointers,
  deleteCachedMessage: deleteMessengerCachedMessage,
  writeConversationMessagePage: writeMessengerLiveMessageCache,
  writeCreatedMessages: writeMessengerRealtimeMessagesCache,
  upsertCachedStream: upsertMessengerStreamCache,
  deleteCachedStream: deleteMessengerStreamCache,
  upsertCachedStreamBindings: upsertMessengerStreamBindingsCache,
  deleteCachedStreamBinding: deleteMessengerStreamBindingCache,
  upsertCachedTopic: upsertMessengerTopicCache,
  deleteCachedTopic: deleteMessengerTopicCache,
  upsertCachedFolder: writeMessengerFolderSnapshotCache,
  deleteCachedFolder: deleteMessengerFolderCache,
  deleteCachedFolderItem: deleteMessengerFolderItemCache,
  writeRealtimeCursor: writeMessengerRealtimeCursorCache,
};
