import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { act } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMessengerStore } from "~/applications/messenger/model/chats/messenger.model";
import type * as ComposerDraftActions from "~/applications/messenger/model/drafts/composer-draft-actions.lib";
import {
  resetWorkspaceComposerDraftStoreForTests,
  useWorkspaceComposerDraftStore,
} from "~/applications/messenger/model/drafts/composer-draft.model";
import type { WorkspaceComposerDraft } from "~/applications/messenger/model/drafts/composer-draft.types";
import { adaptMessengerMessage } from "~/applications/messenger/model/messages/messenger-message-adapter.lib";
import type {
  MessengerStream,
  MessengerTopic,
} from "~/applications/messenger/model/messenger.types";
import { useActivityStore } from "~/entities/activity/activity.model";
import {
  type WorkspaceAuthSession,
  useWorkspaceAuthStore,
} from "~/entities/workspace-auth/workspace-auth.model";
import { useUsersStore } from "~/modules/users/user.model";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceMessengerMessageDto } from "~/shared/api/messenger.types";
import { ActivityPage } from "./activity-page.ui";
import type * as ReactRouterDom from "react-router-dom";

const navigateSpy = vi.hoisted(() => vi.fn());
const fetchMyMentionsPage = vi.hoisted(() => vi.fn());
const fetchWorkspaceStarredMessages = vi.hoisted(() => vi.fn());
const openWorkspaceForward = vi.hoisted(() => vi.fn());
const loadWorkspaceComposerDrafts = vi.hoisted(() => vi.fn());
const deleteWorkspaceComposerDraft = vi.hoisted(() => vi.fn());

vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual<typeof ReactRouterDom>("react-router-dom");
  return {
    ...actual,
    useNavigate: () => navigateSpy,
  };
});

vi.mock("~/entities/activity/activity-workspace-starred.api", () => ({
  fetchWorkspaceStarredMessages,
}));

vi.mock("~/entities/activity/activity-mentions.api", () => ({
  fetchMyMentionsPage,
}));

vi.mock("~/applications/messenger/model/drafts/composer-draft-loader.lib", () => ({
  loadWorkspaceComposerDrafts,
}));

vi.mock(
  "~/applications/messenger/model/drafts/composer-draft-actions.lib",
  async (importOriginal) => {
    const actual = await importOriginal<typeof ComposerDraftActions>();
    return {
      ...actual,
      deleteWorkspaceComposerDraft,
    };
  },
);

vi.mock(
  "~/applications/messenger/features/timeline/forward/workspace-forward-message.model",
  () => ({
    useWorkspaceForwardMessageStore: (
      selector: (state: { open: typeof openWorkspaceForward }) => unknown,
    ) => selector({ open: openWorkspaceForward }),
  }),
);

const scrollHeightDescriptor = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  "scrollHeight",
);

function mockElementScrollHeight(value: number): () => void {
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
    configurable: true,
    get() {
      return value;
    },
  });

  return () => {
    if (scrollHeightDescriptor) {
      Object.defineProperty(HTMLElement.prototype, "scrollHeight", scrollHeightDescriptor);
      return;
    }
    Reflect.deleteProperty(HTMLElement.prototype, "scrollHeight");
  };
}

const WORKSPACE_SESSION: WorkspaceAuthSession = {
  accountId: "account-1",
  instanceId: "instance-1",
  organizationId: "acme",
  organizationOrigin: "https://acme.example.com",
  projectId: "project-1",
  userUuid: "user-1",
  accessToken: "access-token",
  refreshToken: "refresh-token",
  runtimeGeneration: 1,
  login: "alice@example.com",
  profile: {
    uuid: "user-1",
    username: "alice",
    firstName: "Alice",
    lastName: null,
    email: "alice@example.com",
  },
};
const MESSAGE_STREAM_UUID = "11111111-1111-4111-8111-111111111111";
const MESSAGE_TOPIC_UUID = "22222222-2222-4222-8222-222222222222";

