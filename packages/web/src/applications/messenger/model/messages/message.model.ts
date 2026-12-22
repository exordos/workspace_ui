import { createStore } from "zustand";
import { parseMessengerConversationId } from "~/applications/messenger/model/messenger-ids.lib";
import type {
  MessengerConversationId,
  MessengerMessage,
  MessengerPendingOwnReactionOperation,
  MessengerPendingOwnReactionsByName,
  MessengerOwnReactionProjectionRow,
  MessengerOwnReactionUuidsByName,
  MessengerReactionCountsByName,
  MessengerUuid,
} from "~/applications/messenger/model/messenger.types";
import { createWorkspaceSessionStore } from "~/entities/workspace-auth/workspace-auth-session-store.lib";
import { logStoreAction } from "~/shared/lib/logger";
import { reconcileWorkspacePollSnapshot } from "~/shared/lib/workspace-messenger-poll-snapshot";
import {
  conversationBucketsForWorkspaceMessage,
  compareWorkspaceMessages,
  EMPTY_WORKSPACE_MESSAGE_IDS,
  EMPTY_WORKSPACE_MESSAGES,
  insertSortedWorkspaceMessageId,
  mergeSortedWorkspaceMessageIds,
  removeWorkspaceMessageId,
} from "./message-workspace-order.lib";
import type {
  WorkspaceConversationWindow,
  WorkspaceConversationWindowBoundary,
  WorkspaceConversationWindowPageDirection,
  WorkspaceConversationMessagesStatus,
  WorkspaceMessageReadBoundaryAnchor,
  WorkspaceMessageStoreData,
  WorkspaceMessageStoreState,
  WorkspaceOptimisticMessageReadChange,
  WorkspaceScopedMessageMutationOptions,
} from "./message.model.types";

export type {
  WorkspaceConversationWindow,
  WorkspaceConversationWindowBoundary,
  WorkspaceConversationWindowMode,
  WorkspaceConversationWindowPageDirection,
  WorkspaceConversationWindowPageMergeInput,
  WorkspaceConversationWindowReplaceInput,
  WorkspaceConversationMessagesStatus,
  WorkspaceConversationWindowMarkers,
  WorkspaceMessageEditPatch,
  WorkspaceMessageStoreData,
  WorkspaceMessageStoreState,
  WorkspaceMessageReadScope,
  WorkspaceOptimisticMessageReadChange,
  WorkspaceScopedMessageMutationOptions,
} from "./message.model.types";

const EMPTY_MESSAGES_BY_ID: Record<MessengerUuid, MessengerMessage> = {};
const EMPTY_CONVERSATION_WINDOWS_BY_ID: Record<
  MessengerConversationId,
  WorkspaceConversationWindow
> = {};
const EMPTY_MESSAGES_LOADING_BY_CONVERSATION_ID: Record<MessengerConversationId, boolean> = {};
const EMPTY_MESSAGES_ERROR_BY_CONVERSATION_ID: Record<MessengerConversationId, string | null> = {};
const EMPTY_MESSAGE_MUTATION_REVISIONS_BY_ID: Record<MessengerUuid, number> = {};
const EMPTY_DELETED_MESSAGE_REVISIONS_BY_ID: Record<MessengerUuid, number> = {};
const EMPTY_MESSAGE_PLACEMENT_REVISIONS_BY_ID: Record<MessengerUuid, number> = {};

const EMPTY_STATUS: WorkspaceConversationMessagesStatus = {
  loading: false,
  error: null,
  nextPageMarker: null,
  hasMore: false,
};

function omitConversationRecords<T>(
  record: Record<MessengerConversationId, T>,
  removedConversationIds: ReadonlySet<MessengerConversationId>,
): Record<MessengerConversationId, T> {
  return Object.fromEntries(
    Object.entries(record).filter(
      ([conversationId]) => !removedConversationIds.has(conversationId),
    ),
  );
}

// Fresh backend snapshots do not always include the current user's reaction
// projection. Preserve it across snapshot merges so UI highlighting and remove
// actions keep their reaction UUIDs.
function mergeWorkspaceMessageSnapshot(
  previousMessage: MessengerMessage | undefined,
  incomingMessage: MessengerMessage,
): MessengerMessage {
  const incomingSnapshot = {
    ...incomingMessage,
    optimisticReactionUserUuidsByEmojiName: undefined,
  };
  if (previousMessage == null) return incomingSnapshot;

  const poll = reconcileWorkspacePollSnapshot(previousMessage, incomingSnapshot);
  if (poll != null) {
    incomingSnapshot.payload = poll.payload;
    incomingSnapshot.pollState = poll.pollState;
    incomingSnapshot.updatedAt = poll.updatedAt ?? previousMessage.updatedAt;
  }
  const incomingOwnProjection = incomingSnapshot.ownReactionUuidsByEmojiName;
  if (Object.keys(incomingOwnProjection).length > 0) return incomingSnapshot;

  return {
    ...incomingSnapshot,
    ownReactionUuidsByEmojiName: previousMessage.ownReactionUuidsByEmojiName,
    pendingOwnReactionsByEmojiName: previousMessage.pendingOwnReactionsByEmojiName,
  };
}

function indexOwnReactions(rows: readonly MessengerOwnReactionProjectionRow[]) {
  const byMessage = new Map<MessengerUuid, MessengerOwnReactionUuidsByName>();
  for (const { messageUuid, emojiName, reactionUuid } of rows) {
    if (emojiName.trim().length === 0) continue;
    const reactions = byMessage.get(messageUuid) ?? {};
    reactions[emojiName] = reactionUuid;
    byMessage.set(messageUuid, reactions);
  }
  return byMessage;
}

// Copy reaction aggregates at the store boundary so external callers cannot
// mutate message.reactions after an event is applied.
function cloneReactionAggregate(
  aggregate: MessengerReactionCountsByName,
): MessengerReactionCountsByName {
  return { ...aggregate };
}

function clonePendingOwnReactions(
  pending: MessengerPendingOwnReactionsByName | undefined,
): MessengerPendingOwnReactionsByName {
  return pending == null ? {} : { ...pending };
}

function setReactionCount(
  reactions: MessengerReactionCountsByName,
  emojiName: string,
  count: number,
): MessengerReactionCountsByName {
  const nextReactions = { ...reactions };
  if (count <= 0) {
    delete nextReactions[emojiName];
  } else {
    nextReactions[emojiName] = count;
  }
  return nextReactions;
}

