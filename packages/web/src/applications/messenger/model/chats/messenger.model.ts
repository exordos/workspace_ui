import { createStore } from "zustand";
import { createWorkspaceSessionStore } from "~/entities/workspace-auth/workspace-auth-session-store.lib";
import { logStoreAction } from "~/shared/lib/logger";
import {
  clearMessengerReadBoundariesForOwner,
  compareMessengerMessageOrder,
} from "../messages/messenger-read-boundary.lib";
import { conversationIdForStream, conversationIdForTopic } from "../messenger-ids.lib";
import { normalizeMessengerFolderSystemType } from "./messenger-folder-system-type.lib";
import type {
  MessengerBootstrapPayload,
  MessengerConversation,
  MessengerConversationId,
  MessengerDeletedFolder,
  MessengerDeletedFolderItem,
  MessengerDeletedMessage,
  MessengerDeletedStream,
  MessengerDeletedTopic,
  MessengerFolder,
  MessengerFolderItem,
  MessengerMessage,
  MessengerSkippedRealtimeEvent,
  MessengerStream,
  MessengerStreamBinding,
  MessengerTopic,
  MessengerUuid,
} from "../messenger.types";

const EMPTY_STREAMS_BY_ID: Record<MessengerUuid, MessengerStream> = {};
const EMPTY_STREAM_BINDINGS_BY_ID: Record<MessengerUuid, MessengerStreamBinding> = {};
const EMPTY_STREAM_BINDING_IDS_BY_STREAM_ID: Record<MessengerUuid, MessengerUuid[]> = {};
const EMPTY_TOPICS_BY_ID: Record<MessengerUuid, MessengerTopic> = {};
const EMPTY_CONVERSATIONS_BY_ID: Record<MessengerConversationId, MessengerConversation> = {};
const EMPTY_FOLDERS_BY_ID: Record<MessengerUuid, MessengerFolder> = {};
const EMPTY_IDS: string[] = [];
const EMPTY_CONVERSATIONS: MessengerConversation[] = [];
const EMPTY_FOLDERS: MessengerFolder[] = [];
const EMPTY_SKIPPED_REALTIME_EVENTS: MessengerSkippedRealtimeEvent[] = [];
const removedStreamUuidsByOwnerKey = new Map<string, Map<MessengerUuid, symbol>>();
let lastBootstrapRequestVersion = 0;
type MessengerFreshnessState = Pick<
  MessengerDomainData,
  "streamsById" | "topicsById" | "conversationsById"
>;

export interface MessengerDeletedMessagePointerTargets {
  stream: boolean;
  topic: boolean;
  streamConversation: boolean;
  topicConversation: boolean;
}

export interface MessengerDeletedMessagePointerReplacements {
  stream: MessengerMessage | null;
  topic: MessengerMessage | null;
}

// Store keeps Workspace data separate from old Zulip stores.
// This matters for migration: the new backend must not adapt to the old source of truth.
// This store is scoped by ownerKey so several accounts/projects can coexist safely.
export interface MessengerDomainData {
  streamsById: Record<MessengerUuid, MessengerStream>;
  streamIds: MessengerUuid[];
  streamBindingsById: Record<MessengerUuid, MessengerStreamBinding>;
  streamBindingIds: MessengerUuid[];
  streamBindingIdsByStreamId: Record<MessengerUuid, MessengerUuid[]>;
  streamBindingsLoadedByStreamId: Record<MessengerUuid, true>;
  topicsById: Record<MessengerUuid, MessengerTopic>;
  topicIds: MessengerUuid[];
  conversationsById: Record<MessengerConversationId, MessengerConversation>;
  conversationIds: MessengerConversationId[];
  foldersById: Record<MessengerUuid, MessengerFolder>;
  folderIds: MessengerUuid[];
  lastEpochVersion: number | null;
  skippedRealtimeEvents: MessengerSkippedRealtimeEvent[];
}

export interface MessengerStoreState extends MessengerDomainData {
  // Runtime-only revisions fence pending member snapshots against realtime mutations.
  streamBindingRevisionByStreamId: Record<MessengerUuid, number>;
  ownerKey: string | null;
  isLoading: boolean;
  error: string | null;
  lastLoadedAt: number | null;
  foldersConfirmed: boolean;
  bootstrapRequestVersion: number;
  realtimeReadyOwnerKey: string | null;
  realtimeReadyRuntimeGeneration: number | null;

  startBootstrap: (ownerKey: string) => number;
  finishBootstrapSilently: (ownerKey: string) => void;
  replaceBootstrapState: (ownerKey: string, payload: MessengerBootstrapPayload) => void;
  replaceFolderSnapshots: (ownerKey: string, folders: MessengerFolder[]) => void;
  upsertStream: (ownerKey: string, stream: MessengerStream) => void;
  removeStream: (ownerKey: string, stream: MessengerDeletedStream) => void;
  upsertStreamBindings: (ownerKey: string, bindings: MessengerStreamBinding[]) => void;
  replaceStreamBindingsForStream: (
    ownerKey: string,
    streamUuid: MessengerUuid,
    bindings: MessengerStreamBinding[],
  ) => void;
  markStreamBindingsLoaded: (ownerKey: string, streamUuid: MessengerUuid) => void;
  removeStreamBinding: (
    ownerKey: string,
    binding: Pick<MessengerStreamBinding, "uuid" | "streamUuid">,
  ) => void;
  upsertTopic: (ownerKey: string, topic: MessengerTopic) => void;
  removeTopic: (ownerKey: string, topic: MessengerDeletedTopic) => void;
  applyMessagePointer: (
    ownerKey: string,
    message: MessengerMessage,
    messagesById: Readonly<Record<MessengerUuid, MessengerMessage>>,
  ) => void;
  applyMessagePointers: (
    ownerKey: string,
    messages: readonly MessengerMessage[],
    messagesById: Readonly<Record<MessengerUuid, MessengerMessage>>,
  ) => void;
  clearMessagePointer: (ownerKey: string, message: MessengerDeletedMessage) => void;
  applyFolderSnapshot: (ownerKey: string, folder: MessengerFolder) => void;
  removeFolder: (ownerKey: string, folder: MessengerDeletedFolder) => void;
  upsertFolderItem: (ownerKey: string, folderItem: MessengerFolderItem) => void;
  removeFolderItem: (
    ownerKey: string,
    folderItem: MessengerDeletedFolderItem,
    options?: MessengerFolderItemRemovalOptions,
  ) => void;
  setRealtimeInitialSyncReady: (
    ownerKey: string,
    runtimeGeneration: number,
    ready: boolean,
    transportMode?: "connected" | "failed",
  ) => void;
  setRealtimeCursor: (ownerKey: string, epochVersion: number) => void;
  markRealtimeEventSkipped: (ownerKey: string, epochVersion: number, reason: string) => void;
  setBootstrapError: (ownerKey: string, error: string) => void;
  clear: (options?: { preserveRemovedStreams?: boolean }) => void;
}