function renderActivityPage(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/activity/:filter" element={<ActivityPage />} />
        <Route path="/org/:orgId/project/:projectId/activity/:filter" element={<ActivityPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

function setWorkspaceSession(session: WorkspaceAuthSession = WORKSPACE_SESSION): void {
  useWorkspaceAuthStore.setState({
    sessions: [session],
    currentAccountId: session.accountId,
    runtimeGeneration: session.runtimeGeneration,
  });
}

function createWorkspaceMessage(
  overrides: Partial<WorkspaceMessengerMessageDto> = {},
): WorkspaceMessengerMessageDto {
  return {
    uuid: "message-1",
    project_id: WORKSPACE_SESSION.projectId,
    stream_uuid: MESSAGE_STREAM_UUID,
    topic_uuid: MESSAGE_TOPIC_UUID,
    author_uuid: "user-2",
    payload: { kind: "markdown", content: "Workspace starred message" },
    user_uuid: WORKSPACE_SESSION.userUuid,
    read: true,
    pinned: false,
    starred: true,
    is_own: false,
    reactions: {},
    reaction_users: {},
    created_at: "2026-06-22T10:10:00Z",
    updated_at: "2026-06-22T10:10:00Z",
    ...overrides,
  };
}

function seedWorkspaceMessengerContext(): void {
  const stream: MessengerStream = {
    uuid: "stream-1",
    projectId: WORKSPACE_SESSION.projectId,
    ownerUuid: WORKSPACE_SESSION.userUuid,
    userUuid: WORKSPACE_SESSION.userUuid,
    role: "member",
    notificationMode: "all_messages",
    name: "engineering",
    description: "",
    unreadCount: 0,
    sourceName: "native",
    audience: "channel",
    isPrivate: false,
    inviteOnly: false,
    announce: false,
    isArchived: false,
    directUserUuid: null,
    lastMessageUuid: null,
    createdAt: "2026-06-22T10:00:00Z",
    updatedAt: "2026-06-22T10:00:00Z",
  };
  const topic: MessengerTopic = {
    uuid: "topic-1",
    projectId: WORKSPACE_SESSION.projectId,
    streamUuid: "stream-1",
    userUuid: WORKSPACE_SESSION.userUuid,
    name: "bugs",
    unreadCount: 0,
    isDefault: false,
    isDone: false,
    notificationMode: "default",
    lastMessageUuid: null,
    createdAt: "2026-06-22T10:00:00Z",
    updatedAt: "2026-06-22T10:00:00Z",
  };

  useMessengerStore.setState({
    ownerKey: workspaceRuntimeOwnerKey(WORKSPACE_SESSION),
    streamsById: { [stream.uuid]: stream },
    streamIds: [stream.uuid],
    topicsById: { [topic.uuid]: topic },
    topicIds: [topic.uuid],
  });
}

function seedWorkspaceDraft(overrides: Partial<WorkspaceComposerDraft> = {}): void {
  const ownerKey = workspaceRuntimeOwnerKey(WORKSPACE_SESSION);
  const draft: WorkspaceComposerDraft = {
    key: `${ownerKey}:draft-1`,
    draftUuid: "draft-1",
    ownerKey,
    conversationId: "topic:stream-1:topic-1",
    streamUuid: "stream-1",
    topicUuid: "topic-1",
    snapshotId: "snapshot-1",
    content: {
      text: "Review the release notes",
      replySession: { tabs: [], activeTabId: null },
    },
    etag: '"1"',
    disposition: "editable",
    syncStatus: "saved",
    serverUpdatedAt: "2026-06-22T10:10:00Z",
    updatedAt: Date.parse("2026-06-22T10:10:00Z"),
    ...overrides,
  };

  useWorkspaceComposerDraftStore.setState({
    draftsByKey: { [draft.key]: draft },
  });
}

function mockWorkspaceStarredPage(messages: WorkspaceMessengerMessageDto[]): void {
  fetchWorkspaceStarredMessages.mockResolvedValue({
    messages,
    nextPageMarker: null,
    hasMore: false,
    pageLimit: null,
  });
}

function mockMentionsPage(
  messages: WorkspaceMessengerMessageDto[],
  nextCursor: string | null = null,
): void {
  fetchMyMentionsPage.mockResolvedValue({
    messages: messages.map(adaptMessengerMessage),
    nextCursor,
    hasMore: nextCursor != null,
  });
}

function activityMessageOrder(container: HTMLElement, labels: readonly string[]): string[] {
  return Array.from(container.querySelectorAll("ul > li")).flatMap((row) => {
    const label = labels.find((candidate) => row.textContent?.includes(candidate) === true);
    return label == null ? [] : [label];
  });
}

describe("ActivityPage", () => {
  beforeEach(() => {
    useActivityStore.getState().clear();
    useWorkspaceAuthStore.getState().clear();
    useMessengerStore.getState().clear();
    useUsersStore.getState().clear();
    resetWorkspaceComposerDraftStoreForTests();
    fetchMyMentionsPage.mockReset();
    fetchWorkspaceStarredMessages.mockReset();
    openWorkspaceForward.mockReset();
    loadWorkspaceComposerDrafts.mockReset();
    loadWorkspaceComposerDrafts.mockResolvedValue(undefined);
    deleteWorkspaceComposerDraft.mockReset();
    deleteWorkspaceComposerDraft.mockReturnValue(true);
    navigateSpy.mockReset();
  });

  afterEach(() => {
    useActivityStore.getState().clear();
    useWorkspaceAuthStore.getState().clear();
    useMessengerStore.getState().clear();
    useUsersStore.getState().clear();
    resetWorkspaceComposerDraftStoreForTests();
    fetchMyMentionsPage.mockReset();
    fetchWorkspaceStarredMessages.mockReset();
    openWorkspaceForward.mockReset();
    loadWorkspaceComposerDrafts.mockReset();
    deleteWorkspaceComposerDraft.mockReset();
    navigateSpy.mockReset();
  });

  it("loads starred messages from Workspace without requesting a legacy page", async () => {
    setWorkspaceSession();
    seedWorkspaceMessengerContext();
    mockWorkspaceStarredPage([
      createWorkspaceMessage({
        uuid: "message-55",
        author_uuid: "unknown-author-uuid",
        payload: { kind: "markdown", content: "Starred message" },
      }),
    ]);

    renderActivityPage("/activity/starred");

    await waitFor(() => {
      expect(screen.getByText("Starred message")).toBeInTheDocument();
    });

    expect(fetchWorkspaceStarredMessages).toHaveBeenCalledWith(
      expect.objectContaining({
        runtimeContext: expect.objectContaining({
          organizationId: WORKSPACE_SESSION.organizationId,
          projectId: WORKSPACE_SESSION.projectId,
          userUuid: WORKSPACE_SESSION.userUuid,
        }),
        signal: expect.any(AbortSignal),
      }),
    );
    expect(fetchWorkspaceStarredMessages.mock.calls[0]?.[0]).toHaveProperty("pageLimit", 50);
    expect(screen.queryByRole("button", { name: /unstar/i })).not.toBeInTheDocument();
    expect(screen.queryByText("unknown-author-uuid")).not.toBeInTheDocument();
  });

  it("allows retry when the transport aborts a starred request", async () => {
    setWorkspaceSession();
    const error = new Error("transport aborted");
    error.name = "AbortError";
    fetchWorkspaceStarredMessages.mockRejectedValueOnce(error);
    renderActivityPage("/activity/starred");
    expect(await screen.findByText("Could not load activity messages.")).toBeInTheDocument();
    mockWorkspaceStarredPage([createWorkspaceMessage()]);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Workspace starred message")).toBeInTheDocument();
  });

  it("reloads starred messages when membership changes during a request", async () => {
    setWorkspaceSession();
    seedWorkspaceMessengerContext();
    let resolveOld!: (page: {
      messages: WorkspaceMessengerMessageDto[];
      nextPageMarker: null;
      hasMore: boolean;
    }) => void;
    fetchWorkspaceStarredMessages.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveOld = resolve;
      }),
    );
    fetchWorkspaceStarredMessages.mockResolvedValueOnce({
      messages: [],
      nextPageMarker: null,
      hasMore: false,
    });

    renderActivityPage("/activity/starred");
    await waitFor(() => expect(fetchWorkspaceStarredMessages).toHaveBeenCalledTimes(1));
    const owner = workspaceRuntimeOwnerKey(WORKSPACE_SESSION);
    act(() =>
      useActivityStore
        .getState()
        .applyStarredEvent(owner, WORKSPACE_SESSION.runtimeGeneration, "message-1", false),
    );
    expect(fetchWorkspaceStarredMessages).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveOld({ messages: [createWorkspaceMessage()], nextPageMarker: null, hasMore: false });
      await Promise.resolve();
    });
    await waitFor(() => expect(fetchWorkspaceStarredMessages).toHaveBeenCalledTimes(2));
    expect(screen.queryByText("Workspace starred message")).not.toBeInTheDocument();
  });

  it("discards an old pagination response after reconnect", async () => {
    setWorkspaceSession();
    seedWorkspaceMessengerContext();
    let resolveOlder!: (page: {
      messages: WorkspaceMessengerMessageDto[];
      nextPageMarker: null;
      hasMore: boolean;
    }) => void;
    fetchWorkspaceStarredMessages
      .mockResolvedValueOnce({
        messages: [createWorkspaceMessage()],
        nextPageMarker: "older",
        hasMore: true,
      })
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveOlder = resolve;
        }),
      )
      .mockResolvedValueOnce({ messages: [], nextPageMarker: null, hasMore: false });
    const { container } = renderActivityPage("/activity/starred");
    expect(await screen.findByText("Workspace starred message")).toBeInTheDocument();
    fireEvent.scroll(container.querySelector("ul") as HTMLUListElement, {
      target: { scrollTop: 0 },
    });
    await waitFor(() => expect(fetchWorkspaceStarredMessages).toHaveBeenCalledTimes(2));
    const owner = workspaceRuntimeOwnerKey(WORKSPACE_SESSION);
    act(() =>
      useActivityStore.getState().invalidateStarred(owner, WORKSPACE_SESSION.runtimeGeneration),
    );
    await waitFor(() => expect(fetchWorkspaceStarredMessages).toHaveBeenCalledTimes(3));
    await act(async () => {
      resolveOlder({
        messages: [
          createWorkspaceMessage({
            uuid: "older-message",
            payload: { kind: "markdown", content: "Old page" },
          }),
        ],
        nextPageMarker: null,
        hasMore: false,
      });
      await Promise.resolve();
    });
    expect(screen.queryByText("Old page")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByText("Workspace starred message")).not.toBeInTheDocument(),
    );
  });

  it("blocks pagination as soon as the starred head becomes stale", async () => {
    setWorkspaceSession();
    seedWorkspaceMessengerContext();
    let resolveRefresh!: (page: {
      messages: WorkspaceMessengerMessageDto[];
      nextPageMarker: null;
      hasMore: boolean;
    }) => void;
    fetchWorkspaceStarredMessages
      .mockResolvedValueOnce({
        messages: [createWorkspaceMessage()],
        nextPageMarker: "older",
        hasMore: true,
      })
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveRefresh = resolve;
        }),
      );
    const { container } = renderActivityPage("/activity/starred");
    expect(await screen.findByText("Workspace starred message")).toBeInTheDocument();
    const list = container.querySelector("ul") as HTMLUListElement;
    const owner = workspaceRuntimeOwnerKey(WORKSPACE_SESSION);
    act(() => {
      useActivityStore.getState().invalidateStarred(owner, WORKSPACE_SESSION.runtimeGeneration);
      fireEvent.scroll(list, { target: { scrollTop: 0 } });
    });
    await waitFor(() => expect(fetchWorkspaceStarredMessages).toHaveBeenCalledTimes(2));
    fireEvent.scroll(list, { target: { scrollTop: 0 } });
    expect(fetchWorkspaceStarredMessages).toHaveBeenCalledTimes(2);
    await act(async () => {
      resolveRefresh({ messages: [], nextPageMarker: null, hasMore: false });
      await Promise.resolve();
    });
    expect(screen.queryByText("Workspace starred message")).not.toBeInTheDocument();
  });

  it("keeps pagination blocked when a superseded head request completes", async () => {
    setWorkspaceSession();
    seedWorkspaceMessengerContext();
    interface Page {
      messages: WorkspaceMessengerMessageDto[];
      nextPageMarker: null;
      hasMore: boolean;
    }
    let resolveOld!: (page: Page) => void;
    let resolveNew!: (page: Page) => void;
    fetchWorkspaceStarredMessages
      .mockResolvedValueOnce({
        messages: [createWorkspaceMessage()],
        nextPageMarker: "older",
        hasMore: true,
      })
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveOld = resolve;
        }),
      )
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveNew = resolve;
        }),
      );
    const { container } = renderActivityPage("/activity/starred");
    expect(await screen.findByText("Workspace starred message")).toBeInTheDocument();
    const owner = workspaceRuntimeOwnerKey(WORKSPACE_SESSION);
    act(() =>
      useActivityStore.getState().invalidateStarred(owner, WORKSPACE_SESSION.runtimeGeneration),
    );
    await waitFor(() => expect(fetchWorkspaceStarredMessages).toHaveBeenCalledTimes(2));
    const oldSignal = fetchWorkspaceStarredMessages.mock.calls[1]?.[0].signal as AbortSignal;
    act(() =>
      useActivityStore.getState().invalidateStarred(owner, WORKSPACE_SESSION.runtimeGeneration),
    );
    await waitFor(() => expect(fetchWorkspaceStarredMessages).toHaveBeenCalledTimes(3));
    expect(oldSignal.aborted).toBe(true);
    await act(async () => {
      resolveOld({ messages: [], nextPageMarker: null, hasMore: false });
      await Promise.resolve();
    });
    fireEvent.scroll(container.querySelector("ul") as HTMLUListElement, {
      target: { scrollTop: 0 },
    });
    expect(fetchWorkspaceStarredMessages).toHaveBeenCalledTimes(3);
    await act(async () => {
      resolveNew({ messages: [], nextPageMarker: null, hasMore: false });
      await Promise.resolve();
    });
    expect(screen.queryByText("Workspace starred message")).not.toBeInTheDocument();
  });

  it("opens Workspace starred message in the Workspace messenger route", async () => {
    setWorkspaceSession();
    seedWorkspaceMessengerContext();
    mockWorkspaceStarredPage([
      createWorkspaceMessage({
        uuid: "message-56",
        payload: { kind: "markdown", content: "Starred message persists" },
      }),
    ]);

    renderActivityPage("/activity/starred");

    await waitFor(() => {
      expect(screen.getByText("Starred message persists")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Open in chat" }));

    expect(navigateSpy).toHaveBeenCalledWith("/org/acme/project/project-1/message/message-56");
  });

  it("opens Workspace starred forward flow with message UUID", async () => {
    setWorkspaceSession();
    seedWorkspaceMessengerContext();
    mockWorkspaceStarredPage([
      createWorkspaceMessage({
        uuid: "message-56",
        payload: { kind: "markdown", content: "Forward Workspace starred" },
      }),
    ]);

    renderActivityPage("/activity/starred");

    await waitFor(() => {
      expect(screen.getByText("Forward Workspace starred")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Forward" }));

    expect(openWorkspaceForward).toHaveBeenCalledWith({
      messageUuids: ["message-56"],
    });
    expect(navigateSpy).not.toHaveBeenCalled();
  });

  it("shows an explicit unsupported state for reactions", () => {
    renderActivityPage("/activity/reactions");

    expect(
      screen.getByText("Reactions are not connected to Workspace messaging yet."),
    ).toBeInTheDocument();
    expect(fetchWorkspaceStarredMessages).not.toHaveBeenCalled();
    expect(fetchMyMentionsPage).not.toHaveBeenCalled();
  });

  it("loads mentions, including an own message that mentions the current user", async () => {
    setWorkspaceSession();
    seedWorkspaceMessengerContext();
    mockMentionsPage([
      createWorkspaceMessage({
        uuid: "message-self-mention",
        author_uuid: WORKSPACE_SESSION.userUuid,
        is_own: true,
        mentioned: true,
        starred: false,
        payload: { kind: "markdown", content: "Own mention stays visible" },
      }),
    ]);

    renderActivityPage("/activity/mentions");

    await waitFor(() => {
      expect(screen.getByText("Own mention stays visible")).toBeInTheDocument();
    });
    expect(fetchMyMentionsPage).toHaveBeenCalledWith(
      expect.objectContaining({
        runtimeContext: expect.objectContaining({
          organizationId: WORKSPACE_SESSION.organizationId,
          projectId: WORKSPACE_SESSION.projectId,
          userUuid: WORKSPACE_SESSION.userUuid,
        }),
        pageSize: 50,
        unreadOnly: false,
        signal: expect.any(AbortSignal),
      }),
    );
    expect(screen.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Unread" })).toHaveAttribute("aria-pressed", "false");
    expect(fetchWorkspaceStarredMessages).not.toHaveBeenCalled();
  });

  it("loads unread mentions as a separate server-filtered collection", async () => {
    setWorkspaceSession();
    seedWorkspaceMessengerContext();
    fetchMyMentionsPage
      .mockResolvedValueOnce({
        messages: [
          adaptMessengerMessage(
            createWorkspaceMessage({
              uuid: "message-all",
              mentioned: true,
              read: true,
              payload: { kind: "markdown", content: "Mention from all" },
            }),
          ),
        ],
        nextCursor: null,
        hasMore: false,
      })
      .mockResolvedValueOnce({
        messages: [
          adaptMessengerMessage(
            createWorkspaceMessage({
              uuid: "message-unread-only",
              mentioned: true,
              read: false,
              payload: { kind: "markdown", content: "Unread mention only" },
            }),
          ),
        ],
        nextCursor: "older-unread-cursor",
        hasMore: true,
      })
      .mockResolvedValueOnce({
        messages: [
          adaptMessengerMessage(
            createWorkspaceMessage({
              uuid: "message-older-unread",
              mentioned: true,
              read: false,
              created_at: "2026-06-22T09:10:00Z",
              payload: { kind: "markdown", content: "Older unread mention" },
            }),
          ),
        ],
        nextCursor: null,
        hasMore: false,
      });

    const { container } = renderActivityPage("/activity/mentions");

    expect(await screen.findByText("Mention from all")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Unread" }));

    expect(await screen.findByText("Unread mention only")).toBeInTheDocument();
    expect(screen.queryByText("Mention from all")).not.toBeInTheDocument();
    expect(fetchMyMentionsPage).toHaveBeenCalledTimes(2);
    expect(fetchMyMentionsPage).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        pageSize: 50,
        unreadOnly: true,
        signal: expect.any(AbortSignal),
      }),
    );
    expect(screen.getByRole("button", { name: "Unread" })).toHaveAttribute("aria-pressed", "true");

    const list = container.querySelector("ul");
    expect(list).not.toBeNull();
    fireEvent.scroll(list as HTMLUListElement, { target: { scrollTop: 0 } });
    fireEvent.scroll(list as HTMLUListElement, { target: { scrollTop: 0 } });

    expect(await screen.findByText("Older unread mention")).toBeInTheDocument();
    expect(fetchMyMentionsPage).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        cursor: "older-unread-cursor",
        pageSize: 50,
        unreadOnly: true,
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it("adds a live mention to the open page without refetching the collection", async () => {
    setWorkspaceSession();
    seedWorkspaceMessengerContext();
    const ownerKey = workspaceRuntimeOwnerKey(WORKSPACE_SESSION);
    const activityStore = useActivityStore.getState();
    const bootstrapToken = activityStore.startUnreadMentionsBootstrap(
      ownerKey,
      WORKSPACE_SESSION.runtimeGeneration,
    );
    activityStore.finishUnreadMentionsBootstrap(
      ownerKey,
      WORKSPACE_SESSION.runtimeGeneration,
      bootstrapToken,
      [],
    );
    mockMentionsPage([
      createWorkspaceMessage({
        uuid: "message-existing-mention",
        mentioned: true,
        created_at: "2026-06-22T10:00:00Z",
        payload: { kind: "markdown", content: "Existing mention" },
      }),
    ]);

    const { container } = renderActivityPage("/activity/mentions");
    expect(await screen.findByText("Existing mention")).toBeInTheDocument();

    const liveMessage = adaptMessengerMessage(
      createWorkspaceMessage({
        uuid: "message-live-mention",
        mentioned: true,
        read: false,
        created_at: "2026-06-22T10:20:00Z",
        updated_at: "2026-06-22T10:20:00Z",
        payload: { kind: "markdown", content: "Live mention" },
      }),
    );
    act(() => {
      useActivityStore
        .getState()
        .applyUnreadMentionMutation(ownerKey, WORKSPACE_SESSION.runtimeGeneration, {
          kind: "upsert",
          epochVersion: 20,
          mention: {
            uuid: liveMessage.uuid,
            streamUuid: liveMessage.streamUuid,
            topicUuid: liveMessage.topicUuid,
            createdAt: liveMessage.createdAt,
          },
        });
      useActivityStore
        .getState()
        .applyLiveMentionMessageMutation(ownerKey, WORKSPACE_SESSION.runtimeGeneration, {
          kind: "upsert",
          epochVersion: 20,
          message: liveMessage,
        });
    });

    expect(await screen.findByText("Live mention")).toBeInTheDocument();
    expect(activityMessageOrder(container, ["Existing mention", "Live mention"])).toEqual([
      "Live mention",
      "Existing mention",
    ]);
    expect(fetchMyMentionsPage).toHaveBeenCalledTimes(1);
  });

  it("uses message read state while the unread mentions index is unavailable", async () => {
    setWorkspaceSession();
    mockMentionsPage([
      createWorkspaceMessage({
        uuid: "message-unread",
        read: false,
        mentioned: true,
        payload: { kind: "markdown", content: "Unread fallback mention" },
      }),
      createWorkspaceMessage({
        uuid: "message-read",
        read: true,
        mentioned: true,
        payload: { kind: "markdown", content: "Read fallback mention" },
      }),
    ]);

    renderActivityPage("/activity/mentions");

    const unreadPreview = await screen.findByText("Unread fallback mention");
    const unreadRow = unreadPreview.closest("li");
    const readRow = screen.getByText("Read fallback mention").closest("li");
    expect(unreadRow).not.toBeNull();
    expect(readRow).not.toBeNull();
    expect(
      within(unreadRow as HTMLElement).getByRole("img", { name: "Unread mention" }),
    ).toHaveClass("bg-sidebar-unread");
    expect(unreadRow?.firstElementChild).toHaveClass("bg-card-bg");
    expect(
      within(readRow as HTMLElement).queryByRole("img", { name: "Unread mention" }),
    ).toBeNull();
    expect(readRow?.firstElementChild).not.toHaveClass("bg-card-bg");
  });

  it("follows the current owner unread mentions index and its realtime mutations", async () => {
    setWorkspaceSession();
    const ownerKey = workspaceRuntimeOwnerKey(WORKSPACE_SESSION);
    useActivityStore.setState({
      unreadMentionsOwnerKey: ownerKey,
      unreadMentionsByUuid: {
        "message-indexed": {
          uuid: "message-indexed",
          streamUuid: MESSAGE_STREAM_UUID,
          topicUuid: MESSAGE_TOPIC_UUID,
          createdAt: "2026-06-22T10:10:00Z",
        },
      },
      unreadMentionsCount: 1,
      unreadMentionsStatus: "ready",
      unreadMentionsRuntimeGeneration: WORKSPACE_SESSION.runtimeGeneration,
    });
    mockMentionsPage([
      createWorkspaceMessage({
        uuid: "message-indexed",
        read: true,
        mentioned: true,
        payload: { kind: "markdown", content: "Indexed unread mention" },
      }),
    ]);

    renderActivityPage("/activity/mentions");

    expect(await screen.findByRole("img", { name: "Unread mention" })).toBeInTheDocument();

    act(() => {
      useActivityStore.getState().applyUnreadMentionMutation(ownerKey, 1, {
        kind: "delete",
        epochVersion: 1,
        uuid: "message-indexed",
      });
    });

    await waitFor(() => {
      expect(screen.queryByRole("img", { name: "Unread mention" })).not.toBeInTheDocument();
    });
  });

  it("ignores an unread mentions index from an older runtime generation", async () => {
    setWorkspaceSession();
    useActivityStore.setState({
      unreadMentionsOwnerKey: workspaceRuntimeOwnerKey(WORKSPACE_SESSION),
      unreadMentionsByUuid: {
        "message-stale-index": {
          uuid: "message-stale-index",
          streamUuid: MESSAGE_STREAM_UUID,
          topicUuid: MESSAGE_TOPIC_UUID,
          createdAt: "2026-06-22T10:10:00Z",
        },
      },
      unreadMentionsCount: 1,
      unreadMentionsStatus: "ready",
      unreadMentionsRuntimeGeneration: WORKSPACE_SESSION.runtimeGeneration - 1,
    });
    mockMentionsPage([
      createWorkspaceMessage({
        uuid: "message-stale-index",
        read: true,
        mentioned: true,
        payload: { kind: "markdown", content: "Read mention with stale index" },
      }),
    ]);

    renderActivityPage("/activity/mentions");

    expect(await screen.findByText("Read mention with stale index")).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Unread mention" })).not.toBeInTheDocument();
  });

  it("shows the mentions empty state", async () => {
    setWorkspaceSession();
    mockMentionsPage([]);

    renderActivityPage("/activity/mentions");

    expect(await screen.findByText("No mentions yet")).toBeInTheDocument();
  });

  it("shows a specific empty state for unread mentions", async () => {
    setWorkspaceSession();
    mockMentionsPage([]);

    renderActivityPage("/activity/mentions");
    expect(await screen.findByText("No mentions yet")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Unread" }));

    expect(await screen.findByText("No unread mentions")).toBeInTheDocument();
  });

  it("shows a retry action when mentions fail to load", async () => {
    setWorkspaceSession();
    fetchMyMentionsPage.mockRejectedValueOnce(new Error("request failed"));

    renderActivityPage("/activity/mentions");

    expect(await screen.findByText("Could not load activity messages.")).toBeInTheDocument();
    mockMentionsPage([
      createWorkspaceMessage({
        mentioned: true,
        payload: { kind: "markdown", content: "Mention after retry" },
      }),
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("Mention after retry")).toBeInTheDocument();
    expect(fetchMyMentionsPage).toHaveBeenCalledTimes(2);
  });

  it("keeps newest mentions at the top and loads older mentions at the bottom", async () => {
    setWorkspaceSession();
    seedWorkspaceMessengerContext();
    fetchMyMentionsPage
      .mockResolvedValueOnce({
        messages: [
          adaptMessengerMessage(
            createWorkspaceMessage({
              uuid: "message-new",
              mentioned: true,
              created_at: "2026-06-22T10:10:00Z",
              payload: { kind: "markdown", content: "New mention" },
            }),
          ),
        ],
        nextCursor: "older-cursor",
        hasMore: true,
      })
      .mockResolvedValueOnce({
        messages: [
          adaptMessengerMessage(
            createWorkspaceMessage({
              uuid: "message-old",
              mentioned: true,
              created_at: "2026-06-22T09:10:00Z",
              payload: { kind: "markdown", content: "Old mention" },
            }),
          ),
        ],
        nextCursor: null,
        hasMore: false,
      });

    const { container } = renderActivityPage("/activity/mentions");
    expect(await screen.findByText("New mention")).toBeInTheDocument();
    expect(activityMessageOrder(container, ["Old mention", "New mention"])).toEqual([
      "New mention",
    ]);
    const list = container.querySelector("ul");
    expect(list).not.toBeNull();
    fireEvent.scroll(list as HTMLUListElement, { target: { scrollTop: 0 } });
    fireEvent.scroll(list as HTMLUListElement, { target: { scrollTop: 0 } });

    expect(await screen.findByText("Old mention")).toBeInTheDocument();
    expect(screen.getByText("New mention")).toBeInTheDocument();
    expect(activityMessageOrder(container, ["Old mention", "New mention"])).toEqual([
      "New mention",
      "Old mention",
    ]);
    expect(fetchMyMentionsPage).toHaveBeenCalledTimes(2);
    expect(fetchMyMentionsPage).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        cursor: "older-cursor",
        pageSize: 50,
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it("orders starred pages newest to oldest and appends older messages", async () => {
    setWorkspaceSession();
    seedWorkspaceMessengerContext();
    const labels = ["Oldest starred", "Older starred", "Recent starred", "Newest starred"] as const;
    fetchWorkspaceStarredMessages
      .mockResolvedValueOnce({
        messages: [
          createWorkspaceMessage({
            uuid: "starred-newest",
            created_at: "2026-06-22T10:30:00Z",
            payload: { kind: "markdown", content: "Newest starred" },
          }),
          createWorkspaceMessage({
            uuid: "starred-recent",
            created_at: "2026-06-22T10:20:00Z",
            payload: { kind: "markdown", content: "Recent starred" },
          }),
        ],
        nextPageMarker: "older-starred",
        hasMore: true,
        pageLimit: 50,
      })
      .mockResolvedValueOnce({
        messages: [
          createWorkspaceMessage({
            uuid: "starred-older",
            created_at: "2026-06-22T10:10:00Z",
            payload: { kind: "markdown", content: "Older starred" },
          }),
          createWorkspaceMessage({
            uuid: "starred-oldest",
            created_at: "2026-06-22T10:00:00Z",
            payload: { kind: "markdown", content: "Oldest starred" },
          }),
        ],
        nextPageMarker: null,
        hasMore: false,
        pageLimit: 50,
      });

    const { container } = renderActivityPage("/activity/starred");
    expect(await screen.findByText("Newest starred")).toBeInTheDocument();
    expect(activityMessageOrder(container, labels)).toEqual(["Newest starred", "Recent starred"]);

    const list = container.querySelector("ul");
    expect(list).not.toBeNull();
    fireEvent.scroll(list as HTMLUListElement, { target: { scrollTop: 0 } });
    fireEvent.scroll(list as HTMLUListElement, { target: { scrollTop: 0 } });

    expect(await screen.findByText("Oldest starred")).toBeInTheDocument();
    expect(activityMessageOrder(container, labels)).toEqual([
      "Newest starred",
      "Recent starred",
      "Older starred",
      "Oldest starred",
    ]);
    expect(fetchWorkspaceStarredMessages).toHaveBeenCalledTimes(2);
    expect(fetchWorkspaceStarredMessages).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        pageLimit: 50,
        pageMarker: "older-starred",
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it("opens the native Workspace drafts page", () => {
    renderActivityPage("/activity/drafts");

    expect(screen.getByText("Drafts")).toBeInTheDocument();
    expect(screen.getByText("Workspace session is not ready yet.")).toBeInTheDocument();
    expect(fetchWorkspaceStarredMessages).not.toHaveBeenCalled();
  });

  it("uses full-width layout container for activity content", () => {
    const { container } = renderActivityPage("/activity/drafts");
    const pageRoot = container.querySelector("header")?.parentElement;

    expect(pageRoot).not.toBeNull();
    expect(pageRoot).toHaveClass("w-full");
    expect(pageRoot).toHaveClass("flex-1");
    expect(pageRoot).not.toHaveClass("max-w-narrow-page");
  });

  it("loads drafts explicitly and keeps compact sidebar context on the card", async () => {
    setWorkspaceSession();
    seedWorkspaceMessengerContext();
    const ownerKey = workspaceRuntimeOwnerKey(WORKSPACE_SESSION);
    act(() => {
      useMessengerStore.setState((state) => ({
        streamsById: {
          ...state.streamsById,
          "stream-1": { ...state.streamsById["stream-1"]!, color: 0x2563eb },
        },
      }));
      useWorkspaceComposerDraftStore.setState({
        draftsByKey: {
          [`${ownerKey}:draft-1`]: {
            key: `${ownerKey}:draft-1`,
            draftUuid: "draft-1",
            ownerKey,
            conversationId: "topic:stream-1:topic-1",
            streamUuid: "stream-1",
            topicUuid: "topic-1",
            snapshotId: "snapshot-1",
            content: {
              text: "Review the release notes",
              replySession: { tabs: [], activeTabId: null },
            },
            etag: '"1"',
            disposition: "editable",
            syncStatus: "saved",
            serverUpdatedAt: "2026-06-22T10:10:00Z",
            updatedAt: Date.parse("2026-06-22T10:10:00Z"),
          },
        },
      });
    });

    renderActivityPage("/org/acme/project/project-1/activity/drafts");

    await waitFor(() => {
      expect(loadWorkspaceComposerDrafts).toHaveBeenCalledWith(
        expect.objectContaining({
          runtimeContext: expect.objectContaining({ projectId: "project-1" }),
        }),
      );
    });
    expect(screen.getByText("Channel")).toBeInTheDocument();
    expect(screen.getByText("engineering")).toBeInTheDocument();
    expect(screen.getByText("bugs")).toBeInTheDocument();
    expect(screen.getByText("Review the release notes")).toBeInTheDocument();
    expect(screen.getByText("e")).toHaveAttribute("style", "background-color: rgb(37, 99, 235);");
    expect(screen.queryByText("#")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit draft" })).toBeInTheDocument();
  });

  it("shows only deletion retry for a failed consumed draft", () => {
    setWorkspaceSession();
    seedWorkspaceMessengerContext();
    seedWorkspaceDraft({ disposition: "consumed", syncStatus: "failed" });

    renderActivityPage("/org/acme/project/project-1/activity/drafts");

    expect(screen.getByText("Could not delete")).toBeInTheDocument();
    expect(screen.getByText("Review the release notes").closest("button")).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit draft" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry deletion" }));

    expect(deleteWorkspaceComposerDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        runtimeContext: expect.objectContaining({ projectId: WORKSPACE_SESSION.projectId }),
      }),
      "draft-1",
    );
    expect(navigateSpy).not.toHaveBeenCalled();
  });

  it("shows no actions for a consumed draft being deleted", () => {
    setWorkspaceSession();
    seedWorkspaceMessengerContext();
    seedWorkspaceDraft({ disposition: "consumed", syncStatus: "deleting" });

    renderActivityPage("/org/acme/project/project-1/activity/drafts");

    expect(screen.getByText("Deleting")).toBeInTheDocument();
    expect(screen.getByText("Review the release notes").closest("button")).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit draft" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry deletion" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete draft" })).not.toBeInTheDocument();
  });

  it("keeps conflict actions without opening a consumed draft", () => {
    setWorkspaceSession();
    seedWorkspaceMessengerContext();
    seedWorkspaceDraft({ disposition: "consumed", syncStatus: "conflict" });

    renderActivityPage("/org/acme/project/project-1/activity/drafts");

    expect(screen.getByText("Review the release notes").closest("button")).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit draft" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Use server version" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Keep my version" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete draft" })).toBeInTheDocument();
  });

  it("does not apply a stale Workspace load after an A to B to A runtime switch", async () => {
    let resolveFirstLoad:
      | ((value: {
          messages: WorkspaceMessengerMessageDto[];
          nextPageMarker: null;
          hasMore: false;
          pageLimit: number | null;
        }) => void)
      | undefined;
    const nextSession: WorkspaceAuthSession = {
      ...WORKSPACE_SESSION,
      accountId: "account-2",
      instanceId: "instance-2",
      organizationId: "bravo",
      projectId: "project-2",
      userUuid: "user-9",
      runtimeGeneration: 2,
    };
    const returnedSession: WorkspaceAuthSession = {
      ...WORKSPACE_SESSION,
      runtimeGeneration: 3,
    };

    setWorkspaceSession();
    seedWorkspaceMessengerContext();
    fetchWorkspaceStarredMessages
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirstLoad = resolve;
          }),
      )
      .mockResolvedValueOnce({
        messages: [
          createWorkspaceMessage({
            uuid: "message-b",
            project_id: nextSession.projectId,
            user_uuid: nextSession.userUuid,
            payload: { kind: "markdown", content: "Org B starred message" },
          }),
        ],
        nextPageMarker: null,
        hasMore: false,
        pageLimit: null,
      })
      .mockResolvedValueOnce({
        messages: [
          createWorkspaceMessage({
            uuid: "message-a-fresh",
            payload: { kind: "markdown", content: "Fresh Org A starred message" },
          }),
        ],
        nextPageMarker: null,
        hasMore: false,
        pageLimit: null,
      });

    const { rerender } = renderActivityPage("/activity/starred");

    await waitFor(() => {
      expect(fetchWorkspaceStarredMessages).toHaveBeenCalledTimes(1);
    });

    act(() => {
      setWorkspaceSession(nextSession);
    });
    rerender(
      <MemoryRouter initialEntries={["/activity/starred"]}>
        <Routes>
          <Route path="/activity/:filter" element={<ActivityPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("Org B starred message")).toBeInTheDocument();
    });

    act(() => {
      setWorkspaceSession(returnedSession);
    });
    rerender(
      <MemoryRouter initialEntries={["/activity/starred"]}>
        <Routes>
          <Route path="/activity/:filter" element={<ActivityPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("Fresh Org A starred message")).toBeInTheDocument();
    });

    await act(async () => {
      resolveFirstLoad?.({
        messages: [
          createWorkspaceMessage({
            uuid: "message-a",
            payload: { kind: "markdown", content: "Org A starred message" },
          }),
        ],
        nextPageMarker: null,
        hasMore: false,
        pageLimit: null,
      });
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(screen.getByText("Fresh Org A starred message")).toBeInTheDocument();
      expect(screen.queryByText("Org A starred message")).not.toBeInTheDocument();
    });
  });

  it("initializes Workspace starred list at the latest messages", async () => {
    const restoreScrollHeight = mockElementScrollHeight(1200);
    try {
      setWorkspaceSession();
      seedWorkspaceMessengerContext();
      mockWorkspaceStarredPage([
        createWorkspaceMessage({
          uuid: "message-10",
          payload: { kind: "markdown", content: "starred first" },
          created_at: "2026-06-22T10:00:00Z",
        }),
        createWorkspaceMessage({
          uuid: "message-20",
          payload: { kind: "markdown", content: "starred latest" },
          created_at: "2026-06-22T10:01:00Z",
        }),
      ]);

      const { container } = renderActivityPage("/activity/starred");

      await waitFor(() => {
        expect(screen.getByText("starred latest")).toBeInTheDocument();
      });

      const list = container.querySelector("ul");
      expect(list).not.toBeNull();
      expect((list as HTMLUListElement).scrollTop).toBe(0);
    } finally {
      restoreScrollHeight();
    }
  });
});
