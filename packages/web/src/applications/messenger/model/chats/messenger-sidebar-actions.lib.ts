import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import {
  captureWorkspaceRuntimeRequestContext,
  isWorkspaceRuntimeRequestInvalidated,
  workspaceRuntimeOwnerKey,
} from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceRuntimeContextGetter } from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceRuntimeContext } from "~/platform/sessions/workspace-runtime.types";
import type { MessengerClientOptions } from "~/shared/api/messenger-client";
import {
  createFolderItem as defaultCreateFolderItem,
  deleteFolderItem as defaultDeleteFolderItem,
  pinFolderItem as defaultPinFolderItem,
  unpinFolderItem as defaultUnpinFolderItem,
} from "~/shared/api/messenger-folders.api";
import {
  archiveStream as defaultArchiveStream,
  unarchiveStream as defaultUnarchiveStream,
  updateStream as defaultUpdateStream,
  updateStreamAvatar as defaultUpdateStreamAvatar,
  updateStreamNotifications as defaultUpdateStreamNotifications,
} from "~/shared/api/messenger-streams.api";
import {
  createStreamTopic as defaultCreateStreamTopic,
  renameStreamTopic as defaultRenameStreamTopic,
  setStreamTopicNotificationMode as defaultSetStreamTopicNotificationMode,
  toggleStreamTopicDone as defaultToggleStreamTopicDone,
} from "~/shared/api/messenger-topics.api";
import type {
  WorkspaceMessengerCreateFolderItemRequestBody,
  WorkspaceMessengerCreateTopicRequestBody,
  WorkspaceMessengerFolderItemDto,
  WorkspaceMessengerStreamDto,
  WorkspaceMessengerStreamNotificationMode,
  WorkspaceMessengerStreamNotificationRequestBody,
  WorkspaceMessengerUpdateStreamRequestBody,
  WorkspaceMessengerTopicDto,
  WorkspaceMessengerTopicNotificationMode,
  WorkspaceMessengerTopicNotificationRequestBody,
  WorkspaceMessengerUpdateTopicRequestBody,
} from "~/shared/api/messenger.types";
import { createLogger } from "~/shared/lib/logger";
import { resolveWorkspaceAvatarSource } from "~/shared/lib/workspace-avatar-urn.lib";
import { upsertMessengerStreamCache } from "../messenger-cache.lib";
import {
  buildMessengerRequestOptions,
  type MessengerRequestOptionsOverrides,
} from "../messenger-request-options.lib";
import {
  adaptMessengerFolderItem,
  adaptMessengerStream,
  adaptMessengerTopic,
} from "./messenger-catalog-adapters.lib";
import {
  editableStreamKeySharing,
  canEditStreamAvatar,
  isNewerStreamSetting,
  preserveConfirmedStreamSettings,
} from "./messenger-stream-settings.lib";
import { useMessengerStore } from "./messenger.model";
import type { MessengerStoreState } from "./messenger.model";
import type {
  MessengerFolderItem,
  MessengerStream,
  MessengerTopic,
  MessengerUuid,
} from "../messenger.types";

const log = createLogger("messenger-sidebar-actions");

export interface MessengerSidebarActionClientDeps {
  archiveStream?: (
    options: MessengerClientOptions,
    streamUuid: string,
  ) => Promise<WorkspaceMessengerStreamDto>;
  unarchiveStream?: (
    options: MessengerClientOptions,
    streamUuid: string,
  ) => Promise<WorkspaceMessengerStreamDto>;
  updateStreamAvatar?: typeof defaultUpdateStreamAvatar;
  updateStream?: (
    options: MessengerClientOptions,
    streamUuid: string,
    body: WorkspaceMessengerUpdateStreamRequestBody,
  ) => Promise<WorkspaceMessengerStreamDto>;
  updateStreamNotifications?: (
    options: MessengerClientOptions,
    streamUuid: string,
    body: WorkspaceMessengerStreamNotificationRequestBody,
  ) => Promise<WorkspaceMessengerStreamDto>;
  createStreamTopic?: (
    options: MessengerClientOptions,
    body: WorkspaceMessengerCreateTopicRequestBody,
  ) => Promise<WorkspaceMessengerTopicDto>;
  renameStreamTopic?: (
    options: MessengerClientOptions,
    topicUuid: string,
    body: WorkspaceMessengerUpdateTopicRequestBody,
  ) => Promise<WorkspaceMessengerTopicDto>;
  toggleStreamTopicDone?: (
    options: MessengerClientOptions,
    topicUuid: string,
  ) => Promise<WorkspaceMessengerTopicDto>;
  setStreamTopicNotificationMode?: (
    options: MessengerClientOptions,
    topicUuid: string,
    body: WorkspaceMessengerTopicNotificationRequestBody,
  ) => Promise<WorkspaceMessengerTopicDto>;
  createFolderItem?: (
    options: MessengerClientOptions,
    body: WorkspaceMessengerCreateFolderItemRequestBody,
  ) => Promise<WorkspaceMessengerFolderItemDto>;
  deleteFolderItem?: (options: MessengerClientOptions, folderItemUuid: string) => Promise<void>;
  pinFolderItem?: (
    options: MessengerClientOptions,
    folderItemUuid: string,
  ) => Promise<WorkspaceMessengerFolderItemDto>;
  unpinFolderItem?: (
    options: MessengerClientOptions,
    folderItemUuid: string,
  ) => Promise<WorkspaceMessengerFolderItemDto>;
}

export interface MessengerSidebarActionStoreApi {
  getState: () => Pick<
    MessengerStoreState,
    | "ownerKey"
    | "streamsById"
    | "upsertStream"
    | "upsertTopic"
    | "upsertFolderItem"
    | "removeFolderItem"
  >;
}

export interface MessengerSidebarActionBaseOptions {
  runtimeContext: WorkspaceRuntimeContext;
  getRuntimeContext?: WorkspaceRuntimeContextGetter;
  clientOptions?: MessengerRequestOptionsOverrides;
  client?: MessengerSidebarActionClientDeps;
  signal?: AbortSignal;
  store?: MessengerSidebarActionStoreApi;
}

