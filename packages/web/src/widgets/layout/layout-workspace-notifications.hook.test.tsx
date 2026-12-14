import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useWorkspaceNotificationOwners } from "~/app/workspace-session/workspace-session-notifications.hook";
import type { WorkspaceConversationMetadata } from "~/applications/messenger/model/chats/messenger-conversation-metadata.lib";
import { useMessengerStore } from "~/applications/messenger/model/chats/messenger.model";
import { conversationIdForTopic } from "~/applications/messenger/model/messenger-ids.lib";
import type {
  MessengerStream,
  MessengerTopic,
} from "~/applications/messenger/model/messenger.types";
import { useMessengerBackgroundProjectionStore } from "~/applications/messenger/runtime/sync/messenger-background-projection.model";
import type {
  MessengerBackgroundNotificationCandidate,
  MessengerBackgroundProjection,
  MessengerBackgroundMessageIdSnapshot,
} from "~/applications/messenger/runtime/sync/messenger-background-projection.model";
import type { WorkspaceAuthSession } from "~/entities/workspace-auth/workspace-auth.model";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { useSettingsStore } from "~/features/settings/settings.model";
import { t } from "~/i18n/i18n";
import type { NotificationOptions } from "~/platform/notifications/notifications";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import { clearNotifiedMessageIds } from "~/shared/lib/notification-dedup.lib";
import type { shouldWorkspaceDesktopNotify } from "~/shared/lib/workspace-desktop-notifications.lib";
import { workspaceMessengerTopicRoute } from "~/shared/lib/workspace-messenger-route.lib";
import { useLayoutWorkspaceNotifications as useNotificationEffects } from "./layout-workspace-notifications.hook";
import { clearNotificationAggregateRegistry } from "./notification-aggregate-registry.lib";

// Exercise the real session-to-shell binding while keeping platform effects mocked.
function useLayoutWorkspaceNotifications(
  options: Omit<Parameters<typeof useNotificationEffects>[0], "owners">,
): void {
  const owners = useWorkspaceNotificationOwners();
  useNotificationEffects({ ...options, owners });
}

/** A route that is not the candidates' conversation, so the on-screen rule never fires. */
const OTHER_CONVERSATION_PATHNAME = "/org/org/project/project/messenger";

const showNotificationMock = vi.hoisted(() =>
  vi.fn<(options: NotificationOptions) => Promise<boolean>>(() => Promise.resolve(true)),
);
const closeNotificationMock = vi.hoisted(() =>
  vi.fn<(tag: string) => Promise<void>>(() => Promise.resolve()),
);
const playNotificationSoundMock = vi.hoisted(() => vi.fn());
const requestAttentionMock = vi.hoisted(() => vi.fn());
const isElectronDarwinMock = vi.hoisted(() => vi.fn(() => false));
const resolveCachedWorkspaceUserMock = vi.hoisted(() =>
  vi.fn(() => Promise.resolve({ displayName: "Alice" })),
);
const shouldWorkspaceDesktopNotifyMock = vi.hoisted(() =>
  vi.fn<typeof shouldWorkspaceDesktopNotify>(() => ({ notify: true, trigger: "dm" })),
);
const closeReadMessageNotificationsMock = vi.hoisted(() => vi.fn());
interface WorkspaceConversationMetadataInput {
  ownerKey: string;
  streamUuid: string;
  topicUuid: string;
}

/** No cached catalog by default, the way an IndexedDB that was never written answers. */
const resolveConversationMetadataMock = vi.hoisted(() =>
  vi.fn<(input: WorkspaceConversationMetadataInput) => Promise<WorkspaceConversationMetadata>>(() =>
    Promise.resolve({ stream: null, topic: null }),
  ),
);

vi.mock("~/platform/notifications/notifications", () => ({
  notificationService: {
    show: (...args: Parameters<typeof showNotificationMock>) => showNotificationMock(...args),
    closeByTag: (...args: Parameters<typeof closeNotificationMock>) =>
      closeNotificationMock(...args),
  },
}));

vi.mock("~/shared/lib/notification-sound", () => ({
  playNotificationSound: (...args: Parameters<typeof playNotificationSoundMock>) =>
    playNotificationSoundMock(...args),
}));

vi.mock("~/platform/desktop/os-integration", () => ({
  osIntegration: {
    requestAttention: (...args: Parameters<typeof requestAttentionMock>) =>
      requestAttentionMock(...args),
  },
}));

vi.mock("~/shared/lib/electron", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isElectronDarwin: isElectronDarwinMock,
}));

vi.mock("~/applications/messenger/model/chats/messenger-conversation-metadata.lib", () => ({
  resolveWorkspaceConversationMetadata: (
    ...args: Parameters<typeof resolveConversationMetadataMock>
  ) => resolveConversationMetadataMock(...args),
}));

vi.mock("~/modules/users/users-runtime", () => ({
  resolveCachedWorkspaceUser: (...args: Parameters<typeof resolveCachedWorkspaceUserMock>) =>
    resolveCachedWorkspaceUserMock(...args),
}));

vi.mock("~/shared/lib/workspace-desktop-notifications.lib", () => ({
  shouldWorkspaceDesktopNotify: (...args: Parameters<typeof shouldWorkspaceDesktopNotifyMock>) =>
    shouldWorkspaceDesktopNotifyMock(...args),
}));

vi.mock("~/shared/lib/unexpected-error.lib", () => ({
  reportUnexpectedError: vi.fn(),
}));

vi.mock("./layout-notification-tags.lib", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("./layout-notification-tags.lib");

  return {
    ...actual,
    closeReadMessageNotifications: (
      ...args: Parameters<typeof closeReadMessageNotificationsMock>
    ) => closeReadMessageNotificationsMock(...args),
  };
});

function createSession(
  suffix: string,
  overrides: Partial<WorkspaceAuthSession> = {},
): WorkspaceAuthSession {
  return {
    accountId: `account-${suffix}`,
    instanceId: `instance-${suffix}`,
    organizationId: `organization-${suffix}`,
    organizationOrigin: `https://workspace-${suffix}.example.com`,
    projectId: `project-${suffix}`,
    userUuid: `user-${suffix}`,
    login: `${suffix}@example.com`,
    accessToken: `token-${suffix}`,
    refreshToken: `refresh-${suffix}`,
    runtimeGeneration: 1,
    profile: {
      uuid: `user-${suffix}`,
      username: `user-${suffix}`,
      firstName: suffix,
      lastName: null,
      email: `${suffix}@example.com`,
    },
    ...overrides,
  };
}

function createMessageSnapshot(
  ownerKey: string,
  messageUuid: string,
  overrides: Partial<MessengerBackgroundMessageIdSnapshot> = {},
): MessengerBackgroundMessageIdSnapshot {
  return {
    ownerKey,
    messageUuid,
    streamUuid: "stream-1",
    topicUuid: "topic-1",
    authorUuid: "author-1",
    isOwn: false,
    read: false,
    epochVersion: 1,
    createdAt: "2026-07-07T10:00:00.000Z",
    updatedAt: "2026-07-07T10:00:00.000Z",
    observedAt: 1,
    deletedAt: null,
    ...overrides,
  };
}