function optimisticReactionCount(
  currentCount: number,
  operation: MessengerPendingOwnReactionOperation,
): number {
  return operation === "add" ? currentCount + 1 : Math.max(0, currentCount - 1);
}

function optimisticReactionUserUuids(
  previousUserUuids: readonly MessengerUuid[] | null,
  previousCount: number,
  operation: MessengerPendingOwnReactionOperation,
  currentUserUuid: MessengerUuid,
): readonly MessengerUuid[] | null {
  if (previousUserUuids == null) {
    return operation === "add" && previousCount === 0 ? [currentUserUuid] : null;
  }
  if (operation === "remove") {
    return previousUserUuids.filter((userUuid) => userUuid !== currentUserUuid);
  }
  return previousUserUuids.includes(currentUserUuid)
    ? previousUserUuids
    : [...previousUserUuids, currentUserUuid];
}

function createEmptyWorkspaceMessageData(): WorkspaceMessageStoreData {
  return {
    ownerKey: null,
    messagesById: EMPTY_MESSAGES_BY_ID,
    conversationWindowsById: EMPTY_CONVERSATION_WINDOWS_BY_ID,
    messagesLoadingByConversationId: EMPTY_MESSAGES_LOADING_BY_CONVERSATION_ID,
    messagesErrorByConversationId: EMPTY_MESSAGES_ERROR_BY_CONVERSATION_ID,
    starredPendingByMessageId: {},
    messageMutationRevision: 0,
    messageMutationRevisionById: EMPTY_MESSAGE_MUTATION_REVISIONS_BY_ID,
    deletedMessageRevisionById: EMPTY_DELETED_MESSAGE_REVISIONS_BY_ID,
    messagePlacementRevisionById: EMPTY_MESSAGE_PLACEMENT_REVISIONS_BY_ID,
  };
}

function messageFitsWindowBounds(
  window: WorkspaceConversationWindow,
  message: MessengerMessage,
  messagesById: Record<MessengerUuid, MessengerMessage>,
): boolean {
  const oldest = window.messageUuids
    .map((messageUuid) => messagesById[messageUuid])
    .find((candidate): candidate is MessengerMessage => candidate != null);
  const newest = [...window.messageUuids]
    .reverse()
    .map((messageUuid) => messagesById[messageUuid])
    .find((candidate): candidate is MessengerMessage => candidate != null);
  if (oldest == null || newest == null) {
    return window.beforePageMarker == null && window.afterPageMarker == null;
  }
  if (compareWorkspaceMessages(message, oldest) < 0) return window.beforePageMarker == null;
  if (compareWorkspaceMessages(message, newest) > 0) return window.afterPageMarker == null;
  return true;
}

function shouldInsertLiveMessageIntoWindow(
  window: WorkspaceConversationWindow,
  message: MessengerMessage,
  messagesById: Record<MessengerUuid, MessengerMessage>,
): boolean {
  return (
    !window.messageUuids.includes(message.uuid) &&
    messageFitsWindowBounds(window, message, messagesById)
  );
}

function moveMessageBetweenLoadedWindows(
  windows: WorkspaceMessageStoreData["conversationWindowsById"],
  previousMessage: MessengerMessage,
  message: MessengerMessage,
  messagesById: WorkspaceMessageStoreData["messagesById"],
): WorkspaceMessageStoreData["conversationWindowsById"] {
  let nextWindows = windows;
  const destinations = new Set(
    conversationBucketsForWorkspaceMessage(message, {
      includeStreamConversation: true,
    }),
  );
  const affected = new Set([
    ...conversationBucketsForWorkspaceMessage(previousMessage, {
      includeStreamConversation: true,
    }),
    ...destinations,
  ]);
  for (const id of affected) {
    const window = windows[id];
    if (window == null) continue;
    let messageUuids = window.messageUuids;
    if (destinations.has(id)) {
      if (shouldInsertLiveMessageIntoWindow(window, message, messagesById)) {
        messageUuids = insertSortedWorkspaceMessageId(
          messageUuids,
          message,
          messagesById,
          previousMessage,
        );
      }
    } else if (messageUuids.includes(message.uuid)) {
      messageUuids = removeWorkspaceMessageId(messageUuids, message.uuid);
    }
    if (messageUuids === window.messageUuids) continue;
    if (nextWindows === windows) nextWindows = { ...windows };
    nextWindows[id] = {
      ...window,
      messageUuids,
      revision: nextWindowRevision(window),
    };
  }
  return nextWindows;
}

function mergeSnapshotMessages(
  state: WorkspaceMessageStoreData,
  conversationId: MessengerConversationId,
  messages: readonly MessengerMessage[],
  capturedMutationRevision: number,
): { messagesById: Record<MessengerUuid, MessengerMessage>; acceptedMessages: MessengerMessage[] } {
  const messagesById = { ...state.messagesById };
  const acceptedMessages: MessengerMessage[] = [];
  for (const message of messages) {
    if ((state.deletedMessageRevisionById[message.uuid] ?? 0) > capturedMutationRevision) {
      continue;
    }
    if ((state.messageMutationRevisionById[message.uuid] ?? 0) > capturedMutationRevision) {
      const currentMessage = state.messagesById[message.uuid];
      if (
        currentMessage != null &&
        conversationBucketsForWorkspaceMessage(currentMessage, {
          includeStreamConversation: true,
        }).includes(conversationId)
      ) {
        acceptedMessages.push(currentMessage);
      }
      continue;
    }
    messagesById[message.uuid] = mergeWorkspaceMessageSnapshot(messagesById[message.uuid], message);
    acceptedMessages.push(message);
  }
  return { messagesById, acceptedMessages };
}

function liveMessagesForWindow(
  state: WorkspaceMessageStoreData,
  conversationId: MessengerConversationId,
  previousWindow: WorkspaceConversationWindow | undefined,
  serverWindow: WorkspaceConversationWindow,
  capturedMutationRevision: number,
): MessengerMessage[] {
  const serverMessageUuids = new Set(serverWindow.messageUuids);
  const candidateUuids = new Set(previousWindow?.messageUuids ?? []);
  for (const message of Object.values(state.messagesById)) {
    if ((state.messageMutationRevisionById[message.uuid] ?? 0) <= capturedMutationRevision) {
      continue;
    }
    if (
      conversationBucketsForWorkspaceMessage(message, {
        includeStreamConversation: true,
      }).includes(conversationId)
    ) {
      candidateUuids.add(message.uuid);
    }
  }

  return [...candidateUuids]
    .filter(
      (messageUuid) =>
        !serverMessageUuids.has(messageUuid) &&
        (state.messageMutationRevisionById[messageUuid] ?? 0) > 0 &&
        (state.deletedMessageRevisionById[messageUuid] ?? 0) === 0,
    )
    .map((messageUuid) => state.messagesById[messageUuid])
    .filter(
      (message): message is MessengerMessage =>
        message != null && messageFitsWindowBounds(serverWindow, message, state.messagesById),
    );
}