export interface MessengerSidebarActionSkippedResult {
  status: "skipped";
  ownerKey: string | null;
  reason: "missing-context" | "stale-owner";
}

export type MessengerStreamActionResult =
  | { status: "applied"; ownerKey: string; stream: MessengerStream }
  | MessengerSidebarActionSkippedResult;

export type MessengerTopicActionResult =
  | { status: "applied"; ownerKey: string; topic: MessengerTopic }
  | MessengerSidebarActionSkippedResult;

export type MessengerFolderItemActionResult =
  | { status: "applied"; ownerKey: string; folderItem: MessengerFolderItem | null }
  | MessengerSidebarActionSkippedResult;

export interface UpdateMessengerStreamNotificationModeOptions extends MessengerSidebarActionBaseOptions {
  streamUuid: MessengerUuid;
  notificationMode: WorkspaceMessengerStreamNotificationMode;
}

export interface RenameMessengerStreamOptions extends MessengerSidebarActionBaseOptions {
  streamUuid: MessengerUuid;
  name: string;
}

interface StreamKeySharingUpdate {
  streamUuid: MessengerUuid;
  allowKeySharingByHolders: boolean;
}

export interface ArchiveMessengerStreamOptions extends MessengerSidebarActionBaseOptions {
  streamUuid: MessengerUuid;
}

export interface UnarchiveMessengerStreamOptions extends MessengerSidebarActionBaseOptions {
  streamUuid: MessengerUuid;
}

export interface CreateMessengerTopicOptions extends MessengerSidebarActionBaseOptions {
  streamUuid: MessengerUuid;
  name: string;
}

export interface RenameMessengerTopicOptions extends MessengerSidebarActionBaseOptions {
  topicUuid: MessengerUuid;
  name: string;
}

export interface ToggleMessengerTopicDoneOptions extends MessengerSidebarActionBaseOptions {
  topicUuid: MessengerUuid;
}

export interface SetMessengerTopicNotificationModeOptions extends MessengerSidebarActionBaseOptions {
  topicUuid: MessengerUuid;
  notificationMode: WorkspaceMessengerTopicNotificationMode;
}

export interface CreateMessengerFolderItemOptions extends MessengerSidebarActionBaseOptions {
  folderUuid: MessengerUuid;
  streamUuid: MessengerUuid;
  chatType: WorkspaceMessengerCreateFolderItemRequestBody["chat_type"];
  orderIndex?: number | null;
}

export interface DeleteMessengerFolderItemOptions extends MessengerSidebarActionBaseOptions {
  folderItemUuid: MessengerUuid;
}

export interface PinMessengerFolderItemOptions extends MessengerSidebarActionBaseOptions {
  folderItemUuid: MessengerUuid;
}

export interface RunWorkspaceStreamNotificationUpdateOptions {
  streamUuid: MessengerUuid;
  notificationMode: WorkspaceMessengerStreamNotificationMode;
}

export interface RunWorkspaceStreamRenameRequestOptions {
  streamUuid: MessengerUuid;
  name?: string;
}

export interface RunWorkspaceStreamArchiveOptions {
  streamUuid: MessengerUuid;
}

export interface RunWorkspaceStreamUnarchiveOptions {
  streamUuid: MessengerUuid;
}

export interface RunWorkspaceCreateTopicRequestOptions {
  streamUuid: MessengerUuid;
  name?: string;
}

export interface RunWorkspaceTopicRenameRequestOptions {
  streamUuid: MessengerUuid;
  topicUuid: MessengerUuid;
  name?: string;
}

export interface RunWorkspaceTopicDoneToggleOptions {
  streamUuid: MessengerUuid;
  topicUuid: MessengerUuid;
  done: boolean;
}

export interface RunWorkspaceTopicNotificationUpdateOptions {
  streamUuid: MessengerUuid;
  topicUuid: MessengerUuid;
  notificationMode: WorkspaceMessengerTopicNotificationMode;
}

export interface RunWorkspaceFolderAssignmentToggleOptions {
  folderUuid: MessengerUuid;
  folderItemUuid: MessengerUuid | null;
  streamUuid: MessengerUuid;
  chatType: WorkspaceMessengerCreateFolderItemRequestBody["chat_type"];
  assigned: boolean;
}

export interface RunWorkspaceFolderItemPinToggleOptions {
  folderUuid: MessengerUuid;
  folderItemUuid: MessengerUuid;
  streamUuid: MessengerUuid;
  pinned: boolean;
}

function captureSidebarAction(
  runtimeContext: WorkspaceRuntimeContext,
  getRuntimeContext: WorkspaceRuntimeContextGetter,
  signal: AbortSignal | undefined,
): { ownerKey: string; isStale: () => boolean } | { ownerKey: null; isStale: () => boolean } {
  const requestContext = captureWorkspaceRuntimeRequestContext(() => runtimeContext);
  if (requestContext == null) {
    return { ownerKey: null, isStale: () => true };
  }

  return {
    ownerKey: workspaceRuntimeOwnerKey(requestContext),
    isStale: () => isWorkspaceRuntimeRequestInvalidated(requestContext, getRuntimeContext, signal),
  };
}

function getCurrentRuntimeContext(): WorkspaceRuntimeContext | null {
  return useWorkspaceAuthStore.getState().getCurrentRuntimeContext();
}

function currentRuntimeActionOptions(): Pick<
  MessengerSidebarActionBaseOptions,
  "runtimeContext" | "getRuntimeContext"
> | null {
  const runtimeContext = getCurrentRuntimeContext();
  if (runtimeContext == null) return null;
  return {
    runtimeContext,
    getRuntimeContext: getCurrentRuntimeContext,
  };
}

function skippedMissingContext(): MessengerSidebarActionSkippedResult {
  return { status: "skipped", ownerKey: null, reason: "missing-context" };
}

function normalizeActionName(name: string | undefined): string | null {
  const trimmed = name?.trim();
  return trimmed != null && trimmed.length > 0 ? trimmed : null;
}