function createCandidate(
  ownerKey: string,
  messageUuid: string,
  overrides: Partial<MessengerBackgroundNotificationCandidate> = {},
): MessengerBackgroundNotificationCandidate {
  return {
    ownerKey,
    organizationId: "organization",
    projectId: "project",
    epochVersion: 1,
    messageUuid,
    streamUuid: "stream-1",
    topicUuid: "topic-1",
    authorUuid: "author-1",
    isOwn: false,
    read: false,
    createdAt: "2026-07-07T10:00:00.000Z",
    previewText: `Preview for ${messageUuid}`,
    audience: "private",
    streamName: "Direct chat",
    topicName: null,
    messageRoute: `/messages/${ownerKey}/${messageUuid}`,
    streamRoute: `/streams/${ownerKey}/stream-1`,
    topicRoute: `/topics/${ownerKey}/topic-1`,
    streamConversationId: `dm:${ownerKey}`,
    topicConversationId: `topic:${ownerKey}`,
    streamNotificationMode: null,
    topicNotificationMode: null,
    observedAt: 1,
    ...overrides,
  };
}

function createProjection(
  ownerKey: string,
  options: {
    notificationCandidates?: MessengerBackgroundNotificationCandidate[];
    messageIdSnapshotsById?: Record<string, MessengerBackgroundMessageIdSnapshot>;
    streamSnapshotsById?: MessengerBackgroundProjection["streamSnapshotsById"];
    topicSnapshotsById?: MessengerBackgroundProjection["topicSnapshotsById"];
  } = {},
): MessengerBackgroundProjection {
  return {
    ownerKey,
    lastEpochVersion: 1,
    unreadByFolderId: {},
    unreadByFolderItemId: {},
    streamSnapshotsById: options.streamSnapshotsById ?? {},
    topicSnapshotsById: options.topicSnapshotsById ?? {},
    folderSnapshotsById: {},
    folderItemSnapshotsById: {},
    folderItemTopologyById: {},
    messageIdSnapshotsById: options.messageIdSnapshotsById ?? {},
    recentEvents: [],
    notificationCandidates: options.notificationCandidates ?? [],
  };
}

