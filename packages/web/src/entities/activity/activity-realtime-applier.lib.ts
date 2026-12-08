import { adaptMessengerMessage } from "~/applications/messenger/model/messages/messenger-message-adapter.lib";
import type {
  WorkspaceRealtimeEventApplier,
  WorkspaceRealtimeRuntimeContext,
  WorkspaceRealtimeRuntimeOwner,
} from "~/platform/realtime/workspace-realtime-runtime.lib";
import type { WorkspaceRealtimeEvent } from "~/shared/api/messenger.types";
import {
  useActivityStore,
  type ActivityLiveMentionMessageMutation,
  type ActivityUnreadMentionMutation,
} from "./activity.model";

export interface ActivityRealtimeApplierOptions {
  isOwnerCurrent?: (owner: WorkspaceRealtimeRuntimeOwner) => boolean;
  getViewGeneration?: () => number | undefined; // Activity still follows the selected screen.
}

function isCurrentActiveOwner(
  context: WorkspaceRealtimeRuntimeContext,
  options: ActivityRealtimeApplierOptions,
): boolean {
  return (
    context.surface === "active" &&
    context.signal?.aborted !== true &&
    (options.isOwnerCurrent?.(context.owner) ?? true)
  );
}

function activityMutationForEvent(
  event: WorkspaceRealtimeEvent,
): ActivityUnreadMentionMutation | null {
  if (event.type === "messages") {
    return {
      kind: "read-exact",
      epochVersion: event.epoch_version,
      uuids: event.messageUuids,
    };
  }

  if (event.type === "message") {
    if (event.kind === "message.deleted") {
      return {
        kind: "delete",
        epochVersion: event.epoch_version,
        uuid: event.message.uuid,
      };
    }
    if (event.kind === "message.read") {
      return {
        kind: "read-boundary",
        epochVersion: event.epoch_version,
        streamUuid: event.message.stream_uuid,
        topicUuid: event.message.topic_uuid,
        createdAt: event.message.created_at,
        uuid: event.message.uuid,
      };
    }
    if (event.message.read) {
      return {
        kind: "delete",
        epochVersion: event.epoch_version,
        uuid: event.message.uuid,
      };
    }
    if (event.message.mentioned === true) {
      return {
        kind: "upsert",
        epochVersion: event.epoch_version,
        mention: {
          uuid: event.message.uuid,
          streamUuid: event.message.stream_uuid,
          topicUuid: event.message.topic_uuid,
          createdAt: event.message.created_at,
        },
      };
    }
    return event.message.mentioned === false
      ? { kind: "delete", epochVersion: event.epoch_version, uuid: event.message.uuid }
      : null;
  }

  if (event.type === "topic" && (event.kind === "topic.read" || event.kind === "topic.deleted")) {
    return {
      kind: "clear-topic",
      epochVersion: event.epoch_version,
      streamUuid: event.topic.stream_uuid,
      topicUuid: event.topic.uuid,
    };
  }

  if (
    event.type === "stream" &&
    (event.kind === "stream.read" || event.kind === "stream.deleted")
  ) {
    return {
      kind: "clear-stream",
      epochVersion: event.epoch_version,
      streamUuid: event.stream.uuid,
    };
  }

  return null;
}

function liveMentionMessageMutationForEvent(
  event: WorkspaceRealtimeEvent,
): ActivityLiveMentionMessageMutation | null {
  if (event.type !== "message") return null;

  if (event.kind === "message.deleted") {
    return {
      kind: "delete",
      epochVersion: event.epoch_version,
      uuid: event.message.uuid,
    };
  }

  if (
    (event.kind === "message.created" || event.kind == null) &&
    event.message.mentioned === true
  ) {
    return {
      kind: "upsert",
      epochVersion: event.epoch_version,
      message: adaptMessengerMessage(event.message),
    };
  }

  return null;
}

export function createActivityRealtimeApplier(
  options: ActivityRealtimeApplierOptions = {},
): WorkspaceRealtimeEventApplier {
  let hasConnected = false;
  let refreshAfterReconnect = false;

  return {
    applyEvent(event, context) {
      if (!isCurrentActiveOwner(context, options)) return;
      if (
        event.type === "message" &&
        (event.kind === "message.updated" || event.kind === "message.deleted")
      ) {
        useActivityStore
          .getState()
          .applyStarredEvent(
            context.ownerKey,
            options.getViewGeneration?.() ?? context.owner.runtimeGeneration,
            event.message.uuid,
            event.kind === "message.deleted" ? false : event.message.starred,
          );
      }
      const mutation = activityMutationForEvent(event);
      const liveMessageMutation = liveMentionMessageMutationForEvent(event);
      if (mutation == null && liveMessageMutation == null) return;

      const store = useActivityStore.getState();
      const runtimeGeneration = options.getViewGeneration?.() ?? context.owner.runtimeGeneration;
      if (mutation != null) {
        store.applyUnreadMentionMutation(context.ownerKey, runtimeGeneration, mutation);
      }
      if (liveMessageMutation != null) {
        store.applyLiveMentionMessageMutation(
          context.ownerKey,
          runtimeGeneration,
          liveMessageMutation,
        );
      }
    },
    skipEvent() {},
    onTransportStateChange(state, context) {
      if (!isCurrentActiveOwner(context, options)) return;

      if (state.mode === "reconnecting" || (state.mode === "catching_up" && hasConnected)) {
        refreshAfterReconnect = true;
        return;
      }
      if (state.mode !== "connected") return;

      if (refreshAfterReconnect) {
        refreshAfterReconnect = false;
        useActivityStore.getState().invalidateUnreadMentions(context.ownerKey);
        useActivityStore
          .getState()
          .invalidateStarred(
            context.ownerKey,
            options.getViewGeneration?.() ?? context.owner.runtimeGeneration,
          );
      }
      hasConnected = true;
    },
  };
}