interface StreamNotificationOptimisticEntry {
  confirmedStream: MessengerStream;
  pendingModesByRequestId: Map<number, WorkspaceMessengerStreamNotificationMode>;
  latestProjectedStream: MessengerStream | null;
}

interface StreamNotificationOptimisticRequest {
  key: string;
  requestId: number;
  ownerKey: string;
  streamUuid: MessengerUuid;
  entry: StreamNotificationOptimisticEntry;
}

const streamNotificationOptimisticEntries = new Map<string, StreamNotificationOptimisticEntry>();
let nextStreamNotificationOptimisticRequestId = 1;

function streamNotificationOptimisticKey(ownerKey: string, streamUuid: MessengerUuid): string {
  return `${ownerKey}:stream-notifications:${streamUuid}`;
}

function latestPendingStreamNotificationMode(
  entry: StreamNotificationOptimisticEntry,
): WorkspaceMessengerStreamNotificationMode | null {
  let latestMode: WorkspaceMessengerStreamNotificationMode | null = null;
  for (const mode of entry.pendingModesByRequestId.values()) {
    latestMode = mode;
  }
  return latestMode;
}

function upsertStreamNotificationProjection(
  store: MessengerSidebarActionStoreApi,
  ownerKey: string,
  stream: MessengerStream,
  notificationMode: WorkspaceMessengerStreamNotificationMode,
): MessengerStream | null {
  const state = store.getState();
  if (state.ownerKey !== ownerKey) return null;

  const projectedStream = {
    ...stream,
    notificationMode,
  };
  state.upsertStream(ownerKey, projectedStream);
  return projectedStream;
}

function isLatestStreamNotificationProjectionCurrent(
  store: MessengerSidebarActionStoreApi,
  request: StreamNotificationOptimisticRequest,
  entry: StreamNotificationOptimisticEntry,
): boolean {
  const state = store.getState();
  return (
    state.ownerKey === request.ownerKey &&
    entry.latestProjectedStream != null &&
    state.streamsById[request.streamUuid] === entry.latestProjectedStream
  );
}

function beginOptimisticStreamNotificationMode(
  store: MessengerSidebarActionStoreApi,
  ownerKey: string,
  streamUuid: MessengerUuid,
  notificationMode: WorkspaceMessengerStreamNotificationMode,
): StreamNotificationOptimisticRequest | null {
  const state = store.getState();
  if (state.ownerKey !== ownerKey) return null;

  const currentStream = state.streamsById[streamUuid];
  if (currentStream == null) return null;

  const key = streamNotificationOptimisticKey(ownerKey, streamUuid);
  const existingEntry = streamNotificationOptimisticEntries.get(key);
  const currentEntry =
    existingEntry?.latestProjectedStream === currentStream ? existingEntry : undefined;
  if (currentEntry == null) {
    streamNotificationOptimisticEntries.delete(key);
  }
  if (currentEntry == null && currentStream.notificationMode === notificationMode) return null;

  const entry =
    currentEntry ??
    ({
      confirmedStream: currentStream,
      pendingModesByRequestId: new Map<number, WorkspaceMessengerStreamNotificationMode>(),
      latestProjectedStream: null,
    } satisfies StreamNotificationOptimisticEntry);
  streamNotificationOptimisticEntries.set(key, entry);

  const requestId = nextStreamNotificationOptimisticRequestId;
  nextStreamNotificationOptimisticRequestId += 1;
  entry.pendingModesByRequestId.set(requestId, notificationMode);

  entry.latestProjectedStream = upsertStreamNotificationProjection(
    store,
    ownerKey,
    currentStream,
    notificationMode,
  );
  return {
    key,
    requestId,
    ownerKey,
    streamUuid,
    entry,
  };
}

// A stream response can include settings changed in another tab before realtime catches up.
function confirmedSettings(snapshot: MessengerStream, current?: MessengerStream) {
  const { avatarUrn, avatarUpdatedAt, allowKeySharingByHolders, keySharingUpdatedAt } =
    preserveConfirmedStreamSettings(snapshot, current);
  return { avatarUrn, avatarUpdatedAt, allowKeySharingByHolders, keySharingUpdatedAt };
}

function finishOptimisticStreamNotificationRequest(
  store: MessengerSidebarActionStoreApi,
  request: StreamNotificationOptimisticRequest | null,
  outcome: "failed" | "stale" | { confirmedStream: MessengerStream },
): void {
  if (request == null) return;

  const entry = streamNotificationOptimisticEntries.get(request.key);
  if (entry == null || entry !== request.entry) return;

  entry.pendingModesByRequestId.delete(request.requestId);

  if (outcome !== "failed" && outcome !== "stale") {
    entry.confirmedStream = {
      ...entry.confirmedStream,
      notificationMode: outcome.confirmedStream.notificationMode,
      updatedAt: outcome.confirmedStream.updatedAt,
    };
  }

  if (entry.pendingModesByRequestId.size === 0) {
    streamNotificationOptimisticEntries.delete(request.key);
    if (isLatestStreamNotificationProjectionCurrent(store, request, entry)) {
      store.getState().upsertStream(request.ownerKey, entry.confirmedStream);
    }
    return;
  }

  if (outcome === "stale") return;

  const latestPendingMode = latestPendingStreamNotificationMode(entry);
  if (latestPendingMode == null) return;
  if (!isLatestStreamNotificationProjectionCurrent(store, request, entry)) return;

  entry.latestProjectedStream = upsertStreamNotificationProjection(
    store,
    request.ownerKey,
    entry.confirmedStream,
    latestPendingMode,
  );
}