describe("useLayoutWorkspaceNotifications", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isElectronDarwinMock.mockReturnValue(false);
    resolveConversationMetadataMock.mockResolvedValue({ stream: null, topic: null });
    clearNotifiedMessageIds();
    clearNotificationAggregateRegistry();
    useWorkspaceAuthStore.setState({
      sessions: [],
      currentAccountId: null,
      runtimeGeneration: 0,
    });
    useSettingsStore.setState({ notificationSound: "none", dockBounceEnabled: true });
    useMessengerBackgroundProjectionStore.getState().clear();
    useMessengerStore.getState().clear();
  });

  afterEach(() => {
    clearNotifiedMessageIds();
    clearNotificationAggregateRegistry();
    useWorkspaceAuthStore.setState({
      sessions: [],
      currentAccountId: null,
      runtimeGeneration: 0,
    });
    useSettingsStore.setState({ notificationSound: "none" });
    useMessengerBackgroundProjectionStore.getState().clear();
    useMessengerStore.getState().clear();
  });

  it("shows owner-scoped notifications and opens the background owner's topic", async () => {
    const sessionA = createSession("a");
    const sessionB = createSession("b");
    const ownerKeyA = workspaceRuntimeOwnerKey(sessionA);
    const ownerKeyB = workspaceRuntimeOwnerKey(sessionB);
    const sharedMessageUuid = "shared-message";
    const navigate = vi.fn();

    useWorkspaceAuthStore.setState({
      sessions: [sessionA, sessionB],
      currentAccountId: sessionA.accountId,
      runtimeGeneration: 1,
    });
    useMessengerBackgroundProjectionStore.setState({
      projectionsByOwnerKey: {
        [ownerKeyA]: createProjection(ownerKeyA, {
          notificationCandidates: [
            createCandidate(ownerKeyA, sharedMessageUuid, {
              observedAt: 1,
              messageRoute: "/messages/owner-a/shared-message",
            }),
          ],
          messageIdSnapshotsById: {
            [sharedMessageUuid]: createMessageSnapshot(ownerKeyA, sharedMessageUuid),
          },
        }),
        [ownerKeyB]: createProjection(ownerKeyB, {
          notificationCandidates: [
            createCandidate(ownerKeyB, sharedMessageUuid, {
              observedAt: 2,
              messageRoute: "/messages/owner-b/shared-message",
            }),
          ],
          messageIdSnapshotsById: {
            [sharedMessageUuid]: createMessageSnapshot(ownerKeyB, sharedMessageUuid),
          },
        }),
      },
    });

    renderHook(() =>
      useLayoutWorkspaceNotifications({
        enabled: true,
        navigate,
        pathname: OTHER_CONVERSATION_PATHNAME,
      }),
    );

    await waitFor(() => {
      expect(showNotificationMock).toHaveBeenCalledTimes(2);
    });
    expect(showNotificationMock).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        clickRoute: `/topics/${ownerKeyA}/topic-1`,
        tag: expect.stringContaining(ownerKeyA),
      }),
    );
    expect(showNotificationMock).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        clickRoute: `/topics/${ownerKeyB}/topic-1`,
        tag: expect.stringContaining(ownerKeyB),
      }),
    );
    expect(resolveCachedWorkspaceUserMock).toHaveBeenCalledTimes(2);
    expect(shouldWorkspaceDesktopNotifyMock).toHaveBeenCalledTimes(2);

    const backgroundNotification = showNotificationMock.mock.calls[1]?.[0];
    expect(backgroundNotification?.onClick).toEqual(expect.any(Function));
    backgroundNotification?.onClick?.();
    expect(navigate).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith(`/topics/${ownerKeyB}/topic-1`);
  });

  it("opens private and channel notifications in the topic", async () => {
    const privateSession = createSession("private");
    const channelSession = createSession("channel");
    const privateOwnerKey = workspaceRuntimeOwnerKey(privateSession);
    const channelOwnerKey = workspaceRuntimeOwnerKey(channelSession);
    const privateMessageUuid = "private-message";
    const channelMessageUuid = "channel-message";

    useWorkspaceAuthStore.setState({
      sessions: [privateSession, channelSession],
      currentAccountId: privateSession.accountId,
      runtimeGeneration: 1,
    });
    useMessengerBackgroundProjectionStore.setState({
      projectionsByOwnerKey: {
        [privateOwnerKey]: createProjection(privateOwnerKey, {
          notificationCandidates: [createCandidate(privateOwnerKey, privateMessageUuid)],
          messageIdSnapshotsById: {
            [privateMessageUuid]: createMessageSnapshot(privateOwnerKey, privateMessageUuid),
          },
        }),
        [channelOwnerKey]: createProjection(channelOwnerKey, {
          notificationCandidates: [
            createCandidate(channelOwnerKey, channelMessageUuid, {
              audience: "channel",
              streamName: "General",
              topicName: "Bugs",
              streamNotificationMode: "all_messages",
            }),
          ],
          messageIdSnapshotsById: {
            [channelMessageUuid]: createMessageSnapshot(channelOwnerKey, channelMessageUuid),
          },
        }),
      },
    });

    renderHook(() =>
      useLayoutWorkspaceNotifications({
        enabled: true,
        navigate: vi.fn(),
        pathname: OTHER_CONVERSATION_PATHNAME,
      }),
    );

    await waitFor(() => {
      expect(showNotificationMock).toHaveBeenCalledTimes(2);
    });
    expect(showNotificationMock).toHaveBeenCalledWith(
      expect.objectContaining({
        clickRoute: `/topics/${privateOwnerKey}/topic-1`,
      }),
    );
    expect(showNotificationMock).toHaveBeenCalledWith(
      expect.objectContaining({
        clickRoute: `/topics/${channelOwnerKey}/topic-1`,
      }),
    );
  });

  it("keeps the conversation route when notifications are aggregated", async () => {
    const session = createSession("aggregate");
    const ownerKey = workspaceRuntimeOwnerKey(session);
    const firstMessageUuid = "aggregate-first";
    const secondMessageUuid = "aggregate-second";
    const navigate = vi.fn();

    useWorkspaceAuthStore.setState({
      sessions: [session],
      currentAccountId: session.accountId,
      runtimeGeneration: 1,
    });
    useMessengerBackgroundProjectionStore.setState({
      projectionsByOwnerKey: {
        [ownerKey]: createProjection(ownerKey, {
          notificationCandidates: [
            createCandidate(ownerKey, firstMessageUuid, {
              observedAt: 1,
              messageRoute: "/message/aggregate-first",
            }),
            createCandidate(ownerKey, secondMessageUuid, {
              observedAt: 2,
              messageRoute: "/message/aggregate-second",
            }),
          ],
          messageIdSnapshotsById: {
            [firstMessageUuid]: createMessageSnapshot(ownerKey, firstMessageUuid),
            [secondMessageUuid]: createMessageSnapshot(ownerKey, secondMessageUuid, {
              observedAt: 2,
            }),
          },
        }),
      },
    });

    renderHook(() =>
      useLayoutWorkspaceNotifications({
        enabled: true,
        navigate,
        pathname: OTHER_CONVERSATION_PATHNAME,
      }),
    );

    await waitFor(() => {
      expect(showNotificationMock).toHaveBeenCalledTimes(2);
    });
    expect(showNotificationMock).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        clickRoute: `/topics/${ownerKey}/topic-1`,
      }),
    );
    expect(showNotificationMock).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        clickRoute: `/topics/${ownerKey}/topic-1`,
      }),
    );
    const aggregatedNotification = showNotificationMock.mock.calls[1]?.[0];
    expect(aggregatedNotification).toBeDefined();
    expect(aggregatedNotification?.onClick).toEqual(expect.any(Function));

    aggregatedNotification?.onClick?.();
    expect(closeNotificationMock).toHaveBeenCalledWith(`bucket:${ownerKey}::dm:${ownerKey}`);
    expect(navigate).toHaveBeenCalledWith(`/topics/${ownerKey}/topic-1`);

    const notificationActions = {
      show: showNotificationMock,
      closeByTag: closeNotificationMock,
    };
    const actualTags = await vi.importActual<Record<string, unknown>>(
      "./layout-notification-tags.lib",
    );
    const closeReadMessageNotifications = actualTags.closeReadMessageNotifications as (
      notifications: typeof notificationActions,
      messageUuids: string[],
      ownerKey: string,
    ) => void;
    closeReadMessageNotifications(notificationActions, [secondMessageUuid], ownerKey);
    closeReadMessageNotifications(notificationActions, [firstMessageUuid], ownerKey);

    expect(showNotificationMock).toHaveBeenCalledTimes(2);
  });

  it("closes read notifications only for the matching ownerKey", async () => {
    const sessionA = createSession("a");
    const sessionB = createSession("b");
    const ownerKeyA = workspaceRuntimeOwnerKey(sessionA);
    const ownerKeyB = workspaceRuntimeOwnerKey(sessionB);
    const sharedMessageUuid = "shared-message";

    useWorkspaceAuthStore.setState({
      sessions: [sessionA, sessionB],
      currentAccountId: sessionA.accountId,
      runtimeGeneration: 1,
    });
    useMessengerBackgroundProjectionStore.setState({
      projectionsByOwnerKey: {
        [ownerKeyA]: createProjection(ownerKeyA, {
          messageIdSnapshotsById: {
            [sharedMessageUuid]: createMessageSnapshot(ownerKeyA, sharedMessageUuid, {
              read: true,
            }),
          },
        }),
        [ownerKeyB]: createProjection(ownerKeyB, {
          messageIdSnapshotsById: {
            [sharedMessageUuid]: createMessageSnapshot(ownerKeyB, sharedMessageUuid, {
              read: false,
            }),
          },
        }),
      },
    });

    renderHook(() =>
      useLayoutWorkspaceNotifications({
        enabled: true,
        navigate: vi.fn(),
        pathname: OTHER_CONVERSATION_PATHNAME,
      }),
    );

    await waitFor(() => {
      expect(closeReadMessageNotificationsMock).toHaveBeenCalledTimes(1);
    });
    expect(closeReadMessageNotificationsMock).toHaveBeenCalledWith(
      expect.any(Object),
      [sharedMessageUuid],
      ownerKeyA,
    );
    expect(showNotificationMock).not.toHaveBeenCalled();
  });

  it("plays the selected app sound when desktop notification decision is notify:true", async () => {
    const session = createSession("sound");
    const ownerKey = workspaceRuntimeOwnerKey(session);
    const messageUuid = "sound-message";

    useWorkspaceAuthStore.setState({
      sessions: [session],
      currentAccountId: session.accountId,
      runtimeGeneration: 1,
    });
    useSettingsStore.setState({ notificationSound: "glass" });
    useMessengerBackgroundProjectionStore.setState({
      projectionsByOwnerKey: {
        [ownerKey]: createProjection(ownerKey, {
          notificationCandidates: [createCandidate(ownerKey, messageUuid)],
          messageIdSnapshotsById: {
            [messageUuid]: createMessageSnapshot(ownerKey, messageUuid),
          },
        }),
      },
    });

    renderHook(() =>
      useLayoutWorkspaceNotifications({
        enabled: true,
        navigate: vi.fn(),
        pathname: OTHER_CONVERSATION_PATHNAME,
      }),
    );

    await waitFor(() => {
      expect(showNotificationMock).toHaveBeenCalledTimes(1);
    });
    expect(playNotificationSoundMock).toHaveBeenCalledTimes(1);
    expect(playNotificationSoundMock).toHaveBeenCalledWith("glass");
    expect(requestAttentionMock).toHaveBeenCalledTimes(1);
    expect(showNotificationMock).toHaveBeenCalledWith(
      expect.objectContaining({
        silent: true,
      }),
    );
  });

  it.each([
    { macOS: true, enabled: false, attentionExpected: false },
    { macOS: true, enabled: true, attentionExpected: true },
    { macOS: false, enabled: false, attentionExpected: true },
  ])(
    "keeps banners and sound with Dock bounce enabled=$enabled on macOS=$macOS",
    async ({ macOS, enabled, attentionExpected }) => {
      const session = createSession("dock-bounce");
      const ownerKey = workspaceRuntimeOwnerKey(session);
      const messageUuid = "dock-bounce-message";
      useWorkspaceAuthStore.setState({
        sessions: [session],
        currentAccountId: session.accountId,
        runtimeGeneration: 1,
      });
      isElectronDarwinMock.mockReturnValue(macOS);
      useSettingsStore.setState({ notificationSound: "glass", dockBounceEnabled: enabled });
      useMessengerBackgroundProjectionStore.setState({
        projectionsByOwnerKey: {
          [ownerKey]: createProjection(ownerKey, {
            notificationCandidates: [createCandidate(ownerKey, messageUuid)],
            messageIdSnapshotsById: {
              [messageUuid]: createMessageSnapshot(ownerKey, messageUuid),
            },
          }),
        },
      });
      renderHook(() =>
        useLayoutWorkspaceNotifications({
          enabled: true,
          navigate: vi.fn(),
          pathname: OTHER_CONVERSATION_PATHNAME,
        }),
      );
      await waitFor(() => expect(playNotificationSoundMock).toHaveBeenCalledWith("glass"));
      expect(showNotificationMock).toHaveBeenCalledTimes(1);
      expect(requestAttentionMock).toHaveBeenCalledTimes(attentionExpected ? 1 : 0);
    },
  );

  it.each([
    { ownerEnabled: false, switchWhilePending: false },
    { ownerEnabled: true, switchWhilePending: false },
    { ownerEnabled: false, switchWhilePending: true },
    { ownerEnabled: true, switchWhilePending: true },
  ])(
    "uses the notification owner's Dock setting (enabled=$ownerEnabled, pending switch=$switchWhilePending)",
    async ({ ownerEnabled, switchWhilePending }) => {
      const sessionA = createSession("dock-owner-a");
      const sessionB = createSession("dock-owner-b");
      const ownerKey = workspaceRuntimeOwnerKey(sessionA);
      const messageUuid = "owner-dock-message";
      useWorkspaceAuthStore.setState({
        sessions: [sessionA, sessionB],
        currentAccountId: sessionA.accountId,
        runtimeGeneration: 1,
      });
      useSettingsStore.getState().setDockBounceEnabled(ownerEnabled);
      useWorkspaceAuthStore.setState({ currentAccountId: sessionB.accountId });
      useSettingsStore.getState().setDockBounceEnabled(!ownerEnabled);
      isElectronDarwinMock.mockReturnValue(true);

      let finishAuthorLookup: ((author: { displayName: string }) => void) | undefined;
      if (switchWhilePending) {
        useWorkspaceAuthStore.setState({ currentAccountId: sessionA.accountId });
        resolveCachedWorkspaceUserMock.mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finishAuthorLookup = resolve;
            }),
        );
      }
      useMessengerBackgroundProjectionStore.setState({
        projectionsByOwnerKey: {
          [ownerKey]: createProjection(ownerKey, {
            notificationCandidates: [createCandidate(ownerKey, messageUuid)],
            messageIdSnapshotsById: {
              [messageUuid]: createMessageSnapshot(ownerKey, messageUuid),
            },
          }),
        },
      });
      renderHook(() =>
        useLayoutWorkspaceNotifications({
          enabled: true,
          navigate: vi.fn(),
          pathname: OTHER_CONVERSATION_PATHNAME,
        }),
      );
      if (switchWhilePending) {
        await waitFor(() => expect(finishAuthorLookup).toBeDefined());
        await act(async () => {
          useWorkspaceAuthStore.setState({ currentAccountId: sessionB.accountId });
          finishAuthorLookup?.({ displayName: "Alice" });
          await Promise.resolve();
        });
      }
      await waitFor(() => expect(showNotificationMock).toHaveBeenCalledTimes(1));
      expect(requestAttentionMock).toHaveBeenCalledTimes(ownerEnabled ? 1 : 0);
    },
  );

  it('keeps the desktop notification silent and skips app sound when notificationSound is "none"', async () => {
    const session = createSession("silent");
    const ownerKey = workspaceRuntimeOwnerKey(session);
    const messageUuid = "silent-message";

    useWorkspaceAuthStore.setState({
      sessions: [session],
      currentAccountId: session.accountId,
      runtimeGeneration: 1,
    });
    useSettingsStore.setState({ notificationSound: "none" });
    useMessengerBackgroundProjectionStore.setState({
      projectionsByOwnerKey: {
        [ownerKey]: createProjection(ownerKey, {
          notificationCandidates: [createCandidate(ownerKey, messageUuid)],
          messageIdSnapshotsById: {
            [messageUuid]: createMessageSnapshot(ownerKey, messageUuid),
          },
        }),
      },
    });

    renderHook(() =>
      useLayoutWorkspaceNotifications({
        enabled: true,
        navigate: vi.fn(),
        pathname: OTHER_CONVERSATION_PATHNAME,
      }),
    );

    await waitFor(() => {
      expect(showNotificationMock).toHaveBeenCalledTimes(1);
    });
    expect(showNotificationMock).toHaveBeenCalledWith(
      expect.objectContaining({
        silent: true,
      }),
    );
    expect(playNotificationSoundMock).not.toHaveBeenCalled();
    expect(requestAttentionMock).toHaveBeenCalledTimes(1);
  });

  it("does not show a desktop notification or play app sound when decision is notify:false", async () => {
    const session = createSession("blocked");
    const ownerKey = workspaceRuntimeOwnerKey(session);
    const messageUuid = "blocked-message";

    shouldWorkspaceDesktopNotifyMock.mockReturnValueOnce({ notify: false, trigger: "stream" });
    useWorkspaceAuthStore.setState({
      sessions: [session],
      currentAccountId: session.accountId,
      runtimeGeneration: 1,
    });
    useSettingsStore.setState({ notificationSound: "glass" });
    useMessengerBackgroundProjectionStore.setState({
      projectionsByOwnerKey: {
        [ownerKey]: createProjection(ownerKey, {
          notificationCandidates: [createCandidate(ownerKey, messageUuid)],
          messageIdSnapshotsById: {
            [messageUuid]: createMessageSnapshot(ownerKey, messageUuid),
          },
        }),
      },
    });

    renderHook(() =>
      useLayoutWorkspaceNotifications({
        enabled: true,
        navigate: vi.fn(),
        pathname: OTHER_CONVERSATION_PATHNAME,
      }),
    );

    await waitFor(() => {
      expect(shouldWorkspaceDesktopNotifyMock).toHaveBeenCalledTimes(1);
    });
    expect(showNotificationMock).not.toHaveBeenCalled();
    expect(playNotificationSoundMock).not.toHaveBeenCalled();
    expect(requestAttentionMock).not.toHaveBeenCalled();
  });

  it("passes the backend notification gate to the final policy before all effects", async () => {
    const session = createSession("provider-gate");
    const ownerKey = workspaceRuntimeOwnerKey(session);
    const messageUuid = "provider-gate-message";

    shouldWorkspaceDesktopNotifyMock.mockImplementationOnce(({ message }) => ({
      notify: message.notificationEligible !== false,
      trigger: "dm",
    }));
    useWorkspaceAuthStore.setState({
      sessions: [session],
      currentAccountId: session.accountId,
      runtimeGeneration: 1,
    });
    useSettingsStore.setState({ notificationSound: "glass" });
    useMessengerBackgroundProjectionStore.setState({
      projectionsByOwnerKey: {
        [ownerKey]: createProjection(ownerKey, {
          notificationCandidates: [
            createCandidate(ownerKey, messageUuid, {
              notificationEligible: false,
              liveEffectPolicyReason: "provider_gate_closed",
            }),
          ],
          messageIdSnapshotsById: {
            [messageUuid]: createMessageSnapshot(ownerKey, messageUuid),
          },
        }),
      },
    });

    renderHook(() =>
      useLayoutWorkspaceNotifications({
        enabled: true,
        navigate: vi.fn(),
        pathname: OTHER_CONVERSATION_PATHNAME,
      }),
    );

    await waitFor(() => {
      expect(shouldWorkspaceDesktopNotifyMock).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.objectContaining({ notificationEligible: false }),
        }),
      );
    });
    expect(showNotificationMock).not.toHaveBeenCalled();
    expect(playNotificationSoundMock).not.toHaveBeenCalled();
    expect(requestAttentionMock).not.toHaveBeenCalled();
  });

  it("defers a fresh unknown candidate until stream metadata can resolve the audience", async () => {
    const session = createSession("deferred");
    const ownerKey = workspaceRuntimeOwnerKey(session);
    const messageUuid = "deferred-message";
    const deferredCandidate = createCandidate(ownerKey, messageUuid, {
      audience: "unknown",
      streamName: null,
      streamNotificationMode: null,
      topicNotificationMode: null,
      // Inside the grace window: the wait is for a stream event milliseconds behind
      // the message, not for one that may never come.
      observedAt: Date.now(),
    });

    useWorkspaceAuthStore.setState({
      sessions: [session],
      currentAccountId: session.accountId,
      runtimeGeneration: 1,
    });
    useMessengerBackgroundProjectionStore.setState({
      projectionsByOwnerKey: {
        [ownerKey]: createProjection(ownerKey, {
          notificationCandidates: [deferredCandidate],
          messageIdSnapshotsById: {
            [messageUuid]: createMessageSnapshot(ownerKey, messageUuid),
          },
        }),
      },
    });

    renderHook(() =>
      useLayoutWorkspaceNotifications({
        enabled: true,
        navigate: vi.fn(),
        pathname: OTHER_CONVERSATION_PATHNAME,
      }),
    );

    expect(showNotificationMock).not.toHaveBeenCalled();
    expect(shouldWorkspaceDesktopNotifyMock).not.toHaveBeenCalled();

    useMessengerBackgroundProjectionStore.setState({
      projectionsByOwnerKey: {
        [ownerKey]: createProjection(ownerKey, {
          notificationCandidates: [deferredCandidate],
          messageIdSnapshotsById: {
            [messageUuid]: createMessageSnapshot(ownerKey, messageUuid),
          },
          streamSnapshotsById: {
            "stream-1": {
              ownerKey,
              streamUuid: "stream-1",
              streamName: "Direct chat",
              unreadCount: 1,
              notificationMode: "mentions_only",
              isPrivate: true,
              lastMessageUuid: messageUuid,
              isArchived: false,
              epochVersion: 1,
              updatedAt: "2026-07-07T10:00:00.000Z",
              observedAt: 2,
            },
          },
        }),
      },
    });

    await waitFor(() => {
      expect(showNotificationMock).toHaveBeenCalledTimes(1);
    });
    expect(shouldWorkspaceDesktopNotifyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.objectContaining({
          kind: "dm",
          streamNotificationMode: "mentions_only",
        }),
      }),
    );
  });

  it.each([true, false])(
    "uses active catalog metadata only for its owner (matches: %s)",
    async (sameOwner) => {
      const session = createSession("active-metadata");
      const ownerKey = workspaceRuntimeOwnerKey(session);
      const messageUuid = "active-metadata-message";

      useWorkspaceAuthStore.setState({
        sessions: [session],
        currentAccountId: session.accountId,
        runtimeGeneration: 1,
      });
      useMessengerStore.setState({
        ownerKey: sameOwner ? ownerKey : "another-owner",
        streamsById: {
          "stream-1": {
            uuid: "stream-1",
            name: "Sandbox",
            isPrivate: false,
            notificationMode: "mentions_only",
          } as MessengerStream,
        },
        topicsById: {
          "topic-1": {
            uuid: "topic-1",
            streamUuid: "stream-1",
            name: "Unread race",
            isDefault: false,
            notificationMode: "follow",
          } as MessengerTopic,
        },
      });
      useMessengerBackgroundProjectionStore.setState({
        projectionsByOwnerKey: {
          [ownerKey]: createProjection(ownerKey, {
            notificationCandidates: [
              createCandidate(ownerKey, messageUuid, {
                audience: "unknown",
                streamName: null,
                topicName: null,
                streamNotificationMode: null,
                topicNotificationMode: null,
                observedAt: Date.now(),
              }),
            ],
            messageIdSnapshotsById: {
              [messageUuid]: createMessageSnapshot(ownerKey, messageUuid),
            },
          }),
        },
      });

      renderHook(() =>
        useLayoutWorkspaceNotifications({
          enabled: true,
          navigate: vi.fn(),
          pathname: OTHER_CONVERSATION_PATHNAME,
        }),
      );

      if (!sameOwner) {
        expect(shouldWorkspaceDesktopNotifyMock).not.toHaveBeenCalled();
        expect(showNotificationMock).not.toHaveBeenCalled();
        return;
      }

      await waitFor(() => {
        expect(showNotificationMock).toHaveBeenCalledTimes(1);
      });
      expect(shouldWorkspaceDesktopNotifyMock).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.objectContaining({
            kind: "stream",
            streamNotificationMode: "mentions_only",
            topicNotificationMode: "follow",
          }),
        }),
      );
      expect(showNotificationMock).toHaveBeenCalledWith(
        expect.objectContaining({ title: expect.stringContaining("Sandbox") }),
      );
    },
  );

  it("prefers confirmed active notification modes over stale projection snapshots", async () => {
    const session = createSession("active-mode");
    const ownerKey = workspaceRuntimeOwnerKey(session);
    const messageUuid = "active-mode-message";

    useWorkspaceAuthStore.setState({
      sessions: [session],
      currentAccountId: session.accountId,
      runtimeGeneration: 1,
    });
    useMessengerStore.setState({
      ownerKey,
      streamsById: {
        "stream-1": {
          uuid: "stream-1",
          name: "Sandbox",
          isPrivate: false,
          notificationMode: "muted",
        } as MessengerStream,
      },
      topicsById: {
        "topic-1": {
          uuid: "topic-1",
          streamUuid: "stream-1",
          name: "Unread race",
          isDefault: false,
          notificationMode: "default",
        } as MessengerTopic,
      },
    });
    useMessengerBackgroundProjectionStore.setState({
      projectionsByOwnerKey: {
        [ownerKey]: createProjection(ownerKey, {
          notificationCandidates: [
            createCandidate(ownerKey, messageUuid, {
              audience: "channel",
              streamNotificationMode: "all_messages",
              topicNotificationMode: "follow",
            }),
          ],
          messageIdSnapshotsById: {
            [messageUuid]: createMessageSnapshot(ownerKey, messageUuid),
          },
          streamSnapshotsById: {
            "stream-1": {
              ...createStreamSnapshot(ownerKey),
              streamName: "Sandbox",
              notificationMode: "all_messages",
              isPrivate: false,
            },
          },
          topicSnapshotsById: {
            "topic-1": {
              ownerKey,
              topicUuid: "topic-1",
              streamUuid: "stream-1",
              topicName: "Unread race",
              unreadCount: 1,
              notificationMode: "follow",
              lastMessageUuid: messageUuid,
              isDefault: false,
              isDone: false,
              epochVersion: 1,
              updatedAt: "2026-07-07T10:00:00.000Z",
              observedAt: 2,
            },
          },
        }),
      },
    });

    renderHook(() =>
      useLayoutWorkspaceNotifications({
        enabled: true,
        navigate: vi.fn(),
        pathname: OTHER_CONVERSATION_PATHNAME,
      }),
    );

    await waitFor(() => expect(shouldWorkspaceDesktopNotifyMock).toHaveBeenCalled());
    expect(shouldWorkspaceDesktopNotifyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.objectContaining({
          streamNotificationMode: "muted",
          topicNotificationMode: "default",
        }),
      }),
    );
  });

  it("retries a deferred candidate when only active catalog metadata arrives", async () => {
    const session = createSession("active-metadata-retry");
    const ownerKey = workspaceRuntimeOwnerKey(session);
    const messageUuid = "active-metadata-retry-message";
    const candidate = createCandidate(ownerKey, messageUuid, {
      audience: "unknown",
      streamName: null,
      topicName: null,
      streamNotificationMode: null,
      topicNotificationMode: null,
      observedAt: Date.now(),
    });

    useWorkspaceAuthStore.setState({
      sessions: [session],
      currentAccountId: session.accountId,
      runtimeGeneration: 1,
    });
    useMessengerBackgroundProjectionStore.setState({
      projectionsByOwnerKey: {
        [ownerKey]: createProjection(ownerKey, {
          notificationCandidates: [candidate],
          messageIdSnapshotsById: {
            [messageUuid]: createMessageSnapshot(ownerKey, messageUuid),
          },
        }),
      },
    });

    renderHook(() =>
      useLayoutWorkspaceNotifications({
        enabled: true,
        navigate: vi.fn(),
        pathname: OTHER_CONVERSATION_PATHNAME,
      }),
    );
    await Promise.resolve();
    expect(showNotificationMock).not.toHaveBeenCalled();

    useMessengerStore.setState({
      ownerKey,
      streamsById: {
        "stream-1": {
          uuid: "stream-1",
          name: "Sandbox",
          isPrivate: false,
          notificationMode: "mentions_only",
        } as MessengerStream,
      },
      topicsById: {
        "topic-1": {
          uuid: "topic-1",
          streamUuid: "stream-1",
          name: "Unread race",
          isDefault: false,
          notificationMode: "follow",
        } as MessengerTopic,
      },
    });

    await waitFor(() => {
      expect(showNotificationMock).toHaveBeenCalledTimes(1);
    });
  });

  it("uses a generic notification after the topic metadata grace window", async () => {
    const session = createSession("unknown-topic");
    const ownerKey = workspaceRuntimeOwnerKey(session);
    const messageUuid = "unknown-topic-message";

    useWorkspaceAuthStore.setState({
      sessions: [session],
      currentAccountId: session.accountId,
      runtimeGeneration: 1,
    });
    // The stream is known, but no source could resolve the topic.
    useMessengerStore.setState({
      ownerKey,
      streamsById: {
        "stream-1": {
          uuid: "stream-1",
          name: "Engineering",
          isPrivate: false,
          notificationMode: "mentions_only",
        } as MessengerStream,
      },
      topicsById: {},
    });
    useMessengerBackgroundProjectionStore.setState({
      projectionsByOwnerKey: {
        [ownerKey]: createProjection(ownerKey, {
          notificationCandidates: [
            createCandidate(ownerKey, messageUuid, {
              audience: "channel",
              streamName: "Engineering",
              streamNotificationMode: null,
              topicNotificationMode: null,
              observedAt: Date.now() - 30_001,
            }),
          ],
          messageIdSnapshotsById: {
            [messageUuid]: createMessageSnapshot(ownerKey, messageUuid),
          },
        }),
      },
    });

    renderHook(() =>
      useLayoutWorkspaceNotifications({
        enabled: true,
        navigate: vi.fn(),
        pathname: OTHER_CONVERSATION_PATHNAME,
      }),
    );

    await waitFor(() => {
      expect(showNotificationMock).toHaveBeenCalledTimes(1);
    });
    expect(showNotificationMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: t("notifications.genericNewMessage"),
        body: "user-unknown-topic · workspace-unknown-topic.example.com",
      }),
    );
    expect(shouldWorkspaceDesktopNotifyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        metadataUnavailable: true,
        message: expect.objectContaining({
          kind: "stream",
          streamNotificationMode: "mentions_only",
          topicNotificationMode: null,
        }),
      }),
    );
  });

  it("rescues a background owner's candidate with the cached catalog", async () => {
    const activeSession = createSession("cache-active");
    const backgroundSession = createSession("cache-background");
    const backgroundOwnerKey = workspaceRuntimeOwnerKey(backgroundSession);
    const messageUuid = "cached-catalog-message";

    useWorkspaceAuthStore.setState({
      sessions: [activeSession, backgroundSession],
      currentAccountId: activeSession.accountId,
      runtimeGeneration: 1,
    });
    // The messenger store holds the account on screen, so it cannot name a
    // conversation of the other one; only the cached catalog can.
    useMessengerStore.setState({
      ownerKey: workspaceRuntimeOwnerKey(activeSession),
      streamsById: {},
      topicsById: {},
    });
    resolveConversationMetadataMock.mockResolvedValue({
      stream: { streamName: "Direct chat", isPrivate: true, notificationMode: "mentions_only" },
      topic: null,
    });
    useMessengerBackgroundProjectionStore.setState({
      projectionsByOwnerKey: {
        [backgroundOwnerKey]: createProjection(backgroundOwnerKey, {
          notificationCandidates: [
            createCandidate(backgroundOwnerKey, messageUuid, {
              audience: "unknown",
              streamName: null,
              streamNotificationMode: null,
              topicNotificationMode: null,
              observedAt: Date.now(),
            }),
          ],
          messageIdSnapshotsById: {
            [messageUuid]: createMessageSnapshot(backgroundOwnerKey, messageUuid),
          },
        }),
      },
    });

    renderHook(() =>
      useLayoutWorkspaceNotifications({
        enabled: true,
        navigate: vi.fn(),
        pathname: OTHER_CONVERSATION_PATHNAME,
      }),
    );

    await waitFor(() => {
      expect(showNotificationMock).toHaveBeenCalledTimes(1);
    });
    expect(resolveConversationMetadataMock).toHaveBeenCalledWith({
      ownerKey: backgroundOwnerKey,
      streamUuid: "stream-1",
      topicUuid: "topic-1",
    });
    expect(shouldWorkspaceDesktopNotifyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.objectContaining({
          kind: "dm",
          streamNotificationMode: "mentions_only",
        }),
      }),
    );
  });

  it("finishes ready notification work before scheduling a metadata retry", async () => {
    const session = createSession("metadata-retry-order");
    const ownerKey = workspaceRuntimeOwnerKey(session);
    const missingMessageUuid = "metadata-retry-missing";
    const readyMessageUuid = "metadata-retry-ready";
    const observedAt = Date.now();
    let resolveAuthor: ((author: { displayName: string }) => void) | undefined;
    const author = new Promise<{ displayName: string }>((resolve) => {
      resolveAuthor = resolve;
    });
    resolveCachedWorkspaceUserMock.mockReturnValue(author);

    useWorkspaceAuthStore.setState({
      sessions: [session],
      currentAccountId: session.accountId,
      runtimeGeneration: 1,
    });
    useMessengerBackgroundProjectionStore.setState({
      projectionsByOwnerKey: {
        [ownerKey]: createProjection(ownerKey, {
          notificationCandidates: [
            createCandidate(ownerKey, missingMessageUuid, {
              audience: "unknown",
              streamName: null,
              topicName: null,
              streamNotificationMode: null,
              topicNotificationMode: null,
              observedAt,
            }),
            createCandidate(ownerKey, readyMessageUuid, { observedAt: observedAt + 1 }),
          ],
          messageIdSnapshotsById: {
            [missingMessageUuid]: createMessageSnapshot(ownerKey, missingMessageUuid),
            [readyMessageUuid]: createMessageSnapshot(ownerKey, readyMessageUuid),
          },
        }),
      },
    });

    let renders = 0;
    const { unmount } = renderHook(() => {
      renders += 1;
      useLayoutWorkspaceNotifications({
        enabled: true,
        navigate: vi.fn(),
        pathname: OTHER_CONVERSATION_PATHNAME,
      });
    });
    const initialRenders = renders;

    await waitFor(() => {
      expect(resolveCachedWorkspaceUserMock).toHaveBeenCalledTimes(1);
    });
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 300);
    });
    expect(resolveCachedWorkspaceUserMock).toHaveBeenCalledTimes(1);

    resolveAuthor?.({ displayName: "Alice" });
    await waitFor(() => {
      expect(showNotificationMock).toHaveBeenCalledTimes(1);
    });
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 300);
    });
    expect(showNotificationMock).toHaveBeenCalledTimes(1);
    expect(renders).toBe(initialRenders);
    unmount();
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 300);
    });
    expect(showNotificationMock).toHaveBeenCalledTimes(1);
    expect(resolveCachedWorkspaceUserMock).toHaveBeenCalledTimes(1);
  });

  it("plays app sound and requests attention even when native notification returns false", async () => {
    const session = createSession("native-false");
    const ownerKey = workspaceRuntimeOwnerKey(session);
    const messageUuid = "native-false-message";

    showNotificationMock.mockResolvedValueOnce(false);
    useWorkspaceAuthStore.setState({
      sessions: [session],
      currentAccountId: session.accountId,
      runtimeGeneration: 1,
    });
    useSettingsStore.setState({ notificationSound: "glass" });
    useMessengerBackgroundProjectionStore.setState({
      projectionsByOwnerKey: {
        [ownerKey]: createProjection(ownerKey, {
          notificationCandidates: [createCandidate(ownerKey, messageUuid)],
          messageIdSnapshotsById: {
            [messageUuid]: createMessageSnapshot(ownerKey, messageUuid),
          },
        }),
      },
    });

    renderHook(() =>
      useLayoutWorkspaceNotifications({
        enabled: true,
        navigate: vi.fn(),
        pathname: OTHER_CONVERSATION_PATHNAME,
      }),
    );

    await waitFor(() => {
      expect(playNotificationSoundMock).toHaveBeenCalledTimes(1);
    });
    expect(requestAttentionMock).toHaveBeenCalledTimes(1);
    expect(showNotificationMock).toHaveBeenCalledTimes(1);
  });
});

