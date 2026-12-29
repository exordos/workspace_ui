import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EncryptedChatServiceState } from "~/applications/messenger/features/decrypted-message/encrypted-chat-message/encrypted-chat-service-actions.lib";
import type { EncryptedChatServiceMessageProps } from "~/applications/messenger/features/decrypted-message/encrypted-chat-message/encrypted-chat-service-message.ui";
import { useMessengerStore } from "~/applications/messenger/model/chats/messenger.model";
import {
  ensureChatDeviceIdentity,
  notifyRealChatKeyChanges,
  realChatKeyStorage,
} from "~/applications/messenger/model/crypto/chat-crypto-resources.lib";
import * as cryptoRuntime from "~/applications/messenger/model/crypto/chat-crypto-runtime.lib";
import { encodeChatE2eePayload } from "~/applications/messenger/model/crypto/chat-e2ee-payload-adapters.lib";
import { createRealChatCryptoProvider } from "~/applications/messenger/model/crypto/chat-real-crypto-provider.lib";
import {
  getSelectedWorkspaceMessageStore,
  useWorkspaceMessageStore,
} from "~/applications/messenger/model/messages/message.model";
import type { MessengerOutgoingMessage } from "~/applications/messenger/model/messages/outgoing/messenger-outbox.types";
import type {
  MessengerMessage,
  MessengerStream,
} from "~/applications/messenger/model/messenger.types";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { setLocale } from "~/i18n/i18n";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import {
  buildWorkspaceForwardUrn,
  buildWorkspaceSecretUrn,
} from "~/shared/lib/workspace-reference-urn.lib";
import { createSession } from "~/test/workspace-session.fixture";
import * as quoteResolver from "../../model/messages/messenger-quote-resolver.hook";
import { WorkspaceEncryptedMessageBubble } from "./workspace-encrypted-message-bubble.ui";
import { WorkspaceAudioProvider } from "./workspace-message-audio.ui";
import { WorkspaceMessageBubble } from "./workspace-message-bubble.ui";
import { createWorkspaceMessageListServerItem } from "./workspace-message-list-grouping.lib";
import { WorkspaceMessageListWithPreparation as WorkspaceMessageList } from "./workspace-message-list-with-preparation.ui";
import { WorkspaceMessageQuote } from "./workspace-message-quote.ui";
import type { LoadWorkspaceFilePreview } from "./messenger-workspace-message-file-preview.hook";
import type { WorkspaceMessageBubbleProps } from "./workspace-message-bubble.types";
function createStream(overrides: Partial<MessengerStream> = {}): MessengerStream {
  return {
    uuid: "11111111-1111-4111-8111-111111111111",
    projectId: "project-a",
    ownerUuid: "user-a",
    userUuid: "user-a",
    role: "owner",
    notificationMode: "all_messages",
    name: "general",
    description: "",
    unreadCount: 0,
    audience: "channel",
    isPrivate: false,
    inviteOnly: false,
    announce: false,
    isArchived: false,
    directUserUuid: null,
    lastMessageUuid: null,
    createdAt: "2026-06-22T10:10:00Z",
    updatedAt: "2026-06-22T10:10:00Z",
    ...overrides,
  };
}

function message(uuid: string, payload: MessengerMessage["payload"]): MessengerMessage {
  return {
    uuid,
    conversationId:
      "topic:11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222",
    projectId: "project-a",
    streamUuid: "11111111-1111-4111-8111-111111111111",
    topicUuid: "22222222-2222-4222-8222-222222222222",
    authorUuid: "author",
    userUuid: "author",
    payload,
    read: true,
    pinned: false,
    starred: false,
    isOwn: false,
    reactions: {},
    reactionUserUuidsByEmojiName: {},
    ownReactionUuidsByEmojiName: {},
    createdAt: "2026-10-01T00:00:00Z",
    updatedAt: "2026-10-01T00:00:00Z",
  };
}

function seedMessageRuntime(userUuid: string) {
  useWorkspaceAuthStore.getState().setSession(
    createSession("a", {
      accountId: "account",
      instanceId: "instance",
      organizationId: "org",
      organizationOrigin: "http://127.0.0.1:9100",
      userUuid,
    }),
  );
  const runtime = useWorkspaceAuthStore.getState().getCurrentRuntimeContext();
  if (runtime == null) throw new Error("Missing runtime");
  return runtime;
}

async function seedRealEncryptedMessage(
  text: string,
  uuid = "55555555-5555-4555-8555-555555555555",
) {
  // Distinct historical keys belong to messages within the same authorized session.
  const runtime =
    useWorkspaceAuthStore.getState().getCurrentRuntimeContext() ?? seedMessageRuntime("author");
  const owner = workspaceRuntimeOwnerKey(runtime);
  const keyUuid = crypto.randomUUID();
  const provider = createRealChatCryptoProvider();
  const keys = await provider.createGroupKey();
  if (!keys.ok) throw new Error("Missing group key");
  const stream = createStream({
    userUuid: runtime.userUuid,
    encryption: true,
    currentEncryptionKey: {
      keyUuid,
    },
  });
  useMessengerStore.getState().startBootstrap(owner);
  useMessengerStore.getState().upsertStream(owner, stream);
  useWorkspaceMessageStore.getState().setOwner(owner, false);
  const device = await ensureChatDeviceIdentity(runtime, () => true);
  await realChatKeyStorage.writeChatKey(
    { owner: runtime, deviceId: device.deviceId, streamUuid: stream.uuid, keyUuid },
    { groupKey: keys.value },
  );
  const encrypted = await provider.encryptMessage({
    groupKey: keys.value,
    plaintext: new TextEncoder().encode(text),
    context: { streamUuid: stream.uuid, keyUuid },
  });
  if (!encrypted.ok) throw new Error("Encrypt failed");
  const wire = encodeChatE2eePayload({
    kind: "e2ee",
    keyUuid,
    content: encrypted.value,
  });
  if (wire.kind !== "e2ee") throw new Error("Unexpected payload");
  const stored = message(uuid, {
    kind: "e2ee",
    keyUuid: wire.key_uuid,
    content: wire.content,
  });
  useWorkspaceMessageStore.getState().applyLiveCreatedMessage(stored);
  return { stored, owner, stream, runtime, device };
}
function MessageBubbleFixture({
  message,
  usersById = {},
  ...props
}: Readonly<
  Omit<WorkspaceMessageBubbleProps, "message" | "usersById"> & {
    message: MessengerMessage;
    usersById?: WorkspaceMessageBubbleProps["usersById"];
  }
>) {
  return (
    <WorkspaceMessageBubble
      {...props}
      usersById={usersById}
      message={createWorkspaceMessageListServerItem(message)}
    />
  );
}