function applyStreamRenameResponse(
  store: MessengerSidebarActionStoreApi,
  ownerKey: string,
  responseStream: MessengerStream,
): MessengerStream {
  const state = store.getState();
  const currentStream =
    state.ownerKey === ownerKey ? state.streamsById[responseStream.uuid] : undefined;
  const renamedStream =
    currentStream == null
      ? responseStream
      : {
          ...currentStream,
          name: responseStream.name,
          updatedAt: responseStream.updatedAt,
        };

  const notificationEntry = streamNotificationOptimisticEntries.get(
    streamNotificationOptimisticKey(ownerKey, responseStream.uuid),
  );
  if (notificationEntry != null && notificationEntry.latestProjectedStream === currentStream) {
    notificationEntry.confirmedStream = {
      ...notificationEntry.confirmedStream,
      name: responseStream.name,
      updatedAt: responseStream.updatedAt,
    };
    notificationEntry.latestProjectedStream = renamedStream;
  }

  state.upsertStream(ownerKey, renamedStream);
  return renamedStream;
}

export async function updateMessengerStreamNotificationMode({
  runtimeContext,
  getRuntimeContext = () => runtimeContext,
  clientOptions,
  client = {},
  signal,
  store = useMessengerStore,
  streamUuid,
  notificationMode,
}: UpdateMessengerStreamNotificationModeOptions): Promise<MessengerStreamActionResult> {
  const action = captureSidebarAction(runtimeContext, getRuntimeContext, signal);
  if (action.ownerKey == null)
    return { status: "skipped", ownerKey: null, reason: "missing-context" };
  if (action.isStale())
    return { status: "skipped", ownerKey: action.ownerKey, reason: "stale-owner" };

  const optimisticRequest = beginOptimisticStreamNotificationMode(
    store,
    action.ownerKey,
    streamUuid,
    notificationMode,
  );
  let dto: WorkspaceMessengerStreamDto;
  try {
    dto = await (client.updateStreamNotifications ?? defaultUpdateStreamNotifications)(
      buildMessengerRequestOptions(runtimeContext, clientOptions, signal),
      streamUuid,
      { notification_mode: notificationMode },
    );
  } catch (error) {
    finishOptimisticStreamNotificationRequest(store, optimisticRequest, "failed");
    throw error;
  }
  if (action.isStale()) {
    finishOptimisticStreamNotificationRequest(store, optimisticRequest, "stale");
    return { status: "skipped", ownerKey: action.ownerKey, reason: "stale-owner" };
  }

  const stream = preserveConfirmedStreamSettings(
    adaptMessengerStream(dto),
    store.getState().streamsById[streamUuid],
  );
  if (optimisticRequest == null) {
    store.getState().upsertStream(action.ownerKey, stream);
  } else {
    finishOptimisticStreamNotificationRequest(store, optimisticRequest, {
      confirmedStream: stream,
    });
  }
  // Message activity may have replaced the optimistic projection without touching settings.
  const latest = store.getState().streamsById[streamUuid];
  if (
    latest &&
    store.getState().ownerKey === action.ownerKey &&
    dto.uuid === streamUuid &&
    dto.project_id === runtimeContext.projectId &&
    dto.user_uuid === runtimeContext.userUuid &&
    (dto.avatar !== undefined || dto.allow_key_sharing_by_holders !== undefined)
  ) {
    await applyStreamSettings(
      store,
      action.ownerKey,
      latest,
      stream,
      () => action.isStale() || store.getState().ownerKey !== action.ownerKey,
    );
  }
  return { status: "applied", ownerKey: action.ownerKey, stream };
}

export async function renameMessengerStream({
  runtimeContext,
  getRuntimeContext = () => runtimeContext,
  clientOptions,
  client = {},
  signal,
  store = useMessengerStore,
  streamUuid,
  name,
}: RenameMessengerStreamOptions): Promise<MessengerStreamActionResult> {
  const action = captureSidebarAction(runtimeContext, getRuntimeContext, signal);
  if (action.ownerKey == null)
    return { status: "skipped", ownerKey: null, reason: "missing-context" };
  if (action.isStale())
    return { status: "skipped", ownerKey: action.ownerKey, reason: "stale-owner" };

  const dto = await (client.updateStream ?? defaultUpdateStream)(
    buildMessengerRequestOptions(runtimeContext, clientOptions, signal),
    streamUuid,
    { name },
  );
  if (action.isStale())
    return { status: "skipped", ownerKey: action.ownerKey, reason: "stale-owner" };

  const stream = applyStreamRenameResponse(store, action.ownerKey, adaptMessengerStream(dto));
  return { status: "applied", ownerKey: action.ownerKey, stream };
}

export async function updateMessengerStreamAvatar({
  runtimeContext,
  getRuntimeContext = () => runtimeContext,
  clientOptions,
  client = {},
  signal,
  store = useMessengerStore,
  streamUuid,
  file,
}: MessengerSidebarActionBaseOptions & {
  streamUuid: MessengerUuid;
  file: File | null;
}): Promise<MessengerStreamActionResult> {
  const action = captureSidebarAction(runtimeContext, getRuntimeContext, signal);
  const ownerKey = action.ownerKey;
  if (ownerKey == null) return skippedMissingContext();
  const isStale = () => action.isStale() || store.getState().ownerKey !== ownerKey;
  const skipped = { status: "skipped", ownerKey, reason: "stale-owner" } as const;
  if (isStale()) return skipped;
  const current = store.getState().streamsById[streamUuid];
  if (current == null || !canEditStreamAvatar(current, runtimeContext)) {
    throw new Error("Channel avatar editing is unavailable");
  }

  const dto = await (client.updateStreamAvatar ?? defaultUpdateStreamAvatar)(
    buildMessengerRequestOptions(runtimeContext, clientOptions, signal),
    streamUuid,
    file,
  );
  const latest = store.getState().streamsById[streamUuid];
  if (isStale() || latest == null) return skipped;
  if (
    dto.uuid !== streamUuid ||
    dto.project_id !== runtimeContext.projectId ||
    dto.user_uuid !== runtimeContext.userUuid ||
    (file === null
      ? dto.avatar !== null
      : resolveWorkspaceAvatarSource(dto.avatar)?.kind !== "file")
  ) {
    throw new Error("Invalid channel avatar response");
  }
  if (isNewerStreamSetting(latest.avatarUpdatedAt, dto.updated_at)) {
    return { status: "applied", ownerKey, stream: latest };
  }
  const stream = await applyStreamSettings(
    store,
    ownerKey,
    latest,
    adaptMessengerStream(dto),
    isStale,
  );
  return isStale() ? skipped : { status: "applied", ownerKey, stream };
}