function nextWindowRevision(window: WorkspaceConversationWindow | undefined): number {
  return (window?.revision ?? 0) + 1;
}

// Снимает рядом идентичность окна, маркер и UUID края выбранной стороны.
export function captureWorkspaceConversationWindowBoundary(
  window: WorkspaceConversationWindow | null | undefined,
  direction: WorkspaceConversationWindowPageDirection,
): WorkspaceConversationWindowBoundary | null {
  if (window == null) return null;
  const before = direction === "before";
  const pageMarker = before ? window.beforePageMarker : window.afterPageMarker;
  if (pageMarker == null) return null;
  const edgeMessageUuid = before ? window.messageUuids[0] : window.messageUuids.at(-1);
  return {
    generation: window.generation,
    direction,
    pageMarker,
    edgeMessageUuid: edgeMessageUuid ?? null,
  };
}

/**
 * Flip every loaded unread message of the anchor's topic up to and including the
 * anchor. Returns the previous and projected rows so the caller can roll back.
 */
function readMessagesUpTo(
  set: (
    updater: (
      state: WorkspaceMessageStoreState,
    ) => Partial<WorkspaceMessageStoreState> | WorkspaceMessageStoreState,
  ) => void,
  messageUuid: MessengerUuid,
  options: WorkspaceScopedMessageMutationOptions | undefined,
  confirmation?: { anchor: WorkspaceMessageReadBoundaryAnchor; capturedMutationRevision?: number },
): { previousMessages: MessengerMessage[]; projectedMessages: MessengerMessage[] } {
  const change: { previousMessages: MessengerMessage[]; projectedMessages: MessengerMessage[] } = {
    previousMessages: [],
    projectedMessages: [],
  };

  set((state) => {
    const currentAnchor = state.messagesById[messageUuid];
    const anchor = confirmation?.anchor ?? currentAnchor;
    if (anchor == null) return state;

    const candidateMessageIds = new Set<MessengerUuid>();
    const conversationIds = options?.conversationIds;
    if (conversationIds == null) {
      for (const candidateMessageUuid of Object.keys(state.messagesById)) {
        candidateMessageIds.add(candidateMessageUuid);
      }
    } else {
      for (const conversationId of conversationIds) {
        for (const candidateMessageUuid of state.conversationWindowsById[conversationId]
          ?.messageUuids ?? EMPTY_WORKSPACE_MESSAGE_IDS) {
          candidateMessageIds.add(candidateMessageUuid);
        }
      }
    }

    // The confirmed UUID itself remains read even if its canonical topic has changed.
    if (confirmation != null) candidateMessageIds.add(messageUuid);
    const previousMessages = [...candidateMessageIds]
      .map((candidateMessageUuid) => state.messagesById[candidateMessageUuid])
      .filter(
        (message): message is MessengerMessage =>
          message != null &&
          ((confirmation != null && message.uuid === messageUuid) ||
            (!message.read &&
              message.streamUuid === anchor.streamUuid &&
              message.topicUuid === anchor.topicUuid &&
              compareWorkspaceMessages(message, anchor) <= 0)),
      );
    // A read can precede history for this UUID without supplying an authoritative body.
    const observesUnknownAnchor =
      confirmation != null &&
      currentAnchor == null &&
      state.deletedMessageRevisionById[messageUuid] == null &&
      (confirmation.capturedMutationRevision == null ||
        (state.messageMutationRevisionById[messageUuid] ?? 0) <=
          confirmation.capturedMutationRevision);
    if (previousMessages.length === 0 && !observesUnknownAnchor) return state;

    const nextMessagesById = { ...state.messagesById };
    const nextMutationRevisionById = { ...state.messageMutationRevisionById };
    const mutationRevision = state.messageMutationRevision + 1;
    if (observesUnknownAnchor) nextMutationRevisionById[messageUuid] = mutationRevision;
    for (const message of previousMessages) {
      const projectedMessage = { ...message, read: true };
      nextMessagesById[message.uuid] = projectedMessage;
      nextMutationRevisionById[message.uuid] = mutationRevision;
      change.previousMessages.push(message);
      change.projectedMessages.push(projectedMessage);
    }
    return {
      messagesById: nextMessagesById,
      messageMutationRevision: mutationRevision,
      messageMutationRevisionById: nextMutationRevisionById,
    };
  });

  return change;
}