function view(stored: MessengerMessage) {
  return (
    <MessageBubbleFixture message={stored} currentUserUuid="author" isFirstInGroup isLastInGroup />
  );
}
describe("key request service messages", () => {
  afterEach(() => {
    cleanup();
    setLocale("en");
  });

  function requestFixture({
    own = true,
    currentDevice = true,
    canManage = true,
    hasKey = false,
    requestStatus = "pending",
    deviceName = "iPhone",
    actions = [],
  }: {
    own?: boolean;
    currentDevice?: boolean;
    canManage?: boolean;
    hasKey?: boolean;
    requestStatus?: EncryptedChatServiceState["requestStatus"];
    deviceName?: string;
    actions?: EncryptedChatServiceMessageProps["actions"];
  } = {}) {
    const request = message("request", {
      kind: "key_request",
      keyUuid: "generation",
      deviceId: "iphone",
      deviceName,
      publicKey: "opaque-public-key",
    });
    const currentUserUuid = own ? request.authorUuid : "observer";
    const state: EncryptedChatServiceState = {
      deviceId: currentDevice ? "iphone" : "macbook",
      canManageKeys: canManage,
      hasKey,
      requestStatus,
    };
    const props = {
      message: request,
      currentUserUuid,
      isFirstInGroup: true,
      isLastInGroup: true,
      resolveAuthorLabel: () => "Алексей",
      actions: {
        getKeyServiceState: () => state,
        getKeyRequestActions: () => actions,
      },
    };
    return { props };
  }

  it.each`
    own      | currentDevice | canManage | hasKey   | hint           | transfer | reject
    ${true}  | ${true}       | ${true}   | ${false} | ${"elsewhere"} | ${false} | ${false}
    ${true}  | ${true}       | ${false}  | ${false} | ${"wait"}      | ${false} | ${false}
    ${true}  | ${false}      | ${true}   | ${true}  | ${"none"}      | ${true}  | ${true}
    ${true}  | ${false}      | ${true}   | ${false} | ${"missing"}   | ${false} | ${true}
    ${true}  | ${false}      | ${false}  | ${true}  | ${"wait"}      | ${false} | ${false}
    ${true}  | ${false}      | ${false}  | ${false} | ${"wait"}      | ${false} | ${false}
    ${false} | ${false}      | ${true}   | ${true}  | ${"none"}      | ${true}  | ${true}
    ${false} | ${false}      | ${true}   | ${false} | ${"missing"}   | ${false} | ${true}
    ${false} | ${false}      | ${false}  | ${true}  | ${"none"}      | ${false} | ${false}
    ${false} | ${false}      | ${false}  | ${false} | ${"none"}      | ${false} | ${false}
  `(
    "renders account, device, rights and local key state: %j",
    (scenario: {
      own: boolean;
      currentDevice: boolean;
      canManage: boolean;
      hasKey: boolean;
      hint: string;
      transfer: boolean;
      reject: boolean;
    }) => {
      setLocale("ru");
      const grantKey = vi.fn();
      const rejectKey = vi.fn();
      const actions = [];
      if (scenario.transfer) actions.push({ label: "Передать ключ", onClick: grantKey });
      if (scenario.reject) actions.push({ label: "Отклонить", onClick: rejectKey });
      const f = requestFixture({ ...scenario, actions });
      const { container } = render(<WorkspaceEncryptedMessageBubble {...f.props} />);
      expect(
        screen.getByText(
          scenario.own
            ? "Вы запросили ключ безопасности для устройства «iPhone»"
            : "запросил(а) ключ безопасности для устройства «iPhone»",
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText("Алексей") != null).toBe(!scenario.own);
      const hints = {
        elsewhere:
          "Подтвердите запрос на другом устройстве с ключом или дождитесь предоставления доступа",
        wait: "Дождитесь предоставления доступа, чтобы увидеть сообщения",
        missing: "На этом устройстве нет запрошенного ключа",
      };
      for (const [key, text] of Object.entries(hints))
        expect(screen.queryByText(text) != null).toBe(scenario.hint === key);
      const transfer = screen.queryByRole("button", { name: "Передать ключ" });
      const reject = screen.queryByRole("button", { name: "Отклонить" });
      expect(transfer != null).toBe(scenario.transfer);
      expect(reject != null).toBe(scenario.reject);
      if (transfer) {
        fireEvent.click(transfer);
        expect(grantKey).toHaveBeenCalledOnce();
      }
      if (reject) {
        fireEvent.click(reject);
        expect(rejectKey).toHaveBeenCalledOnce();
      }
      expect(container.innerHTML).not.toContain("opaque-public-key");
    },
  );

  it.each(["granted", "rejected"] as const)(
    "does not keep waiting after the request is %s",
    (requestStatus) => {
      setLocale("ru");
      const f = requestFixture({ currentDevice: false, hasKey: true, requestStatus });
      render(<WorkspaceEncryptedMessageBubble {...f.props} />);
      expect(screen.getByRole("status")).toHaveTextContent(
        requestStatus === "granted" ? "Ключ отправлен" : "Запрос отклонён.",
      );
      expect(screen.queryByText(/Дождитесь|Подтвердите запрос/)).toBeNull();
      expect(screen.queryByRole("button")).toBeNull();
    },
  );

  it("disables pending actions on another device and preserves the English device label", () => {
    const grantKey = vi.fn();
    const f = requestFixture({
      currentDevice: false,
      hasKey: true,
      actions: [
        { label: "Send key", onClick: grantKey, disabled: true },
        { label: "Reject", onClick: vi.fn(), disabled: true },
      ],
    });
    render(<WorkspaceEncryptedMessageBubble {...f.props} />);
    expect(
      screen.getByText("You requested a security key for device “iPhone”"),
    ).toBeInTheDocument();
    const transfer = screen.getByRole("button", { name: "Send key" });
    expect(transfer).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reject" })).toBeDisabled();
    fireEvent.click(transfer);
    expect(grantKey).not.toHaveBeenCalled();
  });

  it("does not offer cross-device approval until the scoped session is available", () => {
    const f = requestFixture({ deviceName: "  " });
    render(
      <WorkspaceEncryptedMessageBubble {...f.props} actions={{ getKeyServiceState: () => null }} />,
    );
    expect(
      screen.getByText("You requested a security key for device “Unknown device”"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Approve the request/)).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("key response service messages", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    setLocale("en");
    useWorkspaceMessageStore.getState().clear();
    useWorkspaceAuthStore.getState().clear();
  });

  function responseFixture(kind: "key_grant" | "key_reject") {
    const request = {
      ...message("request", {
        kind: "key_request",
        keyUuid: "generation",
        deviceId: "recipient-device",
        deviceName: "iPhone",
        publicKey: "opaque-public-key",
      }),
      authorUuid: "recipient",
    };
    const responseFields = {
      keyUuid: "generation",
      requestMessageUuid: request.uuid,
      senderDeviceId: "issuer-device",
      recipientDeviceId: "recipient-device",
    };
    const response = message(
      "response",
      kind === "key_grant"
        ? { ...responseFields, kind, content: "opaque-encrypted-key" }
        : { ...responseFields, kind },
    );
    const state: EncryptedChatServiceState = {
      deviceId: "recipient-device",
      canManageKeys: false,
      hasKey: true,
      requestStatus: kind === "key_grant" ? "granted" : "rejected",
    };
    const props = {
      message: response,
      currentUserUuid: "observer",
      isFirstInGroup: true,
      isLastInGroup: true,
      resolveAuthorLabel: (uuid: string) => ({ author: "Алексей", recipient: "Саша" })[uuid],
      actions: { getKeyServiceState: () => state },
    };
    const runtime = seedMessageRuntime("recipient");
    useWorkspaceMessageStore.getState().setOwner(workspaceRuntimeOwnerKey(runtime), false);
    return { request, props, state };
  }

  it.each([
    [
      "key_grant",
      "Алексей передал(а) ключ безопасности пользователю Саша для устройства «iPhone»",
      "Вы передали ключ безопасности пользователю Саша для устройства «iPhone»",
    ],
    [
      "key_reject",
      "Алексей отклонил(а) запрос ключа безопасности пользователя Саша для устройства «iPhone»",
      "Вы отклонили запрос ключа безопасности пользователя Саша для устройства «iPhone»",
    ],
  ] as const)("names actor, recipient and device in %s", (kind, title, ownTitle) => {
    const { request, props } = responseFixture(kind);
    setLocale("ru");
    useWorkspaceMessageStore.getState().applyLiveCreatedMessage(request);
    const { rerender, container } = render(<WorkspaceEncryptedMessageBubble {...props} />);
    expect(screen.getByText(title)).toBeInTheDocument();
    rerender(<WorkspaceEncryptedMessageBubble {...props} currentUserUuid="author" />);
    expect(screen.getByText(ownTitle)).toBeInTheDocument();
    expect(container.innerHTML).not.toContain("opaque-encrypted-key");
    expect(container.innerHTML).not.toContain("opaque-public-key");
  });

  it.each([
    ["key_grant", "ru", "Алексей передал(а) вам ключ безопасности для устройства «iPhone»"],
    [
      "key_reject",
      "ru",
      "Алексей отклонил(а) ваш запрос ключа безопасности для устройства «iPhone»",
    ],
    ["key_grant", "en", "Алексей sent you a security key for device “iPhone”"],
    ["key_reject", "en", "Алексей rejected your security key request for device “iPhone”"],
  ] as const)("personalizes %s for the recipient in %s", (kind, locale, title) => {
    const { request, props } = responseFixture(kind);
    setLocale(locale);
    useWorkspaceMessageStore.getState().applyLiveCreatedMessage(request);
    render(<WorkspaceEncryptedMessageBubble {...props} currentUserUuid="recipient" />);
    expect(screen.getByText(title)).toBeInTheDocument();
    expect(screen.queryByText(/Владелец канала|channel owner/)).toBeNull();
  });

  it("distinguishes two devices of one account and only reports locally available keys", () => {
    const { request, props, state } = responseFixture("key_grant");
    setLocale("ru");
    useWorkspaceMessageStore
      .getState()
      .applyLiveCreatedMessage({ ...request, authorUuid: "author" });
    const { rerender } = render(
      <WorkspaceEncryptedMessageBubble
        {...props}
        currentUserUuid="author"
        actions={{ getKeyServiceState: () => ({ ...state, deviceId: "issuer-device" }) }}
      />,
    );
    expect(
      screen.getByText("Вы передали ключ безопасности для устройства «iPhone»"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
    rerender(
      <WorkspaceEncryptedMessageBubble
        {...props}
        currentUserUuid="author"
        actions={{ getKeyServiceState: () => ({ ...state, hasKey: false }) }}
      />,
    );
    expect(screen.queryByRole("status")).toBeNull();
    rerender(<WorkspaceEncryptedMessageBubble {...props} currentUserUuid="author" />);
    expect(screen.getByRole("status")).toHaveTextContent("Ключ доступен на этом устройстве");
  });

  it("resolves a late request and puts recipient-device retry on a separate row", () => {
    const { request, props, state } = responseFixture("key_reject");
    const retry = vi.fn();
    const actions = {
      ...props.actions,
      getKeyRequestActions: () => [{ label: "Request key", onClick: retry }],
    };
    const listProps = {
      messages: [props.message],
      conversationId: props.message.conversationId,
      currentUserUuid: "recipient",
      resolveAuthorLabel: props.resolveAuthorLabel,
      actions,
    };
    const { rerender } = render(<WorkspaceMessageList {...listProps} />);
    fireEvent.click(screen.getByRole("button", { name: /1 event.*Status unavailable/ }));
    expect(screen.getByText("Recipient information is unavailable.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Request" })).toBeNull();
    act(() => useWorkspaceMessageStore.getState().applyLiveCreatedMessage(request));
    expect(screen.getByRole("status")).toHaveTextContent("Action required");
    const title = screen.getByText(
      "Алексей rejected your security key request for device “iPhone”",
    );
    const retryDescription = screen.getByText("You can request the key again");
    const button = screen.getByRole("button", { name: "Request" });
    expect(button.parentElement).toBe(retryDescription.parentElement);
    expect(retryDescription.parentElement).not.toBe(title.parentElement?.parentElement);
    fireEvent.click(button);
    expect(retry).toHaveBeenCalledOnce();
    rerender(
      <WorkspaceMessageList
        {...listProps}
        actions={{
          ...actions,
          getKeyServiceState: () => ({ ...state, deviceId: "another-device" }),
        }}
      />,
    );
    expect(screen.queryByRole("button", { name: "Request" })).toBeNull();
    expect(screen.queryByText("You can request the key again")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("keeps pending retry disabled and uses the short Russian action label", () => {
    const { request, props } = responseFixture("key_reject");
    setLocale("ru");
    useWorkspaceMessageStore.getState().applyLiveCreatedMessage(request);
    const retry = vi.fn();
    render(
      <WorkspaceEncryptedMessageBubble
        {...props}
        currentUserUuid="recipient"
        actions={{
          ...props.actions,
          getKeyRequestActions: () => [{ label: "Запросить ключ", onClick: retry, disabled: true }],
        }}
      />,
    );
    const button = screen.getByRole("button", { name: "Запросить" });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(retry).not.toHaveBeenCalled();
  });

  it.each([
    { projectId: "other-project" },
    { streamUuid: "99999999-9999-4999-8999-999999999999" },
    { payload: { kind: "markdown", content: "not a request" } },
    {
      payload: {
        kind: "key_request",
        keyUuid: "other-generation",
        deviceId: "recipient-device",
        deviceName: "device",
        publicKey: "opaque",
      },
    },
    {
      payload: {
        kind: "key_request",
        keyUuid: "generation",
        deviceId: "other-device",
        deviceName: "device",
        publicKey: "opaque",
      },
    },
  ] satisfies Partial<MessengerMessage>[])(
    "does not infer a recipient from an unrelated request %j",
    (overrides) => {
      const { request, props } = responseFixture("key_grant");
      useWorkspaceMessageStore.getState().applyLiveCreatedMessage({ ...request, ...overrides });
      render(<WorkspaceEncryptedMessageBubble {...props} currentUserUuid="recipient" />);
      expect(screen.getByText("Recipient information is unavailable.")).toBeInTheDocument();
      expect(screen.queryByRole("status")).toBeNull();
      expect(screen.queryByText(/Саша|iPhone/)).toBeNull();
    },
  );
});

describe("real encrypted message presentation", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    useMessengerStore.getState().clear();
    useWorkspaceMessageStore.getState().clear();
    useWorkspaceAuthStore.getState().clear();
  });
  it("keeps the shared quote after an outgoing reply becomes a saved encrypted message", async () => {
    const source = await seedRealEncryptedMessage(
      "Original **encrypted quote**",
      "44444444-4444-4444-8444-444444444444",
    );
    const markdown = `[Alice](urn:quote:${source.stored.uuid})\n\nMy encrypted answer`;
    const { stored, owner, device } = await seedRealEncryptedMessage(markdown);
    if (stored.payload.kind !== "e2ee") throw new Error("Missing encrypted payload");
    const outgoing: MessengerOutgoingMessage = {
      canonicalMessageUuid: crypto.randomUUID(),
      placementUuid: stored.uuid,
      ownerKey: owner,
      conversationId: stored.conversationId,
      projectId: stored.projectId,
      streamUuid: stored.streamUuid,
      topicUuid: stored.topicUuid,
      authorUuid: stored.authorUuid,
      markdown,
      sourceMarkdown: markdown,
      status: "sending",
      createdAt: stored.createdAt,
      updatedAt: stored.updatedAt,
      attempt: 1,
      error: null,
      includeStreamConversation: false,
      encryption: { keyUuid: stored.payload.keyUuid, deviceId: device.deviceId },
    };
    const props = { currentUserUuid: "author", conversationId: stored.conversationId };
    const { container, rerender, unmount } = render(
      <WorkspaceMessageList {...props} messages={[]} outgoingMessages={[outgoing]} />,
    );
    expect(await screen.findByText("encrypted quote")).toBeInTheDocument();
    const quoteHtml = container.querySelector("[data-workspace-quote='true']")?.innerHTML;
    expect(quoteHtml).toBeTruthy();

    rerender(<WorkspaceMessageList {...props} messages={[stored]} outgoingMessages={[]} />);
    await waitFor(() =>
      expect(container.querySelector(`[data-message-uuid='${stored.uuid}']`)).toHaveAttribute(
        "data-message-kind",
        "server",
      ),
    );
    expect(await screen.findByText("My encrypted answer")).toBeInTheDocument();
    expect(await screen.findByText("encrypted quote")).toBeInTheDocument();
    expect(container.querySelector("[data-workspace-quote='true']")?.innerHTML).toBe(quoteHtml);
    expect(container.querySelector("blockquote.workspace-message-quote-reference")).toBeNull();
    expect(useWorkspaceMessageStore.getState().messagesById[stored.uuid]?.payload).toEqual(
      stored.payload,
    );
    expect(useWorkspaceMessageStore.getState().messagesById[source.stored.uuid]?.payload).toEqual(
      source.stored.payload,
    );

    unmount();
    render(<WorkspaceMessageList {...props} messages={[stored]} outgoingMessages={[]} />);
    expect(await screen.findByText("encrypted quote")).toBeInTheDocument();
  });

  it.each([
    { selectedText: undefined, encryptedChat: true },
    { selectedText: "Saved selected fragment", encryptedChat: true },
    { selectedText: undefined, encryptedChat: false },
  ])(
    "uses the original historical key for a quote (encryptedChat=$encryptedChat, selectedText=$selectedText)",
    async ({ selectedText, encryptedChat }) => {
      const source = await seedRealEncryptedMessage(
        "Historical original text",
        "44444444-4444-4444-8444-444444444444",
      );
      if (source.stored.payload.kind !== "e2ee") throw new Error("Missing source payload");
      const selectedQuery = selectedText == null ? "" : `?text=${encodeURIComponent(selectedText)}`;
      const { stored } = await seedRealEncryptedMessage(
        `[Alice](urn:quote:${source.stored.uuid}${selectedQuery})\n\nReadable reply`,
      );
      if (!encryptedChat) {
        const catalog = useMessengerStore.getState();
        const stream = catalog.streamsById[stored.streamUuid];
        if (stream == null) throw new Error("Missing source stream");
        catalog.upsertStream(source.owner, {
          ...stream,
          encryption: false,
          currentEncryptionKey: null,
        });
      }
      const address = {
        owner: source.runtime,
        deviceId: source.device.deviceId,
        streamUuid: source.stream.uuid,
        keyUuid: source.stored.payload.keyUuid,
      };
      const savedKey = await realChatKeyStorage.readChatKey(address);
      if (savedKey == null) throw new Error("Missing historical key");
      await realChatKeyStorage.removeChatKey(address);
      const { container } = render(view(stored));
      expect(await screen.findByText("Readable reply")).toBeInTheDocument();
      const quote = container.querySelector("[data-workspace-quote='true']");
      await waitFor(() => {
        expect(quote?.querySelector("[data-encrypted-message-state='locked']")).not.toBeNull();
      });
      expect(quote).not.toHaveTextContent("Historical original text");
      expect(quote).not.toHaveTextContent("Saved selected fragment");

      await realChatKeyStorage.writeChatKey(address, savedKey);
      act(() =>
        notifyRealChatKeyChanges({
          ...address,
          ownerKey: source.owner,
          kind: "updated",
        }),
      );
      expect(
        await screen.findByText(selectedText ?? "Historical original text"),
      ).toBeInTheDocument();
      expect(quote?.querySelector("[data-encrypted-message-placeholder]")).toBeNull();

      await realChatKeyStorage.removeChatKey(address);
      act(() =>
        notifyRealChatKeyChanges({
          ...address,
          ownerKey: source.owner,
          kind: "removed",
        }),
      );
      expect(
        screen.queryByText(selectedText ?? "Historical original text"),
      ).not.toBeInTheDocument();
      expect(screen.getByText("Readable reply")).toBeInTheDocument();
      expect(quote?.querySelector("[data-encrypted-message-placeholder]")).not.toBeNull();
    },
  );

  it.each(["key removal", "owner change", "runtime replacement", "source replacement", "unmount"])(
    "rejects a late quoted-message decrypt after %s",
    async (invalidation) => {
      const { stored, runtime, owner, device } = await seedRealEncryptedMessage("Original secret");
      if (stored.payload.kind !== "e2ee") throw new Error("Missing encrypted payload");
      const originalStore = getSelectedWorkspaceMessageStore();
      const payload = stored.payload;
      let complete!: (value: cryptoRuntime.RealChatMessageDecryption) => void;
      const pending = new Promise<cryptoRuntime.RealChatMessageDecryption>((resolve) => {
        complete = resolve;
      });
      const decrypt = vi
        .spyOn(cryptoRuntime, "decryptRealChatMessageResult")
        .mockReturnValueOnce(pending);
      const { container, unmount } = render(
        <WorkspaceMessageQuote
          reference={{ messageUuid: stored.uuid, fallbackAuthorLabel: "Alice" }}
        />,
      );
      await waitFor(() => expect(decrypt).toHaveBeenCalledOnce());
      if (invalidation === "key removal") {
        const address = {
          owner: runtime,
          deviceId: device.deviceId,
          streamUuid: stored.streamUuid,
          keyUuid: stored.payload.keyUuid,
        };
        await realChatKeyStorage.removeChatKey(address);
        act(() => notifyRealChatKeyChanges({ ...address, ownerKey: owner, kind: "removed" }));
      } else if (invalidation === "owner change") {
        act(() => useWorkspaceMessageStore.setState({ ownerKey: "other-owner" }));
      } else if (invalidation === "runtime replacement") {
        const session = useWorkspaceAuthStore.getState().sessions[0];
        if (session == null) throw new Error("Missing session");
        act(() =>
          useWorkspaceAuthStore.getState().setSession({ ...session, accessToken: "new-token" }),
        );
      } else if (invalidation === "source replacement") {
        act(() =>
          useWorkspaceMessageStore.getState().applyLiveCreatedMessage({
            ...stored,
            payload: { ...payload, content: "changed-envelope" },
            updatedAt: "2026-10-02T00:00:00Z",
          }),
        );
      } else {
        unmount();
      }
      await act(async () => {
        complete({ status: "ready", plaintext: "Stale quoted secret" });
        await pending;
      });
      expect(container).not.toHaveTextContent("Stale quoted secret");
      expect(originalStore.getState().messagesById[stored.uuid]?.payload.kind).toBe("e2ee");
      if (invalidation === "runtime replacement") {
        expect(getSelectedWorkspaceMessageStore()).not.toBe(originalStore);
        expect(useWorkspaceMessageStore.getState().messagesById[stored.uuid]).toBeUndefined();
      }
    },
  );

  it("does not reuse decrypted quote text after switching through a forward snapshot", async () => {
    const { stored, owner, runtime, device } =
      await seedRealEncryptedMessage("Original quote secret");
    if (stored.payload.kind !== "e2ee") throw new Error("Missing encrypted payload");
    const reference = { messageUuid: stored.uuid, fallbackAuthorLabel: "Alice" };
    const { container, rerender } = render(<WorkspaceMessageQuote reference={reference} />);
    expect(await screen.findByText("Original quote secret")).toBeInTheDocument();
    rerender(
      <WorkspaceMessageQuote reference={{ ...reference, snapshotMarkdown: "Saved forward" }} />,
    );
    expect(screen.getByText("Saved forward")).toBeInTheDocument();
    const address = {
      owner: runtime,
      deviceId: device.deviceId,
      streamUuid: stored.streamUuid,
      keyUuid: stored.payload.keyUuid,
    };
    await realChatKeyStorage.removeChatKey(address);
    act(() => notifyRealChatKeyChanges({ ...address, ownerKey: owner, kind: "removed" }));
    rerender(<WorkspaceMessageQuote reference={reference} />);
    expect(screen.queryByText("Original quote secret")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(container.querySelector("[data-encrypted-message-state='locked']")).not.toBeNull(),
    );
  });

  it.each(["pending", "ready"])(
    "clears quoted encrypted media and aborts its %s preview when the original key is removed",
    async (previewState) => {
      const imageUuid = "66666666-6666-4666-8666-666666666666";
      const { stored, owner, runtime, device } = await seedRealEncryptedMessage(
        `![photo.png](urn:image:${imageUuid}?content_type=image%2Fpng)\n\nQuoted caption`,
      );
      if (stored.payload.kind !== "e2ee") throw new Error("Missing encrypted payload");
      let complete!: (blob: Blob) => void;
      const pending = new Promise<Blob>((resolve) => {
        complete = resolve;
      });
      const preview = vi.fn<LoadWorkspaceFilePreview>().mockReturnValue(pending);
      const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:encrypted-quote");
      const revokeUrl = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
      const { container } = render(
        <WorkspaceMessageQuote
          reference={{ messageUuid: stored.uuid, fallbackAuthorLabel: "Alice" }}
          onLoadWorkspaceFilePreview={preview}
        />,
      );
      expect(await screen.findByText("Quoted caption")).toBeInTheDocument();
      await waitFor(() => expect(preview).toHaveBeenCalledOnce());
      const image = new Blob(["photo"], { type: "image/png" });
      if (previewState === "ready") {
        await act(async () => {
          complete(image);
          await pending;
        });
        await waitFor(() =>
          expect(container.querySelector("img[src='blob:encrypted-quote']")).not.toBeNull(),
        );
      }
      const address = {
        owner: runtime,
        deviceId: device.deviceId,
        streamUuid: stored.streamUuid,
        keyUuid: stored.payload.keyUuid,
      };
      await realChatKeyStorage.removeChatKey(address);
      act(() => notifyRealChatKeyChanges({ ...address, ownerKey: owner, kind: "removed" }));
      expect(screen.queryByText("Quoted caption")).not.toBeInTheDocument();
      expect(container.querySelector("[data-workspace-quote-media-thumbnail]")).toBeNull();
      expect(preview.mock.calls[0]?.[1].aborted).toBe(true);
      if (previewState === "pending") {
        await act(async () => {
          complete(image);
          await pending;
        });
        expect(createUrl).not.toHaveBeenCalled();
      } else {
        expect(revokeUrl).toHaveBeenCalledWith("blob:encrypted-quote");
      }
    },
  );

  it("renders decrypted external meeting URLs as ordinary links", async () => {
    const url = "https://meet.jit.si/workspace-encrypted-room";
    const { stored } = await seedRealEncryptedMessage(url);
    render(
      <MessageBubbleFixture
        message={stored}
        currentUserUuid="author"
        isFirstInGroup
        isLastInGroup
      />,
    );
    expect(await screen.findByRole("link", { name: url })).toHaveAttribute("href", url);
    expect(screen.queryByRole("button", { name: "Join call" })).not.toBeInTheDocument();
  });

  it("requests the missing historical message key and removes the quick action when the key arrives", async () => {
    const { stored, owner, stream, runtime, device } = await seedRealEncryptedMessage(
      "Restored historical text",
    );
    if (stored.payload.kind !== "e2ee") throw new Error("Expected an encrypted message");
    const address = {
      owner: runtime,
      deviceId: device.deviceId,
      streamUuid: stream.uuid,
      keyUuid: stored.payload.keyUuid,
    };
    const savedKey = await realChatKeyStorage.readChatKey(address);
    if (savedKey == null) throw new Error("Missing saved key");
    await realChatKeyStorage.removeChatKey(address);
    useMessengerStore.getState().upsertStream(owner, {
      ...stream,
      currentEncryptionKey: { keyUuid: crypto.randomUUID() },
    });
    const request = vi.fn();
    const props = {
      message: stored,
      currentUserUuid: "author",
      isFirstInGroup: true,
      isLastInGroup: true,
    };
    const { rerender } = render(
      <MessageBubbleFixture {...props} actions={{ onRequestMessageKey: request }} />,
    );
    const button = await screen.findByRole("button", { name: "Request key for this message" });
    expect(button).toBeVisible();
    expect(button.closest("[data-workspace-message-quick-actions]")).toHaveAttribute(
      "data-visibility",
      "always",
    );
    fireEvent.click(button);
    expect(request).toHaveBeenCalledExactlyOnceWith(stored.uuid);
    rerender(
      <MessageBubbleFixture
        {...props}
        actions={{ onRequestMessageKey: request, requestMessageKeyPending: true }}
      />,
    );
    const pendingButton = screen.getByRole("button", { name: "Request key for this message" });
    expect(pendingButton).toBeDisabled();
    fireEvent.click(pendingButton);
    expect(request).toHaveBeenCalledTimes(1);
    await realChatKeyStorage.writeChatKey(address, savedKey);
    act(() => {
      notifyRealChatKeyChanges({
        kind: "updated",
        ownerKey: owner,
        deviceId: device.deviceId,
        streamUuid: stream.uuid,
        keyUuid: address.keyUuid,
      });
    });
    expect(await screen.findByText("Restored historical text")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Request key for this message" }),
    ).not.toBeInTheDocument();
  });

  it("suppresses a missing-key quick action in previews and after owner invalidation", async () => {
    const { stored, stream, runtime, device } = await seedRealEncryptedMessage("Hidden text");
    if (stored.payload.kind !== "e2ee") throw new Error("Expected an encrypted message");
    await realChatKeyStorage.removeChatKey({
      owner: runtime,
      deviceId: device.deviceId,
      streamUuid: stream.uuid,
      keyUuid: stored.payload.keyUuid,
    });
    const request = vi.fn();
    const props = {
      message: stored,
      currentUserUuid: "author",
      isFirstInGroup: true,
      isLastInGroup: true,
      actions: { onRequestMessageKey: request },
    };
    const { rerender } = render(<MessageBubbleFixture {...props} />);
    expect(
      await screen.findByRole("button", { name: "Request key for this message" }),
    ).toBeInTheDocument();
    rerender(<MessageBubbleFixture {...props} presentationMode="preview" />);
    expect(
      screen.queryByRole("button", { name: "Request key for this message" }),
    ).not.toBeInTheDocument();
    rerender(<MessageBubbleFixture {...props} />);
    expect(
      screen.getByRole("button", { name: "Request key for this message" }),
    ).toBeInTheDocument();
    act(() => useWorkspaceMessageStore.getState().setOwner("another-owner", false));
    expect(
      screen.queryByRole("button", { name: "Request key for this message" }),
    ).not.toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();
  });

  it("does not offer a key request while decryption is pending", async () => {
    const { stored } = await seedRealEncryptedMessage("Pending text");
    const decrypt = vi
      .spyOn(cryptoRuntime, "decryptRealChatMessageResult")
      .mockReturnValue(new Promise(() => {}));
    render(
      <MessageBubbleFixture
        message={stored}
        currentUserUuid="author"
        isFirstInGroup
        isLastInGroup
        actions={{ onRequestMessageKey: vi.fn() }}
      />,
    );
    await waitFor(() => expect(decrypt).toHaveBeenCalledOnce());
    expect(screen.queryByText("Decrypting message…")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Request key for this message" }),
    ).not.toBeInTheDocument();
  });

  it.each(["markdown", "e2ee"] as const)(
    "keeps the bookmark in the author row only for the first incoming %s message",
    async (kind) => {
      seedMessageRuntime("observer");
      const text = "Short reply";
      const { stored } =
        kind === "e2ee"
          ? await seedRealEncryptedMessage(text)
          : { stored: message(crypto.randomUUID(), { kind: "markdown", content: text }) };
      const onSetMessageStarred = vi.fn();
      const props = {
        currentUserUuid: "observer",
        isLastInGroup: true,
        actions: { onSetMessageStarred },
      };
      const { container, rerender } = render(
        <MessageBubbleFixture {...props} message={stored} isFirstInGroup />,
      );
      const body = await screen.findByText(text);
      const first = body.closest("[data-workspace-message-bubble]");
      expect(first).toHaveAttribute("data-bookmark-position", "author");
      expect(first?.querySelector("[data-peer-author-label]")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Add to starred messages" }));
      expect(onSetMessageStarred).toHaveBeenCalledExactlyOnceWith(stored.uuid, true);

      rerender(
        <MessageBubbleFixture
          {...props}
          message={{ ...stored, starred: true }}
          isFirstInGroup={false}
        />,
      );
      const next = screen.getByText(text).closest("[data-workspace-message-bubble]");
      expect(next).toHaveAttribute("data-bookmark-position", "text");
      expect(next?.querySelector("[data-peer-author-label]")).toBeNull();
      // An extra wrapper makes the bookmark measure the bubble instead of the available row.
      expect(next?.parentElement).toBe(container);
      fireEvent.click(screen.getByRole("button", { name: "Remove from starred messages" }));
      expect(onSetMessageStarred).toHaveBeenLastCalledWith(stored.uuid, false);
    },
  );

  it.each(["author", "observer"])(
    "offers quick reply and reactions for decrypted messages viewed by %s, then removes them when the key disappears",
    async (currentUserUuid) => {
      const { stored, owner, stream, runtime, device } = await seedRealEncryptedMessage(
        "Readable encrypted quick actions",
      );
      if (stored.payload.kind !== "e2ee") throw new Error("Expected an encrypted message");
      const reply = vi.fn();
      const react = vi.fn();
      const requestKey = vi.fn();
      const { container } = render(
        <MessageBubbleFixture
          message={stored}
          currentUserUuid={currentUserUuid}
          isFirstInGroup
          isLastInGroup
          actions={{
            onReplyMessage: reply,
            onSetMessageStarred: vi.fn(),
            onToggleMessageReaction: react,
            onRequestMessageKey: requestKey,
          }}
        />,
      );
      expect(container.querySelector("[data-workspace-message-quick-actions]")).toBeNull();
      expect(await screen.findByText("Readable encrypted quick actions")).toBeInTheDocument();
      expect(
        container.querySelector("[data-bookmark-position] [data-message-starred]"),
      ).toBeTruthy();
      const replyButton = screen.getByRole("button", { name: "Reply" });
      expect(replyButton.closest("[data-workspace-message-quick-actions]")).toHaveAttribute(
        "data-visibility",
        "hover",
      );
      fireEvent.click(replyButton);
      expect(reply).toHaveBeenCalledExactlyOnceWith(stored.uuid, undefined);
      const heart = screen.getByRole("button", { name: "Like" });
      fireEvent.click(heart);
      expect(react).toHaveBeenCalledExactlyOnceWith(stored.uuid, "❤️");
      const reactionGroup = heart.closest("[role='group']");
      if (reactionGroup == null) throw new Error("Missing quick reaction group");
      fireEvent.mouseEnter(reactionGroup);
      fireEvent.click(await screen.findByRole("button", { name: "Thumbs up" }));
      expect(react).toHaveBeenLastCalledWith(stored.uuid, "👍");

      await realChatKeyStorage.removeChatKey({
        owner: runtime,
        deviceId: device.deviceId,
        streamUuid: stream.uuid,
        keyUuid: stored.payload.keyUuid,
      });
      act(() =>
        notifyRealChatKeyChanges({
          kind: "removed",
          ownerKey: owner,
          deviceId: device.deviceId,
          streamUuid: stream.uuid,
          keyUuid: stored.payload.kind === "e2ee" ? stored.payload.keyUuid : "",
        }),
      );
      expect(screen.queryByRole("button", { name: "Reply" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Like" })).not.toBeInTheDocument();
      expect(
        await screen.findByRole("button", { name: "Request key for this message" }),
      ).toBeInTheDocument();
      expect(
        container.querySelector('[data-bookmark-position="block"] [data-message-starred]'),
      ).toBeTruthy();
      expect(useWorkspaceMessageStore.getState().messagesById[stored.uuid]?.payload).toEqual(
        stored.payload,
      );
    },
  );

  it("keeps decrypted quick actions out of previews and invalidated owners", async () => {
    const { stored } = await seedRealEncryptedMessage("Scoped quick actions");
    const props = {
      message: stored,
      currentUserUuid: "author",
      isFirstInGroup: true,
      isLastInGroup: true,
      actions: {
        onReplyMessage: vi.fn(),
        onToggleMessageReaction: vi.fn(),
        onRequestMessageKey: vi.fn(),
      },
    };
    const { container, rerender } = render(
      <MessageBubbleFixture {...props} presentationMode="preview" />,
    );
    expect(await screen.findByText("Scoped quick actions")).toBeInTheDocument();
    expect(container.querySelector("[data-workspace-message-quick-actions]")).toBeNull();
    rerender(<MessageBubbleFixture {...props} />);
    expect(screen.getByRole("button", { name: "Reply" })).toBeInTheDocument();
    act(() => useWorkspaceMessageStore.setState({ ownerKey: "other-owner" }));
    expect(screen.queryByText("Scoped quick actions")).not.toBeInTheDocument();
    expect(container.querySelector("[data-workspace-message-quick-actions]")).toBeNull();
  });

  it("shows and toggles shared reactions only while the message is decrypted", async () => {
    const { stored, owner, stream, runtime, device } =
      await seedRealEncryptedMessage("Reacted encrypted text");
    if (stored.payload.kind !== "e2ee") throw new Error("Expected an encrypted message");
    const reacted: MessengerMessage = {
      ...stored,
      reactions: { "👍": 2 },
      ownReactionUuidsByEmojiName: { "👍": "reaction-uuid" },
    };
    const onToggleMessageReaction = vi.fn();
    const renderMessage = (message: MessengerMessage) => (
      <MessageBubbleFixture
        message={message}
        currentUserUuid="author"
        isFirstInGroup
        isLastInGroup
        actions={{ onToggleMessageReaction }}
      />
    );
    const { rerender } = render(renderMessage(reacted));
    expect(screen.queryByRole("button", { name: "👍 2" })).not.toBeInTheDocument();
    expect(await screen.findByText("Reacted encrypted text")).toBeInTheDocument();
    const chip = screen.getByRole("button", { name: "👍 2" });
    expect(chip).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(chip);
    expect(onToggleMessageReaction).toHaveBeenCalledWith(stored.uuid, "👍");

    rerender(
      renderMessage({ ...reacted, reactions: { "👍": 1 }, ownReactionUuidsByEmojiName: {} }),
    );
    expect(screen.getByRole("button", { name: "👍 1" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("button", { name: "👍 2" })).not.toBeInTheDocument();

    await realChatKeyStorage.removeChatKey({
      owner: runtime,
      deviceId: device.deviceId,
      streamUuid: stream.uuid,
      keyUuid: stored.payload.keyUuid,
    });
    act(() => {
      if (stored.payload.kind !== "e2ee") return;
      notifyRealChatKeyChanges({
        kind: "removed",
        ownerKey: owner,
        deviceId: device.deviceId,
        streamUuid: stream.uuid,
        keyUuid: stored.payload.keyUuid,
      });
    });
    expect(screen.queryByText("Reacted encrypted text")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "👍 1" })).not.toBeInTheDocument();
  });
  it("clears visible plaintext after its local key is removed and ignores unrelated removals", async () => {
    const { stored, owner, stream, runtime, device } =
      await seedRealEncryptedMessage("local secret text");
    if (owner == null) throw new Error("Missing owner");
    render(view(stored));
    expect(await screen.findByText("local secret text")).toBeInTheDocument();
    if (stored.payload.kind !== "e2ee") throw new Error("Unexpected payload");
    act(() => {
      notifyRealChatKeyChanges({
        kind: "removed",
        ownerKey: owner,
        deviceId: device.deviceId,
        streamUuid: stream.uuid,
        keyUuid: "unrelated-key",
      });
    });
    expect(screen.getByText("local secret text")).toBeInTheDocument();
    await realChatKeyStorage.removeChatKey({
      owner: runtime,
      deviceId: device.deviceId,
      streamUuid: stream.uuid,
      keyUuid: stored.payload.keyUuid,
    });
    act(() => {
      if (stored.payload.kind !== "e2ee") return;
      notifyRealChatKeyChanges({
        kind: "removed",
        ownerKey: owner,
        deviceId: device.deviceId,
        streamUuid: stream.uuid,
        keyUuid: stored.payload.keyUuid,
      });
    });
    expect(screen.queryByText("local secret text")).not.toBeInTheDocument();
  });
  it("does not restore plaintext from a decrypt that finishes after key removal", async () => {
    const { stored, owner, stream, runtime, device } =
      await seedRealEncryptedMessage("late secret text");
    if (owner == null || stored.payload.kind !== "e2ee") throw new Error("Missing context");
    let completeDecrypt: ((value: cryptoRuntime.RealChatMessageDecryption) => void) | undefined;
    const pending = new Promise<cryptoRuntime.RealChatMessageDecryption>((resolve) => {
      completeDecrypt = resolve;
    });
    const decrypt = vi
      .spyOn(cryptoRuntime, "decryptRealChatMessageResult")
      .mockReturnValueOnce(pending);
    render(view(stored));
    await waitFor(() => expect(decrypt).toHaveBeenCalled());
    await realChatKeyStorage.removeChatKey({
      owner: runtime,
      deviceId: device.deviceId,
      streamUuid: stream.uuid,
      keyUuid: stored.payload.keyUuid,
    });
    act(() => {
      if (stored.payload.kind !== "e2ee") return;
      notifyRealChatKeyChanges({
        kind: "removed",
        ownerKey: owner,
        deviceId: device.deviceId,
        streamUuid: stream.uuid,
        keyUuid: stored.payload.keyUuid,
      });
    });
    await act(async () => {
      completeDecrypt?.({ status: "ready", plaintext: "late secret text" });
      await pending;
    });
    expect(screen.queryByText("late secret text")).not.toBeInTheDocument();
  });
  it("offers a manual key request only for the failed bubble and disables it while requesting", async () => {
    const { stored } = await seedRealEncryptedMessage("readable text");
    vi.spyOn(cryptoRuntime, "decryptRealChatMessageResult").mockResolvedValue({
      status: "error",
      canRequestKey: true,
    });
    const request = vi.fn();
    const props = {
      message: stored,
      currentUserUuid: "author",
      isFirstInGroup: true,
      isLastInGroup: true,
    };
    const { rerender } = render(
      <MessageBubbleFixture {...props} actions={{ onRequestMessageKey: request }} />,
    );
    const button = await screen.findByRole("button", { name: "Request key for this message" });
    fireEvent.click(button);
    expect(request).toHaveBeenCalledWith(stored.uuid);
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    rerender(
      <MessageBubbleFixture
        {...props}
        actions={{ onRequestMessageKey: request, requestMessageKeyPending: true }}
      />,
    );
    expect(screen.getByRole("button", { name: "Request key for this message" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Request key for this message" }));
    expect(request).toHaveBeenCalledTimes(1);
    vi.mocked(cryptoRuntime.decryptRealChatMessageResult).mockResolvedValue({
      status: "ready",
      plaintext: "readable text",
    });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("readable text")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Request key for this message" }),
    ).not.toBeInTheDocument();
  });
  it("uses the ordinary owner shell and keeps the timestamp inside a compact locked body", () => {
    const stored = message("locked-message", {
      kind: "e2ee",
      keyUuid: "old-generation",
      content: "opaque-envelope",
    });
    const { container } = render(view(stored));
    const bubble = container.querySelector('[data-workspace-message-bubble="true"]');
    expect(bubble).toHaveClass("bg-msg-own-bg", "rounded-br-[6px]");
    expect(bubble?.querySelector('[data-message-meta-placement="inline"] time')).not.toBeNull();
    expect(screen.getByText("Key required")).toHaveClass("sr-only");
    expect(container.querySelector("[data-encrypted-message-placeholder] button")).toBeNull();
    expect(container.innerHTML).not.toContain("opaque-envelope");
  });

  it("opens the existing keyboard context menu and requests exactly the locked message", async () => {
    const stored = message("historical-message", {
      kind: "e2ee",
      keyUuid: "old-generation",
      content: "opaque-envelope",
    });
    const request = vi.fn();
    const { container } = render(
      <MessageBubbleFixture
        message={stored}
        currentUserUuid="author"
        isFirstInGroup
        isLastInGroup
        actions={{ onRequestMessageKey: request }}
      />,
    );
    const bubble = container.querySelector('[data-workspace-message-bubble="true"]');
    if (!(bubble instanceof HTMLElement)) throw new Error("Missing bubble");
    bubble.focus();
    fireEvent.keyDown(bubble, { key: "F10", shiftKey: true });
    fireEvent.click(await screen.findByText("Request key for this message"));
    expect(request).toHaveBeenCalledWith("historical-message");
  });

  it("does not invoke a pending key request from the menu", async () => {
    const request = vi.fn();
    const { container } = render(
      <MessageBubbleFixture
        message={message("locked", { kind: "e2ee", keyUuid: "old", content: "opaque" })}
        currentUserUuid="author"
        isFirstInGroup
        isLastInGroup
        actions={{ onRequestMessageKey: request, requestMessageKeyPending: true }}
      />,
    );
    const bubble = container.querySelector('[data-workspace-message-bubble="true"]');
    if (!(bubble instanceof HTMLElement)) throw new Error("Missing bubble");
    fireEvent.contextMenu(bubble, { clientX: 20, clientY: 20 });
    const item = await screen.findByText("Request key for this message");
    expect(item.closest('[role="menuitem"]')).toHaveAttribute("data-disabled");
    fireEvent.click(item);
    expect(request).not.toHaveBeenCalled();
  });

  it("renders decoded Markdown safely and keeps the stored envelope across remount", async () => {
    const { stored } = await seedRealEncryptedMessage(
      "Привет **мир** <script>alert('unsafe')</script>",
    );
    const encoded = stored.payload.kind === "e2ee" ? stored.payload.content : "";
    const { container, unmount } = render(view(stored));
    const strongText = await screen.findByText("мир");
    expect(strongText.tagName).toBe("STRONG");
    expect(container.querySelector("[data-workspace-message-bubble]")).toHaveClass("bg-msg-own-bg");
    expect(container.querySelector("[data-encrypted-message-placeholder]")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
    expect(container.innerHTML).not.toContain(encoded);
    expect(useWorkspaceMessageStore.getState().messagesById[stored.uuid]?.payload).toEqual(
      stored.payload,
    );
    unmount();
    render(view(useWorkspaceMessageStore.getState().messagesById[stored.uuid] ?? stored));
    expect(await screen.findByText("мир")).toBeInTheDocument();
  });
  it("uses shared quotes, code controls and the context menu for decrypted text", async () => {
    const quote = vi.spyOn(quoteResolver, "useResolvedMessengerQuoteMessage");
    const preview = vi.fn();
    const copyMessageText = vi.fn();
    const onEditMessage = vi.fn();
    const onToggleMessageReaction = vi.fn();
    const onRequestDeleteMessage = vi.fn();
    const decryptedText =
      "Readable fixture\n\n[Alice](urn:quote:44444444-4444-4444-8444-444444444444)\n\n```js\nconst x = 1;\n```";
    const { stored } = await seedRealEncryptedMessage(decryptedText);
    useWorkspaceMessageStore.getState().applyLiveCreatedMessage(
      message("44444444-4444-4444-8444-444444444444", {
        kind: "markdown",
        content: "Original quoted text",
      }),
    );
    const { container } = render(
      <MessageBubbleFixture
        message={stored}
        currentUserUuid="author"
        isFirstInGroup
        isLastInGroup
        actions={{
          onLoadWorkspaceFilePreview: preview,
          onReplyMessage: vi.fn(),
          onForwardMessage: vi.fn(),
          onToggleMessageSelection: vi.fn(),
          onEditMessage,
          onCopyMessageText: copyMessageText,
          onToggleMessageReaction,
          onRequestDeleteMessage,
        }}
      />,
    );
    expect(await screen.findByText("Readable fixture")).toBeInTheDocument();
    expect(await screen.findByText("Original quoted text")).toBeInTheDocument();
    expect(quote).toHaveBeenCalledWith("44444444-4444-4444-8444-444444444444", true);
    expect(preview).not.toHaveBeenCalled();
    expect(container.querySelector("[data-code-copy-button='true']")).not.toBeNull();
    expect(container.querySelector("[data-workspace-quote='true']")).not.toBeNull();
    const bubble = container.querySelector('[data-workspace-message-bubble="true"]');
    if (!(bubble instanceof HTMLElement)) throw new Error("Missing bubble");
    fireEvent.contextMenu(bubble, { clientX: 20, clientY: 20 });
    expect(await screen.findByRole("menuitem", { name: "Copy text" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Reply" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Forward" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Edit message" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Select" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Delete" })).toBeInTheDocument();
    expect(screen.getByLabelText("Thumbs up")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("menuitem", { name: "Copy text" }));
    expect(copyMessageText).toHaveBeenCalledWith(stored.uuid, undefined);
    if (stored.payload.kind !== "e2ee") throw new Error("Expected an encrypted message");
    expect(copyMessageText).not.toHaveBeenCalledWith(stored.uuid, decryptedText);
    expect(copyMessageText).not.toHaveBeenCalledWith(stored.uuid, stored.payload.content);

    fireEvent.contextMenu(bubble, { clientX: 20, clientY: 20 });
    fireEvent.click(screen.getByLabelText("Thumbs up"));
    expect(onToggleMessageReaction).toHaveBeenCalledWith(stored.uuid, "👍");

    fireEvent.contextMenu(bubble, { clientX: 20, clientY: 20 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit message" }));
    expect(onEditMessage).toHaveBeenCalledWith(stored.uuid);

    fireEvent.contextMenu(bubble, { clientX: 20, clientY: 20 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(onRequestDeleteMessage).toHaveBeenCalledWith(stored.uuid);
  });

  it.each([
    { kind: "image", tag: "img", name: "photo.png", contentType: "image/png", prefix: "!" },
    { kind: "video", tag: "video", name: "clip.mp4", contentType: "video/mp4", prefix: "" },
  ])(
    "renders decrypted $kind media and removes it when its key is deleted",
    async ({ kind, tag, name, contentType, prefix }) => {
      const objectUrl = `blob:encrypted-${kind}`;
      vi.spyOn(URL, "createObjectURL").mockReturnValue(objectUrl);
      const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
      const fileUuid = "66666666-6666-4666-8666-666666666666";
      const { stored, owner, stream, runtime, device } = await seedRealEncryptedMessage(
        `${prefix}[${name}](urn:${kind}:${fileUuid}?name=${name}&content_type=${encodeURIComponent(contentType)})\nCaption`,
      );
      const preview = vi.fn().mockResolvedValue(new Blob(["media"], { type: contentType }));
      const open = vi.fn();
      const { container } = render(
        <MessageBubbleFixture
          message={stored}
          currentUserUuid="author"
          isFirstInGroup
          isLastInGroup
          actions={{ onLoadWorkspaceFilePreview: preview, onOpenWorkspaceMedia: open }}
        />,
      );
      expect(await screen.findByText("Caption")).toBeInTheDocument();
      await waitFor(() =>
        expect(container.querySelector(`${tag}[data-workspace-file-preview]`)).toHaveAttribute(
          "src",
          objectUrl,
        ),
      );
      expect(preview).toHaveBeenCalledWith(
        expect.objectContaining({ fileUuid, kind: "media", mediaKind: kind }),
        expect.any(AbortSignal),
      );
      const media = container.querySelector(`${tag}[data-workspace-file-preview]`);
      if (media == null) throw new Error("Missing media preview");
      if (kind === "video") {
        expect(media).toHaveAttribute("controls");
        const expand = container.querySelector("[data-workspace-video-expand]");
        if (expand == null) throw new Error("Missing video expand control");
        fireEvent.click(expand);
      } else {
        fireEvent.click(media);
      }
      expect(open).toHaveBeenCalledWith(expect.objectContaining({ fileUuid, mediaKind: kind }));
      expect(useWorkspaceMessageStore.getState().messagesById[stored.uuid]?.payload).toEqual(
        stored.payload,
      );
      if (stored.payload.kind !== "e2ee") throw new Error("Missing encrypted payload");
      await realChatKeyStorage.removeChatKey({
        owner: runtime,
        deviceId: device.deviceId,
        streamUuid: stream.uuid,
        keyUuid: stored.payload.keyUuid,
      });
      act(() =>
        notifyRealChatKeyChanges({
          kind: "removed",
          ownerKey: owner,
          deviceId: device.deviceId,
          streamUuid: stream.uuid,
          keyUuid: stored.payload.kind === "e2ee" ? stored.payload.keyUuid : "",
        }),
      );
      expect(screen.queryByText("Caption")).not.toBeInTheDocument();
      expect(container.querySelector("[data-workspace-file-preview]")).toBeNull();
      expect(preview.mock.calls[0]?.[1].aborted).toBe(true);
      expect(revoke).toHaveBeenCalledWith(objectUrl);
    },
  );

  it("clears the audio player on removal of the encrypted message key", async () => {
    const { stored, owner, stream, runtime, device } = await seedRealEncryptedMessage(
      "[private.mp3](urn:file:66666666-6666-4666-8666-666666666666)",
    );
    if (stored.payload.kind !== "e2ee") throw new Error("Expected an encrypted message");
    const keyUuid = stored.payload.keyUuid;
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:private");
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
    const load = vi.fn().mockResolvedValue(new Blob(["audio"]));
    render(
      <MemoryRouter>
        <WorkspaceAudioProvider>
          <MessageBubbleFixture
            message={stored}
            currentUserUuid="author"
            isFirstInGroup
            isLastInGroup
            actions={{
              onLoadWorkspaceFilePreview: load,
              onDownloadFile: vi.fn(),
              downloadOwnerKey: owner,
            }}
          />
        </WorkspaceAudioProvider>
      </MemoryRouter>,
    );
    await userEvent.click(
      await screen.findByRole("button", { name: /^(Play|Воспроизвести) private\.mp3/ }),
    );
    expect(load).toHaveBeenCalledOnce();
    await realChatKeyStorage.removeChatKey({
      owner: runtime,
      deviceId: device.deviceId,
      streamUuid: stream.uuid,
      keyUuid,
    });
    act(() =>
      notifyRealChatKeyChanges({
        kind: "removed",
        ownerKey: owner,
        deviceId: device.deviceId,
        streamUuid: stream.uuid,
        keyUuid,
      }),
    );
    expect(screen.queryByText("private.mp3")).not.toBeInTheDocument();
    expect(revoke).toHaveBeenCalledWith("blob:private");
  });

  it("renders a decrypted attachment as a downloadable file card", async () => {
    const fileUuid = "66666666-6666-4666-8666-666666666666";
    const { stored } = await seedRealEncryptedMessage(
      `[report.pdf](urn:file:${fileUuid}?name=report.pdf&content_type=application%2Fpdf&size=10)`,
    );
    const download = vi.fn();
    const preview = vi.fn();
    const { container } = render(
      <MessageBubbleFixture
        message={stored}
        currentUserUuid="author"
        isFirstInGroup
        isLastInGroup
        actions={{ onDownloadFile: download, onLoadWorkspaceFilePreview: preview }}
      />,
    );
    expect(await screen.findByText("report.pdf")).toBeInTheDocument();
    const card = container.querySelector('[data-workspace-file-kind="attachment"]');
    if (card == null) throw new Error("Missing file card");
    fireEvent.click(card);
    expect(download).toHaveBeenCalledWith(
      expect.objectContaining({ fileUuid, kind: "attachment" }),
    );
    expect(preview).not.toHaveBeenCalled();
    expect(useWorkspaceMessageStore.getState().messagesById[stored.uuid]?.payload).toEqual(
      stored.payload,
    );
  });

  it("aborts a pending media load and ignores its result after owner invalidation", async () => {
    const { stored } = await seedRealEncryptedMessage(
      "![photo.png](urn:image:66666666-6666-4666-8666-666666666666?name=photo.png&content_type=image%2Fpng)",
    );
    let resolvePreview!: (blob: Blob) => void;
    const pendingPreview = new Promise<Blob>((resolve) => {
      resolvePreview = resolve;
    });
    const preview = vi.fn().mockReturnValue(pendingPreview);
    const createObjectUrl = vi.spyOn(URL, "createObjectURL");
    const { container } = render(
      <MessageBubbleFixture
        message={stored}
        currentUserUuid="author"
        isFirstInGroup
        isLastInGroup
        actions={{ onLoadWorkspaceFilePreview: preview }}
      />,
    );
    await waitFor(() => expect(preview).toHaveBeenCalledOnce());
    act(() => useWorkspaceMessageStore.setState({ ownerKey: "other-owner" }));
    expect(preview.mock.calls[0]?.[1].aborted).toBe(true);
    await act(async () => {
      resolvePreview(new Blob(["late image"], { type: "image/png" }));
      await pendingPreview;
    });
    expect(container.querySelector("[data-workspace-file-preview]")).toBeNull();
    expect(createObjectUrl).not.toHaveBeenCalled();
    expect(useWorkspaceMessageStore.getState().messagesById[stored.uuid]?.payload).toEqual(
      stored.payload,
    );
  });

  it("reads previous generations after rotation and locks text for another store owner", async () => {
    const { stored, owner, stream } = await seedRealEncryptedMessage(
      "Only current owner can see this fixture",
    );
    const { rerender } = render(view(stored));
    expect(await screen.findByText("Only current owner can see this fixture")).toBeInTheDocument();
    act(() =>
      useMessengerStore.getState().upsertStream(owner, {
        ...stream,
        currentEncryptionKey: {
          keyUuid: "other-key",
        },
      }),
    );
    expect(await screen.findByText("Only current owner can see this fixture")).toBeInTheDocument();
    act(() => useMessengerStore.getState().upsertStream(owner, stream));
    expect(await screen.findByText("Only current owner can see this fixture")).toBeInTheDocument();
    act(() => useWorkspaceMessageStore.setState({ ownerKey: "other-owner" }));
    rerender(view(stored));
    expect(screen.queryByText("Only current owner can see this fixture")).not.toBeInTheDocument();
    act(() => {
      useWorkspaceMessageStore.setState({ ownerKey: owner });
      useMessengerStore.setState({ ownerKey: "other-owner" });
    });
    expect(screen.queryByText("Only current owner can see this fixture")).not.toBeInTheDocument();
  });
  it("does not render a late decrypt result after owner invalidation", async () => {
    const { stored } = await seedRealEncryptedMessage("secret");
    let resolve!: (value: cryptoRuntime.RealChatMessageDecryption) => void;
    const pending = new Promise<cryptoRuntime.RealChatMessageDecryption>((done) => {
      resolve = done;
    });
    vi.spyOn(cryptoRuntime, "decryptRealChatMessageResult").mockReturnValue(pending);
    render(view(stored));
    act(() => useWorkspaceMessageStore.setState({ ownerKey: "other-owner" }));
    await act(async () => {
      resolve({ status: "ready", plaintext: "late secret" });
      await pending;
    });
    expect(screen.queryByText("late secret")).not.toBeInTheDocument();
  });

  it("rejects a legacy plaintext fixture instead of falling back to mock decoding", async () => {
    const { stored } = await seedRealEncryptedMessage("real text");
    const fixture = {
      ...stored,
      payload: {
        kind: "e2ee" as const,
        keyUuid: stored.payload.kind === "e2ee" ? stored.payload.keyUuid : "",
        content: btoa(
          JSON.stringify({
            testOnly: "WORKSPACE_DEV_PLAINTEXT_TEST_V1",
            text: "fixture plaintext",
          }),
        ),
      },
    };
    render(view(fixture));
    expect(screen.queryByText("fixture plaintext")).not.toBeInTheDocument();
    expect(await screen.findByText("Could not decrypt message")).toBeInTheDocument();
  });

  it("withholds the bubble and envelope until message preparation finishes", async () => {
    const { stored } = await seedRealEncryptedMessage("loading fixture");
    let resolve!: (value: cryptoRuntime.RealChatMessageDecryption) => void;
    const pending = new Promise<cryptoRuntime.RealChatMessageDecryption>((done) => {
      resolve = done;
    });
    vi.spyOn(cryptoRuntime, "decryptRealChatMessageResult").mockReturnValue(pending);
    const { container } = render(view(stored));
    expect(container.querySelector("[data-workspace-message-bubble]")).toBeNull();
    expect(screen.queryByText("Decrypting message…")).not.toBeInTheDocument();
    expect(container.querySelector("[data-encrypted-message-placeholder] button")).toBeNull();
    expect(container.innerHTML).not.toContain(
      stored.payload.kind === "e2ee" ? stored.payload.content : "opaque",
    );
    await act(async () => {
      resolve({ status: "ready", plaintext: "loading fixture" });
      await pending;
    });
    expect(await screen.findByText("loading fixture")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("keeps absent keys compact and retries automatically when key material changes", async () => {
    const { stored } = await seedRealEncryptedMessage("newly available fixture");
    vi.spyOn(realChatKeyStorage, "readChatKeySnapshots").mockResolvedValueOnce([
      { key: null, deletionRevision: 0 },
    ]);
    const { container } = render(view(stored));
    expect(await screen.findByText("Key required")).toHaveClass("sr-only");
    expect(container.querySelector("[data-encrypted-message-placeholder]")).toHaveAttribute(
      "data-encrypted-message-state",
      "locked",
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(container.querySelector("[data-encrypted-message-placeholder] button")).toBeNull();
    act(() => notifyRealChatKeyChanges());
    expect(await screen.findByText("newly available fixture")).toBeInTheDocument();
    expect(useWorkspaceMessageStore.getState().messagesById[stored.uuid]?.payload).toEqual(
      stored.payload,
    );
  });

  it("keeps verified text visible during an unrelated key notification without carrying it to changed ciphertext", async () => {
    const { stored } = await seedRealEncryptedMessage("stable readable fixture");
    const { container, rerender } = render(view(stored));
    expect(await screen.findByText("stable readable fixture")).toBeInTheDocument();
    let resolve!: (value: cryptoRuntime.RealChatMessageDecryption) => void;
    const pending = new Promise<cryptoRuntime.RealChatMessageDecryption>((done) => {
      resolve = done;
    });
    vi.spyOn(cryptoRuntime, "decryptRealChatMessageResult").mockReturnValue(pending);
    act(() => notifyRealChatKeyChanges());
    expect(screen.getByText("stable readable fixture")).toBeInTheDocument();
    expect(container.querySelector("[data-encrypted-message-placeholder]")).toBeNull();
    expect(useWorkspaceMessageStore.getState().messagesById[stored.uuid]?.payload).toEqual(
      stored.payload,
    );
    if (stored.payload.kind !== "e2ee") throw new Error("Missing encrypted payload");
    rerender(view({ ...stored, payload: { ...stored.payload, content: "changed-envelope" } }));
    expect(screen.queryByText("stable readable fixture")).not.toBeInTheDocument();
    expect(screen.queryByText("Decrypting message…")).not.toBeInTheDocument();
    await act(async () => {
      resolve({ status: "error" });
      await pending;
    });
    expect(await screen.findByText("Could not decrypt message")).toBeInTheDocument();
    expect(screen.queryByText("stable readable fixture")).not.toBeInTheDocument();
  });

  it("retries a transient storage failure for the same message without replacing the stored ciphertext", async () => {
    const { stored } = await seedRealEncryptedMessage("retry fixture");
    const readKey = vi
      .spyOn(realChatKeyStorage, "readChatKeySnapshots")
      .mockRejectedValueOnce(new Error("storage-failed"));
    render(
      <MessageBubbleFixture
        message={stored}
        currentUserUuid="author"
        isFirstInGroup
        isLastInGroup
        actions={{ onRequestMessageKey: vi.fn() }}
      />,
    );
    expect(await screen.findByText("Could not decrypt message")).not.toHaveClass("sr-only");
    expect(
      screen.queryByRole("button", { name: "Request key for this message" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveAttribute("aria-busy", "false");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("retry fixture")).toBeInTheDocument();
    expect(readKey).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(useWorkspaceMessageStore.getState().messagesById[stored.uuid]?.payload).toEqual(
      stored.payload,
    );
  });

  it("shows damaged ciphertext as an error, without presenting it as an absent key", async () => {
    const { stored } = await seedRealEncryptedMessage("tampered fixture");
    if (stored.payload.kind !== "e2ee") throw new Error("Missing encrypted payload");
    const bytes = new Uint8Array(
      Uint8Array.from(atob(stored.payload.content), (char) => char.charCodeAt(0)),
    );
    bytes[bytes.length - 1] = (bytes[bytes.length - 1] ?? 0) ^ 1;
    const tampered = {
      ...stored,
      payload: { ...stored.payload, content: btoa(String.fromCharCode(...bytes)) },
    };
    render(view(tampered));
    expect(await screen.findByText("Could not decrypt message")).toBeInTheDocument();
    expect(screen.queryByText("Key required")).not.toBeInTheDocument();
    expect(screen.queryByText("tampered fixture")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });
});

describe("partial encryption in ordinary messages", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    setLocale("en");
  });
  async function seedSecret() {
    const seeded = await seedRealEncryptedMessage("**secret password**");
    const { stored, owner, stream } = seeded;
    if (stored.payload.kind !== "e2ee") throw new Error("Missing envelope");
    const bytes = Uint8Array.from(atob(stored.payload.content), (char) => char.charCodeAt(0));
    const urn = buildWorkspaceSecretUrn(stream.uuid, stored.payload.keyUuid, { bytes });
    const ordinary = {
      ...stored,
      payload: {
        kind: "markdown" as const,
        content: `Public before [Encrypted fragment](${urn}) public after`,
      },
    };
    useMessengerStore.getState().upsertStream(owner, { ...stream, encryption: false });
    useWorkspaceMessageStore.getState().applyLiveCreatedMessage(ordinary);
    return { ...seeded, ordinary };
  }
  function secretList(stored: MessengerMessage, actions = {}) {
    return (
      <WorkspaceMessageList
        messages={[stored]}
        outgoingMessages={[]}
        currentUserUuid="author"
        conversationId={stored.conversationId}
        actions={actions}
      />
    );
  }
  it("lets the author reveal and hide a fragment, then drops its text when the key is removed", async () => {
    const user = userEvent.setup();
    const { ordinary, owner, stream, runtime, device, stored } = await seedSecret();
    const { container } = render(secretList(ordinary));
    const toggle = await screen.findByRole("button", { name: "Show spoiler" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("secret password").closest("[inert]")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    await user.click(toggle);
    expect(await screen.findByText("secret password")).toBeInTheDocument();
    expect(toggle).toHaveAccessibleName("Hide spoiler");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    await user.keyboard("{Enter}");
    expect(screen.getByText("secret password").closest("[inert]")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    await user.keyboard(" ");
    expect(container.textContent).toContain("Public before");
    expect(container.textContent).toContain("public after");
    expect(container.querySelector("strong")).toHaveTextContent("secret password");
    if (stored.payload.kind !== "e2ee") throw new Error("Missing key");
    const address = {
      owner: runtime,
      deviceId: device.deviceId,
      streamUuid: stream.uuid,
      keyUuid: stored.payload.keyUuid,
    };
    await realChatKeyStorage.removeChatKey(address);
    act(() => notifyRealChatKeyChanges({ ...address, ownerKey: owner, kind: "removed" }));
    await waitFor(() => expect(screen.queryByText("secret password")).not.toBeInTheDocument());
    expect(container.textContent).toContain("Public before");
    expect(useWorkspaceMessageStore.getState().messagesById[ordinary.uuid]?.payload).toEqual(
      ordinary.payload,
    );
  });
  it("requests the exact fragment key and ignores selected revealed text in forwarding", async () => {
    const { ordinary, owner, stream, runtime, device, stored } = await seedSecret();
    const forward = vi.fn();
    const request = vi.fn();
    const { container } = render(
      secretList(ordinary, { onForwardMessage: forward, onRequestSecretKey: request }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Show spoiler" }));
    const secret = await screen.findByText("secret password");
    const range = document.createRange();
    range.selectNodeContents(secret);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    const bubble = container.querySelector("[data-workspace-message-bubble]");
    if (!(bubble instanceof HTMLElement)) throw new Error("Missing bubble");
    fireEvent.contextMenu(bubble, { clientX: 20, clientY: 20 });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Forward" }));
    expect(forward).toHaveBeenCalledWith(ordinary.uuid, undefined);
    selection?.removeAllRanges();
    if (stored.payload.kind !== "e2ee") throw new Error("Missing key");
    const address = {
      owner: runtime,
      deviceId: device.deviceId,
      streamUuid: stream.uuid,
      keyUuid: stored.payload.keyUuid,
    };
    await realChatKeyStorage.removeChatKey(address);
    act(() => notifyRealChatKeyChanges({ ...address, ownerKey: owner, kind: "removed" }));
    fireEvent.click(await screen.findByRole("button", { name: "Request key" }));
    expect(request).toHaveBeenCalledWith(
      ordinary.uuid,
      expect.objectContaining({ streamUuid: stream.uuid, keyUuid: stored.payload.keyUuid }),
      false,
    );
  });
  it("reads a forwarded secret with its original chat key and locks when original chat becomes unavailable", async () => {
    const { ordinary, owner, runtime } = await seedSecret();
    if (ordinary.payload.kind !== "markdown") throw new Error("Missing markdown");
    const destination = createStream({
      uuid: "77777777-7777-4777-8777-777777777777",
      userUuid: runtime.userUuid,
      encryption: false,
    });
    useMessengerStore.getState().upsertStream(owner, destination);
    const forwarded: MessengerMessage = {
      ...ordinary,
      uuid: "88888888-8888-4888-8888-888888888888",
      streamUuid: destination.uuid,
      payload: {
        kind: "markdown",
        content: `[Forwarded](${buildWorkspaceForwardUrn(ordinary.uuid, ordinary.payload.content)})`,
      },
    };
    const { container } = render(secretList(forwarded));
    fireEvent.click(await screen.findByRole("button", { name: "Show spoiler" }));
    expect(await screen.findByText("secret password")).toBeInTheDocument();
    expect(container.textContent).toContain("Public before");
    act(() => useMessengerStore.setState({ streamsById: { [destination.uuid]: destination } }));
    await waitFor(() => expect(screen.queryByText("secret password")).not.toBeInTheDocument());
    expect(container.textContent).toContain("Public before");
  });
});