export async function updateMessengerStreamKeySharing({
  runtimeContext,
  getRuntimeContext = () => runtimeContext,
  clientOptions,
  client = {},
  signal,
  store = useMessengerStore,
  streamUuid,
  allowKeySharingByHolders,
}: MessengerSidebarActionBaseOptions &
  StreamKeySharingUpdate): Promise<MessengerStreamActionResult> {
  const action = captureSidebarAction(runtimeContext, getRuntimeContext, signal);
  if (action.ownerKey == null) return skippedMissingContext();
  const ownerKey = action.ownerKey;
  const isStale = () => action.isStale() || store.getState().ownerKey !== ownerKey;
  const skipped = (): MessengerSidebarActionSkippedResult => ({
    status: "skipped",
    ownerKey,
    reason: "stale-owner",
  });
  if (isStale()) return skipped();

  const current = store.getState().streamsById[streamUuid];
  if (editableStreamKeySharing(current, runtimeContext.userUuid) === undefined) {
    throw new Error("Stream key sharing setting is unavailable");
  }

  const dto = await (client.updateStream ?? defaultUpdateStream)(
    buildMessengerRequestOptions(runtimeContext, clientOptions, signal),
    streamUuid,
    { allow_key_sharing_by_holders: allowKeySharingByHolders },
  );
  if (isStale()) return skipped();

  const latest = store.getState().streamsById[streamUuid];
  if (latest == null) return skipped();
  if (
    dto.uuid !== streamUuid ||
    dto.project_id !== runtimeContext.projectId ||
    dto.user_uuid !== runtimeContext.userUuid ||
    dto.allow_key_sharing_by_holders !== allowKeySharingByHolders
  ) {
    throw new Error("Invalid stream key sharing response");
  }
  if (isNewerStreamSetting(latest.keySharingUpdatedAt, dto.updated_at)) {
    return { status: "applied", ownerKey, stream: latest };
  }

  const stream = await applyStreamSettings(
    store,
    ownerKey,
    latest,
    adaptMessengerStream(dto),
    isStale,
  );
  return isStale() ? skipped() : { status: "applied", ownerKey, stream };
}

// Stream settings must survive a pending notification change and its possible rollback.
async function applyStreamSettings(
  store: MessengerSidebarActionStoreApi,
  ownerKey: string,
  latest: MessengerStream,
  snapshot: MessengerStream,
  isStale: () => boolean,
): Promise<MessengerStream> {
  const streamUuid = latest.uuid;
  const { updatedAt } = snapshot;
  const changes = {
    ...confirmedSettings(snapshot, latest),
    updatedAt: isNewerStreamSetting(latest.updatedAt, updatedAt) ? latest.updatedAt : updatedAt,
  };
  const stream = { ...latest, ...changes };
  const notificationEntry = streamNotificationOptimisticEntries.get(
    streamNotificationOptimisticKey(ownerKey, streamUuid),
  );
  let cachedStream: MessengerStream = stream;
  if (notificationEntry?.latestProjectedStream === latest) {
    notificationEntry.confirmedStream = { ...notificationEntry.confirmedStream, ...changes };
    notificationEntry.latestProjectedStream = stream;
    cachedStream = notificationEntry.confirmedStream;
  }

  store.getState().upsertStream(ownerKey, stream);
  const shouldApply = () => {
    const activeStream = store.getState().streamsById[streamUuid];
    if (isStale() || activeStream == null) return false;
    return (
      activeStream.avatarUrn === stream.avatarUrn &&
      activeStream.avatarUpdatedAt === stream.avatarUpdatedAt &&
      activeStream.allowKeySharingByHolders === stream.allowKeySharingByHolders &&
      activeStream.keySharingUpdatedAt === stream.keySharingUpdatedAt
    );
  };
  try {
    // Both settings share one cache row. Message activity has a separate clock.
    const avatarTime = stream.avatarUpdatedAt ?? updatedAt;
    const sharingTime = stream.keySharingUpdatedAt ?? updatedAt;
    const confirmedAt = isNewerStreamSetting(avatarTime, sharingTime) ? avatarTime : sharingTime;
    await upsertMessengerStreamCache(
      ownerKey,
      { ...cachedStream, updatedAt: confirmedAt },
      { shouldApply, settingsOnly: true },
    );
  } catch (error) {
    log.warn("Could not persist stream settings", {
      error: error instanceof Error ? error.name : "unknown",
    });
  }
  return stream;
}

export function archiveMessengerStream(
  options: ArchiveMessengerStreamOptions,
): Promise<MessengerStreamActionResult> {
  return setMessengerStreamArchived(options, true);
}

export function unarchiveMessengerStream(
  options: UnarchiveMessengerStreamOptions,
): Promise<MessengerStreamActionResult> {
  return setMessengerStreamArchived(options, false);
}