export interface MessengerFolderItemRemovalOptions {
  preserveFolderUnreadCount?: boolean;
}

function createEmptyMessengerData(): MessengerDomainData {
  return {
    streamsById: EMPTY_STREAMS_BY_ID,
    streamIds: EMPTY_IDS,
    streamBindingsById: EMPTY_STREAM_BINDINGS_BY_ID,
    streamBindingIds: EMPTY_IDS,
    streamBindingIdsByStreamId: EMPTY_STREAM_BINDING_IDS_BY_STREAM_ID,
    streamBindingsLoadedByStreamId: {},
    topicsById: EMPTY_TOPICS_BY_ID,
    topicIds: EMPTY_IDS,
    conversationsById: EMPTY_CONVERSATIONS_BY_ID,
    conversationIds: EMPTY_IDS,
    foldersById: EMPTY_FOLDERS_BY_ID,
    folderIds: EMPTY_IDS,
    lastEpochVersion: null,
    skippedRealtimeEvents: EMPTY_SKIPPED_REALTIME_EVENTS,
  };
}

function removedStreamsForOwner(ownerKey: string): Map<MessengerUuid, symbol> {
  const existing = removedStreamUuidsByOwnerKey.get(ownerKey);
  if (existing != null) return existing;
  const created = new Map<MessengerUuid, symbol>();
  removedStreamUuidsByOwnerKey.set(ownerKey, created);
  return created;
}

export function markMessengerStreamRemoved(ownerKey: string, streamUuid: MessengerUuid): void {
  removedStreamsForOwner(ownerKey).set(streamUuid, Symbol());
}

// Recovery may release only fences that were in place before the authoritative request.
export function captureMessengerStreamRemovalCheck(
  ownerKey: string,
): (streamUuid: MessengerUuid) => boolean {
  const captured = new Map(removedStreamUuidsByOwnerKey.get(ownerKey));
  return (streamUuid) =>
    removedStreamUuidsByOwnerKey.get(ownerKey)?.get(streamUuid) === captured.get(streamUuid);
}

export function restoreMessengerStream(ownerKey: string, streamUuid: MessengerUuid): void {
  removedStreamUuidsByOwnerKey.get(ownerKey)?.delete(streamUuid);
}

// Removed-stream fences live only as long as the authenticated owner model.
export function releaseMessengerStreamRemovalFences(ownerKey: string): void {
  removedStreamUuidsByOwnerKey.delete(ownerKey);
}

export function isMessengerStreamRemoved(ownerKey: string, streamUuid: MessengerUuid): boolean {
  return removedStreamUuidsByOwnerKey.get(ownerKey)?.has(streamUuid) ?? false;
}

function bumpStreamBindingRevisions(
  state: Pick<MessengerStoreState, "streamBindingRevisionByStreamId">,
  streamUuids: Iterable<MessengerUuid>,
): Record<MessengerUuid, number> {
  const next = { ...state.streamBindingRevisionByStreamId };
  for (const streamUuid of new Set(streamUuids)) next[streamUuid] = (next[streamUuid] ?? 0) + 1;
  return next;
}

function withoutRemovedStreamProjections(
  ownerKey: string,
  payload: MessengerBootstrapPayload,
): MessengerBootstrapPayload {
  const removedStreamUuids = removedStreamUuidsByOwnerKey.get(ownerKey);
  if (removedStreamUuids == null || removedStreamUuids.size === 0) return payload;
  return {
    streams: payload.streams.filter((stream) => !removedStreamUuids.has(stream.uuid)),
    streamBindings: payload.streamBindings.filter(
      (binding) => !removedStreamUuids.has(binding.streamUuid),
    ),
    topics: payload.topics.filter((topic) => !removedStreamUuids.has(topic.streamUuid)),
    conversations: payload.conversations.filter(
      (conversation) => !removedStreamUuids.has(conversation.streamUuid),
    ),
    folders: payload.folders.map((folder) =>
      removeDeletedStreamItemsFromFolder(folder, removedStreamUuids),
    ),
  };
}

function createInitialState(): Omit<
  MessengerStoreState,
  | "startBootstrap"
  | "finishBootstrapSilently"
  | "replaceBootstrapState"
  | "replaceFolderSnapshots"
  | "upsertStream"
  | "removeStream"
  | "upsertStreamBindings"
  | "replaceStreamBindingsForStream"
  | "markStreamBindingsLoaded"
  | "removeStreamBinding"
  | "upsertTopic"
  | "removeTopic"
  | "applyMessagePointer"
  | "applyMessagePointers"
  | "clearMessagePointer"
  | "applyFolderSnapshot"
  | "removeFolder"
  | "upsertFolderItem"
  | "removeFolderItem"
  | "setRealtimeInitialSyncReady"
  | "setRealtimeCursor"
  | "markRealtimeEventSkipped"
  | "setBootstrapError"
  | "clear"
> {
  return {
    streamBindingRevisionByStreamId: {},
    ownerKey: null,
    isLoading: false,
    error: null,
    lastLoadedAt: null,
    foldersConfirmed: false,
    bootstrapRequestVersion: 0,
    realtimeReadyOwnerKey: null,
    realtimeReadyRuntimeGeneration: null,
    ...createEmptyMessengerData(),
  };
}

function nextBootstrapRequestVersion(): number {
  lastBootstrapRequestVersion += 1;
  return lastBootstrapRequestVersion;
}

function appendUniqueId<TId extends string>(ids: TId[], id: TId): TId[] {
  return ids.includes(id) ? ids : [...ids, id];
}

function removeId<TId extends string>(ids: TId[], id: TId): TId[] {
  return ids.filter((item) => item !== id);
}