const messageStores = createWorkspaceSessionStore((ownerKey) => {
  const removedStreamUuids = new Set<MessengerUuid>();
  const keepMessagesOutsideRemovedStreams = (messages: readonly MessengerMessage[]) =>
    messages.filter((message) => !removedStreamUuids.has(message.streamUuid));
  const isRemovedStreamConversation = (conversationId: MessengerConversationId) => {
    const parsed = parseMessengerConversationId(conversationId);
    return parsed != null && removedStreamUuids.has(parsed.streamUuid);
  };
  return createStore<WorkspaceMessageStoreState>((set, get) => ({
    ...createEmptyWorkspaceMessageData(),
    ownerKey,

    setOwner(ownerKey, preserveExisting) {
      set((state) => {
        if (state.ownerKey === ownerKey) {
          if (ownerKey != null || preserveExisting) return state;
          removedStreamUuids.clear();
          return createEmptyWorkspaceMessageData();
        }
        if (state.ownerKey == null && ownerKey != null && preserveExisting) {
          return { ...state, ownerKey };
        }
        removedStreamUuids.clear();
        return { ...createEmptyWorkspaceMessageData(), ownerKey };
      });
    },

    beginStarredMessageAction(messageUuid, generation, starred) {
      let token: symbol | null = null;
      set((state) => {
        if (state.starredPendingByMessageId[messageUuid]?.generation === generation) return state;
        token = Symbol("starred message action");
        return {
          starredPendingByMessageId: {
            ...state.starredPendingByMessageId,
            [messageUuid]: { generation, token, starred },
          },
        };
      });
      return token;
    },

    finishStarredMessageAction(messageUuid, token) {
      set((state) => {
        if (state.starredPendingByMessageId[messageUuid]?.token !== token) return state;
        const starredPendingByMessageId = { ...state.starredPendingByMessageId };
        delete starredPendingByMessageId[messageUuid];
        return { starredPendingByMessageId };
      });
    },

    replaceConversationWindow(input) {
      logStoreAction("workspaceMessage", "replaceConversationWindow", {
        conversationId: input.conversationId,
        messages: input.messages.length,
      });
      let appliedWindow: WorkspaceConversationWindow | null = null;
      set((state) => {
        const previousWindow = state.conversationWindowsById[input.conversationId];
        const currentRevision = previousWindow?.revision ?? 0;
        const expectedRevisionMatches =
          input.expectedRevision == null
            ? previousWindow == null
            : input.expectedRevision === currentRevision;
        if (!expectedRevisionMatches || isRemovedStreamConversation(input.conversationId))
          return state;

        const { messagesById, acceptedMessages } = mergeSnapshotMessages(
          state,
          input.conversationId,
          keepMessagesOutsideRemovedStreams(input.messages),
          input.capturedMutationRevision,
        );
        const revision = nextWindowRevision(previousWindow);
        const serverWindow: WorkspaceConversationWindow = {
          generation: Symbol("conversation window"),
          mode: input.mode,
          anchorMessageUuid: input.anchorMessageUuid,
          messageUuids: mergeSortedWorkspaceMessageIds(
            EMPTY_WORKSPACE_MESSAGE_IDS,
            acceptedMessages,
            messagesById,
          ),
          beforePageMarker: input.markers.beforePageMarker,
          afterPageMarker: input.markers.afterPageMarker,
          revision,
        };
        const retainedLiveMessages = liveMessagesForWindow(
          { ...state, messagesById },
          input.conversationId,
          previousWindow,
          serverWindow,
          input.capturedMutationRevision,
        );
        appliedWindow = {
          ...serverWindow,
          messageUuids: mergeSortedWorkspaceMessageIds(
            serverWindow.messageUuids,
            retainedLiveMessages,
            messagesById,
          ),
        };
        return {
          messagesById,
          conversationWindowsById: {
            ...state.conversationWindowsById,
            [input.conversationId]: appliedWindow,
          },
          messagesLoadingByConversationId: {
            ...state.messagesLoadingByConversationId,
            [input.conversationId]: false,
          },
          messagesErrorByConversationId: {
            ...state.messagesErrorByConversationId,
            [input.conversationId]: null,
          },
        };
      });
      return appliedWindow;
    },

    mergeConversationWindowPage(input) {
      const { direction, generation, pageMarker, edgeMessageUuid } = input.boundary;
      logStoreAction("workspaceMessage", "mergeConversationWindowPage", {
        conversationId: input.conversationId,
        direction,
        messages: input.messages.length,
      });
      let appliedWindow: WorkspaceConversationWindow | null = null;
      set((state) => {
        const previousWindow = state.conversationWindowsById[input.conversationId];
        const currentBoundary = captureWorkspaceConversationWindowBoundary(
          previousWindow,
          direction,
        );
        if (
          previousWindow == null ||
          currentBoundary?.generation !== generation ||
          currentBoundary.pageMarker !== pageMarker ||
          currentBoundary.edgeMessageUuid !== edgeMessageUuid ||
          isRemovedStreamConversation(input.conversationId)
        ) {
          return state;
        }

        const { messagesById, acceptedMessages } = mergeSnapshotMessages(
          state,
          input.conversationId,
          keepMessagesOutsideRemovedStreams(input.messages),
          input.capturedMutationRevision,
        );
        const revision = nextWindowRevision(previousWindow);
        const mergedWindow: WorkspaceConversationWindow = {
          ...previousWindow,
          messageUuids: mergeSortedWorkspaceMessageIds(
            previousWindow.messageUuids,
            acceptedMessages,
            messagesById,
          ),
          beforePageMarker:
            direction === "before" ? input.pageMarker : previousWindow.beforePageMarker,
          afterPageMarker:
            direction === "after" ? input.pageMarker : previousWindow.afterPageMarker,
          revision,
        };
        // Recheck live bodies against the expanded bounds, including a newly reached tail.
        const retainedLiveMessages = liveMessagesForWindow(
          { ...state, messagesById },
          input.conversationId,
          previousWindow,
          mergedWindow,
          input.capturedMutationRevision,
        );
        appliedWindow = {
          ...mergedWindow,
          messageUuids: mergeSortedWorkspaceMessageIds(
            mergedWindow.messageUuids,
            retainedLiveMessages,
            messagesById,
          ),
        };
        return {
          messagesById,
          conversationWindowsById: {
            ...state.conversationWindowsById,
            [input.conversationId]: appliedWindow,
          },
        };
      });
      return appliedWindow;
    },

    applyLiveCreatedMessage(message) {
      get().applyLiveCreatedMessages([message]);
    },

    applyLiveCreatedMessages(messages) {
      const accepted = keepMessagesOutsideRemovedStreams(messages);
      if (accepted.length === 0) return;
      logStoreAction("workspaceMessage", "applyLiveCreatedMessages", { count: accepted.length });
      set((state) => {
        const messagesById = { ...state.messagesById };
        const messageMutationRevisionById = { ...state.messageMutationRevisionById };
        const deletedMessageRevisionById = { ...state.deletedMessageRevisionById };
        let conversationWindowsById = state.conversationWindowsById;
        let mutationRevision = state.messageMutationRevision;
        for (const message of accepted) {
          const previous = messagesById[message.uuid];
          messagesById[message.uuid] = mergeWorkspaceMessageSnapshot(previous, message);
          mutationRevision += 1;
          messageMutationRevisionById[message.uuid] = mutationRevision;
          delete deletedMessageRevisionById[message.uuid];
          for (const conversationId of conversationBucketsForWorkspaceMessage(message, {
            includeStreamConversation: true,
          })) {
            const window = conversationWindowsById[conversationId];
            if (window == null || !shouldInsertLiveMessageIntoWindow(window, message, messagesById))
              continue;
            if (conversationWindowsById === state.conversationWindowsById)
              conversationWindowsById = { ...state.conversationWindowsById };
            conversationWindowsById[conversationId] = {
              ...window,
              messageUuids: insertSortedWorkspaceMessageId(
                window.messageUuids,
                message,
                messagesById,
                previous,
              ),
              revision: nextWindowRevision(window),
            };
          }
        }
        return {
          messagesById,
          conversationWindowsById,
          messageMutationRevision: mutationRevision,
          messageMutationRevisionById,
          deletedMessageRevisionById,
        };
      });
    },

    applyLiveKnownBodyMutation(message, capturedMutationRevision, source) {
      if (removedStreamUuids.has(message.streamUuid)) return false;
      logStoreAction("workspaceMessage", "applyLiveKnownBodyMutation", {
        messageUuid: message.uuid,
      });
      let applied: MessengerMessage | null | false = false;
      set((state) => {
        if (
          capturedMutationRevision != null &&
          ((state.messageMutationRevisionById[message.uuid] ?? 0) > capturedMutationRevision ||
            (state.deletedMessageRevisionById[message.uuid] ?? 0) > capturedMutationRevision)
        ) {
          return state;
        }
        const mutationRevision = state.messageMutationRevision + 1;
        const previousMessage = state.messagesById[message.uuid];
        const moved =
          previousMessage != null &&
          (previousMessage.streamUuid !== message.streamUuid ||
            previousMessage.topicUuid !== message.topicUuid);
        let merged: MessengerMessage | null = null;
        if (source === "poll-response") {
          if (
            previousMessage == null ||
            moved ||
            state.deletedMessageRevisionById[message.uuid] != null
          )
            return state;
          const poll = reconcileWorkspacePollSnapshot(previousMessage, message);
          if (
            poll == null ||
            (previousMessage.payload === poll.payload &&
              previousMessage.pollState === poll.pollState)
          )
            return state;
          merged = {
            ...previousMessage,
            ...poll,
            updatedAt: poll.updatedAt ?? previousMessage.updatedAt,
          };
        } else if (previousMessage != null) {
          merged = mergeWorkspaceMessageSnapshot(previousMessage, message);
        }
        const messagesById =
          merged == null ? state.messagesById : { ...state.messagesById, [message.uuid]: merged };
        let conversationWindowsById = state.conversationWindowsById;
        if (moved) {
          conversationWindowsById = moveMessageBetweenLoadedWindows(
            state.conversationWindowsById,
            previousMessage,
            message,
            messagesById,
          );
        }
        // Capture the body before subscribers can synchronously publish a newer update.
        applied = merged;
        return {
          conversationWindowsById,
          messagesById,
          messageMutationRevision: mutationRevision,
          messageMutationRevisionById: {
            ...state.messageMutationRevisionById,
            [message.uuid]: mutationRevision,
          },
          messagePlacementRevisionById: moved
            ? { ...state.messagePlacementRevisionById, [message.uuid]: mutationRevision }
            : state.messagePlacementRevisionById,
        };
      });
      return applied;
    },

    upsertMessageBodyFromSnapshot(message, capturedMutationRevision) {
      if (removedStreamUuids.has(message.streamUuid)) return false;
      let applied = false;
      set((state) => {
        if (
          (state.messageMutationRevisionById[message.uuid] ?? 0) > capturedMutationRevision ||
          (state.deletedMessageRevisionById[message.uuid] ?? 0) > capturedMutationRevision
        ) {
          return state;
        }
        applied = true;
        return {
          messagesById: {
            ...state.messagesById,
            [message.uuid]: mergeWorkspaceMessageSnapshot(
              state.messagesById[message.uuid],
              message,
            ),
          },
        };
      });
      return applied;
    },

    removeMessageFromSnapshot(messageUuid, capturedMutationRevision) {
      let applied = false;
      set((state) => {
        if (
          (state.messageMutationRevisionById[messageUuid] ?? 0) > capturedMutationRevision ||
          (state.deletedMessageRevisionById[messageUuid] ?? 0) > capturedMutationRevision
        ) {
          return state;
        }
        applied = true;
        const conversationWindowsById = { ...state.conversationWindowsById };
        for (const [conversationId, window] of Object.entries(state.conversationWindowsById)) {
          if (!window.messageUuids.includes(messageUuid)) continue;
          conversationWindowsById[conversationId] = {
            ...window,
            messageUuids: removeWorkspaceMessageId(window.messageUuids, messageUuid),
            revision: nextWindowRevision(window),
          };
        }
        const mutationRevision = state.messageMutationRevision + 1;
        const messagesById = { ...state.messagesById };
        delete messagesById[messageUuid];
        return {
          messagesById,
          conversationWindowsById,
          messageMutationRevision: mutationRevision,
          messageMutationRevisionById: {
            ...state.messageMutationRevisionById,
            [messageUuid]: mutationRevision,
          },
          deletedMessageRevisionById: {
            ...state.deletedMessageRevisionById,
            [messageUuid]: mutationRevision,
          },
          messagePlacementRevisionById: {
            ...state.messagePlacementRevisionById,
            [messageUuid]: mutationRevision,
          },
        };
      });
      return applied;
    },

    applyMessageEdit(messageUuid, patch) {
      logStoreAction("workspaceMessage", "applyMessageEdit", { messageUuid });
      set((state) => {
        const message = state.messagesById[messageUuid];
        if (message == null) return state;

        return {
          messagesById: {
            ...state.messagesById,
            [messageUuid]: {
              ...message,
              payload: { kind: "markdown", content: patch.markdown },
              updatedAt: patch.updatedAt ?? message.updatedAt,
            },
          },
        };
      });
    },

    applyOwnMessageReactions(messageUuids, rows) {
      logStoreAction("workspaceMessage", "applyOwnMessageReactions", {
        count: messageUuids.length,
      });
      const byMessage = indexOwnReactions(rows);
      set((state) => {
        let messagesById = state.messagesById;
        // A missing row clears stale reactions only inside the requested window.
        for (const uuid of messageUuids) {
          const message = messagesById[uuid];
          if (message == null) continue;
          const previous = message.ownReactionUuidsByEmojiName;
          const next = byMessage.get(uuid) ?? {};
          const names = Object.keys(previous);
          if (
            names.length === Object.keys(next).length &&
            names.every((name) => previous[name] === next[name])
          )
            continue;

          if (messagesById === state.messagesById) messagesById = { ...messagesById };
          messagesById[uuid] = { ...message, ownReactionUuidsByEmojiName: next };
        }
        return messagesById === state.messagesById ? state : { messagesById };
      });
    },

    setOwnMessageReaction(messageUuid, emojiName, reactionUuid) {
      logStoreAction("workspaceMessage", "setOwnMessageReaction", { messageUuid, emojiName });
      set((state) => {
        const message = state.messagesById[messageUuid];
        if (message == null || emojiName.trim().length === 0) return state;

        return {
          messagesById: {
            ...state.messagesById,
            [messageUuid]: {
              ...message,
              ownReactionUuidsByEmojiName: {
                ...message.ownReactionUuidsByEmojiName,
                [emojiName]: reactionUuid,
              },
            },
          },
        };
      });
    },

    removeOwnMessageReaction(messageUuid, emojiName) {
      logStoreAction("workspaceMessage", "removeOwnMessageReaction", { messageUuid, emojiName });
      set((state) => {
        const message = state.messagesById[messageUuid];
        if (message?.ownReactionUuidsByEmojiName[emojiName] == null) return state;

        const nextOwnReactionUuidsByEmojiName = { ...message.ownReactionUuidsByEmojiName };
        delete nextOwnReactionUuidsByEmojiName[emojiName];

        return {
          messagesById: {
            ...state.messagesById,
            [messageUuid]: {
              ...message,
              ownReactionUuidsByEmojiName: nextOwnReactionUuidsByEmojiName,
            },
          },
        };
      });
    },

    beginOptimisticOwnMessageReaction(
      messageUuid,
      emojiName,
      operation,
      requestId,
      currentUserUuid,
    ) {
      logStoreAction("workspaceMessage", "beginOptimisticOwnMessageReaction", {
        messageUuid,
        emojiName,
        operation,
      });
      set((state) => {
        const message = state.messagesById[messageUuid];
        if (message == null || emojiName.trim().length === 0) return state;

        const pending = clonePendingOwnReactions(message.pendingOwnReactionsByEmojiName);
        if (pending[emojiName] != null) return state;

        const previousCount = message.reactions[emojiName] ?? 0;
        const previousOwnReactionUuid = message.ownReactionUuidsByEmojiName[emojiName] ?? null;
        const previousReactionUserUuids = message.reactionUserUuidsByEmojiName[emojiName] ?? null;
        if (operation === "add" && previousOwnReactionUuid != null) return state;
        const nextOwnReactionUuidsByEmojiName = { ...message.ownReactionUuidsByEmojiName };
        if (operation === "remove") {
          delete nextOwnReactionUuidsByEmojiName[emojiName];
        }

        pending[emojiName] = {
          requestId,
          operation,
          previousCount,
          previousOwnReactionUuid,
        };
        const nextReactionUserUuids = optimisticReactionUserUuids(
          previousReactionUserUuids,
          previousCount,
          operation,
          currentUserUuid,
        );

        return {
          messagesById: {
            ...state.messagesById,
            [messageUuid]: {
              ...message,
              reactions: setReactionCount(
                message.reactions,
                emojiName,
                optimisticReactionCount(previousCount, operation),
              ),
              optimisticReactionUserUuidsByEmojiName: {
                ...message.optimisticReactionUserUuidsByEmojiName,
                [emojiName]: nextReactionUserUuids == null ? null : [...nextReactionUserUuids],
              },
              ownReactionUuidsByEmojiName: nextOwnReactionUuidsByEmojiName,
              pendingOwnReactionsByEmojiName: pending,
            },
          },
        };
      });
    },

    settleOptimisticOwnMessageReaction(messageUuid, emojiName, requestId) {
      logStoreAction("workspaceMessage", "settleOptimisticOwnMessageReaction", {
        messageUuid,
        emojiName,
      });
      set((state) => {
        const message = state.messagesById[messageUuid];
        const pendingAction = message?.pendingOwnReactionsByEmojiName?.[emojiName];
        if (message == null || pendingAction?.requestId !== requestId) return state;

        const pending = clonePendingOwnReactions(message.pendingOwnReactionsByEmojiName);
        delete pending[emojiName];

        return {
          messagesById: {
            ...state.messagesById,
            [messageUuid]: {
              ...message,
              pendingOwnReactionsByEmojiName: Object.keys(pending).length > 0 ? pending : undefined,
            },
          },
        };
      });
    },

    rollbackOptimisticOwnMessageReaction(messageUuid, emojiName, requestId) {
      logStoreAction("workspaceMessage", "rollbackOptimisticOwnMessageReaction", {
        messageUuid,
        emojiName,
      });
      set((state) => {
        const message = state.messagesById[messageUuid];
        const pendingAction = message?.pendingOwnReactionsByEmojiName?.[emojiName];
        if (message == null || pendingAction?.requestId !== requestId) return state;

        const pending = clonePendingOwnReactions(message.pendingOwnReactionsByEmojiName);
        delete pending[emojiName];
        const optimisticReactionUserUuidsByEmojiName = {
          ...message.optimisticReactionUserUuidsByEmojiName,
        };
        const hasUnreconciledOptimisticUsers = Object.hasOwn(
          optimisticReactionUserUuidsByEmojiName,
          emojiName,
        );
        delete optimisticReactionUserUuidsByEmojiName[emojiName];

        const nextOwnReactionUuidsByEmojiName = { ...message.ownReactionUuidsByEmojiName };
        if (pendingAction.previousOwnReactionUuid == null) {
          delete nextOwnReactionUuidsByEmojiName[emojiName];
        } else {
          nextOwnReactionUuidsByEmojiName[emojiName] = pendingAction.previousOwnReactionUuid;
        }

        return {
          messagesById: {
            ...state.messagesById,
            [messageUuid]: {
              ...message,
              reactions: hasUnreconciledOptimisticUsers
                ? setReactionCount(message.reactions, emojiName, pendingAction.previousCount)
                : message.reactions,
              optimisticReactionUserUuidsByEmojiName:
                Object.keys(optimisticReactionUserUuidsByEmojiName).length > 0
                  ? optimisticReactionUserUuidsByEmojiName
                  : undefined,
              ownReactionUuidsByEmojiName: nextOwnReactionUuidsByEmojiName,
              pendingOwnReactionsByEmojiName: Object.keys(pending).length > 0 ? pending : undefined,
            },
          },
        };
      });
    },

    applyMessageReactionAggregate(messageUuid, aggregate) {
      logStoreAction("workspaceMessage", "applyMessageReactionAggregate", { messageUuid });
      set((state) => {
        const message = state.messagesById[messageUuid];
        if (message == null) return state;

        return {
          messagesById: {
            ...state.messagesById,
            [messageUuid]: {
              ...message,
              reactions: cloneReactionAggregate(aggregate),
            },
          },
        };
      });
    },

    removeMessage(messageUuid) {
      logStoreAction("workspaceMessage", "removeMessage", { messageUuid });
      set((state) => {
        const conversationIds = Object.keys(state.conversationWindowsById);
        let conversationWindowsById = state.conversationWindowsById;
        for (const conversationId of conversationIds) {
          const window = state.conversationWindowsById[conversationId];
          if (!window?.messageUuids.includes(messageUuid)) continue;
          if (conversationWindowsById === state.conversationWindowsById) {
            conversationWindowsById = { ...state.conversationWindowsById };
          }
          conversationWindowsById[conversationId] = {
            ...window,
            messageUuids: removeWorkspaceMessageId(window.messageUuids, messageUuid),
            revision: nextWindowRevision(window),
          };
        }
        const mutationRevision = state.messageMutationRevision + 1;
        const messagesById = { ...state.messagesById };
        delete messagesById[messageUuid];
        return {
          messagesById,
          conversationWindowsById,
          messageMutationRevision: mutationRevision,
          messageMutationRevisionById: {
            ...state.messageMutationRevisionById,
            [messageUuid]: mutationRevision,
          },
          deletedMessageRevisionById: {
            ...state.deletedMessageRevisionById,
            [messageUuid]: mutationRevision,
          },
          messagePlacementRevisionById: {
            ...state.messagePlacementRevisionById,
            [messageUuid]: mutationRevision,
          },
        };
      });
    },

    markMessageRead(messageUuid, options) {
      logStoreAction("workspaceMessage", "markMessageRead", { messageUuid });
      set((state) => {
        const message = state.messagesById[messageUuid];
        if (message == null || message.read) return state;

        if (options?.conversationIds != null) {
          const messageIsVisible = options.conversationIds.some((conversationId) =>
            (
              state.conversationWindowsById[conversationId]?.messageUuids ??
              EMPTY_WORKSPACE_MESSAGE_IDS
            ).includes(messageUuid),
          );
          if (!messageIsVisible) return state;
        }

        const mutationRevision = state.messageMutationRevision + 1;
        return {
          messagesById: {
            ...state.messagesById,
            [messageUuid]: {
              ...message,
              read: true,
            },
          },
          messageMutationRevision: mutationRevision,
          messageMutationRevisionById: {
            ...state.messageMutationRevisionById,
            [messageUuid]: mutationRevision,
          },
        };
      });
    },

    markMessagesRead(messageUuids, options) {
      logStoreAction("workspaceMessage", "markMessagesRead", { messages: messageUuids.length });
      if (messageUuids.length === 0) return;
      set((state) => {
        const nextMessagesById = { ...state.messagesById };
        const nextMutationRevisionById = { ...state.messageMutationRevisionById };
        const mutationRevision = state.messageMutationRevision + 1;
        let changed = false;
        for (const messageUuid of new Set(messageUuids)) {
          const message = state.messagesById[messageUuid];
          if (message == null || message.read) continue;
          if (
            options?.conversationIds != null &&
            !options.conversationIds.some((conversationId) =>
              (
                state.conversationWindowsById[conversationId]?.messageUuids ??
                EMPTY_WORKSPACE_MESSAGE_IDS
              ).includes(messageUuid),
            )
          ) {
            continue;
          }
          nextMessagesById[messageUuid] = { ...message, read: true };
          nextMutationRevisionById[messageUuid] = mutationRevision;
          changed = true;
        }
        return changed
          ? {
              messagesById: nextMessagesById,
              messageMutationRevision: mutationRevision,
              messageMutationRevisionById: nextMutationRevisionById,
            }
          : state;
      });
    },

    markMessagesReadUpTo(messageUuid, options) {
      logStoreAction("workspaceMessage", "markMessagesReadUpTo", { messageUuid });
      return readMessagesUpTo(set, messageUuid, options).projectedMessages;
    },

    confirmMessagesReadUpTo(anchor, options, capturedMutationRevision) {
      if (removedStreamUuids.has(anchor.streamUuid)) return [];
      return readMessagesUpTo(set, anchor.uuid, options, { anchor, capturedMutationRevision })
        .projectedMessages;
    },

    beginOptimisticMessagesReadUpTo(messageUuid, options) {
      logStoreAction("workspaceMessage", "beginOptimisticMessagesReadUpTo", { messageUuid });
      return readMessagesUpTo(set, messageUuid, options);
    },

    beginOptimisticMessagesRead(scope) {
      logStoreAction("workspaceMessage", "beginOptimisticMessagesRead", { ...scope });
      const change: {
        previousMessages: MessengerMessage[];
        projectedMessages: MessengerMessage[];
      } = {
        previousMessages: [],
        projectedMessages: [],
      };

      set((state) => {
        const nextMessagesById = { ...state.messagesById };
        const nextMutationRevisionById = { ...state.messageMutationRevisionById };
        const mutationRevision = state.messageMutationRevision + 1;
        for (const message of Object.values(state.messagesById)) {
          if (
            message.read ||
            message.streamUuid !== scope.streamUuid ||
            (scope.topicUuid != null && message.topicUuid !== scope.topicUuid)
          ) {
            continue;
          }

          const projectedMessage = { ...message, read: true };
          change.previousMessages.push(message);
          change.projectedMessages.push(projectedMessage);
          nextMessagesById[message.uuid] = projectedMessage;
          nextMutationRevisionById[message.uuid] = mutationRevision;
        }

        return change.projectedMessages.length === 0
          ? state
          : {
              messagesById: nextMessagesById,
              messageMutationRevision: mutationRevision,
              messageMutationRevisionById: nextMutationRevisionById,
            };
      });

      return change satisfies WorkspaceOptimisticMessageReadChange;
    },

    rollbackOptimisticMessagesRead(change) {
      logStoreAction("workspaceMessage", "rollbackOptimisticMessagesRead", {
        messages: change.previousMessages.length,
      });
      if (change.previousMessages.length === 0) return;

      set((state) => {
        let nextMessagesById = state.messagesById;
        let nextMutationRevisionById = state.messageMutationRevisionById;
        const mutationRevision = state.messageMutationRevision + 1;
        for (let index = 0; index < change.previousMessages.length; index += 1) {
          const previousMessage = change.previousMessages[index];
          const projectedMessage = change.projectedMessages[index];
          if (
            previousMessage == null ||
            projectedMessage == null ||
            state.messagesById[previousMessage.uuid] !== projectedMessage
          ) {
            continue;
          }
          if (nextMessagesById === state.messagesById) {
            nextMessagesById = { ...state.messagesById };
            nextMutationRevisionById = { ...state.messageMutationRevisionById };
          }
          nextMessagesById[previousMessage.uuid] = previousMessage;
          nextMutationRevisionById[previousMessage.uuid] = mutationRevision;
        }
        return nextMessagesById === state.messagesById
          ? state
          : {
              messagesById: nextMessagesById,
              messageMutationRevision: mutationRevision,
              messageMutationRevisionById: nextMutationRevisionById,
            };
      });
    },

    setMessagesLoading(conversationId, loading) {
      if (isRemovedStreamConversation(conversationId)) return;
      logStoreAction("workspaceMessage", "setMessagesLoading", { conversationId, loading });
      set((state) => ({
        messagesLoadingByConversationId: {
          ...state.messagesLoadingByConversationId,
          [conversationId]: loading,
        },
      }));
    },

    setMessagesError(conversationId, error) {
      if (isRemovedStreamConversation(conversationId)) return;
      logStoreAction("workspaceMessage", "setMessagesError", { conversationId, error });
      set((state) => ({
        messagesErrorByConversationId: {
          ...state.messagesErrorByConversationId,
          [conversationId]: error,
        },
      }));
    },

    removeMessagesForStream(streamUuid) {
      logStoreAction("workspaceMessage", "removeMessagesForStream", { streamUuid });
      removedStreamUuids.add(streamUuid);
      set((state) => {
        const removedConversationIds = new Set(
          [
            ...Object.keys(state.conversationWindowsById),
            ...Object.keys(state.messagesLoadingByConversationId),
            ...Object.keys(state.messagesErrorByConversationId),
          ].filter(
            (conversationId) =>
              parseMessengerConversationId(conversationId)?.streamUuid === streamUuid,
          ),
        );
        const nextMessagesById = Object.fromEntries(
          Object.entries(state.messagesById).filter(
            ([, message]) => message.streamUuid !== streamUuid,
          ),
        );
        return {
          messagesById: nextMessagesById,
          conversationWindowsById: omitConversationRecords(
            state.conversationWindowsById,
            removedConversationIds,
          ),
          messagesLoadingByConversationId: omitConversationRecords(
            state.messagesLoadingByConversationId,
            removedConversationIds,
          ),
          messagesErrorByConversationId: omitConversationRecords(
            state.messagesErrorByConversationId,
            removedConversationIds,
          ),
        };
      });
    },

    restoreMessagesForStream(streamUuid) {
      removedStreamUuids.delete(streamUuid);
    },

    clear(options) {
      logStoreAction("workspaceMessage", "clear", {});
      if (options?.preserveRemovedStreams !== true) removedStreamUuids.clear();
      set((state) => ({
        ...createEmptyWorkspaceMessageData(),
        ownerKey: state.ownerKey,
        // Journal recovery clears projections while owner-scoped mutations continue.
        starredPendingByMessageId:
          options?.preserveRemovedStreams === true ? state.starredPendingByMessageId : {},
      }));
    },
  }));
});