async function setMessengerStreamArchived(
  {
    runtimeContext,
    getRuntimeContext = () => runtimeContext,
    clientOptions,
    client = {},
    signal,
    store = useMessengerStore,
    streamUuid,
  }: ArchiveMessengerStreamOptions,
  isArchived: boolean,
): Promise<MessengerStreamActionResult> {
  const action = captureSidebarAction(runtimeContext, getRuntimeContext, signal);
  if (action.ownerKey == null) return skippedMissingContext();
  const ownerKey = action.ownerKey;
  const isStale = () => action.isStale() || store.getState().ownerKey !== ownerKey;
  const skipped = (): MessengerSidebarActionSkippedResult => ({
    status: "skipped",
    ownerKey,
    reason: "stale-owner",
  });
  if (isStale()) return skipped();

  let dto: WorkspaceMessengerStreamDto;
  try {
    const updateArchiveState = isArchived
      ? (client.archiveStream ?? defaultArchiveStream)
      : (client.unarchiveStream ?? defaultUnarchiveStream);
    dto = await updateArchiveState(
      buildMessengerRequestOptions(runtimeContext, clientOptions, signal),
      streamUuid,
    );
  } catch (error) {
    if (isStale()) return skipped();
    throw error;
  }
  if (isStale()) return skipped();
  if (
    dto.uuid !== streamUuid ||
    dto.project_id !== runtimeContext.projectId ||
    dto.user_uuid !== runtimeContext.userUuid ||
    dto.is_archived !== isArchived
  ) {
    throw new Error(`Invalid ${isArchived ? "archived" : "unarchived"} stream response`);
  }

  const responseStream = adaptMessengerStream(dto);
  const currentStream = store.getState().streamsById[streamUuid];
  // Message activity moves updatedAt without confirming a change to the archive state.
  const hasNewerSnapshot =
    currentStream != null &&
    isNewerStreamSetting(
      currentStream.archiveUpdatedAt ?? currentStream.updatedAt,
      responseStream.updatedAt,
    );
  let stream = responseStream;
  if (currentStream != null) {
    stream = hasNewerSnapshot
      ? currentStream
      : {
          ...currentStream,
          ...confirmedSettings(responseStream, currentStream),
          isArchived,
          archiveUpdatedAt: responseStream.updatedAt,
          updatedAt: isNewerStreamSetting(currentStream.updatedAt, responseStream.updatedAt)
            ? currentStream.updatedAt
            : responseStream.updatedAt,
        };
  }
  const notificationEntry = streamNotificationOptimisticEntries.get(
    streamNotificationOptimisticKey(ownerKey, streamUuid),
  );
  if (
    !hasNewerSnapshot &&
    notificationEntry != null &&
    notificationEntry.latestProjectedStream === currentStream
  ) {
    notificationEntry.confirmedStream = {
      ...notificationEntry.confirmedStream,
      ...confirmedSettings(stream),
      isArchived,
      archiveUpdatedAt: stream.archiveUpdatedAt,
      updatedAt: stream.updatedAt,
    };
    notificationEntry.latestProjectedStream = stream;
  }
  if (stream !== currentStream) store.getState().upsertStream(ownerKey, stream);
  // Pending notification modes belong only to the active optimistic projection.
  const cachedStream =
    notificationEntry?.latestProjectedStream === stream
      ? { ...stream, notificationMode: notificationEntry.confirmedStream.notificationMode }
      : stream;
  const persistStream = async (snapshot: MessengerStream, projection: MessengerStream) => {
    const shouldApply = () => !isStale() && store.getState().streamsById[streamUuid] === projection;
    try {
      await upsertMessengerStreamCache(ownerKey, snapshot, { shouldApply });
    } catch (error) {
      log.warn("Could not persist stream archive state", {
        error: error instanceof Error ? error.name : "unknown",
      });
    }
  };
  await persistStream(cachedStream, stream);
  if (isStale()) return skipped();
  const latestStream = store.getState().streamsById[streamUuid];
  // A notification or message can replace the projection during the catalog read.
  if (
    latestStream != null &&
    latestStream !== stream &&
    (latestStream === notificationEntry?.confirmedStream ||
      latestStream === notificationEntry?.latestProjectedStream ||
      (latestStream.lastMessageUuid !== stream.lastMessageUuid &&
        latestStream.archiveUpdatedAt === stream.archiveUpdatedAt))
  ) {
    await persistStream(
      {
        ...latestStream,
        notificationMode:
          notificationEntry?.confirmedStream.notificationMode ?? latestStream.notificationMode,
      },
      latestStream,
    );
  }
  if (isStale()) return skipped();
  return { status: "applied", ownerKey, stream };
}

export async function createMessengerTopic({
  runtimeContext,
  getRuntimeContext = () => runtimeContext,
  clientOptions,
  client = {},
  signal,
  store = useMessengerStore,
  streamUuid,
  name,
}: CreateMessengerTopicOptions): Promise<MessengerTopicActionResult> {
  const action = captureSidebarAction(runtimeContext, getRuntimeContext, signal);
  if (action.ownerKey == null)
    return { status: "skipped", ownerKey: null, reason: "missing-context" };
  if (action.isStale())
    return { status: "skipped", ownerKey: action.ownerKey, reason: "stale-owner" };

  const dto = await (client.createStreamTopic ?? defaultCreateStreamTopic)(
    buildMessengerRequestOptions(runtimeContext, clientOptions, signal),
    { stream_uuid: streamUuid, name },
  );
  if (action.isStale())
    return { status: "skipped", ownerKey: action.ownerKey, reason: "stale-owner" };

  const topic = adaptMessengerTopic(dto);
  store.getState().upsertTopic(action.ownerKey, topic);
  return { status: "applied", ownerKey: action.ownerKey, topic };
}

export async function renameMessengerTopic({
  runtimeContext,
  getRuntimeContext = () => runtimeContext,
  clientOptions,
  client = {},
  signal,
  store = useMessengerStore,
  topicUuid,
  name,
}: RenameMessengerTopicOptions): Promise<MessengerTopicActionResult> {
  const action = captureSidebarAction(runtimeContext, getRuntimeContext, signal);
  if (action.ownerKey == null)
    return { status: "skipped", ownerKey: null, reason: "missing-context" };
  if (action.isStale())
    return { status: "skipped", ownerKey: action.ownerKey, reason: "stale-owner" };

  const dto = await (client.renameStreamTopic ?? defaultRenameStreamTopic)(
    buildMessengerRequestOptions(runtimeContext, clientOptions, signal),
    topicUuid,
    { name },
  );
  if (action.isStale())
    return { status: "skipped", ownerKey: action.ownerKey, reason: "stale-owner" };

  const topic = adaptMessengerTopic(dto);
  store.getState().upsertTopic(action.ownerKey, topic);
  return { status: "applied", ownerKey: action.ownerKey, topic };
}

