import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useWorkspaceMessageStore } from "~/applications/messenger/model/messages/message.model";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceRuntimeContext } from "~/platform/sessions/workspace-runtime.types";
import { createMessagesIndexSource } from "../messages/messages-consumers";
import { createChatsCatalogSource, selectHasUnreadPersonalDm, useChatsCatalog } from "./chats";
import { useMessengerStore } from "./messenger.model";
import type { MessengerStream } from "../messenger.types";

const runtime: WorkspaceRuntimeContext = {
  accountId: "account-a",
  instanceId: "instance",
  organizationId: "organization",
  organizationOrigin: "https://workspace.example.test",
  projectId: "project",
  userUuid: "user",
  accessToken: "synthetic-token",
  runtimeGeneration: 1,
};

afterEach(() => {
  useMessengerStore.getState().clear();
  useWorkspaceMessageStore.getState().clear();
  useWorkspaceAuthStore.getState().clear();
});

it("keeps unchanged snapshots stable and prevents an old reader from regaining access after A → B → A", () => {
  const ownerKey = workspaceRuntimeOwnerKey(runtime);
  useMessengerStore.getState().startBootstrap(ownerKey);
  useWorkspaceMessageStore.getState().setOwner(ownerKey, false);
  let current = runtime;
  const getRuntime = () => current;
  const chats = createChatsCatalogSource(runtime, getRuntime);
  const messages = createMessagesIndexSource(runtime, getRuntime);
  const catalog = chats.getSnapshot();
  const index = messages.getSnapshot();
  expect(catalog.ownerKey).toBe(ownerKey);
  expect(index.ownerKey).toBe(ownerKey);
  const catalogChanged = vi.fn();
  const unsubscribe = chats.subscribe(catalogChanged);
  try {
    useMessengerStore.getState().setRealtimeCursor(ownerKey, 1);
    expect(chats.getSnapshot()).toBe(catalog);
    expect(messages.getSnapshot()).toBe(index);
    expect(catalogChanged).not.toHaveBeenCalled();

    current = { ...runtime, accountId: "account-b", runtimeGeneration: 2 };
    expect(chats.getSnapshot().ownerKey).toBeNull();
    expect(messages.getSnapshot().ownerKey).toBeNull();

    current = { ...runtime, runtimeGeneration: 3 };
    expect(chats.getSnapshot().ownerKey).toBeNull();
    expect(messages.getSnapshot().ownerKey).toBeNull();
    expect(createChatsCatalogSource(current, getRuntime).getSnapshot()).toBe(catalog);
    expect(createMessagesIndexSource(current, getRuntime).getSnapshot()).toBe(index);
  } finally {
    unsubscribe();
  }
});

it("tracks unread personal messages and clears the indicator on read or account switch", () => {
  const auth = useWorkspaceAuthStore.getState();
  const session = {
    ...runtime,
    organizationOrigin: "https://workspace.example.test",
    login: "user@example.test",
    profile: {
      uuid: runtime.userUuid,
      username: "user",
      firstName: null,
      lastName: null,
      email: null,
    },
  };
  auth.setSession(session);
  const ownerKey = workspaceRuntimeOwnerKey(runtime);
  const catalog = useMessengerStore.getState();
  catalog.startBootstrap(ownerKey);

  const direct: MessengerStream = {
    uuid: "11111111-1111-4111-8111-111111111111",
    projectId: runtime.projectId,
    ownerUuid: runtime.userUuid,
    userUuid: runtime.userUuid,
    role: "member",
    notificationMode: "muted",
    name: "Personal chat",
    description: "",
    unreadCount: 0,
    activeUnreadCount: 0,
    passiveUnreadCount: 0,
    sourceName: "native",
    audience: "private",
    isPrivate: true,
    inviteOnly: false,
    announce: false,
    isArchived: false,
    directUserUuid: "peer",
    lastMessageUuid: null,
    createdAt: "2026-11-29T00:00:00Z",
    updatedAt: "2026-11-29T00:00:00Z",
  };
  for (const stream of [
    direct,
    {
      ...direct,
      uuid: "22222222-2222-4222-8222-222222222222",
      isPrivate: false,
      directUserUuid: null,
      unreadCount: 2,
    },
    {
      ...direct,
      uuid: "33333333-3333-4333-8333-333333333333",
      directUserUuid: null,
      unreadCount: 2,
    },
    {
      ...direct,
      uuid: "44444444-4444-4444-8444-444444444444",
      directUserUuid: runtime.userUuid,
      unreadCount: 2,
    },
  ]) {
    catalog.upsertStream(ownerKey, stream);
  }

  const { result } = renderHook(() => useChatsCatalog(selectHasUnreadPersonalDm));
  expect(result.current).toBe(false);

  const unread = { ...direct, unreadCount: 1, passiveUnreadCount: 1 };
  act(() => catalog.upsertStream(ownerKey, unread));
  expect(result.current).toBe(true);

  act(() => catalog.upsertStream(ownerKey, direct));
  expect(result.current).toBe(false);

  act(() => {
    catalog.upsertStream(ownerKey, unread);
    auth.setSession({ ...session, accountId: "account-b" });
    auth.setCurrentAccountId("account-b");
  });
  expect(result.current).toBe(false);

  act(() => auth.setCurrentAccountId(session.accountId));
  expect(result.current).toBe(true);
});