function createStreamSnapshot(
  ownerKey: string,
): MessengerBackgroundProjection["streamSnapshotsById"][string] {
  return {
    ownerKey,
    streamUuid: "stream-1",
    streamName: "Direct chat",
    unreadCount: 1,
    notificationMode: "mentions_only",
    isPrivate: true,
    lastMessageUuid: null,
    isArchived: false,
    epochVersion: 1,
    updatedAt: "2026-07-07T10:00:00.000Z",
    observedAt: 2,
  };
}

describe("useLayoutWorkspaceNotifications suppression", () => {
  const STREAM_UUID = "11111111-1111-4111-8111-111111111111";
  const TOPIC_UUID = "22222222-2222-4222-8222-222222222222";

  function openTopicPathname(session: WorkspaceAuthSession): string {
    return workspaceMessengerTopicRoute({
      orgId: session.organizationId,
      projectId: session.projectId,
      streamUuid: STREAM_UUID,
      topicUuid: TOPIC_UUID,
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    resolveConversationMetadataMock.mockResolvedValue({ stream: null, topic: null });
    clearNotifiedMessageIds();
    clearNotificationAggregateRegistry();
  });

  it("shows an expired candidate generically once even when metadata arrives later", async () => {
    const session = createSession("expired");
    const ownerKey = workspaceRuntimeOwnerKey(session);
    const staleUuid = "expired-message";
    const freshUuid = "fresh-message";

    useWorkspaceAuthStore.setState({
      sessions: [session],
      currentAccountId: session.accountId,
      runtimeGeneration: 1,
    });

    const candidates = [
      createCandidate(ownerKey, staleUuid, { audience: "unknown", observedAt: 1 }),
      createCandidate(ownerKey, freshUuid, { observedAt: Date.now() }),
    ];
    const snapshots = {
      [staleUuid]: createMessageSnapshot(ownerKey, staleUuid),
      [freshUuid]: createMessageSnapshot(ownerKey, freshUuid),
    };

    useMessengerBackgroundProjectionStore.setState({
      projectionsByOwnerKey: {
        [ownerKey]: createProjection(ownerKey, {
          notificationCandidates: candidates,
          messageIdSnapshotsById: snapshots,
        }),
      },
    });

    const { rerender } = renderHook(() =>
      useLayoutWorkspaceNotifications({
        enabled: true,
        navigate: vi.fn(),
        pathname: OTHER_CONVERSATION_PATHNAME,
      }),
    );

    await waitFor(() => {
      expect(showNotificationMock).toHaveBeenCalledTimes(2);
    });

    // Late metadata must not show the same message a second time.
    useMessengerBackgroundProjectionStore.setState({
      projectionsByOwnerKey: {
        [ownerKey]: createProjection(ownerKey, {
          notificationCandidates: candidates,
          messageIdSnapshotsById: snapshots,
          streamSnapshotsById: { "stream-1": createStreamSnapshot(ownerKey) },
        }),
      },
    });
    rerender();

    await waitFor(() => {
      expect(shouldWorkspaceDesktopNotifyMock).toHaveBeenCalled();
    });
    expect(showNotificationMock).toHaveBeenCalledTimes(2);
    expect(showNotificationMock).toHaveBeenCalledWith(
      expect.objectContaining({ tag: expect.stringContaining(staleUuid) }),
    );
  });

  // The hook's job here is to state the viewport truthfully; the decision itself is
  // the policy's, and is covered in workspace-desktop-notifications.lib.test.ts.
  it.each([true, false])(
    "tells the policy which conversation is on screen when conversationVisible is %s",
    async (conversationVisible) => {
      const session = createSession("onscreen");
      const ownerKey = workspaceRuntimeOwnerKey(session);
      const onScreenUuid = "onscreen-message";
      const offScreenUuid = "offscreen-message";

      useWorkspaceAuthStore.setState({
        sessions: [session],
        currentAccountId: session.accountId,
        runtimeGeneration: 1,
      });
      useMessengerBackgroundProjectionStore.setState({
        projectionsByOwnerKey: {
          [ownerKey]: createProjection(ownerKey, {
            notificationCandidates: [
              createCandidate(ownerKey, onScreenUuid, {
                observedAt: 1,
                topicConversationId: conversationIdForTopic(STREAM_UUID, TOPIC_UUID),
              }),
              createCandidate(ownerKey, offScreenUuid, { observedAt: 2 }),
            ],
            messageIdSnapshotsById: {
              [onScreenUuid]: createMessageSnapshot(ownerKey, onScreenUuid),
              [offScreenUuid]: createMessageSnapshot(ownerKey, offScreenUuid),
            },
          }),
        },
      });

      renderHook(() =>
        useLayoutWorkspaceNotifications({
          enabled: true,
          navigate: vi.fn(),
          pathname: openTopicPathname(session),
          conversationVisible,
        }),
      );

      await waitFor(() => {
        expect(shouldWorkspaceDesktopNotifyMock).toHaveBeenCalledTimes(2);
      });
      expect(shouldWorkspaceDesktopNotifyMock).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          viewport: { windowFocused: true, isConversationOnScreen: conversationVisible },
        }),
      );
      expect(shouldWorkspaceDesktopNotifyMock).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          viewport: { windowFocused: true, isConversationOnScreen: false },
        }),
      );
    },
  );
});