export async function toggleMessengerTopicDone({
  runtimeContext,
  getRuntimeContext = () => runtimeContext,
  clientOptions,
  client = {},
  signal,
  store = useMessengerStore,
  topicUuid,
}: ToggleMessengerTopicDoneOptions): Promise<MessengerTopicActionResult> {
  const action = captureSidebarAction(runtimeContext, getRuntimeContext, signal);
  if (action.ownerKey == null)
    return { status: "skipped", ownerKey: null, reason: "missing-context" };
  if (action.isStale())
    return { status: "skipped", ownerKey: action.ownerKey, reason: "stale-owner" };

  const dto = await (client.toggleStreamTopicDone ?? defaultToggleStreamTopicDone)(
    buildMessengerRequestOptions(runtimeContext, clientOptions, signal),
    topicUuid,
  );
  if (action.isStale())
    return { status: "skipped", ownerKey: action.ownerKey, reason: "stale-owner" };

  const topic = adaptMessengerTopic(dto);
  store.getState().upsertTopic(action.ownerKey, topic);
  return { status: "applied", ownerKey: action.ownerKey, topic };
}

export async function setMessengerTopicNotificationMode({
  runtimeContext,
  getRuntimeContext = () => runtimeContext,
  clientOptions,
  client = {},
  signal,
  store = useMessengerStore,
  topicUuid,
  notificationMode,
}: SetMessengerTopicNotificationModeOptions): Promise<MessengerTopicActionResult> {
  const action = captureSidebarAction(runtimeContext, getRuntimeContext, signal);
  if (action.ownerKey == null)
    return { status: "skipped", ownerKey: null, reason: "missing-context" };
  if (action.isStale())
    return { status: "skipped", ownerKey: action.ownerKey, reason: "stale-owner" };

  const dto = await (
    client.setStreamTopicNotificationMode ?? defaultSetStreamTopicNotificationMode
  )(buildMessengerRequestOptions(runtimeContext, clientOptions, signal), topicUuid, {
    notification_mode: notificationMode,
  });
  if (action.isStale())
    return { status: "skipped", ownerKey: action.ownerKey, reason: "stale-owner" };

  const topic = adaptMessengerTopic(dto);
  store.getState().upsertTopic(action.ownerKey, topic);
  return { status: "applied", ownerKey: action.ownerKey, topic };
}

export async function createMessengerFolderItem({
  runtimeContext,
  getRuntimeContext = () => runtimeContext,
  clientOptions,
  client = {},
  signal,
  store = useMessengerStore,
  folderUuid,
  streamUuid,
  chatType,
  orderIndex,
}: CreateMessengerFolderItemOptions): Promise<MessengerFolderItemActionResult> {
  const action = captureSidebarAction(runtimeContext, getRuntimeContext, signal);
  if (action.ownerKey == null)
    return { status: "skipped", ownerKey: null, reason: "missing-context" };
  if (action.isStale())
    return { status: "skipped", ownerKey: action.ownerKey, reason: "stale-owner" };

  const body: WorkspaceMessengerCreateFolderItemRequestBody = {
    folder_uuid: folderUuid,
    stream_uuid: streamUuid,
    chat_type: chatType,
    ...(orderIndex !== undefined ? { order_index: orderIndex } : {}),
  };
  const dto = await (client.createFolderItem ?? defaultCreateFolderItem)(
    buildMessengerRequestOptions(runtimeContext, clientOptions, signal),
    body,
  );
  if (action.isStale())
    return { status: "skipped", ownerKey: action.ownerKey, reason: "stale-owner" };

  const folderItem = adaptMessengerFolderItem(dto);
  store.getState().upsertFolderItem(action.ownerKey, folderItem);
  return { status: "applied", ownerKey: action.ownerKey, folderItem };
}

export async function deleteMessengerFolderItem({
  runtimeContext,
  getRuntimeContext = () => runtimeContext,
  clientOptions,
  client = {},
  signal,
  store = useMessengerStore,
  folderItemUuid,
}: DeleteMessengerFolderItemOptions): Promise<MessengerFolderItemActionResult> {
  const action = captureSidebarAction(runtimeContext, getRuntimeContext, signal);
  if (action.ownerKey == null)
    return { status: "skipped", ownerKey: null, reason: "missing-context" };
  if (action.isStale())
    return { status: "skipped", ownerKey: action.ownerKey, reason: "stale-owner" };

  await (client.deleteFolderItem ?? defaultDeleteFolderItem)(
    buildMessengerRequestOptions(runtimeContext, clientOptions, signal),
    folderItemUuid,
  );
  if (action.isStale())
    return { status: "skipped", ownerKey: action.ownerKey, reason: "stale-owner" };

  store.getState().removeFolderItem(action.ownerKey, { uuid: folderItemUuid });
  return { status: "applied", ownerKey: action.ownerKey, folderItem: null };
}

export async function pinMessengerFolderItem({
  runtimeContext,
  getRuntimeContext = () => runtimeContext,
  clientOptions,
  client = {},
  signal,
  store = useMessengerStore,
  folderItemUuid,
}: PinMessengerFolderItemOptions): Promise<MessengerFolderItemActionResult> {
  const action = captureSidebarAction(runtimeContext, getRuntimeContext, signal);
  if (action.ownerKey == null)
    return { status: "skipped", ownerKey: null, reason: "missing-context" };
  if (action.isStale())
    return { status: "skipped", ownerKey: action.ownerKey, reason: "stale-owner" };

  const dto = await (client.pinFolderItem ?? defaultPinFolderItem)(
    buildMessengerRequestOptions(runtimeContext, clientOptions, signal),
    folderItemUuid,
  );
  if (action.isStale())
    return { status: "skipped", ownerKey: action.ownerKey, reason: "stale-owner" };

  const folderItem = adaptMessengerFolderItem(dto);
  store.getState().upsertFolderItem(action.ownerKey, folderItem);
  return { status: "applied", ownerKey: action.ownerKey, folderItem };
}

