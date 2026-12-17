import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect } from "react";
import { MemoryRouter, useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useChatDmCallBridgeStore } from "~/applications/messenger/features/chat-details/call-bridge/chat-dm-call-bridge.model";
import {
  clearWorkspaceReplyHandoff,
  stageWorkspaceReplyHandoff,
} from "~/applications/messenger/features/composer/reply/workspace-reply-handoff.model";
import type {
  ChatChannelHeaderProps,
  ChatDirectHeaderProps,
} from "~/applications/messenger/features/conversation-header/chat-header.types";
import { useWorkspaceForwardMessageStore } from "~/applications/messenger/features/timeline/forward/workspace-forward-message.model";
import * as topicResolution from "~/applications/messenger/model/chats/messenger-conversation-metadata.lib";
import { useMessengerStore } from "~/applications/messenger/model/chats/messenger.model";
import { notifyRealChatKeyChanges } from "~/applications/messenger/model/crypto/chat-crypto-resources.lib";
import type { RealChatSession } from "~/applications/messenger/model/crypto/chat-crypto-runtime.lib";
import {
  decryptRealChatEnvelopeResult,
  decryptRealChatMessage,
  decryptRealChatMessageResult,
} from "~/applications/messenger/model/crypto/chat-crypto-runtime.lib";
import {
  resetWorkspaceComposerDraftStoreForTests,
  selectWorkspaceComposerDraft,
  useWorkspaceComposerDraftStore,
} from "~/applications/messenger/model/drafts/composer-draft.model";
import * as messageLoader from "~/applications/messenger/model/messages/history/messenger-messages-loader.lib";
import {
  getWorkspaceMessageStoreForOwner,
  useWorkspaceMessageStore,
} from "~/applications/messenger/model/messages/message.model";
import { acceptServerMessages } from "~/applications/messenger/model/messages/messages-accept-server.lib";
import { createMessengerPlacementUuid } from "~/applications/messenger/model/messages/messenger-message-identity.lib";
import { deliverMessengerOutgoingMessage } from "~/applications/messenger/model/messages/outgoing/messenger-outbox-delivery.lib";
import { useMessengerOutboxStore } from "~/applications/messenger/model/messages/outgoing/messenger-outbox.model";
import type {
  MessengerBootstrapPayload,
  MessengerMessage,
  MessengerTopic,
} from "~/applications/messenger/model/messenger.types";
import { createMessengerRealtimeApplier } from "~/applications/messenger/runtime/sync/messenger-realtime-applier.lib";
import { useDownloadStore } from "~/entities/download/download.model";
import type { WorkspaceAuthSession } from "~/entities/workspace-auth/workspace-auth.model";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { useWorkspaceJitsiSettingsStore } from "~/features/jitsi-call/jitsi-call-settings.model";
import { createJitsiCallKey, useJitsiCallStore } from "~/features/jitsi-call/jitsi-call.model";
import { useMediaViewerStore } from "~/features/media-viewer/media-viewer.model";
import { t } from "~/i18n/i18n";
import { useUsersStore } from "~/modules/users/user.model";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import { OpenSearchContext } from "~/shared/contexts/open-search";
import { RightDrawerContext } from "~/shared/contexts/right-drawer";
import type { RightDrawerContextValue } from "~/shared/contexts/right-drawer.types";
import { resetToastStateForTests, useToastStore } from "~/shared/lib/toast/toast.model";
import { formatLocalMessageTime } from "~/shared/lib/workspace-message-time.lib";
import {
  deleteWorkspaceMessengerCacheDatabase,
  openWorkspaceMessengerCacheDb,
  resetWorkspaceMessengerCacheDbSingletonForTests,
} from "~/shared/lib/workspace-messenger-cache-db";
import { buildWorkspaceSecretUrn } from "~/shared/lib/workspace-reference-urn.lib";
import { createUser } from "~/test/factories";
import { renderWithProviders } from "~/test/render";
import {
  markConversationViewed,
  resetConversationViewMemory,
  setConversationViewMemoryOwner,
} from "./chat-page-conversation-view-memory.lib";
import { ChatPage, FavoritesPage } from "./chat-page.ui";
import * as conversationOpening from "./conversation-opening/workspace-conversation-opening.hook";
import type { ChatPageComposerSectionProps } from "../../features/composer/chat-page-composer-section.types";
import type { ChatPageWorkspaceMessageListSectionProps } from "../../features/timeline/chat-page-workspace-message-list-section.types";

function seedWorkspaceMessageBody(message: MessengerMessage): void {
  const state = useWorkspaceMessageStore.getState();
  state.upsertMessageBodyFromSnapshot(message, state.messageMutationRevision);
}

const STREAM_UUID = "11111111-1111-4111-8111-111111111111";
const TOPIC_UUID = "22222222-2222-4222-8222-222222222222";
const DIRECT_STREAM_UUID = "88888888-8888-4888-8888-888888888888";
const DIRECT_TOPIC_UUID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_UUID = "33333333-3333-4333-8333-333333333333";
const USER_B_UUID = "44444444-4444-4444-8444-444444444444";
const MESSAGE_UUID = "55555555-5555-4555-8555-555555555555";
const SECOND_MESSAGE_UUID = "99999999-9999-4999-8999-999999999991";
const THIRD_MESSAGE_UUID = "99999999-9999-4999-8999-999999999992";
const STREAM_BINDING_A_UUID = "66666666-6666-4666-8666-666666666666";
const STREAM_BINDING_B_UUID = "77777777-7777-4777-8777-777777777777";

const captured = vi.hoisted(() => ({
  composerProps: null as ChatPageComposerSectionProps | null,
  channelHeaderProps: null as ChatChannelHeaderProps | null,
  directHeaderProps: null as ChatDirectHeaderProps | null,
  messageListProps: null as ChatPageWorkspaceMessageListSectionProps | null,
  renderRealMessageList: false,
  renderRealComposerSection: false,
  holdRealListFocusedMessageApplied: false,
  omitFetchedAnchorFromWindow: false,
  realListFocusedMessageApplied: vi.fn(),
  realListFocusedMessageMissing: vi.fn(),
  fetchTargetConversationIds: [] as string[],
  loadWorkspaceMessages: vi.fn().mockResolvedValue({ status: "applied" }),
  loadWorkspaceMessageWindowAroundMessage: vi.fn().mockResolvedValue({
    status: "applied",
    ownerKey: "owner-key",
    conversationId:
      "topic:11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222",
    anchorUuid: "55555555-5555-4555-8555-555555555555",
    beforePageMarker: null,
    afterPageMarker: null,
  }),
  loadWorkspaceMessageWindowPage: vi.fn().mockResolvedValue({
    status: "applied",
    ownerKey: "owner-key",
    conversationId:
      "topic:11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222",
    direction: "before",
    nextPageMarker: null,
    pageLimit: 50,
  }),
  loadMessengerQuoteMessage: vi.fn().mockResolvedValue({ status: "unavailable" }),
  loadWorkspaceFile: vi.fn(),
  downloadWorkspaceFile: vi.fn(),
  uploadWorkspaceFileWithProgress: vi.fn(),
  deleteWorkspaceFile: vi.fn(),
  sendMessengerMessage: vi.fn(),
  openRealChatSession: vi.fn(),
  editMessengerMessage: vi.fn(),
  deleteMessengerMessage: vi.fn(),
  toggleMessengerMessageReaction: vi.fn(),
  runWorkspaceTopicDoneToggle: vi.fn(),
  markMessengerMessagesReadUpTo: vi.fn(),
  streamBindingsForRoute: vi.fn(),
  protectWorkspaceComposerDraft: vi.fn(),
  syncWorkspaceComposerDraft: vi.fn().mockResolvedValue(undefined),
  deleteWorkspaceComposerDraftFromServer: vi.fn().mockReturnValue(true),
}));

vi.mock("~/applications/messenger/model/crypto/chat-crypto-runtime.lib", () => ({
  commitPreparedPlaintextWindow: vi.fn(),
  openRealChatSession: captured.openRealChatSession,
  decryptRealChatMessage: vi.fn().mockResolvedValue(null),
  decryptRealChatMessageResult: vi.fn().mockResolvedValue({ status: "missing-key" }),
  decryptRealChatEnvelopeResult: vi.fn().mockResolvedValue({ status: "missing-key" }),
}));

function createTestWorkspaceFileResourceCache() {
  const entries = new Map<
    string,
    { abortController: AbortController; promise: Promise<{ blob: Blob; headers: Headers }> }
  >();

  return {
    load(options: {
      ownerKey: string;
      runtimeGeneration: number;
      fileUuid: string;
      requestOptions: unknown;
      signal?: AbortSignal;
    }): Promise<{ blob: Blob; headers: Headers }> {
      if (options.signal?.aborted) {
        return Promise.reject(new DOMException("Aborted", "AbortError"));
      }

      const key = JSON.stringify([options.ownerKey, options.runtimeGeneration, options.fileUuid]);
      let entry = entries.get(key);
      if (entry == null) {
        const abortController = new AbortController();
        const promise = captured.loadWorkspaceFile({
          ...options,
          signal: abortController.signal,
        });
        entry = { abortController, promise };
        entries.set(key, entry);
        void promise.catch(() => {
          if (entries.get(key)?.promise === promise) {
            entries.delete(key);
          }
        });
      }

      if (options.signal == null) {
        return entry.promise;
      }

      return new Promise((resolve, reject) => {
        const onAbort = () => {
          options.signal?.removeEventListener("abort", onAbort);
          reject(new DOMException("Aborted", "AbortError"));
        };
        options.signal?.addEventListener("abort", onAbort, { once: true });
        void entry?.promise.then(
          (value) => {
            options.signal?.removeEventListener("abort", onAbort);
            if (options.signal?.aborted) {
              reject(new DOMException("Aborted", "AbortError"));
              return;
            }
            resolve(value);
          },
          (error: unknown) => {
            options.signal?.removeEventListener("abort", onAbort);
            reject(error instanceof Error ? error : new Error(String(error)));
          },
        );
      });
    },
    clear() {
      for (const entry of entries.values()) {
        entry.abortController.abort();
      }
      entries.clear();
    },
  };
}

vi.mock(
  "~/applications/messenger/model/messages/history/messenger-messages-loader.lib",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("~/applications/messenger/model/messages/history/messenger-messages-loader.lib")
      >();
    const resolvedWindows = new Map<
      string,
      {
        conversationId: string;
        anchorUuid: string;
        ownerKey: string;
        beforePageMarker: string | null;
        afterPageMarker: string | null;
        hasKnownBody: boolean;
      }
    >();
    return {
      ...actual,
      loadMessengerConversationMessages: captured.loadWorkspaceMessages,
      loadMessengerMessageWindowPage: captured.loadWorkspaceMessageWindowPage,
      resolveMessengerMessageAnchor: async (options: {
        runtimeContext: {
          accountId: string;
          instanceId: string;
          organizationId: string;
          projectId: string;
          userUuid: string;
          runtimeGeneration: number;
        };
        messageUuid: string;
        signal?: AbortSignal;
      }) => {
        const knownMessage = useWorkspaceMessageStore.getState().messagesById[options.messageUuid];
        const result = await captured.loadWorkspaceMessageWindowAroundMessage({
          ...options,
          conversationId: knownMessage?.conversationId,
        });
        if (result.status !== "applied") return result;
        const ownerKey = workspaceRuntimeOwnerKey(options.runtimeContext);
        const conversationId = result.conversationId;
        const parts = conversationId.split(":");
        const message =
          knownMessage ??
          ({
            uuid: options.messageUuid,
            conversationId,
            projectId: options.runtimeContext.projectId,
            streamUuid: parts[1] ?? STREAM_UUID,
            topicUuid: parts[0] === "topic" ? parts[2] : undefined,
            authorUuid: options.runtimeContext.userUuid,
            userUuid: options.runtimeContext.userUuid,
            payload: { kind: "markdown", content: "anchor" },
            read: true,
            pinned: false,
            starred: false,
            isOwn: true,
            reactions: {},
            reactionUserUuidsByEmojiName: {},
            ownReactionUuidsByEmojiName: {},
            createdAt: "2026-08-10T10:00:00Z",
            updatedAt: "2026-08-10T10:00:00Z",
          } satisfies MessengerMessage);
        const messageState = useWorkspaceMessageStore.getState();
        messageState.upsertMessageBodyFromSnapshot(message, messageState.messageMutationRevision);
        resolvedWindows.set(
          `${options.messageUuid}:${options.signal == null ? "none" : "signal"}`,
          {
            conversationId,
            anchorUuid: result.anchorUuid,
            ownerKey,
            beforePageMarker: result.beforePageMarker,
            afterPageMarker: result.afterPageMarker,
            hasKnownBody: knownMessage != null,
          },
        );
        return { status: "resolved", ownerKey, conversationId, message };
      },
      fetchMessengerMessageWindow: (options: {
        anchor: {
          ownerKey: string;
          conversationId: string;
          message: MessengerMessage;
        };
        targetConversationId: string;
        signal?: AbortSignal;
      }) => {
        captured.fetchTargetConversationIds.push(options.targetConversationId);
        const cached = resolvedWindows.get(
          `${options.anchor.message.uuid}:${options.signal == null ? "none" : "signal"}`,
        );
        return Promise.resolve({
          status: "fetched",
          window: {
            ownerKey: options.anchor.ownerKey,
            conversationId: options.targetConversationId,
            anchorUuid: cached?.anchorUuid ?? options.anchor.message.uuid,
            messages:
              captured.omitFetchedAnchorFromWindow || cached?.hasKnownBody === false
                ? []
                : [options.anchor.message],
            beforePageMarker: cached?.beforePageMarker ?? null,
            afterPageMarker: cached?.afterPageMarker ?? null,
            expectedWindowRevision:
              useWorkspaceMessageStore.getState().conversationWindowsById[
                options.targetConversationId
              ]?.revision ?? null,
            capturedMutationRevision: useWorkspaceMessageStore.getState().messageMutationRevision,
          },
        });
      },
      applyMessengerMessageWindow: (options: {
        window: {
          ownerKey: string;
          conversationId: string;
          anchorUuid: string;
          messages: MessengerMessage[];
          beforePageMarker: string | null;
          afterPageMarker: string | null;
          expectedWindowRevision: number | null;
          capturedMutationRevision: number;
        };
        isRequestCurrent: () => boolean;
      }) => {
        if (!options.isRequestCurrent()) {
          return Promise.resolve({ status: "skipped", reason: "stale-owner" });
        }
        useWorkspaceMessageStore.getState().replaceConversationWindow({
          conversationId: options.window.conversationId,
          expectedRevision: options.window.expectedWindowRevision,
          capturedMutationRevision: options.window.capturedMutationRevision,
          mode: "around-anchor",
          anchorMessageUuid: options.window.anchorUuid,
          messages: options.window.messages,
          markers: {
            beforePageMarker: options.window.beforePageMarker,
            afterPageMarker: options.window.afterPageMarker,
          },
        });
        return Promise.resolve({
          status: "applied",
          ownerKey: options.window.ownerKey,
          conversationId: options.window.conversationId,
          anchorUuid: options.window.anchorUuid,
        });
      },
    };
  },
);

vi.mock("~/applications/messenger/model/messages/messenger-quote-loader.lib", () => ({
  loadMessengerQuoteMessage: captured.loadMessengerQuoteMessage,
}));

vi.mock("~/shared/api/messenger-files.api", () => ({
  downloadWorkspaceFile: captured.downloadWorkspaceFile,
  uploadWorkspaceFileWithProgress: captured.uploadWorkspaceFileWithProgress,
  deleteWorkspaceFile: captured.deleteWorkspaceFile,
}));

vi.mock("~/shared/lib/workspace-file-loader.lib", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/shared/lib/workspace-file-loader.lib")>();
  return {
    ...actual,
    loadWorkspaceFile: captured.loadWorkspaceFile,
    createWorkspaceFileResourceCache: createTestWorkspaceFileResourceCache,
  };
});

vi.mock(
  "~/applications/messenger/model/messages/messenger-message-actions.lib",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("~/applications/messenger/model/messages/messenger-message-actions.lib")
      >();
    return {
      ...actual,
      sendMessengerMessage: captured.sendMessengerMessage,
      editMessengerMessage: captured.editMessengerMessage,
      deleteMessengerMessage: captured.deleteMessengerMessage,
      markMessengerMessagesReadUpTo: captured.markMessengerMessagesReadUpTo,
    };
  },
);

vi.mock("~/applications/messenger/model/messages/messenger-message-reactions-actions.lib", () => ({
  toggleMessengerMessageReaction: captured.toggleMessengerMessageReaction,
}));

vi.mock("~/applications/messenger/model/chats/messenger-sidebar-actions.lib", () => ({
  runWorkspaceTopicDoneToggle: captured.runWorkspaceTopicDoneToggle,
}));

vi.mock("~/applications/messenger/model/chats/messenger-stream-bindings-loader.lib", () => ({
  useMessengerStreamBindingsForRoute: captured.streamBindingsForRoute,
}));

vi.mock("~/applications/messenger/model/drafts/composer-draft-sync.lib", () => ({
  protectWorkspaceComposerDraft: captured.protectWorkspaceComposerDraft,
  syncWorkspaceComposerDraft: captured.syncWorkspaceComposerDraft,
  deleteWorkspaceComposerDraftFromServer: captured.deleteWorkspaceComposerDraftFromServer,
}));

vi.mock("~/applications/messenger/features/conversation-header/chat-header-channel.ui", () => ({
  ChatChannelHeader: (props: ChatChannelHeaderProps) => {
    captured.channelHeaderProps = props;
    return (
      <header data-testid="chat-header">
        <span>{props.channelName}</span>
        {props.topic != null ? <span>{props.topic}</span> : null}
      </header>
    );
  },
}));

vi.mock("~/applications/messenger/features/conversation-header/chat-header-direct.ui", () => ({
  ChatDirectHeader: (props: ChatDirectHeaderProps) => {
    captured.directHeaderProps = props;
    return (
      <header data-testid="chat-header">
        <span>{props.partner.name}</span>
      </header>
    );
  },
}));

vi.mock(
  "../../features/timeline/chat-page-workspace-message-list-section.ui",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../features/timeline/chat-page-workspace-message-list-section.ui")
      >();

    return {
      ChatPageWorkspaceMessageListSection: (props: ChatPageWorkspaceMessageListSectionProps) => {
        captured.messageListProps = props;
        if (captured.renderRealMessageList) {
          return (
            <actual.ChatPageWorkspaceMessageListSection
              {...props}
              onFocusedMessageApplied={(messageUuid) => {
                captured.realListFocusedMessageApplied(messageUuid);
                if (!captured.holdRealListFocusedMessageApplied) {
                  props.onFocusedMessageApplied?.(messageUuid);
                }
              }}
              onFocusedMessageMissing={(messageUuid) => {
                captured.realListFocusedMessageMissing(messageUuid);
                props.onFocusedMessageMissing?.(messageUuid);
              }}
            />
          );
        }
        return (
          <div data-testid="workspace-message-list-section">
            {props.messages.map((message) => (
              <article key={message.uuid} data-message-uuid={message.uuid}>
                {message.payload.kind === "markdown"
                  ? message.payload.content
                  : message.payload.kind}
              </article>
            ))}
            {props.outgoingMessages?.map((message) => (
              <article key={message.placementUuid} data-outgoing-message-id={message.placementUuid}>
                {message.markdown}:{message.status}
              </article>
            ))}
          </div>
        );
      },
    };
  },
);

vi.mock("../../features/composer/chat-page-composer-section.ui", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../features/composer/chat-page-composer-section.ui")>();
  return {
    ChatPageComposerSection: (props: ChatPageComposerSectionProps) => {
      captured.composerProps = props;
      return captured.renderRealComposerSection ? (
        <actual.ChatPageComposerSection {...props} />
      ) : (
        <div data-testid="old-composer-section" />
      );
    },
  };
});

function createSession(): WorkspaceAuthSession {
  return {
    accountId: "account-a",
    instanceId: "instance-a",
    organizationId: "org-a",
    organizationOrigin: "https://org-a.example.com",
    projectId: "project-a",
    userUuid: USER_UUID,
    login: "user@example.com",
    accessToken: "access-token",
    refreshToken: "refresh-token",
    runtimeGeneration: 1,
    profile: {
      uuid: USER_UUID,
      username: "alice",
      firstName: "Alice",
      lastName: "Stone",
      email: "alice@example.com",
    },
  };
}

function createBootstrapPayload(): MessengerBootstrapPayload {
  return {
    streams: [
      {
        uuid: STREAM_UUID,
        projectId: "project-a",
        ownerUuid: USER_UUID,
        userUuid: USER_UUID,
        role: "member",
        notificationMode: "all_messages",
        name: "general",
        description: "",
        unreadCount: 1,
        sourceName: "native",
        audience: "channel",
        isPrivate: false,
        inviteOnly: false,
        announce: false,
        isArchived: false,
        directUserUuid: null,
        lastMessageUuid: null,
        createdAt: "2026-06-30T09:00:00.000Z",
        updatedAt: "2026-06-30T09:00:00.000Z",
      },
    ],
    streamBindings: [
      {
        uuid: STREAM_BINDING_A_UUID,
        projectId: "project-a",
        streamUuid: STREAM_UUID,
        userUuid: USER_UUID,
        whoUuid: USER_UUID,
        role: "member",
        notificationMode: "all_messages",
        createdAt: "2026-06-30T09:00:00.000Z",
        updatedAt: "2026-06-30T09:00:00.000Z",
      },
      {
        uuid: STREAM_BINDING_B_UUID,
        projectId: "project-a",
        streamUuid: STREAM_UUID,
        userUuid: USER_B_UUID,
        whoUuid: USER_B_UUID,
        role: "member",
        notificationMode: "all_messages",
        createdAt: "2026-06-30T09:00:00.000Z",
        updatedAt: "2026-06-30T09:00:00.000Z",
      },
    ],
    topics: [
      {
        uuid: TOPIC_UUID,
        projectId: "project-a",
        streamUuid: STREAM_UUID,
        userUuid: USER_UUID,
        name: "Roadmap",
        unreadCount: 1,
        isDefault: false,
        isDone: false,
        notificationMode: "default",
        lastMessageUuid: null,
        createdAt: "2026-06-30T09:00:00.000Z",
        updatedAt: "2026-06-30T09:00:00.000Z",
      },
    ],
    conversations: [],
    folders: [],
  };
}

function createDirectPrivateBootstrapPayload(): MessengerBootstrapPayload {
  const payload = createBootstrapPayload();
  const stream = payload.streams[0]!;

  return {
    ...payload,
    streams: [
      {
        ...stream,
        uuid: DIRECT_STREAM_UUID,
        name: "Bob",
        audience: "private",
        isPrivate: true,
        directUserUuid: USER_B_UUID,
      },
    ],
    streamBindings: [],
    topics: [
      {
        ...payload.topics[0]!,
        uuid: DIRECT_TOPIC_UUID,
        streamUuid: DIRECT_STREAM_UUID,
        name: "private",
        unreadCount: 0,
        isDefault: true,
      },
    ],
  };
}

function createSelfChatBootstrapPayload(): MessengerBootstrapPayload {
  const payload = createDirectPrivateBootstrapPayload();
  return {
    ...payload,
    streams: payload.streams.map((stream) => ({
      ...stream,
      name: "Personal notes",
      ownerUuid: USER_UUID,
      userUuid: USER_UUID,
      directUserUuid: USER_UUID,
    })),
  };
}

function createMessage(): MessengerMessage {
  return {
    uuid: MESSAGE_UUID,
    conversationId: `topic:${STREAM_UUID}:${TOPIC_UUID}`,
    projectId: "project-a",
    streamUuid: STREAM_UUID,
    topicUuid: TOPIC_UUID,
    authorUuid: USER_B_UUID,
    userUuid: USER_B_UUID,
    payload: { kind: "markdown", content: "workspace message" },
    read: false,
    pinned: false,
    starred: false,
    isOwn: false,
    reactions: {},
    reactionUserUuidsByEmojiName: {},
    ownReactionUuidsByEmojiName: {},
    createdAt: "2026-06-30T10:00:00.000Z",
    updatedAt: "2026-06-30T10:00:00.000Z",
  };
}

interface TestSendMessengerMessageRequest {
  canonicalMessageUuid?: string;
  streamUuid: string;
  topicUuid: string;
  markdown: string;
}

function createSentMessage(request: TestSendMessengerMessageRequest): MessengerMessage {
  if (request.canonicalMessageUuid == null) {
    throw new Error("Expected the client-generated canonical message UUID");
  }
  return {
    ...createMessage(),
    uuid: createMessengerPlacementUuid(request.topicUuid, request.canonicalMessageUuid),
    conversationId: `topic:${request.streamUuid}:${request.topicUuid}`,
    streamUuid: request.streamUuid,
    topicUuid: request.topicUuid,
    authorUuid: USER_UUID,
    userUuid: USER_UUID,
    payload: { kind: "markdown", content: request.markdown },
    read: true,
    isOwn: true,
    createdAt: "2026-06-30T10:03:00.000Z",
    updatedAt: "2026-06-30T10:03:00.000Z",
  };
}

// Projects a Markdown fixture into the Workspace API response shape.
function toMarkdownMessageDto(message: MessengerMessage) {
  if (message.payload.kind !== "markdown") throw new Error("Expected Markdown test fixture");
  return {
    uuid: message.uuid,
    project_id: message.projectId,
    stream_uuid: message.streamUuid,
    topic_uuid: message.topicUuid,
    author_uuid: message.authorUuid,
    user_uuid: message.userUuid,
    payload: message.payload,
    read: message.read,
    pinned: message.pinned,
    starred: message.starred,
    is_own: message.isOwn,
    reactions: {},
    reaction_users: {},
    created_at: message.createdAt,
    updated_at: message.updatedAt,
  };
}

// Feeds the mocked HTTP response through the actual message model.
// Assertions about the delivery protocol read the queue entry identified by the rendered row.
function getTestOutgoingEntry(placementUuid: string) {
  const outgoing =
    useMessengerOutboxStore.getState().outgoingMessagesByPlacementUuid[placementUuid];
  if (outgoing == null) throw new Error("Expected an outbox entry for the rendered row");
  return outgoing;
}

function receiveMockSendReceipt(ownerKey: string, message: MessengerMessage): MessengerMessage {
  acceptServerMessages({
    source: "send-response",
    ownerKey,
    message,
    capturedMutationRevision: useWorkspaceMessageStore.getState().messageMutationRevision,
    store: useWorkspaceMessageStore,
    includeStreamConversation: false,
    isCurrent: () => true,
  });
  return message;
}

// Models the crypto transport's prepared envelope and later matching server receipt.
function prepareEncryptedSendReceipt(
  ownerKey: string,
  input: Parameters<RealChatSession["send"]>[0],
) {
  const prepared = input.preparedPayload ?? {
    kind: "e2ee" as const,
    keyUuid: input.expectedKeyUuid ?? "mock-key",
    content: { bytes: new Uint8Array([1, 2, 3]) },
  };
  input.onEncryptedPayload?.(prepared);
  const message: MessengerMessage = {
    ...createSentMessage({ ...input, streamUuid: STREAM_UUID, markdown: "" }),
    payload: {
      kind: "e2ee",
      keyUuid: prepared.keyUuid,
      content: btoa(String.fromCharCode(...prepared.content.bytes)),
    },
  };
  const generation = useWorkspaceAuthStore.getState().getCurrentRuntimeContext()?.runtimeGeneration;
  return () => {
    const current = useWorkspaceAuthStore.getState().getCurrentRuntimeContext();
    if (
      current == null ||
      current.runtimeGeneration !== generation ||
      workspaceRuntimeOwnerKey(current) !== ownerKey
    ) {
      return { status: "skipped" as const, ownerKey, reason: "stale-owner" as const };
    }
    return {
      status: "applied" as const,
      ownerKey,
      message: receiveMockSendReceipt(ownerKey, message),
    };
  };
}

function applySentMessage(request: TestSendMessengerMessageRequest): MessengerMessage {
  const message = createSentMessage(request);
  const ownerKey = useWorkspaceMessageStore.getState().ownerKey;
  if (ownerKey == null) throw new Error("Expected the active message owner");
  return receiveMockSendReceipt(ownerKey, message);
}

function applyLastRequestedSentMessage(): MessengerMessage {
  const request = captured.sendMessengerMessage.mock.calls.at(-1)?.[0] as
    TestSendMessengerMessageRequest | undefined;
  if (request == null) throw new Error("Expected a captured send request");
  return applySentMessage(request);
}

function createSecondMessage(): MessengerMessage {
  return {
    ...createMessage(),
    uuid: SECOND_MESSAGE_UUID,
    payload: { kind: "markdown", content: "second workspace message" },
    createdAt: "2026-06-30T10:01:00.000Z",
    updatedAt: "2026-06-30T10:01:00.000Z",
  };
}

function createThirdMessage(): MessengerMessage {
  return {
    ...createSecondMessage(),
    uuid: THIRD_MESSAGE_UUID,
    payload: { kind: "markdown", content: "third workspace message" },
    createdAt: "2026-06-30T10:02:00.000Z",
    updatedAt: "2026-06-30T10:02:00.000Z",
  };
}

function createDirectMessage(): MessengerMessage {
  return {
    ...createSecondMessage(),
    conversationId: `topic:${DIRECT_STREAM_UUID}:${DIRECT_TOPIC_UUID}`,
    streamUuid: DIRECT_STREAM_UUID,
    topicUuid: DIRECT_TOPIC_UUID,
  };
}

function appliedWindowResult(anchorUuid: string) {
  return {
    status: "applied" as const,
    ownerKey: "owner-key",
    conversationId: `topic:${STREAM_UUID}:${TOPIC_UUID}` as const,
    anchorUuid,
    beforePageMarker: null,
    afterPageMarker: null,
  };
}

function replaceTestConversationWindow(
  conversationId: string,
  messages: readonly MessengerMessage[],
  options: {
    mode?: "tail" | "around-anchor";
    anchorMessageUuid?: string | null;
    beforePageMarker?: string | null;
    afterPageMarker?: string | null;
  } = {},
): void {
  const store = useWorkspaceMessageStore.getState();
  store.replaceConversationWindow({
    conversationId,
    expectedRevision: store.conversationWindowsById[conversationId]?.revision ?? null,
    capturedMutationRevision: store.messageMutationRevision,
    mode: options.mode ?? "tail",
    anchorMessageUuid: options.anchorMessageUuid ?? null,
    messages,
    markers: {
      beforePageMarker: options.beforePageMarker ?? null,
      afterPageMarker: options.afterPageMarker ?? null,
    },
  });
}

function updateTestConversationWindow(
  conversationId: string,
  options: {
    mode?: "tail" | "around-anchor";
    anchorMessageUuid?: string | null;
    beforePageMarker?: string | null;
    afterPageMarker?: string | null;
  } = {},
): void {
  const store = useWorkspaceMessageStore.getState();
  const window = store.conversationWindowsById[conversationId];
  const messages =
    window?.messageUuids
      .map((messageUuid) => store.messagesById[messageUuid])
      .filter((message): message is MessengerMessage => message != null) ?? [];
  replaceTestConversationWindow(conversationId, messages, {
    mode: options.mode ?? window?.mode ?? "tail",
    anchorMessageUuid: options.anchorMessageUuid ?? window?.anchorMessageUuid ?? null,
    beforePageMarker: options.beforePageMarker ?? window?.beforePageMarker ?? null,
    afterPageMarker: options.afterPageMarker ?? window?.afterPageMarker ?? null,
  });
}

function seedSecondMessage() {
  replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [
    createMessage(),
    createSecondMessage(),
  ]);
}

function createDeferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
} {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason?: unknown) => void = () => undefined;
  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve;
    reject = nextReject;
  });
  return { promise, resolve, reject };
}

let navigateTo: ReturnType<typeof useNavigate> | null = null;
const defaultWorkspaceComposerDraftHydrateDraft =
  useWorkspaceComposerDraftStore.getState().hydrateDraft;

function WorkspaceNavigationProbe() {
  const navigate = useNavigate();
  useEffect(() => {
    navigateTo = navigate;
    return () => {
      navigateTo = null;
    };
  }, [navigate]);
  return null;
}

function renderWorkspaceChatPageWithShellContexts(
  route: string,
  rightDrawerOverrides: Partial<RightDrawerContextValue> = {},
  page: "chat" | "favorites" = "chat",
  history?: { entries: string[]; index: number },
  keyByPath = false,
) {
  const Chat = keyByPath ? WorkspaceKeyedChatPage : ChatPage;
  return render(
    <MemoryRouter initialEntries={history?.entries ?? [route]} initialIndex={history?.index}>
      <WorkspaceNavigationProbe />
      <WorkspaceLocationProbe />
      <OpenSearchContext.Provider value={vi.fn()}>
        <RightDrawerContext.Provider
          value={{
            open: false,
            setOpen: vi.fn(),
            toggleChatInfo: vi.fn(),
            closeCurrent: vi.fn(),
            openInfo: vi.fn(),
            openUserProfile: vi.fn(),
            openWorkspaceUserProfile: vi.fn(),
            ...rightDrawerOverrides,
          }}
        >
          {page === "favorites" ? <FavoritesPage /> : <Chat />}
        </RightDrawerContext.Provider>
      </OpenSearchContext.Provider>
    </MemoryRouter>,
  );
}

function WorkspaceKeyedChatPage() {
  const location = useLocation();
  return <ChatPage key={location.pathname} />;
}

function seedEncryptedReplyComposer(access: "ready" | "missing" = "ready", own = false) {
  const runtime = useWorkspaceAuthStore.getState().getCurrentRuntimeContext();
  if (runtime == null) throw new Error("Expected runtime");
  const owner = workspaceRuntimeOwnerKey(runtime);
  const bootstrap = createBootstrapPayload();
  useMessengerStore.getState().replaceBootstrapState(owner, {
    ...bootstrap,
    streams: bootstrap.streams.map((stream) => ({
      ...stream,
      encryption: true,
      currentEncryptionKey: { keyUuid: "reply-key" },
    })),
  });
  const message: MessengerMessage = {
    ...createMessage(),
    ...(own ? { isOwn: true, authorUuid: USER_UUID, userUuid: USER_UUID } : {}),
    payload: { kind: "e2ee", keyUuid: "reply-key", content: "reply-ciphertext" },
  };
  replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [message]);
  replaceTestConversationWindow(`stream:${STREAM_UUID}`, [message]);
  const send = vi.fn().mockResolvedValue({ status: "applied" });
  const edit = vi.fn().mockResolvedValue({ status: "applied", message });
  captured.openRealChatSession.mockResolvedValue({
    device: { deviceId: "mock-device", deviceName: "Test" },
    load: vi.fn().mockResolvedValue(undefined),
    ingest: vi.fn().mockResolvedValue(undefined),
    subscribe: () => () => undefined,
    dispose: vi.fn(),
    getState: () => ({ access, pending: false, requestStatus: "idle", error: null }),
    getRights: () => ({ canRequest: true, canGrant: true, canReject: true }),
    send,
    edit,
  });
  return { runtime, owner, message, send, edit };
}

function WorkspaceLocationProbe() {
  const location = useLocation();
  const navigationType = useNavigationType();
  return (
    <span
      data-testid="workspace-location"
      data-location-key={location.key}
      data-location-search={location.search}
      data-navigation-type={navigationType}
    >
      {`${location.pathname}${location.hash}`}
    </span>
  );
}

function seedPartialEdit(markdown?: string) {
  const { owner, runtime } = seedEncryptedReplyComposer("ready", true);
  const keyUuid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab";
  const urn = buildWorkspaceSecretUrn(STREAM_UUID, keyUuid, { bytes: new Uint8Array([1, 2, 3]) })!;
  const message: MessengerMessage = {
    ...createMessage(),
    isOwn: true,
    authorUuid: USER_UUID,
    userUuid: USER_UUID,
    payload: { kind: "markdown", content: markdown ?? `Public [secret](${urn}) after` },
  };
  const catalog = useMessengerStore.getState();
  const stream = catalog.streamsById[STREAM_UUID]!;
  useMessengerStore.setState({
    streamsById: { ...catalog.streamsById, [STREAM_UUID]: { ...stream, encryption: false } },
  });
  replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [message]);
  replaceTestConversationWindow(`stream:${STREAM_UUID}`, [message]);
  const prepareFragmentKey = vi.fn().mockResolvedValue(keyUuid);
  const editMarkdown = vi.fn().mockResolvedValue({ status: "applied", message });
  captured.openRealChatSession.mockResolvedValue({
    device: { deviceId: "mock-device", deviceName: "Test" },
    load: vi.fn(),
    ingest: vi.fn(),
    subscribe: () => () => undefined,
    dispose: vi.fn(),
    getState: () => ({
      access: "ready",
      sendKeyUuid: keyUuid,
      pending: false,
      requestStatus: "idle",
      error: null,
    }),
    getRights: () => ({ canRequest: true, canGrant: true, canReject: true, canSend: true }),
    prepareFragmentKey,
    editMarkdown,
  });
  vi.mocked(decryptRealChatEnvelopeResult).mockResolvedValue({
    status: "ready",
    plaintext: "Original fragment",
  });
  return { owner, runtime, message, keyUuid, urn, prepareFragmentKey, editMarkdown };
}

describe("ChatPage Workspace route", () => {
  beforeEach(async () => {
    clearWorkspaceReplyHandoff();
    useWorkspaceComposerDraftStore.setState({
      hydrateDraft: defaultWorkspaceComposerDraftHydrateDraft,
    });
    delete (window as unknown as { electronAPI?: ElectronAPI }).electronAPI;
    resetWorkspaceComposerDraftStoreForTests();
    // Survives a page rebuild by design, so it also survives the previous case.
    resetConversationViewMemory();
    const session = createSession();
    useWorkspaceAuthStore.setState({
      sessions: [session],
      currentAccountId: session.accountId,
      runtimeGeneration: 1,
    });
    const ownerKey = workspaceRuntimeOwnerKey(session);
    useMessengerStore.getState().startBootstrap(ownerKey);
    useMessengerStore.getState().replaceBootstrapState(ownerKey, createBootstrapPayload());
    useWorkspaceMessageStore.getState().setOwner(ownerKey, false);
    useWorkspaceJitsiSettingsStore.getState().clear();
    useUsersStore.getState().replaceUsers([
      createUser({
        uuid: USER_UUID,
        full_name: "Alice Stone",
        email: "alice@example.com",
        status: "active",
      }),
      createUser({
        uuid: USER_B_UUID,
        full_name: "Bob Reed",
        email: "bob@example.com",
        status: "idle",
      }),
    ]);
    replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [createMessage()]);
    useMessengerOutboxStore.getState().clear();
    await useWorkspaceComposerDraftStore.getState().clear();
    useJitsiCallStore.getState().clear();
    captured.composerProps = null;
    captured.channelHeaderProps = null;
    captured.directHeaderProps = null;
    captured.messageListProps = null;
    captured.renderRealMessageList = false;
    captured.renderRealComposerSection = false;
    captured.holdRealListFocusedMessageApplied = false;
    captured.omitFetchedAnchorFromWindow = false;
    captured.realListFocusedMessageApplied.mockReset();
    captured.realListFocusedMessageMissing.mockReset();
    captured.fetchTargetConversationIds.length = 0;
    captured.loadWorkspaceMessages.mockReset();
    captured.loadWorkspaceMessages.mockImplementation(
      (options: { onServerWindowApplied?: () => void }) => {
        options.onServerWindowApplied?.();
        return Promise.resolve({ status: "applied" });
      },
    );
    captured.loadWorkspaceMessageWindowAroundMessage.mockReset();
    captured.loadWorkspaceMessageWindowAroundMessage.mockResolvedValue({
      status: "applied",
      ownerKey: "owner-key",
      conversationId: `topic:${STREAM_UUID}:${TOPIC_UUID}`,
      anchorUuid: MESSAGE_UUID,
      beforePageMarker: null,
      afterPageMarker: null,
    });
    captured.loadWorkspaceMessageWindowPage.mockReset();
    captured.loadWorkspaceMessageWindowPage.mockResolvedValue({
      status: "applied",
      ownerKey: "owner-key",
      conversationId: `topic:${STREAM_UUID}:${TOPIC_UUID}`,
      direction: "before",
      nextPageMarker: null,
      pageLimit: 50,
    });
    captured.loadMessengerQuoteMessage.mockReset();
    captured.loadMessengerQuoteMessage.mockResolvedValue({ status: "unavailable" });
    captured.downloadWorkspaceFile.mockReset();
    captured.downloadWorkspaceFile.mockResolvedValue({
      blob: new Blob(["workspace file"], { type: "text/plain" }),
      headers: new Headers({
        "content-disposition": 'attachment; filename="workspace-report.txt"',
        "content-length": "14",
      }),
    });
    captured.loadWorkspaceFile.mockReset();
    captured.loadWorkspaceFile.mockResolvedValue({
      blob: new Blob(["workspace preview"], { type: "image/png" }),
      headers: new Headers(),
    });
    captured.uploadWorkspaceFileWithProgress.mockReset();
    captured.uploadWorkspaceFileWithProgress.mockResolvedValue({
      uuid: "99999999-9999-4999-8999-999999999999",
      name: "workspace-report.txt",
      content_type: "text/plain",
      size_bytes: 14,
    });
    captured.deleteWorkspaceFile.mockReset();
    captured.deleteWorkspaceFile.mockResolvedValue(undefined);
    captured.protectWorkspaceComposerDraft.mockReset();
    captured.protectWorkspaceComposerDraft.mockImplementation(({ draft }) =>
      useWorkspaceComposerDraftStore.getState().protectDraft(draft.ownerKey, draft.draftUuid),
    );
    captured.openRealChatSession.mockReset();
    captured.openRealChatSession.mockRejectedValue(new Error("unavailable"));
    vi.mocked(decryptRealChatMessage).mockReset().mockResolvedValue(null);
    vi.mocked(decryptRealChatEnvelopeResult)
      .mockReset()
      .mockResolvedValue({ status: "missing-key" });
    captured.sendMessengerMessage.mockReset();
    captured.sendMessengerMessage.mockImplementation((request: TestSendMessengerMessageRequest) => {
      if (request.canonicalMessageUuid == null) {
        return Promise.resolve({
          status: "applied",
          ownerKey: useWorkspaceMessageStore.getState().ownerKey,
          message: createMessage(),
        });
      }
      const message = applySentMessage(request);
      return Promise.resolve({
        status: "applied",
        ownerKey: useWorkspaceMessageStore.getState().ownerKey,
        message,
      });
    });
    captured.editMessengerMessage.mockReset();
    captured.editMessengerMessage.mockResolvedValue({
      status: "applied",
      ownerKey: "owner-key",
      message: createMessage(),
    });
    captured.deleteMessengerMessage.mockReset();
    captured.deleteMessengerMessage.mockResolvedValue({
      status: "applied",
      ownerKey: "owner-key",
      message: null,
    });
    captured.toggleMessengerMessageReaction.mockReset();
    captured.runWorkspaceTopicDoneToggle.mockReset();
    captured.runWorkspaceTopicDoneToggle.mockResolvedValue({ status: "applied" });
    captured.toggleMessengerMessageReaction.mockResolvedValue({
      status: "applied",
      ownerKey: "owner-key",
      message: createMessage(),
    });
    captured.markMessengerMessagesReadUpTo.mockReset();
    captured.markMessengerMessagesReadUpTo.mockResolvedValue({
      status: "applied",
      ownerKey: "owner-key",
      message: createMessage(),
    });
    captured.syncWorkspaceComposerDraft.mockReset();
    captured.syncWorkspaceComposerDraft.mockResolvedValue(undefined);
    captured.deleteWorkspaceComposerDraftFromServer.mockReset();
    captured.deleteWorkspaceComposerDraftFromServer.mockImplementation(
      (params: { draft: { ownerKey: string; draftUuid: string } }) => {
        useWorkspaceComposerDraftStore
          .getState()
          .removeDraftByUuid(params.draft.ownerKey, params.draft.draftUuid);
        return true;
      },
    );
    useWorkspaceForwardMessageStore.getState().reset();
    captured.streamBindingsForRoute.mockClear();
    useDownloadStore.setState({ entries: [], duplicateRequestTick: 0 });
  });

  afterEach(async () => {
    clearWorkspaceReplyHandoff();
    useWorkspaceComposerDraftStore.setState({
      hydrateDraft: defaultWorkspaceComposerDraftHydrateDraft,
    });
    cleanup();
    navigateTo = null;
    useWorkspaceForwardMessageStore.getState().reset();
    useWorkspaceAuthStore.setState({ sessions: [], currentAccountId: null, runtimeGeneration: 0 });
    useMessengerStore.getState().clear();
    useWorkspaceJitsiSettingsStore.getState().clear();
    useUsersStore.getState().clear();
    useWorkspaceMessageStore.getState().clear();
    useMessengerOutboxStore.getState().clear();
    resetWorkspaceComposerDraftStoreForTests();
    await useWorkspaceComposerDraftStore.getState().clear();
    useJitsiCallStore.getState().clear();
    useDownloadStore.setState({ entries: [], duplicateRequestTick: 0 });
    useMediaViewerStore.getState().close();
    try {
      const db = await openWorkspaceMessengerCacheDb();
      db.close();
    } catch {
      // No open database.
    }
    resetWorkspaceMessengerCacheDbSingletonForTests();
    await deleteWorkspaceMessengerCacheDatabase();
  });

  it.each(["menu", "ArrowUp"])(
    "edits partial encryption through %s without persisting plaintext",
    async (entry) => {
      const { message, keyUuid, editMarkdown, prepareFragmentKey } = seedPartialEdit();
      renderWorkspaceChatPageWithShellContexts(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
      );
      await screen.findByTestId("workspace-message-list-section");
      if (entry === "menu") act(() => captured.messageListProps?.onEditMessage?.(message.uuid));
      else act(() => captured.composerProps?.onEditLastMessage());
      await waitFor(() =>
        expect(captured.composerProps?.editSession?.initialMarkdown).toBe(
          "Public :::Original fragment::: after",
        ),
      );
      const edited = "Changed :::private\nnew line::: and :::second fragment:::";
      await act(async () => {
        await captured.composerProps?.onSubmitEdit(1, edited);
      });
      await waitFor(() => expect(editMarkdown).toHaveBeenCalledOnce());
      expect(prepareFragmentKey).toHaveBeenCalledOnce();
      expect(editMarkdown).toHaveBeenCalledWith(
        message,
        expect.objectContaining({
          secretFragments: [{ text: "private\nnew line" }, { text: "second fragment" }],
        }),
        expect.any(AbortSignal),
      );
      const input = editMarkdown.mock.calls[0]?.[1] as Parameters<
        RealChatSession["editMarkdown"]
      >[1];
      const wire = input.buildMarkdown(
        [1, 2].map((value) => ({
          kind: "e2ee",
          keyUuid,
          content: { bytes: new Uint8Array([value]) },
        })),
      );
      expect(wire).toContain("urn:secret:v1:");
      expect(wire).not.toContain("private");
      expect(wire).not.toContain(":::");
      expect(JSON.stringify(useWorkspaceComposerDraftStore.getState())).not.toContain(
        "Original fragment",
      );
      expect(JSON.stringify(captured.syncWorkspaceComposerDraft.mock.calls)).not.toContain(
        "Original fragment",
      );
      expect(useWorkspaceMessageStore.getState().messagesById[message.uuid]?.payload).toEqual(
        message.payload,
      );
      expect(captured.editMessengerMessage).not.toHaveBeenCalled();
    },
  );

  it("saves an explicitly unwrapped fragment as ordinary text", async () => {
    const { message, editMarkdown } = seedPartialEdit();
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");
    act(() => captured.messageListProps?.onEditMessage?.(message.uuid));
    await waitFor(() =>
      expect(captured.composerProps?.editSession?.initialMarkdown).toBe(
        "Public :::Original fragment::: after",
      ),
    );
    await act(async () => {
      await captured.composerProps?.onSubmitEdit(1, "Public Original fragment after");
    });
    await waitFor(() =>
      expect(captured.editMessengerMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          messageUuid: message.uuid,
          markdown: "Public Original fragment after",
          sourceMessage: message,
        }),
      ),
    );
    expect(editMarkdown).not.toHaveBeenCalled();
    expect(JSON.stringify(useWorkspaceComposerDraftStore.getState())).not.toContain(
      "Original fragment",
    );
  });

  it("adds protected ranges while editing an ordinary message", async () => {
    const { message, editMarkdown } = seedPartialEdit("Public text");
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");
    act(() => captured.messageListProps?.onEditMessage?.(message.uuid));
    await waitFor(() =>
      expect(captured.composerProps?.editSession?.initialMarkdown).toBe("Public text"),
    );
    await act(async () => {
      await captured.composerProps?.onSubmitEdit(1, "Public :::new private text:::");
    });
    await waitFor(() =>
      expect(editMarkdown).toHaveBeenCalledWith(
        message,
        expect.objectContaining({
          secretFragments: [{ text: "new private text" }],
        }),
        expect.any(AbortSignal),
      ),
    );
    expect(captured.editMessengerMessage).not.toHaveBeenCalled();
  });

  it("does not save a protected edit after key removal while preparing the sending key", async () => {
    const { owner, keyUuid, message, editMarkdown, prepareFragmentKey } = seedPartialEdit();
    const prepared = createDeferred<string>();
    prepareFragmentKey.mockReturnValue(prepared.promise);
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");
    act(() => captured.messageListProps?.onEditMessage?.(message.uuid));
    await waitFor(() => expect(captured.composerProps?.editSession).not.toBeNull());
    await act(async () => {
      const pending = captured.composerProps?.onSubmitEdit(1, "Public :::edited private text:::");
      const rejected = expect(pending).rejects.toThrow("stale");
      await waitFor(() => expect(prepareFragmentKey).toHaveBeenCalled());
      notifyRealChatKeyChanges({
        kind: "removed",
        ownerKey: owner,
        deviceId: "mock-device",
        streamUuid: STREAM_UUID,
        keyUuid,
      });
      prepared.resolve(keyUuid);
      await rejected;
    });
    expect(editMarkdown).not.toHaveBeenCalled();
    expect(captured.composerProps?.editSession).toBeNull();
  });

  it("keeps attachment references inside decrypted text protected", async () => {
    const { message } = seedPartialEdit();
    const privateMarkdown =
      "before\n[secret.pdf](urn:file:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb)\nafter";
    vi.mocked(decryptRealChatEnvelopeResult).mockResolvedValue({
      status: "ready",
      plaintext: privateMarkdown,
    });
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");
    act(() => captured.messageListProps?.onEditMessage?.(message.uuid));
    await waitFor(() =>
      expect(captured.composerProps?.editSession?.initialMarkdown).toBe(
        `Public :::${privateMarkdown}::: after`,
      ),
    );
    expect(captured.composerProps?.attachments).toEqual([]);
  });

  it("restores encrypted reply answers into the active edit tab without saving a draft", async () => {
    const { message, urn } = seedPartialEdit();
    const source = {
      ...message,
      payload: {
        kind: "markdown" as const,
        content: `[Bob](urn:quote:${SECOND_MESSAGE_UUID})\n\nAnswer [secret](${urn})`,
      },
    };
    replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [
      { ...createMessage(), uuid: SECOND_MESSAGE_UUID },
      source,
    ]);
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");
    act(() => captured.messageListProps?.onEditMessage?.(source.uuid));
    await waitFor(() =>
      expect(captured.composerProps?.editSession?.initialMarkdown).toBe(
        "Answer :::Original fragment:::",
      ),
    );
    expect(captured.composerProps?.editSession?.preserveWorkspaceReplyContext).toBe(true);
    expect(captured.composerProps?.workspaceReplySession?.tabs[0]?.answer).toBe(
      "Answer :::Original fragment:::",
    );
    expect(JSON.stringify(useWorkspaceComposerDraftStore.getState())).not.toContain(
      "Original fragment",
    );
  });

  it("does not open a partial editor without every fragment key", async () => {
    const { message } = seedPartialEdit();
    vi.mocked(decryptRealChatEnvelopeResult).mockResolvedValue({ status: "missing-key" });
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");
    act(() => captured.messageListProps?.onEditMessage?.(message.uuid));
    await screen.findByText(t("message.editUnavailable"));
    expect(captured.composerProps?.editSession).toBeNull();
  });

  it.each(["key removal", "navigation", "message update", "logout"])(
    "drops pending partial decryption after %s",
    async (change) => {
      const { owner, keyUuid, message } = seedPartialEdit();
      const decryption =
        createDeferred<Awaited<ReturnType<typeof decryptRealChatEnvelopeResult>>>();
      vi.mocked(decryptRealChatEnvelopeResult).mockReturnValue(decryption.promise);
      renderWorkspaceChatPageWithShellContexts(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
      );
      await screen.findByTestId("workspace-message-list-section");
      act(() => captured.messageListProps?.onEditMessage?.(message.uuid));
      await waitFor(() => expect(decryptRealChatEnvelopeResult).toHaveBeenCalled());
      await act(async () => {
        if (change === "key removal")
          notifyRealChatKeyChanges({
            kind: "removed",
            ownerKey: owner,
            deviceId: "mock-device",
            streamUuid: STREAM_UUID,
            keyUuid,
          });
        if (change === "navigation")
          await navigateTo?.(`/org/org-a/project/project-a/stream/${STREAM_UUID}`);
        if (change === "message update")
          useWorkspaceMessageStore.getState().applyLiveCreatedMessage({
            ...message,
            payload: { kind: "markdown", content: "Updated elsewhere" },
          });
        if (change === "logout")
          useWorkspaceAuthStore.setState({
            sessions: [],
            currentAccountId: null,
            runtimeGeneration: 2,
          });
        decryption.resolve({ status: "ready", plaintext: "Stale fragment" });
      });
      expect(captured.composerProps?.editSession).toBeNull();
    },
  );

  it("retains a partial edit after rotation and clears it when its original key is removed", async () => {
    const { owner, keyUuid, message } = seedPartialEdit();
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");
    act(() => captured.messageListProps?.onEditMessage?.(message.uuid));
    await waitFor(() =>
      expect(captured.composerProps?.editSession?.initialMarkdown).toBe(
        "Public :::Original fragment::: after",
      ),
    );
    act(() =>
      notifyRealChatKeyChanges({
        kind: "updated",
        ownerKey: owner,
        deviceId: "mock-device",
        streamUuid: STREAM_UUID,
        keyUuid: "new-key",
      }),
    );
    expect(captured.composerProps?.editSession?.initialMarkdown).toBe(
      "Public :::Original fragment::: after",
    );
    act(() =>
      notifyRealChatKeyChanges({
        kind: "removed",
        ownerKey: owner,
        deviceId: "mock-device",
        streamUuid: STREAM_UUID,
        keyUuid,
      }),
    );
    await waitFor(() =>
      expect(captured.composerProps?.editSession?.initialMarkdown).not.toBe(
        "Public :::Original fragment::: after",
      ),
    );
    expect(captured.composerProps?.editSession).toBeNull();
  });

  it.each(["menu", "ArrowUp"])(
    "edits encrypted text through %s and retains opaque store/drafts",
    async (entry) => {
      const { message, edit } = seedEncryptedReplyComposer("ready", true);
      vi.mocked(decryptRealChatMessage).mockResolvedValue("Original secret");
      renderWorkspaceChatPageWithShellContexts(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
      );
      const textbox = await screen.findByRole("textbox");
      await waitFor(() => expect(textbox).toBeEnabled());
      if (entry === "menu") act(() => captured.messageListProps?.onEditMessage?.(message.uuid));
      else fireEvent.keyDown(textbox, { key: "ArrowUp" });
      await waitFor(() => expect(screen.getByRole("textbox")).toHaveValue("Original secret"));
      fireEvent.change(screen.getByRole("textbox"), { target: { value: "Edited secret" } });
      fireEvent.click(screen.getByRole("button", { name: t("common.save") }));
      await waitFor(() => expect(edit).toHaveBeenCalled());
      expect(edit).toHaveBeenCalledWith(message, "Edited secret", expect.any(AbortSignal));
      expect(captured.editMessengerMessage).not.toHaveBeenCalled();
      expect(useWorkspaceMessageStore.getState().messagesById[message.uuid]?.payload).toEqual(
        message.payload,
      );
      expect(JSON.stringify(useWorkspaceComposerDraftStore.getState())).not.toContain(
        "Original secret",
      );
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: t("common.cancel") })).not.toBeInTheDocument(),
      );
    },
  );

  it.each(["reply", "attachment"])(
    "preserves encrypted %s references when saving an edit",
    async (kind) => {
      const { message, edit } = seedEncryptedReplyComposer("ready", true);
      const reference =
        kind === "reply"
          ? `[Bob Reed](urn:quote:${SECOND_MESSAGE_UUID})`
          : "[notes.txt](urn:file:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa)";
      vi.mocked(decryptRealChatMessage).mockResolvedValue(`${reference}\n\nOriginal secret`);
      renderWorkspaceChatPageWithShellContexts(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
      );
      await screen.findByRole("textbox");
      act(() => captured.messageListProps?.onEditMessage?.(message.uuid));
      await waitFor(() =>
        expect(screen.getByRole("textbox")).toHaveValue(
          kind === "reply" ? `${reference}\n\nOriginal secret` : "\nOriginal secret",
        ),
      );
      fireEvent.change(screen.getByRole("textbox"), {
        target: { value: kind === "reply" ? `${reference}\n\nEdited secret` : "Edited secret" },
      });
      fireEvent.click(screen.getByRole("button", { name: t("common.save") }));
      await waitFor(() =>
        expect(edit).toHaveBeenCalledWith(
          message,
          kind === "reply" ? `${reference}\n\nEdited secret` : `${reference}\nEdited secret`,
          expect.any(AbortSignal),
        ),
      );
    },
  );

  it.each(["new message", "quoted reply", "edit", "edit of a quoted reply"])(
    "keeps the selected mention inside the encrypted body for a %s",
    async (scenario) => {
      const isEdit = scenario.startsWith("edit");
      const isReply = scenario.includes("reply");
      const { message, send, edit } = seedEncryptedReplyComposer("ready", isEdit);
      const existingMention = `[Alice Stone @Bob Reed](urn:user:${USER_UUID})`;
      const quote = isReply
        ? `[Bob Reed](urn:quote:${isEdit ? SECOND_MESSAGE_UUID : MESSAGE_UUID})\n\n`
        : "";
      const original = isEdit ? `${quote}${existingMention} and ` : "Hello ";
      vi.mocked(decryptRealChatMessage).mockResolvedValue(
        isEdit ? original : "Confidential quoted message",
      );
      renderWorkspaceChatPageWithShellContexts(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
      );
      await screen.findByRole("textbox");
      if (isEdit) {
        act(() => captured.messageListProps?.onEditMessage?.(message.uuid));
        await waitFor(() => expect(screen.getByRole("textbox")).toHaveValue(original));
      } else if (isReply) {
        act(() => captured.messageListProps?.onReplyMessage?.(message.uuid));
        await screen.findByText("Confidential quoted message");
      }

      const textbox = screen.getByRole("textbox");
      const query = `${original}@bob`;
      fireEvent.change(textbox, { target: { value: query, selectionStart: query.length } });
      fireEvent.click(await screen.findByRole("option", { name: /Bob Reed/ }));
      expect(textbox).toHaveValue(`${original}@Bob Reed `);
      fireEvent.click(
        screen.getByRole("button", { name: t(isEdit ? "common.save" : "chat.sendPlaceholder") }),
      );

      const mention = `[Bob Reed](urn:user:${USER_B_UUID})`;
      if (isEdit) {
        await waitFor(() =>
          expect(edit).toHaveBeenCalledWith(
            message,
            `${original}${mention} `,
            expect.any(AbortSignal),
          ),
        );
      } else {
        await waitFor(() =>
          expect(send).toHaveBeenCalledWith(
            expect.objectContaining({ text: `${quote}${original}${mention}` }),
          ),
        );
      }
      expect(captured.sendMessengerMessage).not.toHaveBeenCalled();
      expect(captured.editMessengerMessage).not.toHaveBeenCalled();
    },
  );

  it("mentions an avatar author at the draft caret and sends the author's UUID", async () => {
    captured.renderRealMessageList = true;
    captured.renderRealComposerSection = true;
    const openWorkspaceUserProfile = vi.fn();
    const { container } = renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
      { openWorkspaceUserProfile },
    );
    const textbox = await screen.findByRole<HTMLTextAreaElement>("textbox");
    await waitFor(() => expect(captured.composerProps?.draftSessionKey).toContain(":hydrated:"));
    fireEvent.change(textbox, { target: { value: "Hello world" } });
    textbox.focus();
    textbox.setSelectionRange(5, 6);
    const avatar = container.querySelector("[data-workspace-peer-avatar]");
    if (avatar == null) throw new Error("Expected the author avatar");

    fireEvent.contextMenu(avatar);
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: t("workspaceMessenger.mentionInComposer"),
      }),
    );
    expect(textbox).toHaveValue("Hello @Bob Reed world");
    await waitFor(() => {
      expect(textbox).toHaveFocus();
      expect(textbox.selectionStart).toBe("Hello @Bob Reed ".length);
    });
    expect(openWorkspaceUserProfile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: t("chat.sendPlaceholder") }));
    await waitFor(() =>
      expect(captured.sendMessengerMessage).toHaveBeenCalledWith(
        expect.objectContaining({ markdown: `Hello [Bob Reed](urn:user:${USER_B_UUID}) world` }),
      ),
    );
  });

  it("opens the selected profile from a decrypted message", async () => {
    seedEncryptedReplyComposer();
    captured.renderRealMessageList = true;
    vi.mocked(decryptRealChatMessageResult).mockResolvedValueOnce({
      status: "ready",
      plaintext: `Hello [Bob Reed](urn:user:${USER_B_UUID})`,
    });
    const openWorkspaceUserProfile = vi.fn();
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
      { openWorkspaceUserProfile },
    );

    fireEvent.click(await screen.findByRole("button", { name: "@Bob Reed" }));
    expect(openWorkspaceUserProfile).toHaveBeenCalledExactlyOnceWith(USER_B_UUID);
  });

  it.each(["adding", "clearing"])(
    "keeps edited answers when %s encrypted quotes",
    async (action) => {
      const { message, edit } = seedEncryptedReplyComposer("ready", true);
      const first = {
        ...createSecondMessage(),
        payload: { kind: "e2ee" as const, keyUuid: "first-key", content: "first-ciphertext" },
      };
      const second = {
        ...createThirdMessage(),
        payload: { kind: "e2ee" as const, keyUuid: "second-key", content: "second-ciphertext" },
      };
      const added = { ...second, uuid: "99999999-9999-4999-8999-999999999994" };
      replaceTestConversationWindow(message.conversationId, [message, first, second, added]);
      const firstQuote = `[Bob Reed](urn:quote:${first.uuid})`;
      const secondQuote = `[Bob Reed](urn:quote:${second.uuid})`;
      vi.mocked(decryptRealChatMessage).mockImplementation((_runtime, source) => {
        if (source.uuid === message.uuid)
          return Promise.resolve(
            `${firstQuote}\n\nFirst answer\n\n${secondQuote}\n\nSecond answer`,
          );
        return Promise.resolve(
          source.uuid === first.uuid ? "First quoted text" : "Second quoted text",
        );
      });
      renderWorkspaceChatPageWithShellContexts(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
      );
      await screen.findByRole("textbox");
      act(() => captured.messageListProps?.onEditMessage?.(message.uuid));
      await waitFor(() => expect(screen.getByRole("textbox")).toHaveValue("First answer"));
      expect(screen.getByText("First quoted text")).toBeInTheDocument();
      const tabs = screen.getAllByRole("tab");
      expect(tabs).toHaveLength(2);
      fireEvent.click(tabs[1]!);
      const textbox = screen.getByRole("textbox");
      await waitFor(() => expect(textbox).toHaveValue("Second answer"));
      fireEvent.change(textbox, { target: { value: "Updated second answer" } });
      let expected = "Updated second answer";
      if (action === "adding") {
        act(() => captured.messageListProps?.onAddReplyMessage?.(added.uuid));
        await waitFor(() => {
          expect(screen.getAllByRole("tab")).toHaveLength(3);
          expect(screen.getByRole("textbox")).toHaveValue("");
        });
        expected = `${firstQuote}\n\nFirst answer\n\n${secondQuote}\n\n${expected}\n\n[Bob Reed](urn:quote:${added.uuid})`;
      } else {
        const chrome = textbox
          .closest('[role="form"]')
          ?.querySelector<HTMLElement>("[data-composer-reply-chrome]");
        if (!chrome) throw new Error("Missing reply controls");
        fireEvent.click(within(chrome).getByRole("button", { name: t("common.cancel") }));
        expect(screen.getByRole("textbox")).toHaveValue(expected);
      }
      fireEvent.click(screen.getByRole("button", { name: t("common.save") }));
      await waitFor(() =>
        expect(edit).toHaveBeenCalledWith(message, expected, expect.any(AbortSignal)),
      );
    },
  );

  it("quotes all selected encrypted messages in one reply", async () => {
    const { message } = seedEncryptedReplyComposer();
    const second = {
      ...createSecondMessage(),
      payload: { kind: "e2ee" as const, keyUuid: "second-key", content: "second-ciphertext" },
    };
    replaceTestConversationWindow(message.conversationId, [message, second]);
    vi.mocked(decryptRealChatMessage).mockImplementation((_runtime, source) =>
      Promise.resolve(source.uuid === message.uuid ? "First quote" : "Second quote"),
    );
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByRole("textbox");
    act(() => {
      captured.messageListProps?.onToggleMessageSelection?.(message.uuid);
      captured.messageListProps?.onToggleMessageSelection?.(second.uuid);
    });
    act(() => captured.messageListProps?.onReplySelectedMessages?.());
    expect(await screen.findByText("Second quote")).toBeInTheDocument();
    expect(screen.getAllByRole("tab")).toHaveLength(2);
    expect(captured.messageListProps?.selectedMessageUuids?.size).toBe(0);
  });

  it("retains a failed encrypted edit for retry and restores the draft on cancel", async () => {
    const { message, edit } = seedEncryptedReplyComposer("ready", true);
    edit.mockRejectedValueOnce(new Error("Save failed"));
    vi.mocked(decryptRealChatMessage).mockResolvedValue("Original secret");
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    const textbox = await screen.findByRole("textbox");
    fireEvent.change(textbox, { target: { value: "Unsent draft" } });
    act(() => captured.messageListProps?.onEditMessage?.(message.uuid));
    await waitFor(() => expect(textbox).toHaveValue("Original secret"));
    fireEvent.change(textbox, { target: { value: "Retry this edit" } });
    fireEvent.click(screen.getByRole("button", { name: t("common.save") }));
    await waitFor(() => expect(edit).toHaveBeenCalledOnce());
    expect(await screen.findByText("Save failed")).toBeInTheDocument();
    expect(textbox).toHaveValue("Retry this edit");
    fireEvent.click(screen.getByRole("button", { name: t("common.cancel") }));
    await waitFor(() => expect(textbox).toHaveValue("Unsent draft"));
  });

  it.each(["key removal", "navigation", "message update", "logout"])(
    "drops pending encrypted edit after %s",
    async (change) => {
      const { owner, message } = seedEncryptedReplyComposer("ready", true);
      const decrypt = createDeferred<string | null>();
      vi.mocked(decryptRealChatMessage).mockReturnValue(decrypt.promise);
      renderWorkspaceChatPageWithShellContexts(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
      );
      await screen.findByTestId("workspace-message-list-section");
      act(() => captured.messageListProps?.onEditMessage?.(message.uuid));
      await waitFor(() => expect(decryptRealChatMessage).toHaveBeenCalled());
      await act(async () => {
        if (change === "key removal")
          notifyRealChatKeyChanges({
            kind: "removed",
            ownerKey: owner,
            deviceId: "mock-device",
            streamUuid: STREAM_UUID,
            keyUuid: "reply-key",
          });
        if (change === "logout")
          useWorkspaceAuthStore.setState({
            sessions: [],
            currentAccountId: null,
            runtimeGeneration: 2,
          });
        if (change === "navigation")
          await navigateTo?.(`/org/org-a/project/project-a/stream/${STREAM_UUID}`);
        if (change === "message update")
          useWorkspaceMessageStore.getState().applyLiveCreatedMessage({
            ...message,
            payload: { kind: "e2ee", keyUuid: "reply-key", content: "updated" },
          });
        decrypt.resolve("Stale secret");
      });
      expect(screen.queryByRole("button", { name: t("common.cancel") })).not.toBeInTheDocument();
      expect(screen.queryByDisplayValue("Stale secret")).not.toBeInTheDocument();
    },
  );

  it("clears an open encrypted editor when its historical key is removed", async () => {
    const { owner, message } = seedEncryptedReplyComposer("ready", true);
    vi.mocked(decryptRealChatMessage).mockResolvedValue("Historical secret");
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");
    act(() => captured.messageListProps?.onEditMessage?.(message.uuid));
    await waitFor(() => expect(screen.getByRole("textbox")).toHaveValue("Historical secret"));
    act(() =>
      notifyRealChatKeyChanges({
        kind: "removed",
        ownerKey: owner,
        deviceId: "mock-device",
        streamUuid: STREAM_UUID,
        keyUuid: "reply-key",
      }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: t("common.cancel") })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("textbox")).not.toHaveValue("Historical secret");
  });

  it("clears the prior encrypted editor when switching to an undecryptable message", async () => {
    const { owner, message } = seedEncryptedReplyComposer("ready", true);
    const nextMessage: MessengerMessage = {
      ...message,
      uuid: SECOND_MESSAGE_UUID,
      payload: { kind: "e2ee", keyUuid: "next-key", content: "next-ciphertext" },
    };
    replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [message, nextMessage]);
    replaceTestConversationWindow(`stream:${STREAM_UUID}`, [message, nextMessage]);
    vi.mocked(decryptRealChatMessage).mockImplementation((_runtime, candidate) =>
      Promise.resolve(candidate.uuid === message.uuid ? "Historical secret" : null),
    );
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");
    act(() => captured.messageListProps?.onEditMessage?.(message.uuid));
    await waitFor(() => expect(screen.getByRole("textbox")).toHaveValue("Historical secret"));

    act(() => captured.messageListProps?.onEditMessage?.(nextMessage.uuid));
    await screen.findByText(t("message.editUnavailable"));
    act(() =>
      notifyRealChatKeyChanges({
        kind: "removed",
        ownerKey: owner,
        deviceId: "mock-device",
        streamUuid: STREAM_UUID,
        keyUuid: "reply-key",
      }),
    );

    await waitFor(() =>
      expect(screen.queryByRole("button", { name: t("common.cancel") })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("textbox")).not.toHaveValue("Historical secret");
  });

  it.each(["topic", "stream"])(
    "replies to decrypted messages from a %s with an encrypted reference and no durable plaintext draft",
    async (kind) => {
      const { owner, message, send } = seedEncryptedReplyComposer();
      vi.mocked(decryptRealChatMessage).mockResolvedValue("Confidential quoted message");
      const hydrate = vi.fn();
      useWorkspaceComposerDraftStore.setState({ hydrateDraft: hydrate });
      const topicRoute = `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`;
      renderWorkspaceChatPageWithShellContexts(
        kind === "stream" ? `/org/org-a/project/project-a/stream/${STREAM_UUID}` : topicRoute,
        {},
        "chat",
        undefined,
        true,
      );
      await screen.findByRole("textbox");
      act(() => captured.messageListProps?.onReplyMessage?.(message.uuid));
      expect(await screen.findByText("Confidential quoted message")).toBeInTheDocument();
      expect(screen.getByTestId("workspace-location")).toHaveTextContent(topicRoute);
      const textbox = screen.getByRole("textbox");
      fireEvent.change(textbox, { target: { value: "Encrypted answer" } });
      fireEvent.click(screen.getByRole("button", { name: t("chat.sendPlaceholder") }));
      await waitFor(() =>
        expect(send).toHaveBeenCalledWith(
          expect.objectContaining({
            text: `[Bob Reed](urn:quote:${MESSAGE_UUID})\n\nEncrypted answer`,
            topicUuid: TOPIC_UUID,
          }),
        ),
      );
      expect(screen.queryByText("Confidential quoted message")).not.toBeInTheDocument();
      expect(textbox).toHaveValue("");
      expect(useWorkspaceMessageStore.getState().messagesById[message.uuid]?.payload).toEqual(
        message.payload,
      );
      expect(
        selectWorkspaceComposerDraft(
          useWorkspaceComposerDraftStore.getState(),
          owner,
          `topic:${STREAM_UUID}:${TOPIC_UUID}`,
        ),
      ).toBeNull();
      expect(hydrate).not.toHaveBeenCalled();
      expect(captured.syncWorkspaceComposerDraft).not.toHaveBeenCalled();
      expect(captured.sendMessengerMessage).not.toHaveBeenCalled();
    },
  );

  it.each(["missing-key", "route", "generation", "ciphertext", "key-removal"])(
    "ignores an encrypted reply resolution after %s",
    async (change) => {
      const { owner, message } = seedEncryptedReplyComposer();
      const decryption = createDeferred<string | null>();
      vi.mocked(decryptRealChatMessage).mockReturnValue(decryption.promise);
      const topicRoute = `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`;
      renderWorkspaceChatPageWithShellContexts(topicRoute);
      const textbox = await screen.findByRole("textbox");
      fireEvent.change(textbox, { target: { value: "Keep my answer" } });
      act(() => captured.messageListProps?.onReplyMessage?.(message.uuid));
      await waitFor(() => expect(decryptRealChatMessage).toHaveBeenCalled());
      if (change === "route") {
        await act(async () => {
          await navigateTo?.(`/org/org-a/project/project-a/stream/${STREAM_UUID}`);
        });
        await act(async () => {
          await navigateTo?.(topicRoute);
        });
      } else if (change === "generation") {
        const next = { ...createSession(), runtimeGeneration: 2 };
        act(() => useWorkspaceAuthStore.setState({ sessions: [next], runtimeGeneration: 2 }));
      } else if (change === "ciphertext") {
        act(() =>
          replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [
            {
              ...message,
              payload: { kind: "e2ee", keyUuid: "reply-key", content: "replaced-ciphertext" },
            },
          ]),
        );
      } else if (change === "key-removal") {
        act(() =>
          notifyRealChatKeyChanges({
            kind: "removed",
            ownerKey: owner,
            deviceId: "mock-device",
            streamUuid: STREAM_UUID,
            keyUuid: "reply-key",
          }),
        );
      }
      await act(async () => {
        decryption.resolve(change === "missing-key" ? null : "Late confidential quote");
        await decryption.promise;
      });
      expect(screen.queryByText("Late confidential quote")).not.toBeInTheDocument();
      if (change === "missing-key" || change === "ciphertext" || change === "key-removal") {
        expect(screen.getByRole("textbox")).toHaveValue("Keep my answer");
      }
      expect(captured.syncWorkspaceComposerDraft).not.toHaveBeenCalled();
    },
  );

  it("keeps encrypted answers across key rotation and clears only a revoked quote", async () => {
    const { owner, message } = seedEncryptedReplyComposer();
    vi.mocked(decryptRealChatMessage).mockResolvedValue("Secret quote before rotation");
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    const textbox = await screen.findByRole("textbox");
    fireEvent.change(textbox, { target: { value: "Keep this encrypted answer" } });
    act(() => captured.messageListProps?.onReplyMessage?.(message.uuid));
    await screen.findByText("Secret quote before rotation");
    act(() => {
      const catalog = useMessengerStore.getState();
      const stream = catalog.streamsById[STREAM_UUID];
      if (stream == null) throw new Error("Expected stream");
      useMessengerStore.setState({
        streamsById: {
          ...catalog.streamsById,
          [STREAM_UUID]: { ...stream, currentEncryptionKey: { keyUuid: "rotated-key" } },
        },
      });
      notifyRealChatKeyChanges({
        kind: "updated",
        ownerKey: owner,
        deviceId: "mock-device",
        streamUuid: STREAM_UUID,
        keyUuid: "rotated-key",
      });
    });
    expect(screen.getByRole("textbox")).toHaveValue("Keep this encrypted answer");
    expect(screen.getByText("Secret quote before rotation")).toBeInTheDocument();
    act(() =>
      notifyRealChatKeyChanges({
        kind: "removed",
        ownerKey: owner,
        deviceId: "mock-device",
        streamUuid: STREAM_UUID,
        keyUuid: "reply-key",
      }),
    );
    expect(screen.queryByText("Secret quote before rotation")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox")).toHaveValue("Keep this encrypted answer");
  });

  it("keeps rapid encrypted additions in click order", async () => {
    const { message } = seedEncryptedReplyComposer();
    const second = {
      ...message,
      uuid: SECOND_MESSAGE_UUID,
      payload: { kind: "e2ee" as const, keyUuid: "second-key", content: "second-ciphertext" },
    };
    const third = {
      ...message,
      uuid: "33333333-3333-4333-8333-333333333333",
      payload: { kind: "e2ee" as const, keyUuid: "third-key", content: "third-ciphertext" },
    };
    replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [message, second, third]);
    const deferred = createDeferred<string | null>();
    vi.mocked(decryptRealChatMessage).mockImplementation(async (_runtime, source) =>
      source.uuid === second.uuid
        ? deferred.promise
        : source.uuid === third.uuid
          ? "Third secret"
          : "First secret",
    );
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByRole("textbox");
    act(() => captured.messageListProps?.onReplyMessage?.(message.uuid));
    await screen.findByText("First secret");
    act(() => {
      captured.messageListProps?.onAddReplyMessage?.(second.uuid);
      captured.messageListProps?.onAddReplyMessage?.(third.uuid);
    });
    await act(async () => {
      deferred.resolve("Second secret");
      await deferred.promise;
    });
    await screen.findByText("Third secret");
    expect(screen.getAllByRole("tab")).toHaveLength(3);
  });

  it("revokes only the encrypted reply tab belonging to the changed key", async () => {
    const { owner, message } = seedEncryptedReplyComposer();
    const second = {
      ...message,
      uuid: SECOND_MESSAGE_UUID,
      payload: { kind: "e2ee" as const, keyUuid: "second-key", content: "second-ciphertext" },
    };
    replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [message, second]);
    vi.mocked(decryptRealChatMessage).mockImplementation((_runtime, source) =>
      Promise.resolve(source.uuid === message.uuid ? "First secret" : "Second secret"),
    );
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByRole("textbox");
    act(() => captured.messageListProps?.onReplyMessage?.(message.uuid));
    await screen.findByText("First secret");
    act(() => captured.messageListProps?.onAddReplyMessage?.(second.uuid));
    await screen.findByText("Second secret");
    act(() =>
      notifyRealChatKeyChanges({
        kind: "removed",
        ownerKey: owner,
        deviceId: "mock-device",
        streamUuid: STREAM_UUID,
        keyUuid: "reply-key",
      }),
    );
    expect(screen.queryByText("First secret")).not.toBeInTheDocument();
    expect(screen.getByText("Second secret")).toBeInTheDocument();
  });

  it("replies to historical markdown in an encrypted chat and cancels the ephemeral quote", async () => {
    const { message, send } = seedEncryptedReplyComposer();
    replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [
      {
        ...message,
        payload: { kind: "markdown", content: "Historical readable message" },
      },
    ]);
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    const textbox = await screen.findByRole("textbox");
    fireEvent.change(textbox, { target: { value: "Existing answer" } });
    act(() => captured.messageListProps?.onReplyMessage?.(message.uuid));
    const composer = within(screen.getByRole("form", { name: t("a11y.messageComposer") }));
    await composer.findByText("Historical readable message");
    expect(decryptRealChatMessage).not.toHaveBeenCalled();
    fireEvent.click(
      within(screen.getByRole("form", { name: t("a11y.messageComposer") })).getByRole("button", {
        name: t("common.cancel"),
      }),
    );
    expect(composer.queryByText("Historical readable message")).not.toBeInTheDocument();
    expect(textbox).toHaveValue("Existing answer");
    fireEvent.click(screen.getByRole("button", { name: t("chat.sendPlaceholder") }));
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith(expect.objectContaining({ text: "Existing answer" })),
    );
    expect(captured.sendMessengerMessage).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "prepares ordinary fragment keys without channel rotation (initialize=%s) and retries by placement",
    async (initialize) => {
      const session = createSession();
      useWorkspaceAuthStore.getState().setSession(session);
      const owner = workspaceRuntimeOwnerKey(session);
      const keyUuid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab";
      let sendKeyUuid: string | null = initialize ? null : keyUuid;
      const bootstrap = createBootstrapPayload();
      useMessengerStore.getState().replaceBootstrapState(owner, {
        ...bootstrap,
        streams: bootstrap.streams.map((stream) => ({
          ...stream,
          encryption: false,
          currentEncryptionKey: initialize ? null : { keyUuid },
        })),
      });
      const prepareFragmentKey = vi.fn().mockImplementation(() => {
        sendKeyUuid = keyUuid;
        return Promise.resolve(keyUuid);
      });
      const reissueKey = vi.fn();
      const uncertainDelivery = createDeferred<{ status: "skipped" }>();
      const retryDelivery = createDeferred<void>();
      let attempt = 0;
      const send = vi
        .fn()
        .mockImplementation(async (input: Parameters<RealChatSession["send"]>[0]) => {
          const fragments = input.secretFragments ?? [];
          const payloads = fragments.map(
            (fragment, index) =>
              fragment.preparedPayload ?? {
                kind: "e2ee" as const,
                keyUuid,
                content: { bytes: new Uint8Array([index + 1]) },
              },
          );
          const markdown = input.buildMarkdown?.(payloads);
          expect(markdown).toContain("Public ");
          expect(markdown).toContain("urn:secret:v1:");
          expect(markdown).not.toContain("private-one");
          expect(markdown).not.toContain("private-two");
          attempt += 1;
          if (attempt === 1) return uncertainDelivery.promise;
          if (markdown == null) throw new Error("Missing prepared fragment receipt");
          await retryDelivery.promise;
          return {
            status: "applied",
            ownerKey: owner,
            message: receiveMockSendReceipt(
              owner,
              createSentMessage({ ...input, streamUuid: STREAM_UUID, markdown }),
            ),
          };
        });
      captured.openRealChatSession.mockResolvedValue({
        device: { deviceId: "mock-device", deviceName: "Test" },
        load: vi.fn(),
        ingest: vi.fn(),
        subscribe: () => () => undefined,
        dispose: vi.fn(),
        getState: () => ({
          access: sendKeyUuid == null ? "missing" : "ready",
          sendKeyUuid,
          pending: false,
          requestStatus: "idle",
          error: null,
        }),
        getRights: () => ({
          canRequest: !initialize,
          canGrant: true,
          canReject: true,
          canRotate: false,
          canSend: true,
        }),
        prepareFragmentKey,
        reissueKey,
        send,
      });
      renderWorkspaceChatPageWithShellContexts(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
      );
      await waitFor(() => expect(captured.composerProps?.secretFragments?.canRotate).toBe(true));
      const content = "Public :::private-one::: middle :::private-two::: end";
      act(() => captured.composerProps?.onComposerValueChange(content));
      expect(captured.syncWorkspaceComposerDraft).not.toHaveBeenCalled();
      const onSend = captured.composerProps?.onSend;
      if (onSend == null) throw new Error("Expected composer");
      await act(async () => {
        await onSend(content);
      });
      expect(
        Object.values(useMessengerOutboxStore.getState().outgoingMessagesByPlacementUuid)[0]
          ?.status,
      ).toBe("sending");
      await act(async () => {
        await onSend(content, undefined, undefined, { createNewKey: true });
      });
      await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
      expect(
        Object.values(useMessengerOutboxStore.getState().outgoingMessagesByPlacementUuid),
      ).toHaveLength(2);
      expect(send.mock.calls[1]?.[0].canonicalMessageUuid).not.toBe(
        send.mock.calls[0]?.[0].canonicalMessageUuid,
      );
      act(() => {
        uncertainDelivery.resolve({ status: "skipped" });
      });
      await waitFor(() =>
        expect(
          Object.values(useMessengerOutboxStore.getState().outgoingMessagesByPlacementUuid)[0]
            ?.status,
        ).toBe("failed"),
      );
      const firstOutgoing = Object.values(
        useMessengerOutboxStore.getState().outgoingMessagesByPlacementUuid,
      )[0];
      expect(firstOutgoing?.encryption?.preparedMarkdown).toContain("urn:secret:v1:");
      if (!firstOutgoing) throw new Error("Expected outgoing secret");
      act(() => captured.messageListProps?.onRetryOutgoingMessage?.(firstOutgoing.placementUuid));
      await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
      await act(() => {
        retryDelivery.resolve();
        return retryDelivery.promise;
      });
      await waitFor(() => expect(captured.messageListProps?.outgoingMessages).toEqual([]));
      expect(send).toHaveBeenCalledTimes(3);
      expect(prepareFragmentKey).toHaveBeenCalledTimes(2);
      expect(prepareFragmentKey).toHaveBeenNthCalledWith(1, false);
      expect(prepareFragmentKey).toHaveBeenLastCalledWith(true);
      expect(reissueKey).not.toHaveBeenCalled();
      expect(send.mock.calls[2]?.[0]).toMatchObject({
        canonicalMessageUuid: send.mock.calls[0]?.[0].canonicalMessageUuid,
        secretFragments: firstOutgoing?.encryption?.fragments?.map((preparedPayload, index) => ({
          text: index === 0 ? "private-one" : "private-two",
          preparedPayload,
        })),
      });
      expect(captured.sendMessengerMessage).not.toHaveBeenCalled();
    },
  );

  it("preserves the protected draft typed while preparing the previous send", async () => {
    const { owner, keyUuid, prepareFragmentKey } = seedPartialEdit();
    const keyPreparation = createDeferred<string>();
    prepareFragmentKey.mockReturnValueOnce(keyPreparation.promise);
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    const first = "Public :::first secret:::";
    const second = "Public :::next secret:::";
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await waitFor(() => expect(captured.composerProps?.secretFragments?.canRotate).toBe(true));
    act(() => captured.composerProps?.onComposerValueChange(first));
    const onSend = captured.composerProps?.onSend;
    if (onSend == null) throw new Error("Expected composer");
    let sendPromise: Promise<unknown> = Promise.resolve();
    act(() => {
      sendPromise = Promise.resolve(onSend(first));
    });
    await waitFor(() => expect(prepareFragmentKey).toHaveBeenCalledOnce());
    act(() => captured.composerProps?.onComposerValueChange(second));
    await act(async () => {
      keyPreparation.resolve(keyUuid);
      await sendPromise;
    });

    await expect(sendPromise).resolves.toEqual({ shouldClearComposer: false });
    expect(captured.composerProps?.draftInitialValue).toBe(second);
    expect(
      selectWorkspaceComposerDraft(
        useWorkspaceComposerDraftStore.getState(),
        owner,
        conversationId,
      ),
    ).toBeNull();
    expect(captured.syncWorkspaceComposerDraft).not.toHaveBeenCalled();
    expect(
      Object.values(useMessengerOutboxStore.getState().outgoingMessagesByPlacementUuid)[0],
    ).toMatchObject({
      markdown: first,
      encryption: { keyUuid, mode: "fragments" },
    });
  });

  it("retains uploaded attachments when async secret key preparation fails before enqueue", async () => {
    const prepareFragmentKey = vi.fn().mockRejectedValue(new Error("storage-failed"));
    captured.openRealChatSession.mockResolvedValue({
      device: { deviceId: "mock-device", deviceName: "Test" },
      load: vi.fn(),
      ingest: vi.fn(),
      subscribe: () => () => undefined,
      dispose: vi.fn(),
      getState: () => ({
        access: "missing",
        sendKeyUuid: null,
        pending: false,
        requestStatus: "idle",
        error: null,
      }),
      getRights: () => ({
        canRequest: true,
        canGrant: false,
        canReject: false,
        canRotate: false,
        canSend: true,
      }),
      prepareFragmentKey,
    });
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await waitFor(() => expect(captured.composerProps?.secretFragments?.canRotate).toBe(true));
    act(() =>
      captured.composerProps?.onAddAttachments?.([
        new File(["file"], "retained.txt", { type: "text/plain" }),
      ]),
    );
    await waitFor(() => expect(captured.composerProps?.attachments?.[0]?.status).toBe("ready"));
    const onSend = captured.composerProps?.onSend;
    if (!onSend) throw new Error("Expected composer");
    await act(async () => {
      await expect(onSend("Public :::private::: end")).rejects.toThrow();
    });
    expect(captured.composerProps?.attachments?.[0]?.fileName).toBe("retained.txt");
    expect(captured.composerProps?.attachments?.[0]?.status).toBe("ready");
    expect(useMessengerOutboxStore.getState().outgoingMessagesByPlacementUuid).toEqual({});
    expect(captured.deleteWorkspaceFile).not.toHaveBeenCalled();
  });

  it("queues encrypted sends without blocking typing or persisting plaintext drafts", async () => {
    const session = { ...createSession(), organizationOrigin: "http://127.0.0.1:9100" };
    useWorkspaceAuthStore.getState().setSession(session);
    const owner = workspaceRuntimeOwnerKey(session);
    const bootstrap = createBootstrapPayload();
    useMessengerStore.getState().replaceBootstrapState(owner, {
      ...bootstrap,
      streams: bootstrap.streams.map((stream) => ({
        ...stream,
        encryption: true,
        currentEncryptionKey: {
          keyUuid: "mock-key",
        },
      })),
    });
    const firstDelivery = createDeferred<void>();
    const send = vi.fn().mockImplementationOnce((input: Parameters<RealChatSession["send"]>[0]) => {
      const receipt = prepareEncryptedSendReceipt(owner, input);
      return firstDelivery.promise.then(receipt);
    });
    captured.openRealChatSession.mockResolvedValue({
      device: { deviceId: "mock-device", deviceName: "Test" },
      load: vi.fn().mockResolvedValue(undefined),
      ingest: vi.fn().mockResolvedValue(undefined),
      subscribe: () => () => undefined,
      dispose: vi.fn(),
      getState: () => ({ access: "ready", pending: false, requestStatus: "idle", error: null }),
      getRights: () => ({ canRequest: true, canGrant: true, canReject: true }),
      send,
    });
    const hydrate = vi.fn();
    useWorkspaceComposerDraftStore.setState({ hydrateDraft: hydrate });
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    const textbox = await screen.findByRole("textbox");
    expect(screen.getByRole("form", { name: t("a11y.messageComposer") })).toHaveClass("rounded-xl");
    expect(screen.queryByText("Test mode: no real encryption")).not.toBeInTheDocument();
    fireEvent.change(textbox, { target: { value: "Local test message" } });
    fireEvent.click(screen.getByRole("button", { name: t("chat.sendPlaceholder") }));
    await waitFor(() => expect(textbox).toHaveValue(""));
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "Local test message",
        topicUuid: TOPIC_UUID,
      }),
    );
    expect(hydrate).not.toHaveBeenCalled();
    expect(
      Object.keys(useMessengerOutboxStore.getState().outgoingMessagesByPlacementUuid),
    ).toHaveLength(1);
    expect(textbox).not.toBeDisabled();
    expect(textbox).toHaveFocus();
    expect(
      selectWorkspaceComposerDraft(
        useWorkspaceComposerDraftStore.getState(),
        owner,
        `topic:${STREAM_UUID}:${TOPIC_UUID}`,
      ),
    ).toBeNull();
    send.mockRejectedValueOnce(new Error("crypto operation failure"));
    fireEvent.change(textbox, { target: { value: "Keep this text" } });
    fireEvent.click(screen.getByRole("button", { name: t("chat.sendPlaceholder") }));
    await waitFor(() =>
      expect(captured.messageListProps?.outgoingMessages?.[1]).toMatchObject({
        markdown: "Keep this text",
        status: "failed",
      }),
    );
    const failedOutgoing = captured.messageListProps?.outgoingMessages?.[1];
    if (failedOutgoing == null) throw new Error("Expected failed outgoing message");
    expect(getTestOutgoingEntry(failedOutgoing.placementUuid).encryption).toMatchObject({
      keyUuid: "mock-key",
      deviceId: "mock-device",
    });
    expect(textbox).toHaveValue("");
    expect(captured.sendMessengerMessage).not.toHaveBeenCalled();
    await act(async () => {
      firstDelivery.resolve();
      await firstDelivery.promise;
    });
    await waitFor(() => expect(captured.messageListProps?.outgoingMessages).toHaveLength(1));
    send.mockClear();
    const overPlaintextLimit = "A".repeat(40_001);
    fireEvent.change(textbox, { target: { value: overPlaintextLimit } });
    fireEvent.click(screen.getByRole("button", { name: t("chat.sendPlaceholder") }));
    await waitFor(() => expect(screen.getByText(t("composer.messageTooLong"))).toBeInTheDocument());
    expect(send).not.toHaveBeenCalled();
    expect(textbox).toHaveValue(overPlaintextLimit);
  });
  it.each([
    { name: "screen.png", contentType: "image/png", urnType: "image" },
    { name: "clip.mp4", contentType: "video/mp4", urnType: "video" },
    { name: "report.pdf", contentType: "application/pdf", urnType: "file" },
  ])(
    "retains encrypted $urnType references in the outbox across retries without re-uploading",
    async ({ name, contentType, urnType }) => {
      const runtime = useWorkspaceAuthStore.getState().getCurrentRuntimeContext();
      if (runtime == null) throw new Error("Expected runtime");
      const owner = workspaceRuntimeOwnerKey(runtime);
      const bootstrap = createBootstrapPayload();
      useMessengerStore.getState().replaceBootstrapState(owner, {
        ...bootstrap,
        streams: bootstrap.streams.map((stream) => ({
          ...stream,
          encryption: true,
          currentEncryptionKey: { keyUuid: "mock-key" },
        })),
      });
      const send = vi
        .fn()
        .mockResolvedValueOnce({ status: "stale" })
        .mockImplementation((input: Parameters<RealChatSession["send"]>[0]) =>
          Promise.resolve(prepareEncryptedSendReceipt(owner, input)()),
        );
      captured.openRealChatSession.mockResolvedValue({
        device: { deviceId: "mock-device", deviceName: "Test" },
        load: vi.fn().mockResolvedValue(undefined),
        ingest: vi.fn().mockResolvedValue(undefined),
        subscribe: () => () => undefined,
        dispose: vi.fn(),
        getState: () => ({ access: "ready", pending: false, requestStatus: "idle", error: null }),
        getRights: () => ({ canRequest: true, canGrant: true, canReject: true }),
        send,
      });
      const file = new File(
        [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
        name,
        { type: contentType },
      );
      const upload = createDeferred<{
        uuid: string;
        name: string;
        content_type: string;
        size_bytes: number;
      }>();
      captured.uploadWorkspaceFileWithProgress.mockReturnValueOnce(upload.promise);
      const { container } = renderWorkspaceChatPageWithShellContexts(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
      );
      const textbox = await screen.findByRole("textbox");
      const input = container.querySelector('input[type="file"]');
      if (input == null) throw new Error("Expected file picker");
      fireEvent.change(input, { target: { files: [file] } });
      await waitFor(() => expect(captured.uploadWorkspaceFileWithProgress).toHaveBeenCalledOnce());
      expect(captured.uploadWorkspaceFileWithProgress).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ file, streamUuid: STREAM_UUID }),
      );
      const sendButton = screen.getByRole("button", { name: t("chat.sendPlaceholder") });
      expect(sendButton).toBeDisabled();
      expect(send).not.toHaveBeenCalled();
      await act(async () => {
        upload.resolve({
          uuid: "99999999-9999-4999-8999-999999999999",
          name,
          content_type: contentType,
          size_bytes: file.size,
        });
        await upload.promise;
      });
      await waitFor(() => expect(sendButton).not.toBeDisabled());
      fireEvent.change(textbox, { target: { value: "Keep with attachment" } });
      fireEvent.click(sendButton);
      await waitFor(() =>
        expect(captured.messageListProps?.outgoingMessages?.[0]?.status).toBe("failed"),
      );
      expect(screen.queryByText(name)).not.toBeInTheDocument();
      expect(textbox).toHaveValue("");
      expect(textbox).not.toBeDisabled();
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({
          text: expect.stringContaining(`urn:${urnType}:99999999-9999-4999-8999-999999999999`),
          topicUuid: TOPIC_UUID,
        }),
      );
      const outgoing = captured.messageListProps?.outgoingMessages?.[0];
      if (!outgoing) throw new Error("Missing failed attachment message");
      const { canonicalMessageUuid } = getTestOutgoingEntry(outgoing.placementUuid);
      expect(outgoing.markdown).toContain("\nKeep with attachment");
      send.mockRejectedValueOnce(new Error("send failed"));
      act(() => captured.messageListProps?.onRetryOutgoingMessage?.(outgoing.placementUuid));
      await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
      await waitFor(() =>
        expect(captured.messageListProps?.outgoingMessages?.[0]?.status).toBe("failed"),
      );
      act(() => captured.messageListProps?.onRetryOutgoingMessage?.(outgoing.placementUuid));
      await waitFor(() => expect(captured.messageListProps?.outgoingMessages).toEqual([]));
      expect(send).toHaveBeenCalledTimes(3);
      expect(send.mock.calls[2]?.[0]).toMatchObject({
        text: outgoing.markdown,
        canonicalMessageUuid,
      });
      expect(captured.uploadWorkspaceFileWithProgress).toHaveBeenCalledOnce();
      expect(captured.sendMessengerMessage).not.toHaveBeenCalled();
      expect(useMessengerOutboxStore.getState().outgoingMessagesByPlacementUuid).toEqual({});
      expect(
        selectWorkspaceComposerDraft(
          useWorkspaceComposerDraftStore.getState(),
          owner,
          `topic:${STREAM_UUID}:${TOPIC_UUID}`,
        ),
      ).toBeNull();
      expect(captured.deleteWorkspaceFile).not.toHaveBeenCalled();
    },
  );

  it.each(["applied", "failed", "credentials-refreshed"] as const)(
    "keeps an encrypted attachment after unmount when delivery is %s",
    async (outcome) => {
      const runtime = useWorkspaceAuthStore.getState().getCurrentRuntimeContext();
      if (runtime == null) throw new Error("Expected runtime");
      const bootstrap = createBootstrapPayload();
      useMessengerStore.getState().replaceBootstrapState(workspaceRuntimeOwnerKey(runtime), {
        ...bootstrap,
        streams: bootstrap.streams.map((stream) => ({
          ...stream,
          encryption: true,
          currentEncryptionKey: { keyUuid: "mock-key" },
        })),
      });
      const pendingSend = createDeferred<void>();
      const send = vi.fn().mockImplementation((input: Parameters<RealChatSession["send"]>[0]) => {
        const receipt = prepareEncryptedSendReceipt(workspaceRuntimeOwnerKey(runtime), input);
        return pendingSend.promise.then(receipt);
      });
      captured.openRealChatSession.mockResolvedValue({
        device: { deviceId: "mock-device", deviceName: "Test" },
        load: vi.fn().mockResolvedValue(undefined),
        ingest: vi.fn().mockResolvedValue(undefined),
        subscribe: () => () => undefined,
        dispose: vi.fn(),
        getState: () => ({ access: "ready", pending: false, requestStatus: "idle", error: null }),
        getRights: () => ({ canRequest: true, canGrant: true, canReject: true }),
        send,
      });
      const { container, unmount } = renderWorkspaceChatPageWithShellContexts(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
      );
      await screen.findByRole("textbox");
      const input = container.querySelector('input[type="file"]');
      if (input == null) throw new Error("Missing file picker");
      fireEvent.change(input, {
        target: { files: [new File(["attachment"], "report.txt", { type: "text/plain" })] },
      });
      const sendButton = screen.getByRole("button", { name: t("chat.sendPlaceholder") });
      await waitFor(() => expect(sendButton).not.toBeDisabled());
      fireEvent.click(sendButton);
      await waitFor(() => expect(send).toHaveBeenCalledOnce());
      const active = await captured.openRealChatSession.mock.results[0]?.value;
      unmount();
      expect(active.dispose).not.toHaveBeenCalled();
      if (outcome === "credentials-refreshed") {
        act(() => {
          useWorkspaceAuthStore.getState().updateTokens(runtime.accountId, {
            accessToken: "next-access-token",
          });
        });
        await waitFor(() =>
          expect(
            Object.values(useMessengerOutboxStore.getState().outgoingMessagesByPlacementUuid)[0]
              ?.status,
          ).toBe("failed"),
        );
      }
      await act(async () => {
        if (outcome !== "failed") pendingSend.resolve();
        else pendingSend.reject(new Error("delivery failed after navigation"));
        await pendingSend.promise.catch(() => undefined);
      });
      await waitFor(() => expect(active.dispose).toHaveBeenCalledOnce());
      const remaining = Object.values(
        useMessengerOutboxStore.getState().outgoingMessagesByPlacementUuid,
      );
      if (outcome === "applied") expect(remaining).toEqual([]);
      else
        expect(remaining[0]).toMatchObject({
          status: "failed",
          markdown: expect.stringContaining("urn:file:"),
        });
      expect(captured.deleteWorkspaceFile).not.toHaveBeenCalled();
    },
  );

  it("preserves the editor during rotation and a pending current-key request", async () => {
    const runtime = useWorkspaceAuthStore.getState().getCurrentRuntimeContext();
    if (!runtime) throw new Error("Expected runtime");
    const owner = workspaceRuntimeOwnerKey(runtime);
    const bootstrap = createBootstrapPayload();
    useMessengerStore.getState().replaceBootstrapState(owner, {
      ...bootstrap,
      streams: bootstrap.streams.map((stream) => ({
        ...stream,
        encryption: true,
        currentEncryptionKey: { keyUuid: "old-key" },
      })),
    });
    let currentKey = "old-key";
    let pending = false;
    const listeners = new Set<() => void>();
    const emit = () => {
      for (const listener of listeners) listener();
    };
    const send = vi.fn().mockResolvedValue({ status: "applied" });
    const requestKey = vi.fn(() => {
      pending = true;
      emit();
      return Promise.resolve();
    });
    const active = {
      device: { deviceId: "mock-device", deviceName: "Test" },
      load: vi.fn().mockResolvedValue(undefined),
      ingest: vi.fn(() => {
        emit();
        return Promise.resolve();
      }),
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      dispose: vi.fn(),
      getState: () => ({
        access: currentKey === "old-key" ? "ready" : "missing",
        sendKeyUuid: "old-key",
        pending,
        requestStatus: pending ? "requested" : "idle",
        error: null,
      }),
      getRights: () => ({ canRequest: true }),
      send,
      requestKey,
    };
    captured.openRealChatSession.mockResolvedValue(active);
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    const textbox = await screen.findByRole("textbox");
    fireEvent.change(textbox, { target: { value: "Keep this draft through rotation" } });

    await act(() => {
      currentKey = "new-key";
      const stream = useMessengerStore.getState().streamsById[STREAM_UUID]!;
      useMessengerStore
        .getState()
        .upsertStream(owner, { ...stream, currentEncryptionKey: { keyUuid: currentKey } });
      emit();
      return Promise.resolve();
    });
    expect(screen.getByRole("textbox")).toBe(textbox);
    expect(textbox).toHaveValue("Keep this draft through rotation");
    const notice = screen.getByText(t("e2ee.keyUpdatedNotice")).parentElement!;
    expect(notice.parentElement).toHaveClass("bg-composer-outer", "rounded-t-xl", "border-b-0");
    const composer = screen.getByRole("form", { name: t("a11y.messageComposer") });
    expect(composer).toHaveClass("bg-composer-outer", "rounded-b-xl");
    expect(composer).not.toHaveClass("border-t", "rounded-xl");
    await act(() => {
      fireEvent.click(screen.getByRole("button", { name: t("e2ee.requestUpdatedKey") }));
      return Promise.resolve();
    });
    expect(requestKey).toHaveBeenCalledExactlyOnceWith(undefined, undefined, false, TOPIC_UUID);
    expect(within(notice).getByRole("button", { name: t("e2ee.statusWaiting") })).toBeDisabled();
    expect(textbox).not.toBeDisabled();
    expect(screen.getByRole("button", { name: t("chat.sendPlaceholder") })).not.toBeDisabled();
    fireEvent.click(within(notice).getByRole("button", { name: t("common.close") }));
    expect(screen.queryByText(t("e2ee.keyUpdatedNotice"))).not.toBeInTheDocument();
    expect(composer).toHaveClass("rounded-xl", "border-t");
    expect(screen.getByRole("textbox")).toBe(textbox);
    expect(textbox).toHaveValue("Keep this draft through rotation");
    fireEvent.click(screen.getByRole("button", { name: t("chat.sendPlaceholder") }));
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({ text: "Keep this draft through rotation" }),
      ),
    );
    expect(captured.openRealChatSession).toHaveBeenCalledOnce();
    expect(active.dispose).not.toHaveBeenCalled();
  });

  it("shows a disabled encrypted composer while the key loads, then enables it", async () => {
    const { send } = seedEncryptedReplyComposer();
    const session = await captured.openRealChatSession();
    const opening = createDeferred<typeof session>();
    captured.openRealChatSession.mockReturnValue(opening.promise);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    const textbox = screen.getByRole("textbox");
    expect(textbox).toBeDisabled();
    expect(screen.getByRole("button", { name: t("chat.sendPlaceholder") })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent(t("e2ee.loading"));
    expect(send).not.toHaveBeenCalled();

    await act(async () => {
      opening.resolve(session);
      await opening.promise;
    });
    await waitFor(() => expect(textbox).toBeEnabled());
    expect(screen.getByRole("textbox")).toBe(textbox);
    expect(screen.queryByText(t("e2ee.loading"))).not.toBeInTheDocument();
  });

  it("blocks the plaintext composer for an encrypted stream while retaining its history", async () => {
    const session = useWorkspaceAuthStore.getState().getCurrentRuntimeContext();
    if (session == null) throw new Error("Expected runtime");
    const payload = createBootstrapPayload();
    useMessengerStore.getState().replaceBootstrapState(workspaceRuntimeOwnerKey(session), {
      ...payload,
      streams: payload.streams.map((stream) => ({ ...stream, encryption: true })),
    });
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    expect(await screen.findByTestId("workspace-message-list-section")).toBeInTheDocument();
    expect(screen.queryByTestId("old-composer-section")).not.toBeInTheDocument();
    expect(await screen.findByText(t("e2ee.lockedDescription"))).toBeInTheDocument();
    expect(captured.channelHeaderProps).toMatchObject({ encrypted: true });
    expect(captured.sendMessengerMessage).not.toHaveBeenCalled();
  });

  it("copies a selected E2EE fragment directly and decrypts the whole message on demand", async () => {
    const runtime = useWorkspaceAuthStore.getState().getCurrentRuntimeContext();
    if (runtime == null) throw new Error("Expected runtime");
    const owner = workspaceRuntimeOwnerKey(runtime);
    const bootstrap = createBootstrapPayload();
    useMessengerStore.getState().replaceBootstrapState(owner, {
      ...bootstrap,
      streams: bootstrap.streams.map((stream) => ({ ...stream, encryption: true })),
    });
    const encryptedMessage: MessengerMessage = {
      ...createMessage(),
      payload: { kind: "e2ee", keyUuid: "copy-key", content: "opaque-ciphertext" },
    };
    replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [encryptedMessage]);

    const writeText = vi.fn().mockResolvedValue(undefined);
    const clipboardWrites: string[] = [];
    class TestClipboardItem {
      constructor(readonly data: Record<string, Promise<string | Blob>>) {}
    }
    const write = vi.fn(async (items: ClipboardItems) => {
      const item = items[0];
      if (item == null) throw new Error("Expected a clipboard item");
      const testItem = item as ClipboardItem & {
        data: Record<string, Promise<string | Blob>>;
      };
      const valuePromise = testItem.data["text/plain"];
      if (valuePromise == null) throw new Error("Expected plain text clipboard data");
      const value = await valuePromise;
      clipboardWrites.push(typeof value === "string" ? value : await value.text());
    });
    const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const clipboardItemDescriptor = Object.getOwnPropertyDescriptor(globalThis, "ClipboardItem");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { write, writeText },
    });
    Object.defineProperty(globalThis, "ClipboardItem", {
      configurable: true,
      value: TestClipboardItem,
    });
    const deferredDecryption = createDeferred<string | null>();
    vi.mocked(decryptRealChatMessage).mockReturnValue(deferredDecryption.promise);

    try {
      renderWorkspaceChatPageWithShellContexts(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
      );
      expect(await screen.findByTestId("workspace-message-list-section")).toBeInTheDocument();
      const copyMessage = captured.messageListProps?.onCopyMessageText;
      if (copyMessage == null) throw new Error("Expected the copy callback");

      await act(async () => copyMessage(encryptedMessage.uuid, "selected fragment"));
      expect(writeText).toHaveBeenCalledWith("selected fragment");
      expect(decryptRealChatMessage).not.toHaveBeenCalled();

      let fullCopy: void | Promise<void> = undefined;
      act(() => {
        fullCopy = copyMessage(encryptedMessage.uuid);
      });
      expect(write).toHaveBeenCalledOnce();
      expect(decryptRealChatMessage).toHaveBeenCalledWith(
        runtime,
        expect.objectContaining({
          uuid: encryptedMessage.uuid,
          payload: encryptedMessage.payload,
        }),
        expect.any(Function),
      );
      deferredDecryption.resolve("decrypted urn:time:2026-10-13T10:02:00Z");
      await act(async () => fullCopy);
      expect(clipboardWrites).toEqual([
        `decrypted ${formatLocalMessageTime("2026-10-13T10:02:00Z")}`,
      ]);
    } finally {
      if (clipboardDescriptor == null) {
        Reflect.deleteProperty(navigator, "clipboard");
      } else {
        Object.defineProperty(navigator, "clipboard", clipboardDescriptor);
      }
      if (clipboardItemDescriptor == null) {
        Reflect.deleteProperty(globalThis, "ClipboardItem");
      } else {
        Object.defineProperty(globalThis, "ClipboardItem", clipboardItemDescriptor);
      }
    }
  });

  it.each([true, false])(
    "copies a scoped HTTPS permalink and reports clipboard success=%s",
    async (success) => {
      resetToastStateForTests();
      const message = createMessage();
      replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [message]);
      const descriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
      const writeText = success
        ? vi.fn().mockResolvedValue(undefined)
        : vi.fn().mockRejectedValue(new Error("Denied"));
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
      try {
        renderWorkspaceChatPageWithShellContexts(
          `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
        );
        await screen.findByTestId("workspace-message-list-section");
        await act(async () => {
          await captured.messageListProps?.onCopyMessageLink?.(message.uuid);
        });
        const copiedUrl = new URL(writeText.mock.calls[0]?.[0] as string);
        expect(copiedUrl.pathname).toBe(`/org/org-a/project/project-a/message/${message.uuid}`);
        expect(copiedUrl.origin).toBe(window.location.origin);
        if (success)
          expect(useToastStore.getState().toasts.at(-1)?.message).toBe(
            t("message.messageLinkCopied"),
          );
        else expect(screen.getByText(t("message.copyFailed"))).toBeInTheDocument();
        if (!success)
          expect(screen.queryByText(t("message.messageLinkCopied"))).not.toBeInTheDocument();
      } finally {
        resetToastStateForTests();
        if (descriptor == null) Reflect.deleteProperty(navigator, "clipboard");
        else Object.defineProperty(navigator, "clipboard", descriptor);
      }
    },
  );

  it.each([
    { failure: "decryption", scope: "current" },
    { failure: "decryption", scope: "route" },
    { failure: "decryption", scope: "owner" },
    { failure: "clipboard", scope: "current" },
    { failure: "clipboard", scope: "route" },
    { failure: "clipboard", scope: "owner" },
  ])("scopes a late $failure copy error to the $scope UI", async ({ failure, scope }) => {
    const runtime = useWorkspaceAuthStore.getState().getCurrentRuntimeContext();
    if (runtime == null) throw new Error("Expected runtime");
    const owner = workspaceRuntimeOwnerKey(runtime);
    const bootstrap = createBootstrapPayload();
    useMessengerStore.getState().replaceBootstrapState(owner, {
      ...bootstrap,
      streams: bootstrap.streams.map((stream) => ({ ...stream, encryption: true })),
    });
    const message: MessengerMessage = {
      ...createMessage(),
      payload: { kind: "e2ee", keyUuid: "copy-key", content: "opaque-ciphertext" },
    };
    replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [message]);
    const decryption = createDeferred<string | null>();
    const clipboardWrite = createDeferred<void>();
    vi.mocked(decryptRealChatMessage).mockReturnValue(decryption.promise);
    const writeText = vi.fn().mockReturnValue(clipboardWrite.promise);
    const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    try {
      renderWorkspaceChatPageWithShellContexts(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
      );
      await screen.findByTestId("workspace-message-list-section");
      const copyMessage = captured.messageListProps?.onCopyMessageText;
      if (copyMessage == null) throw new Error("Expected the copy callback");
      let copying: void | Promise<void> = undefined;
      act(() => {
        copying = copyMessage(message.uuid);
      });
      if (failure === "clipboard") {
        decryption.resolve("decrypted message");
        await waitFor(() => expect(writeText).toHaveBeenCalledWith("decrypted message"));
      }

      if (scope === "route") {
        await act(async () => {
          await navigateTo?.(`/org/org-a/project/project-a/stream/${STREAM_UUID}`);
        });
        await act(async () => {
          await navigateTo?.(
            `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
          );
        });
      } else if (scope === "owner") {
        const sessionB: WorkspaceAuthSession = {
          ...createSession(),
          accountId: "org-b:project-b:user-b",
          organizationId: "org-b",
          projectId: "project-b",
          userUuid: USER_B_UUID,
          runtimeGeneration: 2,
        };
        const ownerB = workspaceRuntimeOwnerKey(sessionB);
        await act(async () => {
          useMessengerStore.getState().replaceBootstrapState(ownerB, createBootstrapPayload());
          useWorkspaceMessageStore.getState().setOwner(ownerB, false);
          useWorkspaceAuthStore.setState({
            sessions: [sessionB],
            currentAccountId: sessionB.accountId,
            runtimeGeneration: sessionB.runtimeGeneration,
          });
          await navigateTo?.(`/org/org-b/project/project-b/stream/${STREAM_UUID}`);
        });
      }

      await act(async () => {
        if (failure === "decryption") decryption.resolve(null);
        else clipboardWrite.reject(new Error("Clipboard denied"));
        await copying;
      });

      if (scope === "current") {
        expect(screen.getByText(t("message.copyFailed"))).toBeInTheDocument();
      } else {
        expect(screen.queryByText(t("message.copyFailed"))).not.toBeInTheDocument();
      }
      if (failure === "decryption") expect(writeText).not.toHaveBeenCalled();
    } finally {
      if (clipboardDescriptor == null) Reflect.deleteProperty(navigator, "clipboard");
      else Object.defineProperty(navigator, "clipboard", clipboardDescriptor);
    }
  });

  it("renders Workspace topic data through the Workspace-native message section", async () => {
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    expect(await screen.findByTestId("workspace-message-list-section")).toBeInTheDocument();
    expect(screen.getByTestId("chat-page")).toHaveClass(
      "min-w-chat-page",
      "flex-1",
      "overflow-hidden",
    );
    expect(screen.getByTestId("old-composer-section")).toBeInTheDocument();
    expect(screen.getByText("workspace message")).toBeInTheDocument();
    expect(screen.getByText("general")).toBeInTheDocument();
    expect(screen.getByText("Roadmap")).toBeInTheDocument();
    expect(captured.channelHeaderProps).toMatchObject({
      channelName: "general",
      topic: "Roadmap",
      hideTopic: false,
      participantsCount: 2,
      onlineCount: 1,
      rightPanelOpen: false,
    });
    expect(captured.directHeaderProps).toBeNull();
    expect(captured.channelHeaderProps?.onOpenSearch).toEqual(expect.any(Function));
    expect(captured.channelHeaderProps?.onToggleRightPanel).toEqual(expect.any(Function));
    expect(captured.channelHeaderProps?.onOpenRightPanel).toEqual(expect.any(Function));
    expect(captured.channelHeaderProps?.onCallClick).toBeUndefined();
    expect(captured.messageListProps?.conversationId).toBe(`topic:${STREAM_UUID}:${TOPIC_UUID}`);
    expect(captured.messageListProps?.presentation).toEqual({ serviceMessages: "account" });
    expect(captured.messageListProps?.resolveTopicLabel).toBeUndefined();
    expect(captured.messageListProps?.currentUserUuid).toBe(USER_UUID);
    expect(captured.messageListProps?.resolveAuthorLabel?.(USER_B_UUID)).toBe("Bob Reed");
    expect(captured.messageListProps?.resolveMention?.("Bob Reed")).toMatchObject({
      userUuid: USER_B_UUID,
      displayText: "Bob Reed",
    });
    expect(captured.messageListProps?.messages[0]).toMatchObject({
      uuid: "55555555-5555-4555-8555-555555555555",
      payload: { kind: "markdown", content: "workspace message" },
    });
    expect(captured.messageListProps?.messages[0]).not.toHaveProperty("id");
    expect(captured.messageListProps?.messages[0]).not.toHaveProperty("content");
    expect(captured.messageListProps?.firstUnreadUuid).toBe("55555555-5555-4555-8555-555555555555");
    expect(captured.messageListProps?.unreadCount).toBe(1);
    expect(captured.messageListProps?.lastMessageUuid).toBeNull();
    expect(captured.messageListProps?.onReplyMessage).toEqual(expect.any(Function));
    expect(captured.messageListProps?.onAddReplyMessage).toBeUndefined();
    expect(captured.messageListProps?.onEditMessage).toEqual(expect.any(Function));
    expect(captured.messageListProps?.onRequestDeleteMessage).toEqual(expect.any(Function));
    expect(captured.messageListProps?.onCopyMessageText).toEqual(expect.any(Function));
    expect(captured.messageListProps?.onOpenMessageInChat).toEqual(expect.any(Function));
    expect(captured.messageListProps?.onOpenMentionUser).toEqual(expect.any(Function));
    expect(captured.messageListProps?.onToggleMessageReaction).toEqual(expect.any(Function));
    expect(captured.messageListProps?.onDownloadFile).toEqual(expect.any(Function));
    expect(captured.messageListProps?.onOpenWorkspaceMedia).toEqual(expect.any(Function));
    expect(captured.messageListProps?.onOpenUnsupportedFilePreview).toEqual(expect.any(Function));
    expect(captured.composerProps?.readOnlyReason).toBeUndefined();
    expect(captured.composerProps?.optimisticClearOnSend).toBe("after-acceptance");
    expect(captured.composerProps?.composerCapabilities?.upload?.mode).toBe("enabled");
    expect(captured.composerProps?.composerCapabilities?.preview?.mode).toBe("enabled");
    expect(captured.composerProps?.resolveMention?.("Bob Reed")).toMatchObject({
      userUuid: USER_B_UUID,
      displayText: "Bob Reed",
    });
    expect(captured.composerProps?.onLoadWorkspaceFilePreview).toEqual(expect.any(Function));
    expect(captured.composerProps?.onSend).toEqual(expect.any(Function));
    expect(captured.composerProps?.onCreateCallLink).toBeUndefined();
    expect(captured.composerProps?.onSubmitEdit).toEqual(expect.any(Function));
    expect(captured.streamBindingsForRoute).toHaveBeenCalledWith({
      route: {
        kind: "topic",
        orgId: "org-a",
        projectId: "project-a",
        streamUuid: STREAM_UUID,
        topicUuid: TOPIC_UUID,
      },
    });
    await waitFor(() => expect(captured.loadWorkspaceMessages).toHaveBeenCalledTimes(1));
  });

  it("checks mention membership in the current channel but skips it in a direct chat", async () => {
    const channel = createBootstrapPayload();
    const direct = createDirectPrivateBootstrapPayload();
    useMessengerStore.getState().replaceBootstrapState(workspaceRuntimeOwnerKey(createSession()), {
      ...channel,
      streams: [...channel.streams, ...direct.streams],
      topics: [...channel.topics, ...direct.topics],
    });

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await screen.findByTestId("old-composer-section");
    expect(captured.composerProps?.mentionContext).toMatchObject({
      streamUuid: STREAM_UUID,
      checkChannelMembership: true,
    });

    await act(async () => {
      await navigateTo?.(
        `/org/org-a/project/project-a/stream/${DIRECT_STREAM_UUID}/topic/${DIRECT_TOPIC_UUID}`,
      );
    });

    await waitFor(() =>
      expect(captured.composerProps?.mentionContext).toMatchObject({
        streamUuid: DIRECT_STREAM_UUID,
        checkChannelMembership: false,
      }),
    );
    expect(captured.directHeaderProps?.partner.name).toBe("Bob Reed");
  });

  it("hides the composer and shows a notice for a closed topic", async () => {
    const payload = createBootstrapPayload();
    const topic = payload.topics[0];
    if (topic == null) throw new Error("Expected a Workspace topic fixture");
    const session = createSession();
    const ownerKey = workspaceRuntimeOwnerKey(session);
    useMessengerStore.getState().replaceBootstrapState(ownerKey, {
      ...payload,
      topics: [{ ...topic, isDone: true }],
    });

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    expect(await screen.findByTestId("topic-closed-prompt")).toHaveTextContent(
      `${t("workspaceMessenger.topicResolved")} ${t(
        "workspaceMessenger.topicResolvedRemoveMark",
      )} ${t("workspaceMessenger.topicResolvedSendHint")}`,
    );
    expect(screen.queryByTestId("old-composer-section")).not.toBeInTheDocument();
    expect(captured.composerProps).toBeNull();

    fireEvent.pointerDown(
      screen.getByRole("button", { name: t("workspaceMessenger.topicResolvedRemoveMark") }),
    );
    expect(captured.runWorkspaceTopicDoneToggle).not.toHaveBeenCalled();
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: t("workspaceMessenger.topicResolvedRemoveMark"),
      }),
    );
    await waitFor(() =>
      expect(captured.runWorkspaceTopicDoneToggle).toHaveBeenCalledWith({
        streamUuid: STREAM_UUID,
        topicUuid: TOPIC_UUID,
        done: false,
      }),
    );
  });

  it("keeps an unread message authored by the current user in the unread range", async () => {
    const ownUnread = {
      ...createMessage(),
      authorUuid: USER_UUID,
      userUuid: USER_UUID,
      isOwn: true,
    };
    replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [ownUnread]);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    expect(await screen.findByTestId("workspace-message-list-section")).toBeInTheDocument();
    expect(captured.messageListProps?.firstUnreadUuid).toBe(ownUnread.uuid);
    expect(captured.messageListProps?.unreadCount).toBe(1);
  });

  it("reloads the same conversation route after its authoritative window is reset", async () => {
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await waitFor(() => expect(captured.loadWorkspaceMessages).toHaveBeenCalledTimes(1));

    act(() => {
      useWorkspaceMessageStore.getState().clear();
    });

    await waitFor(() => expect(captured.loadWorkspaceMessages).toHaveBeenCalledTimes(2));
  });

  it("loads one latest window from the active topic last-message pointer", async () => {
    const ownerKey = useMessengerStore.getState().ownerKey;
    if (ownerKey == null) throw new Error("Expected messenger owner");
    useMessengerStore
      .getState()
      .applyMessagePointer(
        ownerKey,
        createSecondMessage(),
        useWorkspaceMessageStore.getState().messagesById,
      );

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await screen.findByTestId("workspace-message-list-section");
    expect(captured.messageListProps?.lastMessageUuid).toBe(SECOND_MESSAGE_UUID);
    expect(captured.messageListProps?.onLoadLatestWindow).toEqual(expect.any(Function));

    let tailPromise: Promise<void> | undefined;
    act(() => {
      tailPromise = captured.messageListProps?.onLoadLatestWindow(SECOND_MESSAGE_UUID);
    });

    await waitFor(() =>
      expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalled(),
    );
    expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        messageUuid: SECOND_MESSAGE_UUID,
        runtimeContext: expect.objectContaining({ projectId: "project-a" }),
        getRuntimeContext: expect.any(Function),
        signal: expect.any(AbortSignal),
      }),
    );
    expect(captured.loadWorkspaceMessageWindowPage).not.toHaveBeenCalled();
    expect(captured.fetchTargetConversationIds).toContain(`topic:${STREAM_UUID}:${TOPIC_UUID}`);
    await tailPromise;
  });

  it("uses the stream last-message pointer and falls back to its conversation projection", async () => {
    const ownerKey = useMessengerStore.getState().ownerKey;
    if (ownerKey == null) throw new Error("Expected messenger owner");
    useMessengerStore
      .getState()
      .applyMessagePointer(
        ownerKey,
        createSecondMessage(),
        useWorkspaceMessageStore.getState().messagesById,
      );

    renderWorkspaceChatPageWithShellContexts(`/org/org-a/project/project-a/stream/${STREAM_UUID}`);
    await screen.findByTestId("workspace-message-list-section");
    expect(captured.messageListProps?.lastMessageUuid).toBe(SECOND_MESSAGE_UUID);

    act(() => {
      useMessengerStore.setState((state) => ({
        streamsById: {
          ...state.streamsById,
          [STREAM_UUID]: {
            ...state.streamsById[STREAM_UUID]!,
            lastMessageUuid: null,
          },
        },
        conversationsById: {
          ...state.conversationsById,
          [`stream:${STREAM_UUID}`]: {
            ...state.conversationsById[`stream:${STREAM_UUID}`]!,
            lastMessageUuid: SECOND_MESSAGE_UUID,
          },
        },
      }));
    });
    await waitFor(() =>
      expect(captured.messageListProps?.lastMessageUuid).toBe(SECOND_MESSAGE_UUID),
    );

    await act(async () => {
      await captured.messageListProps?.onLoadLatestWindow(SECOND_MESSAGE_UUID);
    });
    expect(captured.fetchTargetConversationIds).toContain(`stream:${STREAM_UUID}`);
  });

  it("uses the stream pointer for a direct-message conversation", async () => {
    const session = createSession();
    const ownerKey = workspaceRuntimeOwnerKey(session);
    useMessengerStore.getState().clear();
    useMessengerStore.getState().startBootstrap(ownerKey);
    useMessengerStore
      .getState()
      .replaceBootstrapState(ownerKey, createDirectPrivateBootstrapPayload());
    useMessengerStore
      .getState()
      .applyMessagePointer(
        ownerKey,
        createDirectMessage(),
        useWorkspaceMessageStore.getState().messagesById,
      );

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${DIRECT_STREAM_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");

    expect(captured.messageListProps?.lastMessageUuid).toBe(SECOND_MESSAGE_UUID);
  });

  it("queues the latest-window intent while another message request is busy", async () => {
    const ownerKey = useMessengerStore.getState().ownerKey;
    if (ownerKey == null) throw new Error("Expected messenger owner");
    useMessengerStore
      .getState()
      .applyMessagePointer(
        ownerKey,
        createSecondMessage(),
        useWorkspaceMessageStore.getState().messagesById,
      );
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    useWorkspaceMessageStore.getState().setMessagesLoading(conversationId, true);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");

    let tailPromise: Promise<void> | undefined;
    act(() => {
      tailPromise = captured.messageListProps?.onLoadLatestWindow(SECOND_MESSAGE_UUID);
    });
    expect(captured.loadWorkspaceMessageWindowAroundMessage).not.toHaveBeenCalled();

    act(() => {
      useWorkspaceMessageStore.getState().setMessagesLoading(conversationId, false);
    });
    await waitFor(() =>
      expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledTimes(1),
    );
    await tailPromise;
  });

  it("cancels a queued latest-window intent before the busy request finishes", async () => {
    const ownerKey = useMessengerStore.getState().ownerKey;
    if (ownerKey == null) throw new Error("Expected messenger owner");
    useMessengerStore
      .getState()
      .applyMessagePointer(
        ownerKey,
        createSecondMessage(),
        useWorkspaceMessageStore.getState().messagesById,
      );
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    useWorkspaceMessageStore.getState().setMessagesLoading(conversationId, true);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");

    let tailPromise: Promise<void> | undefined;
    act(() => {
      tailPromise = captured.messageListProps?.onLoadLatestWindow(SECOND_MESSAGE_UUID);
      captured.messageListProps?.onCancelLatestWindowLoad(SECOND_MESSAGE_UUID);
      useWorkspaceMessageStore.getState().setMessagesLoading(conversationId, false);
    });

    await tailPromise;
    expect(captured.loadWorkspaceMessageWindowAroundMessage).not.toHaveBeenCalled();
  });

  it("deduplicates repeated latest-window clicks for the same message", async () => {
    const ownerKey = useMessengerStore.getState().ownerKey;
    if (ownerKey == null) throw new Error("Expected messenger owner");
    useMessengerStore
      .getState()
      .applyMessagePointer(
        ownerKey,
        createSecondMessage(),
        useWorkspaceMessageStore.getState().messagesById,
      );
    const windowRequest = createDeferred<ReturnType<typeof appliedWindowResult>>();
    captured.loadWorkspaceMessageWindowAroundMessage.mockReturnValueOnce(windowRequest.promise);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");

    let firstPromise: Promise<void> | undefined;
    let secondPromise: Promise<void> | undefined;
    act(() => {
      firstPromise = captured.messageListProps?.onLoadLatestWindow(SECOND_MESSAGE_UUID);
      secondPromise = captured.messageListProps?.onLoadLatestWindow(SECOND_MESSAGE_UUID);
    });
    expect(secondPromise).toBe(firstPromise);
    expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledTimes(1);

    await act(async () => {
      windowRequest.resolve(appliedWindowResult(SECOND_MESSAGE_UUID));
      await firstPromise;
    });
  });

  it("does not classify an unfinished tail request as boundary pagination", async () => {
    const ownerKey = useMessengerStore.getState().ownerKey;
    if (ownerKey == null) throw new Error("Expected messenger owner");
    useMessengerStore
      .getState()
      .applyMessagePointer(
        ownerKey,
        createSecondMessage(),
        useWorkspaceMessageStore.getState().messagesById,
      );
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    const windowRequest = createDeferred<ReturnType<typeof appliedWindowResult>>();
    captured.loadWorkspaceMessageWindowAroundMessage.mockReturnValueOnce(windowRequest.promise);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");

    let tailPromise: Promise<void> | undefined;
    act(() => {
      tailPromise = captured.messageListProps?.onLoadLatestWindow(SECOND_MESSAGE_UUID);
      useWorkspaceMessageStore.getState().setMessagesLoading(conversationId, true);
    });

    await waitFor(() => expect(captured.messageListProps?.messagesLoading).toBe(true));
    expect(captured.messageListProps?.isLoadingOlder).toBe(false);
    expect(captured.messageListProps?.isLoadingNewer).toBe(false);

    await act(async () => {
      windowRequest.resolve(appliedWindowResult(SECOND_MESSAGE_UUID));
      await tailPromise;
      useWorkspaceMessageStore.getState().setMessagesLoading(conversationId, false);
    });
  });

  it("keeps cached pagination unavailable until initial history completes", async () => {
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    const request = createDeferred<{ status: "applied" }>();
    captured.loadWorkspaceMessages.mockReturnValueOnce(request.promise);
    updateTestConversationWindow(conversationId, {
      beforePageMarker: "cached-older",
      afterPageMarker: "cached-newer",
    });
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await waitFor(() => expect(captured.loadWorkspaceMessages).toHaveBeenCalledOnce());
    expect(captured.messageListProps?.hasOlderMessages).toBe(false);
    expect(captured.messageListProps?.hasNewerMessages).toBe(false);
    act(() => {
      captured.messageListProps?.onLoadOlder();
      captured.messageListProps?.onLoadNewer();
    });
    expect(captured.loadWorkspaceMessages).toHaveBeenCalledOnce();
    expect(captured.loadWorkspaceMessageWindowPage).not.toHaveBeenCalled();
    await act(async () => {
      captured.loadWorkspaceMessages.mock.calls[0]?.[0].onServerWindowApplied?.();
      request.resolve({ status: "applied" });
      await request.promise;
    });
    await waitFor(() => expect(captured.messageListProps?.hasOlderMessages).toBe(true));
    expect(captured.messageListProps?.hasNewerMessages).toBe(true);
  });

  it("accepts an explicit latest window while the provisional opening request is still pending", async () => {
    const initial = createDeferred<{
      status: "skipped";
      ownerKey: string;
      reason: "stale-owner";
    }>();
    captured.loadWorkspaceMessages.mockReturnValueOnce(initial.promise);
    const ownerKey = workspaceRuntimeOwnerKey(createSession());
    useMessengerStore
      .getState()
      .applyMessagePointer(
        ownerKey,
        createSecondMessage(),
        useWorkspaceMessageStore.getState().messagesById,
      );
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await waitFor(() => expect(captured.loadWorkspaceMessages).toHaveBeenCalledOnce());
    const initialSignal = captured.loadWorkspaceMessages.mock.calls[0]?.[0].signal as AbortSignal;
    expect(captured.messageListProps?.onUnreadMessagesVisible).toBeUndefined();
    await act(async () => {
      captured.messageListProps?.onTailNavigationRequested?.();
      await captured.messageListProps?.onLoadLatestWindow(SECOND_MESSAGE_UUID);
    });
    expect(initialSignal.aborted).toBe(true);
    expect(captured.messageListProps?.initialPositionCancelled).toBe(true);
    expect(captured.messageListProps?.onUnreadMessagesVisible).toEqual(expect.any(Function));
    await act(async () => {
      initial.resolve({ status: "skipped", ownerKey, reason: "stale-owner" });
      await initial.promise;
    });
    expect(captured.messageListProps?.onUnreadMessagesVisible).toEqual(expect.any(Function));
    expect(captured.messageListProps?.messagesLoading).toBe(false);
  });

  it("keeps ordinary older pagination classified for the full deferred request", async () => {
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    const pageRequest = createDeferred<{
      status: "applied";
      ownerKey: string;
      conversationId: string;
      nextPageMarker: null;
      hasMore: false;
      pageLimit: number;
    }>();
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");
    await waitFor(() => expect(captured.loadWorkspaceMessages).toHaveBeenCalledOnce());
    act(() => {
      updateTestConversationWindow(conversationId, { beforePageMarker: "older-page" });
    });
    await waitFor(() => expect(captured.messageListProps?.hasOlderMessages).toBe(true));
    captured.loadWorkspaceMessages.mockReturnValueOnce(pageRequest.promise);

    act(() => {
      captured.messageListProps?.onLoadOlder();
      captured.messageListProps?.onLoadOlder();
    });

    await waitFor(() => expect(captured.loadWorkspaceMessages).toHaveBeenCalledTimes(2));
    expect(captured.loadWorkspaceMessages).toHaveBeenLastCalledWith(
      expect.objectContaining({
        conversationId,
        boundary: expect.objectContaining({
          direction: "before",
          pageMarker: "older-page",
          generation:
            useWorkspaceMessageStore.getState().conversationWindowsById[conversationId]?.generation,
        }),
        signal: expect.any(AbortSignal),
      }),
    );
    expect(captured.messageListProps?.messagesLoading).toBe(false);
    expect(captured.messageListProps?.isLoadingOlder).toBe(true);

    await act(async () => {
      pageRequest.resolve({
        status: "applied",
        ownerKey: "owner-key",
        conversationId,
        nextPageMarker: null,
        hasMore: false,
        pageLimit: 50,
      });
      await pageRequest.promise;
    });
    await waitFor(() => expect(captured.messageListProps?.isLoadingOlder).toBe(false));
  });

  it("uses the current boundary and retries older history from an ordinary around-anchor window", async () => {
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");
    await waitFor(() => expect(captured.loadWorkspaceMessages).toHaveBeenCalledOnce());
    act(() => {
      updateTestConversationWindow(conversationId, {
        mode: "around-anchor",
        anchorMessageUuid: MESSAGE_UUID,
        beforePageMarker: "previous-boundary",
      });
    });
    await waitFor(() => expect(captured.messageListProps?.hasOlderMessages).toBe(true));

    const page = createDeferred<messageLoader.MessengerMessageWindowPageResult>();
    captured.loadWorkspaceMessageWindowPage.mockReturnValueOnce(page.promise);
    const loadOlder = captured.messageListProps?.onLoadOlder;
    act(() => {
      updateTestConversationWindow(conversationId, { beforePageMarker: "current-boundary" });
      loadOlder?.();
      loadOlder?.();
    });

    expect(captured.loadWorkspaceMessageWindowPage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        conversationId,
        boundary: expect.objectContaining({
          direction: "before",
          pageMarker: "current-boundary",
          generation:
            useWorkspaceMessageStore.getState().conversationWindowsById[conversationId]?.generation,
        }),
      }),
    );
    expect(captured.messageListProps?.isLoadingOlder).toBe(true);

    await act(async () => {
      page.resolve({
        status: "failed",
        ownerKey: workspaceRuntimeOwnerKey(createSession()),
        conversationId,
        direction: "before",
        error: "offline",
      });
      await page.promise;
    });
    expect(captured.messageListProps?.boundaryLoadFailed).toBe(true);

    act(() => {
      captured.messageListProps?.onRetryBoundaryLoad();
    });
    expect(captured.loadWorkspaceMessageWindowPage).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(captured.messageListProps?.boundaryLoadFailed).toBe(false));
    expect(captured.loadWorkspaceMessages).toHaveBeenCalledOnce();
  });

  it("does not let a canceled older request clear a newer conversation request", async () => {
    const topicConversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    const streamConversationId = `stream:${STREAM_UUID}`;
    const oldRequest = createDeferred<{
      status: "applied";
      ownerKey: string;
      conversationId: string;
      nextPageMarker: null;
      hasMore: false;
      pageLimit: number;
    }>();
    const newRequest = createDeferred<{
      status: "applied";
      ownerKey: string;
      conversationId: string;
      nextPageMarker: null;
      hasMore: false;
      pageLimit: number;
    }>();
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");
    await waitFor(() => expect(captured.loadWorkspaceMessages).toHaveBeenCalledOnce());
    act(() => {
      updateTestConversationWindow(topicConversationId, { beforePageMarker: "topic-older" });
    });
    captured.loadWorkspaceMessages.mockReturnValueOnce(oldRequest.promise);
    act(() => {
      captured.messageListProps?.onLoadOlder();
    });
    await waitFor(() => expect(captured.messageListProps?.isLoadingOlder).toBe(true));
    const oldSignal = captured.loadWorkspaceMessages.mock.calls[1]?.[0].signal;
    const streamMessage = { ...createMessage(), conversationId: streamConversationId };

    act(() => {
      replaceTestConversationWindow(streamConversationId, [streamMessage], {
        beforePageMarker: "stream-older",
      });
      void navigateTo?.(`/org/org-a/project/project-a/stream/${STREAM_UUID}`);
    });
    await waitFor(() =>
      expect(captured.messageListProps?.conversationId).toBe(streamConversationId),
    );
    expect(oldSignal?.aborted).toBe(true);
    await waitFor(() => expect(captured.loadWorkspaceMessages).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(captured.messageListProps?.hasOlderMessages).toBe(true));
    captured.loadWorkspaceMessages.mockReturnValueOnce(newRequest.promise);
    act(() => {
      captured.messageListProps?.onLoadOlder();
    });
    await waitFor(() => expect(captured.messageListProps?.isLoadingOlder).toBe(true));

    await act(async () => {
      oldRequest.resolve({
        status: "applied",
        ownerKey: "owner-key",
        conversationId: topicConversationId,
        nextPageMarker: null,
        hasMore: false,
        pageLimit: 50,
      });
      await oldRequest.promise;
    });
    expect(captured.messageListProps?.isLoadingOlder).toBe(true);

    await act(async () => {
      newRequest.resolve({
        status: "applied",
        ownerKey: "owner-key",
        conversationId: streamConversationId,
        nextPageMarker: null,
        hasMore: false,
        pageLimit: 50,
      });
      await newRequest.promise;
    });
    await waitFor(() => expect(captured.messageListProps?.isLoadingOlder).toBe(false));
  });

  it("aborts an in-flight latest-window request when scrolling cancels the intent", async () => {
    const ownerKey = useMessengerStore.getState().ownerKey;
    if (ownerKey == null) throw new Error("Expected messenger owner");
    useMessengerStore
      .getState()
      .applyMessagePointer(
        ownerKey,
        createSecondMessage(),
        useWorkspaceMessageStore.getState().messagesById,
      );
    const windowRequest = createDeferred<ReturnType<typeof appliedWindowResult>>();
    captured.loadWorkspaceMessageWindowAroundMessage.mockReturnValueOnce(windowRequest.promise);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");

    let tailPromise: Promise<void> | undefined;
    act(() => {
      tailPromise = captured.messageListProps?.onLoadLatestWindow(SECOND_MESSAGE_UUID);
    });
    const signal = captured.loadWorkspaceMessageWindowAroundMessage.mock.calls[0]?.[0].signal;
    act(() => {
      captured.messageListProps?.onCancelLatestWindowLoad(SECOND_MESSAGE_UUID);
    });

    expect(signal?.aborted).toBe(true);
    await tailPromise;
    windowRequest.resolve(appliedWindowResult(SECOND_MESSAGE_UUID));
  });

  it("replaces an in-flight tail request when the last-message pointer advances", async () => {
    const ownerKey = useMessengerStore.getState().ownerKey;
    if (ownerKey == null) throw new Error("Expected messenger owner");
    const messages = useWorkspaceMessageStore.getState();
    messages.upsertMessageBodyFromSnapshot(createSecondMessage(), messages.messageMutationRevision);
    useMessengerStore
      .getState()
      .applyMessagePointer(
        ownerKey,
        createSecondMessage(),
        useWorkspaceMessageStore.getState().messagesById,
      );
    const oldWindowRequest = createDeferred<ReturnType<typeof appliedWindowResult>>();
    const latestWindowRequest = createDeferred<ReturnType<typeof appliedWindowResult>>();
    captured.loadWorkspaceMessageWindowAroundMessage
      .mockReturnValueOnce(oldWindowRequest.promise)
      .mockReturnValueOnce(latestWindowRequest.promise);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");

    let tailPromise: Promise<void> | undefined;
    act(() => {
      tailPromise = captured.messageListProps?.onLoadLatestWindow(SECOND_MESSAGE_UUID);
    });
    const oldSignal = captured.loadWorkspaceMessageWindowAroundMessage.mock.calls[0]?.[0].signal;

    act(() => {
      useMessengerStore
        .getState()
        .applyMessagePointer(
          ownerKey,
          createThirdMessage(),
          useWorkspaceMessageStore.getState().messagesById,
        );
    });
    await waitFor(() =>
      expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledTimes(2),
    );
    expect(oldSignal?.aborted).toBe(true);
    expect(captured.loadWorkspaceMessageWindowAroundMessage.mock.calls[1]?.[0].messageUuid).toBe(
      THIRD_MESSAGE_UUID,
    );

    await act(async () => {
      oldWindowRequest.resolve(appliedWindowResult(SECOND_MESSAGE_UUID));
      await Promise.resolve();
    });
    act(() => {
      void captured.messageListProps?.onLoadLatestWindow(THIRD_MESSAGE_UUID);
    });
    expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledTimes(2);

    await act(async () => {
      latestWindowRequest.resolve(appliedWindowResult(THIRD_MESSAGE_UUID));
      await tailPromise;
    });
  });

  it("settles a failed tail request so the same click can retry", async () => {
    const ownerKey = useMessengerStore.getState().ownerKey;
    if (ownerKey == null) throw new Error("Expected messenger owner");
    useMessengerStore
      .getState()
      .applyMessagePointer(
        ownerKey,
        createSecondMessage(),
        useWorkspaceMessageStore.getState().messagesById,
      );
    captured.loadWorkspaceMessageWindowAroundMessage
      .mockResolvedValueOnce({
        status: "failed",
        ownerKey: "owner-key",
        conversationId: `topic:${STREAM_UUID}:${TOPIC_UUID}`,
        error: "tail unavailable",
      })
      .mockResolvedValueOnce(appliedWindowResult(SECOND_MESSAGE_UUID));

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");

    await act(async () => {
      await captured.messageListProps?.onLoadLatestWindow(SECOND_MESSAGE_UUID);
    });
    expect(screen.getByRole("alert")).toHaveTextContent(t("chat.messagesLoadError"));
    expect(screen.getByTestId("workspace-location").textContent).toBe(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await act(async () => {
      await captured.messageListProps?.onLoadLatestWindow(SECOND_MESSAGE_UUID);
    });

    expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledTimes(2);
  });

  it("does not let cleanup from the previous conversation abort a new tail request", async () => {
    const ownerKey = useMessengerStore.getState().ownerKey;
    if (ownerKey == null) throw new Error("Expected messenger owner");
    useMessengerStore
      .getState()
      .applyMessagePointer(
        ownerKey,
        createSecondMessage(),
        useWorkspaceMessageStore.getState().messagesById,
      );
    const topicWindowRequest = createDeferred<ReturnType<typeof appliedWindowResult>>();
    const streamWindowRequest = createDeferred<ReturnType<typeof appliedWindowResult>>();
    captured.loadWorkspaceMessageWindowAroundMessage
      .mockReturnValueOnce(topicWindowRequest.promise)
      .mockReturnValueOnce(streamWindowRequest.promise);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");
    const oldCancel = captured.messageListProps?.onCancelLatestWindowLoad;
    let topicPromise: Promise<void> | undefined;
    act(() => {
      topicPromise = captured.messageListProps?.onLoadLatestWindow(SECOND_MESSAGE_UUID);
    });

    await act(async () => {
      await navigateTo?.(`/org/org-a/project/project-a/stream/${STREAM_UUID}`);
    });
    await waitFor(() =>
      expect(captured.messageListProps?.conversationId).toBe(`stream:${STREAM_UUID}`),
    );
    let streamPromise: Promise<void> | undefined;
    act(() => {
      streamPromise = captured.messageListProps?.onLoadLatestWindow(SECOND_MESSAGE_UUID);
    });
    await waitFor(() =>
      expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledTimes(2),
    );
    const streamSignal = captured.loadWorkspaceMessageWindowAroundMessage.mock.calls[1]?.[0].signal;

    act(() => {
      oldCancel?.(SECOND_MESSAGE_UUID);
    });
    expect(streamSignal?.aborted).toBe(false);

    await act(async () => {
      streamWindowRequest.resolve(appliedWindowResult(SECOND_MESSAGE_UUID));
      await streamPromise;
      topicWindowRequest.resolve(appliedWindowResult(SECOND_MESSAGE_UUID));
      await topicPromise;
    });
  });

  it("renders Favorites as the self chat with a title-only header", async () => {
    const session = createSession();
    useMessengerStore
      .getState()
      .replaceBootstrapState(workspaceRuntimeOwnerKey(session), createSelfChatBootstrapPayload());

    renderWorkspaceChatPageWithShellContexts(
      "/org/org-a/project/project-a/activity/favorites",
      {},
      "favorites",
    );

    expect(
      await screen.findByRole("heading", { name: t("activity.favorites") }),
    ).toBeInTheDocument();
    expect(await screen.findByTestId("workspace-message-list-section")).toBeInTheDocument();
    expect(screen.getByTestId("old-composer-section")).toBeInTheDocument();
    expect(captured.channelHeaderProps).toBeNull();
    expect(captured.directHeaderProps).toBeNull();
    expect(captured.messageListProps?.conversationId).toBe(
      `topic:${DIRECT_STREAM_UUID}:${DIRECT_TOPIC_UUID}`,
    );
    expect(screen.getByTestId("workspace-location").textContent).toBe(
      "/org/org-a/project/project-a/activity/favorites",
    );
  });

  it("uses the Favorites presentation for a direct self-chat route", async () => {
    const session = createSession();
    const setRightDrawerOpen = vi.fn();
    useMessengerStore
      .getState()
      .replaceBootstrapState(workspaceRuntimeOwnerKey(session), createSelfChatBootstrapPayload());

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${DIRECT_STREAM_UUID}/topic/${DIRECT_TOPIC_UUID}`,
      { open: true, setOpen: setRightDrawerOpen },
    );

    expect(
      await screen.findByRole("heading", { name: t("activity.favorites") }),
    ).toBeInTheDocument();
    expect(captured.directHeaderProps).toBeNull();
    expect(setRightDrawerOpen).toHaveBeenCalledWith(false);
  });

  it("delivers an already observed auto-read after focus loss without repeating it on focus", async () => {
    const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    Object.defineProperty(document, "visibilityState", {
      value: "visible",
      configurable: true,
    });
    try {
      renderWorkspaceChatPageWithShellContexts(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
      );
      expect(await screen.findByTestId("workspace-message-list-section")).toBeInTheDocument();

      act(() => {
        captured.messageListProps?.onUnreadMessagesVisible?.([MESSAGE_UUID]);
      });
      hasFocus.mockReturnValue(false);
      await act(async () => {
        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, 300);
        });
      });

      expect(captured.markMessengerMessagesReadUpTo).toHaveBeenCalledOnce();

      expect(captured.markMessengerMessagesReadUpTo).toHaveBeenCalledWith(
        expect.objectContaining({ messageUuid: MESSAGE_UUID }),
      );

      hasFocus.mockReturnValue(true);
      act(() => {
        window.dispatchEvent(new Event("focus"));
      });
      await act(async () => {
        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, 300);
        });
      });

      expect(captured.markMessengerMessagesReadUpTo).toHaveBeenCalledOnce();
    } finally {
      hasFocus.mockRestore();
    }
  });

  it("does not queue auto-read for messages first reported while unfocused", async () => {
    const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    Object.defineProperty(document, "visibilityState", {
      value: "visible",
      configurable: true,
    });
    try {
      renderWorkspaceChatPageWithShellContexts(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
      );
      expect(await screen.findByTestId("workspace-message-list-section")).toBeInTheDocument();

      act(() => {
        captured.messageListProps?.onUnreadMessagesVisible?.([MESSAGE_UUID]);
      });
      hasFocus.mockReturnValue(true);
      act(() => {
        window.dispatchEvent(new Event("focus"));
      });
      await act(async () => {
        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, 300);
        });
      });

      expect(captured.markMessengerMessagesReadUpTo).not.toHaveBeenCalled();
    } finally {
      hasFocus.mockRestore();
    }
  });

  it("enables topic presentation settings and opens a topic from the stream prompt", async () => {
    renderWorkspaceChatPageWithShellContexts(`/org/org-a/project/project-a/stream/${STREAM_UUID}`);

    expect(await screen.findByTestId("workspace-message-list-section")).toBeInTheDocument();
    expect(captured.messageListProps?.conversationId).toBe(`stream:${STREAM_UUID}`);
    expect(captured.messageListProps?.presentation).toEqual({
      serviceMessages: "account",
      topicDividers: true,
      topicLabels: true,
    });
    expect(captured.messageListProps?.resolveTopicLabel?.(TOPIC_UUID)).toBe("Roadmap");
    expect(captured.messageListProps?.resolveTopicLabel?.("missing-topic")).toBeNull();
    expect(screen.queryByTestId("old-composer-section")).not.toBeInTheDocument();
    expect(screen.getByTestId("stream-topic-prompt")).toHaveTextContent("Select topic:");
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /#\s*Roadmap/ }));
    });
    await waitFor(() =>
      expect(screen.getByTestId("workspace-location")).toHaveTextContent(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
      ),
    );
  });

  it("hides cached direct-link message content while validating access and after denial", async () => {
    updateTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`);
    const request = createDeferred<{
      status: "failed";
      ownerKey: string;
      reason: "access-denied";
      error: string;
    }>();
    captured.loadWorkspaceMessageWindowAroundMessage.mockReturnValueOnce(request.promise);
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/message/${MESSAGE_UUID}`,
    );
    await waitFor(() =>
      expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledOnce(),
    );
    expect(screen.queryByText("workspace message")).not.toBeInTheDocument();
    await act(async () => {
      request.resolve({
        status: "failed",
        ownerKey: useWorkspaceMessageStore.getState().ownerKey ?? "",
        reason: "access-denied",
        error: "No access",
      });
      await request.promise;
    });
    expect(screen.queryByText("workspace message")).not.toBeInTheDocument();
    expect(document.querySelector("[data-message-anchor-transition='true']")).not.toBeNull();
  });

  it("revalidates a direct Workspace message route even when it is cached", async () => {
    updateTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`);
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/message/${MESSAGE_UUID}`,
    );

    expect(await screen.findByTestId("workspace-message-list-section")).toBeInTheDocument();
    expect(screen.getAllByText("workspace message").length).toBeGreaterThan(0);
    expect(captured.messageListProps?.conversationId).toBe(`topic:${STREAM_UUID}:${TOPIC_UUID}`);
    await waitFor(() =>
      expect(captured.messageListProps?.focusedMessageTarget?.messageUuid).toBe(MESSAGE_UUID),
    );
    expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledOnce();
    expect(captured.loadWorkspaceMessages).not.toHaveBeenCalled();
  });

  it("retries the active anchor route after its authoritative window is reset", async () => {
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    updateTestConversationWindow(conversationId);
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}#message-${MESSAGE_UUID}`,
    );
    await waitFor(() =>
      expect(captured.messageListProps?.focusedMessageTarget?.messageUuid).toBe(MESSAGE_UUID),
    );
    const target = captured.messageListProps?.focusedMessageTarget;
    if (target == null) throw new Error("Expected focused anchor target");
    act(() => {
      captured.messageListProps?.onFocusedMessageApplied?.(target);
      useWorkspaceMessageStore.getState().clear();
    });

    await waitFor(() =>
      expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledTimes(2),
    );
  });

  it("verifies the canonical URL before focusing an already loaded message", async () => {
    updateTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`);
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}#message-${MESSAGE_UUID}`,
    );

    expect(await screen.findByTestId("workspace-message-list-section")).toBeInTheDocument();
    expect(captured.messageListProps?.conversationId).toBe(`topic:${STREAM_UUID}:${TOPIC_UUID}`);
    await waitFor(() =>
      expect(captured.messageListProps?.focusedMessageTarget?.messageUuid).toBe(MESSAGE_UUID),
    );
    expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledOnce();
    expect(captured.loadWorkspaceMessages).not.toHaveBeenCalled();
  });

  it("does not resolve a missing preview topic while a direct message route is loading", async () => {
    const resolution = vi.spyOn(conversationOpening, "useWorkspaceTopicResolution");
    const pending =
      createDeferred<Awaited<ReturnType<typeof messageLoader.fetchMessengerMessageWindow>>>();
    const fetchWindow = vi
      .spyOn(messageLoader, "fetchMessengerMessageWindow")
      .mockReturnValue(pending.promise);
    useMessengerStore.setState({ topicsById: {} });
    useWorkspaceMessageStore.getState().clear();
    seedWorkspaceMessageBody(createMessage());
    try {
      renderWorkspaceChatPageWithShellContexts(
        `/org/org-a/project/project-a/message/${MESSAGE_UUID}`,
      );
      await waitFor(() => expect(fetchWindow).toHaveBeenCalledTimes(1));
      expect(screen.getByTestId("workspace-location").textContent).toContain(
        `/message/${MESSAGE_UUID}`,
      );
      expect(resolution.mock.calls.every(([input]) => input.topicUuid == null)).toBe(true);
    } finally {
      resolution.mockRestore();
      fetchWindow.mockRestore();
    }
  });

  it("keeps the current same-conversation intent active while its route catches up", async () => {
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    seedSecondMessage();
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}#message-${MESSAGE_UUID}`,
    );
    await waitFor(() =>
      expect(captured.messageListProps?.focusedMessageTarget?.messageUuid).toBe(MESSAGE_UUID),
    );

    act(() => {
      captured.messageListProps?.onOpenMessageInChat?.(SECOND_MESSAGE_UUID);
    });

    await waitFor(() =>
      expect(captured.messageListProps?.focusedMessageTarget?.messageUuid).toBe(
        SECOND_MESSAGE_UUID,
      ),
    );
    const currentTarget = captured.messageListProps?.focusedMessageTarget;
    if (currentTarget == null) throw new Error("Expected current same-conversation target");
    const currentLocationKey = screen
      .getByTestId("workspace-location")
      .getAttribute("data-location-key");
    if (currentLocationKey == null) throw new Error("Expected current location key");

    expect(captured.messageListProps?.conversationId).toBe(conversationId);
    expect(captured.messageListProps?.scrollToBottomKey).toBe(
      `${conversationId}:${currentTarget.intentId}:${SECOND_MESSAGE_UUID}:${currentTarget.focusAttempt}`,
    );
    expect(captured.messageListProps?.scrollToBottomKey).not.toContain(currentLocationKey);
    expect(captured.messageListProps?.anchorNavigationActive).toBe(true);
    expect(document.querySelector("[data-message-anchor-transition='true']")).toBeNull();
    expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledOnce();
  });

  it("hides the previous canonical list as soon as an outside-window intent starts", async () => {
    const windowRequest = createDeferred<ReturnType<typeof appliedWindowResult>>();
    seedWorkspaceMessageBody(createSecondMessage());
    captured.loadWorkspaceMessageWindowAroundMessage
      .mockResolvedValueOnce(appliedWindowResult(MESSAGE_UUID))
      .mockReturnValueOnce(windowRequest.promise);
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}#message-${MESSAGE_UUID}`,
    );
    await waitFor(() =>
      expect(captured.messageListProps?.focusedMessageTarget?.messageUuid).toBe(MESSAGE_UUID),
    );

    act(() => {
      captured.messageListProps?.onOpenMessageInChat?.(SECOND_MESSAGE_UUID);
    });

    expect(document.querySelector("[data-message-anchor-transition='true']")).not.toBeNull();
    expect(screen.queryByTestId("workspace-message-list-section")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledTimes(2),
    );

    await act(async () => {
      windowRequest.resolve(appliedWindowResult(SECOND_MESSAGE_UUID));
      await windowRequest.promise;
    });
    await waitFor(() =>
      expect(captured.messageListProps?.focusedMessageTarget?.messageUuid).toBe(
        SECOND_MESSAGE_UUID,
      ),
    );
  });

  it("prepares the connected mixed window once per ciphertext and key lifetime", async () => {
    const ownerKey = useWorkspaceMessageStore.getState().ownerKey;
    if (ownerKey == null) throw new Error("Missing message owner");
    const keyUuid = "test-window-key";
    const encrypted: MessengerMessage = {
      ...createMessage(),
      payload: { kind: "e2ee", keyUuid, content: "previous-ciphertext" },
    };
    const ordinary = createSecondMessage();
    replaceTestConversationWindow(encrypted.conversationId, [encrypted, ordinary]);
    captured.renderRealMessageList = true;

    const previous = createDeferred<Awaited<ReturnType<typeof decryptRealChatMessageResult>>>();
    const decrypt = vi.mocked(decryptRealChatMessageResult).mockClear();
    decrypt.mockReturnValueOnce(previous.promise).mockResolvedValueOnce({
      status: "ready",
      plaintext: "Current window plaintext",
    });
    const { container } = renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await waitFor(() => expect(decrypt).toHaveBeenCalledOnce());
    expect(container.querySelector("article[data-message-uuid]")).toBeNull();

    act(() => {
      useWorkspaceMessageStore.getState().applyLiveKnownBodyMutation({
        ...encrypted,
        payload: { kind: "e2ee", keyUuid, content: "current-ciphertext" },
      });
    });
    expect(await screen.findByText("Current window plaintext")).toBeInTheDocument();
    expect(container.querySelectorAll("article[data-message-uuid]")).toHaveLength(2);
    await act(async () => {
      previous.resolve({ status: "ready", plaintext: "Stale window plaintext" });
      await previous.promise;
    });
    expect(screen.queryByText("Stale window plaintext")).not.toBeInTheDocument();
    expect(decrypt).toHaveBeenCalledTimes(2);

    const changeKey = (kind: "updated" | "removed") =>
      notifyRealChatKeyChanges({
        kind,
        ownerKey,
        deviceId: "mock-device",
        streamUuid: STREAM_UUID,
        keyUuid,
      });
    act(() => changeKey("removed"));
    expect(screen.queryByText("Current window plaintext")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(container.querySelector("[data-encrypted-message-state='locked']")).not.toBeNull(),
    );
    expect(decrypt).toHaveBeenCalledTimes(3);

    decrypt.mockResolvedValueOnce({ status: "ready", plaintext: "Window plaintext after key" });
    act(() => changeKey("updated"));
    expect(await screen.findByText("Window plaintext after key")).toBeInTheDocument();
    expect(decrypt).toHaveBeenCalledTimes(4);
  });

  it("uses the already mounted canonical anchor without showing the transition layer", async () => {
    const scrollIntoView = vi.fn();
    const previousScrollIntoView = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "scrollIntoView",
    );
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    });
    updateTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`);
    captured.renderRealMessageList = true;
    captured.holdRealListFocusedMessageApplied = true;

    try {
      renderWorkspaceChatPageWithShellContexts(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}#message-${MESSAGE_UUID}`,
      );

      await waitFor(() => expect(captured.realListFocusedMessageApplied).toHaveBeenCalledOnce());
      const canonicalNode = document.getElementById(`message-${MESSAGE_UUID}`);
      expect(canonicalNode).not.toBeNull();
      expect(canonicalNode).toHaveAttribute("data-workspace-message-anchor-highlight", "true");
      expect(scrollIntoView).toHaveBeenCalledWith({ block: "center", behavior: "instant" });
      expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledOnce();
      expect(captured.fetchTargetConversationIds).toEqual([]);
      expect(captured.loadWorkspaceMessages).not.toHaveBeenCalled();
      expect(document.querySelector("[data-message-anchor-transition='true']")).toBeNull();
      expect(document.querySelector("[data-message-anchor-preview-layer='true']")).toBeNull();
      expect(captured.messageListProps?.anchorHandoffPending).toBe(false);
      expect(document.querySelector("[data-message-anchor-list-hidden='true']")).toBeNull();
    } finally {
      if (previousScrollIntoView == null) {
        Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
      } else {
        Object.defineProperty(HTMLElement.prototype, "scrollIntoView", previousScrollIntoView);
      }
    }
  });

  it("pushes the base conversation route for an explicit tail jump and restores the anchor on Back", async () => {
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    updateTestConversationWindow(conversationId);
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}#message-${MESSAGE_UUID}`,
    );

    await waitFor(() =>
      expect(captured.messageListProps?.focusedMessageTarget?.messageUuid).toBe(MESSAGE_UUID),
    );
    const firstIntentId = captured.messageListProps?.focusedMessageTarget?.intentId;
    const firstLocationKey = screen
      .getByTestId("workspace-location")
      .getAttribute("data-location-key");
    if (firstLocationKey == null) throw new Error("Expected initial location key");
    expect(captured.messageListProps?.scrollToBottomKey).toBe(
      `${conversationId}:${firstIntentId}:${MESSAGE_UUID}:0`,
    );
    expect(captured.messageListProps?.scrollToBottomKey).not.toContain(firstLocationKey);
    expect(captured.messageListProps?.anchorNavigationActive).toBe(true);
    act(() => {
      const target = captured.messageListProps?.focusedMessageTarget;
      if (target == null) throw new Error("Expected focused anchor target");
      captured.messageListProps?.onFocusedMessageApplied?.(target);
      captured.messageListProps?.onTailNavigationRequested();
    });

    const baseRoute = `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`;
    await waitFor(() =>
      expect(screen.getByTestId("workspace-location").textContent).toBe(baseRoute),
    );
    expect(captured.messageListProps?.focusedMessageTarget).toBeNull();
    expect(captured.messageListProps?.anchorNavigationActive).toBe(false);
    expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledOnce();

    act(() => {
      void navigateTo?.(-1);
    });
    await waitFor(() =>
      expect(screen.getByTestId("workspace-location")).toHaveTextContent(
        `${baseRoute}#message-${MESSAGE_UUID}`,
      ),
    );
    await waitFor(() =>
      expect(captured.messageListProps?.focusedMessageTarget).toEqual(
        expect.objectContaining({ intentId: expect.any(Number), messageUuid: MESSAGE_UUID }),
      ),
    );
    const restoredTarget = captured.messageListProps?.focusedMessageTarget;
    if (restoredTarget == null) throw new Error("Expected restored anchor target");
    expect(restoredTarget.intentId).not.toBe(firstIntentId);
    expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledTimes(2);
    const restoredLocationKey = screen
      .getByTestId("workspace-location")
      .getAttribute("data-location-key");
    if (restoredLocationKey == null) throw new Error("Expected restored location key");
    expect(captured.messageListProps?.scrollToBottomKey).toBe(
      `${conversationId}:${restoredTarget.intentId}:${MESSAGE_UUID}:${restoredTarget.focusAttempt}`,
    );
    expect(captured.messageListProps?.scrollToBottomKey).not.toContain(restoredLocationKey);

    act(() => {
      void navigateTo?.(1);
    });
    await waitFor(() =>
      expect(screen.getByTestId("workspace-location").textContent).toBe(baseRoute),
    );
  });

  it("deduplicates two explicit tail requests before the base route renders", async () => {
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    updateTestConversationWindow(conversationId);
    const anchorRoute = `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}#message-${MESSAGE_UUID}`;
    renderWorkspaceChatPageWithShellContexts(anchorRoute);
    await waitFor(() =>
      expect(captured.messageListProps?.focusedMessageTarget?.messageUuid).toBe(MESSAGE_UUID),
    );

    act(() => {
      const requestTail = captured.messageListProps?.onTailNavigationRequested;
      requestTail?.();
      requestTail?.();
    });
    const baseRoute = `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`;
    await waitFor(() =>
      expect(screen.getByTestId("workspace-location").textContent).toBe(baseRoute),
    );

    act(() => {
      void navigateTo?.(-1);
    });
    await waitFor(() =>
      expect(screen.getByTestId("workspace-location").textContent).toBe(anchorRoute),
    );
  });

  it("does not reuse a pending tail marker after a newer same-conversation anchor", async () => {
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    updateTestConversationWindow(conversationId);
    seedWorkspaceMessageBody(createSecondMessage());
    const firstAnchorRoute = `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}#message-${MESSAGE_UUID}`;
    const secondAnchorRoute = `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}#message-${SECOND_MESSAGE_UUID}`;
    const baseRoute = `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`;
    renderWorkspaceChatPageWithShellContexts(firstAnchorRoute, {}, "chat", {
      entries: [secondAnchorRoute, firstAnchorRoute],
      index: 1,
    });
    await waitFor(() =>
      expect(captured.messageListProps?.focusedMessageTarget?.messageUuid).toBe(MESSAGE_UUID),
    );
    const firstLocationKey = screen
      .getByTestId("workspace-location")
      .getAttribute("data-location-key");

    act(() => {
      captured.messageListProps?.onTailNavigationRequested();
      void navigateTo?.(-2);
    });
    await waitFor(() =>
      expect(screen.getByTestId("workspace-location").textContent).toBe(secondAnchorRoute),
    );
    act(() => {
      void navigateTo?.(secondAnchorRoute, { replace: true });
    });
    await waitFor(() =>
      expect(screen.getByTestId("workspace-location").textContent).toBe(secondAnchorRoute),
    );
    expect(screen.getByTestId("workspace-location")).not.toHaveAttribute(
      "data-location-key",
      firstLocationKey,
    );
    act(() => {
      captured.messageListProps?.onTailNavigationRequested();
    });
    await waitFor(() =>
      expect(screen.getByTestId("workspace-location").textContent).toBe(baseRoute),
    );

    act(() => {
      void navigateTo?.(-1);
    });
    await waitFor(() =>
      expect(screen.getByTestId("workspace-location").textContent).toBe(secondAnchorRoute),
    );
  });

  it("cancels a pending direct-message anchor before pushing its resolved conversation tail", async () => {
    const request = createDeferred<ReturnType<typeof appliedWindowResult>>();
    captured.loadWorkspaceMessageWindowAroundMessage.mockReturnValueOnce(request.promise);
    replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [createSecondMessage()]);
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/message/${MESSAGE_UUID}`,
    );

    const baseRoute = `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`;
    await waitFor(() =>
      expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledTimes(1),
    );
    const signal = captured.loadWorkspaceMessageWindowAroundMessage.mock.calls[0]?.[0].signal;
    act(() => {
      void navigateTo?.(baseRoute);
    });
    await waitFor(() =>
      expect(screen.getByTestId("workspace-location").textContent).toBe(baseRoute),
    );
    expect(signal?.aborted).toBe(true);

    await act(async () => {
      request.resolve(appliedWindowResult(MESSAGE_UUID));
      await request.promise;
    });
    expect(screen.getByTestId("workspace-location")).toHaveTextContent(baseRoute);
    expect(document.querySelector("[data-message-anchor-transition='true']")).toBeNull();
  });

  it("starts a direct anchor against the newly selected owner's store and cancels on unmount", async () => {
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}` as const;
    updateTestConversationWindow(conversationId);
    const request = createDeferred<ReturnType<typeof appliedWindowResult>>();
    captured.loadWorkspaceMessageWindowAroundMessage.mockReturnValueOnce(request.promise);
    const sessionB: WorkspaceAuthSession = {
      ...createSession(),
      accountId: "org-b:project-b:user-b",
      organizationId: "org-b",
      projectId: "project-b",
      userUuid: USER_B_UUID,
      runtimeGeneration: 2,
    };
    useWorkspaceAuthStore.setState({
      sessions: [sessionB],
      currentAccountId: sessionB.accountId,
      runtimeGeneration: sessionB.runtimeGeneration,
    });
    const ownerB = workspaceRuntimeOwnerKey(sessionB);
    useMessengerStore.getState().clear();
    useMessengerStore.getState().startBootstrap(ownerB);
    useMessengerStore.getState().replaceBootstrapState(ownerB, createBootstrapPayload());

    const page = renderWorkspaceChatPageWithShellContexts(
      `/org/org-b/project/project-b/stream/${STREAM_UUID}/topic/${TOPIC_UUID}#message-${MESSAGE_UUID}`,
    );

    await waitFor(() =>
      expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledTimes(1),
    );
    const input = captured.loadWorkspaceMessageWindowAroundMessage.mock.calls[0]?.[0];
    expect(input?.store?.getState().ownerKey).toBe(ownerB);
    page.unmount();
    expect(input?.signal?.aborted).toBe(true);
    request.resolve(appliedWindowResult(MESSAGE_UUID));
    await request.promise;
  });

  it("reloads a focused anchor missing from the DOM only once", async () => {
    const windowRequest = createDeferred<ReturnType<typeof appliedWindowResult>>();
    updateTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`);
    captured.loadWorkspaceMessageWindowAroundMessage
      .mockResolvedValueOnce(appliedWindowResult(MESSAGE_UUID))
      .mockReturnValueOnce(windowRequest.promise);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}#message-${MESSAGE_UUID}`,
    );

    await waitFor(() =>
      expect(captured.messageListProps?.focusedMessageTarget?.messageUuid).toBe(MESSAGE_UUID),
    );
    const onFocusedMessageMissing = captured.messageListProps?.onFocusedMessageMissing;
    if (onFocusedMessageMissing == null) {
      throw new Error("Focused message recovery callback is missing");
    }

    act(() => {
      const target = captured.messageListProps?.focusedMessageTarget;
      if (target == null) throw new Error("Focused message target is missing");
      onFocusedMessageMissing(target);
      onFocusedMessageMissing(target);
    });
    await waitFor(() =>
      expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledTimes(2),
    );
    expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        messageUuid: MESSAGE_UUID,
        getRuntimeContext: expect.any(Function),
        signal: expect.any(AbortSignal),
      }),
    );

    await act(async () => {
      windowRequest.resolve(appliedWindowResult(MESSAGE_UUID));
      await windowRequest.promise;
    });
    await waitFor(() =>
      expect(captured.messageListProps?.focusedMessageTarget?.messageUuid).toBe(MESSAGE_UUID),
    );

    act(() => {
      const target = captured.messageListProps?.focusedMessageTarget;
      if (target == null) throw new Error("Focused message target is missing");
      onFocusedMessageMissing(target);
    });
    await Promise.resolve();
    expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledTimes(2);
  });

  it("shows a deterministic DOM error after one recovery window still misses the target", async () => {
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}` as const;
    const session = createSession();
    const ownerKey = workspaceRuntimeOwnerKey(session);
    const recoveryRequest = createDeferred<ReturnType<typeof appliedWindowResult>>();
    useWorkspaceMessageStore.getState().clear();
    seedWorkspaceMessageBody(createMessage());
    updateTestConversationWindow(conversationId);
    useMessengerStore
      .getState()
      .setRealtimeInitialSyncReady(ownerKey, session.runtimeGeneration, true);
    captured.renderRealMessageList = true;
    captured.omitFetchedAnchorFromWindow = true;
    captured.loadWorkspaceMessageWindowAroundMessage
      .mockResolvedValueOnce(appliedWindowResult(MESSAGE_UUID))
      .mockReturnValueOnce(recoveryRequest.promise);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}#message-${MESSAGE_UUID}`,
    );

    await waitFor(() =>
      expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledTimes(2),
    );
    await waitFor(() =>
      expect(captured.realListFocusedMessageMissing).toHaveBeenCalledWith(
        expect.objectContaining({ intentId: expect.any(Number), messageUuid: MESSAGE_UUID }),
      ),
    );
    const firstTarget = captured.realListFocusedMessageMissing.mock.calls[0]?.[0];
    const onMissing = captured.messageListProps?.onFocusedMessageMissing;
    if (firstTarget == null || onMissing == null) {
      throw new Error("Expected first missing target");
    }
    act(() => {
      onMissing(firstTarget);
      onMissing(firstTarget);
    });
    expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledTimes(2);

    await act(async () => {
      recoveryRequest.resolve(appliedWindowResult(MESSAGE_UUID));
      await recoveryRequest.promise;
    });

    await waitFor(() => expect(captured.realListFocusedMessageMissing).toHaveBeenCalledTimes(2));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveAttribute("data-message-anchor-error-overlay", "true");
    expect(screen.getByRole("button", { name: t("chat.retryMessageNavigation") })).toBeVisible();
    expect(document.querySelector("[data-message-anchor-transition='true']")).not.toBeNull();
    expect(document.querySelector("[data-message-preview-uuid]")).not.toBeNull();
    expect(document.querySelector("[data-message-anchor-list-layer='true']")).toBeNull();
    expect(document.querySelector("[data-empty-state='true']")).toBeNull();
    expect(screen.getByRole("button", { name: t("a11y.scrollToBottom") })).toBeVisible();
  });

  it("loads the current chat window around a missing canonical anchor", async () => {
    useWorkspaceMessageStore.getState().clear();

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}#message-${MESSAGE_UUID}`,
    );

    await waitFor(() =>
      expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledTimes(1),
    );
    expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        messageUuid: MESSAGE_UUID,
        getRuntimeContext: expect.any(Function),
        signal: expect.any(AbortSignal),
      }),
    );
    await waitFor(() =>
      expect(captured.messageListProps?.focusedMessageTarget?.messageUuid).toBe(MESSAGE_UUID),
    );
    expect(captured.loadWorkspaceMessages).not.toHaveBeenCalled();
  });

  it("loads a Workspace message window when the anchor is indexed but absent from the conversation list", async () => {
    const windowRequest = createDeferred<ReturnType<typeof appliedWindowResult>>();
    const scrollIntoView = vi.fn();
    const previousScrollIntoView = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "scrollIntoView",
    );
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    });
    useWorkspaceMessageStore.getState().clear();
    const knownMessage = createMessage();
    seedWorkspaceMessageBody(knownMessage);
    captured.loadWorkspaceMessageWindowAroundMessage.mockReturnValueOnce(windowRequest.promise);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}#message-${MESSAGE_UUID}`,
    );

    await waitFor(() =>
      expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledTimes(1),
    );
    const request = captured.loadWorkspaceMessageWindowAroundMessage.mock.calls[0]?.[0];
    expect(request).toEqual(
      expect.objectContaining({
        messageUuid: MESSAGE_UUID,
        runtimeContext: expect.objectContaining({
          projectId: "project-a",
          userUuid: USER_UUID,
        }),
        getRuntimeContext: expect.any(Function),
        signal: expect.any(AbortSignal),
      }),
    );
    expect(request?.conversationId).toBe(`topic:${STREAM_UUID}:${TOPIC_UUID}`);
    expect(screen.queryByText("workspace message")).not.toBeInTheDocument();
    expect(document.querySelector("[data-message-anchor-transition='true']")).not.toBeNull();
    expect(screen.queryByTestId("workspace-message-list-section")).not.toBeInTheDocument();
    expect(captured.messageListProps?.messages ?? []).toEqual([]);
    expect(captured.messageListProps?.focusedMessageTarget ?? null).toBeNull();
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(captured.realListFocusedMessageApplied).not.toHaveBeenCalled();
    expect(captured.realListFocusedMessageMissing).not.toHaveBeenCalled();
    expect(captured.markMessengerMessagesReadUpTo).not.toHaveBeenCalled();
    expect(useWorkspaceMessageStore.getState().messagesById[MESSAGE_UUID]?.read).toBe(false);
    expect(
      useWorkspaceMessageStore.getState().conversationWindowsById[
        `topic:${STREAM_UUID}:${TOPIC_UUID}`
      ],
    ).toBeUndefined();
    expect(captured.loadWorkspaceMessages).not.toHaveBeenCalled();

    await act(async () => {
      windowRequest.resolve(appliedWindowResult(MESSAGE_UUID));
      await windowRequest.promise;
    });
    expect(await screen.findByTestId("workspace-message-list-section")).toBeInTheDocument();
    if (previousScrollIntoView == null) {
      Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    } else {
      Object.defineProperty(HTMLElement.prototype, "scrollIntoView", previousScrollIntoView);
    }
  });

  it("hands the preview to the same focused list node without hidden side effects", async () => {
    const windowRequest = createDeferred<void>();
    const scrollIntoView = vi.fn();
    const previousScrollIntoView = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "scrollIntoView",
    );
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    });
    const avatarFileUuid = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const mediaFileUuid = "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff";
    const knownMessage = {
      ...createMessage(),
      payload: {
        kind: "markdown" as const,
        content: [
          `[Bob](urn:quote:${SECOND_MESSAGE_UUID})`,
          "",
          `![image](urn:image:${mediaFileUuid}?name=image.png&content_type=image%2Fpng)`,
        ].join("\n"),
      },
    };
    useWorkspaceMessageStore.getState().clear();
    seedWorkspaceMessageBody(knownMessage);
    useUsersStore.getState().replaceUsers([
      createUser({ uuid: USER_UUID, full_name: "Alice Stone" }),
      createUser({
        uuid: USER_B_UUID,
        full_name: "Bob Reed",
        avatar_url: `urn:file:${avatarFileUuid}`,
      }),
    ]);
    captured.renderRealMessageList = true;
    captured.holdRealListFocusedMessageApplied = true;
    const fetchWindowImpl = messageLoader.fetchMessengerMessageWindow;
    const fetchWindow = vi
      .spyOn(messageLoader, "fetchMessengerMessageWindow")
      .mockImplementation(async (options) => {
        await windowRequest.promise;
        return fetchWindowImpl(options);
      });

    try {
      renderWorkspaceChatPageWithShellContexts(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}#message-${MESSAGE_UUID}`,
      );

      expect(await screen.findByText("Bob")).toBeInTheDocument();
      expect(document.querySelector("[data-message-anchor-transition='true']")).not.toBeNull();
      expect(document.querySelector("[data-message-anchor-list-layer='true']")).toBeNull();
      expect(captured.loadMessengerQuoteMessage).not.toHaveBeenCalled();
      expect(captured.loadWorkspaceFile).not.toHaveBeenCalled();

      await act(async () => {
        windowRequest.resolve();
        await windowRequest.promise;
      });
      await waitFor(() => expect(captured.realListFocusedMessageApplied).toHaveBeenCalledOnce());

      const hiddenLayer = document.querySelector<HTMLElement>(
        "[data-message-anchor-list-layer='true']",
      );
      expect(hiddenLayer).toHaveClass("invisible", "pointer-events-none");
      expect(hiddenLayer).toHaveAttribute("aria-hidden", "true");
      expect(hiddenLayer).toHaveAttribute("inert");
      expect(captured.messageListProps?.anchorHandoffPending).toBe(true);
      expect(captured.messageListProps?.onUnreadMessagesVisible).toBeUndefined();
      expect(captured.messageListProps?.onUnreadMessagesAtBottom).toBeUndefined();
      expect(scrollIntoView).toHaveBeenCalledWith({ block: "center", behavior: "instant" });
      expect(captured.loadWorkspaceMessages).not.toHaveBeenCalled();
      expect(captured.loadWorkspaceMessageWindowPage).not.toHaveBeenCalled();
      expect(captured.markMessengerMessagesReadUpTo).not.toHaveBeenCalled();
      expect(captured.loadMessengerQuoteMessage).not.toHaveBeenCalled();
      expect(captured.loadWorkspaceFile).not.toHaveBeenCalled();

      const canonicalNode = document.getElementById(`message-${MESSAGE_UUID}`);
      expect(canonicalNode).not.toBeNull();
      expect(document.querySelectorAll(`#message-${MESSAGE_UUID}`)).toHaveLength(1);
      expect(document.querySelectorAll(`[data-message-uuid='${MESSAGE_UUID}']`)).toHaveLength(1);
      expect(screen.getAllByRole("article")).toHaveLength(1);
      expect(screen.getByRole("article")).toHaveAttribute(
        "data-message-preview-uuid",
        MESSAGE_UUID,
      );

      const exactTarget = captured.messageListProps?.focusedMessageTarget;
      if (exactTarget == null) throw new Error("Expected exact handoff target");
      act(() => {
        captured.messageListProps?.onFocusedMessageApplied?.(exactTarget);
      });

      await waitFor(() =>
        expect(document.querySelector("[data-message-anchor-transition='true']")).toBeNull(),
      );
      const visibleLayer = document.querySelector<HTMLElement>(
        "[data-message-anchor-list-layer='true']",
      );
      expect(visibleLayer).not.toHaveClass("invisible");
      expect(visibleLayer).not.toHaveAttribute("aria-hidden");
      expect(visibleLayer).not.toHaveAttribute("inert");
      expect(document.getElementById(`message-${MESSAGE_UUID}`)).toBe(canonicalNode);
      expect(document.querySelectorAll(`#message-${MESSAGE_UUID}`)).toHaveLength(1);
      await waitFor(() => expect(captured.loadMessengerQuoteMessage).toHaveBeenCalled());
      await waitFor(() => expect(captured.loadWorkspaceFile).toHaveBeenCalled());
    } finally {
      fetchWindow.mockRestore();
      if (previousScrollIntoView == null) {
        Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
      } else {
        Object.defineProperty(HTMLElement.prototype, "scrollIntoView", previousScrollIntoView);
      }
    }
  });

  it("keeps M2 hidden when late M1 handoff callbacks arrive", async () => {
    const firstWindow = createDeferred<ReturnType<typeof appliedWindowResult>>();
    const secondWindow = createDeferred<ReturnType<typeof appliedWindowResult>>();
    const previousScrollIntoView = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "scrollIntoView",
    );
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: vi.fn(),
    });
    useWorkspaceMessageStore.getState().clear();
    seedWorkspaceMessageBody(createMessage());
    seedWorkspaceMessageBody(createSecondMessage());
    captured.renderRealMessageList = true;
    captured.holdRealListFocusedMessageApplied = true;
    captured.loadWorkspaceMessageWindowAroundMessage
      .mockReturnValueOnce(firstWindow.promise)
      .mockReturnValueOnce(secondWindow.promise);

    try {
      renderWorkspaceChatPageWithShellContexts(
        `/org/org-a/project/project-a/message/${MESSAGE_UUID}`,
      );
      await act(async () => {
        firstWindow.resolve(appliedWindowResult(MESSAGE_UUID));
        await firstWindow.promise;
      });
      await waitFor(() => expect(captured.realListFocusedMessageApplied).toHaveBeenCalledOnce());
      const firstProps = captured.messageListProps;
      const firstTarget = firstProps?.focusedMessageTarget;
      if (firstTarget == null) throw new Error("Expected M1 focus target");
      expect(document.getElementById(`message-${MESSAGE_UUID}`)).not.toBeNull();

      act(() => {
        navigateTo?.(`/org/org-a/project/project-a/message/${SECOND_MESSAGE_UUID}`);
      });
      await waitFor(() =>
        expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledTimes(2),
      );
      await act(async () => {
        secondWindow.resolve(appliedWindowResult(SECOND_MESSAGE_UUID));
        await secondWindow.promise;
      });
      await waitFor(() => expect(captured.realListFocusedMessageApplied).toHaveBeenCalledTimes(2));
      const secondProps = captured.messageListProps;
      const secondTarget = secondProps?.focusedMessageTarget;
      if (secondTarget == null) throw new Error("Expected M2 focus target");
      const secondCanonical = document.getElementById(`message-${SECOND_MESSAGE_UUID}`);
      expect(secondCanonical).not.toBeNull();
      expect(document.getElementById(`message-${MESSAGE_UUID}`)).toBeNull();
      expect(document.querySelector("[data-message-anchor-list-layer='true']")).toHaveAttribute(
        "aria-hidden",
        "true",
      );

      act(() => {
        firstProps?.onFocusedMessageApplied?.(firstTarget);
        firstProps?.onFocusedMessageMissing?.(firstTarget);
      });

      expect(document.querySelector("[data-message-anchor-transition='true']")).not.toBeNull();
      expect(document.querySelector("[data-message-anchor-error-overlay='true']")).toBeNull();
      expect(document.getElementById(`message-${SECOND_MESSAGE_UUID}`)).toBe(secondCanonical);
      expect(document.querySelector("[data-message-anchor-list-layer='true']")).toHaveAttribute(
        "aria-hidden",
        "true",
      );

      act(() => {
        secondProps?.onFocusedMessageApplied?.(secondTarget);
      });
      await waitFor(() =>
        expect(document.querySelector("[data-message-anchor-transition='true']")).toBeNull(),
      );
      expect(document.getElementById(`message-${SECOND_MESSAGE_UUID}`)).toBe(secondCanonical);
      expect(document.querySelector("[data-message-anchor-list-layer='true']")).not.toHaveAttribute(
        "aria-hidden",
      );
    } finally {
      if (previousScrollIntoView == null) {
        Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
      } else {
        Object.defineProperty(HTMLElement.prototype, "scrollIntoView", previousScrollIntoView);
      }
    }
  });

  it("removes owner A anchor before accepting late callbacks in owner B", async () => {
    const previousScrollIntoView = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "scrollIntoView",
    );
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: vi.fn(),
    });
    updateTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`);
    captured.renderRealMessageList = true;
    captured.holdRealListFocusedMessageApplied = true;

    try {
      renderWorkspaceChatPageWithShellContexts(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}#message-${MESSAGE_UUID}`,
      );
      await waitFor(() => expect(captured.realListFocusedMessageApplied).toHaveBeenCalledOnce());
      const ownerAProps = captured.messageListProps;
      const ownerATarget = ownerAProps?.focusedMessageTarget;
      if (ownerATarget == null) throw new Error("Expected owner A focus target");
      expect(document.getElementById(`message-${MESSAGE_UUID}`)).not.toBeNull();
      expect(
        document.querySelector("[data-message-anchor-list-layer='true'][aria-hidden='true']"),
      ).toBeNull();

      const sessionB: WorkspaceAuthSession = {
        ...createSession(),
        accountId: "org-b:project-b:user-b",
        organizationId: "org-b",
        projectId: "project-b",
        userUuid: USER_B_UUID,
        runtimeGeneration: 2,
      };
      const ownerB = workspaceRuntimeOwnerKey(sessionB);
      useMessengerStore.getState().startBootstrap(ownerB);
      useMessengerStore.getState().replaceBootstrapState(ownerB, createBootstrapPayload());
      act(() => {
        useWorkspaceAuthStore.setState({
          sessions: [sessionB],
          currentAccountId: sessionB.accountId,
          runtimeGeneration: sessionB.runtimeGeneration,
        });
        navigateTo?.(`/org/org-b/project/project-b/stream/${STREAM_UUID}`);
      });

      await waitFor(() =>
        expect(document.querySelector("[data-message-anchor-transition='true']")).toBeNull(),
      );
      expect(document.getElementById(`message-${MESSAGE_UUID}`)).toBeNull();
      expect(
        document.querySelector("[data-message-anchor-list-layer='true'][aria-hidden='true']"),
      ).toBeNull();

      act(() => {
        ownerAProps?.onFocusedMessageApplied?.(ownerATarget);
        ownerAProps?.onFocusedMessageMissing?.(ownerATarget);
      });
      expect(document.querySelector("[data-message-anchor-transition='true']")).toBeNull();
      expect(document.querySelector("[data-message-anchor-error-overlay='true']")).toBeNull();
      expect(document.getElementById(`message-${MESSAGE_UUID}`)).toBeNull();
    } finally {
      if (previousScrollIntoView == null) {
        Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
      } else {
        Object.defineProperty(HTMLElement.prototype, "scrollIntoView", previousScrollIntoView);
      }
    }
  });

  it("loads an anchor window when only the message body is known", async () => {
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}` as const;
    useWorkspaceMessageStore.getState().clear();
    seedWorkspaceMessageBody(createMessage());

    expect(useWorkspaceMessageStore.getState().messagesById[MESSAGE_UUID]).toBeDefined();
    expect(
      useWorkspaceMessageStore.getState().conversationWindowsById[conversationId],
    ).toBeUndefined();

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/message/${MESSAGE_UUID}`,
    );

    await waitFor(() =>
      expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          conversationId,
          messageUuid: MESSAGE_UUID,
        }),
      ),
    );
  });

  it("loads a Workspace message window when the message route anchor is absent", async () => {
    useWorkspaceMessageStore.getState().clear();

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/message/${MESSAGE_UUID}`,
    );

    await waitFor(() =>
      expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledTimes(1),
    );
    const request = captured.loadWorkspaceMessageWindowAroundMessage.mock.calls[0]?.[0];
    expect(request).toEqual(
      expect.objectContaining({
        messageUuid: MESSAGE_UUID,
        runtimeContext: expect.objectContaining({
          projectId: "project-a",
          userUuid: USER_UUID,
        }),
        getRuntimeContext: expect.any(Function),
        signal: expect.any(AbortSignal),
      }),
    );
    expect(request?.conversationId).toBeUndefined();

    await waitFor(() => {
      expect(captured.messageListProps?.conversationId).toBe(`topic:${STREAM_UUID}:${TOPIC_UUID}`);
      expect(captured.messageListProps?.focusedMessageTarget?.messageUuid).toBe(MESSAGE_UUID);
    });
    expect(screen.getByTestId("workspace-message-list-section")).toBeInTheDocument();
    expect(captured.loadWorkspaceMessages).not.toHaveBeenCalled();
  });

  it("shows an explicit failure instead of leaving an active skipped message route loading", async () => {
    useWorkspaceMessageStore.getState().clear();
    const windowRequest = createDeferred<{
      status: "skipped";
      ownerKey: string;
      reason: "stale-owner";
    }>();
    captured.loadWorkspaceMessageWindowAroundMessage.mockReturnValueOnce(windowRequest.promise);
    let unmount = (): void => undefined;

    await act(async () => {
      unmount = renderWorkspaceChatPageWithShellContexts(
        `/org/org-a/project/project-a/message/${MESSAGE_UUID}`,
      ).unmount;
      await Promise.resolve();
    });

    await waitFor(() =>
      expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledTimes(1),
    );
    await act(async () => {
      windowRequest.resolve({
        status: "skipped",
        ownerKey: "owner-key",
        reason: "stale-owner",
      });
      await windowRequest.promise;
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() =>
      expect(screen.getByText(t("chat.messageNavigationError"))).toBeInTheDocument(),
    );
    const stillLoading = screen.queryByLabelText(t("chat.loadingMessages")) != null;
    const hasExplicitError = screen.queryByText(t("chat.messageNavigationError")) != null;
    await act(async () => {
      unmount();
      await Promise.resolve();
    });

    expect(stillLoading).toBe(false);
    expect(hasExplicitError).toBe(true);
  });

  it("shows an explicit navigation error for a route outside the active runtime scope", async () => {
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-b/project/project-b/message/${MESSAGE_UUID}`,
    );

    expect(await screen.findByText(t("chat.messageNavigationError"))).toBeInTheDocument();
    expect(screen.queryByLabelText(t("chat.loadingMessages"))).not.toBeInTheDocument();
    expect(captured.loadWorkspaceMessageWindowAroundMessage).not.toHaveBeenCalled();
  });

  it.each(["wait", "send"] as const)(
    "keeps cached history provisional until the real loader applies delayed unread messages (%s)",
    async (action) => {
      const previousScrollIntoView = Object.getOwnPropertyDescriptor(
        HTMLElement.prototype,
        "scrollIntoView",
      );
      const scrollIntoView = vi.fn();
      Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
        configurable: true,
        value: scrollIntoView,
      });
      try {
        captured.renderRealMessageList = true;
        const actualLoader = await vi.importActual<
          typeof import("~/applications/messenger/model/messages/history/messenger-messages-loader.lib")
        >("~/applications/messenger/model/messages/history/messenger-messages-loader.lib");
        const response =
          createDeferred<
            import("~/shared/api/messenger-client").MessengerCollectionPage<
              import("~/shared/api/messenger.types").WorkspaceMessengerMessageDto
            >
          >();
        const cachedMessage = { ...createMessage(), read: true };
        useWorkspaceMessageStore.getState().clear();
        const getMessagesPage = vi.fn(async (_options: unknown, query: { read?: boolean }) => {
          const page = await response.promise;
          return query.read === false
            ? { ...page, items: page.items.filter((message) => !message.read).slice(0, 1) }
            : page;
        });
        const emptyReactionSync = () =>
          Promise.resolve({
            status: "applied" as const,
            ownerKey: workspaceRuntimeOwnerKey(createSession()),
            messageUuids: [],
            reactions: 0,
          });
        captured.loadWorkspaceMessages.mockImplementationOnce(
          (options: Parameters<typeof actualLoader.loadMessengerConversationMessages>[0]) =>
            actualLoader.loadMessengerConversationMessages({
              ...options,
              cache: {
                readReadBoundaries: () => Promise.resolve([]),
                readConversationMessageWindow: () =>
                  Promise.resolve({
                    messages: [cachedMessage],
                    nextPageMarker: null,
                    hasMore: false,
                  }),
                writeConversationMessagePage: vi.fn(),
              },
              client: { getMessagesPage },
              ownReactionSync: {
                hydrateFromCache: emptyReactionSync,
                syncOwner: emptyReactionSync,
              },
            }),
        );
        const session = createSession();
        useMessengerStore
          .getState()
          .setRealtimeInitialSyncReady(
            workspaceRuntimeOwnerKey(session),
            session.runtimeGeneration,
            true,
          );
        renderWorkspaceChatPageWithShellContexts(
          `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
        );
        await waitFor(() => expect(getMessagesPage).toHaveBeenCalled());
        expect(screen.getByText("workspace message")).toBeInTheDocument();
        expect(captured.messageListProps?.initialPositionReady).toBe(false);
        expect(captured.messageListProps?.messagesLoading).toBe(true);
        expect(captured.messageListProps?.onUnreadMessagesVisible).toBeUndefined();
        expect(captured.messageListProps?.onUnreadMessagesAtBottom).toBeUndefined();
        expect(captured.markMessengerMessagesReadUpTo).not.toHaveBeenCalled();
        const feed = screen.getByRole("feed");
        Object.defineProperties(feed, {
          clientHeight: { configurable: true, value: 200 },
          scrollHeight: { configurable: true, value: 1000 },
        });
        if (action === "send") {
          await act(async () => {
            await captured.composerProps?.onSend("sent while cached history is visible", "");
          });
          await waitFor(() =>
            expect(captured.messageListProps?.initialPositionCancelled).toBe(true),
          );
          expect(feed.scrollTop).toBe(1000);
        }
        scrollIntoView.mockClear();

        await act(async () => {
          response.resolve({
            items: [cachedMessage, createSecondMessage()].map(toMarkdownMessageDto),
            nextPageMarker: null,
            pageLimit: 50,
          });
          await response.promise;
        });
        await waitFor(() => expect(captured.messageListProps?.initialPositionReady).toBe(true));
        if (action === "wait") {
          expect(captured.messageListProps?.firstUnreadUuid).toBe(SECOND_MESSAGE_UUID);
          expect(
            scrollIntoView.mock.contexts.some(
              (node) => (node as HTMLElement).dataset.messageUuid === SECOND_MESSAGE_UUID,
            ),
          ).toBe(true);
        } else {
          expect(captured.messageListProps?.initialPositionCancelled).toBe(true);
          expect(screen.getByText("sent while cached history is visible")).toBeInTheDocument();
          expect(feed.scrollTop).toBe(1000);
          expect(scrollIntoView).not.toHaveBeenCalled();
        }
      } finally {
        if (previousScrollIntoView == null)
          Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
        else Object.defineProperty(HTMLElement.prototype, "scrollIntoView", previousScrollIntoView);
      }
    },
  );

  it("waits for both the message window and realtime catch-up before enabling initial position", async () => {
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");
    expect(captured.messageListProps?.initialPositionReady).toBe(false);

    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    act(() => {
      updateTestConversationWindow(conversationId);
    });
    expect(captured.messageListProps?.initialPositionReady).toBe(false);

    const session = createSession();
    act(() => {
      useMessengerStore
        .getState()
        .setRealtimeInitialSyncReady(
          workspaceRuntimeOwnerKey(session),
          session.runtimeGeneration,
          true,
        );
    });

    await waitFor(() => expect(captured.messageListProps?.initialPositionReady).toBe(true));
  });

  it("skips the realtime wait for a conversation already positioned this session", async () => {
    // The chat page is rebuilt on every navigation (app-route-definitions.tsx), so
    // this only holds because the record outlives the component. It is the whole
    // point of keeping it in a module.
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    setConversationViewMemoryOwner(workspaceRuntimeOwnerKey(createSession()));
    markConversationViewed(conversationId);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");

    act(() => {
      updateTestConversationWindow(conversationId);
    });

    await waitFor(() => expect(captured.messageListProps?.initialPositionReady).toBe(true));
  });

  it("loads older pages from the message window before marker", async () => {
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/message/${MESSAGE_UUID}`,
    );

    await waitFor(() =>
      expect(captured.messageListProps?.focusedMessageTarget?.messageUuid).toBe(MESSAGE_UUID),
    );
    act(() => {
      const target = captured.messageListProps?.focusedMessageTarget;
      if (target == null) throw new Error("Expected focused anchor target");
      captured.messageListProps?.onFocusedMessageApplied?.(target);
    });
    act(() => {
      updateTestConversationWindow(conversationId, {
        beforePageMarker: "older-window-cursor",
        afterPageMarker: null,
      });
    });

    await waitFor(() => expect(captured.messageListProps?.hasOlderMessages).toBe(true));
    expect(captured.messageListProps?.hasNewerMessages).toBe(false);

    act(() => {
      captured.messageListProps?.onLoadOlder();
    });

    await waitFor(() => expect(captured.loadWorkspaceMessageWindowPage).toHaveBeenCalledTimes(1));
    expect(captured.loadWorkspaceMessageWindowPage).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId,
        boundary: expect.objectContaining({
          direction: "before",
          pageMarker: "older-window-cursor",
          generation:
            useWorkspaceMessageStore.getState().conversationWindowsById[conversationId]?.generation,
        }),
        runtimeContext: expect.objectContaining({ projectId: "project-a" }),
        getRuntimeContext: expect.any(Function),
        signal: expect.any(AbortSignal),
      }),
    );
    expect(captured.loadWorkspaceMessages).not.toHaveBeenCalled();
  });

  it("loads newer pages from the message window after marker", async () => {
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/message/${MESSAGE_UUID}`,
    );

    await waitFor(() =>
      expect(captured.messageListProps?.focusedMessageTarget?.messageUuid).toBe(MESSAGE_UUID),
    );
    act(() => {
      const target = captured.messageListProps?.focusedMessageTarget;
      if (target == null) throw new Error("Expected focused anchor target");
      captured.messageListProps?.onFocusedMessageApplied?.(target);
    });
    act(() => {
      updateTestConversationWindow(conversationId, {
        beforePageMarker: null,
        afterPageMarker: "newer-window-cursor",
      });
    });

    await waitFor(() => expect(captured.messageListProps?.hasNewerMessages).toBe(true));
    expect(captured.messageListProps?.hasOlderMessages).toBe(false);

    act(() => {
      captured.messageListProps?.onLoadNewer();
    });

    await waitFor(() => expect(captured.loadWorkspaceMessageWindowPage).toHaveBeenCalledTimes(1));
    expect(captured.loadWorkspaceMessageWindowPage).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId,
        boundary: expect.objectContaining({
          direction: "after",
          pageMarker: "newer-window-cursor",
          generation:
            useWorkspaceMessageStore.getState().conversationWindowsById[conversationId]?.generation,
        }),
        runtimeContext: expect.objectContaining({ projectId: "project-a" }),
        getRuntimeContext: expect.any(Function),
        signal: expect.any(AbortSignal),
      }),
    );
    expect(captured.loadWorkspaceMessages).not.toHaveBeenCalled();
  });

  it("blocks anchor pagination until the exact DOM focus is confirmed", async () => {
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    updateTestConversationWindow(conversationId);
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}#message-${MESSAGE_UUID}`,
    );
    await waitFor(() =>
      expect(captured.messageListProps?.focusedMessageTarget?.messageUuid).toBe(MESSAGE_UUID),
    );
    act(() => {
      updateTestConversationWindow(conversationId, {
        beforePageMarker: "blocked-before-focus",
        afterPageMarker: null,
      });
    });
    await waitFor(() => expect(captured.messageListProps?.hasOlderMessages).toBe(true));

    act(() => {
      captured.messageListProps?.onLoadOlder();
    });
    expect(captured.loadWorkspaceMessageWindowPage).not.toHaveBeenCalled();

    act(() => {
      const target = captured.messageListProps?.focusedMessageTarget;
      if (target == null) throw new Error("Expected focused anchor target");
      captured.messageListProps?.onFocusedMessageApplied?.(target);
    });
    act(() => {
      captured.messageListProps?.onLoadOlder();
    });
    await waitFor(() => expect(captured.loadWorkspaceMessageWindowPage).toHaveBeenCalledOnce());
  });

  it("aborts a focused anchor page when a newer anchor starts", async () => {
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    const pageRequest = createDeferred<{
      status: "failed";
      ownerKey: string;
      conversationId: string;
      error: string;
    }>();
    captured.loadWorkspaceMessageWindowPage.mockReturnValueOnce(pageRequest.promise);
    updateTestConversationWindow(conversationId);
    seedWorkspaceMessageBody(createSecondMessage());
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}#message-${MESSAGE_UUID}`,
    );
    await waitFor(() =>
      expect(captured.messageListProps?.focusedMessageTarget?.messageUuid).toBe(MESSAGE_UUID),
    );
    act(() => {
      const target = captured.messageListProps?.focusedMessageTarget;
      if (target == null) throw new Error("Expected focused anchor target");
      captured.messageListProps?.onFocusedMessageApplied?.(target);
      updateTestConversationWindow(conversationId, {
        beforePageMarker: null,
        afterPageMarker: "stale-after-page",
      });
    });
    await waitFor(() => expect(captured.messageListProps?.hasNewerMessages).toBe(true));
    act(() => {
      captured.messageListProps?.onLoadNewer();
    });
    const pageSignal = captured.loadWorkspaceMessageWindowPage.mock.calls[0]?.[0].signal;

    act(() => {
      captured.messageListProps?.onOpenMessageInChat?.(SECOND_MESSAGE_UUID);
    });
    expect(pageSignal?.aborted).toBe(true);
    await act(async () => {
      pageRequest.resolve({
        status: "failed",
        ownerKey: "owner-key",
        conversationId,
        error: "stale page failure",
      });
      await pageRequest.promise;
    });
    expect(screen.queryByText("stale page failure")).toBeNull();
    expect(captured.messageListProps?.isLoadingNewer).toBe(false);
  });

  it("aborts a focused anchor page for an explicit tail jump", async () => {
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    const pageRequest = createDeferred<{
      status: "failed";
      ownerKey: string;
      conversationId: string;
      error: string;
    }>();
    captured.loadWorkspaceMessageWindowPage.mockReturnValueOnce(pageRequest.promise);
    updateTestConversationWindow(conversationId);
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}#message-${MESSAGE_UUID}`,
    );
    await waitFor(() =>
      expect(captured.messageListProps?.focusedMessageTarget?.messageUuid).toBe(MESSAGE_UUID),
    );
    act(() => {
      const target = captured.messageListProps?.focusedMessageTarget;
      if (target == null) throw new Error("Expected focused anchor target");
      captured.messageListProps?.onFocusedMessageApplied?.(target);
      updateTestConversationWindow(conversationId, {
        beforePageMarker: "tail-cancel-page",
        afterPageMarker: null,
      });
    });
    await waitFor(() => expect(captured.messageListProps?.hasOlderMessages).toBe(true));
    act(() => {
      captured.messageListProps?.onLoadOlder();
    });
    const pageSignal = captured.loadWorkspaceMessageWindowPage.mock.calls[0]?.[0].signal;

    act(() => {
      captured.messageListProps?.onTailNavigationRequested();
    });
    expect(pageSignal?.aborted).toBe(true);
    const baseRoute = `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`;
    await waitFor(() =>
      expect(screen.getByTestId("workspace-location").textContent).toBe(baseRoute),
    );
    await act(async () => {
      pageRequest.resolve({
        status: "failed",
        ownerKey: "owner-key",
        conversationId,
        error: "late tail page failure",
      });
      await pageRequest.promise;
    });
    expect(screen.queryByText("late tail page failure")).toBeNull();
    expect(captured.messageListProps?.isLoadingOlder).toBe(false);
  });

  it("aborts a focused page when browser history returns to the base conversation", async () => {
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    const baseRoute = `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`;
    const anchorRoute = `${baseRoute}#message-${MESSAGE_UUID}`;
    const pageRequest = createDeferred<{
      status: "failed";
      ownerKey: string;
      conversationId: string;
      error: string;
    }>();
    captured.loadWorkspaceMessageWindowPage.mockReturnValueOnce(pageRequest.promise);
    updateTestConversationWindow(conversationId);
    renderWorkspaceChatPageWithShellContexts(baseRoute);
    await screen.findByTestId("workspace-message-list-section");
    act(() => {
      void navigateTo?.(anchorRoute);
    });
    await waitFor(() =>
      expect(captured.messageListProps?.focusedMessageTarget?.messageUuid).toBe(MESSAGE_UUID),
    );
    act(() => {
      const target = captured.messageListProps?.focusedMessageTarget;
      if (target == null) throw new Error("Expected focused anchor target");
      captured.messageListProps?.onFocusedMessageApplied?.(target);
      updateTestConversationWindow(conversationId, {
        beforePageMarker: "history-page",
        afterPageMarker: null,
      });
    });
    await waitFor(() => expect(captured.messageListProps?.hasOlderMessages).toBe(true));
    act(() => {
      captured.messageListProps?.onLoadOlder();
    });
    const pageSignal = captured.loadWorkspaceMessageWindowPage.mock.calls[0]?.[0].signal;

    act(() => {
      void navigateTo?.(-1);
    });
    await waitFor(() =>
      expect(screen.getByTestId("workspace-location").textContent).toBe(baseRoute),
    );
    expect(pageSignal?.aborted).toBe(true);
    await act(async () => {
      pageRequest.resolve({
        status: "failed",
        ownerKey: "owner-key",
        conversationId,
        error: "late history page failure",
      });
      await pageRequest.promise;
    });
    expect(screen.queryByText("late history page failure")).toBeNull();
    expect(captured.messageListProps?.isLoadingOlder).toBe(false);
  });

  it("exposes a retry for the current focused page failure and keeps its anchor", async () => {
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    const anchorRoute = `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}#message-${MESSAGE_UUID}`;
    captured.loadWorkspaceMessageWindowPage
      .mockResolvedValueOnce({
        status: "failed",
        ownerKey: "owner-key",
        conversationId,
        error: "page unavailable",
      })
      .mockResolvedValueOnce({
        status: "applied",
        ownerKey: "owner-key",
        conversationId,
        direction: "before",
        nextPageMarker: null,
        pageLimit: 50,
      });
    updateTestConversationWindow(conversationId);
    renderWorkspaceChatPageWithShellContexts(anchorRoute);
    await waitFor(() =>
      expect(captured.messageListProps?.focusedMessageTarget?.messageUuid).toBe(MESSAGE_UUID),
    );
    act(() => {
      const target = captured.messageListProps?.focusedMessageTarget;
      if (target == null) throw new Error("Expected focused anchor target");
      captured.messageListProps?.onFocusedMessageApplied?.(target);
      updateTestConversationWindow(conversationId, {
        beforePageMarker: "retry-page",
        afterPageMarker: null,
      });
    });
    await waitFor(() => expect(captured.messageListProps?.hasOlderMessages).toBe(true));
    await act(async () => {
      captured.messageListProps?.onLoadOlder();
      await Promise.resolve();
    });

    await waitFor(() => expect(captured.messageListProps?.boundaryLoadFailed).toBe(true));
    expect(screen.getByTestId("workspace-location").textContent).toBe(anchorRoute);
    expect(
      useWorkspaceMessageStore.getState().conversationWindowsById[conversationId]?.beforePageMarker,
    ).toBe("retry-page");
    act(() => {
      captured.messageListProps?.onRetryBoundaryLoad();
    });
    await waitFor(() => expect(captured.loadWorkspaceMessageWindowPage).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(captured.messageListProps?.boundaryLoadFailed).toBe(false));
    expect(screen.getByTestId("workspace-location").textContent).toBe(anchorRoute);
  });

  it("keeps normal topic routes on conversation history loading only", async () => {
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() => expect(captured.loadWorkspaceMessages).toHaveBeenCalledTimes(1));
    expect(captured.loadWorkspaceMessageWindowAroundMessage).not.toHaveBeenCalled();
    expect(captured.loadWorkspaceMessageWindowPage).not.toHaveBeenCalled();
  });

  it("opens Workspace mention profile through the right drawer UUID path", async () => {
    const openWorkspaceUserProfile = vi.fn();
    const openUserProfile = vi.fn();

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
      {
        openWorkspaceUserProfile,
        openUserProfile,
      },
    );

    await waitFor(() =>
      expect(captured.messageListProps?.onOpenMentionUser).toEqual(expect.any(Function)),
    );
    act(() => {
      captured.messageListProps?.onOpenMentionUser?.(USER_B_UUID);
    });

    expect(openWorkspaceUserProfile).toHaveBeenCalledWith(USER_B_UUID);
    expect(openUserProfile).not.toHaveBeenCalled();
  });

  it("opens a canonical topic reference through the topic store", async () => {
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() =>
      expect(captured.messageListProps?.onOpenWorkspaceReference).toEqual(expect.any(Function)),
    );

    act(() => {
      captured.messageListProps?.onOpenWorkspaceReference?.({
        kind: "topic",
        topicUuid: TOPIC_UUID,
      });
    });

    expect(screen.getByTestId("workspace-location")).toHaveTextContent(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
  });

  it("resolves a topic-only reference and pushes its canonical route", async () => {
    const unknownTopicUuid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const resolved = createBootstrapPayload().topics[0]!;
    const resolve = vi.spyOn(topicResolution, "resolveMessengerTopic").mockResolvedValue(resolved);
    const initialRoute = `/org/org-a/project/project-a/stream/${STREAM_UUID}`;
    try {
      renderWorkspaceChatPageWithShellContexts(initialRoute);
      await waitFor(() =>
        expect(captured.messageListProps?.onOpenWorkspaceReference).toEqual(expect.any(Function)),
      );
      await act(async () => {
        captured.messageListProps?.onOpenWorkspaceReference?.({
          kind: "topic",
          topicUuid: unknownTopicUuid,
        });
        await Promise.resolve();
      });
      expect(resolve).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ topicUuid: unknownTopicUuid, signal: expect.any(AbortSignal) }),
      );
      expect(screen.getByTestId("workspace-location")).toHaveTextContent(
        `${initialRoute}/topic/${TOPIC_UUID}`,
      );
      expect(screen.getByTestId("workspace-location")).toHaveAttribute(
        "data-navigation-type",
        "PUSH",
      );
      await act(() => navigateTo?.(-1));
      expect(screen.getByTestId("workspace-location").textContent).toBe(initialRoute);
    } finally {
      resolve.mockRestore();
    }
  });

  it("opens a known topic using its current stream when a stored reference has the old stream", async () => {
    const initialRoute = `/org/org-a/project/project-a/stream/${STREAM_UUID}`;
    const mismatchedStreamUuid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const resolve = vi.spyOn(topicResolution, "resolveMessengerTopic");
    try {
      renderWorkspaceChatPageWithShellContexts(initialRoute);
      await waitFor(() =>
        expect(captured.messageListProps?.onOpenWorkspaceReference).toEqual(expect.any(Function)),
      );
      act(() => {
        captured.messageListProps?.onOpenWorkspaceReference?.({
          kind: "topic",
          topicUuid: TOPIC_UUID,
          streamUuid: mismatchedStreamUuid,
        });
      });
      expect(screen.getByTestId("workspace-location")).toHaveTextContent(
        `${initialRoute}/topic/${TOPIC_UUID}`,
      );
      expect(resolve).not.toHaveBeenCalled();
    } finally {
      resolve.mockRestore();
    }
  });

  it("replaces an old topic route while retaining search and hash", async () => {
    const resolved = createBootstrapPayload().topics[0]!;
    const oldTopicUuid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const resolve = vi.spyOn(topicResolution, "resolveMessengerTopic").mockResolvedValue(resolved);
    try {
      renderWorkspaceChatPageWithShellContexts(
        `/org/org-a/project/project-a/stream/old-stream/topic/${oldTopicUuid}?view=compact#details`,
      );
      await waitFor(() =>
        expect(screen.getByTestId("workspace-location").textContent).toBe(
          `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}#details`,
        ),
      );
      expect(screen.getByTestId("workspace-location")).toHaveAttribute(
        "data-location-search",
        "?view=compact",
      );
      expect(screen.getByTestId("workspace-location")).toHaveAttribute(
        "data-navigation-type",
        "REPLACE",
      );
      expect(resolve).toHaveBeenCalledOnce();
    } finally {
      resolve.mockRestore();
    }
  });

  it("does not let a late topic-reference lookup undo a newer stream selection", async () => {
    const pending = createDeferred<MessengerTopic>();
    const resolve = vi
      .spyOn(topicResolution, "resolveMessengerTopic")
      .mockReturnValue(pending.promise);
    const selectedRoute = `/org/org-a/project/project-a/stream/${STREAM_UUID}`;
    try {
      renderWorkspaceChatPageWithShellContexts(`${selectedRoute}/topic/${TOPIC_UUID}`);
      await waitFor(() =>
        expect(captured.messageListProps?.onOpenWorkspaceReference).toEqual(expect.any(Function)),
      );
      act(() => {
        captured.messageListProps?.onOpenWorkspaceReference?.({
          kind: "topic",
          topicUuid: "old-topic",
        });
      });
      act(() => {
        captured.messageListProps?.onOpenWorkspaceReference?.({
          kind: "stream",
          streamUuid: STREAM_UUID,
        });
      });
      await act(async () => {
        pending.resolve(createBootstrapPayload().topics[0]!);
        await pending.promise;
      });
      expect(screen.getByTestId("workspace-location").textContent).toBe(selectedRoute);
      expect(resolve.mock.calls[0]?.[0].signal?.aborted).toBe(true);
    } finally {
      resolve.mockRestore();
    }
  });

  it.each(["stream", "topic"])(
    "starts a Jitsi call from the ordinary %s header",
    async (routeKind) => {
      const ownerKey = workspaceRuntimeOwnerKey(createSession());
      const bootstrap = createBootstrapPayload();
      useMessengerStore.getState().replaceBootstrapState(ownerKey, {
        ...bootstrap,
        topics: bootstrap.topics.map((topic) => ({ ...topic, isDefault: true })),
      });
      useWorkspaceJitsiSettingsStore
        .getState()
        .setWorkspaceMeetUrl(ownerKey, "https://meet.workspace.example.com");
      const topicPath = routeKind === "topic" ? `/topic/${TOPIC_UUID}` : "";
      renderWorkspaceChatPageWithShellContexts(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}${topicPath}`,
      );
      await waitFor(() =>
        expect(captured.channelHeaderProps?.onCallClick).toEqual(expect.any(Function)),
      );
      act(() => captured.channelHeaderProps?.onCallClick?.());
      await waitFor(() =>
        expect(captured.sendMessengerMessage).toHaveBeenCalledWith(
          expect.objectContaining({
            streamUuid: STREAM_UUID,
            topicUuid: TOPIC_UUID,
            includeStreamConversation: routeKind === "stream",
          }),
        ),
      );
      await waitFor(() => expect(useJitsiCallStore.getState().activeCall).not.toBeNull());
    },
  );

  it.each(["header", "sidebar"])(
    "starts the existing Jitsi flow from the encrypted %s and encrypts the invite",
    async (entry) => {
      const { owner, send } = seedEncryptedReplyComposer();
      const pending = createDeferred<{ status: "applied" }>();
      send.mockReturnValueOnce(pending.promise);
      useWorkspaceJitsiSettingsStore
        .getState()
        .setWorkspaceMeetUrl(owner, "https://meet.workspace.example.com");
      const view = renderWorkspaceChatPageWithShellContexts(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
      );
      await waitFor(() => expect(screen.getByRole("textbox")).toBeEnabled());
      const sidebarCall = useChatDmCallBridgeStore.getState().activeChatCall;
      expect(sidebarCall).toMatchObject({ ownerKey: owner, streamUuid: STREAM_UUID });
      act(() => {
        if (entry === "header") captured.channelHeaderProps?.onCallClick?.();
        else sidebarCall?.invoke();
        // Both surfaces share the same in-flight guard.
        sidebarCall?.invoke();
      });
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({
          text: expect.stringContaining("https://meet.workspace.example.com/workspace-"),
          topicUuid: TOPIC_UUID,
          includeStreamConversation: false,
        }),
      );
      expect(captured.sendMessengerMessage).not.toHaveBeenCalled();
      expect(useJitsiCallStore.getState().activeCall).toBeNull();
      await act(async () => {
        pending.resolve({ status: "applied" });
        await pending.promise;
      });
      await waitFor(() =>
        expect(useJitsiCallStore.getState().activeCall?.meetingUrl).toBe(
          send.mock.calls[0]?.[0].text,
        ),
      );
      view.unmount();
      expect(useChatDmCallBridgeStore.getState().activeChatCall).toBeNull();
      send.mockClear();
      act(() => sidebarCall?.invoke());
      expect(send).not.toHaveBeenCalled();
    },
  );

  it("blocks encrypted call invites without a local key", async () => {
    const { owner, send } = seedEncryptedReplyComposer("missing");
    useWorkspaceJitsiSettingsStore
      .getState()
      .setWorkspaceMeetUrl(owner, "https://meet.workspace.example.com");
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await waitFor(() =>
      expect(captured.channelHeaderProps?.onCallClick).toEqual(expect.any(Function)),
    );
    act(() => captured.channelHeaderProps?.onCallClick?.());
    expect(useChatDmCallBridgeStore.getState().activeChatCall).toBeNull();
    expect(send).not.toHaveBeenCalled();
    expect(captured.sendMessengerMessage).not.toHaveBeenCalled();
    expect(useJitsiCallStore.getState().activeCall).toBeNull();
    expect(screen.getByText(t("e2ee.cryptoUnavailable"))).toBeInTheDocument();
  });

  it("sends and opens a Workspace Jitsi call from the direct private header", async () => {
    const session = createSession();
    const ownerKey = workspaceRuntimeOwnerKey(session);
    useMessengerStore.getState().clear();
    useMessengerStore.getState().startBootstrap(ownerKey);
    useMessengerStore
      .getState()
      .replaceBootstrapState(ownerKey, createDirectPrivateBootstrapPayload());
    useWorkspaceJitsiSettingsStore
      .getState()
      .setWorkspaceMeetUrl(ownerKey, "https://meet.workspace.example.com/jitsi/");
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(123);

    try {
      renderWorkspaceChatPageWithShellContexts(
        `/org/org-a/project/project-a/stream/${DIRECT_STREAM_UUID}`,
      );

      await waitFor(() =>
        expect(captured.directHeaderProps?.onCallClick).toEqual(expect.any(Function)),
      );
      expect(captured.composerProps?.onCreateCallLink).toBeUndefined();
      expect(screen.queryByTestId("old-composer-section")).not.toBeInTheDocument();
      expect(screen.getByTestId("stream-topic-prompt")).toBeInTheDocument();
      expect(captured.messageListProps?.presentation).toEqual({
        serviceMessages: "account",
        topicDividers: true,
        topicLabels: true,
      });
      expect(captured.messageListProps?.resolveTopicLabel?.(DIRECT_TOPIC_UUID)).toBe("private");

      act(() => {
        captured.directHeaderProps?.onCallClick?.();
      });

      const expectedUrl = `https://meet.workspace.example.com/workspace-org-a-project-a-${DIRECT_STREAM_UUID}-${DIRECT_TOPIC_UUID}-123`;
      await waitFor(() =>
        expect(captured.sendMessengerMessage).toHaveBeenCalledWith(
          expect.objectContaining({
            streamUuid: DIRECT_STREAM_UUID,
            topicUuid: DIRECT_TOPIC_UUID,
            markdown: expectedUrl,
            includeStreamConversation: true,
          }),
        ),
      );
      await waitFor(() =>
        expect(useJitsiCallStore.getState().activeCall).toMatchObject({
          callKey: createJitsiCallKey({ meetingUrl: expectedUrl, ownerKey }),
          meetingUrl: expectedUrl,
          locationName: "Bob Reed",
          ownerKey,
          meetUrl: "https://meet.workspace.example.com",
          displayName: "Alice Stone",
          startedAtMs: 123,
        }),
      );
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("does not send a Workspace Jitsi call link when another call is active", async () => {
    const session = createSession();
    const ownerKey = workspaceRuntimeOwnerKey(session);
    useMessengerStore.getState().clear();
    useMessengerStore.getState().startBootstrap(ownerKey);
    useMessengerStore
      .getState()
      .replaceBootstrapState(ownerKey, createDirectPrivateBootstrapPayload());
    useWorkspaceJitsiSettingsStore
      .getState()
      .setWorkspaceMeetUrl(ownerKey, "https://meet.workspace.example.com/jitsi/");
    const existingResult = useJitsiCallStore.getState().requestOpenCall({
      meetingUrl: "https://meet.workspace.example.com/existing-room",
      locationName: "Existing call",
      ownerKey,
      meetUrl: "https://meet.workspace.example.com",
      displayName: "Alice Stone",
    });

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${DIRECT_STREAM_UUID}`,
    );

    await waitFor(() =>
      expect(captured.directHeaderProps?.onCallClick).toEqual(expect.any(Function)),
    );
    act(() => {
      captured.directHeaderProps?.onCallClick?.();
    });

    expect(captured.sendMessengerMessage).not.toHaveBeenCalled();
    expect(useJitsiCallStore.getState().activeCall).toBe(existingResult.activeCall);
  });

  it("does not send duplicate Workspace Jitsi call links while the first send is pending", async () => {
    const session = createSession();
    const ownerKey = workspaceRuntimeOwnerKey(session);
    useMessengerStore.getState().clear();
    useMessengerStore.getState().startBootstrap(ownerKey);
    useMessengerStore
      .getState()
      .replaceBootstrapState(ownerKey, createDirectPrivateBootstrapPayload());
    useWorkspaceJitsiSettingsStore
      .getState()
      .setWorkspaceMeetUrl(ownerKey, "https://meet.workspace.example.com/jitsi/");
    const sendRequest = createDeferred<{
      status: "applied";
      ownerKey: string;
      message: MessengerMessage | null;
    }>();
    captured.sendMessengerMessage.mockReturnValueOnce(sendRequest.promise);
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(456);

    try {
      renderWorkspaceChatPageWithShellContexts(
        `/org/org-a/project/project-a/stream/${DIRECT_STREAM_UUID}`,
      );

      await waitFor(() =>
        expect(captured.directHeaderProps?.onCallClick).toEqual(expect.any(Function)),
      );
      act(() => {
        captured.directHeaderProps?.onCallClick?.();
        captured.directHeaderProps?.onCallClick?.();
      });

      await waitFor(() => expect(captured.sendMessengerMessage).toHaveBeenCalledTimes(1));

      await act(async () => {
        sendRequest.resolve({
          status: "applied",
          ownerKey,
          message: createMessage(),
        });
        await sendRequest.promise;
        await Promise.resolve();
      });

      const expectedUrl = `https://meet.workspace.example.com/workspace-org-a-project-a-${DIRECT_STREAM_UUID}-${DIRECT_TOPIC_UUID}-456`;
      expect(useJitsiCallStore.getState().activeCall).toMatchObject({
        callKey: createJitsiCallKey({ meetingUrl: expectedUrl, ownerKey }),
        meetingUrl: expectedUrl,
      });
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("does not open a Workspace Jitsi call after unmounting without aborting the send", async () => {
    const session = createSession();
    const ownerKey = workspaceRuntimeOwnerKey(session);
    useMessengerStore.getState().clear();
    useMessengerStore.getState().startBootstrap(ownerKey);
    useMessengerStore
      .getState()
      .replaceBootstrapState(ownerKey, createDirectPrivateBootstrapPayload());
    useWorkspaceJitsiSettingsStore
      .getState()
      .setWorkspaceMeetUrl(ownerKey, "https://meet.workspace.example.com/jitsi/");
    const sendRequest = createDeferred<{
      status: "applied";
      ownerKey: string;
      message: MessengerMessage | null;
    }>();
    let sendSignal: AbortSignal | undefined;
    captured.sendMessengerMessage.mockImplementationOnce((request: { signal: AbortSignal }) => {
      sendSignal = request.signal;
      return sendRequest.promise;
    });

    const rendered = renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${DIRECT_STREAM_UUID}`,
    );

    await waitFor(() =>
      expect(captured.directHeaderProps?.onCallClick).toEqual(expect.any(Function)),
    );
    act(() => {
      captured.directHeaderProps?.onCallClick?.();
    });
    await waitFor(() => {
      expect(captured.sendMessengerMessage).toHaveBeenCalledTimes(1);
      expect(sendSignal).toBeInstanceOf(AbortSignal);
    });

    act(() => {
      rendered.unmount();
    });
    expect(sendSignal?.aborted).toBe(false);

    await act(async () => {
      sendRequest.resolve({
        status: "applied",
        ownerKey,
        message: createMessage(),
      });
      await sendRequest.promise;
      await Promise.resolve();
    });

    expect(useJitsiCallStore.getState().activeCall).toBeNull();
  });

  it("keeps an in-flight Workspace header call send active across a topic to stream route change", async () => {
    const session = createSession();
    const ownerKey = workspaceRuntimeOwnerKey(session);
    useMessengerStore.getState().clear();
    useMessengerStore.getState().startBootstrap(ownerKey);
    useMessengerStore
      .getState()
      .replaceBootstrapState(ownerKey, createDirectPrivateBootstrapPayload());
    useWorkspaceJitsiSettingsStore
      .getState()
      .setWorkspaceMeetUrl(ownerKey, "https://meet.workspace.example.com/jitsi/");
    const sendRequest = createDeferred<{
      status: "applied";
      ownerKey: string;
      message: MessengerMessage | null;
    }>();
    let sendSignal: AbortSignal | undefined;
    captured.sendMessengerMessage.mockImplementationOnce((request: { signal: AbortSignal }) => {
      sendSignal = request.signal;
      return sendRequest.promise;
    });

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${DIRECT_STREAM_UUID}/topic/${DIRECT_TOPIC_UUID}`,
    );
    await waitFor(() =>
      expect(captured.directHeaderProps?.onCallClick).toEqual(expect.any(Function)),
    );
    act(() => captured.directHeaderProps?.onCallClick?.());
    await waitFor(() => expect(sendSignal).toBeInstanceOf(AbortSignal));

    await act(async () => {
      await navigateTo?.(`/org/org-a/project/project-a/stream/${DIRECT_STREAM_UUID}`);
    });
    await waitFor(() =>
      expect(captured.messageListProps?.conversationId).toBe(`stream:${DIRECT_STREAM_UUID}`),
    );
    expect(sendSignal?.aborted).toBe(false);

    await act(async () => {
      sendRequest.resolve({ status: "applied", ownerKey, message: createMessage() });
      await sendRequest.promise;
      await Promise.resolve();
    });
    expect(useJitsiCallStore.getState().activeCall).toBeNull();
  });

  it("does not let an old header call completion open Jitsi or reset a new pending call after A to B to A navigation", async () => {
    const session = createSession();
    const ownerKey = workspaceRuntimeOwnerKey(session);
    useMessengerStore.getState().clear();
    useMessengerStore.getState().startBootstrap(ownerKey);
    useMessengerStore
      .getState()
      .replaceBootstrapState(ownerKey, createDirectPrivateBootstrapPayload());
    useWorkspaceJitsiSettingsStore
      .getState()
      .setWorkspaceMeetUrl(ownerKey, "https://meet.workspace.example.com/jitsi/");
    const oldSendRequest = createDeferred<{
      status: "applied";
      ownerKey: string;
      message: MessengerMessage | null;
    }>();
    const currentSendRequest = createDeferred<{
      status: "applied";
      ownerKey: string;
      message: MessengerMessage | null;
    }>();
    captured.sendMessengerMessage
      .mockReturnValueOnce(oldSendRequest.promise)
      .mockReturnValueOnce(currentSendRequest.promise);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${DIRECT_STREAM_UUID}/topic/${DIRECT_TOPIC_UUID}`,
    );
    await waitFor(() =>
      expect(captured.directHeaderProps?.onCallClick).toEqual(expect.any(Function)),
    );
    act(() => captured.directHeaderProps?.onCallClick?.());
    await waitFor(() => expect(captured.sendMessengerMessage).toHaveBeenCalledTimes(1));

    await act(async () => {
      await navigateTo?.(`/org/org-a/project/project-a/stream/${DIRECT_STREAM_UUID}`);
    });
    await waitFor(() =>
      expect(captured.messageListProps?.conversationId).toBe(`stream:${DIRECT_STREAM_UUID}`),
    );
    await act(async () => {
      await navigateTo?.(
        `/org/org-a/project/project-a/stream/${DIRECT_STREAM_UUID}/topic/${DIRECT_TOPIC_UUID}`,
      );
    });
    await waitFor(() =>
      expect(captured.messageListProps?.conversationId).toBe(
        `topic:${DIRECT_STREAM_UUID}:${DIRECT_TOPIC_UUID}`,
      ),
    );
    act(() => captured.directHeaderProps?.onCallClick?.());
    await waitFor(() => expect(captured.sendMessengerMessage).toHaveBeenCalledTimes(2));

    await act(async () => {
      oldSendRequest.resolve({ status: "applied", ownerKey, message: createMessage() });
      await oldSendRequest.promise;
      await Promise.resolve();
    });
    expect(useJitsiCallStore.getState().activeCall).toBeNull();

    act(() => captured.directHeaderProps?.onCallClick?.());
    expect(captured.sendMessengerMessage).toHaveBeenCalledTimes(2);

    await act(async () => {
      currentSendRequest.resolve({ status: "applied", ownerKey, message: createMessage() });
      await currentSendRequest.promise;
      await Promise.resolve();
    });
    expect(useJitsiCallStore.getState().activeCall).not.toBeNull();
  });

  it("aborts an in-flight Workspace header call when the runtime generation changes", async () => {
    const session = createSession();
    const ownerKey = workspaceRuntimeOwnerKey(session);
    useMessengerStore.getState().clear();
    useMessengerStore.getState().startBootstrap(ownerKey);
    useMessengerStore
      .getState()
      .replaceBootstrapState(ownerKey, createDirectPrivateBootstrapPayload());
    useWorkspaceJitsiSettingsStore
      .getState()
      .setWorkspaceMeetUrl(ownerKey, "https://meet.workspace.example.com/jitsi/");
    const sendRequest = createDeferred<{
      status: "applied";
      ownerKey: string;
      message: MessengerMessage | null;
    }>();
    let sendSignal: AbortSignal | undefined;
    captured.sendMessengerMessage.mockImplementationOnce((request: { signal: AbortSignal }) => {
      sendSignal = request.signal;
      return sendRequest.promise;
    });

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${DIRECT_STREAM_UUID}`,
    );
    await waitFor(() =>
      expect(captured.directHeaderProps?.onCallClick).toEqual(expect.any(Function)),
    );
    act(() => captured.directHeaderProps?.onCallClick?.());
    await waitFor(() => expect(sendSignal).toBeInstanceOf(AbortSignal));

    act(() => {
      const nextSession = {
        ...session,
        accessToken: "next-access-token",
        runtimeGeneration: 2,
      };
      useWorkspaceAuthStore.setState({
        sessions: [nextSession],
        currentAccountId: nextSession.accountId,
        runtimeGeneration: 2,
      });
    });
    await waitFor(() => expect(sendSignal?.aborted).toBe(true));
    expect(useJitsiCallStore.getState().activeCall).toBeNull();
    expect(screen.queryByText(t("message.sendFailed"))).not.toBeInTheDocument();

    await act(async () => {
      sendRequest.resolve({ status: "applied", ownerKey, message: createMessage() });
      await sendRequest.promise;
      await Promise.resolve();
    });
    expect(useJitsiCallStore.getState().activeCall).toBeNull();
    expect(screen.queryByText(t("message.sendFailed"))).not.toBeInTheDocument();
  });

  it("uses the predicted placement UUID until the HTTP message is indexed", async () => {
    const sendRequest = createDeferred<{
      status: "applied";
      ownerKey: string;
      message: MessengerMessage;
    }>();
    captured.sendMessengerMessage.mockReturnValueOnce(sendRequest.promise);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() => expect(captured.composerProps?.onSend).toEqual(expect.any(Function)));
    const onSend = captured.composerProps?.onSend;
    if (onSend == null) throw new Error("Workspace composer send handler is missing");
    let sendPromise: Promise<unknown> = Promise.resolve();
    act(() => {
      sendPromise = Promise.resolve(onSend("fast local text", ""));
    });

    await waitFor(() => {
      expect(captured.messageListProps?.outgoingMessages?.[0]).toEqual(
        expect.objectContaining({
          markdown: "fast local text",
          status: "sending",
        }),
      );
    });
    const outgoing = captured.messageListProps?.outgoingMessages?.[0];
    const capturedRequest = captured.sendMessengerMessage.mock.calls[0]?.[0] as
      TestSendMessengerMessageRequest | undefined;
    if (outgoing == null || capturedRequest == null) {
      throw new Error("Expected an outgoing message and its send request");
    }
    const { canonicalMessageUuid, ownerKey: outgoingOwnerKey } = getTestOutgoingEntry(
      outgoing.placementUuid,
    );
    expect(canonicalMessageUuid).toBe(capturedRequest.canonicalMessageUuid);
    expect(outgoing.placementUuid).toBe(
      createMessengerPlacementUuid(TOPIC_UUID, canonicalMessageUuid),
    );
    expect(screen.getByText("fast local text:sending")).toHaveAttribute(
      "data-outgoing-message-id",
      outgoing.placementUuid,
    );

    const serverMessage = createSentMessage(capturedRequest);
    expect(serverMessage.uuid).toBe(outgoing.placementUuid);

    await act(async () => {
      receiveMockSendReceipt(outgoingOwnerKey, serverMessage);
      sendRequest.resolve({
        status: "applied",
        ownerKey: useWorkspaceMessageStore.getState().ownerKey ?? "",
        message: serverMessage,
      });
      await sendPromise;
    });

    await waitFor(() => expect(captured.messageListProps?.outgoingMessages).toEqual([]));
    expect(
      captured.messageListProps?.messages.some(
        (message) => message.uuid === outgoing.placementUuid,
      ),
    ).toBe(true);
  });

  it("treats an applied send result as delivered after its local rows are gone", async () => {
    const ownerKey = workspaceRuntimeOwnerKey(createSession());
    const sendRequest = createDeferred<{
      status: "applied";
      ownerKey: string;
      message: MessengerMessage;
    }>();
    captured.sendMessengerMessage.mockReturnValueOnce(sendRequest.promise);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() => expect(captured.composerProps?.onSend).toEqual(expect.any(Function)));
    const onSend = captured.composerProps?.onSend;
    if (onSend == null) throw new Error("Workspace composer send handler is missing");
    let sendPromise: Promise<unknown> = Promise.resolve();
    act(() => {
      sendPromise = Promise.resolve(onSend("already committed", ""));
    });

    await waitFor(() => expect(captured.messageListProps?.outgoingMessages).toHaveLength(1));
    const outgoing = captured.messageListProps?.outgoingMessages?.[0];
    const request = captured.sendMessengerMessage.mock.calls[0]?.[0] as
      TestSendMessengerMessageRequest | undefined;
    if (outgoing == null || request == null) {
      throw new Error("Expected an outgoing message and its send request");
    }

    act(() => {
      useMessengerOutboxStore.getState().removeOutgoingMessage(outgoing.placementUuid);
    });
    expect(
      useWorkspaceMessageStore.getState().messagesById[outgoing.placementUuid],
    ).toBeUndefined();

    await act(async () => {
      sendRequest.resolve({
        status: "applied",
        ownerKey,
        message: createSentMessage(request),
      });
      await sendPromise;
    });

    await expect(sendPromise).resolves.toBeUndefined();
    expect(
      useMessengerOutboxStore.getState().outgoingMessagesByPlacementUuid[outgoing.placementUuid],
    ).toBeUndefined();
  });

  it("keeps an in-flight send active when navigating to another chat", async () => {
    const ownerKey = workspaceRuntimeOwnerKey(createSession());
    const sendRequest = createDeferred<{
      status: "applied";
      ownerKey: string;
      message: MessengerMessage;
    }>();
    let sendSignal: AbortSignal | undefined;
    captured.sendMessengerMessage.mockImplementationOnce(
      (request: TestSendMessengerMessageRequest & { signal: AbortSignal }) => {
        sendSignal = request.signal;
        return sendRequest.promise;
      },
    );

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await waitFor(() => expect(captured.composerProps?.onSend).toEqual(expect.any(Function)));
    const onSend = captured.composerProps?.onSend;
    if (onSend == null) throw new Error("Workspace composer send handler is missing");
    let sendPromise: Promise<unknown> = Promise.resolve();
    act(() => {
      sendPromise = Promise.resolve(onSend("survives route change", ""));
    });
    await waitFor(() => expect(sendSignal).toBeInstanceOf(AbortSignal));

    await act(async () => {
      await navigateTo?.(`/org/org-a/project/project-a/stream/${STREAM_UUID}`);
    });
    await waitFor(() =>
      expect(captured.messageListProps?.conversationId).toBe(`stream:${STREAM_UUID}`),
    );
    expect(sendSignal?.aborted).toBe(false);

    const sentMessage = applyLastRequestedSentMessage();
    await act(async () => {
      sendRequest.resolve({ status: "applied", ownerKey, message: sentMessage });
      await sendPromise;
    });
  });

  it("keeps the ordinary draft when a sticker send completes after navigation", async () => {
    const ownerKey = workspaceRuntimeOwnerKey(createSession());
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    useWorkspaceComposerDraftStore.getState().setDraft(ownerKey, conversationId, {
      text: "Keep this draft",
      replySession: { tabs: [], activeTabId: null },
    });
    const request = createDeferred<{
      status: "applied";
      ownerKey: string;
      message: MessengerMessage;
    }>();
    captured.sendMessengerMessage.mockReturnValueOnce(request.promise);
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await waitFor(() =>
      expect(captured.composerProps?.onSendSticker).toEqual(expect.any(Function)),
    );
    const send = captured.composerProps?.onSendSticker;
    if (send == null) throw new Error("Missing sticker send handler");
    const markdown = "![sticker](urn:sticker:11111111-1111-4111-8111-111111111111)";
    let sending: Promise<void> = Promise.resolve();
    act(() => {
      sending = Promise.resolve(send(markdown));
    });
    await waitFor(() => expect(captured.sendMessengerMessage).toHaveBeenCalledTimes(1));
    await act(async () => {
      await navigateTo?.(`/org/org-a/project/project-a/stream/${STREAM_UUID}`);
    });
    await act(async () => {
      request.resolve({ status: "applied", ownerKey, message: applyLastRequestedSentMessage() });
      await sending;
    });
    expect(
      selectWorkspaceComposerDraft(
        useWorkspaceComposerDraftStore.getState(),
        ownerKey,
        conversationId,
      )?.content.text,
    ).toBe("Keep this draft");
    expect(captured.deleteWorkspaceComposerDraftFromServer).not.toHaveBeenCalled();
  });

  it("aborts a sticker send after runtime credentials change without deleting the draft", async () => {
    const session = createSession();
    const ownerKey = workspaceRuntimeOwnerKey(session);
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    useWorkspaceComposerDraftStore.getState().setDraft(ownerKey, conversationId, {
      text: "Keep this draft",
      replySession: { tabs: [], activeTabId: null },
    });
    const request = createDeferred<{
      status: "applied";
      ownerKey: string;
      message: MessengerMessage;
    }>();
    let signal: AbortSignal | undefined;
    captured.sendMessengerMessage.mockImplementationOnce(
      (options: TestSendMessengerMessageRequest & { signal: AbortSignal }) => {
        signal = options.signal;
        return request.promise;
      },
    );
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await waitFor(() =>
      expect(captured.composerProps?.onSendSticker).toEqual(expect.any(Function)),
    );
    const send = captured.composerProps?.onSendSticker;
    if (send == null) throw new Error("Missing sticker send handler");
    act(() => {
      void send("![sticker](urn:sticker:11111111-1111-4111-8111-111111111111)");
    });
    await waitFor(() => expect(signal).toBeInstanceOf(AbortSignal));
    act(() =>
      useWorkspaceAuthStore
        .getState()
        .updateTokens(session.accountId, { accessToken: "next-access-token" }),
    );
    await waitFor(() => expect(signal?.aborted).toBe(true));
    expect(
      selectWorkspaceComposerDraft(
        useWorkspaceComposerDraftStore.getState(),
        ownerKey,
        conversationId,
      )?.content.text,
    ).toBe("Keep this draft");
    expect(captured.deleteWorkspaceComposerDraftFromServer).not.toHaveBeenCalled();
  });

  it("does not offer sticker sending in an encrypted chat without its key", async () => {
    const { send } = seedEncryptedReplyComposer("missing");
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByText(t("e2ee.lockedDescription"));
    expect(screen.queryByRole("button", { name: /emoji/i })).not.toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
    expect(captured.sendMessengerMessage).not.toHaveBeenCalled();
  });

  it("stores a localized outbox error when credentials refresh during send", async () => {
    const session = createSession();
    const sendRequest = createDeferred<{
      status: "applied";
      ownerKey: string;
      message: MessengerMessage;
    }>();
    let sendSignal: AbortSignal | undefined;
    captured.sendMessengerMessage.mockImplementationOnce(
      (request: TestSendMessengerMessageRequest & { signal: AbortSignal }) => {
        sendSignal = request.signal;
        return sendRequest.promise;
      },
    );

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await waitFor(() => expect(captured.composerProps?.onSend).toEqual(expect.any(Function)));
    const onSend = captured.composerProps?.onSend;
    if (onSend == null) throw new Error("Workspace composer send handler is missing");

    let sendPromise: Promise<unknown> = Promise.resolve();
    act(() => {
      sendPromise = Promise.resolve(onSend("runtime changes", "")).catch((error) => error);
    });
    await waitFor(() => expect(sendSignal).toBeInstanceOf(AbortSignal));
    const outgoing = Object.values(
      useMessengerOutboxStore.getState().outgoingMessagesByPlacementUuid,
    )[0];
    if (outgoing == null) throw new Error("Expected an outgoing message");

    act(() => {
      useWorkspaceAuthStore.getState().updateTokens(session.accountId, {
        accessToken: "next-access-token",
      });
    });

    await waitFor(() => expect(sendSignal?.aborted).toBe(true));
    await waitFor(() =>
      expect(
        useMessengerOutboxStore.getState().outgoingMessagesByPlacementUuid[outgoing.placementUuid],
      ).toEqual(
        expect.objectContaining({
          status: "failed",
          error: t("message.sendFailed"),
        }),
      ),
    );
    await expect(sendPromise).resolves.toEqual(
      expect.objectContaining({ message: t("message.sendFailed") }),
    );
  });

  it("applies a delayed accepted POST to A while the selected store belongs to B", async () => {
    const auth = useWorkspaceAuthStore.getState();
    const ownerA = auth.getCurrentRuntimeContext()!;
    const ownerKeyA = workspaceRuntimeOwnerKey(ownerA);
    const actual = await vi.importActual<
      typeof import("../../model/messages/messenger-message-actions.lib")
    >("../../model/messages/messenger-message-actions.lib");
    const response = createDeferred<void>();
    const post = vi.fn();
    type PlainRequest = Extract<
      Parameters<typeof actual.sendMessengerMessage>[0],
      { markdown: string }
    >;
    captured.sendMessengerMessage.mockImplementationOnce((request: PlainRequest) =>
      actual.sendMessengerMessage({
        ...request,
        client: {
          createMessage: () => {
            post();
            return response.promise.then(() => toMarkdownMessageDto(createSentMessage(request)));
          },
        },
      }),
    );
    const confirm = vi.fn();
    const outgoing = useMessengerOutboxStore.getState().enqueueOutgoingMessage(
      {
        ownerKey: ownerKeyA,
        conversationId: `topic:${STREAM_UUID}:${TOPIC_UUID}`,
        projectId: ownerA.projectId,
        streamUuid: STREAM_UUID,
        topicUuid: TOPIC_UUID,
        authorUuid: ownerA.userUuid,
        markdown: "Accepted by A",
        status: "sending",
        includeStreamConversation: false,
      },
      confirm,
    );
    const delivery = deliverMessengerOutgoingMessage(ownerA, outgoing.placementUuid);
    await waitFor(() => expect(post).toHaveBeenCalledOnce());

    auth.setSession({ ...createSession(), accountId: "account-b", instanceId: "instance-b" });
    response.resolve();
    await expect(delivery).resolves.toBe(true);

    expect(
      getWorkspaceMessageStoreForOwner(ownerKeyA)?.getState().messagesById[outgoing.placementUuid],
    ).toMatchObject({ payload: { kind: "markdown", content: "Accepted by A" } });
    expect(
      useWorkspaceMessageStore.getState().messagesById[outgoing.placementUuid],
    ).toBeUndefined();
    expect(
      useMessengerOutboxStore.getState().outgoingMessagesByPlacementUuid[outgoing.placementUuid],
    ).toBeUndefined();
    expect(confirm).toHaveBeenCalledOnce();
  });

  it("keeps an in-flight edit active when navigating to another chat", async () => {
    const ownMessage = {
      ...createMessage(),
      authorUuid: USER_UUID,
      userUuid: USER_UUID,
      isOwn: true,
    };
    replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [ownMessage]);
    const editRequest = createDeferred<{
      status: "applied";
      ownerKey: string;
      message: MessengerMessage;
    }>();
    let editSignal: AbortSignal | undefined;
    captured.editMessengerMessage.mockImplementationOnce((request: { signal: AbortSignal }) => {
      editSignal = request.signal;
      return editRequest.promise;
    });

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");
    act(() => captured.messageListProps?.onEditMessage?.(MESSAGE_UUID));
    await waitFor(() => expect(captured.composerProps?.editSession).not.toBeNull());
    const onSubmitEdit = captured.composerProps?.onSubmitEdit;
    if (onSubmitEdit == null) throw new Error("Workspace edit submit handler is missing");
    let editPromise: Promise<unknown> = Promise.resolve();
    act(() => {
      editPromise = Promise.resolve(onSubmitEdit(1, "Edited after navigation"));
    });
    await waitFor(() => expect(editSignal).toBeInstanceOf(AbortSignal));

    await act(async () => {
      await navigateTo?.(`/org/org-a/project/project-a/stream/${STREAM_UUID}`);
    });
    await waitFor(() =>
      expect(captured.messageListProps?.conversationId).toBe(`stream:${STREAM_UUID}`),
    );
    expect(editSignal?.aborted).toBe(false);

    await act(async () => {
      editRequest.resolve({
        status: "applied",
        ownerKey: workspaceRuntimeOwnerKey(createSession()),
        message: {
          ...ownMessage,
          payload: { kind: "markdown", content: "Edited after navigation" },
        },
      });
      await editPromise;
    });
  });

  it("keeps an in-flight delete active when navigating to another chat", async () => {
    const ownMessage = {
      ...createMessage(),
      authorUuid: USER_UUID,
      userUuid: USER_UUID,
      isOwn: true,
    };
    replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [ownMessage]);
    const deleteRequest = createDeferred<{
      status: "applied";
      ownerKey: string;
      message: null;
    }>();
    let deleteSignal: AbortSignal | undefined;
    captured.deleteMessengerMessage.mockImplementationOnce((request: { signal: AbortSignal }) => {
      deleteSignal = request.signal;
      return deleteRequest.promise;
    });

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await waitFor(() =>
      expect(captured.messageListProps?.onRequestDeleteMessage).toEqual(expect.any(Function)),
    );
    act(() => captured.messageListProps?.onRequestDeleteMessage?.(MESSAGE_UUID));
    const deleteDialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(deleteDialog).getByRole("button", { name: t("message.delete") }));
    await waitFor(() => expect(deleteSignal).toBeInstanceOf(AbortSignal));

    await act(async () => {
      await navigateTo?.(`/org/org-a/project/project-a/stream/${STREAM_UUID}`);
    });
    await waitFor(() =>
      expect(captured.messageListProps?.conversationId).toBe(`stream:${STREAM_UUID}`),
    );
    expect(deleteSignal?.aborted).toBe(false);

    await act(async () => {
      deleteRequest.resolve({
        status: "applied",
        ownerKey: workspaceRuntimeOwnerKey(createSession()),
        message: null,
      });
      await deleteRequest.promise;
    });
  });

  it("keeps an in-flight reaction active when navigating to another chat", async () => {
    const reactionRequest = createDeferred<{
      status: "applied";
      ownerKey: string;
      message: MessengerMessage;
    }>();
    let reactionSignal: AbortSignal | undefined;
    captured.toggleMessengerMessageReaction.mockImplementationOnce(
      (request: { signal: AbortSignal }) => {
        reactionSignal = request.signal;
        return reactionRequest.promise;
      },
    );

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await waitFor(() =>
      expect(captured.messageListProps?.onToggleMessageReaction).toEqual(expect.any(Function)),
    );
    act(() => {
      void captured.messageListProps?.onToggleMessageReaction?.(MESSAGE_UUID, "thumbsup");
    });
    await waitFor(() => expect(reactionSignal).toBeInstanceOf(AbortSignal));

    await act(async () => {
      await navigateTo?.(`/org/org-a/project/project-a/stream/${STREAM_UUID}`);
    });
    await waitFor(() =>
      expect(captured.messageListProps?.conversationId).toBe(`stream:${STREAM_UUID}`),
    );
    expect(reactionSignal?.aborted).toBe(false);

    await act(async () => {
      reactionRequest.resolve({
        status: "applied",
        ownerKey: workspaceRuntimeOwnerKey(createSession()),
        message: createMessage(),
      });
      await reactionRequest.promise;
    });
  });

  it("does not let an old edit completion close a new edit session after A to B to A navigation", async () => {
    const ownMessage = {
      ...createMessage(),
      authorUuid: USER_UUID,
      userUuid: USER_UUID,
      isOwn: true,
    };
    replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [ownMessage]);
    const oldEditRequest = createDeferred<{
      status: "applied";
      ownerKey: string;
      message: MessengerMessage;
    }>();
    captured.editMessengerMessage.mockReturnValueOnce(oldEditRequest.promise);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");
    act(() => captured.messageListProps?.onEditMessage?.(MESSAGE_UUID));
    await waitFor(() => expect(captured.composerProps?.editSession).not.toBeNull());
    const submitOldEdit = captured.composerProps?.onSubmitEdit;
    if (submitOldEdit == null) throw new Error("Workspace edit submit handler is missing");
    let oldEditPromise: Promise<unknown> = Promise.resolve();
    act(() => {
      oldEditPromise = Promise.resolve(submitOldEdit(1, "Old edit"));
    });
    await waitFor(() => expect(captured.editMessengerMessage).toHaveBeenCalledOnce());

    await act(async () => {
      await navigateTo?.(`/org/org-a/project/project-a/stream/${STREAM_UUID}`);
    });
    await waitFor(() =>
      expect(captured.messageListProps?.conversationId).toBe(`stream:${STREAM_UUID}`),
    );
    await act(async () => {
      await navigateTo?.(`/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`);
    });
    await waitFor(() =>
      expect(captured.messageListProps?.conversationId).toBe(`topic:${STREAM_UUID}:${TOPIC_UUID}`),
    );
    act(() => captured.messageListProps?.onEditMessage?.(MESSAGE_UUID));
    await waitFor(() => expect(captured.composerProps?.editSession).not.toBeNull());

    await act(async () => {
      oldEditRequest.resolve({
        status: "applied",
        ownerKey: workspaceRuntimeOwnerKey(createSession()),
        message: { ...ownMessage, payload: { kind: "markdown", content: "Old edit" } },
      });
      await oldEditPromise;
    });

    expect(captured.composerProps?.editSession).not.toBeNull();
  });

  it("does not surface old delete or reaction errors after A to B to A navigation", async () => {
    const ownMessage = {
      ...createMessage(),
      authorUuid: USER_UUID,
      userUuid: USER_UUID,
      isOwn: true,
    };
    replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [ownMessage]);
    const deleteRequest = createDeferred<never>();
    const reactionRequest = createDeferred<never>();
    captured.deleteMessengerMessage.mockReturnValueOnce(deleteRequest.promise);
    captured.toggleMessengerMessageReaction.mockReturnValueOnce(reactionRequest.promise);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await waitFor(() =>
      expect(captured.messageListProps?.onRequestDeleteMessage).toEqual(expect.any(Function)),
    );
    act(() => captured.messageListProps?.onRequestDeleteMessage?.(MESSAGE_UUID));
    const deleteDialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(deleteDialog).getByRole("button", { name: t("message.delete") }));
    act(() => {
      void captured.messageListProps?.onToggleMessageReaction?.(MESSAGE_UUID, "thumbsup");
    });
    await waitFor(() => {
      expect(captured.deleteMessengerMessage).toHaveBeenCalledOnce();
      expect(captured.toggleMessengerMessageReaction).toHaveBeenCalledOnce();
    });

    await act(async () => {
      await navigateTo?.(`/org/org-a/project/project-a/stream/${STREAM_UUID}`);
    });
    await waitFor(() =>
      expect(captured.messageListProps?.conversationId).toBe(`stream:${STREAM_UUID}`),
    );
    await act(async () => {
      await navigateTo?.(`/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`);
    });
    await waitFor(() =>
      expect(captured.messageListProps?.conversationId).toBe(`topic:${STREAM_UUID}:${TOPIC_UUID}`),
    );

    await act(async () => {
      deleteRequest.reject(new Error("late delete failure"));
      reactionRequest.reject(new Error("late reaction failure"));
      await Promise.all([
        deleteRequest.promise.catch(() => undefined),
        reactionRequest.promise.catch(() => undefined),
      ]);
      await Promise.resolve();
    });

    expect(screen.queryByText("late delete failure")).not.toBeInTheDocument();
    expect(screen.queryByText("late reaction failure")).not.toBeInTheDocument();
  });

  it.each(["realtime", "history", "realtime then deletion", "dismissal"] as const)(
    "reconciles a lost POST response after %s",
    async (source) => {
      const sendRequest = createDeferred<never>();
      let capturedRequest: TestSendMessengerMessageRequest | null = null;
      captured.sendMessengerMessage.mockImplementationOnce(
        (request: TestSendMessengerMessageRequest) => {
          capturedRequest = request;
          return sendRequest.promise;
        },
      );

      renderWorkspaceChatPageWithShellContexts(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
      );

      await waitFor(() => expect(captured.composerProps?.onSend).toEqual(expect.any(Function)));
      const onSend = captured.composerProps?.onSend;
      if (onSend == null) throw new Error("Workspace composer send handler is missing");
      let sendPromise: Promise<unknown> = Promise.resolve();
      act(() => {
        sendPromise = Promise.resolve(onSend("confirmed by the server", ""));
      });

      await waitFor(() => expect(capturedRequest).not.toBeNull());
      const request = capturedRequest;
      if (request == null) throw new Error("Expected a send request");
      const outgoing = captured.messageListProps?.outgoingMessages?.[0];
      if (outgoing == null) throw new Error("Expected an outgoing message");

      const { ownerKey: outgoingOwnerKey, conversationId: outgoingConversationId } =
        getTestOutgoingEntry(outgoing.placementUuid);
      const message = toMarkdownMessageDto(createSentMessage(request));
      const owner = useWorkspaceAuthStore.getState().getCurrentRuntimeContext();
      if (owner == null) throw new Error("Expected the active runtime");
      const context = {
        owner,
        ownerKey: outgoingOwnerKey,
        surface: "active",
        source: "websocket",
      } as const;
      const applier = createMessengerRealtimeApplier({ requireOwnerCatalog: false, cache: {} });
      await act(async () => {
        if (source === "dismissal") {
          useMessengerOutboxStore.getState().removeOutgoingMessage(outgoing.placementUuid);
        } else if (source === "history") {
          const { loadMessengerConversationMessages } = await vi.importActual<typeof messageLoader>(
            "~/applications/messenger/model/messages/history/messenger-messages-loader.lib",
          );
          const emptyReactionSync = () =>
            Promise.resolve({
              status: "applied" as const,
              ownerKey: outgoingOwnerKey,
              reactions: 0,
              messageUuids: [],
            });
          await expect(
            loadMessengerConversationMessages({
              runtimeContext: owner,
              conversationId: outgoingConversationId,
              client: {
                getMessagesPage: () =>
                  Promise.resolve({ items: [message], nextPageMarker: null, pageLimit: 50 }),
              },
              cache: {
                readReadBoundaries: () => Promise.resolve([]),
                readConversationMessageWindow: () =>
                  Promise.resolve({ messages: [], nextPageMarker: null, hasMore: false }),
                writeConversationMessagePage: vi.fn(),
              },
              ownReactionSync: {
                hydrateFromCache: emptyReactionSync,
                syncOwner: emptyReactionSync,
              },
            }),
          ).resolves.toMatchObject({ status: "applied" });
        } else {
          await applier.applyEvent(
            { type: "message", kind: "message.created", epoch_version: 1, message },
            context,
          );
        }
      });

      await waitFor(() => expect(captured.messageListProps?.outgoingMessages).toEqual([]));
      expect(
        captured.messageListProps?.messages.filter(
          (message) => message.uuid === outgoing.placementUuid,
        ),
      ).toHaveLength(source === "dismissal" ? 0 : 1);
      if (source === "realtime then deletion") {
        await act(async () => {
          await applier.applyEvent(
            {
              type: "message",
              kind: "message.deleted",
              epoch_version: 2,
              message: { uuid: message.uuid, stream_uuid: STREAM_UUID, topic_uuid: TOPIC_UUID },
            },
            context,
          );
        });
        expect(useWorkspaceMessageStore.getState().messagesById[message.uuid]).toBeUndefined();
      }

      await act(async () => {
        const result =
          source === "dismissal"
            ? expect(sendPromise).rejects.toThrow()
            : expect(sendPromise).resolves.toBeUndefined();
        sendRequest.reject(new TypeError("network response lost"));
        await result;
      });
      expect(
        useMessengerOutboxStore.getState().outgoingMessagesByPlacementUuid[outgoing.placementUuid],
      ).toBeUndefined();
    },
  );

  it("does not resend after realtime confirms the operation while the crypto session opens", async () => {
    const owner = useWorkspaceAuthStore.getState().getCurrentRuntimeContext();
    if (owner == null) throw new Error("Expected the active runtime");
    const ownerKey = workspaceRuntimeOwnerKey(owner);
    const keyUuid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab";
    const outgoing = useMessengerOutboxStore.getState().enqueueOutgoingMessage({
      ownerKey,
      conversationId: `topic:${STREAM_UUID}:${TOPIC_UUID}`,
      projectId: owner.projectId,
      streamUuid: STREAM_UUID,
      topicUuid: TOPIC_UUID,
      authorUuid: owner.userUuid,
      markdown: "Ready to retry",
      status: "sending",
      includeStreamConversation: false,
      encryption: {
        keyUuid,
        deviceId: "mock-device",
        payload: { kind: "e2ee", keyUuid, content: { bytes: new Uint8Array([1, 2, 3]) } },
      },
    });
    useMessengerOutboxStore.getState().markOutgoingMessageFailed(outgoing.placementUuid, "retry");
    const session = { load: vi.fn(), ingest: vi.fn(), send: vi.fn(), dispose: vi.fn() };
    const opening = createDeferred<typeof session>();
    captured.openRealChatSession.mockReturnValueOnce(opening.promise);
    const delivery = deliverMessengerOutgoingMessage(owner, outgoing.placementUuid);
    try {
      await waitFor(() => expect(captured.openRealChatSession).toHaveBeenCalledOnce());
      const message = toMarkdownMessageDto(createSentMessage(outgoing));
      await createMessengerRealtimeApplier({ requireOwnerCatalog: false, cache: {} }).applyEvent(
        {
          type: "message",
          kind: "message.created",
          epoch_version: 1,
          message: { ...message, payload: { kind: "e2ee", key_uuid: keyUuid, content: "AQID" } },
        },
        { owner, ownerKey, surface: "active", source: "websocket" },
      );
    } finally {
      opening.resolve(session);
    }
    await expect(delivery).resolves.toBe(true);
    expect(session.send).not.toHaveBeenCalled();
  });

  it("does not settle an old-owner outgoing message from the active owner store", async () => {
    const sendRequest = createDeferred<never>();
    let capturedRequest: TestSendMessengerMessageRequest | null = null;
    captured.sendMessengerMessage.mockImplementationOnce(
      (request: TestSendMessengerMessageRequest) => {
        capturedRequest = request;
        return sendRequest.promise;
      },
    );

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() => expect(captured.composerProps?.onSend).toEqual(expect.any(Function)));
    const onSend = captured.composerProps?.onSend;
    if (onSend == null) throw new Error("Workspace composer send handler is missing");
    const sendPromise = Promise.resolve(onSend("old owner", ""));
    await waitFor(() => expect(capturedRequest).not.toBeNull());
    const request = capturedRequest;
    if (request == null) throw new Error("Expected a send request");
    const outgoing = captured.messageListProps?.outgoingMessages?.[0];
    if (outgoing == null) throw new Error("Expected an outgoing message");

    const { ownerKey: outgoingOwnerKey } = getTestOutgoingEntry(outgoing.placementUuid);
    act(() => {
      useWorkspaceMessageStore.getState().setOwner("other-owner", false);
      useWorkspaceMessageStore.getState().applyLiveCreatedMessage(createSentMessage(request));
    });

    await act(async () => {
      sendRequest.reject(new Error("old request failed"));
      await expect(sendPromise).rejects.toThrow();
    });
    expect(
      useMessengerOutboxStore.getState().outgoingMessagesByPlacementUuid[outgoing.placementUuid],
    ).toEqual(expect.objectContaining({ status: "failed", ownerKey: outgoingOwnerKey }));
  });

  it("uploads composer files immediately and appends logical markdown refs on send", async () => {
    const sendRequest = createDeferred<{
      status: "applied";
      ownerKey: string;
      message: MessengerMessage;
    }>();
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0x00, 0x00, 0x00]);
    const pdfFile = new File(["pdf"], 'report<>:"q1?.pdf', { type: "application/pdf" });
    const imageFile = new File([pngBytes], "screen.png", { type: "image/png" });
    captured.uploadWorkspaceFileWithProgress
      .mockResolvedValueOnce({
        uuid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        name: "report.pdf",
        content_type: "application/pdf",
        size_bytes: 3,
      })
      .mockResolvedValueOnce({
        uuid: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        name: "screen.png",
        content_type: "image/png",
        size_bytes: 8,
      });
    captured.sendMessengerMessage.mockReturnValueOnce(sendRequest.promise);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() =>
      expect(captured.composerProps?.onAddAttachments).toEqual(expect.any(Function)),
    );
    act(() => captured.composerProps?.onAddAttachments?.([pdfFile, imageFile]));
    await waitFor(() => expect(captured.composerProps?.attachmentsBlockSend).toBe(false));
    let sendPromise: Promise<unknown> | undefined;
    act(() => {
      sendPromise = Promise.resolve(captured.composerProps?.onSend("  hello  ", ""));
    });

    await waitFor(() => expect(captured.uploadWorkspaceFileWithProgress).toHaveBeenCalledTimes(2));
    expect(captured.uploadWorkspaceFileWithProgress).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        accessToken: "access-token",
        devTargetOrigin: "https://org-a.example.com",
        projectId: "project-a",
        signal: expect.any(AbortSignal),
      }),
      expect.objectContaining({
        file: pdfFile,
        streamUuid: STREAM_UUID,
        name: pdfFile.name,
        onProgress: expect.any(Function),
      }),
    );
    expect(captured.uploadWorkspaceFileWithProgress).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        signal: expect.any(AbortSignal),
      }),
      expect.objectContaining({
        file: imageFile,
        streamUuid: STREAM_UUID,
        name: imageFile.name,
        onProgress: expect.any(Function),
      }),
    );
    await waitFor(() =>
      expect(captured.sendMessengerMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          streamUuid: STREAM_UUID,
          topicUuid: TOPIC_UUID,
          markdown:
            "[report____q1_.pdf](urn:file:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa?name=report____q1_.pdf&content_type=application%2Fpdf&size=3)\n![screen.png](urn:image:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb?name=screen.png&content_type=image%2Fpng&size=8)\nhello",
        }),
      ),
    );
    expect(captured.sendMessengerMessage.mock.calls[0]?.[0].markdown).not.toContain("/files/");
    expect(captured.sendMessengerMessage.mock.calls[0]?.[0].markdown).not.toContain(
      "/user_uploads",
    );
    await waitFor(() => {
      const outgoing = captured.messageListProps?.outgoingMessages?.[0];
      expect(outgoing).toEqual(
        expect.objectContaining({
          markdown:
            "[report____q1_.pdf](urn:file:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa?name=report____q1_.pdf&content_type=application%2Fpdf&size=3)\n![screen.png](urn:image:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb?name=screen.png&content_type=image%2Fpng&size=8)\nhello",
          status: "sending",
        }),
      );
      expect(outgoing == null ? false : "files" in outgoing).toBe(false);
      expect(captured.composerProps?.attachments).toEqual([]);
    });

    await act(async () => {
      const message = applyLastRequestedSentMessage();
      sendRequest.resolve({
        status: "applied",
        ownerKey: useWorkspaceMessageStore.getState().ownerKey ?? "",
        message,
      });
      await sendPromise;
    });
    await waitFor(() => expect(captured.composerProps?.uploadProgress).toBeNull());
  });

  it("keeps the controlled image thumbnail ready until send and revokes it after transfer", async () => {
    const createObjectUrl = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValueOnce("blob:workspace-draft")
      .mockReturnValue("blob:workspace-dimensions");
    const revokeObjectUrl = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const imageFile = new File(
      [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
      "screen.png",
      { type: "image/png" },
    );
    captured.uploadWorkspaceFileWithProgress.mockResolvedValueOnce({
      uuid: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      name: "screen.png",
      content_type: "image/png",
      size_bytes: 8,
    });

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await waitFor(() =>
      expect(captured.composerProps?.onAddAttachments).toEqual(expect.any(Function)),
    );

    act(() => captured.composerProps?.onAddAttachments?.([imageFile]));
    await waitFor(() => expect(captured.composerProps?.attachments?.[0]?.status).toBe("ready"));
    expect(captured.composerProps?.attachments?.[0]).toEqual(
      expect.objectContaining({ previewUrl: "blob:workspace-draft" }),
    );
    expect(createObjectUrl).toHaveBeenCalledTimes(2);
    expect(revokeObjectUrl).toHaveBeenCalledWith("blob:workspace-dimensions");
    expect(revokeObjectUrl).not.toHaveBeenCalledWith("blob:workspace-draft");

    await act(async () => {
      await captured.composerProps?.onSend("with image", "");
    });

    expect(captured.composerProps?.attachments).toEqual([]);
    expect(revokeObjectUrl).toHaveBeenCalledWith("blob:workspace-draft");

    createObjectUrl.mockRestore();
    revokeObjectUrl.mockRestore();
  });

  it("does not send Workspace message when composer file upload fails", async () => {
    const file = new File(["pdf"], "report.pdf", { type: "application/pdf" });
    captured.uploadWorkspaceFileWithProgress.mockRejectedValueOnce(new Error("upload failed"));

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() =>
      expect(captured.composerProps?.onAddAttachments).toEqual(expect.any(Function)),
    );
    act(() => captured.composerProps?.onAddAttachments?.([file]));
    await waitFor(() => expect(captured.composerProps?.attachments?.[0]?.status).toBe("error"));
    expect(captured.composerProps?.attachments?.[0]).toEqual(
      expect.objectContaining({ error: "Upload failed", retryable: true }),
    );
    const onSend = captured.composerProps?.onSend;
    if (onSend == null) throw new Error("Workspace composer send handler is missing");
    await act(async () => {
      await expect(onSend("hello", "")).rejects.toThrow(
        "Wait for all attachments to finish uploading.",
      );
    });

    expect(captured.messageListProps?.outgoingMessages ?? []).toEqual([]);
    expect(captured.sendMessengerMessage).not.toHaveBeenCalled();
  });

  it("localizes validation errors and does not offer upload retry", async () => {
    const oversized = new File(["x"], "large.pdf", { type: "application/pdf" });
    Object.defineProperty(oversized, "size", { value: 25 * 1024 * 1024 + 1 });

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() =>
      expect(captured.composerProps?.onAddAttachments).toEqual(expect.any(Function)),
    );
    act(() => captured.composerProps?.onAddAttachments?.([oversized]));

    await waitFor(() =>
      expect(captured.composerProps?.attachments?.[0]).toEqual(
        expect.objectContaining({
          status: "error",
          error: "The file is too large (maximum 25 MB)",
          retryable: false,
        }),
      ),
    );
    expect(captured.uploadWorkspaceFileWithProgress).not.toHaveBeenCalled();
  });

  it("accepts 20,001 astral emoji because the backend counts Unicode code points", async () => {
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() => expect(captured.composerProps?.onSend).toEqual(expect.any(Function)));
    const onSend = captured.composerProps?.onSend;
    if (onSend == null) throw new Error("Workspace composer send handler is missing");
    const content = "😀".repeat(20_001);

    await act(async () => {
      await onSend(content, "");
    });

    expect(captured.sendMessengerMessage).toHaveBeenCalledWith(
      expect.objectContaining({ markdown: content }),
    );
  });

  it("blocks more than 40,000 Unicode code points", async () => {
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() => expect(captured.composerProps?.onSend).toEqual(expect.any(Function)));
    const onSend = captured.composerProps?.onSend;
    if (onSend == null) throw new Error("Workspace composer send handler is missing");

    expect(() => onSend("😀".repeat(40_001), "")).toThrow(
      "The message is too long (maximum 40,000 characters).",
    );
    expect(captured.sendMessengerMessage).not.toHaveBeenCalled();
  });

  it("keeps ready attachments when their final markdown with the URN exceeds the limit", async () => {
    const file = new File(["pdf"], "report.pdf", { type: "application/pdf" });
    captured.uploadWorkspaceFileWithProgress.mockResolvedValueOnce({
      uuid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      name: "report.pdf",
      content_type: "application/pdf",
      size_bytes: 3,
    });

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() =>
      expect(captured.composerProps?.onAddAttachments).toEqual(expect.any(Function)),
    );
    act(() => captured.composerProps?.onAddAttachments?.([file]));
    await waitFor(() => expect(captured.composerProps?.attachmentsBlockSend).toBe(false));

    const onSend = captured.composerProps?.onSend;
    if (onSend == null) throw new Error("Workspace composer send handler is missing");
    await act(async () => {
      await expect(onSend("a".repeat(40_000), "")).rejects.toThrow(
        "The message is too long (maximum 40,000 characters).",
      );
    });

    expect(captured.composerProps?.attachments).toEqual([
      expect.objectContaining({ fileName: "report.pdf", status: "ready" }),
    ]);
    expect(captured.sendMessengerMessage).not.toHaveBeenCalled();
  });

  it("keeps the accepted upload when the outbox subscriber closes the composer before HTTP", async () => {
    const file = new File(["pdf"], "report.pdf", { type: "application/pdf" });
    const fileUuid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    captured.uploadWorkspaceFileWithProgress.mockResolvedValueOnce({
      uuid: fileUuid,
      name: "report.pdf",
      content_type: "application/pdf",
      size_bytes: 3,
    });
    const request = createDeferred<never>();
    captured.sendMessengerMessage.mockReturnValueOnce(request.promise);
    const view = renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await waitFor(() =>
      expect(captured.composerProps?.onAddAttachments).toEqual(expect.any(Function)),
    );
    act(() => captured.composerProps?.onAddAttachments?.([file]));
    await waitFor(() => expect(captured.composerProps?.attachments?.[0]?.status).toBe("ready"));

    const onSend = captured.composerProps?.onSend;
    if (onSend == null) throw new Error("Expected composer");
    const unsubscribe = useMessengerOutboxStore.subscribe((state) => {
      if (Object.keys(state.outgoingMessagesByPlacementUuid).length === 0) return;
      unsubscribe();
      view.unmount();
    });
    let outcome: Promise<unknown> = Promise.resolve();
    try {
      act(() => {
        outcome = Promise.resolve(onSend("attached message")).catch((error: unknown) => error);
      });
      await waitFor(() => expect(captured.sendMessengerMessage).toHaveBeenCalledOnce());
      expect(view.queryByTestId("old-composer-section")).not.toBeInTheDocument();
      await act(async () => {
        request.reject(new Error("response was lost"));
        await outcome;
      });
      await expect(outcome).resolves.toMatchObject({ message: t("message.sendFailed") });
      const row = Object.values(
        useMessengerOutboxStore.getState().outgoingMessagesByPlacementUuid,
      )[0];
      expect(row).toMatchObject({ status: "failed" });
      expect(row?.markdown).toContain(`urn:file:${fileUuid}`);
      expect(captured.deleteWorkspaceFile).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it("retries a failed message POST without uploading the attachment again", async () => {
    const file = new File(["pdf"], "report.pdf", { type: "application/pdf" });
    captured.uploadWorkspaceFileWithProgress.mockResolvedValueOnce({
      uuid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      name: "report.pdf",
      content_type: "application/pdf",
      size_bytes: 3,
    });
    captured.sendMessengerMessage
      .mockRejectedValueOnce(new Error("send failed"))
      .mockImplementationOnce((request: TestSendMessengerMessageRequest) => {
        const message = applySentMessage(request);
        return Promise.resolve({
          status: "applied",
          ownerKey: useWorkspaceMessageStore.getState().ownerKey,
          message,
        });
      });

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() =>
      expect(captured.composerProps?.onAddAttachments).toEqual(expect.any(Function)),
    );
    act(() => captured.composerProps?.onAddAttachments?.([file]));
    await waitFor(() => expect(captured.composerProps?.attachmentsBlockSend).toBe(false));

    const onSend = captured.composerProps?.onSend;
    if (onSend == null) throw new Error("Workspace composer send handler is missing");
    await act(async () => {
      await expect(onSend("message", "")).rejects.toThrow();
    });
    const failedOutgoing = captured.messageListProps?.outgoingMessages?.[0];
    expect(failedOutgoing).toEqual(expect.objectContaining({ status: "failed" }));
    if (failedOutgoing == null) throw new Error("Expected failed outgoing message");

    const { placementUuid } = failedOutgoing;
    const { canonicalMessageUuid } = getTestOutgoingEntry(placementUuid);
    act(() => captured.messageListProps?.onRetryOutgoingMessage?.(placementUuid));

    await waitFor(() => expect(captured.sendMessengerMessage).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(captured.messageListProps?.outgoingMessages).toEqual([]));
    expect(captured.uploadWorkspaceFileWithProgress).toHaveBeenCalledTimes(1);
    expect(captured.sendMessengerMessage.mock.calls[1]?.[0]).toEqual(
      expect.objectContaining({
        markdown:
          "[report.pdf](urn:file:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa?name=report.pdf&content_type=application%2Fpdf&size=3)\nmessage",
        canonicalMessageUuid,
      }),
    );
    expect(createMessengerPlacementUuid(TOPIC_UUID, canonicalMessageUuid)).toBe(placementUuid);
    expect(captured.deleteWorkspaceFile).not.toHaveBeenCalled();
  });

  it("removes a failed outgoing row without deleting its markdown files", async () => {
    const file = new File(["pdf"], "report.pdf", { type: "application/pdf" });
    captured.uploadWorkspaceFileWithProgress.mockResolvedValueOnce({
      uuid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      name: "report.pdf",
      content_type: "application/pdf",
      size_bytes: 3,
    });
    captured.sendMessengerMessage.mockRejectedValueOnce(new Error("send failed"));

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await waitFor(() =>
      expect(captured.composerProps?.onAddAttachments).toEqual(expect.any(Function)),
    );
    act(() => captured.composerProps?.onAddAttachments?.([file]));
    await waitFor(() => expect(captured.composerProps?.attachmentsBlockSend).toBe(false));
    const onSend = captured.composerProps?.onSend;
    if (onSend == null) throw new Error("Workspace composer send handler is missing");
    await act(async () => {
      await expect(onSend("message", "")).rejects.toThrow();
    });
    const failedOutgoing = captured.messageListProps?.outgoingMessages?.[0];
    if (failedOutgoing == null) throw new Error("Expected failed outgoing message");

    act(() => captured.messageListProps?.onRemoveOutgoingMessage?.(failedOutgoing.placementUuid));

    await waitFor(() => expect(captured.messageListProps?.outgoingMessages).toEqual([]));
    expect(captured.deleteWorkspaceFile).not.toHaveBeenCalled();
  });

  it("aborts an in-flight Workspace upload when the runtime context changes", async () => {
    const file = new File(["workspace file"], "report.txt", { type: "text/plain" });
    let uploadSignal: AbortSignal | undefined;
    captured.uploadWorkspaceFileWithProgress.mockImplementation(
      (requestOptions: { signal?: AbortSignal }) => {
        uploadSignal = requestOptions.signal;
        return new Promise((_, reject) => {
          requestOptions.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        });
      },
    );

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() =>
      expect(captured.composerProps?.onAddAttachments).toEqual(expect.any(Function)),
    );
    act(() => captured.composerProps?.onAddAttachments?.([file]));

    await waitFor(() => {
      expect(captured.uploadWorkspaceFileWithProgress).toHaveBeenCalledTimes(1);
      expect(uploadSignal).toBeInstanceOf(AbortSignal);
      expect(uploadSignal?.aborted).toBe(false);
    });

    act(() => {
      const nextSession = {
        ...createSession(),
        accessToken: "next-access-token",
        runtimeGeneration: 2,
      };
      useWorkspaceAuthStore.setState({
        sessions: [nextSession],
        currentAccountId: nextSession.accountId,
        runtimeGeneration: 2,
      });
    });

    await waitFor(() => {
      expect(uploadSignal?.aborted).toBe(true);
    });
    expect(captured.messageListProps?.outgoingMessages ?? []).toEqual([]);
    expect(captured.sendMessengerMessage).not.toHaveBeenCalled();
  });

  it("opens a quoted Workspace message in its chat through a URL anchor", async () => {
    seedSecondMessage();
    updateTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`);
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");

    act(() => {
      captured.messageListProps?.onOpenMessageInChat?.(SECOND_MESSAGE_UUID);
    });

    await waitFor(() => {
      expect(screen.getByTestId("workspace-location")).toHaveTextContent(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}#message-${SECOND_MESSAGE_UUID}`,
      );
    });
    expect(captured.loadWorkspaceMessageWindowAroundMessage).not.toHaveBeenCalled();
  });

  it("loads a message window after opening a quote known only by its body", async () => {
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}` as const;
    useWorkspaceMessageStore.getState().clear();
    replaceTestConversationWindow(conversationId, [createMessage()]);
    seedWorkspaceMessageBody(createSecondMessage());

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");

    act(() => {
      captured.messageListProps?.onOpenMessageInChat?.(SECOND_MESSAGE_UUID);
    });

    await waitFor(() =>
      expect(screen.getByTestId("workspace-location")).toHaveTextContent(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}#message-${SECOND_MESSAGE_UUID}`,
      ),
    );
    await waitFor(() =>
      expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          conversationId,
          messageUuid: SECOND_MESSAGE_UUID,
          getRuntimeContext: expect.any(Function),
          signal: expect.any(AbortSignal),
        }),
      ),
    );
  });

  it("keeps a quote anchor when an earlier tail request resolves", async () => {
    const ownerKey = useMessengerStore.getState().ownerKey;
    if (ownerKey == null) throw new Error("Expected messenger owner");
    useMessengerStore
      .getState()
      .applyMessagePointer(
        ownerKey,
        createSecondMessage(),
        useWorkspaceMessageStore.getState().messagesById,
      );
    const tailRequest = createDeferred<ReturnType<typeof appliedWindowResult>>();
    captured.loadWorkspaceMessageWindowAroundMessage.mockReturnValueOnce(tailRequest.promise);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");

    let tailPromise: Promise<void> | undefined;
    act(() => {
      tailPromise = captured.messageListProps?.onLoadLatestWindow(SECOND_MESSAGE_UUID);
    });
    await waitFor(() =>
      expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledTimes(1),
    );
    const tailSignal = captured.loadWorkspaceMessageWindowAroundMessage.mock.calls[0]?.[0].signal;

    act(() => {
      captured.messageListProps?.onOpenMessageInChat?.(MESSAGE_UUID);
    });
    await waitFor(() =>
      expect(screen.getByTestId("workspace-location")).toHaveTextContent(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}#message-${MESSAGE_UUID}`,
      ),
    );
    expect(tailSignal?.aborted).toBe(true);

    await tailPromise;
    await act(async () => {
      tailRequest.resolve(appliedWindowResult(SECOND_MESSAGE_UUID));
      await tailRequest.promise;
    });

    await waitFor(() =>
      expect(captured.messageListProps?.focusedMessageTarget?.messageUuid).toBe(MESSAGE_UUID),
    );
  });

  it("resolves an unknown quoted message before opening its chat anchor", async () => {
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}` as const;
    useWorkspaceMessageStore.getState().clear();
    replaceTestConversationWindow(conversationId, [createMessage()]);
    captured.loadWorkspaceMessageWindowAroundMessage.mockImplementationOnce(() => {
      replaceTestConversationWindow(conversationId, [createMessage(), createSecondMessage()]);
      return {
        status: "applied" as const,
        ownerKey: "owner-key",
        conversationId,
        anchorUuid: SECOND_MESSAGE_UUID,
        beforePageMarker: null,
        afterPageMarker: null,
      };
    });
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");

    act(() => {
      captured.messageListProps?.onOpenMessageInChat?.(SECOND_MESSAGE_UUID);
    });

    await waitFor(() =>
      expect(screen.getByTestId("workspace-location")).toHaveTextContent(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}#message-${SECOND_MESSAGE_UUID}`,
      ),
    );
    expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        messageUuid: SECOND_MESSAGE_UUID,
        getRuntimeContext: expect.any(Function),
        signal: expect.any(AbortSignal),
      }),
    );
    expect(captured.loadWorkspaceMessageWindowAroundMessage.mock.calls[0]?.[0].conversationId).toBe(
      undefined,
    );
  });

  it("keeps the later unknown quote target when the first window resolves last", async () => {
    useWorkspaceMessageStore.getState().clear();
    const firstWindow = createDeferred<ReturnType<typeof appliedWindowResult>>();
    const secondWindow = createDeferred<ReturnType<typeof appliedWindowResult>>();
    captured.loadWorkspaceMessageWindowAroundMessage
      .mockReturnValueOnce(firstWindow.promise)
      .mockReturnValueOnce(secondWindow.promise);
    let unmount = (): void => undefined;

    await act(async () => {
      unmount = renderWorkspaceChatPageWithShellContexts(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
      ).unmount;
      await Promise.resolve();
    });
    await screen.findByTestId("workspace-message-list-section");

    await act(async () => {
      captured.messageListProps?.onOpenMessageInChat?.(SECOND_MESSAGE_UUID);
      captured.messageListProps?.onOpenMessageInChat?.(THIRD_MESSAGE_UUID);
      await Promise.resolve();
    });

    await waitFor(() =>
      expect(captured.loadWorkspaceMessageWindowAroundMessage).toHaveBeenCalledTimes(2),
    );

    await act(async () => {
      secondWindow.resolve(appliedWindowResult(THIRD_MESSAGE_UUID));
      await secondWindow.promise;
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(screen.getByTestId("workspace-location")).toHaveTextContent(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}#message-${THIRD_MESSAGE_UUID}`,
      ),
    );

    await act(async () => {
      firstWindow.resolve(appliedWindowResult(SECOND_MESSAGE_UUID));
      await firstWindow.promise;
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    const finalRoute = screen.getByTestId("workspace-location").textContent;
    await act(async () => {
      unmount();
      await Promise.resolve();
    });

    expect(finalRoute).toBe(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}#message-${THIRD_MESSAGE_UUID}`,
    );
  });

  it("moves existing composer text into the first Workspace reply tab", async () => {
    seedSecondMessage();
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await screen.findByTestId("workspace-message-list-section");

    act(() => {
      captured.composerProps?.onComposerValueChange("draft before reply");
      captured.messageListProps?.onReplyMessage?.(
        "55555555-5555-4555-8555-555555555555",
        "  selected excerpt  ",
      );
    });

    await waitFor(() => {
      expect(captured.composerProps?.workspaceReplySession).toMatchObject({
        activeTabId: expect.any(String),
        tabs: [
          {
            messageUuid: MESSAGE_UUID,
            senderUuid: USER_B_UUID,
            senderName: "Bob Reed",
            selectedText: "  selected excerpt  ",
            answer: "draft before reply",
          },
        ],
      });
    });
    expect(captured.messageListProps?.onReplyMessage).toEqual(expect.any(Function));
    expect(captured.messageListProps?.onAddReplyMessage).toEqual(expect.any(Function));
    expect(captured.composerProps?.replyQuote).toMatchObject({
      id: captured.composerProps?.workspaceReplySession?.activeTabId,
      content: "  selected excerpt  ",
      sender_full_name: "Bob Reed",
    });
    expect(captured.composerProps?.draftInitialValue).toBe("draft before reply");
    expect(captured.composerProps?.focusKey).toBe(
      captured.composerProps?.workspaceReplySession?.activeTabId,
    );
    expect(
      selectWorkspaceComposerDraft(
        useWorkspaceComposerDraftStore.getState(),
        workspaceRuntimeOwnerKey(createSession()),
        `topic:${STREAM_UUID}:${TOPIC_UUID}`,
      )?.content.text,
    ).toBe("");

    act(() => {
      captured.messageListProps?.onAddReplyMessage?.(SECOND_MESSAGE_UUID);
    });
    await waitFor(() => {
      expect(captured.composerProps?.workspaceReplySession?.tabs).toHaveLength(2);
      expect(captured.composerProps?.draftInitialValue).toBe("");
    });

    act(() => {
      captured.composerProps?.onClearReply();
    });

    await waitFor(() => {
      expect(captured.composerProps?.replyQuote).toBeNull();
      expect(captured.composerProps?.draftInitialValue).toBe("draft before reply");
    });
  });

  it("opens the message topic and applies a stream reply after target draft hydration", async () => {
    const ownerKey = workspaceRuntimeOwnerKey(createSession());
    const topicConversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    const streamConversationId = `stream:${STREAM_UUID}`;
    useWorkspaceComposerDraftStore.getState().setDraft(ownerKey, topicConversationId, {
      text: "existing topic draft",
      replySession: { tabs: [], activeTabId: null },
    });
    useWorkspaceComposerDraftStore.getState().setDraft(ownerKey, streamConversationId, {
      text: "unchanged stream draft",
      replySession: { tabs: [], activeTabId: null },
    });
    const targetDraft = selectWorkspaceComposerDraft(
      useWorkspaceComposerDraftStore.getState(),
      ownerKey,
      topicConversationId,
    );
    if (targetDraft == null) throw new Error("Expected target topic draft");
    const streamDraft = selectWorkspaceComposerDraft(
      useWorkspaceComposerDraftStore.getState(),
      ownerKey,
      streamConversationId,
    );
    if (streamDraft == null) throw new Error("Expected source stream draft");
    const targetHydration = createDeferred<typeof targetDraft>();
    const streamHydration = createDeferred<typeof streamDraft>();
    const originalHydrateDraft = useWorkspaceComposerDraftStore.getState().hydrateDraft;
    useWorkspaceComposerDraftStore.setState({
      hydrateDraft: vi.fn((draftOwnerKey, hydratedConversationId, requestedDraftUuid) => {
        if (hydratedConversationId === topicConversationId) return targetHydration.promise;
        if (hydratedConversationId === streamConversationId) return streamHydration.promise;
        return originalHydrateDraft(draftOwnerKey, hydratedConversationId, requestedDraftUuid);
      }),
    });

    renderWorkspaceChatPageWithShellContexts(`/org/org-a/project/project-a/stream/${STREAM_UUID}`);
    await screen.findByTestId("stream-topic-prompt");

    act(() => {
      captured.messageListProps?.onReplyMessage?.(MESSAGE_UUID, "selected from stream");
    });

    await waitFor(() =>
      expect(screen.getByTestId("workspace-location").textContent).toBe(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
      ),
    );
    expect(captured.composerProps?.workspaceReplySession).toEqual({
      tabs: [],
      activeTabId: null,
    });
    expect(captured.composerProps?.draftInitialValue).toBe("existing topic draft");
    expect(captured.composerProps?.sendDisabled).toBe(true);
    act(() => {
      captured.composerProps?.onComposerValueChange("typed while handoff is pending");
    });
    await act(async () => {
      await captured.composerProps?.onSend("typed while handoff is pending", "");
    });
    expect(captured.sendMessengerMessage).not.toHaveBeenCalled();
    expect(
      Object.keys(useMessengerOutboxStore.getState().outgoingMessagesByPlacementUuid),
    ).toHaveLength(0);
    await act(async () => {
      streamHydration.resolve(streamDraft);
      await streamHydration.promise;
    });
    expect(captured.composerProps?.workspaceReplySession).toEqual({
      tabs: [],
      activeTabId: null,
    });
    await act(async () => {
      targetHydration.resolve(targetDraft);
      await targetHydration.promise;
    });
    await waitFor(() => {
      expect(captured.composerProps?.workspaceReplySession).toMatchObject({
        activeTabId: expect.any(String),
        tabs: [
          {
            messageUuid: MESSAGE_UUID,
            selectedText: "selected from stream",
            answer: "typed while handoff is pending",
          },
        ],
      });
      expect(captured.composerProps?.draftInitialValue).toBe("typed while handoff is pending");
      expect(captured.composerProps?.focusKey).toBe(
        captured.composerProps?.workspaceReplySession?.activeTabId,
      );
      expect(captured.composerProps?.sendDisabled).toBe(false);
    });

    const replyMarkdown = captured.composerProps?.outgoingBodyOverride;
    if (replyMarkdown == null) throw new Error("Expected assembled reply markdown");
    await act(async () => {
      await captured.composerProps?.onSend(replyMarkdown, "");
    });
    expect(captured.sendMessengerMessage).toHaveBeenCalledTimes(1);

    expect(
      selectWorkspaceComposerDraft(
        useWorkspaceComposerDraftStore.getState(),
        ownerKey,
        topicConversationId,
      ),
    ).toBeNull();
    expect(
      selectWorkspaceComposerDraft(
        useWorkspaceComposerDraftStore.getState(),
        ownerKey,
        streamConversationId,
      )?.content,
    ).toEqual({
      text: "unchanged stream draft",
      replySession: { tabs: [], activeTabId: null },
    });

    await act(async () => {
      await navigateTo?.(-1);
    });
    expect(screen.getByTestId("workspace-location").textContent).toBe(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}`,
    );
    useWorkspaceComposerDraftStore.setState({ hydrateDraft: originalHydrateDraft });
  });

  it("keeps a newer local reply when target hydration finishes later", async () => {
    seedSecondMessage();
    const ownerKey = workspaceRuntimeOwnerKey(createSession());
    const topicConversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    const targetHydration = createDeferred<null>();
    stageWorkspaceReplyHandoff({
      ownerKey,
      runtimeGeneration: 1,
      conversationId: topicConversationId,
      intentId: "older-stream-reply",
      quote: {
        messageUuid: MESSAGE_UUID,
        senderUuid: USER_B_UUID,
        senderName: "Bob Reed",
        quotedContent: "workspace message",
      },
      identity: {
        id: "older-stream-tab",
        createdAt: "2026-09-10T09:00:00.000Z",
      },
    });
    useWorkspaceComposerDraftStore.setState({
      hydrateDraft: vi.fn().mockReturnValue(targetHydration.promise),
    });

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");
    const locationKey = screen.getByTestId("workspace-location").getAttribute("data-location-key");

    act(() => {
      captured.messageListProps?.onReplyMessage?.(SECOND_MESSAGE_UUID, "newer local selection");
    });
    await waitFor(() =>
      expect(captured.composerProps?.workspaceReplySession?.tabs[0]).toMatchObject({
        messageUuid: SECOND_MESSAGE_UUID,
        selectedText: "newer local selection",
      }),
    );

    await act(async () => {
      targetHydration.resolve(null);
      await targetHydration.promise;
    });
    await waitFor(() => expect(captured.composerProps?.draftSessionKey).toContain(":hydrated:"));
    expect(captured.composerProps?.workspaceReplySession?.tabs).toHaveLength(1);
    expect(captured.composerProps?.workspaceReplySession?.tabs[0]).toMatchObject({
      messageUuid: SECOND_MESSAGE_UUID,
      selectedText: "newer local selection",
    });
    expect(screen.getByTestId("workspace-location")).toHaveAttribute(
      "data-location-key",
      locationKey,
    );
  });

  it("uses text typed during target hydration as the stream reply answer", async () => {
    const ownerKey = workspaceRuntimeOwnerKey(createSession());
    const topicConversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    const targetHydration = createDeferred<null>();
    stageWorkspaceReplyHandoff({
      ownerKey,
      runtimeGeneration: 1,
      conversationId: topicConversationId,
      intentId: "pending-stream-reply",
      quote: {
        messageUuid: MESSAGE_UUID,
        senderUuid: USER_B_UUID,
        senderName: "Bob Reed",
        quotedContent: "workspace message",
      },
      identity: {
        id: "pending-stream-tab",
        createdAt: "2026-09-10T09:00:00.000Z",
      },
    });
    useWorkspaceComposerDraftStore.setState({
      hydrateDraft: vi.fn().mockReturnValue(targetHydration.promise),
    });

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");
    act(() => {
      captured.composerProps?.onComposerValueChange("typed during hydration");
    });

    await act(async () => {
      targetHydration.resolve(null);
      await targetHydration.promise;
    });
    await waitFor(() =>
      expect(captured.composerProps?.workspaceReplySession?.tabs[0]).toMatchObject({
        messageUuid: MESSAGE_UUID,
        answer: "typed during hydration",
      }),
    );
  });

  it("discards a claimed reply when target draft hydration rejects", async () => {
    const ownerKey = workspaceRuntimeOwnerKey(createSession());
    const topicConversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    const targetHydration = createDeferred<null>();
    stageWorkspaceReplyHandoff({
      ownerKey,
      runtimeGeneration: 1,
      conversationId: topicConversationId,
      intentId: "rejected-hydration-intent",
      quote: {
        messageUuid: MESSAGE_UUID,
        senderUuid: USER_B_UUID,
        senderName: "Bob Reed",
        quotedContent: "workspace message",
      },
      identity: {
        id: "rejected-hydration-tab",
        createdAt: "2026-09-10T09:00:00.000Z",
      },
    });
    useWorkspaceComposerDraftStore.setState({
      hydrateDraft: vi.fn().mockReturnValue(targetHydration.promise),
    });

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");

    expect(captured.composerProps?.sendDisabled).toBe(true);
    act(() => {
      captured.composerProps?.onComposerValueChange("typed before hydration rejection");
    });
    await act(async () => {
      await captured.composerProps?.onSend("typed before hydration rejection", "");
    });
    expect(captured.sendMessengerMessage).not.toHaveBeenCalled();
    expect(
      Object.keys(useMessengerOutboxStore.getState().outgoingMessagesByPlacementUuid),
    ).toHaveLength(0);
    expect(captured.composerProps?.draftInitialValue).toBe("typed before hydration rejection");

    await act(async () => {
      targetHydration.reject(new Error("draft hydration failed"));
      await targetHydration.promise.catch(() => undefined);
    });

    await waitFor(() => {
      expect(captured.composerProps?.sendDisabled).toBe(false);
      expect(captured.composerProps?.workspaceReplySession).toEqual({
        tabs: [],
        activeTabId: null,
      });
      expect(captured.composerProps?.draftSessionKey).toContain(":hydrated:");
      expect(captured.composerProps?.draftInitialValue).toBe("typed before hydration rejection");
    });

    await act(async () => {
      await captured.composerProps?.onSend("typed before hydration rejection", "");
    });
    expect(captured.sendMessengerMessage).toHaveBeenCalledTimes(1);

    await act(async () => {
      await navigateTo?.(`/org/org-a/project/project-a/stream/${STREAM_UUID}`);
      await navigateTo?.(`/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`);
    });
    expect(captured.composerProps?.workspaceReplySession).toEqual({
      tabs: [],
      activeTabId: null,
    });
  });

  it("does not replay a claimed reply after the target unmounts during hydration", async () => {
    const ownerKey = workspaceRuntimeOwnerKey(createSession());
    const topicConversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    const targetHydration = createDeferred<null>();
    stageWorkspaceReplyHandoff({
      ownerKey,
      runtimeGeneration: 1,
      conversationId: topicConversationId,
      intentId: "abandoned-target-intent",
      quote: {
        messageUuid: MESSAGE_UUID,
        senderUuid: USER_B_UUID,
        senderName: "Bob Reed",
        quotedContent: "workspace message",
      },
      identity: {
        id: "abandoned-target-tab",
        createdAt: "2026-09-10T09:00:00.000Z",
      },
    });
    useWorkspaceComposerDraftStore.setState({
      hydrateDraft: vi.fn().mockReturnValue(targetHydration.promise),
    });

    const rendered = renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");
    await act(async () => {
      rendered.unmount();
      await Promise.resolve();
      targetHydration.resolve(null);
      await targetHydration.promise;
    });

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");
    await waitFor(() => expect(captured.composerProps?.draftSessionKey).toContain(":hydrated:"));
    expect(captured.composerProps?.workspaceReplySession).toEqual({
      tabs: [],
      activeTabId: null,
    });
  });

  it("replaces the active target-topic reply while preserving its answer and ordinary text", async () => {
    const ownerKey = workspaceRuntimeOwnerKey(createSession());
    const topicConversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    useWorkspaceComposerDraftStore.getState().setDraft(ownerKey, topicConversationId, {
      text: "ordinary topic text",
      replySession: {
        activeTabId: "existing-tab",
        tabs: [
          {
            id: "existing-tab",
            messageUuid: SECOND_MESSAGE_UUID,
            senderUuid: USER_B_UUID,
            senderName: "Bob Reed",
            quotedContent: "old quote",
            createdAt: "2026-09-10T08:00:00.000Z",
            answer: "existing answer",
          },
        ],
      },
    });

    renderWorkspaceChatPageWithShellContexts(`/org/org-a/project/project-a/stream/${STREAM_UUID}`);
    await screen.findByTestId("stream-topic-prompt");
    act(() => {
      captured.messageListProps?.onReplyMessage?.(MESSAGE_UUID);
    });

    await waitFor(() =>
      expect(captured.composerProps?.workspaceReplySession).toMatchObject({
        activeTabId: "existing-tab",
        tabs: [
          {
            id: "existing-tab",
            messageUuid: MESSAGE_UUID,
            answer: "existing answer",
          },
        ],
      }),
    );
    expect(
      selectWorkspaceComposerDraft(
        useWorkspaceComposerDraftStore.getState(),
        ownerKey,
        topicConversationId,
      )?.content.text,
    ).toBe("ordinary topic text");
  });

  it("keeps an ordinary topic reply on the current route", async () => {
    const route = `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`;
    renderWorkspaceChatPageWithShellContexts(route);
    await screen.findByTestId("workspace-message-list-section");

    act(() => {
      captured.messageListProps?.onReplyMessage?.(MESSAGE_UUID);
    });

    await waitFor(() =>
      expect(captured.composerProps?.workspaceReplySession?.tabs).toHaveLength(1),
    );
    expect(screen.getByTestId("workspace-location").textContent).toBe(route);
  });

  it("does not apply a reply handoff from a stale runtime", async () => {
    const ownerKey = workspaceRuntimeOwnerKey(createSession());
    stageWorkspaceReplyHandoff({
      ownerKey,
      runtimeGeneration: 0,
      conversationId: `topic:${STREAM_UUID}:${TOPIC_UUID}`,
      intentId: "stale-intent",
      quote: {
        messageUuid: MESSAGE_UUID,
        senderUuid: USER_B_UUID,
        senderName: "Bob Reed",
        quotedContent: "workspace message",
      },
      identity: {
        id: "stale-tab",
        createdAt: "2026-09-10T09:00:00.000Z",
      },
    });

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");

    await waitFor(() => expect(captured.composerProps?.draftSessionKey).toContain(":hydrated:"));
    expect(captured.composerProps?.workspaceReplySession).toEqual({
      tabs: [],
      activeTabId: null,
    });
  });

  it("preserves ordinary text from a saved draft when clearing its reply session", async () => {
    const ownerKey = workspaceRuntimeOwnerKey(createSession());
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    useWorkspaceComposerDraftStore.getState().setDraft(ownerKey, conversationId, {
      text: "existing ordinary draft",
      replySession: {
        activeTabId: "reply-tab-a",
        tabs: [
          {
            id: "reply-tab-a",
            messageUuid: MESSAGE_UUID,
            senderUuid: USER_B_UUID,
            senderName: "Bob Reed",
            quotedContent: "workspace message",
            createdAt: "2026-07-15T12:00:00.000Z",
            answer: "",
          },
        ],
      },
    });

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await waitFor(() =>
      expect(captured.composerProps?.workspaceReplySession?.activeTabId).toBe("reply-tab-a"),
    );

    act(() => {
      captured.composerProps?.onClearReply();
    });

    await waitFor(() => {
      expect(captured.composerProps?.workspaceReplySession).toEqual({
        tabs: [],
        activeTabId: null,
      });
      expect(captured.composerProps?.draftInitialValue).toBe("existing ordinary draft");
    });
  });

  it("does not restore submitted reply text when reply cleanup arrives first", async () => {
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");

    act(() => {
      captured.messageListProps?.onReplyMessage?.(MESSAGE_UUID);
    });
    act(() => {
      captured.composerProps?.onComposerValueChange("sent reply");
    });
    const onSend = captured.composerProps?.onSend;
    const outgoingBody = captured.composerProps?.outgoingBodyOverride;
    if (onSend == null || outgoingBody == null) throw new Error("Expected an outgoing reply");
    await act(async () => {
      await onSend(outgoingBody);
    });
    act(() => captured.composerProps?.onClearReply("submit"));

    await waitFor(() => {
      expect(captured.composerProps?.workspaceReplySession).toEqual({
        tabs: [],
        activeTabId: null,
      });
      expect(captured.composerProps?.draftInitialValue).toBe("");
    });

    act(() => {
      captured.composerProps?.onComposerValueChange("");
    });
    expect(captured.composerProps?.draftInitialValue).toBe("");
  });

  it("treats a whitespace-only reply selection as a whole-message quote", async () => {
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");

    act(() => {
      captured.messageListProps?.onReplyMessage?.(MESSAGE_UUID, "   ");
    });

    await waitFor(() => {
      expect(captured.composerProps?.workspaceReplySession?.tabs[0]?.selectedText).toBeUndefined();
      expect(captured.composerProps?.replyQuote?.content).toBe("workspace message");
    });
  });

  it.each([false, true])(
    "keeps protected and ordinary reply drafts through topic overview navigation (remount=%s)",
    async (remount) => {
      renderWorkspaceChatPageWithShellContexts(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
        {},
        "chat",
        undefined,
        remount,
      );
      await waitFor(() => expect(captured.composerProps?.draftSessionKey).toContain(":hydrated:"));
      for (const text of ["Public :::private navigation answer::: tail", "ordinary control"]) {
        act(() => {
          captured.composerProps?.onComposerValueChange(text);
          captured.messageListProps?.onReplyMessage?.(MESSAGE_UUID);
        });
        const replySession = captured.composerProps?.workspaceReplySession;
        expect(replySession?.tabs[0]?.answer).toBe(text);
        await act(async () => {
          await navigateTo?.(`/org/org-a/project/project-a/stream/${STREAM_UUID}`);
        });
        expect(await screen.findByTestId("stream-topic-prompt")).toBeInTheDocument();
        await act(async () => {
          await navigateTo?.(
            `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
          );
        });
        await waitFor(() => expect(captured.composerProps?.draftInitialValue).toBe(text));
        expect(captured.composerProps?.workspaceReplySession).toEqual(replySession);
        act(() => {
          captured.composerProps?.onClearReply();
          captured.composerProps?.onComposerValueChange("");
        });
      }
    },
  );

  it("keeps private drafts for two topics while old topic hydration completes", async () => {
    const owner = workspaceRuntimeOwnerKey(createSession());
    const bootstrap = createBootstrapPayload();
    const topic = bootstrap.topics[0];
    if (topic == null) throw new Error("Expected fixture topic");
    useMessengerStore.getState().replaceBootstrapState(owner, {
      ...bootstrap,
      topics: [...bootstrap.topics, { ...topic, uuid: DIRECT_TOPIC_UUID, name: "second" }],
    });
    const hydration = createDeferred<null>();
    const hydrate = useWorkspaceComposerDraftStore.getState().hydrateDraft;
    useWorkspaceComposerDraftStore.setState({
      hydrateDraft: vi.fn((draftOwner, conversation, requested) =>
        conversation === `topic:${STREAM_UUID}:${TOPIC_UUID}`
          ? hydration.promise
          : hydrate(draftOwner, conversation, requested),
      ),
    });
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");
    const first = ":::private topic A:::";
    const second = ":::private topic B:::";
    act(() => captured.composerProps?.onComposerValueChange(first));
    await act(async () => {
      await navigateTo?.(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${DIRECT_TOPIC_UUID}`,
      );
    });
    await waitFor(() => expect(captured.composerProps?.draftInitialValue).toBe(""));
    act(() => captured.composerProps?.onComposerValueChange(second));
    await act(async () => {
      hydration.resolve(null);
      await hydration.promise;
    });
    expect(captured.composerProps?.draftInitialValue).toBe(second);
    await act(async () => {
      await navigateTo?.(`/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`);
    });
    await waitFor(() => expect(captured.composerProps?.draftInitialValue).toBe(first));
    expect(captured.syncWorkspaceComposerDraft).not.toHaveBeenCalled();
    expect(useWorkspaceComposerDraftStore.getState().draftsByKey).toEqual({});
  });

  it("isolates private owner drafts, rejects stale callbacks, and retains them through token refresh", async () => {
    const firstSession = createSession();
    const secondSession = { ...createSession(), accountId: "account-b", userUuid: USER_B_UUID };
    const firstOwner = workspaceRuntimeOwnerKey(firstSession);
    const secondOwner = workspaceRuntimeOwnerKey(secondSession);
    const switchOwner = (session: WorkspaceAuthSession, generation: number) => {
      const next = { ...session, runtimeGeneration: generation };
      act(() => {
        useWorkspaceAuthStore.setState({
          sessions: [next],
          currentAccountId: next.accountId,
          runtimeGeneration: generation,
        });
        const owner = workspaceRuntimeOwnerKey(next);
        useMessengerStore.getState().replaceBootstrapState(owner, createBootstrapPayload());
        useWorkspaceMessageStore.getState().setOwner(owner, false);
      });
    };
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await waitFor(() => expect(captured.composerProps?.draftSessionKey).toContain(":hydrated:"));
    const first = ":::private owner A:::";
    const second = ":::private owner B:::";
    act(() => captured.composerProps?.onComposerValueChange(first));
    const staleChange = captured.composerProps?.onComposerValueChange;
    switchOwner(secondSession, 2);
    await waitFor(() => expect(captured.composerProps?.draftInitialValue).toBe(""));
    act(() => captured.composerProps?.onComposerValueChange(second));
    act(() => staleChange?.(":::stale owner callback:::"));
    expect(captured.composerProps?.draftInitialValue).toBe(second);
    switchOwner(firstSession, 3);
    await waitFor(() => expect(captured.composerProps?.draftInitialValue).toBe(first));
    switchOwner({ ...firstSession, accessToken: "refreshed" }, 4);
    await waitFor(() => expect(captured.composerProps?.draftInitialValue).toBe(first));
    await act(async () => {
      useWorkspaceAuthStore.setState({
        sessions: [],
        currentAccountId: null,
        runtimeGeneration: 5,
      });
      await useWorkspaceComposerDraftStore.getState().disposeOwner(firstOwner);
    });
    switchOwner(firstSession, 6);
    await waitFor(() => expect(captured.composerProps?.draftInitialValue).toBe(""));
    expect(
      Object.values(useWorkspaceComposerDraftStore.getState().privateShadowsByConversationKey),
    ).toEqual([
      expect.objectContaining({
        ownerKey: secondOwner,
        content: expect.objectContaining({ text: second }),
      }),
    ]);
  });

  it("keeps one draft per Workspace conversation when switching chats", async () => {
    const ownerKey = workspaceRuntimeOwnerKey(createSession());
    const topicConversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    const streamConversationId = `stream:${STREAM_UUID}`;
    useWorkspaceComposerDraftStore.getState().setDraft(ownerKey, topicConversationId, {
      text: "topic draft",
      replySession: { tabs: [], activeTabId: null },
    });
    useWorkspaceComposerDraftStore.getState().setDraft(ownerKey, streamConversationId, {
      text: "stream draft",
      replySession: { tabs: [], activeTabId: null },
    });

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() => expect(captured.composerProps?.draftInitialValue).toBe("topic draft"));

    await act(async () => {
      await navigateTo?.(`/org/org-a/project/project-a/stream/${STREAM_UUID}`);
    });
    expect(await screen.findByTestId("stream-topic-prompt")).toBeInTheDocument();
    expect(
      selectWorkspaceComposerDraft(
        useWorkspaceComposerDraftStore.getState(),
        ownerKey,
        streamConversationId,
      )?.content.text,
    ).toBe("stream draft");

    await act(async () => {
      await navigateTo?.(`/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`);
    });
    await waitFor(() => expect(captured.composerProps?.draftInitialValue).toBe("topic draft"));
  });

  it("does not expose Workspace reply controls in a stream", async () => {
    const ownerKey = workspaceRuntimeOwnerKey(createSession());
    const topicConversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    const streamConversationId = `stream:${STREAM_UUID}`;
    const createDraft = (activeTabId: string) => ({
      text: "",
      replySession: {
        activeTabId,
        tabs: [
          {
            id: "reply-tab-a",
            messageUuid: MESSAGE_UUID,
            senderUuid: USER_B_UUID,
            senderName: "Bob Reed",
            quotedContent: "quote A",
            createdAt: "2026-07-15T12:00:00.000Z",
            answer: "answer A",
          },
          {
            id: "reply-tab-b",
            messageUuid: SECOND_MESSAGE_UUID,
            senderUuid: USER_B_UUID,
            senderName: "Bob Reed",
            quotedContent: "quote B",
            createdAt: "2026-07-15T12:01:00.000Z",
            answer: "answer B",
          },
        ],
      },
    });
    useWorkspaceComposerDraftStore
      .getState()
      .setDraft(ownerKey, topicConversationId, createDraft("reply-tab-a"));
    useWorkspaceComposerDraftStore
      .getState()
      .setDraft(ownerKey, streamConversationId, createDraft("reply-tab-b"));

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await waitFor(() =>
      expect(captured.composerProps?.workspaceReplySession?.activeTabId).toBe("reply-tab-a"),
    );

    await act(async () => {
      await navigateTo?.(`/org/org-a/project/project-a/stream/${STREAM_UUID}`);
    });
    expect(await screen.findByTestId("stream-topic-prompt")).toBeInTheDocument();
    expect(screen.queryByTestId("old-composer-section")).not.toBeInTheDocument();
    expect(captured.messageListProps?.onAddReplyMessage).toBeUndefined();
    expect(
      selectWorkspaceComposerDraft(
        useWorkspaceComposerDraftStore.getState(),
        ownerKey,
        topicConversationId,
      )?.content.replySession.activeTabId,
    ).toBe("reply-tab-a");
    expect(
      selectWorkspaceComposerDraft(
        useWorkspaceComposerDraftStore.getState(),
        ownerKey,
        streamConversationId,
      )?.content.replySession.activeTabId,
    ).toBe("reply-tab-b");
  });

  it("restores the Workspace reply session from the current conversation draft", async () => {
    const ownerKey = workspaceRuntimeOwnerKey(createSession());
    useWorkspaceComposerDraftStore
      .getState()
      .setDraft(ownerKey, `topic:${STREAM_UUID}:${TOPIC_UUID}`, {
        text: "",
        replySession: {
          activeTabId: "reply-tab-a",
          tabs: [
            {
              id: "reply-tab-a",
              messageUuid: MESSAGE_UUID,
              senderUuid: USER_B_UUID,
              senderName: "Bob Reed",
              quotedContent: "workspace message",
              createdAt: "2026-07-15T12:00:00.000Z",
              answer: "restored answer",
            },
          ],
        },
      });

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() => {
      expect(captured.composerProps?.workspaceReplySession).toMatchObject({
        activeTabId: "reply-tab-a",
        tabs: [{ answer: "restored answer", messageUuid: MESSAGE_UUID }],
      });
      expect(captured.composerProps?.draftInitialValue).toBe("restored answer");
    });
  });

  it("starts a new composer session after IndexedDB hydration restores a text draft", async () => {
    const ownerKey = workspaceRuntimeOwnerKey(createSession());
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    const db = await openWorkspaceMessengerCacheDb();
    const transaction = db.transaction("composerDrafts", "readwrite");
    transaction.objectStore("composerDrafts").put({
      id: `${ownerKey}:${conversationId}`,
      ownerKey,
      conversationId,
      snapshotId: "persisted-text-draft",
      updatedAt: Date.now(),
      content: {
        text: "restored after reload",
        replySession: { tabs: [], activeTabId: null },
      },
    });
    await new Promise<void>((resolve, reject) => {
      transaction.addEventListener("complete", () => resolve());
      transaction.addEventListener("error", () =>
        reject(new Error(transaction.error?.message ?? "Cannot seed legacy composer draft")),
      );
      transaction.addEventListener("abort", () =>
        reject(new Error(transaction.error?.message ?? "Cannot seed legacy composer draft")),
      );
    });
    useWorkspaceComposerDraftStore.getState().clear();

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() => {
      expect(captured.composerProps?.draftInitialValue).toBe("restored after reload");
      expect(captured.composerProps?.draftSessionKey).toContain(":hydrated:text");
    });
  });

  it("does not overwrite local input when draft hydration resolves late", async () => {
    const ownerKey = workspaceRuntimeOwnerKey(createSession());
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    useWorkspaceComposerDraftStore.getState().clear();
    const originalHydrateDraft = useWorkspaceComposerDraftStore.getState().hydrateDraft;
    const hydration = createDeferred<null>();
    useWorkspaceComposerDraftStore.setState({
      hydrateDraft: vi.fn().mockReturnValue(hydration.promise),
    });

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await waitFor(() => expect(captured.composerProps?.draftSessionKey).not.toBeNull());
    await act(async () => {
      captured.composerProps?.onComposerValueChange("typed before hydration");
      await Promise.resolve();
    });
    expect(
      selectWorkspaceComposerDraft(
        useWorkspaceComposerDraftStore.getState(),
        ownerKey,
        conversationId,
      )?.content.text,
    ).toBe("typed before hydration");
    expect(captured.composerProps?.draftInitialValue).toBe("typed before hydration");
    await act(async () => {
      hydration.resolve(null);
      await hydration.promise;
    });

    expect(captured.composerProps?.draftInitialValue).toBe("typed before hydration");
    expect(captured.composerProps?.draftSessionKey).toContain(":hydrated:text");
    useWorkspaceComposerDraftStore.setState({ hydrateDraft: originalHydrateDraft });
  });

  it("enqueues draft synchronization from composer input without a chat sync effect", async () => {
    const ownerKey = workspaceRuntimeOwnerKey(createSession());
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await screen.findByTestId("workspace-message-list-section");
    act(() => {
      captured.composerProps?.onComposerValueChange("queued locally");
    });

    await waitFor(() => {
      expect(captured.syncWorkspaceComposerDraft).toHaveBeenCalledTimes(1);
      expect(captured.syncWorkspaceComposerDraft).toHaveBeenCalledWith(
        expect.objectContaining({
          draft: expect.objectContaining({
            ownerKey,
            conversationId,
            content: expect.objectContaining({ text: "queued locally" }),
          }),
        }),
      );
    });
  });

  it("queues deletion of the sent draft without waiting for the composer visit to end", async () => {
    const ownerKey = workspaceRuntimeOwnerKey(createSession());
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    useWorkspaceComposerDraftStore.getState().setDraft(ownerKey, conversationId, {
      text: "send this draft",
      replySession: { tabs: [], activeTabId: null },
    });

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");
    const onSend = captured.composerProps?.onSend;
    if (onSend == null) throw new Error("Workspace composer send handler is missing");

    await act(async () => {
      await expect(onSend("send this draft", "")).resolves.toBeUndefined();
    });

    expect(captured.deleteWorkspaceComposerDraftFromServer).toHaveBeenCalledWith(
      expect.objectContaining({
        draft: expect.objectContaining({
          ownerKey,
          conversationId,
          content: expect.objectContaining({ text: "send this draft" }),
        }),
      }),
    );
    await waitFor(() => expect(captured.composerProps?.draftInitialValue).toBe(""));
  });

  it("clears a sent draft shadow after navigating from A to B and back to A", async () => {
    const ownerKey = workspaceRuntimeOwnerKey(createSession());
    const topicConversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    const streamConversationId = `stream:${STREAM_UUID}`;
    useWorkspaceComposerDraftStore.getState().setDraft(ownerKey, topicConversationId, {
      text: "send before navigation",
      replySession: { tabs: [], activeTabId: null },
    });
    const sendRequest = createDeferred<{
      status: "applied";
      ownerKey: string;
      message: MessengerMessage;
    }>();
    const streamHydration = createDeferred<null>();
    const originalHydrateDraft = useWorkspaceComposerDraftStore.getState().hydrateDraft;
    useWorkspaceComposerDraftStore.setState({
      hydrateDraft: vi.fn((draftOwnerKey, hydratedConversationId, requestedDraftUuid) => {
        if (hydratedConversationId === streamConversationId) return streamHydration.promise;
        return originalHydrateDraft(draftOwnerKey, hydratedConversationId, requestedDraftUuid);
      }),
    });
    captured.sendMessengerMessage.mockReturnValueOnce(sendRequest.promise);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await waitFor(() =>
      expect(captured.composerProps?.draftInitialValue).toBe("send before navigation"),
    );
    const onSend = captured.composerProps?.onSend;
    if (onSend == null) throw new Error("Workspace composer send handler is missing");

    let sendPromise: Promise<unknown> = Promise.resolve();
    act(() => {
      sendPromise = Promise.resolve(onSend("send before navigation", ""));
    });
    await waitFor(() => expect(captured.sendMessengerMessage).toHaveBeenCalledTimes(1));

    await act(async () => {
      await navigateTo?.(`/org/org-a/project/project-a/stream/${STREAM_UUID}`);
    });
    await waitFor(() =>
      expect(captured.messageListProps?.conversationId).toBe(streamConversationId),
    );
    await act(async () => {
      await navigateTo?.(`/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`);
    });
    await waitFor(() =>
      expect(captured.messageListProps?.conversationId).toBe(topicConversationId),
    );
    await waitFor(() =>
      expect(captured.composerProps?.draftInitialValue).toBe("send before navigation"),
    );

    await act(async () => {
      const message = applyLastRequestedSentMessage();
      sendRequest.resolve({ status: "applied", ownerKey, message });
      await sendPromise;
    });

    await expect(sendPromise).resolves.toEqual({ shouldClearComposer: false });
    await waitFor(() => expect(captured.composerProps?.draftInitialValue).toBe(""));
    expect(
      selectWorkspaceComposerDraft(
        useWorkspaceComposerDraftStore.getState(),
        ownerKey,
        topicConversationId,
      ),
    ).toBeNull();

    await act(async () => {
      streamHydration.resolve(null);
      await streamHydration.promise;
    });
    expect(captured.composerProps?.draftInitialValue).toBe("");
    expect(
      selectWorkspaceComposerDraft(
        useWorkspaceComposerDraftStore.getState(),
        ownerKey,
        topicConversationId,
      ),
    ).toBeNull();
    useWorkspaceComposerDraftStore.setState({ hydrateDraft: originalHydrateDraft });
  });

  it("queues deletion for a second draft created without leaving the conversation", async () => {
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");
    const onSend = captured.composerProps?.onSend;
    if (onSend == null) throw new Error("Workspace composer send handler is missing");

    act(() => {
      captured.composerProps?.onComposerValueChange("first draft");
    });
    await act(async () => {
      await expect(onSend("first draft", "")).resolves.toBeUndefined();
    });

    act(() => {
      captured.composerProps?.onComposerValueChange("second draft");
    });
    await act(async () => {
      await expect(onSend("second draft", "")).resolves.toBeUndefined();
    });

    expect(captured.deleteWorkspaceComposerDraftFromServer).toHaveBeenCalledTimes(2);
    expect(captured.deleteWorkspaceComposerDraftFromServer).toHaveBeenLastCalledWith(
      expect.objectContaining({
        draft: expect.objectContaining({
          content: expect.objectContaining({ text: "second draft" }),
        }),
      }),
    );
  });

  it.each(["late realtime", "retry", "new runtime"] as const)(
    "reconciles an accepted draft after a failed HTTP request through %s",
    async (result) => {
      const session = createSession();
      const ownerKey = workspaceRuntimeOwnerKey(session);
      const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
      const readDraft = () =>
        selectWorkspaceComposerDraft(
          useWorkspaceComposerDraftStore.getState(),
          ownerKey,
          conversationId,
        );
      useWorkspaceComposerDraftStore.getState().setDraft(ownerKey, conversationId, {
        text: "accepted draft",
        replySession: { tabs: [], activeTabId: null },
      });
      const acceptedDraft = readDraft();
      captured.sendMessengerMessage.mockRejectedValueOnce(new Error("response was lost"));
      renderWorkspaceChatPageWithShellContexts(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
      );
      await waitFor(() => expect(captured.composerProps?.draftInitialValue).toBe("accepted draft"));
      const onSend = captured.composerProps?.onSend;
      if (onSend == null) throw new Error("Expected composer");
      await act(async () => {
        await expect(onSend("accepted draft")).rejects.toThrow(t("message.sendFailed"));
      });
      const outgoing = captured.messageListProps?.outgoingMessages?.[0];
      if (outgoing == null) throw new Error("Expected failed outgoing");
      expect(outgoing.status).toBe("failed");
      expect(readDraft()?.snapshotId).toBe(acceptedDraft?.snapshotId);

      if (result === "retry") {
        const { canonicalMessageUuid } = getTestOutgoingEntry(outgoing.placementUuid);
        act(() => captured.messageListProps?.onReplyMessage?.(MESSAGE_UUID));
        act(() => captured.composerProps?.onComposerValueChange("newer reply"));
        const newer = readDraft();
        act(() => captured.messageListProps?.onRetryOutgoingMessage?.(outgoing.placementUuid));
        await waitFor(() => expect(captured.messageListProps?.outgoingMessages).toEqual([]));
        expect(captured.sendMessengerMessage).toHaveBeenCalledTimes(2);
        expect(captured.sendMessengerMessage.mock.calls[1]?.[0]).toMatchObject({
          canonicalMessageUuid,
        });
        expect(readDraft()).toEqual(newer);
        expect(readDraft()?.content.replySession.tabs[0]?.answer).toBe("newer reply");
        expect(captured.deleteWorkspaceComposerDraftFromServer).not.toHaveBeenCalled();
        return;
      }

      const outgoingEntry = getTestOutgoingEntry(outgoing.placementUuid);
      if (result === "new runtime") {
        act(() => {
          useWorkspaceAuthStore.setState({
            sessions: [{ ...session, runtimeGeneration: 3 }],
            runtimeGeneration: 3,
          });
        });
      }
      const owner = useWorkspaceAuthStore.getState().getCurrentRuntimeContext();
      if (owner == null) throw new Error("Expected runtime for realtime");
      await act(async () => {
        await createMessengerRealtimeApplier({ requireOwnerCatalog: false, cache: {} }).applyEvent(
          {
            type: "message",
            kind: "message.created",
            epoch_version: 1,
            message: toMarkdownMessageDto(createSentMessage(outgoingEntry)),
          },
          { owner, ownerKey, surface: "active", source: "websocket" },
        );
      });
      expect(captured.messageListProps?.outgoingMessages).toEqual([]);
      expect(captured.sendMessengerMessage).toHaveBeenCalledOnce();
      if (result === "new runtime") {
        expect(readDraft()?.snapshotId).toBe(acceptedDraft?.snapshotId);
        expect(captured.deleteWorkspaceComposerDraftFromServer).not.toHaveBeenCalled();
      } else {
        expect(readDraft()).toBeNull();
        expect(captured.composerProps?.draftInitialValue).toBe("");
        expect(captured.deleteWorkspaceComposerDraftFromServer).toHaveBeenCalledWith(
          expect.objectContaining({
            draft: expect.objectContaining({ snapshotId: acceptedDraft?.snapshotId }),
          }),
        );
      }
    },
  );

  it("keeps a newer draft when an earlier send succeeds", async () => {
    const ownerKey = workspaceRuntimeOwnerKey(createSession());
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    useWorkspaceComposerDraftStore.getState().setDraft(ownerKey, conversationId, {
      text: "first draft",
      replySession: { tabs: [], activeTabId: null },
    });
    const sendRequest = createDeferred<{
      status: "applied";
      ownerKey: string;
      message: MessengerMessage;
    }>();
    captured.sendMessengerMessage.mockReturnValueOnce(sendRequest.promise);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");

    const onSend = captured.composerProps?.onSend;
    if (onSend == null) throw new Error("Workspace composer send handler is missing");
    let sendPromise: Promise<unknown> = Promise.resolve();
    await act(async () => {
      sendPromise = Promise.resolve(onSend("first draft", ""));
      await Promise.resolve();
    });
    await waitFor(() => expect(captured.sendMessengerMessage).toHaveBeenCalledTimes(1));

    act(() => {
      captured.composerProps?.onComposerValueChange("newer draft");
    });
    await act(async () => {
      const message = applyLastRequestedSentMessage();
      sendRequest.resolve({ status: "applied", ownerKey, message });
      await sendPromise;
    });
    await expect(sendPromise).resolves.toEqual({ shouldClearComposer: false });

    expect(
      selectWorkspaceComposerDraft(
        useWorkspaceComposerDraftStore.getState(),
        ownerKey,
        conversationId,
      )?.content.text,
    ).toBe("newer draft");
  });

  it("removes a sent reply draft after the composer clears its value and reply", async () => {
    const ownerKey = workspaceRuntimeOwnerKey(createSession());
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    useWorkspaceComposerDraftStore.getState().setDraft(ownerKey, conversationId, {
      text: "",
      replySession: {
        activeTabId: "reply-tab-a",
        tabs: [
          {
            id: "reply-tab-a",
            messageUuid: MESSAGE_UUID,
            senderUuid: USER_B_UUID,
            senderName: "Bob Reed",
            quotedContent: "workspace message",
            createdAt: "2026-07-15T12:00:00.000Z",
            answer: "sent reply",
          },
        ],
      },
    });

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await waitFor(() =>
      expect(captured.composerProps?.workspaceReplySession?.activeTabId).toBe("reply-tab-a"),
    );

    const onSend = captured.composerProps?.onSend;
    const onComposerValueChange = captured.composerProps?.onComposerValueChange;
    const onClearReply = captured.composerProps?.onClearReply;
    if (onSend == null || onComposerValueChange == null || onClearReply == null) {
      throw new Error("Workspace composer handlers are missing");
    }

    await act(async () => {
      await expect(onSend("sent reply", "")).resolves.toBeUndefined();
    });
    act(() => {
      onComposerValueChange("");
      onClearReply();
    });

    expect(
      selectWorkspaceComposerDraft(
        useWorkspaceComposerDraftStore.getState(),
        ownerKey,
        conversationId,
      ),
    ).toBeNull();
  });

  it("clears the presented reply after enqueue and keeps its exact draft until confirmation", async () => {
    captured.renderRealComposerSection = true;
    const ownerKey = workspaceRuntimeOwnerKey(createSession());
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    const request = createDeferred<never>();
    captured.sendMessengerMessage.mockReturnValueOnce(request.promise);
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    const textbox = await screen.findByRole("textbox");
    await waitFor(() => expect(captured.composerProps?.draftSessionKey).toContain(":hydrated:"));
    act(() => captured.messageListProps?.onReplyMessage?.(MESSAGE_UUID));
    await waitFor(() => expect(captured.composerProps?.replyQuote).not.toBeNull());
    fireEvent.change(textbox, { target: { value: "First reply" } });
    const replied = selectWorkspaceComposerDraft(
      useWorkspaceComposerDraftStore.getState(),
      ownerKey,
      conversationId,
    );
    if (replied == null) throw new Error("Expected an editable reply");

    fireEvent.click(screen.getByRole("button", { name: t("chat.sendPlaceholder") }));
    await waitFor(() => {
      expect(captured.sendMessengerMessage).toHaveBeenCalledOnce();
      expect(captured.composerProps?.replyQuote).toBeNull();
      expect(textbox).toHaveValue("");
      expect(textbox).not.toBeDisabled();
    });
    expect(useWorkspaceComposerDraftStore.getState().draftsByKey[replied.key]).toMatchObject({
      snapshotId: replied.snapshotId,
      disposition: "editable",
      content: replied.content,
    });
    expect(captured.deleteWorkspaceComposerDraftFromServer).not.toHaveBeenCalled();

    fireEvent.change(textbox, { target: { value: "Next message" } });
    const next = selectWorkspaceComposerDraft(
      useWorkspaceComposerDraftStore.getState(),
      ownerKey,
      conversationId,
    );
    expect(next?.draftUuid).not.toBe(replied.draftUuid);
    expect(next?.content).toEqual({
      text: "Next message",
      replySession: { activeTabId: null, tabs: [] },
    });
    await act(async () => {
      request.reject(new Error("response was lost"));
      await request.promise.catch(() => undefined);
    });

    await waitFor(() =>
      expect(captured.messageListProps?.outgoingMessages?.[0]?.status).toBe("failed"),
    );
    expect(useWorkspaceComposerDraftStore.getState().draftsByKey[replied.key]?.snapshotId).toBe(
      replied.snapshotId,
    );
    expect(textbox).toHaveValue("Next message");
    expect(captured.deleteWorkspaceComposerDraftFromServer).not.toHaveBeenCalled();
  });

  it("preserves the displayed text when an enqueue subscriber enters a newer draft", async () => {
    captured.renderRealComposerSection = true;
    const request = createDeferred<never>();
    captured.sendMessengerMessage.mockReturnValueOnce(request.promise);
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    const textbox = await screen.findByRole("textbox");
    await waitFor(() => expect(captured.composerProps?.draftSessionKey).toContain(":hydrated:"));
    fireEvent.change(textbox, { target: { value: "First draft" } });
    const unsubscribe = useMessengerOutboxStore.subscribe((state) => {
      if (Object.keys(state.outgoingMessagesByPlacementUuid).length === 0) return;
      unsubscribe();
      fireEvent.change(textbox, { target: { value: "Typed during enqueue" } });
    });

    try {
      fireEvent.click(screen.getByRole("button", { name: t("chat.sendPlaceholder") }));
      await waitFor(() => {
        expect(captured.sendMessengerMessage).toHaveBeenCalledOnce();
        expect(textbox).toHaveValue("Typed during enqueue");
        expect(textbox).not.toBeDisabled();
      });
      expect(captured.composerProps?.draftInitialValue).toBe("Typed during enqueue");
      await act(async () => {
        request.reject(new Error("response was lost"));
        await request.promise.catch(() => undefined);
      });
      expect(textbox).toHaveValue("Typed during enqueue");
      expect(captured.deleteWorkspaceComposerDraftFromServer).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it("keeps a newer reply draft when an earlier send finishes", async () => {
    const ownerKey = workspaceRuntimeOwnerKey(createSession());
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    useWorkspaceComposerDraftStore.getState().setDraft(ownerKey, conversationId, {
      text: "",
      replySession: {
        activeTabId: "reply-tab-a",
        tabs: [
          {
            id: "reply-tab-a",
            messageUuid: MESSAGE_UUID,
            senderUuid: USER_B_UUID,
            senderName: "Bob Reed",
            quotedContent: "workspace message",
            createdAt: "2026-07-15T12:00:00.000Z",
            answer: "first reply",
          },
        ],
      },
    });
    const sendRequest = createDeferred<{
      status: "applied";
      ownerKey: string;
      message: MessengerMessage;
    }>();
    captured.sendMessengerMessage.mockReturnValueOnce(sendRequest.promise);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await waitFor(() =>
      expect(captured.composerProps?.workspaceReplySession?.activeTabId).toBe("reply-tab-a"),
    );

    const onSend = captured.composerProps?.onSend;
    const onComposerValueChange = captured.composerProps?.onComposerValueChange;
    if (onSend == null || onComposerValueChange == null) {
      throw new Error("Workspace composer handlers are missing");
    }

    let sendPromise: Promise<unknown> = Promise.resolve();
    await act(async () => {
      sendPromise = Promise.resolve(onSend("first reply", ""));
      await Promise.resolve();
    });
    await waitFor(() => expect(captured.sendMessengerMessage).toHaveBeenCalledTimes(1));

    await act(async () => {
      onComposerValueChange("newer reply");
      const message = applyLastRequestedSentMessage();
      sendRequest.resolve({ status: "applied", ownerKey, message });
      await sendPromise;
    });
    await expect(sendPromise).resolves.toEqual({ shouldClearComposer: false });

    expect(
      selectWorkspaceComposerDraft(
        useWorkspaceComposerDraftStore.getState(),
        ownerKey,
        conversationId,
      )?.content.replySession,
    ).toMatchObject({
      activeTabId: "reply-tab-a",
      tabs: [{ id: "reply-tab-a", answer: "newer reply" }],
    });
  });

  it("keeps a newly added reply tab when an earlier send finishes", async () => {
    const ownerKey = workspaceRuntimeOwnerKey(createSession());
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    seedSecondMessage();
    useWorkspaceComposerDraftStore.getState().setDraft(ownerKey, conversationId, {
      text: "",
      replySession: {
        activeTabId: "reply-tab-a",
        tabs: [
          {
            id: "reply-tab-a",
            messageUuid: MESSAGE_UUID,
            senderUuid: USER_B_UUID,
            senderName: "Bob Reed",
            quotedContent: "workspace message",
            createdAt: "2026-07-15T12:00:00.000Z",
            answer: "first reply",
          },
        ],
      },
    });
    const sendRequest = createDeferred<{
      status: "applied";
      ownerKey: string;
      message: MessengerMessage;
    }>();
    captured.sendMessengerMessage.mockReturnValueOnce(sendRequest.promise);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await waitFor(() =>
      expect(captured.composerProps?.workspaceReplySession?.activeTabId).toBe("reply-tab-a"),
    );

    const onSend = captured.composerProps?.onSend;
    if (onSend == null) throw new Error("Workspace composer send handler is missing");
    let sendPromise: Promise<unknown> = Promise.resolve();
    await act(async () => {
      sendPromise = Promise.resolve(onSend("first reply", ""));
      await Promise.resolve();
    });
    await waitFor(() => expect(captured.sendMessengerMessage).toHaveBeenCalledTimes(1));

    act(() => {
      captured.messageListProps?.onAddReplyMessage?.(SECOND_MESSAGE_UUID);
    });
    await waitFor(() =>
      expect(captured.composerProps?.workspaceReplySession?.tabs).toHaveLength(2),
    );

    await act(async () => {
      const message = applyLastRequestedSentMessage();
      sendRequest.resolve({ status: "applied", ownerKey, message });
      await sendPromise;
    });
    await expect(sendPromise).resolves.toEqual({ shouldClearComposer: false });

    expect(
      selectWorkspaceComposerDraft(
        useWorkspaceComposerDraftStore.getState(),
        ownerKey,
        conversationId,
      )?.content.replySession,
    ).toMatchObject({
      activeTabId: expect.any(String),
      tabs: [
        { id: "reply-tab-a", answer: "first reply" },
        { messageUuid: SECOND_MESSAGE_UUID, answer: "" },
      ],
    });
  });

  it("keeps reply drafts unchanged when opening a stream", async () => {
    const ownerKey = workspaceRuntimeOwnerKey(createSession());
    const topicConversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    const streamConversationId = `stream:${STREAM_UUID}`;
    const createReplyDraft = (tabId: string) => ({
      text: "",
      replySession: {
        activeTabId: tabId,
        tabs: [
          {
            id: tabId,
            messageUuid: MESSAGE_UUID,
            senderUuid: USER_B_UUID,
            senderName: "Bob Reed",
            quotedContent: "workspace message",
            createdAt: "2026-07-15T12:00:00.000Z",
            answer: `${tabId} answer`,
          },
        ],
      },
    });
    useWorkspaceComposerDraftStore
      .getState()
      .setDraft(ownerKey, topicConversationId, createReplyDraft("topic-reply"));
    useWorkspaceComposerDraftStore
      .getState()
      .setDraft(ownerKey, streamConversationId, createReplyDraft("stream-reply"));
    replaceTestConversationWindow(streamConversationId, [{ ...createMessage(), isOwn: true }]);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await waitFor(() =>
      expect(captured.composerProps?.workspaceReplySession?.activeTabId).toBe("topic-reply"),
    );

    await act(async () => {
      await navigateTo?.(`/org/org-a/project/project-a/stream/${STREAM_UUID}`);
    });
    expect(await screen.findByTestId("stream-topic-prompt")).toBeInTheDocument();

    expect(
      selectWorkspaceComposerDraft(
        useWorkspaceComposerDraftStore.getState(),
        ownerKey,
        topicConversationId,
      )?.content.replySession.activeTabId,
    ).toBe("topic-reply");
    expect(
      selectWorkspaceComposerDraft(
        useWorkspaceComposerDraftStore.getState(),
        ownerKey,
        streamConversationId,
      )?.content.replySession.activeTabId,
    ).toBe("stream-reply");
  });

  it("restores reply tabs when editing an older own Workspace message", async () => {
    const restoredMarkdown = [
      `> [Alice](urn:user:${USER_UUID}) [wrote](urn:message:${MESSAGE_UUID}):`,
      "> quoted A",
      "",
      "answer A",
      "",
      `> [Bob](urn:user:${USER_B_UUID}) [said](urn:message:${SECOND_MESSAGE_UUID}):`,
      "> quoted B",
      "",
      "answer B",
    ].join("\n");
    replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [
      {
        ...createMessage(),
        isOwn: true,
        payload: { kind: "markdown", content: restoredMarkdown },
      },
    ]);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");

    act(() => {
      captured.messageListProps?.onEditMessage?.(MESSAGE_UUID);
    });

    await waitFor(() => {
      expect(captured.composerProps?.editSession).toMatchObject({
        preserveWorkspaceReplyContext: true,
        initialMarkdown: "answer A",
      });
      expect(captured.composerProps?.workspaceReplySession?.tabs).toEqual([
        expect.objectContaining({
          messageUuid: MESSAGE_UUID,
          quotedContent: "quoted A",
          answer: "answer A",
        }),
        expect.objectContaining({
          messageUuid: SECOND_MESSAGE_UUID,
          quotedContent: "quoted B",
          answer: "answer B",
        }),
      ]);
    });

    act(() => {
      captured.composerProps?.onComposerValueChange("changed answer A");
    });
    await waitFor(() => {
      expect(captured.composerProps?.outgoingBodyOverride).toContain("changed answer A");
    });

    const secondTabId = captured.composerProps?.workspaceReplySession?.tabs[1]?.id;
    if (secondTabId == null) throw new Error("Second restored reply tab is missing");
    act(() => {
      captured.composerProps?.onSelectWorkspaceReplyTab?.(secondTabId);
    });
    await waitFor(() => {
      expect(captured.composerProps?.editSession).toMatchObject({
        preserveWorkspaceReplyContext: true,
        initialMarkdown: "answer B",
        sessionKey: `reply:${secondTabId}`,
      });
    });
  });

  it("adds a reply tab without leaving restored Workspace reply editing", async () => {
    const restoredMarkdown = [
      `> [Alice](urn:user:${USER_UUID}) [wrote](urn:message:${MESSAGE_UUID}):`,
      "> quoted A",
      "",
      "answer A",
      "",
      `> [Bob](urn:user:${USER_B_UUID}) [wrote](urn:message:${SECOND_MESSAGE_UUID}):`,
      "> quoted B",
      "",
      "answer B",
    ].join("\n");
    replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [
      {
        ...createMessage(),
        isOwn: true,
        payload: { kind: "markdown", content: restoredMarkdown },
      },
      createSecondMessage(),
      createThirdMessage(),
    ]);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");

    act(() => {
      captured.messageListProps?.onEditMessage?.(MESSAGE_UUID);
    });
    await waitFor(() => {
      expect(captured.composerProps?.workspaceReplySession?.tabs).toHaveLength(2);
    });

    act(() => {
      captured.messageListProps?.onAddReplyMessage?.(THIRD_MESSAGE_UUID);
    });

    await waitFor(() => {
      expect(captured.composerProps?.editSession?.preserveWorkspaceReplyContext).toBe(true);
      expect(captured.composerProps?.workspaceReplySession?.tabs).toEqual([
        expect.objectContaining({ messageUuid: MESSAGE_UUID, answer: "answer A" }),
        expect.objectContaining({ messageUuid: SECOND_MESSAGE_UUID, answer: "answer B" }),
        expect.objectContaining({ messageUuid: THIRD_MESSAGE_UUID, answer: "" }),
      ]);
      expect(captured.composerProps?.outgoingBodyOverride).toContain(
        `urn:quote:${THIRD_MESSAGE_UUID}`,
      );
    });
  });

  it("appends selected messages while preserving restored Workspace reply editing", async () => {
    const restoredMarkdown = [
      `> [Alice](urn:user:${USER_UUID}) [wrote](urn:message:${MESSAGE_UUID}):`,
      "> quoted A",
      "",
      "answer A",
      "",
      `> [Bob](urn:user:${USER_B_UUID}) [wrote](urn:message:${SECOND_MESSAGE_UUID}):`,
      "> quoted B",
      "",
      "answer B",
    ].join("\n");
    replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [
      {
        ...createMessage(),
        isOwn: true,
        payload: { kind: "markdown", content: restoredMarkdown },
      },
      createSecondMessage(),
      createThirdMessage(),
    ]);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");
    act(() => {
      captured.messageListProps?.onEditMessage?.(MESSAGE_UUID);
    });
    await waitFor(() => {
      expect(captured.composerProps?.editSession?.preserveWorkspaceReplyContext).toBe(true);
    });

    act(() => {
      captured.messageListProps?.onToggleMessageSelection?.(THIRD_MESSAGE_UUID);
    });
    const selectionToolbar = await screen.findByRole("toolbar", { name: "Selected: 1" });
    fireEvent.click(within(selectionToolbar).getByRole("button", { name: "Reply" }));

    await waitFor(() => {
      const session = captured.composerProps?.workspaceReplySession;
      expect(captured.composerProps?.editSession?.preserveWorkspaceReplyContext).toBe(true);
      expect(session?.tabs.map((tab) => tab.messageUuid)).toEqual([
        MESSAGE_UUID,
        SECOND_MESSAGE_UUID,
        THIRD_MESSAGE_UUID,
      ]);
      expect(session?.tabs.map((tab) => tab.answer)).toEqual(["answer A", "answer B", ""]);
      expect(session?.activeTabId).toBe(session?.tabs[2]?.id);
      expect(captured.messageListProps?.selectedMessageUuids?.size).toBe(0);
    });
  });

  it("restores a new quote reference from the source message and author stores", async () => {
    const restoredMarkdown = [
      `[Stale author](urn:quote:${SECOND_MESSAGE_UUID}?text=%20%20selected%20fragment%20%20)`,
      "",
      "reference answer",
    ].join("\n");
    replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [
      {
        ...createMessage(),
        isOwn: true,
        payload: { kind: "markdown", content: restoredMarkdown },
      },
      createSecondMessage(),
    ]);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");

    act(() => {
      captured.messageListProps?.onEditMessage?.(MESSAGE_UUID);
    });

    await waitFor(() => {
      expect(captured.composerProps?.editSession).toMatchObject({
        preserveWorkspaceReplyContext: true,
        initialMarkdown: "reference answer",
      });
      expect(captured.composerProps?.workspaceReplySession?.tabs).toEqual([
        expect.objectContaining({
          messageUuid: SECOND_MESSAGE_UUID,
          senderUuid: USER_B_UUID,
          senderName: "Bob Reed",
          quotedContent: "second workspace message",
          selectedText: "  selected fragment  ",
          answer: "reference answer",
        }),
      ]);
    });
  });

  it.each(["cache", "server"] as const)(
    "restores a new quote reference when its source is resolved from %s",
    async (source) => {
      const restoredMarkdown = [
        `[Bob](urn:quote:${SECOND_MESSAGE_UUID})`,
        "",
        "loaded reference answer",
      ].join("\n");
      replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [
        {
          ...createMessage(),
          isOwn: true,
          payload: { kind: "markdown", content: restoredMarkdown },
        },
      ]);
      captured.loadMessengerQuoteMessage.mockResolvedValue({
        status: "resolved",
        message: createSecondMessage(),
        source,
      });

      renderWorkspaceChatPageWithShellContexts(
        `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
      );
      await screen.findByTestId("workspace-message-list-section");

      act(() => {
        captured.messageListProps?.onEditMessage?.(MESSAGE_UUID);
      });

      await waitFor(() => {
        expect(captured.loadMessengerQuoteMessage).toHaveBeenCalledWith(
          expect.objectContaining({
            messageUuid: SECOND_MESSAGE_UUID,
            signal: expect.any(AbortSignal),
          }),
        );
        expect(captured.composerProps?.workspaceReplySession?.tabs).toEqual([
          expect.objectContaining({
            messageUuid: SECOND_MESSAGE_UUID,
            senderUuid: USER_B_UUID,
            senderName: "Bob Reed",
            quotedContent: "second workspace message",
            answer: "loaded reference answer",
          }),
        ]);
      });
    },
  );

  it("treats whitespace-only selected quote text as absent during edit restore", async () => {
    const restoredMarkdown = [
      `[Bob](urn:quote:${SECOND_MESSAGE_UUID}?text=%20%20%20)`,
      "",
      "reference answer",
    ].join("\n");
    replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [
      {
        ...createMessage(),
        isOwn: true,
        payload: { kind: "markdown", content: restoredMarkdown },
      },
      createSecondMessage(),
    ]);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");

    act(() => {
      captured.messageListProps?.onEditMessage?.(MESSAGE_UUID);
    });

    await waitFor(() => {
      const restoredTab = captured.composerProps?.workspaceReplySession?.tabs[0];
      expect(restoredTab).toMatchObject({
        messageUuid: SECOND_MESSAGE_UUID,
        quotedContent: "second workspace message",
      });
      expect(restoredTab?.selectedText).toBeUndefined();
    });
  });

  it("keeps raw quote reference Markdown when the source message is missing", async () => {
    const restoredMarkdown = [
      `[Bob](urn:quote:${SECOND_MESSAGE_UUID})`,
      "",
      "reference answer",
    ].join("\n");
    replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [
      {
        ...createMessage(),
        isOwn: true,
        payload: { kind: "markdown", content: restoredMarkdown },
      },
    ]);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");

    act(() => {
      captured.messageListProps?.onEditMessage?.(MESSAGE_UUID);
    });

    await waitFor(() => {
      expect(captured.composerProps?.editSession).toMatchObject({
        initialMarkdown: restoredMarkdown,
      });
      expect(captured.composerProps?.editSession?.preserveWorkspaceReplyContext).toBeUndefined();
      expect(captured.composerProps?.workspaceReplySession).toEqual({
        tabs: [],
        activeTabId: null,
      });
    });
  });

  it("restores a standalone mid-message image in the attachment strip without moving it", async () => {
    const imageUuid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const imageMarkdown = `![screen.png](urn:image:${imageUuid}?name=screen.png&content_type=image%2Fpng&size=8)`;
    const markdown = `Before\n${imageMarkdown}\nAfter`;
    replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [
      {
        ...createMessage(),
        isOwn: true,
        payload: { kind: "markdown", content: markdown },
      },
    ]);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");

    act(() => captured.messageListProps?.onEditMessage?.(MESSAGE_UUID));
    await waitFor(() => {
      expect(captured.composerProps?.editSession?.initialMarkdown).toBe(markdown);
      expect(captured.composerProps?.attachments).toEqual([
        expect.objectContaining({
          fileName: "screen.png",
          previewMarkdown: imageMarkdown,
          workspaceFile: expect.objectContaining({ fileUuid: imageUuid, mediaKind: "image" }),
        }),
      ]);
    });

    await act(async () => {
      await captured.composerProps?.onSubmitEdit(1, markdown);
    });
    expect(captured.editMessengerMessage).toHaveBeenCalledWith(
      expect.objectContaining({ messageUuid: MESSAGE_UUID, markdown }),
    );
  });

  it("restores message files outside the edit textbox and rebuilds Markdown on save", async () => {
    const imageUuid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab";
    const fileUuid = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbc";
    const imageMarkdown = `![screen.png](urn:image:${imageUuid}?name=screen.png&content_type=image%2Fpng&size=8)`;
    const fileMarkdown = `[report.pdf](urn:file:${fileUuid}?name=report.pdf&content_type=application%2Fpdf&size=12)`;
    replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [
      {
        ...createMessage(),
        isOwn: true,
        payload: { kind: "markdown", content: `Message text\n${imageMarkdown}\n${fileMarkdown}` },
      },
    ]);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");

    act(() => captured.messageListProps?.onEditMessage?.(MESSAGE_UUID));
    await waitFor(() => {
      expect(captured.composerProps?.editSession?.initialMarkdown).toBe("Message text");
      expect(captured.composerProps?.attachments).toEqual([
        expect.objectContaining({
          localId: expect.stringContaining(`existing:${imageUuid}`),
          fileName: "screen.png",
          workspaceFile: expect.objectContaining({ fileUuid: imageUuid, mediaKind: "image" }),
        }),
        expect.objectContaining({
          localId: expect.stringContaining(`existing:${fileUuid}`),
          fileName: "report.pdf",
          workspaceFile: expect.objectContaining({ fileUuid, kind: "attachment" }),
        }),
      ]);
    });

    const restoredImageId = captured.composerProps?.attachments?.[0]?.localId;
    if (restoredImageId == null) throw new Error("Restored image attachment is missing");
    act(() => captured.composerProps?.onRemoveAttachment?.(restoredImageId));
    await waitFor(() => {
      expect(captured.composerProps?.attachments).toEqual([
        expect.objectContaining({ fileName: "report.pdf" }),
      ]);
    });

    await act(async () => {
      await captured.composerProps?.onSubmitEdit(1, "Edited text");
    });
    expect(captured.editMessengerMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        messageUuid: MESSAGE_UUID,
        markdown: `${fileMarkdown}\nEdited text`,
      }),
    );
  });

  it("adds a newly uploaded file while editing and submits it with the remaining message files", async () => {
    const existingUuid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaac";
    const uploadedUuid = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbd";
    const existingMarkdown = `[old.pdf](urn:file:${existingUuid}?name=old.pdf&size=12)`;
    replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [
      {
        ...createMessage(),
        isOwn: true,
        payload: { kind: "markdown", content: `Text\n${existingMarkdown}` },
      },
    ]);
    captured.uploadWorkspaceFileWithProgress.mockResolvedValueOnce({
      uuid: uploadedUuid,
      name: "new.pdf",
      content_type: "application/pdf",
      size_bytes: 3,
    });

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");
    act(() => captured.messageListProps?.onEditMessage?.(MESSAGE_UUID));
    await waitFor(() => expect(captured.composerProps?.editSession).not.toBeNull());

    const newFile = new File(["new"], "new.pdf", { type: "application/pdf" });
    act(() => captured.composerProps?.onAddAttachments?.([newFile]));
    await waitFor(() => {
      expect(captured.composerProps?.attachments).toEqual([
        expect.objectContaining({ fileName: "old.pdf" }),
        expect.objectContaining({ fileName: "new.pdf", status: "ready" }),
      ]);
    });

    await act(async () => {
      await captured.composerProps?.onSubmitEdit(1, "Edited");
    });
    expect(captured.editMessengerMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        markdown: [
          existingMarkdown,
          `[new.pdf](urn:file:${uploadedUuid}?name=new.pdf&content_type=application%2Fpdf&size=3)`,
          "Edited",
        ].join("\n"),
      }),
    );
    expect(captured.composerProps?.attachments).toEqual([]);
  });

  it("clears an active edit session when navigating to another conversation", async () => {
    const fileUuid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaad";
    const fileMarkdown = `[old.pdf](urn:file:${fileUuid}?name=old.pdf&size=12)`;
    replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [
      {
        ...createMessage(),
        isOwn: true,
        payload: { kind: "markdown", content: `Text\n${fileMarkdown}` },
      },
    ]);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");
    act(() => captured.messageListProps?.onEditMessage?.(MESSAGE_UUID));
    await waitFor(() => {
      expect(captured.composerProps?.editSession).not.toBeNull();
      expect(captured.composerProps?.attachments).toEqual([
        expect.objectContaining({ fileName: "old.pdf" }),
      ]);
    });

    await act(async () => {
      await navigateTo?.(`/org/org-a/project/project-a/stream/${STREAM_UUID}`);
    });

    await waitFor(() => {
      expect(captured.messageListProps?.conversationId).toBe(`stream:${STREAM_UUID}`);
    });
    await act(async () => {
      await navigateTo?.(`/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`);
    });
    await waitFor(() => {
      expect(captured.messageListProps?.conversationId).toBe(`topic:${STREAM_UUID}:${TOPIC_UUID}`);
      expect(captured.composerProps?.editSession).toBeNull();
      expect(captured.composerProps?.attachments).toEqual([]);
    });
  });

  it("restores the existing composer draft after cancelling restored reply editing", async () => {
    const ownerKey = workspaceRuntimeOwnerKey(createSession());
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    const existingDraft = {
      text: "",
      replySession: {
        activeTabId: "draft-tab",
        tabs: [
          {
            id: "draft-tab",
            messageUuid: SECOND_MESSAGE_UUID,
            senderUuid: USER_B_UUID,
            senderName: "Bob",
            quotedContent: "saved quote",
            createdAt: "2026-07-16T10:00:00.000Z",
            answer: "saved answer",
          },
        ],
      },
    };
    useWorkspaceComposerDraftStore.getState().setDraft(ownerKey, conversationId, existingDraft);
    replaceTestConversationWindow(conversationId, [
      {
        ...createMessage(),
        isOwn: true,
        payload: {
          kind: "markdown",
          content: [
            `> [Alice](urn:user:${USER_UUID}) [wrote](urn:message:${MESSAGE_UUID}):`,
            "> old quote",
            "",
            "old answer",
          ].join("\n"),
        },
      },
    ]);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await waitFor(() => {
      expect(captured.composerProps?.workspaceReplySession?.activeTabId).toBe("draft-tab");
    });

    act(() => {
      captured.messageListProps?.onEditMessage?.(MESSAGE_UUID);
    });
    await waitFor(() => {
      expect(captured.composerProps?.editSession?.preserveWorkspaceReplyContext).toBe(true);
    });

    act(() => {
      captured.composerProps?.onCancelEdit();
    });
    await waitFor(() => {
      expect(captured.composerProps?.editSession).toBeNull();
      expect(captured.composerProps?.workspaceReplySession).toMatchObject(
        existingDraft.replySession,
      );
      expect(captured.composerProps?.draftInitialValue).toBe("saved answer");
    });
    expect(
      selectWorkspaceComposerDraft(
        useWorkspaceComposerDraftStore.getState(),
        ownerKey,
        conversationId,
      )?.content,
    ).toEqual(existingDraft);
  });

  it("replaces the active Workspace reply quote while preserving its answer", async () => {
    seedSecondMessage();
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await screen.findByTestId("workspace-message-list-section");
    act(() => {
      captured.messageListProps?.onReplyMessage?.(MESSAGE_UUID, "excerpt A");
    });
    const firstTabId = captured.composerProps?.workspaceReplySession?.activeTabId;
    act(() => {
      captured.composerProps?.onComposerValueChange("answer A");
    });
    act(() => {
      captured.messageListProps?.onReplyMessage?.(SECOND_MESSAGE_UUID, "excerpt B");
    });

    await waitFor(() => {
      expect(captured.composerProps?.workspaceReplySession).toMatchObject({
        activeTabId: firstTabId,
        tabs: [
          {
            id: firstTabId,
            messageUuid: SECOND_MESSAGE_UUID,
            selectedText: "excerpt B",
            answer: "answer A",
          },
        ],
      });
    });
  });

  it("adds a Workspace reply tab with an empty answer", async () => {
    seedSecondMessage();
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await screen.findByTestId("workspace-message-list-section");
    act(() => {
      captured.messageListProps?.onReplyMessage?.(MESSAGE_UUID, "excerpt A");
      captured.composerProps?.onComposerValueChange?.("answer A");
    });
    act(() => {
      captured.messageListProps?.onAddReplyMessage?.(SECOND_MESSAGE_UUID, "excerpt B");
    });

    await waitFor(() => {
      expect(captured.composerProps?.workspaceReplySession?.tabs).toHaveLength(2);
      expect(captured.composerProps?.workspaceReplySession?.activeTabId).toBe(
        captured.composerProps?.workspaceReplySession?.tabs[1]?.id,
      );
      expect(captured.composerProps?.workspaceReplySession?.tabs[0]?.answer).toBe("answer A");
      expect(captured.composerProps?.workspaceReplySession?.tabs[1]).toMatchObject({
        messageUuid: SECOND_MESSAGE_UUID,
        answer: "",
      });
    });
  });

  it("forwards keyboard navigation focus requests to the composer", async () => {
    const route = `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`;
    renderWorkspaceChatPageWithShellContexts(route);
    await screen.findByTestId("workspace-message-list-section");
    expect(captured.composerProps?.navigationFocusKey).toBeNull();

    act(() => navigateTo?.(route, { state: { focusComposer: true } }));
    await waitFor(() =>
      expect(captured.composerProps?.navigationFocusKey).toEqual(expect.any(String)),
    );
    const firstKey = captured.composerProps?.navigationFocusKey;
    act(() => navigateTo?.(route, { state: { focusComposer: true } }));
    await waitFor(() => expect(captured.composerProps?.navigationFocusKey).not.toBe(firstKey));

    act(() => navigateTo?.(route));
    await waitFor(() => expect(captured.composerProps?.navigationFocusKey).toBeNull());
  });

  it("switches Workspace reply tabs and shows the selected answer", async () => {
    seedSecondMessage();
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await screen.findByTestId("workspace-message-list-section");
    act(() => {
      captured.messageListProps?.onReplyMessage?.(MESSAGE_UUID);
    });
    act(() => {
      captured.composerProps?.onComposerValueChange("answer A");
    });
    act(() => {
      captured.messageListProps?.onAddReplyMessage?.(SECOND_MESSAGE_UUID);
    });
    act(() => {
      captured.composerProps?.onComposerValueChange("answer B");
    });
    const firstTabId = captured.composerProps?.workspaceReplySession?.tabs[0]?.id;
    const secondTabId = captured.composerProps?.workspaceReplySession?.tabs[1]?.id;

    act(() => {
      if (firstTabId != null) captured.composerProps?.onSelectWorkspaceReplyTab?.(firstTabId);
    });
    await waitFor(() => {
      expect(captured.composerProps?.draftInitialValue).toBe("answer A");
      expect(captured.composerProps?.focusKey).toBe(firstTabId);
    });

    act(() => {
      if (secondTabId != null) captured.composerProps?.onSelectWorkspaceReplyTab?.(secondTabId);
    });
    await waitFor(() => {
      expect(captured.composerProps?.draftInitialValue).toBe("answer B");
      expect(captured.composerProps?.focusKey).toBe(secondTabId);
    });
  });

  it("suppresses composer focus during keyboard tab navigation and restores it for pointer and reply actions", async () => {
    seedSecondMessage();
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await screen.findByTestId("workspace-message-list-section");
    act(() => {
      captured.messageListProps?.onReplyMessage?.(MESSAGE_UUID);
    });
    await waitFor(() =>
      expect(captured.messageListProps?.onAddReplyMessage).toEqual(expect.any(Function)),
    );
    act(() => {
      captured.messageListProps?.onAddReplyMessage?.(SECOND_MESSAGE_UUID);
    });

    const firstTabId = captured.composerProps?.workspaceReplySession?.tabs[0]?.id;
    const secondTabId = captured.composerProps?.workspaceReplySession?.tabs[1]?.id;
    if (firstTabId == null || secondTabId == null) {
      throw new Error("Workspace reply tabs were not created");
    }
    const selectWorkspaceReplyTab = captured.composerProps?.onSelectWorkspaceReplyTab;
    if (selectWorkspaceReplyTab == null) {
      throw new Error("Workspace reply tab select handler is missing");
    }

    expect(captured.composerProps?.focusKey).toBe(secondTabId);

    act(() => {
      selectWorkspaceReplyTab(firstTabId, "keyboard");
    });
    await waitFor(() => {
      expect(captured.composerProps?.workspaceReplySession?.activeTabId).toBe(firstTabId);
      expect(captured.composerProps?.focusKey).toBeNull();
    });

    act(() => {
      selectWorkspaceReplyTab(secondTabId, "keyboard");
    });
    await waitFor(() => {
      expect(captured.composerProps?.workspaceReplySession?.activeTabId).toBe(secondTabId);
      expect(captured.composerProps?.focusKey).toBeNull();
    });

    act(() => {
      captured.messageListProps?.onReplyMessage?.(SECOND_MESSAGE_UUID);
    });
    await waitFor(() => {
      expect(captured.composerProps?.workspaceReplySession?.activeTabId).toBe(secondTabId);
      expect(captured.composerProps?.focusKey).toBe(secondTabId);
    });

    act(() => {
      captured.messageListProps?.onAddReplyMessage?.(MESSAGE_UUID);
    });
    await waitFor(() => {
      const activeTabId = captured.composerProps?.workspaceReplySession?.activeTabId;
      expect(activeTabId).not.toBeNull();
      expect(captured.composerProps?.focusKey).toBe(activeTabId);
    });

    act(() => {
      selectWorkspaceReplyTab(firstTabId);
    });
    await waitFor(() => expect(captured.composerProps?.focusKey).toBe(firstTabId));
  });

  it("removes the last Workspace reply tab and closes the session", async () => {
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await screen.findByTestId("workspace-message-list-section");
    act(() => {
      captured.composerProps?.onComposerValueChange("draft before removing reply");
      captured.messageListProps?.onReplyMessage?.(MESSAGE_UUID);
    });
    const tabId = captured.composerProps?.workspaceReplySession?.activeTabId;
    act(() => {
      if (tabId != null) captured.composerProps?.onRemoveWorkspaceReplyTab?.(tabId);
    });

    await waitFor(() => {
      expect(captured.composerProps?.workspaceReplySession).toEqual({
        tabs: [],
        activeTabId: null,
      });
      expect(captured.composerProps?.outgoingBodyOverride).toBeUndefined();
      expect(captured.composerProps?.draftInitialValue).toBe("draft before removing reply");
    });
  });

  it("sends Workspace reply pairs in their current tab order", async () => {
    seedSecondMessage();
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await screen.findByTestId("workspace-message-list-section");
    act(() => {
      captured.messageListProps?.onReplyMessage?.(MESSAGE_UUID);
    });
    act(() => {
      captured.composerProps?.onComposerValueChange("answer A");
    });
    act(() => {
      captured.messageListProps?.onAddReplyMessage?.(SECOND_MESSAGE_UUID);
    });
    act(() => {
      captured.composerProps?.onComposerValueChange("answer B");
    });
    const outgoingBody = captured.composerProps?.outgoingBodyOverride;
    expect(outgoingBody).toContain("answer A");
    expect(outgoingBody).toContain("answer B");
    expect(outgoingBody?.indexOf("answer A")).toBeLessThan(outgoingBody?.indexOf("answer B") ?? -1);
    await act(async () => {
      await captured.composerProps?.onSend?.(outgoingBody ?? "", "");
    });

    expect(captured.sendMessengerMessage).toHaveBeenCalledWith(
      expect.objectContaining({ markdown: outgoingBody }),
    );
  });

  it("clears Workspace reply tabs after a successful send", async () => {
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await screen.findByTestId("workspace-message-list-section");
    act(() => {
      captured.messageListProps?.onReplyMessage?.(MESSAGE_UUID);
      captured.composerProps?.onComposerValueChange?.("answer");
    });
    await act(async () => {
      await captured.composerProps?.onSend?.(
        captured.composerProps?.outgoingBodyOverride ?? "",
        "",
      );
      captured.composerProps?.onComposerValueChange?.("");
      captured.composerProps?.onClearReply?.();
    });

    expect(captured.composerProps?.workspaceReplySession).toEqual({
      tabs: [],
      activeTabId: null,
    });
    expect(
      selectWorkspaceComposerDraft(
        useWorkspaceComposerDraftStore.getState(),
        workspaceRuntimeOwnerKey(createSession()),
        `topic:${STREAM_UUID}:${TOPIC_UUID}`,
      ),
    ).toBeNull();
  });

  it("keeps Workspace reply tabs when sending fails", async () => {
    captured.sendMessengerMessage.mockRejectedValueOnce(new Error("send failed"));
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await screen.findByTestId("workspace-message-list-section");
    act(() => {
      captured.messageListProps?.onReplyMessage?.(MESSAGE_UUID);
      captured.composerProps?.onComposerValueChange?.("answer");
    });
    const onSend = captured.composerProps?.onSend;
    if (onSend == null) throw new Error("Workspace composer send handler is missing");
    await act(async () => {
      await expect(
        onSend(captured.composerProps?.outgoingBodyOverride ?? "", ""),
      ).rejects.toThrow();
    });

    expect(captured.composerProps?.workspaceReplySession?.tabs).toHaveLength(1);
    expect(captured.composerProps?.workspaceReplySession?.tabs[0]?.answer).toBe("answer");
    expect(
      selectWorkspaceComposerDraft(
        useWorkspaceComposerDraftStore.getState(),
        workspaceRuntimeOwnerKey(createSession()),
        `topic:${STREAM_UUID}:${TOPIC_UUID}`,
      )?.content.replySession.tabs[0]?.answer,
    ).toBe("answer");
  });

  it("treats a false Workspace send as failed and keeps the active reply answer", async () => {
    captured.sendMessengerMessage.mockResolvedValueOnce({
      status: "skipped",
      ownerKey: "owner-key",
      reason: "stale-owner",
    });
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await screen.findByTestId("workspace-message-list-section");
    act(() => {
      captured.messageListProps?.onReplyMessage?.(MESSAGE_UUID);
      captured.composerProps?.onComposerValueChange?.("answer");
    });
    const onSend = captured.composerProps?.onSend;
    if (onSend == null) throw new Error("Workspace composer send handler is missing");
    await act(async () => {
      await expect(
        onSend(captured.composerProps?.outgoingBodyOverride ?? "", ""),
      ).rejects.toThrow();
    });

    expect(captured.messageListProps?.outgoingMessages?.[0]).toEqual(
      expect.objectContaining({ status: "failed" }),
    );
    expect(captured.composerProps?.workspaceReplySession?.tabs[0]?.answer).toBe("answer");
  });

  it("opens Workspace forward store for one message with selected text", async () => {
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() =>
      expect(captured.messageListProps?.onForwardMessage).toEqual(expect.any(Function)),
    );
    act(() => {
      captured.messageListProps?.onForwardMessage?.(MESSAGE_UUID, "selected excerpt");
    });

    await waitFor(() => {
      expect(useWorkspaceForwardMessageStore.getState()).toMatchObject({
        isOpen: true,
        messageUuids: [MESSAGE_UUID],
        selectedText: "selected excerpt",
        onSuccess: undefined,
      });
    });
    expect(captured.sendMessengerMessage).not.toHaveBeenCalled();
  });

  it("opens Workspace forward store for selected message UUIDs", async () => {
    replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [
      createMessage(),
      createSecondMessage(),
    ]);
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() =>
      expect(captured.messageListProps?.onToggleMessageSelection).toEqual(expect.any(Function)),
    );
    act(() => {
      captured.messageListProps?.onToggleMessageSelection?.(SECOND_MESSAGE_UUID);
      captured.messageListProps?.onToggleMessageSelection?.(MESSAGE_UUID);
    });

    const selectionToolbar = await screen.findByRole("toolbar", { name: "Selected: 2" });
    expect(selectionToolbar).toHaveClass(
      "rounded-t-xl",
      "rounded-b-none",
      "border-b-0",
      "bg-composer-outer",
    );
    expect(selectionToolbar).not.toHaveClass("border-b");
    expect(selectionToolbar).not.toHaveClass("!bg-transparent");
    expect(
      within(selectionToolbar)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Cancel", "Reply", "Forward"]);
    expect(captured.messageListProps?.selectionMode).toBe(true);
    await waitFor(() => expect(captured.composerProps?.joinedTop).toBe(true));

    fireEvent.click(await screen.findByRole("button", { name: "Forward" }));

    await waitFor(() => {
      expect(useWorkspaceForwardMessageStore.getState()).toMatchObject({
        isOpen: true,
        messageUuids: [SECOND_MESSAGE_UUID, MESSAGE_UUID],
        selectedText: undefined,
      });
    });
    expect(useWorkspaceForwardMessageStore.getState().onSuccess).toEqual(expect.any(Function));
    expect(captured.messageListProps?.selectedMessageUuids?.size).toBe(2);

    act(() => {
      useWorkspaceForwardMessageStore.getState().close();
    });
    expect(useWorkspaceForwardMessageStore.getState().isOpen).toBe(false);
    expect(captured.messageListProps?.selectedMessageUuids?.size).toBe(2);

    fireEvent.click(await screen.findByRole("button", { name: "Forward" }));
    await waitFor(() => expect(useWorkspaceForwardMessageStore.getState().isOpen).toBe(true));

    act(() => {
      useWorkspaceForwardMessageStore.getState().onSuccess?.();
    });

    await waitFor(() => {
      expect(captured.messageListProps?.selectedMessageUuids?.size).toBe(0);
    });
    expect(captured.sendMessengerMessage).not.toHaveBeenCalled();
  });

  it("appends selected Workspace messages as reply tabs in click order", async () => {
    seedSecondMessage();
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await screen.findByTestId("workspace-message-list-section");
    act(() => {
      captured.composerProps?.onComposerValueChange("draft before reply");
      captured.messageListProps?.onToggleMessageSelection?.(SECOND_MESSAGE_UUID);
      captured.messageListProps?.onToggleMessageSelection?.(MESSAGE_UUID);
    });

    const selectionToolbar = await screen.findByRole("toolbar", { name: "Selected: 2" });
    fireEvent.click(within(selectionToolbar).getByRole("button", { name: "Reply" }));

    await waitFor(() => {
      const session = captured.composerProps?.workspaceReplySession;
      expect(session?.tabs.map((tab) => tab.messageUuid)).toEqual([
        SECOND_MESSAGE_UUID,
        MESSAGE_UUID,
      ]);
      expect(session?.tabs.map((tab) => tab.answer)).toEqual(["draft before reply", ""]);
      expect(session?.activeTabId).toBe(session?.tabs[1]?.id);
      expect(captured.messageListProps?.selectedMessageUuids?.size).toBe(0);
      expect(captured.composerProps?.focusKey).toBe(session?.tabs[1]?.id);
    });
    const outgoingBody = captured.composerProps?.outgoingBodyOverride ?? "";
    expect(outgoingBody.indexOf(`urn:quote:${SECOND_MESSAGE_UUID}`)).toBeLessThan(
      outgoingBody.indexOf(`urn:quote:${MESSAGE_UUID}`),
    );
  });

  it("keeps selection when a selected reply tab cannot be appended", async () => {
    const now = 1_700_000_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(now);
    const ownerKey = workspaceRuntimeOwnerKey(createSession());
    const conversationId = `topic:${STREAM_UUID}:${TOPIC_UUID}`;
    useWorkspaceComposerDraftStore.getState().setDraft(ownerKey, conversationId, {
      text: "",
      replySession: {
        activeTabId: `workspace-reply-tab:${now}:1`,
        tabs: [
          {
            id: `workspace-reply-tab:${now}:1`,
            messageUuid: MESSAGE_UUID,
            senderUuid: USER_B_UUID,
            senderName: "Bob Reed",
            quotedContent: "workspace message",
            createdAt: "2026-07-15T12:00:00.000Z",
            answer: "existing answer",
          },
        ],
      },
    });

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await screen.findByTestId("workspace-message-list-section");
    act(() => {
      captured.messageListProps?.onToggleMessageSelection?.(SECOND_MESSAGE_UUID);
    });

    const selectionToolbar = await screen.findByRole("toolbar", { name: "Selected: 1" });
    fireEvent.click(within(selectionToolbar).getByRole("button", { name: "Reply" }));

    expect(screen.getByRole("toolbar", { name: "Selected: 1" })).toBeInTheDocument();
    expect(captured.messageListProps?.selectedMessageUuids?.size).toBe(1);
    expect(captured.composerProps?.workspaceReplySession?.tabs).toHaveLength(1);
    expect(captured.composerProps?.workspaceReplySession?.tabs[0]?.answer).toBe("existing answer");
    nowSpy.mockRestore();
  });

  it("keeps one shared separator between selection and an action alert", async () => {
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() => {
      expect(captured.messageListProps?.onToggleMessageSelection).toEqual(expect.any(Function));
      expect(captured.messageListProps?.onRequestDeleteMessage).toEqual(expect.any(Function));
    });
    act(() => {
      captured.messageListProps?.onToggleMessageSelection?.(MESSAGE_UUID);
      captured.messageListProps?.onRequestDeleteMessage?.(MESSAGE_UUID);
    });

    const selectionToolbar = await screen.findByRole("toolbar", { name: "Selected: 1" });
    const actionAlert = await screen.findByRole("alert");
    expect(selectionToolbar).toHaveClass("border-b", "border-border-subtle");
    expect(selectionToolbar).not.toHaveClass("border-b-0");
    expect(selectionToolbar.querySelector('[data-notice-marker="danger"]')).toHaveClass("left-0");
    expect(actionAlert).not.toHaveClass("border-t");
  });

  it("keeps one shared separator between selection and delete confirmation", async () => {
    const ownMessage = {
      ...createMessage(),
      authorUuid: USER_UUID,
      userUuid: USER_UUID,
      isOwn: true,
    };
    replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [ownMessage]);
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() => {
      expect(captured.messageListProps?.onToggleMessageSelection).toEqual(expect.any(Function));
      expect(captured.messageListProps?.onRequestDeleteMessage).toEqual(expect.any(Function));
    });
    act(() => {
      captured.messageListProps?.onToggleMessageSelection?.(MESSAGE_UUID);
      captured.messageListProps?.onRequestDeleteMessage?.(MESSAGE_UUID);
    });

    const selectionToolbar = await screen.findByRole("toolbar", { name: "Selected: 1" });
    const deleteDialog = await screen.findByRole("alertdialog");
    expect(selectionToolbar).toHaveClass("border-b", "border-border-subtle");
    expect(selectionToolbar).not.toHaveClass("border-b-0");
    expect(deleteDialog).not.toHaveClass("border-t");
    for (const marker of [
      selectionToolbar.querySelector('[data-notice-marker="danger"]'),
      deleteDialog.querySelector('[data-notice-marker="danger"]'),
    ]) {
      expect(marker).toHaveClass(
        "absolute",
        "bottom-2.5",
        "left-0",
        "top-2.5",
        "w-1",
        "rounded-r-full",
        "bg-danger",
      );
    }
  });

  it("lets the stream topic prompt own the only separator below selection", async () => {
    renderWorkspaceChatPageWithShellContexts(`/org/org-a/project/project-a/stream/${STREAM_UUID}`);

    await waitFor(() =>
      expect(captured.messageListProps?.onToggleMessageSelection).toEqual(expect.any(Function)),
    );
    act(() => {
      captured.messageListProps?.onToggleMessageSelection?.(MESSAGE_UUID);
    });

    const selectionToolbar = await screen.findByRole("toolbar", { name: "Selected: 1" });
    const topicPrompt = screen.getByTestId("stream-topic-prompt");
    expect(within(selectionToolbar).getByRole("button", { name: "Reply" })).toBeDisabled();
    expect(selectionToolbar).toHaveClass("border-b-0", "bg-composer-outer");
    expect(selectionToolbar).not.toHaveClass("border-b");
    expect(topicPrompt).toHaveClass("border-t", "border-border-subtle");
  });

  it("lets the action alert own the separator before the stream topic prompt", async () => {
    renderWorkspaceChatPageWithShellContexts(`/org/org-a/project/project-a/stream/${STREAM_UUID}`);

    await waitFor(() => {
      expect(captured.messageListProps?.onToggleMessageSelection).toEqual(expect.any(Function));
      expect(captured.messageListProps?.onRequestDeleteMessage).toEqual(expect.any(Function));
    });
    act(() => {
      captured.messageListProps?.onToggleMessageSelection?.(MESSAGE_UUID);
      captured.messageListProps?.onRequestDeleteMessage?.(MESSAGE_UUID);
    });

    const selectionToolbar = await screen.findByRole("toolbar", { name: "Selected: 1" });
    const actionAlert = await screen.findByRole("alert");
    const topicPrompt = screen.getByTestId("stream-topic-prompt");
    expect(selectionToolbar).toHaveClass("border-b", "border-border-subtle");
    expect(actionAlert).toHaveClass("border-b", "border-border-subtle");
    expect(topicPrompt).not.toHaveClass("border-t", "border-border-subtle");
  });

  it("lets delete confirmation own the separator before the stream topic prompt", async () => {
    const ownMessage = {
      ...createMessage(),
      authorUuid: USER_UUID,
      userUuid: USER_UUID,
      isOwn: true,
    };
    replaceTestConversationWindow(`stream:${STREAM_UUID}`, [ownMessage]);
    renderWorkspaceChatPageWithShellContexts(`/org/org-a/project/project-a/stream/${STREAM_UUID}`);

    await waitFor(() => {
      expect(captured.messageListProps?.onToggleMessageSelection).toEqual(expect.any(Function));
      expect(captured.messageListProps?.onRequestDeleteMessage).toEqual(expect.any(Function));
    });
    act(() => {
      captured.messageListProps?.onToggleMessageSelection?.(MESSAGE_UUID);
      captured.messageListProps?.onRequestDeleteMessage?.(MESSAGE_UUID);
    });

    const selectionToolbar = await screen.findByRole("toolbar", { name: "Selected: 1" });
    const deleteDialog = await screen.findByRole("alertdialog");
    const topicPrompt = screen.getByTestId("stream-topic-prompt");
    expect(selectionToolbar).toHaveClass("border-b", "border-border-subtle");
    expect(deleteDialog).toHaveClass("border-b", "border-border-subtle");
    expect(topicPrompt).not.toHaveClass("border-t", "border-border-subtle");
  });

  it("clears message selection on Cancel without opening the forward modal", async () => {
    replaceTestConversationWindow(`topic:${STREAM_UUID}:${TOPIC_UUID}`, [
      createMessage(),
      createSecondMessage(),
    ]);
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() =>
      expect(captured.messageListProps?.onToggleMessageSelection).toEqual(expect.any(Function)),
    );
    act(() => {
      captured.messageListProps?.onToggleMessageSelection?.(MESSAGE_UUID);
      captured.messageListProps?.onToggleMessageSelection?.(SECOND_MESSAGE_UUID);
    });

    const selectionToolbar = await screen.findByRole("toolbar", { name: "Selected: 2" });
    fireEvent.click(within(selectionToolbar).getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(screen.queryByRole("toolbar", { name: "Selected: 2" })).not.toBeInTheDocument();
      expect(captured.messageListProps?.selectedMessageUuids?.size).toBe(0);
      expect(captured.messageListProps?.selectionMode).toBe(false);
    });
    expect(useWorkspaceForwardMessageStore.getState().isOpen).toBe(false);
  });

  it("leaves selection mode after toggling off the last selected message", async () => {
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() =>
      expect(captured.messageListProps?.onToggleMessageSelection).toEqual(expect.any(Function)),
    );
    act(() => {
      captured.messageListProps?.onToggleMessageSelection?.(MESSAGE_UUID);
    });

    await screen.findByRole("toolbar", { name: "Selected: 1" });
    expect(captured.messageListProps?.selectedMessageUuids).toEqual(new Set([MESSAGE_UUID]));
    expect(captured.messageListProps?.selectionMode).toBe(true);

    act(() => {
      captured.messageListProps?.onToggleMessageSelection?.(MESSAGE_UUID);
    });

    await waitFor(() => {
      expect(captured.messageListProps?.selectedMessageUuids?.size).toBe(0);
      expect(captured.messageListProps?.selectionMode).toBe(false);
      expect(screen.queryByRole("toolbar", { name: "Selected: 1" })).not.toBeInTheDocument();
    });
  });

  it("downloads Workspace file attachments through the shared file resource cache", async () => {
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:workspace-file");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() =>
      expect(captured.messageListProps?.onDownloadFile).toEqual(expect.any(Function)),
    );
    act(() => {
      captured.messageListProps?.onDownloadFile?.({
        kind: "attachment",
        href: "urn:file:33333333-3333-4333-8333-333333333333?name=hint.txt",
        fileUuid: "33333333-3333-4333-8333-333333333333",
        name: "hint.txt",
      });
    });

    await waitFor(() => {
      expect(captured.loadWorkspaceFile).toHaveBeenCalledWith(
        expect.objectContaining({
          ownerKey: workspaceRuntimeOwnerKey(createSession()),
          runtimeGeneration: 1,
          fileUuid: "33333333-3333-4333-8333-333333333333",
          requestOptions: expect.objectContaining({
            accessToken: "access-token",
            devTargetOrigin: "https://org-a.example.com",
            projectId: "project-a",
          }),
          signal: expect.any(AbortSignal),
        }),
      );
    });

    await waitFor(() => {
      expect(useDownloadStore.getState().entries[0]).toMatchObject({
        fileUuid: "33333333-3333-4333-8333-333333333333",
        fileName: "hint.txt",
        status: "downloaded",
        receivedBytes: 17,
        totalBytes: 17,
      });
    });
    expect(click).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:workspace-file");

    createObjectURL.mockRestore();
    revokeObjectURL.mockRestore();
    click.mockRestore();
  });

  it("downloads Workspace media placeholders through the same shared resource cache", async () => {
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:workspace-file");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() =>
      expect(captured.messageListProps?.onDownloadFile).toEqual(expect.any(Function)),
    );
    act(() => {
      captured.messageListProps?.onDownloadFile?.({
        kind: "media",
        href: "urn:image:44444444-4444-4444-8444-444444444444?name=screen.png&content_type=image%2Fpng",
        fileUuid: "44444444-4444-4444-8444-444444444444",
        name: "screen.png",
        contentType: "image/png",
        mediaKind: "image",
      });
    });

    await waitFor(() => {
      expect(captured.loadWorkspaceFile).toHaveBeenCalledWith(
        expect.objectContaining({
          ownerKey: workspaceRuntimeOwnerKey(createSession()),
          runtimeGeneration: 1,
          fileUuid: "44444444-4444-4444-8444-444444444444",
          requestOptions: expect.objectContaining({
            accessToken: "access-token",
            devTargetOrigin: "https://org-a.example.com",
            projectId: "project-a",
          }),
          signal: expect.any(AbortSignal),
        }),
      );
    });

    await waitFor(() => {
      expect(useDownloadStore.getState().entries[0]).toMatchObject({
        fileUuid: "44444444-4444-4444-8444-444444444444",
        fileName: "screen.png",
        status: "downloaded",
        receivedBytes: 17,
        totalBytes: 17,
      });
    });
    expect(click).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:workspace-file");

    createObjectURL.mockRestore();
    revokeObjectURL.mockRestore();
    click.mockRestore();
  });

  it("loads Workspace image preview blobs through the current runtime context", async () => {
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() =>
      expect(captured.messageListProps?.onLoadWorkspaceFilePreview).toEqual(expect.any(Function)),
    );
    const controller = new AbortController();
    const blob = await captured.messageListProps?.onLoadWorkspaceFilePreview?.(
      {
        kind: "media",
        href: "urn:image:55555555-5555-4555-8555-555555555555?name=screen.png&content_type=image%2Fpng",
        fileUuid: "55555555-5555-4555-8555-555555555555",
        name: "screen.png",
        contentType: "image/png",
        mediaKind: "image",
      },
      controller.signal,
    );

    expect(captured.loadWorkspaceFile).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerKey: workspaceRuntimeOwnerKey(createSession()),
        runtimeGeneration: 1,
        fileUuid: "55555555-5555-4555-8555-555555555555",
        requestOptions: expect.objectContaining({
          accessToken: "access-token",
          devTargetOrigin: "https://org-a.example.com",
          projectId: "project-a",
        }),
        signal: expect.any(AbortSignal),
      }),
    );
    expect(captured.loadWorkspaceFile.mock.calls[0]?.[0].signal).not.toBe(controller.signal);
    expect(captured.downloadWorkspaceFile).not.toHaveBeenCalled();
    expect(blob).toBeInstanceOf(Blob);
  });

  it("reuses one Workspace image preview blob request for the same file within the runtime", async () => {
    const imageBlob = new Blob(["cached-image"], { type: "image/png" });
    captured.loadWorkspaceFile.mockResolvedValueOnce({
      blob: imageBlob,
      headers: new Headers({
        "content-disposition": 'attachment; filename="screen.png"',
        "content-length": "12",
      }),
    });
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() =>
      expect(captured.messageListProps?.onLoadWorkspaceFilePreview).toEqual(expect.any(Function)),
    );
    const firstController = new AbortController();
    const secondController = new AbortController();
    const file = {
      kind: "media" as const,
      href: "urn:image:55555555-5555-4555-8555-555555555555?name=screen.png&content_type=image%2Fpng",
      fileUuid: "55555555-5555-4555-8555-555555555555",
      name: "screen.png",
      contentType: "image/png",
      mediaKind: "image" as const,
    };

    await expect(
      Promise.all([
        captured.messageListProps?.onLoadWorkspaceFilePreview?.(file, firstController.signal),
        captured.messageListProps?.onLoadWorkspaceFilePreview?.(file, secondController.signal),
      ]),
    ).resolves.toEqual([imageBlob, imageBlob]);

    expect(captured.loadWorkspaceFile).toHaveBeenCalledTimes(1);
  });

  it("downloads a Workspace file from the blob cached by its preview", async () => {
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:cached-preview");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    let clickedDownloadName = "";
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clickedDownloadName = this.download;
    });
    const file = {
      kind: "media" as const,
      href: "urn:image:55555555-5555-4555-8555-555555555555?name=screen.png",
      fileUuid: "55555555-5555-4555-8555-555555555555",
      name: "screen.png",
      contentType: "image/png",
      mediaKind: "image" as const,
    };
    captured.loadWorkspaceFile.mockResolvedValueOnce({
      blob: new Blob(["cached-image"], { type: "image/png" }),
      headers: new Headers({
        "content-disposition": 'attachment; filename="server-screen.png"',
      }),
    });
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() =>
      expect(captured.messageListProps?.onLoadWorkspaceFilePreview).toEqual(expect.any(Function)),
    );
    await act(async () => {
      await captured.messageListProps?.onLoadWorkspaceFilePreview?.(
        file,
        new AbortController().signal,
      );
    });
    act(() => {
      captured.messageListProps?.onDownloadFile?.(file);
    });

    await waitFor(() =>
      expect(useDownloadStore.getState().entries[0]).toMatchObject({
        fileName: "server-screen.png",
        status: "downloaded",
      }),
    );
    expect(captured.loadWorkspaceFile).toHaveBeenCalledTimes(1);
    expect(captured.downloadWorkspaceFile).not.toHaveBeenCalled();
    expect(click).toHaveBeenCalledTimes(1);
    expect(clickedDownloadName).toBe("server-screen.png");
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:cached-preview");

    createObjectURL.mockRestore();
    revokeObjectURL.mockRestore();
    click.mockRestore();
  });

  it("keeps the page loader consumer alive when one DOM preview is canceled", async () => {
    const request = createDeferred<{ blob: Blob; headers: Headers }>();
    let loaderSignal: AbortSignal | undefined;
    captured.loadWorkspaceFile.mockImplementation((options: { signal?: AbortSignal }) => {
      loaderSignal = options.signal;
      return request.promise;
    });
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() =>
      expect(captured.messageListProps?.onLoadWorkspaceFilePreview).toEqual(expect.any(Function)),
    );
    const firstController = new AbortController();
    const secondController = new AbortController();
    const file = {
      kind: "media" as const,
      href: "urn:image:55555555-5555-4555-8555-555555555555?name=screen.png",
      fileUuid: "55555555-5555-4555-8555-555555555555",
      name: "screen.png",
      contentType: "image/png",
      mediaKind: "image" as const,
    };
    const firstPreview = captured.messageListProps?.onLoadWorkspaceFilePreview?.(
      file,
      firstController.signal,
    );
    const secondPreview = captured.messageListProps?.onLoadWorkspaceFilePreview?.(
      file,
      secondController.signal,
    );

    await waitFor(() => expect(loaderSignal).toBeInstanceOf(AbortSignal));
    firstController.abort();
    request.resolve({
      blob: new Blob(["cached-image"], { type: "image/png" }),
      headers: new Headers(),
    });

    await expect(firstPreview).rejects.toMatchObject({ name: "AbortError" });
    await expect(secondPreview).resolves.toBeInstanceOf(Blob);
    expect(loaderSignal?.aborted).toBe(false);
    expect(captured.loadWorkspaceFile).toHaveBeenCalledTimes(1);
  });

  it("handles a late shared preview failure after an already canceled consumer", async () => {
    const request = createDeferred<{ blob: Blob; headers: Headers }>();
    captured.loadWorkspaceFile.mockImplementation(() => request.promise);
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() =>
      expect(captured.messageListProps?.onLoadWorkspaceFilePreview).toEqual(expect.any(Function)),
    );
    const canceledController = new AbortController();
    canceledController.abort();
    const file = {
      kind: "media" as const,
      href: "urn:image:55555555-5555-4555-8555-555555555555?name=screen.png",
      fileUuid: "55555555-5555-4555-8555-555555555555",
      name: "screen.png",
      contentType: "image/png",
      mediaKind: "image" as const,
    };

    const canceledPreview = captured.messageListProps?.onLoadWorkspaceFilePreview?.(
      file,
      canceledController.signal,
    );
    await expect(canceledPreview).rejects.toMatchObject({ name: "AbortError" });

    request.reject(new Error("late preview failure"));
    await expect(request.promise).rejects.toThrow("late preview failure");
    await Promise.resolve();
  });

  it("aborts the page preview loader when the runtime changes", async () => {
    const request = createDeferred<{ blob: Blob; headers: Headers }>();
    let loaderSignal: AbortSignal | undefined;
    captured.loadWorkspaceFile.mockImplementation((options: { signal?: AbortSignal }) => {
      loaderSignal = options.signal;
      return request.promise;
    });
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() =>
      expect(captured.messageListProps?.onLoadWorkspaceFilePreview).toEqual(expect.any(Function)),
    );
    void captured.messageListProps?.onLoadWorkspaceFilePreview?.(
      {
        kind: "media",
        href: "urn:image:55555555-5555-4555-8555-555555555555?name=screen.png",
        fileUuid: "55555555-5555-4555-8555-555555555555",
        name: "screen.png",
        contentType: "image/png",
        mediaKind: "image",
      },
      new AbortController().signal,
    );

    await waitFor(() => expect(loaderSignal).toBeInstanceOf(AbortSignal));
    act(() => {
      const nextSession = {
        ...createSession(),
        accessToken: "next-access-token",
        runtimeGeneration: 2,
      };
      useWorkspaceAuthStore.setState({
        sessions: [nextSession],
        currentAccountId: nextSession.accountId,
        runtimeGeneration: 2,
      });
    });

    await waitFor(() => expect(loaderSignal?.aborted).toBe(true));
    request.resolve({
      blob: new Blob(["stale-image"], { type: "image/png" }),
      headers: new Headers(),
    });
  });

  it("opens Workspace image media in the old media viewer with a blob display URL", async () => {
    const createObjectURL = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:workspace-viewer-image");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    captured.loadWorkspaceFile.mockResolvedValueOnce({
      blob: new Blob(["image-bytes"], { type: "image/png" }),
      headers: new Headers({
        "content-disposition": 'attachment; filename="server-screen.png"',
        "content-length": "11",
      }),
    });

    const { unmount } = renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() =>
      expect(captured.messageListProps?.onOpenWorkspaceMedia).toEqual(expect.any(Function)),
    );
    act(() => {
      captured.messageListProps?.onOpenWorkspaceMedia?.({
        kind: "media",
        href: "urn:image:44444444-4444-4444-8444-444444444444?name=hint-screen.png&content_type=image%2Fpng",
        fileUuid: "44444444-4444-4444-8444-444444444444",
        name: "hint-screen.png",
        contentType: "image/png",
        mediaKind: "image",
      });
    });

    await waitFor(() => {
      expect(captured.loadWorkspaceFile).toHaveBeenCalledWith(
        expect.objectContaining({
          fileUuid: "44444444-4444-4444-8444-444444444444",
          signal: expect.any(AbortSignal),
          requestOptions: expect.objectContaining({
            accessToken: "access-token",
            devTargetOrigin: "https://org-a.example.com",
            projectId: "project-a",
          }),
        }),
      );
    });
    await waitFor(() => {
      expect(useMediaViewerStore.getState().isOpen).toBe(true);
    });

    const viewerItem = useMediaViewerStore.getState().items[0];
    expect(viewerItem).toMatchObject({
      url: "blob:workspace-viewer-image",
      type: "image",
      previewUrl: "blob:workspace-viewer-image",
      alt: "hint-screen.png",
      downloadFileName: "server-screen.png",
      workspaceFile: {
        fileUuid: "44444444-4444-4444-8444-444444444444",
        name: "server-screen.png",
        contentType: "image/png",
        objectUrl: "blob:workspace-viewer-image",
      },
    });
    expect(viewerItem?.url).not.toContain("/api/workspace/v1/messenger/files");
    expect(createObjectURL).toHaveBeenCalledWith(expect.any(Blob));

    unmount();

    expect(useMediaViewerStore.getState().isOpen).toBe(false);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:workspace-viewer-image");

    createObjectURL.mockRestore();
    revokeObjectURL.mockRestore();
  });

  it("keeps the file hint when the Workspace response has no filename", async () => {
    const createObjectURL = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:workspace-viewer-fallback");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    captured.loadWorkspaceFile.mockResolvedValueOnce({
      blob: new Blob(["image-bytes"], { type: "image/png" }),
      headers: new Headers(),
    });

    const { unmount } = renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() =>
      expect(captured.messageListProps?.onOpenWorkspaceMedia).toEqual(expect.any(Function)),
    );
    act(() => {
      captured.messageListProps?.onOpenWorkspaceMedia?.({
        kind: "media",
        href: "urn:image:44444444-4444-4444-8444-444444444444?name=hint-screen.png",
        fileUuid: "44444444-4444-4444-8444-444444444444",
        name: "hint-screen.png",
        contentType: "image/png",
        mediaKind: "image",
      });
    });

    await waitFor(() => expect(useMediaViewerStore.getState().isOpen).toBe(true));
    expect(useMediaViewerStore.getState().items[0]).toMatchObject({
      downloadFileName: "hint-screen.png",
      workspaceFile: { name: "hint-screen.png" },
    });

    unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:workspace-viewer-fallback");
    createObjectURL.mockRestore();
    revokeObjectURL.mockRestore();
  });

  it("opens a Workspace video from the shared resource cache without a second download", async () => {
    const createObjectURL = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValueOnce("blob:workspace-video-first")
      .mockReturnValueOnce("blob:workspace-video-second");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const videoFile = {
      kind: "media" as const,
      href: "urn:video:55555555-5555-4555-8555-555555555555?name=clip.mp4",
      fileUuid: "55555555-5555-4555-8555-555555555555",
      name: "clip.mp4",
      contentType: "video/mp4",
      mediaKind: "video" as const,
    };
    captured.loadWorkspaceFile.mockResolvedValue({
      blob: new Blob(["video-bytes"], { type: "video/mp4" }),
      headers: new Headers(),
    });

    const { unmount } = renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await waitFor(() =>
      expect(captured.messageListProps?.onOpenWorkspaceMedia).toEqual(expect.any(Function)),
    );

    act(() => {
      captured.messageListProps?.onOpenWorkspaceMedia?.(videoFile);
    });
    await waitFor(() => expect(useMediaViewerStore.getState().isOpen).toBe(true));
    expect(useMediaViewerStore.getState().items[0]).toMatchObject({
      type: "video",
      url: "blob:workspace-video-first",
      resourceState: "ready",
      workspaceFile: { fileUuid: videoFile.fileUuid, contentType: "video/mp4" },
    });

    act(() => {
      captured.messageListProps?.onOpenWorkspaceMedia?.(videoFile);
    });
    await waitFor(() =>
      expect(useMediaViewerStore.getState().items[0]?.url).toBe("blob:workspace-video-second"),
    );
    expect(captured.loadWorkspaceFile).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:workspace-video-first");

    unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:workspace-video-second");
    createObjectURL.mockRestore();
    revokeObjectURL.mockRestore();
  });

  it("loads an unselected gallery video only after navigation to it", async () => {
    const createObjectURL = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValueOnce("blob:workspace-gallery-image")
      .mockReturnValueOnce("blob:workspace-gallery-video");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const imageFile = {
      kind: "media" as const,
      href: "urn:image:66666666-6666-4666-8666-666666666666?name=image.png",
      fileUuid: "66666666-6666-4666-8666-666666666666",
      name: "image.png",
      contentType: "image/png",
      mediaKind: "image" as const,
    };
    const videoFile = {
      kind: "media" as const,
      href: "urn:video:77777777-7777-4777-8777-777777777777?name=video.mp4",
      fileUuid: "77777777-7777-4777-8777-777777777777",
      name: "video.mp4",
      contentType: "video/mp4",
      mediaKind: "video" as const,
    };
    captured.loadWorkspaceFile.mockImplementation((options: { fileUuid: string }) =>
      Promise.resolve({
        blob: new Blob([options.fileUuid], {
          type: options.fileUuid === videoFile.fileUuid ? "video/mp4" : "image/png",
        }),
        headers: new Headers(),
      }),
    );

    const { unmount } = renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );
    await waitFor(() =>
      expect(captured.messageListProps?.onOpenWorkspaceMedia).toEqual(expect.any(Function)),
    );
    act(() => {
      captured.messageListProps?.onOpenWorkspaceMedia?.(imageFile, {
        startIndex: 0,
        items: [
          { messageUuid: "gallery-image-message", file: imageFile },
          { messageUuid: "gallery-video-message", file: videoFile },
        ],
      });
    });

    await waitFor(() => expect(useMediaViewerStore.getState().isOpen).toBe(true));
    expect(captured.loadWorkspaceFile).toHaveBeenCalledTimes(1);
    expect(useMediaViewerStore.getState().items[1]).toMatchObject({
      type: "video",
      resourceState: "loading",
      url: "",
    });

    act(() => {
      useMediaViewerStore.getState().goTo(1);
    });
    await waitFor(() => expect(captured.loadWorkspaceFile).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(useMediaViewerStore.getState().items[1]).toMatchObject({
        type: "video",
        resourceState: "ready",
        url: "blob:workspace-gallery-video",
      }),
    );

    unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:workspace-gallery-image");
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:workspace-gallery-video");
    createObjectURL.mockRestore();
    revokeObjectURL.mockRestore();
  });

  it("opens a Workspace image gallery in the old media viewer with the clicked index", async () => {
    const createObjectURL = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValueOnce("blob:workspace-gallery-second")
      .mockReturnValueOnce("blob:workspace-gallery-first");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    captured.loadWorkspaceFile
      .mockResolvedValueOnce({
        blob: new Blob(["first-image"], { type: "image/png" }),
        headers: new Headers({
          "content-disposition": 'attachment; filename="first.png"',
          "content-length": "11",
        }),
      })
      .mockResolvedValueOnce({
        blob: new Blob(["second-image"], { type: "image/png" }),
        headers: new Headers({
          "content-disposition": 'attachment; filename="second.png"',
          "content-length": "12",
        }),
      });

    const { unmount } = renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() =>
      expect(captured.messageListProps?.onOpenWorkspaceMedia).toEqual(expect.any(Function)),
    );
    act(() => {
      captured.messageListProps?.onOpenWorkspaceMedia?.(
        {
          kind: "media",
          href: "urn:image:22222222-2222-4222-8222-222222222222?name=second.png&content_type=image%2Fpng",
          fileUuid: "22222222-2222-4222-8222-222222222222",
          name: "second.png",
          contentType: "image/png",
          mediaKind: "image",
        },
        {
          startIndex: 1,
          items: [
            {
              messageUuid: "workspace-gallery-first-message",
              file: {
                kind: "media",
                href: "urn:image:11111111-1111-4111-8111-111111111111?name=first.png&content_type=image%2Fpng",
                fileUuid: "11111111-1111-4111-8111-111111111111",
                name: "first.png",
                contentType: "image/png",
                mediaKind: "image",
              },
            },
            {
              messageUuid: "workspace-gallery-second-message",
              file: {
                kind: "media",
                href: "urn:image:22222222-2222-4222-8222-222222222222?name=second.png&content_type=image%2Fpng",
                fileUuid: "22222222-2222-4222-8222-222222222222",
                name: "second.png",
                contentType: "image/png",
                mediaKind: "image",
              },
            },
          ],
        },
      );
    });

    await waitFor(() => {
      expect(useMediaViewerStore.getState().isOpen).toBe(true);
    });

    expect(captured.loadWorkspaceFile).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        fileUuid: "11111111-1111-4111-8111-111111111111",
        signal: expect.any(AbortSignal),
        requestOptions: expect.objectContaining({
          accessToken: "access-token",
          devTargetOrigin: "https://org-a.example.com",
          projectId: "project-a",
        }),
      }),
    );
    expect(captured.loadWorkspaceFile).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        fileUuid: "22222222-2222-4222-8222-222222222222",
        signal: expect.any(AbortSignal),
        requestOptions: expect.objectContaining({
          accessToken: "access-token",
          devTargetOrigin: "https://org-a.example.com",
          projectId: "project-a",
        }),
      }),
    );
    expect(useMediaViewerStore.getState().currentIndex).toBe(1);
    expect(useMediaViewerStore.getState().items).toMatchObject([
      {
        url: "blob:workspace-gallery-first",
        previewUrl: "blob:workspace-gallery-first",
        downloadFileName: "first.png",
        workspaceFile: {
          fileUuid: "11111111-1111-4111-8111-111111111111",
          objectUrl: "blob:workspace-gallery-first",
        },
      },
      {
        url: "blob:workspace-gallery-second",
        previewUrl: "blob:workspace-gallery-second",
        downloadFileName: "second.png",
        workspaceFile: {
          fileUuid: "22222222-2222-4222-8222-222222222222",
          objectUrl: "blob:workspace-gallery-second",
        },
      },
    ]);
    expect(useMediaViewerStore.getState().items[0]?.url).not.toContain(
      "/api/workspace/v1/messenger/files",
    );
    expect(useMediaViewerStore.getState().items[1]?.url).not.toContain(
      "/api/workspace/v1/messenger/files",
    );

    unmount();

    expect(revokeObjectURL).toHaveBeenCalledWith("blob:workspace-gallery-first");
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:workspace-gallery-second");

    createObjectURL.mockRestore();
    revokeObjectURL.mockRestore();
  });

  it("opens the gallery after the selected image and fills other slots later", async () => {
    const firstImage = createDeferred<{ blob: Blob; headers: Headers }>();
    const selectedImage = createDeferred<{ blob: Blob; headers: Headers }>();
    const createObjectURL = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValueOnce("blob:workspace-gallery-selected")
      .mockReturnValueOnce("blob:workspace-gallery-first");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    captured.loadWorkspaceFile.mockImplementation((options: { fileUuid: string }) => {
      return options.fileUuid.startsWith("11111111") ? firstImage.promise : selectedImage.promise;
    });

    const { unmount } = renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() =>
      expect(captured.messageListProps?.onOpenWorkspaceMedia).toEqual(expect.any(Function)),
    );
    act(() => {
      captured.messageListProps?.onOpenWorkspaceMedia?.(
        {
          kind: "media",
          href: "urn:image:22222222-2222-4222-8222-222222222222?name=second.png",
          fileUuid: "22222222-2222-4222-8222-222222222222",
          name: "second.png",
          contentType: "image/png",
          mediaKind: "image",
        },
        {
          startIndex: 1,
          items: [
            {
              messageUuid: "workspace-gallery-first-message",
              file: {
                kind: "media",
                href: "urn:image:11111111-1111-4111-8111-111111111111?name=first.png",
                fileUuid: "11111111-1111-4111-8111-111111111111",
                name: "first.png",
                contentType: "image/png",
                mediaKind: "image",
              },
            },
            {
              messageUuid: "workspace-gallery-second-message",
              file: {
                kind: "media",
                href: "urn:image:22222222-2222-4222-8222-222222222222?name=second.png",
                fileUuid: "22222222-2222-4222-8222-222222222222",
                name: "second.png",
                contentType: "image/png",
                mediaKind: "image",
              },
            },
          ],
        },
      );
    });

    await waitFor(() => expect(captured.loadWorkspaceFile).toHaveBeenCalledTimes(2));
    selectedImage.resolve({
      blob: new Blob(["selected-image"], { type: "image/png" }),
      headers: new Headers({
        "content-disposition": 'attachment; filename="server-second.png"',
      }),
    });

    await waitFor(() => {
      expect(useMediaViewerStore.getState().isOpen).toBe(true);
      expect(useMediaViewerStore.getState().items[1]?.url).toBe("blob:workspace-gallery-selected");
      expect(useMediaViewerStore.getState().items[1]?.downloadFileName).toBe("server-second.png");
      expect(useMediaViewerStore.getState().items[1]?.workspaceFile?.name).toBe(
        "server-second.png",
      );
    });
    expect(useMediaViewerStore.getState().items[0]?.url).toBe("");
    expect(useMediaViewerStore.getState().items[0]?.downloadFileName).toBe("first.png");
    expect(useMediaViewerStore.getState().items[0]?.workspaceFile?.name).toBe("first.png");

    firstImage.resolve({
      blob: new Blob(["first-image"], { type: "image/png" }),
      headers: new Headers({
        "content-disposition": 'attachment; filename="server-first.png"',
      }),
    });
    await waitFor(() => {
      expect(useMediaViewerStore.getState().items[0]?.url).toBe("blob:workspace-gallery-first");
      expect(useMediaViewerStore.getState().items[0]?.downloadFileName).toBe("server-first.png");
      expect(useMediaViewerStore.getState().items[0]?.workspaceFile?.name).toBe("server-first.png");
    });

    unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:workspace-gallery-selected");
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:workspace-gallery-first");
    createObjectURL.mockRestore();
    revokeObjectURL.mockRestore();
  });

  it("drops a stale Workspace gallery result after the conversation changes", async () => {
    const staleImage = createDeferred<{ blob: Blob; headers: Headers }>();
    const createObjectURL = vi.spyOn(URL, "createObjectURL");
    const staleFile = {
      kind: "media" as const,
      href: "urn:image:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa?name=stale.png",
      fileUuid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      name: "stale.png",
      contentType: "image/png",
      mediaKind: "image" as const,
    };
    captured.loadWorkspaceFile.mockReturnValue(staleImage.promise);

    const { unmount } = renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() =>
      expect(captured.messageListProps?.onOpenWorkspaceMedia).toEqual(expect.any(Function)),
    );
    act(() => {
      captured.messageListProps?.onOpenWorkspaceMedia?.(staleFile);
    });
    await waitFor(() => expect(captured.loadWorkspaceFile).toHaveBeenCalledTimes(1));

    act(() => {
      navigateTo?.(`/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${DIRECT_TOPIC_UUID}`);
    });
    await act(async () => {
      staleImage.resolve({
        blob: new Blob(["stale-image"], { type: "image/png" }),
        headers: new Headers(),
      });
      await staleImage.promise;
    });

    expect(useMediaViewerStore.getState().isOpen).toBe(false);
    expect(createObjectURL).not.toHaveBeenCalled();

    unmount();
    createObjectURL.mockRestore();
  });

  it("drops a stale Workspace gallery result after the runtime changes", async () => {
    const staleImage = createDeferred<{ blob: Blob; headers: Headers }>();
    const createObjectURL = vi.spyOn(URL, "createObjectURL");
    const staleFile = {
      kind: "media" as const,
      href: "urn:image:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb?name=stale.png",
      fileUuid: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      name: "stale.png",
      contentType: "image/png",
      mediaKind: "image" as const,
    };
    captured.loadWorkspaceFile.mockReturnValue(staleImage.promise);

    const { unmount } = renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() =>
      expect(captured.messageListProps?.onOpenWorkspaceMedia).toEqual(expect.any(Function)),
    );
    act(() => {
      captured.messageListProps?.onOpenWorkspaceMedia?.(staleFile);
    });
    await waitFor(() => expect(captured.loadWorkspaceFile).toHaveBeenCalledTimes(1));

    act(() => {
      const nextSession = {
        ...createSession(),
        accessToken: "next-access-token",
        runtimeGeneration: 2,
      };
      useWorkspaceAuthStore.setState({
        sessions: [nextSession],
        currentAccountId: nextSession.accountId,
        runtimeGeneration: 2,
      });
    });
    await act(async () => {
      staleImage.resolve({
        blob: new Blob(["stale-image"], { type: "image/png" }),
        headers: new Headers(),
      });
      await staleImage.promise;
    });

    expect(useMediaViewerStore.getState().isOpen).toBe(false);
    expect(createObjectURL).not.toHaveBeenCalled();

    unmount();
    createObjectURL.mockRestore();
  });

  it("ignores an old gallery result after a new gallery opens", async () => {
    const oldImage = createDeferred<{ blob: Blob; headers: Headers }>();
    const newImage = createDeferred<{ blob: Blob; headers: Headers }>();
    const createObjectURL = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:workspace-gallery-new");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const oldFile = {
      kind: "media" as const,
      href: "urn:image:cccccccc-cccc-4ccc-8ccc-cccccccccccc?name=old.png",
      fileUuid: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      name: "old.png",
      contentType: "image/png",
      mediaKind: "image" as const,
    };
    const newFile = {
      kind: "media" as const,
      href: "urn:image:dddddddd-dddd-4ddd-8ddd-dddddddddddd?name=new.png",
      fileUuid: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      name: "new.png",
      contentType: "image/png",
      mediaKind: "image" as const,
    };
    captured.loadWorkspaceFile.mockImplementation((options: { fileUuid: string }) =>
      options.fileUuid === oldFile.fileUuid ? oldImage.promise : newImage.promise,
    );

    const { unmount } = renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() =>
      expect(captured.messageListProps?.onOpenWorkspaceMedia).toEqual(expect.any(Function)),
    );
    act(() => {
      captured.messageListProps?.onOpenWorkspaceMedia?.(oldFile);
    });
    await waitFor(() => expect(captured.loadWorkspaceFile).toHaveBeenCalledTimes(1));

    act(() => {
      captured.messageListProps?.onOpenWorkspaceMedia?.(newFile);
    });
    await waitFor(() => expect(captured.loadWorkspaceFile).toHaveBeenCalledTimes(2));

    await act(async () => {
      oldImage.resolve({
        blob: new Blob(["old-image"], { type: "image/png" }),
        headers: new Headers(),
      });
      await oldImage.promise;
    });
    expect(useMediaViewerStore.getState().isOpen).toBe(false);
    expect(createObjectURL).not.toHaveBeenCalled();

    await act(async () => {
      newImage.resolve({
        blob: new Blob(["new-image"], { type: "image/png" }),
        headers: new Headers(),
      });
      await newImage.promise;
    });
    await waitFor(() => {
      expect(useMediaViewerStore.getState().isOpen).toBe(true);
      expect(useMediaViewerStore.getState().items[0]?.workspaceFile?.fileUuid).toBe(
        newFile.fileUuid,
      );
    });
    expect(createObjectURL).toHaveBeenCalledTimes(1);

    unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:workspace-gallery-new");
    createObjectURL.mockRestore();
    revokeObjectURL.mockRestore();
  });

  it("aborts an in-flight Workspace viewer fetch when the runtime context changes", async () => {
    let viewerSignal: AbortSignal | undefined;
    captured.loadWorkspaceFile.mockImplementation((requestOptions: { signal?: AbortSignal }) => {
      viewerSignal = requestOptions.signal;
      return new Promise((_, reject) => {
        requestOptions.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    });

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() =>
      expect(captured.messageListProps?.onOpenWorkspaceMedia).toEqual(expect.any(Function)),
    );
    act(() => {
      captured.messageListProps?.onOpenWorkspaceMedia?.({
        kind: "media",
        href: "urn:image:44444444-4444-4444-8444-444444444444?name=screen.png&content_type=image%2Fpng",
        fileUuid: "44444444-4444-4444-8444-444444444444",
        name: "screen.png",
        contentType: "image/png",
        mediaKind: "image",
      });
    });

    await waitFor(() => {
      expect(captured.loadWorkspaceFile).toHaveBeenCalledTimes(1);
      expect(viewerSignal).toBeInstanceOf(AbortSignal);
      expect(viewerSignal?.aborted).toBe(false);
    });

    act(() => {
      const nextSession = {
        ...createSession(),
        accessToken: "next-access-token",
        runtimeGeneration: 2,
      };
      useWorkspaceAuthStore.setState({
        sessions: [nextSession],
        currentAccountId: nextSession.accountId,
        runtimeGeneration: 2,
      });
    });

    await waitFor(() => {
      expect(viewerSignal?.aborted).toBe(true);
    });
    expect(useMediaViewerStore.getState().isOpen).toBe(false);
  });

  it("reports unsupported Workspace media preview through the explicit fallback callback", async () => {
    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${STREAM_UUID}/topic/${TOPIC_UUID}`,
    );

    await waitFor(() =>
      expect(captured.messageListProps?.onOpenUnsupportedFilePreview).toEqual(expect.any(Function)),
    );
    act(() => {
      captured.messageListProps?.onOpenUnsupportedFilePreview?.({
        kind: "media",
        href: "urn:image:44444444-4444-4444-8444-444444444444?name=screen.png",
        fileUuid: "44444444-4444-4444-8444-444444444444",
        name: "screen.png",
        contentType: "image/png",
        mediaKind: "image",
      });
    });

    expect(
      await screen.findByText(
        "Workspace media preview is not connected yet. Download the file instead.",
      ),
    ).toBeInTheDocument();
    expect(captured.downloadWorkspaceFile).not.toHaveBeenCalled();
  });

  it("maps Workspace direct private header view to the direct header props", async () => {
    const session = createSession();
    const ownerKey = workspaceRuntimeOwnerKey(session);
    useMessengerStore.getState().clear();
    useMessengerStore.getState().startBootstrap(ownerKey);
    useMessengerStore
      .getState()
      .replaceBootstrapState(ownerKey, createDirectPrivateBootstrapPayload());

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${DIRECT_STREAM_UUID}`,
    );

    expect(await screen.findByTestId("chat-header")).toBeInTheDocument();
    expect(captured.channelHeaderProps).toBeNull();
    expect(captured.directHeaderProps?.partner).toEqual({
      name: "Bob Reed",
      avatarUrl: null,
      presenceState: "idle",
    });
    expect(captured.directHeaderProps?.rightPanelLabel).toBe(t("info.partnerInfo"));
    expect(captured.directHeaderProps?.onOpenPartnerProfile).toEqual(expect.any(Function));
    expect(captured.directHeaderProps).not.toHaveProperty("participantsCount");
    expect(captured.directHeaderProps).not.toHaveProperty("onlineCount");
  });

  it("shows the direct header for a private two-member stream without a direct user", async () => {
    const session = createSession();
    const ownerKey = workspaceRuntimeOwnerKey(session);
    const payload = createBootstrapPayload();
    const stream = payload.streams[0]!;
    useMessengerStore.getState().clear();
    useMessengerStore.getState().startBootstrap(ownerKey);
    useMessengerStore.getState().replaceBootstrapState(ownerKey, {
      ...payload,
      streams: [{ ...stream, audience: "private", isPrivate: true, directUserUuid: null }],
    });

    renderWorkspaceChatPageWithShellContexts(`/org/org-a/project/project-a/stream/${STREAM_UUID}`);

    expect(await screen.findByTestId("chat-header")).toBeInTheDocument();
    expect(captured.channelHeaderProps).toBeNull();
    expect(captured.directHeaderProps?.partner).toMatchObject({ name: "Bob Reed" });
  });

  it("opens the partner profile in the right panel from the direct header", async () => {
    const session = createSession();
    const ownerKey = workspaceRuntimeOwnerKey(session);
    const openWorkspaceUserProfile = vi.fn();
    useMessengerStore.getState().clear();
    useMessengerStore.getState().startBootstrap(ownerKey);
    useMessengerStore
      .getState()
      .replaceBootstrapState(ownerKey, createDirectPrivateBootstrapPayload());

    renderWorkspaceChatPageWithShellContexts(
      `/org/org-a/project/project-a/stream/${DIRECT_STREAM_UUID}`,
      { openWorkspaceUserProfile },
    );

    expect(await screen.findByTestId("chat-header")).toBeInTheDocument();

    act(() => {
      captured.directHeaderProps?.onOpenPartnerProfile?.();
    });

    expect(openWorkspaceUserProfile).toHaveBeenCalledWith(USER_B_UUID);
  });

  it("keeps old chat routes in a controlled Workspace state", () => {
    renderWithProviders(<ChatPage />, {
      route: "/stream/general/topic/roadmap",
    });

    expect(screen.getByText("This chat link is invalid")).toBeInTheDocument();
    expect(captured.composerProps?.readOnlyReason).toBe(
      "Sending is not available from this chat link yet.",
    );
    expect(captured.messageListProps).toBeNull();
    expect(captured.loadWorkspaceMessages).not.toHaveBeenCalled();
  });
});