export const useWorkspaceMessageStore = messageStores.useSelected; // Current screen and legacy tooling.
export const getSelectedWorkspaceMessageStore = messageStores.getSelected; // Capture the current view's store.
export const getWorkspaceMessageStoreForOwner = messageStores.getForOwner; // Fixed owner for model work.
export const reconcileWorkspaceMessageStores = messageStores.reconcile;

interface ConversationMessagesCacheEntry {
  ids: readonly MessengerUuid[];
  result: MessengerMessage[];
}

// Historical snapshots must become collectible when the store replaces its message map.
const conversationMessagesCache = new WeakMap<
  WorkspaceMessageStoreState["messagesById"],
  Map<MessengerConversationId, ConversationMessagesCacheEntry>
>();

export function selectWorkspaceMessagesForConversation(
  state: Pick<WorkspaceMessageStoreState, "messagesById" | "conversationWindowsById">,
  conversationId: MessengerConversationId,
): MessengerMessage[] {
  const messageIds =
    state.conversationWindowsById[conversationId]?.messageUuids ?? EMPTY_WORKSPACE_MESSAGE_IDS;
  if (messageIds.length === 0) return EMPTY_WORKSPACE_MESSAGES;

  let snapshotCache = conversationMessagesCache.get(state.messagesById);
  const cached = snapshotCache?.get(conversationId);
  if (cached?.ids === messageIds) {
    return cached.result;
  }

  const messages = messageIds
    .map((messageId) => state.messagesById[messageId])
    .filter((message): message is MessengerMessage => message != null);

  if (snapshotCache == null) {
    snapshotCache = new Map();
    conversationMessagesCache.set(state.messagesById, snapshotCache);
  }
  snapshotCache.set(conversationId, {
    ids: messageIds,
    result: messages,
  });
  return messages;
}