export async function unpinMessengerFolderItem(
  options: PinMessengerFolderItemOptions,
): Promise<MessengerFolderItemActionResult> {
  const {
    runtimeContext,
    getRuntimeContext = () => runtimeContext,
    clientOptions,
    client = {},
    signal,
    store = useMessengerStore,
    folderItemUuid,
  } = options;
  const action = captureSidebarAction(runtimeContext, getRuntimeContext, signal);
  if (action.ownerKey == null)
    return { status: "skipped", ownerKey: null, reason: "missing-context" };
  if (action.isStale())
    return { status: "skipped", ownerKey: action.ownerKey, reason: "stale-owner" };

  const dto = await (client.unpinFolderItem ?? defaultUnpinFolderItem)(
    buildMessengerRequestOptions(runtimeContext, clientOptions, signal),
    folderItemUuid,
  );
  if (action.isStale())
    return { status: "skipped", ownerKey: action.ownerKey, reason: "stale-owner" };

  const folderItem = adaptMessengerFolderItem(dto);
  store.getState().upsertFolderItem(action.ownerKey, folderItem);
  return { status: "applied", ownerKey: action.ownerKey, folderItem };
}

export async function runWorkspaceStreamNotificationUpdate(
  options: RunWorkspaceStreamNotificationUpdateOptions,
): Promise<MessengerStreamActionResult> {
  const runtimeOptions = currentRuntimeActionOptions();
  if (runtimeOptions == null) return skippedMissingContext();
  return updateMessengerStreamNotificationMode({
    ...runtimeOptions,
    streamUuid: options.streamUuid,
    notificationMode: options.notificationMode,
  });
}

export async function runWorkspaceStreamRenameRequest(
  options: RunWorkspaceStreamRenameRequestOptions,
): Promise<MessengerStreamActionResult> {
  const runtimeOptions = currentRuntimeActionOptions();
  const name = normalizeActionName(options.name);
  if (runtimeOptions == null || name == null) return skippedMissingContext();
  return renameMessengerStream({
    ...runtimeOptions,
    streamUuid: options.streamUuid,
    name,
  });
}

export async function runWorkspaceStreamKeySharingUpdate(
  options: StreamKeySharingUpdate,
): Promise<MessengerStreamActionResult> {
  const runtimeOptions = currentRuntimeActionOptions();
  if (runtimeOptions == null) return skippedMissingContext();
  return updateMessengerStreamKeySharing({ ...runtimeOptions, ...options });
}

export async function runWorkspaceStreamArchive(
  options: RunWorkspaceStreamArchiveOptions,
): Promise<MessengerStreamActionResult> {
  const runtimeOptions = currentRuntimeActionOptions();
  if (runtimeOptions == null) return skippedMissingContext();
  return archiveMessengerStream({ ...runtimeOptions, streamUuid: options.streamUuid });
}

export async function runWorkspaceStreamUnarchive(
  options: RunWorkspaceStreamUnarchiveOptions,
): Promise<MessengerStreamActionResult> {
  const runtimeOptions = currentRuntimeActionOptions();
  if (runtimeOptions == null) return skippedMissingContext();
  return unarchiveMessengerStream({ ...runtimeOptions, streamUuid: options.streamUuid });
}

export async function runWorkspaceCreateTopicRequest(
  options: RunWorkspaceCreateTopicRequestOptions,
): Promise<MessengerTopicActionResult> {
  const runtimeOptions = currentRuntimeActionOptions();
  const name = normalizeActionName(options.name);
  if (runtimeOptions == null || name == null) return skippedMissingContext();
  return createMessengerTopic({
    ...runtimeOptions,
    streamUuid: options.streamUuid,
    name,
  });
}

export async function runWorkspaceTopicRenameRequest(
  options: RunWorkspaceTopicRenameRequestOptions,
): Promise<MessengerTopicActionResult> {
  const runtimeOptions = currentRuntimeActionOptions();
  const name = normalizeActionName(options.name);
  if (runtimeOptions == null || name == null) return skippedMissingContext();
  return renameMessengerTopic({
    ...runtimeOptions,
    topicUuid: options.topicUuid,
    name,
  });
}

export async function runWorkspaceTopicDoneToggle(
  options: RunWorkspaceTopicDoneToggleOptions,
): Promise<MessengerTopicActionResult> {
  const runtimeOptions = currentRuntimeActionOptions();
  if (runtimeOptions == null) return skippedMissingContext();
  return toggleMessengerTopicDone({
    ...runtimeOptions,
    topicUuid: options.topicUuid,
  });
}

export async function runWorkspaceTopicNotificationUpdate(
  options: RunWorkspaceTopicNotificationUpdateOptions,
): Promise<MessengerTopicActionResult> {
  const runtimeOptions = currentRuntimeActionOptions();
  if (runtimeOptions == null) return skippedMissingContext();
  return setMessengerTopicNotificationMode({
    ...runtimeOptions,
    topicUuid: options.topicUuid,
    notificationMode: options.notificationMode,
  });
}

export async function runWorkspaceFolderAssignmentToggle(
  options: RunWorkspaceFolderAssignmentToggleOptions,
): Promise<MessengerFolderItemActionResult> {
  const runtimeOptions = currentRuntimeActionOptions();
  if (runtimeOptions == null) return skippedMissingContext();
  if (options.assigned) {
    return createMessengerFolderItem({
      ...runtimeOptions,
      folderUuid: options.folderUuid,
      streamUuid: options.streamUuid,
      chatType: options.chatType,
    });
  }
  if (options.folderItemUuid == null) return skippedMissingContext();
  return deleteMessengerFolderItem({
    ...runtimeOptions,
    folderItemUuid: options.folderItemUuid,
  });
}

export async function runWorkspaceFolderItemPinToggle(
  options: RunWorkspaceFolderItemPinToggleOptions,
): Promise<MessengerFolderItemActionResult> {
  const runtimeOptions = currentRuntimeActionOptions();
  if (runtimeOptions == null) return skippedMissingContext();
  const action = options.pinned ? pinMessengerFolderItem : unpinMessengerFolderItem;
  return action({
    ...runtimeOptions,
    folderItemUuid: options.folderItemUuid,
  });
}