describe("generic notification fallback", () => {
  const session = createSession("generic");
  const ownerKey = workspaceRuntimeOwnerKey(session);
  const messageUuid = "generic-message";

  function seed(overrides: Partial<MessengerBackgroundNotificationCandidate> = {}) {
    const candidate = createCandidate(ownerKey, messageUuid, {
      audience: "unknown",
      streamName: null,
      topicName: null,
      observedAt: Date.now(),
      ...overrides,
    });
    useMessengerBackgroundProjectionStore.setState({
      projectionsByOwnerKey: {
        [ownerKey]: createProjection(ownerKey, {
          notificationCandidates: [candidate],
          messageIdSnapshotsById: {
            [messageUuid]: createMessageSnapshot(ownerKey, messageUuid),
          },
        }),
      },
    });
    return candidate;
  }

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    const policy = await vi.importActual<{
      shouldWorkspaceDesktopNotify: typeof shouldWorkspaceDesktopNotify;
    }>("~/shared/lib/workspace-desktop-notifications.lib");
    shouldWorkspaceDesktopNotifyMock.mockImplementation(policy.shouldWorkspaceDesktopNotify);
    resolveConversationMetadataMock.mockResolvedValue({ stream: null, topic: null });
    clearNotifiedMessageIds();
    clearNotificationAggregateRegistry();
    useMessengerStore.getState().clear();
    useSettingsStore.setState({ notificationSound: "none" });
    useWorkspaceAuthStore.setState({
      sessions: [session],
      currentAccountId: session.accountId,
      runtimeGeneration: 1,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    shouldWorkspaceDesktopNotifyMock.mockImplementation(() => ({ notify: true, trigger: "dm" }));
    useMessengerBackgroundProjectionStore.getState().clear();
    useMessengerStore.getState().clear();
    useWorkspaceAuthStore.setState({ sessions: [], currentAccountId: null });
    clearNotifiedMessageIds();
    clearNotificationAggregateRegistry();
  });

  it("waits the full grace window, hides content, skips author lookup and opens the message", async () => {
    const candidate = seed();
    const navigate = vi.fn();
    const { rerender } = renderHook(() =>
      useLayoutWorkspaceNotifications({
        enabled: true,
        navigate,
        pathname: OTHER_CONVERSATION_PATHNAME,
      }),
    );
    await act(() => vi.advanceTimersByTimeAsync(29_999));
    expect(showNotificationMock).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(showNotificationMock).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        title: t("notifications.genericNewMessage"),
        body: "user-generic · workspace-generic.example.com",
        clickRoute: candidate.messageRoute,
        tag: `msg:${ownerKey}::${messageUuid}`,
      }),
    );
    expect(resolveCachedWorkspaceUserMock).not.toHaveBeenCalled();
    showNotificationMock.mock.calls[0]?.[0].onClick?.();
    expect(navigate).toHaveBeenCalledWith(candidate.messageRoute);
    rerender();
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(showNotificationMock).toHaveBeenCalledTimes(1);
  });

  it("labels the recipient account even when a different account is active", async () => {
    const otherSession = createSession("other");
    useWorkspaceAuthStore.setState({
      sessions: [otherSession, session],
      currentAccountId: otherSession.accountId,
    });
    seed({ observedAt: Date.now() - 30_001 });
    renderHook(() =>
      useLayoutWorkspaceNotifications({
        enabled: true,
        navigate: vi.fn(),
        pathname: OTHER_CONVERSATION_PATHNAME,
      }),
    );
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(showNotificationMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: t("notifications.genericNewMessage"),
        body: "user-generic · workspace-generic.example.com",
      }),
    );
  });

  it.each([
    [
      "https://credentials:secret@workspace.example.com/path?token=secret#fragment",
      "user-generic · workspace.example.com",
    ],
    ["invalid-origin", "user-generic"],
  ])(
    "only displays the hostname from the organization origin: %s",
    async (organizationOrigin, body) => {
      useWorkspaceAuthStore.setState({ sessions: [{ ...session, organizationOrigin }] });
      seed({ observedAt: Date.now() - 30_001 });
      renderHook(() =>
        useLayoutWorkspaceNotifications({
          enabled: true,
          navigate: vi.fn(),
          pathname: OTHER_CONVERSATION_PATHNAME,
        }),
      );
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(showNotificationMock).toHaveBeenCalledWith(expect.objectContaining({ body }));
    },
  );

  it.each([
    { isOwn: true },
    { read: true },
    { notificationEligible: false },
    { streamNotificationMode: "muted" as const },
    { topicNotificationMode: "mute" as const },
  ])("preserves explicit suppression: %j", async (overrides) => {
    seed({ ...overrides, observedAt: Date.now() - 30_001 });
    renderHook(() =>
      useLayoutWorkspaceNotifications({
        enabled: true,
        navigate: vi.fn(),
        pathname: OTHER_CONVERSATION_PATHNAME,
      }),
    );
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(shouldWorkspaceDesktopNotifyMock).toHaveBeenCalled();
    expect(showNotificationMock).not.toHaveBeenCalled();
    expect(requestAttentionMock).not.toHaveBeenCalled();
    expect(playNotificationSoundMock).not.toHaveBeenCalled();
  });

  it.each(["read", "deleted"])(
    "does not announce a message that becomes %s while waiting",
    async (state) => {
      const candidate = seed();
      renderHook(() =>
        useLayoutWorkspaceNotifications({
          enabled: true,
          navigate: vi.fn(),
          pathname: OTHER_CONVERSATION_PATHNAME,
        }),
      );
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      act(() =>
        useMessengerBackgroundProjectionStore.setState({
          projectionsByOwnerKey: {
            [ownerKey]: createProjection(ownerKey, {
              notificationCandidates: [candidate],
              messageIdSnapshotsById: {
                [messageUuid]: createMessageSnapshot(
                  ownerKey,
                  messageUuid,
                  state === "read" ? { read: true } : { deletedAt: Date.now() },
                ),
              },
            }),
          },
        }),
      );
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      expect(showNotificationMock).not.toHaveBeenCalled();
    },
  );

  it("cancels the pending fallback when the owner session is removed", async () => {
    seed();
    renderHook(() =>
      useLayoutWorkspaceNotifications({
        enabled: true,
        navigate: vi.fn(),
        pathname: OTHER_CONVERSATION_PATHNAME,
      }),
    );
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    act(() => useWorkspaceAuthStore.setState({ sessions: [], currentAccountId: null }));
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(showNotificationMock).not.toHaveBeenCalled();
  });
});