export function selectWorkspaceConversationWindow(
  state: Pick<WorkspaceMessageStoreState, "conversationWindowsById">,
  conversationId: MessengerConversationId,
): WorkspaceConversationWindow | null {
  return state.conversationWindowsById[conversationId] ?? null;
}

interface ConversationStatusCacheEntry {
  loading: boolean;
  error: string | null;
  nextPageMarker: string | null;
  hasMore: boolean;
  result: WorkspaceConversationMessagesStatus;
}

const conversationStatusCache = new WeakMap<
  WorkspaceMessageStoreState["setOwner"],
  Map<MessengerConversationId, ConversationStatusCacheEntry>
>();

export function selectWorkspaceMessageStatusForConversation(
  state: WorkspaceMessageStoreState,
  conversationId: MessengerConversationId,
): WorkspaceConversationMessagesStatus {
  const loading = state.messagesLoadingByConversationId[conversationId] === true;
  const error = state.messagesErrorByConversationId[conversationId] ?? null;
  const nextPageMarker = state.conversationWindowsById[conversationId]?.beforePageMarker ?? null;
  const hasMore = nextPageMarker != null;

  if (!loading && error == null && nextPageMarker == null && !hasMore) {
    return EMPTY_STATUS;
  }

  let ownerCache = conversationStatusCache.get(state.setOwner);
  const cached = ownerCache?.get(conversationId);
  if (
    cached?.loading === loading &&
    cached.error === error &&
    cached.nextPageMarker === nextPageMarker &&
    cached.hasMore === hasMore
  ) {
    return cached.result;
  }

  const status = {
    loading,
    error,
    nextPageMarker,
    hasMore,
  };
  if (ownerCache == null) {
    ownerCache = new Map();
    conversationStatusCache.set(state.setOwner, ownerCache);
  }
  ownerCache.set(conversationId, {
    ...status,
    result: status,
  });
  return status;
}

export function selectWorkspaceMessageById(
  state: Pick<WorkspaceMessageStoreState, "messagesById">,
  messageUuid: MessengerUuid,
): MessengerMessage | null {
  return state.messagesById[messageUuid] ?? null;
}