function projectStreamUnreadIntoFolders(
  foldersById: Readonly<Record<MessengerUuid, MessengerFolder>>,
  stream: Pick<
    MessengerStream,
    "uuid" | "unreadCount" | "activeUnreadCount" | "passiveUnreadCount"
  >,
): Record<MessengerUuid, MessengerFolder> {
  let nextFoldersById: Record<MessengerUuid, MessengerFolder> | null = null;
  const activeUnreadCount = stream.activeUnreadCount ?? stream.unreadCount;
  const passiveUnreadCount = stream.passiveUnreadCount ?? 0;

  for (const [folderUuid, folder] of Object.entries(foldersById)) {
    let nextItems: MessengerFolderItem[] | null = null;
    let unreadDelta = 0;

    for (const [index, item] of folder.items.entries()) {
      if (item.streamUuid !== stream.uuid) continue;
      if (
        item.unreadCount === stream.unreadCount &&
        (item.activeUnreadCount ?? item.unreadCount) === activeUnreadCount &&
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
      unreadDelta += activeUnreadCount - (item.activeUnreadCount ?? item.unreadCount);
    }

    if (nextItems == null) continue;
    nextFoldersById ??= { ...foldersById };
    nextFoldersById[folderUuid] = {
      ...folder,
      unreadCount: Math.max(0, folder.unreadCount + unreadDelta),
      items: nextItems,
    };
  }

  return nextFoldersById ?? foldersById;
}

function compareIsoDateStrings(a: string | null | undefined, b: string | null | undefined): number {
  if (a == null && b == null) return 0;
  if (a == null) return -1;
  if (b == null) return 1;
  return a.localeCompare(b);
}

function isMessageFreshForContainer(
  message: MessengerMessage,
  currentLastMessageUuid: MessengerUuid | null | undefined,
  messagesById: Readonly<Record<MessengerUuid, MessengerMessage>>,
): boolean {
  if (currentLastMessageUuid == null) return true;
  if (currentLastMessageUuid === message.uuid) return false;
  const currentLastMessage = messagesById[currentLastMessageUuid];
  // A known UUID without a local body cannot establish message chronology.
  return (
    currentLastMessage != null &&
    compareMessengerMessageOrder(
      { createdAt: message.createdAt, messageUuid: message.uuid },
      { createdAt: currentLastMessage.createdAt, messageUuid: currentLastMessage.uuid },
    ) > 0
  );
}

function applyMessageFreshness(
  state: MessengerFreshnessState,
  message: MessengerMessage,
  messagesById: Readonly<Record<MessengerUuid, MessengerMessage>>,
  copyMaps = true,
): MessengerFreshnessState {
  let nextStreamsById = state.streamsById;
  let nextTopicsById = state.topicsById;
  let nextConversationsById = state.conversationsById;

  const stream = state.streamsById[message.streamUuid];
  if (stream != null && isMessageFreshForContainer(message, stream.lastMessageUuid, messagesById)) {
    if (copyMaps) nextStreamsById = { ...nextStreamsById };
    nextStreamsById[stream.uuid] = {
      ...stream,
      lastMessageUuid: message.uuid,
      updatedAt:
        compareIsoDateStrings(message.createdAt, stream.updatedAt) > 0
          ? message.createdAt
          : stream.updatedAt,
    };
  }

  const topic = state.topicsById[message.topicUuid];
  if (topic != null && isMessageFreshForContainer(message, topic.lastMessageUuid, messagesById)) {
    if (copyMaps) nextTopicsById = { ...nextTopicsById };
    nextTopicsById[topic.uuid] = {
      ...topic,
      lastMessageUuid: message.uuid,
      updatedAt:
        compareIsoDateStrings(message.createdAt, topic.updatedAt) > 0
          ? message.createdAt
          : topic.updatedAt,
    };
  }

  const streamConversationId = conversationIdForStream(message.streamUuid);
  const streamConversation = state.conversationsById[streamConversationId];
  if (
    streamConversation != null &&
    isMessageFreshForContainer(message, streamConversation.lastMessageUuid, messagesById)
  ) {
    if (copyMaps) nextConversationsById = { ...nextConversationsById };
    nextConversationsById[streamConversationId] = {
      ...streamConversation,
      lastMessageUuid: message.uuid,
    };
  }

  const topicConversation = state.conversationsById[message.conversationId];
  if (
    topicConversation != null &&
    isMessageFreshForContainer(message, topicConversation.lastMessageUuid, messagesById)
  ) {
    if (copyMaps) nextConversationsById = { ...nextConversationsById };
    nextConversationsById[message.conversationId] = {
      ...topicConversation,
      lastMessageUuid: message.uuid,
    };
  }

  if (
    nextStreamsById === state.streamsById &&
    nextTopicsById === state.topicsById &&
    nextConversationsById === state.conversationsById
  )
    return state;
  return {
    streamsById: nextStreamsById,
    topicsById: nextTopicsById,
    conversationsById: nextConversationsById,
  };
}

function clearDeletedMessageFreshness(
  state: Pick<MessengerDomainData, "streamsById" | "topicsById" | "conversationsById">,
  message: MessengerDeletedMessage,
): Pick<MessengerDomainData, "streamsById" | "topicsById" | "conversationsById"> {
  let nextStreamsById = state.streamsById;
  let nextTopicsById = state.topicsById;
  let nextConversationsById = state.conversationsById;

  const stream = state.streamsById[message.streamUuid];
  if (stream?.lastMessageUuid === message.uuid) {
    nextStreamsById = {
      ...nextStreamsById,
      [stream.uuid]: {
        ...stream,
        lastMessageUuid: null,
      },
    };
  }

  const topic = state.topicsById[message.topicUuid];
  if (topic?.lastMessageUuid === message.uuid) {
    nextTopicsById = {
      ...nextTopicsById,
      [topic.uuid]: {
        ...topic,
        lastMessageUuid: null,
      },
    };
  }

  const streamConversationId = conversationIdForStream(message.streamUuid);
  const streamConversation = state.conversationsById[streamConversationId];
  if (streamConversation?.lastMessageUuid === message.uuid) {
    nextConversationsById = {
      ...nextConversationsById,
      [streamConversationId]: {
        ...streamConversation,
        lastMessageUuid: null,
      },
    };
  }

  const topicConversationId = conversationIdForTopic(message.streamUuid, message.topicUuid);
  const topicConversation = state.conversationsById[topicConversationId];
  if (topicConversation?.lastMessageUuid === message.uuid) {
    nextConversationsById = {
      ...nextConversationsById,
      [topicConversationId]: {
        ...topicConversation,
        lastMessageUuid: null,
      },
    };
  }

  return {
    streamsById: nextStreamsById,
    topicsById: nextTopicsById,
    conversationsById: nextConversationsById,
  };
}

function rebuildFolderWithItems(
  folder: MessengerFolder,
  items: MessengerFolderItem[],
  options?: { preserveUnreadCount?: boolean },
): MessengerFolder {
  return {
    ...folder,
    items,
    // For realtime folder_item.deleted, the backend does not send a new folder counter.
    // Keep the Folder DTO as source of truth until the next folder.updated snapshot.
    unreadCount:
      options?.preserveUnreadCount === true
        ? folder.unreadCount
        : items.reduce((total, item) => total + (item.activeUnreadCount ?? item.unreadCount), 0),
  };
}

function removeDeletedStreamItemsFromFolder(
  folder: MessengerFolder,
  removedStreamUuids: Pick<ReadonlySet<MessengerUuid>, "has" | "size"> | undefined,
): MessengerFolder {
  if (removedStreamUuids == null || removedStreamUuids.size === 0) return folder;
  const items = folder.items.filter((item) => !removedStreamUuids.has(item.streamUuid));
  return items.length === folder.items.length ? folder : rebuildFolderWithItems(folder, items);
}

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

// Topic conversations inherit stream-level audience and archive context.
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

function upsertConversation(
  state: Pick<MessengerDomainData, "conversationsById" | "conversationIds">,
  conversation: MessengerConversation,
): Pick<MessengerDomainData, "conversationsById" | "conversationIds"> {
  return {
    conversationsById: {
      ...state.conversationsById,
      [conversation.id]: conversation,
    },
    conversationIds: appendUniqueId(state.conversationIds, conversation.id),
  };
}

type MessengerStreamBindingsUpsertState = Pick<
  MessengerDomainData,
  | "streamBindingsById"
  | "streamBindingIds"
  | "streamBindingIdsByStreamId"
  | "streamsById"
  | "topicIds"
  | "topicsById"
  | "conversationsById"
  | "conversationIds"
>;

function applyStreamBindingUpserts(
  state: MessengerStreamBindingsUpsertState,
  bindings: MessengerStreamBinding[],
): Pick<
  MessengerDomainData,
  | "streamBindingsById"
  | "streamBindingIds"
  | "streamBindingIdsByStreamId"
  | "conversationsById"
  | "conversationIds"
> {
  const nextStreamBindingsById = { ...state.streamBindingsById };
  let nextStreamBindingIds = state.streamBindingIds;
  const nextStreamBindingIdsByStreamId = { ...state.streamBindingIdsByStreamId };
  let nextConversationsById = state.conversationsById;
  let nextConversationIds = state.conversationIds;

  for (const binding of bindings) {
    const previous = nextStreamBindingsById[binding.uuid];
    if (previous != null && previous.streamUuid !== binding.streamUuid) {
      nextStreamBindingIdsByStreamId[previous.streamUuid] = removeId(
        nextStreamBindingIdsByStreamId[previous.streamUuid] ?? EMPTY_IDS,
        binding.uuid,
      );
    }

    nextStreamBindingsById[binding.uuid] = binding;
    nextStreamBindingIds = appendUniqueId(nextStreamBindingIds, binding.uuid);
    nextStreamBindingIdsByStreamId[binding.streamUuid] = appendUniqueId(
      nextStreamBindingIdsByStreamId[binding.streamUuid] ?? EMPTY_IDS,
      binding.uuid,
    );

    const stream = state.streamsById[binding.streamUuid];
    if (stream == null) continue;

    // stream_binding shows that the current user can see the stream.
    // The binding event must revive the chat surface even if the stream snapshot was already in store.
    let conversationState = upsertConversation(
      {
        conversationsById: nextConversationsById,
        conversationIds: nextConversationIds,
      },
      conversationFromStream(stream),
    );
    for (const topicId of state.topicIds) {
      const topic = state.topicsById[topicId];
      if (topic?.streamUuid !== stream.uuid) continue;
      conversationState = upsertConversation(
        conversationState,
        conversationFromTopic(topic, stream),
      );
    }
    nextConversationsById = conversationState.conversationsById;
    nextConversationIds = conversationState.conversationIds;
  }

  return {
    streamBindingsById: nextStreamBindingsById,
    streamBindingIds: nextStreamBindingIds,
    streamBindingIdsByStreamId: nextStreamBindingIdsByStreamId,
    conversationsById: nextConversationsById,
    conversationIds: nextConversationIds,
  };
}

// Bootstrap builds indexes once, then realtime actions update them incrementally.
function buildMessengerDomainData(payload: MessengerBootstrapPayload): MessengerDomainData {
  const streamsById: Record<MessengerUuid, MessengerStream> = {};
  const streamIds: MessengerUuid[] = [];
  const streamBindingsById: Record<MessengerUuid, MessengerStreamBinding> = {};
  const streamBindingIds: MessengerUuid[] = [];
  const streamBindingIdsByStreamId: Record<MessengerUuid, MessengerUuid[]> = {};
  const topicsById: Record<MessengerUuid, MessengerTopic> = {};
  const topicIds: MessengerUuid[] = [];
  const conversationsById: Record<MessengerConversationId, MessengerConversation> = {};
  const conversationIds: MessengerConversationId[] = [];
  const foldersById: Record<MessengerUuid, MessengerFolder> = {};
  const folderIds: MessengerUuid[] = [];

  for (const stream of payload.streams) {
    streamsById[stream.uuid] = stream;
    streamIds.push(stream.uuid);
  }

  for (const binding of payload.streamBindings) {
    streamBindingsById[binding.uuid] = binding;
    streamBindingIds.push(binding.uuid);
    streamBindingIdsByStreamId[binding.streamUuid] = appendUniqueId(
      streamBindingIdsByStreamId[binding.streamUuid] ?? EMPTY_IDS,
      binding.uuid,
    );
  }

  for (const topic of payload.topics) {
    topicsById[topic.uuid] = topic;
    topicIds.push(topic.uuid);
  }

  for (const conversation of payload.conversations) {
    conversationsById[conversation.id] = conversation;
    conversationIds.push(conversation.id);
  }

  for (const folder of payload.folders) {
    foldersById[folder.uuid] = normalizeMessengerFolderSystemType(folder);
    folderIds.push(folder.uuid);
  }

  return {
    streamsById,
    streamIds,
    streamBindingsById,
    streamBindingIds,
    streamBindingIdsByStreamId,
    streamBindingsLoadedByStreamId: {},
    topicsById,
    topicIds,
    conversationsById,
    conversationIds,
    foldersById,
    folderIds,
    lastEpochVersion: null,
    skippedRealtimeEvents: EMPTY_SKIPPED_REALTIME_EVENTS,
  };
}

const messengerStores = createWorkspaceSessionStore((ownerKey) =>
  createStore<MessengerStoreState>((set) => ({
    ...createInitialState(),
    ownerKey,
    isLoading: ownerKey != null,

    startBootstrap(ownerKey) {
      const bootstrapRequestVersion = nextBootstrapRequestVersion();
      logStoreAction("messenger", "startBootstrap", { ownerKey, bootstrapRequestVersion });
      set((state) => {
        if (state.ownerKey === ownerKey) {
          return {
            isLoading: true,
            foldersConfirmed: false,
            error: null,
            bootstrapRequestVersion,
          };
        }

        return {
          ...createEmptyMessengerData(),
          streamBindingRevisionByStreamId: {},
          ownerKey,
          isLoading: true,
          error: null,
          lastLoadedAt: null,
          foldersConfirmed: false,
          bootstrapRequestVersion,
          realtimeReadyOwnerKey:
            state.realtimeReadyOwnerKey === ownerKey ? state.realtimeReadyOwnerKey : null,
          realtimeReadyRuntimeGeneration:
            state.realtimeReadyOwnerKey === ownerKey ? state.realtimeReadyRuntimeGeneration : null,
        };
      });
      return bootstrapRequestVersion;
    },

    finishBootstrapSilently(ownerKey) {
      logStoreAction("messenger", "finishBootstrapSilently", { ownerKey });
      set((state) => {
        if (state.ownerKey !== ownerKey) return state;

        return {
          isLoading: false,
          error: null,
        };
      });
    },

    replaceBootstrapState(ownerKey, payload) {
      logStoreAction("messenger", "replaceBootstrapState", {
        ownerKey,
        streams: payload.streams.length,
        streamBindings: payload.streamBindings.length,
        topics: payload.topics.length,
        conversations: payload.conversations.length,
        folders: payload.folders.length,
      });
      set((state) => {
        if (state.ownerKey !== ownerKey) return state;
        const safePayload = withoutRemovedStreamProjections(ownerKey, payload);
        const nextDomainData = buildMessengerDomainData(safePayload);
        const streamBindingsState =
          safePayload.streamBindings.length > 0
            ? {
                streamBindingsById: nextDomainData.streamBindingsById,
                streamBindingIds: nextDomainData.streamBindingIds,
                streamBindingIdsByStreamId: nextDomainData.streamBindingIdsByStreamId,
                streamBindingsLoadedByStreamId: {},
              }
            : {
                streamBindingsById: state.streamBindingsById,
                streamBindingIds: state.streamBindingIds,
                streamBindingIdsByStreamId: state.streamBindingIdsByStreamId,
                streamBindingsLoadedByStreamId: state.streamBindingsLoadedByStreamId,
              };

        return {
          ...nextDomainData,
          ...streamBindingsState,
          streamBindingRevisionByStreamId: bumpStreamBindingRevisions(state, [
            ...state.streamIds,
            ...Object.keys(state.streamBindingRevisionByStreamId),
            ...Object.keys(state.streamBindingIdsByStreamId),
            ...safePayload.streams.map((stream) => stream.uuid),
            ...safePayload.streamBindings.map((binding) => binding.streamUuid),
          ]),
          ownerKey,
          isLoading: false,
          error: null,
          lastLoadedAt: Date.now(),
          // Bootstrap can publish partial cache or preserved folders before the API responds.
          foldersConfirmed: false,
        };
      });
    },

    replaceFolderSnapshots(ownerKey, folders) {
      logStoreAction("messenger", "replaceFolderSnapshots", {
        ownerKey,
        folders: folders.length,
      });
      set((state) => {
        if (state.ownerKey !== ownerKey) return state;

        const removedStreamUuids = removedStreamUuidsByOwnerKey.get(ownerKey);
        const foldersById: Record<MessengerUuid, MessengerFolder> = {};
        const folderIds: MessengerUuid[] = [];
        for (const folder of folders) {
          const normalizedFolder = normalizeMessengerFolderSystemType(folder);
          foldersById[folder.uuid] = removeDeletedStreamItemsFromFolder(
            normalizedFolder,
            removedStreamUuids,
          );
          folderIds.push(folder.uuid);
        }

        return {
          foldersById,
          folderIds,
          foldersConfirmed: true,
        };
      });
    },

    upsertStream(ownerKey, stream) {
      logStoreAction("messenger", "upsertStream", { ownerKey, streamUuid: stream.uuid });
      set((state) => {
        if (state.ownerKey !== ownerKey) return state;
        if (removedStreamsForOwner(ownerKey).has(stream.uuid)) return state;

        let conversationState = upsertConversation(state, conversationFromStream(stream));
        for (const topicId of state.topicIds) {
          const topic = state.topicsById[topicId];
          if (topic?.streamUuid !== stream.uuid) continue;
          conversationState = upsertConversation(
            conversationState,
            conversationFromTopic(topic, stream),
          );
        }

        return {
          streamsById: {
            ...state.streamsById,
            [stream.uuid]: stream,
          },
          streamIds: appendUniqueId(state.streamIds, stream.uuid),
          streamBindingRevisionByStreamId:
            state.streamsById[stream.uuid]?.ownerUuid !== stream.ownerUuid ||
            state.streamsById[stream.uuid]?.role !== stream.role
              ? bumpStreamBindingRevisions(state, [stream.uuid])
              : state.streamBindingRevisionByStreamId,
          foldersById: projectStreamUnreadIntoFolders(state.foldersById, stream),
          ...conversationState,
        };
      });
    },

    removeStream(ownerKey, stream) {
      logStoreAction("messenger", "removeStream", { ownerKey, streamUuid: stream.uuid });
      set((state) => {
        if (state.ownerKey !== ownerKey) return state;
        markMessengerStreamRemoved(ownerKey, stream.uuid);

        const nextStreamsById = { ...state.streamsById };
        delete nextStreamsById[stream.uuid];

        const removedTopicIds = state.topicIds.filter(
          (topicId) => state.topicsById[topicId]?.streamUuid === stream.uuid,
        );
        const nextTopicsById = { ...state.topicsById };
        for (const topicId of removedTopicIds) {
          delete nextTopicsById[topicId];
        }

        const removedConversationIds = [
          conversationIdForStream(stream.uuid),
          ...removedTopicIds.map((topicId) => conversationIdForTopic(stream.uuid, topicId)),
        ];
        const nextConversationsById = { ...state.conversationsById };
        for (const conversationId of removedConversationIds) {
          delete nextConversationsById[conversationId];
        }

        const removedBindingIds = state.streamBindingIdsByStreamId[stream.uuid] ?? EMPTY_IDS;
        const nextStreamBindingsById = { ...state.streamBindingsById };
        for (const bindingId of removedBindingIds) {
          delete nextStreamBindingsById[bindingId];
        }
        const nextStreamBindingIdsByStreamId = { ...state.streamBindingIdsByStreamId };
        delete nextStreamBindingIdsByStreamId[stream.uuid];
        const nextStreamBindingsLoadedByStreamId = { ...state.streamBindingsLoadedByStreamId };
        delete nextStreamBindingsLoadedByStreamId[stream.uuid];
        let nextFoldersById = state.foldersById;
        for (const folderId of state.folderIds) {
          const folder = state.foldersById[folderId];
          if (folder == null) continue;
          const nextItems = folder.items.filter((item) => item.streamUuid !== stream.uuid);
          if (nextItems.length === folder.items.length) continue;
          if (nextFoldersById === state.foldersById) {
            nextFoldersById = { ...state.foldersById };
          }
          nextFoldersById[folderId] = rebuildFolderWithItems(folder, nextItems);
        }
        return {
          streamsById: nextStreamsById,
          streamIds: removeId(state.streamIds, stream.uuid),
          streamBindingRevisionByStreamId: bumpStreamBindingRevisions(state, [stream.uuid]),
          topicsById: nextTopicsById,
          topicIds: state.topicIds.filter((topicId) => !removedTopicIds.includes(topicId)),
          conversationsById: nextConversationsById,
          conversationIds: state.conversationIds.filter(
            (conversationId) => !removedConversationIds.includes(conversationId),
          ),
          streamBindingsById: nextStreamBindingsById,
          streamBindingIds: state.streamBindingIds.filter(
            (bindingId) => !removedBindingIds.includes(bindingId),
          ),
          streamBindingIdsByStreamId: nextStreamBindingIdsByStreamId,
          streamBindingsLoadedByStreamId: nextStreamBindingsLoadedByStreamId,
          foldersById: nextFoldersById,
        };
      });
    },

    upsertStreamBindings(ownerKey, bindings) {
      logStoreAction("messenger", "upsertStreamBindings", { ownerKey, bindings: bindings.length });
      set((state) => {
        if (state.ownerKey !== ownerKey) return state;

        const removedStreamUuids = removedStreamUuidsByOwnerKey.get(ownerKey);
        const activeBindings =
          removedStreamUuids == null
            ? bindings
            : bindings.filter((binding) => !removedStreamUuids.has(binding.streamUuid));
        return {
          ...applyStreamBindingUpserts(state, activeBindings),
          streamBindingRevisionByStreamId: bumpStreamBindingRevisions(
            state,
            activeBindings.flatMap((binding) => {
              const previousStreamUuid = state.streamBindingsById[binding.uuid]?.streamUuid;
              return previousStreamUuid
                ? [previousStreamUuid, binding.streamUuid]
                : [binding.streamUuid];
            }),
          ),
        };
      });
    },

    replaceStreamBindingsForStream(ownerKey, streamUuid, bindings) {
      logStoreAction("messenger", "replaceStreamBindingsForStream", {
        ownerKey,
        streamUuid,
        bindings: bindings.length,
      });
      set((state) => {
        if (state.ownerKey !== ownerKey) return state;
        if (removedStreamsForOwner(ownerKey).has(streamUuid)) return state;

        // Realtime-события добавляют bindings через upsert, а backend full load
        // приходит как снимок stream-а. Здесь удаляем только устаревшие bindings
        // этого streamUuid и не трогаем участников других каналов.
        const snapshotBindingIds = new Set(bindings.map((binding) => binding.uuid));
        const previousBindingIds = state.streamBindingIdsByStreamId[streamUuid] ?? EMPTY_IDS;
        const removedBindingIds = previousBindingIds.filter(
          (bindingId) => !snapshotBindingIds.has(bindingId),
        );
        const nextStreamBindingsById = { ...state.streamBindingsById };
        for (const bindingId of removedBindingIds) {
          delete nextStreamBindingsById[bindingId];
        }

        const nextState = applyStreamBindingUpserts(
          {
            ...state,
            streamBindingsById: nextStreamBindingsById,
            streamBindingIds: state.streamBindingIds.filter(
              (bindingId) => !removedBindingIds.includes(bindingId),
            ),
            streamBindingIdsByStreamId: {
              ...state.streamBindingIdsByStreamId,
              [streamUuid]: previousBindingIds.filter((bindingId) =>
                snapshotBindingIds.has(bindingId),
              ),
            },
          },
          bindings,
        );

        return {
          ...nextState,
          streamBindingRevisionByStreamId: bumpStreamBindingRevisions(state, [streamUuid]),
          streamBindingsLoadedByStreamId: {
            ...state.streamBindingsLoadedByStreamId,
            [streamUuid]: true,
          },
        };
      });
    },

    markStreamBindingsLoaded(ownerKey, streamUuid) {
      logStoreAction("messenger", "markStreamBindingsLoaded", { ownerKey, streamUuid });
      set((state) => {
        if (state.ownerKey !== ownerKey) return state;
        if (removedStreamsForOwner(ownerKey).has(streamUuid)) return state;
        if (state.streamBindingsLoadedByStreamId[streamUuid] === true) return state;

        return {
          streamBindingsLoadedByStreamId: {
            ...state.streamBindingsLoadedByStreamId,
            [streamUuid]: true,
          },
        };
      });
    },

    removeStreamBinding(ownerKey, binding) {
      logStoreAction("messenger", "removeStreamBinding", {
        ownerKey,
        bindingUuid: binding.uuid,
        streamUuid: binding.streamUuid,
      });
      set((state) => {
        if (state.ownerKey !== ownerKey) return state;

        // После DELETE backend не рассылает всем участникам отдельное
        // stream_bindings.deleted событие, поэтому инициатор чистит свой локальный
        // список сразу после успешного ответа API.
        const previous = state.streamBindingsById[binding.uuid];
        const streamUuid = previous?.streamUuid ?? binding.streamUuid;
        const streamBindingIds = state.streamBindingIdsByStreamId[streamUuid] ?? EMPTY_IDS;
        if (previous == null && !streamBindingIds.includes(binding.uuid))
          return {
            streamBindingRevisionByStreamId: bumpStreamBindingRevisions(state, [streamUuid]),
          };

        const nextStreamBindingsById = { ...state.streamBindingsById };
        delete nextStreamBindingsById[binding.uuid];

        return {
          streamBindingsById: nextStreamBindingsById,
          streamBindingRevisionByStreamId: bumpStreamBindingRevisions(state, [streamUuid]),
          streamBindingIds: removeId(state.streamBindingIds, binding.uuid),
          streamBindingIdsByStreamId: {
            ...state.streamBindingIdsByStreamId,
            [streamUuid]: removeId(streamBindingIds, binding.uuid),
          },
        };
      });
    },

    upsertTopic(ownerKey, topic) {
      logStoreAction("messenger", "upsertTopic", { ownerKey, topicUuid: topic.uuid });
      set((state) => {
        if (state.ownerKey !== ownerKey) return state;
        if (removedStreamsForOwner(ownerKey).has(topic.streamUuid)) return state;

        const previous = state.topicsById[topic.uuid];
        let nextConversationsById = state.conversationsById;
        let nextConversationIds = state.conversationIds;

        if (previous != null && previous.streamUuid !== topic.streamUuid) {
          const previousConversationId = conversationIdForTopic(previous.streamUuid, topic.uuid);
          nextConversationsById = { ...nextConversationsById };
          delete nextConversationsById[previousConversationId];
          nextConversationIds = removeId(nextConversationIds, previousConversationId);
        }

        const stream = state.streamsById[topic.streamUuid];
        if (stream != null) {
          const conversationState = upsertConversation(
            {
              conversationsById: nextConversationsById,
              conversationIds: nextConversationIds,
            },
            conversationFromTopic(topic, stream),
          );
          nextConversationsById = conversationState.conversationsById;
          nextConversationIds = conversationState.conversationIds;
        }

        return {
          topicsById: {
            ...state.topicsById,
            [topic.uuid]: topic,
          },
          topicIds: appendUniqueId(state.topicIds, topic.uuid),
          conversationsById: nextConversationsById,
          conversationIds: nextConversationIds,
        };
      });
    },

    removeTopic(ownerKey, topic) {
      logStoreAction("messenger", "removeTopic", { ownerKey, topicUuid: topic.uuid });
      set((state) => {
        if (state.ownerKey !== ownerKey) return state;

        const nextTopicsById = { ...state.topicsById };
        delete nextTopicsById[topic.uuid];
        const conversationId = conversationIdForTopic(topic.streamUuid, topic.uuid);
        const nextConversationsById = { ...state.conversationsById };
        delete nextConversationsById[conversationId];
        return {
          topicsById: nextTopicsById,
          topicIds: removeId(state.topicIds, topic.uuid),
          conversationsById: nextConversationsById,
          conversationIds: removeId(state.conversationIds, conversationId),
        };
      });
    },

    applyMessagePointer(ownerKey, message, messagesById) {
      logStoreAction("messenger", "applyMessagePointer", { ownerKey, messageUuid: message.uuid });
      set((state) => {
        if (state.ownerKey !== ownerKey) return state;
        if (removedStreamsForOwner(ownerKey).has(message.streamUuid)) return state;
        return applyMessageFreshness(state, message, messagesById);
      });
    },

    applyMessagePointers(ownerKey, messages, messagesById) {
      set((state) => {
        if (state.ownerKey !== ownerKey) return state;
        let freshness: MessengerFreshnessState = {
          streamsById: { ...state.streamsById },
          topicsById: { ...state.topicsById },
          conversationsById: { ...state.conversationsById },
        };
        for (const message of messages) {
          if (removedStreamsForOwner(ownerKey).has(message.streamUuid)) continue;
          freshness = applyMessageFreshness(freshness, message, messagesById, false);
        }
        return freshness;
      });
    },

    clearMessagePointer(ownerKey, message) {
      logStoreAction("messenger", "clearMessagePointer", { ownerKey, messageUuid: message.uuid });
      set((state) => {
        if (state.ownerKey !== ownerKey) return state;
        return clearDeletedMessageFreshness(state, message);
      });
    },

    applyFolderSnapshot(ownerKey, folder) {
      logStoreAction("messenger", "applyFolderSnapshot", { ownerKey, folderUuid: folder.uuid });
      set((state) => {
        if (state.ownerKey !== ownerKey) return state;
        const removedStreamUuids = removedStreamUuidsByOwnerKey.get(ownerKey);
        const normalizedFolder = normalizeMessengerFolderSystemType(folder);
        const safeFolder = removeDeletedStreamItemsFromFolder(normalizedFolder, removedStreamUuids);

        return {
          foldersById: {
            ...state.foldersById,
            [folder.uuid]: safeFolder,
          },
          folderIds: appendUniqueId(state.folderIds, folder.uuid),
        };
      });
    },

    removeFolder(ownerKey, folder) {
      logStoreAction("messenger", "removeFolder", { ownerKey, folderUuid: folder.uuid });
      set((state) => {
        if (state.ownerKey !== ownerKey) return state;

        const nextFoldersById = { ...state.foldersById };
        delete nextFoldersById[folder.uuid];

        return {
          foldersById: nextFoldersById,
          folderIds: removeId(state.folderIds, folder.uuid),
        };
      });
    },

    upsertFolderItem(ownerKey, folderItem) {
      logStoreAction("messenger", "upsertFolderItem", {
        ownerKey,
        folderItemUuid: folderItem.uuid,
        folderUuid: folderItem.folderUuid,
      });
      set((state) => {
        if (state.ownerKey !== ownerKey) return state;
        if (removedStreamsForOwner(ownerKey).has(folderItem.streamUuid)) return state;
        if (state.foldersById[folderItem.folderUuid] == null) return state;

        const nextFoldersById = { ...state.foldersById };
        let didChange = false;

        for (const folderId of state.folderIds) {
          const folder = state.foldersById[folderId];
          if (folder == null) continue;

          if (folder.uuid === folderItem.folderUuid) {
            const existingIndex = folder.items.findIndex((item) => item.uuid === folderItem.uuid);
            const nextItems =
              existingIndex === -1
                ? [...folder.items, folderItem]
                : folder.items.map((item) => (item.uuid === folderItem.uuid ? folderItem : item));

            nextFoldersById[folderId] = rebuildFolderWithItems(folder, nextItems);
            didChange = true;
            continue;
          }

          const nextItems = folder.items.filter((item) => item.uuid !== folderItem.uuid);
          if (nextItems.length === folder.items.length) continue;

          nextFoldersById[folderId] = rebuildFolderWithItems(folder, nextItems);
          didChange = true;
        }

        return didChange ? { foldersById: nextFoldersById } : state;
      });
    },

    removeFolderItem(ownerKey, folderItem, options) {
      logStoreAction("messenger", "removeFolderItem", {
        ownerKey,
        folderItemUuid: folderItem.uuid,
      });
      set((state) => {
        if (state.ownerKey !== ownerKey) return state;

        const nextFoldersById = { ...state.foldersById };
        let didChange = false;
        for (const folderId of state.folderIds) {
          const folder = state.foldersById[folderId];
          if (folder == null) continue;

          const nextItems = folder.items.filter((item) => item.uuid !== folderItem.uuid);
          if (nextItems.length === folder.items.length) continue;

          nextFoldersById[folderId] = rebuildFolderWithItems(folder, nextItems, {
            preserveUnreadCount: options?.preserveFolderUnreadCount,
          });
          didChange = true;
        }

        return didChange ? { foldersById: nextFoldersById } : state;
      });
    },

    setRealtimeInitialSyncReady(ownerKey, runtimeGeneration, ready, transportMode) {
      logStoreAction("messenger", "setRealtimeInitialSyncReady", {
        ownerKey,
        runtimeGeneration,
        ready,
      });
      set((state) => {
        if (ready) {
          // Failed catch-up unblocks history but cannot confirm a missing folder.
          const foldersConfirmed =
            state.foldersConfirmed ||
            (transportMode === "connected" && state.ownerKey === ownerKey && !state.isLoading);
          if (
            state.foldersConfirmed === foldersConfirmed &&
            state.realtimeReadyOwnerKey === ownerKey &&
            state.realtimeReadyRuntimeGeneration === runtimeGeneration
          ) {
            return state;
          }
          return {
            foldersConfirmed,
            realtimeReadyOwnerKey: ownerKey,
            realtimeReadyRuntimeGeneration: runtimeGeneration,
          };
        }
        if (state.realtimeReadyOwnerKey !== ownerKey) return state;
        return {
          realtimeReadyOwnerKey: null,
          realtimeReadyRuntimeGeneration: null,
        };
      });
    },

    setRealtimeCursor(ownerKey, epochVersion) {
      logStoreAction("messenger", "setRealtimeCursor", { ownerKey, epochVersion });
      set((state) => {
        if (state.ownerKey !== ownerKey) return state;
        if (state.lastEpochVersion != null && state.lastEpochVersion >= epochVersion) return state;

        return {
          lastEpochVersion: epochVersion,
        };
      });
    },

    markRealtimeEventSkipped(ownerKey, epochVersion, reason) {
      logStoreAction("messenger", "markRealtimeEventSkipped", { ownerKey, epochVersion, reason });
      set((state) => {
        if (state.ownerKey !== ownerKey) return state;

        const lastEpochVersion =
          state.lastEpochVersion == null
            ? epochVersion
            : Math.max(state.lastEpochVersion, epochVersion);

        return {
          lastEpochVersion,
          skippedRealtimeEvents: [
            ...state.skippedRealtimeEvents,
            {
              epochVersion,
              reason,
            },
          ],
        };
      });
    },

    setBootstrapError(ownerKey, error) {
      logStoreAction("messenger", "setBootstrapError", { ownerKey, error });
      set((state) => {
        if (state.ownerKey !== ownerKey) return state;

        return {
          isLoading: false,
          error,
        };
      });
    },

    clear(options) {
      logStoreAction("messenger", "clear", {});
      set((state) => {
        if (state.ownerKey != null) {
          if (options?.preserveRemovedStreams !== true)
            removedStreamUuidsByOwnerKey.delete(state.ownerKey);
          clearMessengerReadBoundariesForOwner(state.ownerKey);
        }
        return {
          ...createInitialState(),
          bootstrapRequestVersion: nextBootstrapRequestVersion(),
        };
      });
    },
  })),
);

export const useMessengerStore = messengerStores.useSelected; // Current screen and legacy tooling.
export const getSelectedMessengerStore = messengerStores.getSelected; // Capture the current view's store.
export const getMessengerStoreForOwner = messengerStores.getForOwner; // Fixed owner for model work.
export const reconcileMessengerStores = messengerStores.reconcile;

export function applyDeletedMessagePointerRepair(
  ownerKey: string,
  message: MessengerDeletedMessage,
  targets: MessengerDeletedMessagePointerTargets,
  replacements: MessengerDeletedMessagePointerReplacements,
): void {
  logStoreAction("messenger", "applyDeletedMessagePointerRepair", {
    ownerKey,
    messageUuid: message.uuid,
  });
  const store = getMessengerStoreForOwner(ownerKey);
  store?.setState((state) => {
    if (state.ownerKey !== ownerKey) return state;
    if (removedStreamsForOwner(ownerKey).has(message.streamUuid)) return state;

    const streamReplacement =
      replacements.stream?.streamUuid === message.streamUuid ? replacements.stream : null;
    const topicReplacement =
      replacements.topic?.streamUuid === message.streamUuid &&
      replacements.topic.topicUuid === message.topicUuid
        ? replacements.topic
        : null;
    let nextStreamsById = state.streamsById;
    let nextTopicsById = state.topicsById;
    let nextConversationsById = state.conversationsById;

    const stream = state.streamsById[message.streamUuid];
    if (
      targets.stream &&
      stream != null &&
      stream.lastMessageUuid == null &&
      streamReplacement != null
    ) {
      nextStreamsById = {
        ...nextStreamsById,
        [stream.uuid]: { ...stream, lastMessageUuid: streamReplacement.uuid },
      };
    }

    const topic = state.topicsById[message.topicUuid];
    if (
      targets.topic &&
      topic != null &&
      topic.lastMessageUuid == null &&
      topicReplacement != null
    ) {
      nextTopicsById = {
        ...nextTopicsById,
        [topic.uuid]: { ...topic, lastMessageUuid: topicReplacement.uuid },
      };
    }

    const streamConversationId = conversationIdForStream(message.streamUuid);
    const streamConversation = state.conversationsById[streamConversationId];
    if (
      targets.streamConversation &&
      streamConversation != null &&
      streamConversation.lastMessageUuid == null &&
      streamReplacement != null
    ) {
      nextConversationsById = {
        ...nextConversationsById,
        [streamConversationId]: {
          ...streamConversation,
          lastMessageUuid: streamReplacement.uuid,
        },
      };
    }

    const topicConversationId = conversationIdForTopic(message.streamUuid, message.topicUuid);
    const topicConversation = state.conversationsById[topicConversationId];
    if (
      targets.topicConversation &&
      topicConversation != null &&
      topicConversation.lastMessageUuid == null &&
      topicReplacement != null
    ) {
      nextConversationsById = {
        ...nextConversationsById,
        [topicConversationId]: {
          ...topicConversation,
          lastMessageUuid: topicReplacement.uuid,
        },
      };
    }

    return {
      streamsById: nextStreamsById,
      topicsById: nextTopicsById,
      conversationsById: nextConversationsById,
    };
  });
}

let sidebarConversationCacheIds = EMPTY_IDS;
let sidebarConversationCacheMap = EMPTY_CONVERSATIONS_BY_ID;
let sidebarConversationCacheResult = EMPTY_CONVERSATIONS;
let foldersCacheIds: readonly MessengerUuid[] = EMPTY_IDS;
let foldersCacheMap = EMPTY_FOLDERS_BY_ID;
let foldersCacheResult = EMPTY_FOLDERS;

export function selectMessengerSidebarConversations(
  state: MessengerStoreState,
): MessengerConversation[] {
  if (state.conversationIds.length === 0) return EMPTY_CONVERSATIONS;
  if (
    state.conversationIds === sidebarConversationCacheIds &&
    state.conversationsById === sidebarConversationCacheMap
  ) {
    return sidebarConversationCacheResult;
  }

  const conversations = state.conversationIds
    .map((conversationId) => state.conversationsById[conversationId])
    .filter((conversation): conversation is MessengerConversation => conversation != null);

  sidebarConversationCacheIds = state.conversationIds;
  sidebarConversationCacheMap = state.conversationsById;
  sidebarConversationCacheResult = conversations;
  return conversations;
}

export function selectMessengerFolders(state: {
  folderIds: readonly MessengerUuid[];
  foldersById: Readonly<MessengerStoreState["foldersById"]>;
}): MessengerFolder[] {
  if (state.folderIds.length === 0) return EMPTY_FOLDERS;
  if (state.folderIds === foldersCacheIds && state.foldersById === foldersCacheMap) {
    return foldersCacheResult;
  }

  const folders = state.folderIds
    .map((folderId) => state.foldersById[folderId])
    .filter((folder): folder is MessengerFolder => folder != null);

  foldersCacheIds = state.folderIds;
  foldersCacheMap = state.foldersById;
  foldersCacheResult = folders;
  return folders;
}
