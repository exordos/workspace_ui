import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useCallback, useLayoutEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatCommands } from "~/applications/messenger/model/chats/chat-commands";
import { useMessengerStore } from "~/applications/messenger/model/chats/messenger.model";
import type {
  MessengerStream,
  MessengerStreamBinding,
  MessengerTopic,
} from "~/applications/messenger/model/messenger.types";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { useMentionSuggestStore } from "~/features/mention-suggest/mention-suggest.model";
import { useSettingsStore } from "~/features/settings/settings.model";
import { useUsersStore } from "~/modules/users/user.model";
import type { User } from "~/modules/users/users-types";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import { computeFloatingPickerPosition } from "~/shared/lib/floating-panel-position.lib";
import { HotkeysProvider, type HotkeyOverrides } from "~/shared/lib/hotkeys";
import { renderWithProviders } from "~/test/render";
import { createSession } from "~/test/workspace-session.fixture";
import { ChatPageComposerSection } from "./chat-page-composer-section.ui";
import * as workspaceComposerMentions from "./message-composer-mentions.lib";
import { resetComposerSavedSnippetsModelForTests } from "./message-composer-saved-snippets.model";
import { MessageComposer } from "./message-composer.ui";
import { buildWorkspaceReplyMarkdown } from "./reply/workspace-reply.lib";

const isWebViewMock = vi.fn(() => false);
const useViewportKeyboardMock = vi.fn(() => ({ isOpen: false, keyboardHeight: 0 }));
const emojiPickerMock = vi.hoisted(() => vi.fn());
const textEditingExecuteMock = vi.hoisted(() => vi.fn());
const originalElectronAPI = window.electronAPI;

function installElectronTextEditingApi(): void {
  (window as unknown as { electronAPI: Partial<ElectronAPI> }).electronAPI = {
    textEditing: { execute: textEditingExecuteMock },
  };
}

vi.mock("~/shared/lib/webview", async () => {
  const actual = await vi.importActual("~/shared/lib/webview");
  return {
    ...actual,
    isWebView: () => isWebViewMock(),
  };
});

vi.mock("~/shared/lib/touch", async () => {
  const actual = await vi.importActual("~/shared/lib/touch");
  return {
    ...actual,
    useViewportKeyboard: () => useViewportKeyboardMock(),
  };
});

vi.mock("emoji-picker-react", () => ({
  default: (props: {
    onEmojiClick?: (data: { emoji: string }) => void;
    className?: string;
    emojiStyle?: string;
  }) => {
    emojiPickerMock(props);
    return (
      <button
        type="button"
        className={props.className}
        onClick={() => props.onEmojiClick?.({ emoji: "😀" })}
      >
        Pick emoji
      </button>
    );
  },
  Theme: {
    LIGHT: "light",
    DARK: "dark",
  },
  EmojiStyle: {
    NATIVE: "native",
  },
}));

vi.mock("~/features/ai-reply/ai-reply.ui", () => ({
  AiComposerButton: ({ onClick }: { onClick: () => void }) => (
    <button type="button" onClick={onClick}>
      AI
    </button>
  ),
  SmartReplySuggestions: () => null,
}));

vi.mock("~/applications/messenger/features/sticker-picker/sticker-picker.ui", () => ({
  StickerPicker: ({ onSelect }: { onSelect: (sticker: object) => void }) => (
    <div data-testid="sticker-picker-mock">
      <button type="button" onClick={() => onSelect({})}>
        Select sticker
      </button>
    </div>
  ),
}));

vi.mock("~/applications/messenger/model/stickers/sticker.api", () => ({
  buildStickerMarkdown: () => ":sticker:",
  containsStickerMarkdown: (content: string) =>
    /!\[[^\]]*\]\(\s*urn:sticker:[^)]+\)/i.test(content),
}));

afterEach(() => {
  useWorkspaceAuthStore.getState().clear();
  useMessengerStore.getState().clear();
  useUsersStore.getState().clear();
  useMentionSuggestStore.getState().clear();
  isWebViewMock.mockReset();
  isWebViewMock.mockReturnValue(false);
  useViewportKeyboardMock.mockReset();
  useViewportKeyboardMock.mockReturnValue({ isOpen: false, keyboardHeight: 0 });
  emojiPickerMock.mockReset();
  textEditingExecuteMock.mockReset();
  if (originalElectronAPI == null) {
    delete (window as unknown as { electronAPI?: ElectronAPI }).electronAPI;
  } else {
    window.electronAPI = originalElectronAPI;
  }
});

beforeEach(() => {
  useSettingsStore.setState({ composerToolbarExpanded: false });
  resetComposerSavedSnippetsModelForTests();
});

const expandComposerToolbar = () => {
  const expandToolbarButton = screen.queryByRole("button", { name: /show formatting tools/i });
  if (expandToolbarButton != null) {
    fireEvent.click(expandToolbarButton);
  }
};

const focusComposerInput = () => {
  const textbox = screen.getByRole("textbox");
  fireEvent.focus(textbox);
  expandComposerToolbar();
  return textbox;
};

const openComposerPreview = () => {
  expandComposerToolbar();
  fireEvent.click(screen.getByRole("button", { name: "Preview" }));
};

const createRect = (height: number): DOMRect => new DOMRect(0, 0, 800, height);

const TEST_USER_TIMESTAMP = new Date(0).toISOString();

function createWorkspaceUser(overrides: Partial<User> = {}): User {
  const uuid = overrides.uuid ?? "workspace-user-uuid";
  const username = overrides.username ?? uuid;
  return {
    uuid,
    username,
    firstName: overrides.firstName ?? null,
    lastName: overrides.lastName ?? null,
    displayName: overrides.displayName ?? username,
    email: overrides.email ?? `${username}@example.com`,
    avatarUrl: overrides.avatarUrl ?? null,
    status: overrides.status ?? "offline",
    statusEmoji: overrides.statusEmoji ?? null,
    statusText: overrides.statusText ?? null,
    lastPingAt: overrides.lastPingAt ?? TEST_USER_TIMESTAMP,
    createdAt: overrides.createdAt ?? TEST_USER_TIMESTAMP,
    updatedAt: overrides.updatedAt ?? TEST_USER_TIMESTAMP,
  };
}

const COMPOSER_STREAM_UUID = "11111111-1111-4111-8111-111111111111";
const COMPOSER_TOPIC_UUID = "22222222-2222-4222-8222-222222222222";
const composerSession = createSession("uuid");
const COMPOSER_OWNER_KEY = workspaceRuntimeOwnerKey(composerSession);

function createComposerStream(): MessengerStream {
  return {
    uuid: COMPOSER_STREAM_UUID,
    projectId: "project-uuid",
    ownerUuid: "owner-uuid",
    userUuid: "user-uuid",
    role: "member",
    notificationMode: "all_messages",
    name: "Engineering",
    description: "",
    unreadCount: 0,
    audience: "channel",
    isPrivate: false,
    inviteOnly: false,
    announce: false,
    isArchived: false,
    directUserUuid: null,
    lastMessageUuid: null,
    createdAt: "",
    updatedAt: "",
  };
}

function createComposerTopic(): MessengerTopic {
  return {
    uuid: COMPOSER_TOPIC_UUID,
    projectId: "project-uuid",
    streamUuid: COMPOSER_STREAM_UUID,
    userUuid: "user-uuid",
    name: "Releases",
    unreadCount: 0,
    isDefault: false,
    isDone: false,
    notificationMode: "default",
    lastMessageUuid: null,
    createdAt: "",
    updatedAt: "",
  };
}

function seedComposerWorkspaceStore(): void {
  useWorkspaceAuthStore.getState().setSession(composerSession);
  const store = useMessengerStore.getState();
  store.startBootstrap(COMPOSER_OWNER_KEY);
  store.upsertStream(COMPOSER_OWNER_KEY, createComposerStream());
  store.upsertTopic(COMPOSER_OWNER_KEY, createComposerTopic());
}

function createComposerStreamBinding(userUuid: string): MessengerStreamBinding {
  return {
    uuid: `binding-${userUuid}`,
    projectId: COMPOSER_TOPIC_UUID,
    streamUuid: COMPOSER_STREAM_UUID,
    userUuid,
    whoUuid: userUuid,
    role: "member",
    notificationMode: "all_messages",
    createdAt: "",
    updatedAt: "",
  };
}

function seedComposerStreamMembers(userUuids: readonly string[]): void {
  const store = useMessengerStore.getState();
  store.upsertStreamBindings(COMPOSER_OWNER_KEY, userUuids.map(createComposerStreamBinding));
  store.markStreamBindingsLoaded(COMPOSER_OWNER_KEY, COMPOSER_STREAM_UUID);
}

describe("MessageComposer async send behavior", () => {
  it("sends the parent-provided outgoing body instead of the active draft", async () => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    const outgoingBody = "Full Workspace reply A\n\nFull Workspace reply B";

    renderWithProviders(
      <MessageComposer
        onSend={onSend}
        initialValue="Active tab reply"
        outgoingBodyOverride={outgoingBody}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /write a message/i }));

    await waitFor(() => {
      expect(onSend).toHaveBeenCalledWith(outgoingBody, "", undefined);
    });
  });

  it("serializes an inline image token inside the parent-provided reply body", async () => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    const canonicalImage = "![reply.png](urn:image:reply-image)";
    renderWithProviders(
      <MessageComposer
        onSend={onSend}
        initialValue="![reply.png]"
        outgoingBodyOverride={"Reply A\n\n![reply.png]\n\nReply B"}
        attachments={[
          {
            localId: "reply-image",
            fileName: "reply.png",
            sizeBytes: 5,
            contentType: "image/png",
            previewUrl: "blob:reply-image",
            status: "ready",
            loadedBytes: 5,
            totalBytes: 5,
            error: null,
            retryable: false,
            previewMarkdown: canonicalImage,
          },
        ]}
        onAddAttachments={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /write a message/i }));

    await waitFor(() => {
      expect(onSend).toHaveBeenCalledWith(`Reply A\n\n${canonicalImage}\n\nReply B`, "", undefined);
    });
  });

  it("allows an empty active draft only when the external body has content", async () => {
    const onSend = vi.fn().mockResolvedValue(undefined);

    renderWithProviders(
      <MessageComposer
        onSend={onSend}
        outgoingBodyOverride="Reply from another tab"
        allowEmptyActiveValueSend
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /write a message/i }));

    await waitFor(() => {
      expect(onSend).toHaveBeenCalledWith("Reply from another tab", "", undefined);
    });
  });

  it("does not send when the external body is empty even if empty active sends are allowed", () => {
    const onSend = vi.fn();

    renderWithProviders(
      <MessageComposer onSend={onSend} outgoingBodyOverride="" allowEmptyActiveValueSend />,
    );

    expect(screen.getByRole("textbox")).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: /write a message/i }));

    expect(onSend).not.toHaveBeenCalled();
  });

  it("does not clear or focus another draft with identical text after a late send completes", async () => {
    let accept: () => void = () => {};
    const accepted = new Promise<void>((resolve) => {
      accept = resolve;
    });
    const onSend = vi.fn().mockReturnValue(accepted);
    const draft = "Identical content";
    const { rerender } = renderWithProviders(
      <MessageComposer draftSessionKey="a" initialValue={draft} onSend={onSend} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /write a message/i }));
    rerender(<MessageComposer draftSessionKey="b" initialValue={draft} onSend={onSend} />);
    const otherControl = document.createElement("button");
    document.body.append(otherControl);
    otherControl.focus();
    await act(async () => {
      accept();
      await accepted;
    });
    expect(screen.getByRole("textbox")).toHaveValue(draft);
    expect(otherControl).toHaveFocus();
    otherControl.remove();
  });

  it("resets the new-key choice when protected text is removed or its draft session changes", async () => {
    const draft = "Public :::private::: suffix";
    const { rerender } = renderWithProviders(
      <MessageComposer
        draftSessionKey="a"
        initialValue={draft}
        secretFragments={{ canRotate: true }}
      />,
    );
    const checkbox = () => screen.getByRole("checkbox", { name: "Create a new key" });
    fireEvent.click(checkbox());
    expect(checkbox()).toBeChecked();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Public only" } });
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: draft } });
    expect(checkbox()).not.toBeChecked();
    fireEvent.click(checkbox());
    rerender(
      <MessageComposer
        draftSessionKey="b"
        initialValue={draft}
        secretFragments={{ canRotate: true }}
      />,
    );
    await waitFor(() => expect(checkbox()).not.toBeChecked());
  });

  it("waits for secret key preparation, then clears and restores focus after local acceptance", async () => {
    let accept: () => void = () => {};
    const accepted = new Promise<void>((resolve) => {
      accept = resolve;
    });
    const onSend = vi.fn().mockReturnValue(accepted);
    renderWithProviders(
      <MessageComposer
        onSend={onSend}
        optimisticClearOnSend
        secretFragments={{ canRotate: true }}
      />,
    );
    const textbox = screen.getByRole("textbox");
    const draft = "Public :::private::: suffix";
    fireEvent.change(textbox, { target: { value: draft } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Create a new key/ }));
    fireEvent.click(screen.getByRole("button", { name: /write a message/i }));
    expect(onSend).toHaveBeenCalledWith(draft, "", undefined, { createNewKey: true });
    expect(textbox).toHaveValue(draft);
    await act(async () => {
      accept();
      await accepted;
    });
    await waitFor(() => expect(textbox).toHaveValue(""));
    expect(textbox).toBeEnabled();
    expect(textbox).toHaveFocus();
  });

  it("keeps the composer draft until onSend resolves successfully", async () => {
    let resolveSend: () => void = () => {
      throw new Error("Expected send resolver to be assigned");
    };
    const onSend = vi.fn().mockReturnValue(
      new Promise<void>((resolve) => {
        resolveSend = resolve;
      }),
    );

    renderWithProviders(<MessageComposer onSend={onSend} />);

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "Hello world" } });
    fireEvent.click(screen.getByRole("button", { name: /write a message/i }));

    expect(onSend).toHaveBeenCalledWith("Hello world", "", undefined);
    expect(textbox).toHaveValue("Hello world");

    resolveSend();
    await waitFor(() => {
      expect(textbox).toHaveValue("");
    });
  });

  it("clears optimistically and accepts the next message while the first send is pending", async () => {
    let resolveFirstSend: () => void = () => {
      throw new Error("Expected send resolver to be assigned");
    };
    const onSend = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveFirstSend = resolve;
          }),
      )
      .mockResolvedValueOnce(undefined);

    renderWithProviders(<MessageComposer onSend={onSend} optimisticClearOnSend />);

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "First message" } });
    fireEvent.keyDown(textbox, { key: "Enter", code: "Enter" });

    await waitFor(() => {
      expect(onSend).toHaveBeenNthCalledWith(1, "First message", "", undefined);
      expect(textbox).toHaveValue("");
      expect(textbox).not.toBeDisabled();
    });

    fireEvent.change(textbox, { target: { value: "Second message" } });
    fireEvent.keyDown(textbox, { key: "Enter", code: "Enter" });

    await waitFor(() => {
      expect(onSend).toHaveBeenNthCalledWith(2, "Second message", "", undefined);
      expect(textbox).toHaveValue("");
    });

    resolveFirstSend();
  });

  it("marks optimistic reply cleanup as a submit", async () => {
    const onSend = vi.fn().mockReturnValue(
      new Promise<void>(() => {
        // Keep the send pending to verify optimistic cleanup.
      }),
    );
    const onClearReply = vi.fn();
    const onValueChange = vi.fn();

    renderWithProviders(
      <MessageComposer
        onSend={onSend}
        optimisticClearOnSend
        initialValue="sent reply"
        replyQuote={{
          id: "reply-a",
          content: "quoted message",
          sender_full_name: "Bob Reed",
        }}
        onClearReply={onClearReply}
        onValueChange={onValueChange}
      />,
    );

    const textbox = screen.getByRole("textbox");
    fireEvent.keyDown(textbox, { key: "Enter", code: "Enter" });

    await waitFor(() => {
      expect(onSend).toHaveBeenCalledOnce();
      expect(textbox).toHaveValue("");
      expect(onValueChange).toHaveBeenCalledWith("");
      expect(onClearReply).toHaveBeenCalledWith("submit");
    });
  });

  it("keeps the visible draft when a successful send reports a newer draft", async () => {
    const onClearReply = vi.fn();
    const onSend = vi.fn().mockResolvedValue({ shouldClearComposer: false });

    renderWithProviders(
      <MessageComposer
        onSend={onSend}
        draftSessionKey="workspace-chat-a"
        initialValue="newer draft"
        replyQuote={{
          id: "reply-a",
          content: "quoted message",
          sender_full_name: "Bob Reed",
        }}
        onClearReply={onClearReply}
      />,
    );

    const textbox = screen.getByRole("textbox");
    fireEvent.click(screen.getByRole("button", { name: /write a message/i }));

    await waitFor(() => {
      expect(onSend).toHaveBeenCalledWith(expect.stringContaining("newer draft"), "", undefined);
    });
    expect(textbox).toHaveValue("newer draft");
    expect(onClearReply).not.toHaveBeenCalled();
  });

  it("prevents duplicate sends while previous async send is still pending", async () => {
    let resolveFirstSend: () => void = () => {
      throw new Error("Expected first send resolver to be assigned");
    };
    const onSend = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveFirstSend = resolve;
          }),
      )
      .mockResolvedValueOnce(undefined);

    renderWithProviders(<MessageComposer onSend={onSend} />);

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "First message" } });
    fireEvent.keyDown(textbox, { key: "Enter", code: "Enter" });

    await waitFor(() => {
      expect(onSend).toHaveBeenNthCalledWith(1, "First message", "", undefined);
      expect(textbox).toHaveValue("First message");
      expect(textbox).toBeDisabled();
    });

    fireEvent.keyDown(textbox, { key: "Enter", code: "Enter" });

    expect(onSend).toHaveBeenCalledTimes(1);

    resolveFirstSend();
    await waitFor(() => {
      expect(textbox).toHaveValue("");
      expect(textbox).not.toBeDisabled();
      expect(textbox).toHaveFocus();
    });
  });

  it("keeps the composer draft when async onSend rejects", async () => {
    const onSend = vi.fn().mockRejectedValue(new Error("send failed"));

    renderWithProviders(<MessageComposer onSend={onSend} />);

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "Draft text" } });
    fireEvent.click(screen.getByRole("button", { name: /write a message/i }));

    await waitFor(() => {
      expect(onSend).toHaveBeenCalledWith("Draft text", "", undefined);
    });

    expect(textbox).toHaveValue("Draft text");
  });

  it.each([
    { value: "@ali", query: "ali", seed: "mention" },
    { value: "#eng", query: "eng", seed: "reference" },
    { value: ":smi", query: "smi", seed: "emoji" },
  ])("closes stale $seed suggestions after a successful send", async ({ value, query, seed }) => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    if (seed === "mention") {
      useUsersStore.getState().upsertUsers([
        createWorkspaceUser({
          uuid: "user-alice-johnson",
          displayName: "Alice Johnson",
          username: "alice",
        }),
      ]);
    } else if (seed === "reference") {
      seedComposerWorkspaceStore();
    }

    renderWithProviders(
      <MessageComposer onSend={onSend} capabilities={{ mentions: { mode: "enabled" } }} />,
    );

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value, selectionStart: value.length } });
    await waitFor(() => {
      expect(screen.getByRole("listbox")).toBeInTheDocument();
    });

    if (seed === "mention") {
      expect(useMentionSuggestStore.getState().query).toBe(query);
    }
    fireEvent.click(screen.getByRole("button", { name: /write a message/i }));

    await waitFor(() => {
      expect(onSend).toHaveBeenCalled();
      expect(textbox).toHaveValue("");
      expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    });
    expect(textbox).not.toHaveAttribute("aria-controls");
    expect(textbox).not.toHaveAttribute("aria-activedescendant");
    expect(useMentionSuggestStore.getState().visible).toBe(false);
    expect(useMentionSuggestStore.getState().query).toBe("");
  });

  it("restores textarea focus when parent re-enables composer after async send", async () => {
    const ComposerWithSendLock = () => {
      const [locked, setLocked] = useState(false);
      const onSend = useCallback(async () => {
        setLocked(true);
        await Promise.resolve();
        setLocked(false);
      }, []);
      return <MessageComposer onSend={onSend} disabled={locked} />;
    };

    renderWithProviders(<ComposerWithSendLock />);

    const textbox = screen.getByRole("textbox");
    textbox.focus();
    expect(textbox).toHaveFocus();

    fireEvent.change(textbox, { target: { value: "hello" } });
    fireEvent.click(screen.getByRole("button", { name: /write a message/i }));

    await waitFor(() => {
      expect(textbox).toHaveFocus();
    });
  });
});

describe("MessageComposer textarea autosize", () => {
  it("keeps only bottom corners when joined to a notice", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} joinedTop />);

    expect(screen.getByRole("form", { name: /message composer/i })).toHaveClass("rounded-b-xl");
    expect(screen.getByRole("form", { name: /message composer/i })).not.toHaveClass(
      "rounded-xl",
      "border-t",
    );
  });

  it("keeps full rounded corners when reply chrome is at the top", () => {
    renderWithProviders(
      <MessageComposer
        onSend={vi.fn()}
        replyQuote={{
          id: "55555555-5555-4555-8555-555555555555",
          content: "quoted",
          sender_full_name: "Alice",
        }}
        leadingContent={<div data-testid="reply-tabs">Tabs</div>}
      />,
    );

    const composer = screen.getByRole("form", { name: /message composer/i });
    expect(composer).toHaveClass("rounded-xl", "border-t");
    expect(composer).not.toHaveClass("rounded-b-xl");
    const chrome = composer.querySelector("[data-composer-reply-chrome='true']");
    expect(chrome).toHaveClass("rounded-t-xl");
    expect(chrome).not.toHaveClass("border-b");
  });

  it("starts with single-line height by default", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const textbox = screen.getByRole("textbox");
    expect(textbox.style.height).toBe("40px");
  });

  it("auto-resizes on input and caps height at max", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const textbox = screen.getByRole("textbox");
    let mockedScrollHeight = 96;

    Object.defineProperty(textbox, "scrollHeight", {
      configurable: true,
      get: () => mockedScrollHeight,
    });

    fireEvent.change(textbox, { target: { value: "Line 1\nLine 2\nLine 3", selectionStart: 20 } });
    expect(textbox.style.height).toBe("96px");

    mockedScrollHeight = 300;
    fireEvent.change(textbox, {
      target: { value: "Line 1\nLine 2\nLine 3\nLine 4\nLine 5\nLine 6", selectionStart: 41 },
    });
    expect(textbox.style.height).toBe("128px");
  });

  it("moves compact actions into a left rail when the expand control appears", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const textbox = screen.getByRole("textbox");
    const compactRow = screen.getByTestId("composer-compact-input-row");
    const trailingControls = screen.getByTestId("composer-compact-trailing-controls");
    const shortEmojiButton = screen.getByRole("button", { name: /emoji/i });
    let mockedScrollHeight = 40;
    Object.defineProperty(textbox, "scrollHeight", {
      configurable: true,
      get: () => mockedScrollHeight,
    });

    fireEvent.change(textbox, { target: { value: "Line 1" } });
    expect(
      screen.queryByRole("button", { name: /resize message editor/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /expand message editor/i }),
    ).not.toBeInTheDocument();
    expect(compactRow).toHaveClass("pr-2");
    expect(compactRow.lastElementChild).toBe(trailingControls);
    expect(trailingControls.lastElementChild).toBe(shortEmojiButton);

    mockedScrollHeight = 64;
    fireEvent.change(textbox, { target: { value: "Line 1\nLine 2" } });

    const resizeHandle = screen.getByRole("button", { name: /resize message editor/i });
    expect(resizeHandle).toHaveClass("z-float", "pointer-events-auto", "cursor-ns-resize");
    expect(resizeHandle).toHaveAttribute("data-composer-resize-handle", "true");
    expect(
      screen.queryByRole("button", { name: /expand message editor/i }),
    ).not.toBeInTheDocument();
    expect(compactRow).toHaveClass("pr-2");
    expect(compactRow.lastElementChild).toBe(trailingControls);
    expect(trailingControls.lastElementChild).toBe(shortEmojiButton);

    mockedScrollHeight = 96;
    fireEvent.change(textbox, { target: { value: "Line 1\nLine 2\nLine 3" } });

    const expandButton = screen.getByRole("button", { name: /expand message editor/i });
    const compactControls = screen.getByTestId("composer-compact-controls");
    const railActions = screen.getByTestId("composer-compact-rail-actions");
    const toolbarToggle = screen.getByRole("button", { name: /show formatting tools/i });
    const attachButton = screen.getByRole("button", { name: /attach file/i });
    const emojiButton = screen.getByRole("button", { name: /emoji/i });
    expect(expandButton).toHaveClass(
      "absolute",
      "right-4",
      "top-4",
      "z-float",
      "pointer-events-auto",
      "cursor-pointer",
    );
    expect(compactRow).toHaveClass("pr-2");
    expect(compactRow).not.toHaveClass("pr-3", "pr-5", "pr-16");
    expect(screen.queryByTestId("composer-compact-trailing-controls")).not.toBeInTheDocument();
    expect(compactControls).toHaveClass("flex-col", "self-end", "w-8", "gap-1", "mb-1");
    expect(compactControls).not.toHaveClass("gap-2");
    expect(railActions).toHaveClass("flex-col", "gap-1");
    expect(railActions).not.toHaveClass("mb-1", "gap-2");
    expect(compactControls.parentElement).toHaveClass("gap-3");
    expect(compactControls.parentElement).not.toHaveClass("gap-2");
    expect(textbox.parentElement).toHaveClass("items-start");
    expect(compactControls).toContainElement(attachButton);
    expect(railActions).toContainElement(emojiButton);
    // Vertical rail grows upward: attach/emoji above, formatting toggle stays first from the bottom.
    expect(Array.from(compactControls.querySelectorAll("button"))).toEqual([
      attachButton,
      emojiButton,
      toolbarToggle,
    ]);
    expect(compactControls.lastElementChild).toBe(toolbarToggle);
    expect(textbox).not.toHaveClass("pr-16");
    expect(compactRow).not.toContainElement(expandButton);
    expect(expandButton.querySelector('[data-composer-icon="expand-content"]')).toBeInTheDocument();
  });

  it("keeps a manual resize after text shrinks until the user drags it down", () => {
    const { container } = renderWithProviders(
      <div>
        <div data-message-anchor-layer-host="true" />
        <MessageComposer onSend={vi.fn()} />
      </div>,
    );

    const composer = screen.getByRole("form", { name: /message composer/i });
    const messageArea = container.querySelector<HTMLElement>(
      '[data-message-anchor-layer-host="true"]',
    );
    const textbox = screen.getByRole("textbox");
    if (messageArea == null) {
      throw new Error("Expected message area");
    }
    vi.spyOn(composer, "getBoundingClientRect").mockReturnValue(createRect(200));
    vi.spyOn(messageArea, "getBoundingClientRect").mockReturnValue(createRect(600));
    let mockedScrollHeight = 96;
    Object.defineProperty(textbox, "scrollHeight", {
      configurable: true,
      get: () => mockedScrollHeight,
    });

    fireEvent.change(textbox, { target: { value: "Line 1\nLine 2\nLine 3" } });
    fireEvent.keyDown(screen.getByRole("button", { name: /resize message editor/i }), {
      key: "ArrowUp",
    });
    expect(composer).toHaveStyle({ height: "224px" });

    mockedScrollHeight = 40;
    fireEvent.change(textbox, { target: { value: "Line 1" } });

    expect(screen.getByRole("button", { name: /resize message editor/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /expand message editor/i })).toBeInTheDocument();
    expect(composer).toHaveStyle({ height: "224px" });
    expect(textbox.style.height).toBe("100%");
  });

  it("keeps the tall layout stable inside the height hysteresis window", () => {
    const { container } = renderWithProviders(
      <div>
        <div data-message-anchor-layer-host="true" />
        <MessageComposer onSend={vi.fn()} />
      </div>,
    );

    const composer = screen.getByRole("form", { name: /message composer/i });
    const messageArea = container.querySelector<HTMLElement>(
      '[data-message-anchor-layer-host="true"]',
    );
    const textbox = screen.getByRole("textbox");
    if (messageArea == null) {
      throw new Error("Expected message area");
    }
    vi.spyOn(composer, "getBoundingClientRect").mockReturnValue(createRect(200));
    vi.spyOn(messageArea, "getBoundingClientRect").mockReturnValue(createRect(600));
    let mockedScrollHeight = 96;
    Object.defineProperty(textbox, "scrollHeight", {
      configurable: true,
      get: () => mockedScrollHeight,
    });

    fireEvent.change(textbox, { target: { value: "Line 1\nLine 2\nLine 3" } });
    expect(screen.getByRole("button", { name: /expand message editor/i })).toBeInTheDocument();

    mockedScrollHeight = 80;
    fireEvent.change(textbox, { target: { value: "Line 1\nLine 2" } });

    expect(screen.getByRole("button", { name: /resize message editor/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /expand message editor/i })).toBeInTheDocument();
    expect(screen.getByTestId("composer-compact-rail-actions")).toBeInTheDocument();
    expect(textbox.parentElement).toHaveClass("items-start");
    expect(textbox.parentElement).not.toHaveClass("items-end");
    expect(composer.style.height).toBe("");

    mockedScrollHeight = 96;
    fireEvent.change(textbox, { target: { value: "Line 1\nLine 2x" } });

    expect(screen.getByRole("button", { name: /expand message editor/i })).toBeInTheDocument();
    expect(screen.getByTestId("composer-compact-rail-actions")).toBeInTheDocument();

    mockedScrollHeight = 64;
    fireEvent.change(textbox, { target: { value: "Line 1" } });

    expect(
      screen.queryByRole("button", { name: /expand message editor/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId("composer-compact-rail-actions")).not.toBeInTheDocument();
    expect(screen.getByTestId("composer-compact-trailing-controls")).toBeInTheDocument();
  });

  it("returns to auto-resize when the handle is dragged back to natural height", () => {
    const { container } = renderWithProviders(
      <div>
        <div data-message-anchor-layer-host="true" />
        <MessageComposer onSend={vi.fn()} />
      </div>,
    );

    const composer = screen.getByRole("form", { name: /message composer/i });
    const messageArea = container.querySelector<HTMLElement>(
      '[data-message-anchor-layer-host="true"]',
    );
    const textbox = screen.getByRole("textbox");
    if (messageArea == null) {
      throw new Error("Expected message area");
    }

    const naturalComposerHeight = 200;
    vi.spyOn(composer, "getBoundingClientRect").mockImplementation(() =>
      createRect(
        composer.style.height === "auto"
          ? naturalComposerHeight
          : Number.parseFloat(composer.style.height) || naturalComposerHeight,
      ),
    );
    vi.spyOn(messageArea, "getBoundingClientRect").mockReturnValue(createRect(600));
    Object.defineProperty(textbox, "scrollHeight", {
      configurable: true,
      get: () => 96,
    });

    fireEvent.change(textbox, { target: { value: "Line 1\nLine 2\nLine 3" } });
    fireEvent.keyDown(screen.getByRole("button", { name: /resize message editor/i }), {
      key: "ArrowUp",
    });
    expect(composer).toHaveStyle({ height: "224px" });

    const resizeHandle = screen.getByRole("button", { name: /resize message editor/i });
    resizeHandle.setPointerCapture = vi.fn();
    fireEvent.pointerDown(resizeHandle, { clientY: 500 });
    fireEvent.pointerMove(window, { clientY: 1000 });

    expect(composer.style.height).toBe("");
    expect(screen.getByRole("button", { name: /resize message editor/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /expand message editor/i })).toBeInTheDocument();
    fireEvent.pointerUp(window);
  });

  it("switches a two-line editor to wide when dragged above 96px and back at natural height", () => {
    const { container } = renderWithProviders(
      <div>
        <div data-message-anchor-layer-host="true" />
        <MessageComposer onSend={vi.fn()} />
      </div>,
    );

    const composer = screen.getByRole("form", { name: /message composer/i });
    const messageArea = container.querySelector<HTMLElement>(
      '[data-message-anchor-layer-host="true"]',
    );
    const textbox = screen.getByRole("textbox");
    if (messageArea == null) {
      throw new Error("Expected message area");
    }

    const shellChromeHeight = 36;
    vi.spyOn(composer, "getBoundingClientRect").mockImplementation(() => {
      const textareaHeight = Number.parseFloat(textbox.style.height) || 64;
      if (composer.style.height === "auto") return createRect(shellChromeHeight + textareaHeight);
      return createRect(Number.parseFloat(composer.style.height) || shellChromeHeight + 64);
    });
    vi.spyOn(textbox, "getBoundingClientRect").mockImplementation(() => {
      const intendedHeight = composer.style.height
        ? Number.parseFloat(composer.style.height) - shellChromeHeight
        : 64;
      const railVisible = container.querySelector('[data-testid="composer-compact-rail-actions"]');
      return createRect(railVisible == null ? intendedHeight : Math.max(intendedHeight, 96));
    });
    vi.spyOn(messageArea, "getBoundingClientRect").mockReturnValue(createRect(600));
    Object.defineProperty(textbox, "scrollHeight", { configurable: true, value: 64 });

    fireEvent.change(textbox, { target: { value: "Line 1\nLine 2" } });
    const resizeHandle = screen.getByRole("button", { name: /resize message editor/i });
    resizeHandle.setPointerCapture = vi.fn();
    fireEvent.pointerDown(resizeHandle, { clientY: 500 });
    fireEvent.pointerMove(window, { clientY: 460 });

    expect(composer).toHaveStyle({ height: "140px" });
    expect(screen.getByRole("button", { name: /expand message editor/i })).toBeInTheDocument();
    expect(screen.getByTestId("composer-compact-rail-actions")).toBeInTheDocument();

    fireEvent.pointerMove(window, { clientY: 484 });

    expect(composer).toHaveStyle({ height: "116px" });
    expect(
      screen.queryByRole("button", { name: /expand message editor/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("composer-compact-trailing-controls")).toBeInTheDocument();

    fireEvent.pointerMove(window, { clientY: 600 });

    expect(composer.style.height).toBe("");
    expect(
      screen.queryByRole("button", { name: /expand message editor/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("composer-compact-trailing-controls")).toBeInTheDocument();
    fireEvent.pointerUp(window);
  });

  it("limits a long editor to the 96px field floor when dragged down", () => {
    const { container } = renderWithProviders(
      <div>
        <div data-message-anchor-layer-host="true" />
        <MessageComposer onSend={vi.fn()} />
      </div>,
    );

    const composer = screen.getByRole("form", { name: /message composer/i });
    const messageArea = container.querySelector<HTMLElement>(
      '[data-message-anchor-layer-host="true"]',
    );
    const textbox = screen.getByRole("textbox");
    if (messageArea == null) {
      throw new Error("Expected message area");
    }

    const shellChromeHeight = 36;
    vi.spyOn(composer, "getBoundingClientRect").mockImplementation(() => {
      const textareaHeight = Number.parseFloat(textbox.style.height) || 128;
      if (composer.style.height === "auto") return createRect(shellChromeHeight + textareaHeight);
      return createRect(Number.parseFloat(composer.style.height) || shellChromeHeight + 128);
    });
    vi.spyOn(textbox, "getBoundingClientRect").mockImplementation(() =>
      createRect(
        composer.style.height ? Number.parseFloat(composer.style.height) - shellChromeHeight : 128,
      ),
    );
    vi.spyOn(messageArea, "getBoundingClientRect").mockReturnValue(createRect(600));
    Object.defineProperty(textbox, "scrollHeight", { configurable: true, value: 300 });

    fireEvent.change(textbox, { target: { value: "A long message" } });
    const resizeHandle = screen.getByRole("button", { name: /resize message editor/i });
    resizeHandle.setPointerCapture = vi.fn();
    fireEvent.pointerDown(resizeHandle, { clientY: 500 });
    fireEvent.pointerMove(window, { clientY: 700 });

    expect(composer).toHaveStyle({ height: "132px" });
    expect(textbox.style.height).toBe("100%");
    expect(screen.getByRole("button", { name: /expand message editor/i })).toBeInTheDocument();
    expect(screen.getByTestId("composer-compact-rail-actions")).toBeInTheDocument();
    fireEvent.pointerUp(window);
  });

  it("expands to the available messenger height and collapses back", () => {
    const { container } = renderWithProviders(
      <div>
        <div data-message-anchor-layer-host="true" />
        <MessageComposer onSend={vi.fn()} />
      </div>,
    );

    const composer = screen.getByRole("form", { name: /message composer/i });
    const messageArea = container.querySelector<HTMLElement>(
      '[data-message-anchor-layer-host="true"]',
    );
    const textbox = screen.getByRole("textbox");
    if (messageArea == null) {
      throw new Error("Expected message area");
    }
    vi.spyOn(composer, "getBoundingClientRect").mockReturnValue(createRect(200));
    vi.spyOn(messageArea, "getBoundingClientRect").mockReturnValue(createRect(600));
    Object.defineProperty(textbox, "scrollHeight", {
      configurable: true,
      value: 300,
    });

    fireEvent.change(textbox, { target: { value: "A long message" } });
    const expandButton = screen.getByRole("button", { name: /expand message editor/i });
    const editor = textbox.closest(".flex.min-h-10.min-w-0.flex-1.flex-col");
    expect(editor).toHaveClass("self-end");
    expect(expandButton).toHaveClass("z-float", "pointer-events-auto");
    fireEvent.click(expandButton);

    expect(composer).toHaveStyle({ height: "796px" });
    expect(editor).toHaveClass("self-stretch");
    expect(textbox.style.height).toBe("100%");
    expect(screen.getByRole("button", { name: /collapse message editor/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /collapse message editor/i }));

    expect(composer.style.height).toBe("");
    expect(editor).toHaveClass("self-end");
    expect(screen.getByRole("button", { name: /expand message editor/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /expand message editor/i }));
    openComposerPreview();
    expect(screen.getByRole("region", { name: "Preview" })).not.toHaveClass("max-h-32");
    fireEvent.click(screen.getByRole("button", { name: "Write" }));
    const restoredTextbox = screen.getByRole("textbox");
    expect(restoredTextbox).toHaveValue("A long message");
    expect(restoredTextbox.style.height).toBe("100%");
  });

  it("keeps fullscreen after content shrinks to one line", () => {
    const { container } = renderWithProviders(
      <div>
        <div data-message-anchor-layer-host="true" />
        <MessageComposer onSend={vi.fn()} />
      </div>,
    );

    const composer = screen.getByRole("form", { name: /message composer/i });
    const messageArea = container.querySelector<HTMLElement>(
      '[data-message-anchor-layer-host="true"]',
    );
    const textbox = screen.getByRole("textbox");
    if (messageArea == null) {
      throw new Error("Expected message area");
    }
    vi.spyOn(composer, "getBoundingClientRect").mockReturnValue(createRect(200));
    vi.spyOn(messageArea, "getBoundingClientRect").mockReturnValue(createRect(600));
    let mockedScrollHeight = 300;
    Object.defineProperty(textbox, "scrollHeight", {
      configurable: true,
      get: () => mockedScrollHeight,
    });

    fireEvent.change(textbox, { target: { value: "A long message" } });
    fireEvent.click(screen.getByRole("button", { name: /expand message editor/i }));
    expect(composer).toHaveStyle({ height: "796px" });

    mockedScrollHeight = 110;
    fireEvent.change(textbox, { target: { value: "Shorter" } });
    expect(composer).toHaveStyle({ height: "796px" });
    expect(screen.getByRole("button", { name: /collapse message editor/i })).toBeInTheDocument();

    mockedScrollHeight = 40;
    fireEvent.change(textbox, { target: { value: "Hi" } });
    expect(composer).toHaveStyle({ height: "796px" });
    expect(screen.getByRole("button", { name: /collapse message editor/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /resize message editor/i })).toBeInTheDocument();
  });

  it("resizes the composer from the keyboard-accessible handle", () => {
    const { container } = renderWithProviders(
      <div>
        <div data-message-anchor-layer-host="true" />
        <MessageComposer onSend={vi.fn()} />
      </div>,
    );

    const composer = screen.getByRole("form", { name: /message composer/i });
    const messageArea = container.querySelector<HTMLElement>(
      '[data-message-anchor-layer-host="true"]',
    );
    const textbox = screen.getByRole("textbox");
    if (messageArea == null) {
      throw new Error("Expected message area");
    }
    vi.spyOn(composer, "getBoundingClientRect").mockReturnValue(createRect(200));
    vi.spyOn(messageArea, "getBoundingClientRect").mockReturnValue(createRect(600));
    Object.defineProperty(textbox, "scrollHeight", {
      configurable: true,
      value: 300,
    });

    fireEvent.change(textbox, { target: { value: "A long message" } });
    fireEvent.keyDown(screen.getByRole("button", { name: /resize message editor/i }), {
      key: "ArrowUp",
    });

    expect(composer).toHaveStyle({ height: "224px" });
  });

  it("resizes the composer by dragging the top handle", () => {
    const { container } = renderWithProviders(
      <div>
        <div data-message-anchor-layer-host="true" />
        <MessageComposer onSend={vi.fn()} />
      </div>,
    );

    const composer = screen.getByRole("form", { name: /message composer/i });
    const messageArea = container.querySelector<HTMLElement>(
      '[data-message-anchor-layer-host="true"]',
    );
    const textbox = screen.getByRole("textbox");
    if (messageArea == null) {
      throw new Error("Expected message area");
    }
    vi.spyOn(composer, "getBoundingClientRect").mockReturnValue(createRect(200));
    vi.spyOn(messageArea, "getBoundingClientRect").mockReturnValue(createRect(600));
    Object.defineProperty(textbox, "scrollHeight", {
      configurable: true,
      value: 300,
    });

    fireEvent.change(textbox, { target: { value: "A long message" } });
    const resizeHandle = screen.getByRole("button", { name: /resize message editor/i });
    expect(window.getComputedStyle(resizeHandle).cursor).toBe("ns-resize");
    resizeHandle.setPointerCapture = vi.fn();
    fireEvent.pointerDown(resizeHandle, { clientY: 500 });
    expect(document.body.style.cursor).toBe("ns-resize");
    fireEvent.pointerMove(window, { clientY: -500 });

    expect(composer).toHaveStyle({ height: "796px" });

    fireEvent.pointerUp(window);
    expect(document.body.style.cursor).toBe("");
  });

  it("keeps the top gap when the composer has no shrinkable message area", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const composer = screen.getByRole("form", { name: /message composer/i });
    const parent = composer.parentElement;
    const textbox = screen.getByRole("textbox");
    if (!(parent instanceof HTMLElement)) {
      throw new Error("Expected composer parent");
    }

    vi.spyOn(composer, "getBoundingClientRect").mockReturnValue(createRect(200));
    vi.spyOn(parent, "getBoundingClientRect").mockReturnValue(createRect(600));
    Object.defineProperty(textbox, "scrollHeight", { configurable: true, value: 300 });

    fireEvent.change(textbox, { target: { value: "A long message" } });
    fireEvent.click(screen.getByRole("button", { name: /expand message editor/i }));

    expect(composer).toHaveStyle({ height: "596px" });
  });

  it("keeps the top gap when the available messenger area becomes small or grows again", async () => {
    seedComposerWorkspaceStore();
    let onResize: ResizeObserverCallback | null = null;
    const observedElements: Element[] = [];

    class ResizeObserverMock {
      constructor(callback: ResizeObserverCallback) {
        onResize = callback;
      }

      observe(element: Element) {
        observedElements.push(element);
      }
      disconnect() {}
      unobserve() {}
    }

    vi.stubGlobal("ResizeObserver", ResizeObserverMock);

    try {
      const { container } = renderWithProviders(
        <div>
          <div data-message-anchor-layer-host="true" />
          <MessageComposer
            onSend={vi.fn()}
            mentionContext={{ streamUuid: COMPOSER_STREAM_UUID, checkChannelMembership: true }}
          />
        </div>,
      );
      const composer = screen.getByRole("form", { name: /message composer/i });
      const messageArea = container.querySelector<HTMLElement>(
        '[data-message-anchor-layer-host="true"]',
      );
      const textbox = screen.getByRole("textbox");
      if (messageArea == null) {
        throw new Error("Expected message area");
      }

      vi.spyOn(composer, "getBoundingClientRect").mockReturnValue(createRect(200));
      const messageAreaRect = vi.spyOn(messageArea, "getBoundingClientRect");
      messageAreaRect.mockReturnValue(createRect(600));
      Object.defineProperty(textbox, "scrollHeight", { configurable: true, value: 300 });

      fireEvent.change(textbox, {
        target: { value: "A long message [Bob](urn:user:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa)" },
      });
      fireEvent.click(screen.getByRole("button", { name: /expand message editor/i }));
      expect(composer).toHaveStyle({ height: "796px" });
      const noticeArea = container.querySelector("[data-composer-notice-area]");
      expect(noticeArea).not.toBeVisible();

      await waitFor(() => {
        expect(onResize).not.toBeNull();
      });
      expect(observedElements).toContain(messageArea);
      expect(observedElements).toContain(noticeArea);
      const resizeObserver: ResizeObserver = {
        disconnect: () => {},
        observe: () => {},
        unobserve: () => {},
      };
      messageAreaRect.mockReturnValue(createRect(4));
      act(() => {
        onResize?.([], resizeObserver);
      });
      expect(composer).toHaveStyle({ height: "200px" });

      messageAreaRect.mockReturnValue(createRect(300));
      act(() => {
        onResize?.([], resizeObserver);
      });
      expect(composer).toHaveStyle({ height: "496px" });

      // The top notice has grown while the editor is expanded, leaving no timeline height.
      const parent = composer.parentElement;
      if (parent == null) throw new Error("Expected composer parent");
      act(() => seedComposerStreamMembers([]));
      expect(screen.getByText("Bob is not in this channel.")).toBeVisible();
      vi.spyOn(parent, "getBoundingClientRect").mockReturnValue(createRect(500));
      vi.mocked(composer.getBoundingClientRect).mockReturnValue(new DOMRect(0, 40, 800, 496));
      messageAreaRect.mockReturnValue(createRect(0));
      act(() => {
        onResize?.([], resizeObserver);
      });
      expect(composer).toHaveStyle({ height: "456px" });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("MessageComposer scheduled send", () => {
  it("hides the schedule trigger until server-backed scheduled send is wired", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);
    focusComposerInput();

    expect(screen.queryByRole("button", { name: /message menu/i })).not.toBeInTheDocument();
  });
});

describe("MessageComposer saved snippets", () => {
  it("hides saved snippets when the action is unsupported", () => {
    renderWithProviders(
      <MessageComposer
        onSend={vi.fn()}
        capabilities={{
          savedSnippets: {
            mode: "unsupported",
            unsupportedText: "Saved snippets are not connected.",
          },
        }}
      />,
    );

    focusComposerInput();

    expect(screen.queryByRole("button", { name: /saved snippets/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /filter snippets/i })).not.toBeInTheDocument();
  });

  it("opens an empty saved snippets stub without fetching legacy snippets", async () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const textbox = focusComposerInput();
    fireEvent.click(screen.getByRole("button", { name: /saved snippets/i }));

    expect(await screen.findByRole("textbox", { name: /filter snippets/i })).toBeInTheDocument();
    expect(screen.getByText("No matching results")).toBeInTheDocument();
    expect(textbox).toHaveValue("");
  });

  it("keeps the empty stub when filtering snippets", async () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    focusComposerInput();
    fireEvent.click(screen.getByRole("button", { name: /saved snippets/i }));

    const filterInput = await screen.findByRole("textbox", { name: /filter snippets/i });
    fireEvent.change(filterInput, { target: { value: "does-not-exist" } });

    expect(screen.getByText("No matching results")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /create new saved snippet/i })).toBeInTheDocument();
  });

  it("reopens the empty saved snippets stub without fetching", async () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    focusComposerInput();
    const trigger = screen.getByRole("button", { name: /saved snippets/i });

    fireEvent.click(trigger);
    await screen.findByRole("textbox", { name: /filter snippets/i });
    fireEvent.click(trigger);

    fireEvent.click(trigger);
    await screen.findByRole("textbox", { name: /filter snippets/i });
  });

  it("shows unsupported when creating a saved snippet from the current draft", async () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "Current draft body" } });
    focusComposerInput();
    fireEvent.click(screen.getByRole("button", { name: /saved snippets/i }));

    fireEvent.click(await screen.findByRole("button", { name: /create new saved snippet/i }));

    const titleInput = await screen.findByRole("textbox", { name: /snippet title/i });
    const contentInput = screen.getByRole("textbox", { name: /snippet content/i });
    fireEvent.change(titleInput, { target: { value: "Bug report" } });
    fireEvent.change(contentInput, { target: { value: "Current draft body" } });

    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() => {
      expect(screen.getByText("Saved snippets are not connected yet.")).toBeInTheDocument();
    });
  });
});

describe("MessageComposer mention suggestions", () => {
  it("serializes a selected mention when sending a Workspace reply with a quote", async () => {
    const userUuid = "33333333-3333-4333-8333-333333333333";
    const messageUuid = "44444444-4444-4444-8444-444444444444";
    const selectedText = "Quoted @Отец";
    const literal = "[read @Отец](https://example.com) `@Отец`";
    const onSend = vi.fn().mockResolvedValue(undefined);
    useUsersStore
      .getState()
      .upsertUsers([
        createWorkspaceUser({ uuid: userUuid, username: "parent", displayName: "Отец" }),
      ]);

    function QuotedReply() {
      const [answer, setAnswer] = useState("");
      const tab = {
        id: "quote-tab",
        createdAt: TEST_USER_TIMESTAMP,
        messageUuid,
        senderUuid: "55555555-5555-4555-8555-555555555555",
        senderName: "Author",
        quotedContent: selectedText,
        selectedText,
        answer,
      };
      return (
        <ChatPageComposerSection
          isDmView={false}
          activeDmUserIds={null}
          activeStream="General"
          showTopicPrompt={false}
          streamSlug={undefined}
          onExpandStreamTopics={vi.fn()}
          uploadProgress={null}
          onSend={onSend}
          onCreateCallLink={undefined}
          onCancelUpload={vi.fn()}
          activeTopic={null}
          replyQuote={null}
          onClearReply={vi.fn()}
          workspaceReplySession={{ tabs: [tab], activeTabId: tab.id }}
          outgoingBodyOverride={buildWorkspaceReplyMarkdown([tab])}
          draftInitialValue={answer}
          onComposerValueChange={setAnswer}
          onEditLastMessage={vi.fn()}
          editSession={null}
          onSubmitEdit={vi.fn()}
          onCancelEdit={vi.fn()}
          composerCapabilities={{ mentions: { mode: "enabled" } }}
          aiMessagesContext={[]}
          aiChatContext={undefined}
        />
      );
    }

    renderWithProviders(<QuotedReply />);

    const textbox = screen.getByRole("textbox");
    const answerWithQuery = `${literal} @Оте`;
    fireEvent.change(textbox, {
      target: { value: answerWithQuery, selectionStart: answerWithQuery.length },
    });
    await userEvent.click(await screen.findByRole("option", { name: /Отец/ }));
    expect(textbox).toHaveValue(`${literal} @Отец `);
    fireEvent.click(screen.getByRole("button", { name: /write a message/i }));

    await waitFor(() => {
      expect(onSend).toHaveBeenCalledWith(
        `[Author](urn:quote:${messageUuid}?text=${encodeURIComponent(selectedText)})\n\n${literal} [Отец](urn:user:${userUuid})`,
        "",
        undefined,
      );
    });
  });

  it.each([false, true])(
    "prepares edit Markdown once for preview and save (encrypted=%s)",
    async (encrypted) => {
      const userUuid = "33333333-3333-4333-8333-333333333333";
      useUsersStore
        .getState()
        .upsertUsers([
          createWorkspaceUser({ uuid: userUuid, username: "bob", displayName: "Bob" }),
        ]);
      const onSubmitEdit = vi.fn().mockResolvedValue(undefined);
      const parseBody = vi.fn<(markdown: string) => void>();
      const createParser = workspaceComposerMentions.createWorkspaceComposerMentionParser;
      const parserFactory = vi
        .spyOn(workspaceComposerMentions, "createWorkspaceComposerMentionParser")
        .mockImplementation((...args) => {
          const parse = createParser(...args);
          return (markdown) => {
            parseBody(markdown);
            return parse(markdown);
          };
        });

      try {
        renderWithProviders(
          <MessageComposer
            onSend={vi.fn()}
            onSubmitEdit={onSubmitEdit}
            editSession={{ messageId: 42, initialMarkdown: "Before" }}
            capabilities={{ mentions: { mode: "enabled" } }}
            encrypted={encrypted}
          />,
        );
        const literal = "https://example.com/@Bob and `@Bob`";
        const draft = `  ${literal}\n\n**@Bob**. \n`;
        fireEvent.change(screen.getByRole("textbox"), { target: { value: draft } });
        openComposerPreview();
        expect(screen.getByRole("region", { name: "Preview" })).toBeVisible();
        fireEvent.click(screen.getByRole("button", { name: "Save" }));

        await waitFor(() => expect(onSubmitEdit).toHaveBeenCalledOnce());
        const mention = encrypted ? `[Bob](urn:user:${userUuid})` : "@Bob";
        expect(onSubmitEdit).toHaveBeenCalledWith(42, `  ${literal}\n\n**${mention}**. \n`);
        expect(parseBody.mock.calls.filter(([markdown]) => markdown === draft)).toHaveLength(1);
      } finally {
        parserFactory.mockRestore();
      }
    },
  );

  it("does not open hash suggestions in the legacy composer", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "#eng", selectionStart: 4 } });

    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("selects a Workspace hash reference and clears suggestion state", async () => {
    seedComposerWorkspaceStore();
    renderWithProviders(
      <MessageComposer onSend={vi.fn()} capabilities={{ mentions: { mode: "enabled" } }} />,
    );

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "#rel", selectionStart: 4 } });

    const option = await screen.findByRole("option", { name: /Engineering.*Releases/ });
    expect(option).toHaveAttribute("aria-selected", "true");
    expect(textbox).toHaveAttribute("aria-controls");

    fireEvent.keyDown(textbox, { key: "Enter" });

    expect(textbox).toHaveValue(`[Engineering › Releases](urn:topic:${COMPOSER_TOPIC_UUID}) `);
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(textbox).not.toHaveAttribute("aria-controls");
    expect(textbox).not.toHaveAttribute("aria-activedescendant");
  });

  it.each(["ArrowLeft", "ArrowRight", "Home", "End"])(
    "rechecks hash suggestions after %s",
    async (key) => {
      seedComposerWorkspaceStore();
      renderWithProviders(
        <MessageComposer onSend={vi.fn()} capabilities={{ mentions: { mode: "enabled" } }} />,
      );

      const textbox = screen.getByRole("textbox");
      if (!(textbox instanceof HTMLTextAreaElement)) {
        throw new Error("Expected textarea element");
      }
      fireEvent.change(textbox, { target: { value: "#eng", selectionStart: 4 } });
      const options = await screen.findAllByRole("option");
      expect(options[0]).toHaveTextContent("Engineering");
      expect(screen.getByText("E", { exact: true }).closest('[role="option"]')).toBe(options[0]);

      textbox.setSelectionRange(0, 0);
      fireEvent.keyUp(textbox, { key });

      expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    },
  );

  it("opens mention popup for a standalone @ after supported delimiters", async () => {
    useUsersStore.getState().upsertUsers([
      createWorkspaceUser({
        uuid: "user-alice-johnson",
        displayName: "Alice Johnson",
        username: "alice",
        email: "alice@example.com",
      }),
    ]);

    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const textbox = screen.getByRole("textbox");

    fireEvent.change(textbox, { target: { value: "@", selectionStart: 1 } });
    await screen.findByText("Alice Johnson");
    expect(useMentionSuggestStore.getState().visible).toBe(true);
    expect(useMentionSuggestStore.getState().query).toBe("");

    fireEvent.change(textbox, { target: { value: "hi @a", selectionStart: 5 } });
    await screen.findByText("Alice Johnson");
    expect(useMentionSuggestStore.getState().visible).toBe(true);
    expect(useMentionSuggestStore.getState().query).toBe("a");

    fireEvent.change(textbox, { target: { value: "hi,@a", selectionStart: 5 } });
    await screen.findByText("Alice Johnson");
    expect(useMentionSuggestStore.getState().visible).toBe(true);
    expect(useMentionSuggestStore.getState().query).toBe("a");

    fireEvent.change(textbox, { target: { value: "(@a", selectionStart: 3 } });
    await screen.findByText("Alice Johnson");
    expect(useMentionSuggestStore.getState().visible).toBe(true);
    expect(useMentionSuggestStore.getState().query).toBe("a");
  });

  it("does not open mention popup when @ is inside a word or email", () => {
    useUsersStore.getState().upsertUsers([
      createWorkspaceUser({
        uuid: "user-alice-johnson",
        displayName: "Alice Johnson",
        username: "alice",
        email: "alice@example.com",
      }),
    ]);

    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "hello@a", selectionStart: 7 } });

    expect(useMentionSuggestStore.getState().visible).toBe(false);
    expect(useMentionSuggestStore.getState().query).toBe("");
    expect(screen.queryByText("Alice Johnson")).not.toBeInTheDocument();
  });

  it("uses mention store state and inserts the first suggestion on Enter", async () => {
    useUsersStore.getState().upsertUsers([
      createWorkspaceUser({
        uuid: "user-alice-johnson",
        displayName: "Alice Johnson",
        username: "alice",
        email: "alice@example.com",
      }),
      createWorkspaceUser({
        uuid: "user-bob-smith",
        displayName: "Bob Smith",
        username: "bob",
        email: "bob@example.com",
      }),
    ]);

    const onSend = vi.fn();
    renderWithProviders(<MessageComposer onSend={onSend} />);

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "@ali", selectionStart: 4 } });

    await screen.findByText("Alice Johnson");
    expect(useMentionSuggestStore.getState().query).toBe("ali");
    expect(useMentionSuggestStore.getState().visible).toBe(true);

    fireEvent.keyDown(textbox, { key: "Enter" });

    expect(onSend).not.toHaveBeenCalled();
    expect(textbox).toHaveValue("@Alice Johnson ");
    expect(useMentionSuggestStore.getState().visible).toBe(false);
    expect(useMentionSuggestStore.getState().query).toBe("");

    fireEvent.keyDown(textbox, { key: "Enter" });

    await waitFor(() => {
      expect(onSend).toHaveBeenCalledWith(
        "[Alice Johnson](urn:user:user-alice-johnson)",
        "",
        undefined,
      );
    });
  });

  it("supports arrow navigation before selecting a mention", async () => {
    useUsersStore.getState().upsertUsers([
      createWorkspaceUser({
        uuid: "user-alice-johnson",
        displayName: "Alice Johnson",
        username: "alice",
        email: "alice@example.com",
      }),
      createWorkspaceUser({
        uuid: "user-alex-roe",
        displayName: "Alex Roe",
        username: "alex",
        email: "alex@example.com",
      }),
    ]);

    const onSend = vi.fn();
    renderWithProviders(<MessageComposer onSend={onSend} />);

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "@a", selectionStart: 2 } });

    await screen.findByText("Alice Johnson");
    await screen.findByText("Alex Roe");

    fireEvent.keyDown(textbox, { key: "ArrowDown" });
    fireEvent.keyDown(textbox, { key: "Enter" });

    expect(onSend).not.toHaveBeenCalled();
    // "Alex Roe" leads the list as the shorter answer to "@a", so the arrow moves past it.
    expect(textbox).toHaveValue("@Alice Johnson ");
  });

  it("offers channel members first and marks the rest as outside the channel", async () => {
    seedComposerWorkspaceStore();
    useUsersStore.getState().upsertUsers([
      createWorkspaceUser({
        uuid: "user-alice-johnson",
        displayName: "Alice Johnson",
        username: "alice",
        email: "alice@example.com",
      }),
      createWorkspaceUser({
        uuid: "user-alexandra-roe",
        displayName: "Alexandra Roe",
        username: "alexandra",
        email: "alexandra@example.com",
      }),
    ]);
    seedComposerStreamMembers(["user-alexandra-roe"]);

    renderWithProviders(
      <MessageComposer onSend={vi.fn()} mentionContext={{ streamUuid: COMPOSER_STREAM_UUID }} />,
    );

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "@al", selectionStart: 3 } });

    const options = await screen.findAllByRole("option");
    expect(options[0]).toHaveTextContent("Alexandra Roe");
    expect(options[0]).not.toHaveTextContent("not in channel");
    expect(options[1]).toHaveTextContent("Alice Johnson");
    expect(options[1]).toHaveTextContent("not in channel");
  });

  it("shows no-results popup when mention query has no matches", async () => {
    useUsersStore.getState().upsertUsers([
      createWorkspaceUser({
        uuid: "user-alice-johnson",
        displayName: "Alice Johnson",
        username: "alice",
        email: "alice@example.com",
      }),
    ]);

    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "@zzz", selectionStart: 4 } });

    expect(await screen.findByText("No results found")).toBeInTheDocument();
  });

  it("updates mention suggestions as the query changes", async () => {
    useUsersStore.getState().upsertUsers([
      createWorkspaceUser({
        uuid: "user-alice-johnson",
        displayName: "Alice Johnson",
        username: "alice",
        email: "alice@example.com",
      }),
      createWorkspaceUser({
        uuid: "user-alex-roe",
        displayName: "Alex Roe",
        username: "alex",
        email: "alex@example.com",
      }),
    ]);

    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "@a", selectionStart: 2 } });

    await screen.findByText("Alice Johnson");
    await screen.findByText("Alex Roe");

    fireEvent.change(textbox, { target: { value: "@ali", selectionStart: 4 } });

    await screen.findByText("Alice Johnson");
    await waitFor(() => {
      expect(screen.queryByText("Alex Roe")).not.toBeInTheDocument();
    });
    expect(useMentionSuggestStore.getState().query).toBe("ali");
  });

  it("renders a compact, scrollable mention dropdown", async () => {
    useUsersStore.getState().upsertUsers([
      createWorkspaceUser({
        uuid: "user-alice-johnson",
        displayName: "Alice Johnson",
        username: "alice",
        email: "alice@example.com",
      }),
    ]);

    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "@zzz", selectionStart: 4 } });

    const noResults = await screen.findByText("No results found");
    const dropdown = noResults.parentElement;
    expect(dropdown).not.toBeNull();
    expect(dropdown).toHaveClass("w-80");
    expect(dropdown).toHaveClass("max-h-48");
    expect(dropdown).toHaveClass("overflow-y-auto");
    expect(dropdown?.className).toContain("max-w-[calc(100vw-1rem)]");

    const editor = textbox.closest(".flex.min-h-10.min-w-0.flex-1.flex-col");
    expect(editor).not.toBeNull();
    expect(editor).toHaveClass("overflow-visible");
  });

  it("renders Workspace presence indicators in mention suggestions", async () => {
    const now = Math.floor(Date.now() / 1000);
    useUsersStore.getState().upsertUsers([
      createWorkspaceUser({
        uuid: "user-presence-active",
        displayName: "Presence Active",
        username: "presence-active",
        email: "active@example.com",
        status: "active",
        lastPingAt: new Date(now * 1000).toISOString(),
      }),
      createWorkspaceUser({
        uuid: "user-presence-idle",
        displayName: "Presence Idle",
        username: "presence-idle",
        email: "idle@example.com",
        status: "idle",
        lastPingAt: new Date(now * 1000).toISOString(),
      }),
      createWorkspaceUser({
        uuid: "user-presence-dnd",
        displayName: "Presence Dnd",
        username: "presence-dnd",
        email: "dnd@example.com",
        status: "do_not_disturb",
        lastPingAt: new Date(now * 1000).toISOString(),
      }),
      createWorkspaceUser({
        uuid: "user-presence-offline",
        displayName: "Presence Offline",
        username: "presence-offline",
        email: "offline@example.com",
        status: "offline",
        lastPingAt: new Date(now * 1000).toISOString(),
      }),
    ]);

    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "@presence", selectionStart: 9 } });

    await screen.findByText("Presence Active");
    expect(screen.getByText("Presence Idle")).toBeInTheDocument();
    expect(screen.getByText("Presence Dnd")).toBeInTheDocument();
    expect(screen.getByText("Presence Offline")).toBeInTheDocument();
    expect(screen.getByText("@presence-active")).toBeInTheDocument();

    expect(screen.getByRole("status", { name: /online/i })).toHaveAttribute(
      "data-presence",
      "active",
    );
    const awayIndicators = screen.getAllByRole("status", { name: /away/i });
    expect(awayIndicators).toHaveLength(2);
    awayIndicators.forEach((indicator) => {
      expect(indicator).toHaveAttribute("data-presence", "idle");
    });
    expect(screen.getByRole("status", { name: /offline/i })).toHaveAttribute(
      "data-presence",
      "offline",
    );
  });

  it("keeps legacy custom status emoji out of mention suggestions during cutover", async () => {
    useUsersStore.getState().upsertUser(
      createWorkspaceUser({
        uuid: "user-scam",
        displayName: "Scam User",
        username: "",
        email: "scam@example.com",
        statusEmoji: "scam",
        statusText: "",
      }),
    );

    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "@scam", selectionStart: 5 } });

    await screen.findByText("Scam User");
    expect(screen.queryByRole("img", { name: ":scam:" })).not.toBeInTheDocument();
    expect(screen.getByText("scam@example.com")).toBeInTheDocument();
    expect(screen.queryByText(":scam:")).not.toBeInTheDocument();
  });

  it("sends message on Enter when mention popup is open with no suggestions", async () => {
    useUsersStore.getState().upsertUsers([
      createWorkspaceUser({
        uuid: "user-alice-johnson",
        displayName: "Alice Johnson",
        username: "alice",
        email: "alice@example.com",
      }),
    ]);

    const onSend = vi.fn();
    renderWithProviders(<MessageComposer onSend={onSend} />);

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "@zzz", selectionStart: 4 } });
    await screen.findByText("No results found");

    fireEvent.keyDown(textbox, { key: "Enter" });

    await waitFor(() => {
      expect(onSend).toHaveBeenCalledWith("@zzz", "", undefined);
    });
    expect(useMentionSuggestStore.getState().visible).toBe(false);
  });

  it("does not wrap mention navigation at the list boundaries", async () => {
    useUsersStore.getState().upsertUsers([
      createWorkspaceUser({
        uuid: "user-alice-johnson",
        displayName: "Alice Johnson",
        username: "alice",
        email: "alice@example.com",
      }),
      createWorkspaceUser({
        uuid: "user-alex-roe",
        displayName: "Alex Roe",
        username: "alex",
        email: "alex@example.com",
      }),
    ]);

    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "@a", selectionStart: 2 } });

    await screen.findByText("Alice Johnson");
    await screen.findByText("Alex Roe");

    fireEvent.keyDown(textbox, { key: "ArrowDown" });
    fireEvent.keyDown(textbox, { key: "ArrowDown" });
    fireEvent.keyDown(textbox, { key: "Enter" });

    expect(textbox).toHaveValue("@Alice Johnson ");
  });
});

describe("MessageComposer mention membership", () => {
  const aliceUuid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const robinUuid = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const mentionContext = {
    streamUuid: COMPOSER_STREAM_UUID,
    conversationId: `topic:${COMPOSER_TOPIC_UUID}`,
    selfUserUuid: composerSession.userUuid,
    checkChannelMembership: true,
  };
  const listName = "Mentioned people outside this channel";
  const addAliceName = "Add Alice to channel";
  const makeAppliedResult = (binding: MessengerStreamBinding) => ({
    status: "applied" as const,
    ownerKey: COMPOSER_OWNER_KEY,
    streamUuid: COMPOSER_STREAM_UUID,
    bindings: [binding],
  });

  function seedMembershipDirectory(owner = false) {
    seedComposerWorkspaceStore();
    if (owner) {
      useMessengerStore.getState().upsertStream(COMPOSER_OWNER_KEY, {
        ...createComposerStream(),
        ownerUuid: composerSession.userUuid,
      });
    }
    useUsersStore.getState().startOwnerSync(COMPOSER_OWNER_KEY);
    useUsersStore
      .getState()
      .replaceUsers([
        createWorkspaceUser({ uuid: aliceUuid, username: "alice", displayName: "Alice" }),
        createWorkspaceUser({ uuid: robinUuid, username: "robin", displayName: "Robin" }),
      ]);
  }

  it("checks a picker insertion only after the list is complete and leaves sending available", async () => {
    seedMembershipDirectory();
    const onSend = vi.fn().mockResolvedValue(undefined);
    renderWithProviders(<MessageComposer mentionContext={mentionContext} onSend={onSend} />);

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "@ali", selectionStart: 4 } });
    await userEvent.click(await screen.findByRole("option", { name: /Alice/ }));
    expect(textbox).toHaveValue("@Alice ");
    expect(screen.queryByRole("list", { name: listName })).not.toBeInTheDocument();

    act(() => seedComposerStreamMembers([]));
    expect(screen.getByText("Alice is not in this channel.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: addAliceName })).not.toBeInTheDocument();

    fireEvent.change(textbox, { target: { value: "Nothing to add" } });
    expect(screen.queryByRole("list", { name: listName })).not.toBeInTheDocument();
    fireEvent.change(textbox, { target: { value: "    Hello **@Alice**." } });
    expect(screen.getByText("Alice is not in this channel.")).toBeInTheDocument();
    fireEvent.keyDown(textbox, { key: "Enter" });
    await waitFor(() => {
      expect(onSend).toHaveBeenCalledWith(
        `Hello **[Alice](urn:user:${aliceUuid})**.`,
        "",
        undefined,
      );
    });
  });

  it("dedupes UUIDs and removes a row when the live membership changes", () => {
    seedMembershipDirectory(true);
    seedComposerStreamMembers([]);
    const initialValue = `@Alice, [Other label](urn:user:${aliceUuid.toUpperCase()}) and @Robin`;
    renderWithProviders(
      <MessageComposer mentionContext={mentionContext} initialValue={initialValue} />,
    );
    const notice = screen.getByRole("list", { name: listName });
    expect(within(notice).getAllByRole("listitem")).toHaveLength(2);
    expect(within(notice).getByRole("button", { name: addAliceName })).toBeInTheDocument();

    act(() => {
      useMessengerStore
        .getState()
        .upsertStreamBindings(COMPOSER_OWNER_KEY, [createComposerStreamBinding(aliceUuid)]);
    });
    expect(within(notice).getAllByRole("listitem")).toHaveLength(1);
    expect(within(notice).getByText("Robin is not in this channel.")).toBeInTheDocument();
    expect(within(notice).queryByRole("button", { name: addAliceName })).not.toBeInTheDocument();
  });

  it("retries a failed add, rejects duplicate clicks, and restores input focus after applying the binding", async () => {
    seedMembershipDirectory(true);
    seedComposerStreamMembers([]);
    const attempt = Promise.withResolvers<Awaited<ReturnType<typeof chatCommands.addMembers>>>();
    const add = vi
      .spyOn(chatCommands, "addMembers")
      .mockRejectedValueOnce(new Error("Offline"))
      .mockReturnValueOnce(attempt.promise);

    try {
      renderWithProviders(
        <MessageComposer mentionContext={mentionContext} initialValue="@Alice" />,
      );
      fireEvent.click(screen.getByRole("button", { name: addAliceName }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't add Alice.");
      const retry = screen.getByRole("button", { name: "Retry adding Alice to channel" });
      act(() => retry.focus());
      fireEvent.click(retry);
      const pending = screen.getByRole("button", { name: addAliceName });
      expect(pending).toHaveAttribute("aria-busy", "true");
      fireEvent.click(pending);
      expect(add).toHaveBeenCalledTimes(2);
      expect(add).toHaveBeenLastCalledWith(
        expect.objectContaining({
          streamUuid: COMPOSER_STREAM_UUID,
          userUuids: [aliceUuid],
        }),
      );

      await act(async () => {
        const binding = createComposerStreamBinding(aliceUuid);
        useMessengerStore.getState().upsertStreamBindings(COMPOSER_OWNER_KEY, [binding]);
        attempt.resolve(makeAppliedResult(binding));
        await attempt.promise;
      });
      expect(screen.queryByRole("list", { name: listName })).not.toBeInTheDocument();
      expect(screen.getByRole("textbox")).toHaveFocus();
    } finally {
      add.mockRestore();
    }
  });

  it.each([false, true])(
    "keeps preview open and restores focus only when it stayed on Add (focus moved=%s)",
    async (focusMoved) => {
      seedMembershipDirectory(true);
      seedComposerStreamMembers([]);
      const user = userEvent.setup();
      const attempt = Promise.withResolvers<Awaited<ReturnType<typeof chatCommands.addMembers>>>();
      const add = vi.spyOn(chatCommands, "addMembers").mockReturnValueOnce(attempt.promise);

      try {
        renderWithProviders(
          <>
            <button type="button">Outside composer</button>
            <MessageComposer mentionContext={mentionContext} initialValue="@Alice" />
          </>,
        );
        openComposerPreview();
        const action = screen.getByRole("button", { name: addAliceName });
        const outside = screen.getByRole("button", { name: "Outside composer" });
        act(() => action.focus());
        await user.keyboard("{Enter}");
        expect(add).toHaveBeenCalledOnce();
        if (focusMoved) act(() => outside.focus());

        const binding = createComposerStreamBinding(aliceUuid);
        act(() => {
          // Chromium emits blur before detaching a focused node.
          if (!focusMoved) fireEvent.blur(action, { relatedTarget: null });
          useMessengerStore.getState().upsertStreamBindings(COMPOSER_OWNER_KEY, [binding]);
        });
        await act(async () => {
          attempt.resolve(makeAppliedResult(binding));
          await attempt.promise;
        });

        expect(screen.queryByRole("list", { name: listName })).not.toBeInTheDocument();
        expect(screen.getByRole("region", { name: "Preview" })).toBeInTheDocument();
        expect(focusMoved ? outside : screen.getByRole("button", { name: "Write" })).toHaveFocus();
      } finally {
        add.mockRestore();
      }
    },
  );

  it("shares a pending add across remounted topics without carrying the failure to another topic", async () => {
    seedMembershipDirectory(true);
    seedComposerStreamMembers([]);
    const attempt = Promise.withResolvers<Awaited<ReturnType<typeof chatCommands.addMembers>>>();
    const retry = Promise.withResolvers<Awaited<ReturnType<typeof chatCommands.addMembers>>>();
    const add = vi
      .spyOn(chatCommands, "addMembers")
      .mockReturnValueOnce(attempt.promise)
      .mockReturnValueOnce(retry.promise);
    const composerFor = (conversationId: string) => (
      <MessageComposer
        key={conversationId}
        mentionContext={{ ...mentionContext, conversationId }}
        initialValue="@Alice"
      />
    );

    try {
      const view = renderWithProviders(composerFor(mentionContext.conversationId));
      fireEvent.click(screen.getByRole("button", { name: addAliceName }));

      view.rerender(composerFor("another-topic"));
      const pending = screen.getByRole("button", { name: addAliceName });
      expect(pending).toHaveAttribute("aria-busy", "true");
      fireEvent.click(pending);
      expect(add).toHaveBeenCalledTimes(1);

      view.rerender(composerFor(mentionContext.conversationId));
      expect(screen.getByRole("button", { name: addAliceName })).toHaveAttribute(
        "aria-busy",
        "true",
      );
      view.rerender(composerFor("another-topic"));
      await act(async () => {
        attempt.reject(new Error("Offline"));
        await attempt.promise.catch(() => undefined);
      });
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: addAliceName })).toHaveAttribute(
        "aria-busy",
        "false",
      );

      view.rerender(composerFor(mentionContext.conversationId));
      fireEvent.click(screen.getByRole("button", { name: addAliceName }));
      expect(add).toHaveBeenCalledTimes(2);

      act(() => useWorkspaceAuthStore.getState().setSession(createSession("another-org")));
      expect(screen.queryByRole("list", { name: listName })).not.toBeInTheDocument();
      await act(async () => {
        retry.resolve({ status: "skipped", ownerKey: COMPOSER_OWNER_KEY, reason: "stale-owner" });
        await retry.promise;
      });
    } finally {
      add.mockRestore();
    }
  });

  it("uses canonical mentions for a plain edit, leaving silent, literal and unknown action targets alone", () => {
    seedMembershipDirectory(true);
    seedComposerStreamMembers([]);
    const unknownUuid = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const initialMarkdown = `    [Indent](urn:user:${robinUuid})\n\n@Robin [Pasted label](urn:user:${aliceUuid}) [Quiet](urn:user:${robinUuid} "silent") \\@Robin \`@Robin\` [Unknown](urn:user:${unknownUuid})`;
    renderWithProviders(
      <MessageComposer
        mentionContext={mentionContext}
        editSession={{ messageId: 1, initialMarkdown }}
      />,
    );
    const notice = screen.getByRole("list", { name: listName });
    expect(within(notice).getAllByRole("listitem")).toHaveLength(2);
    expect(within(notice).getByText("Alice is not in this channel.")).toBeInTheDocument();
    expect(within(notice).getByText("Unknown is not in this channel.")).toBeInTheDocument();
    expect(within(notice).getAllByRole("button")).toHaveLength(1);
    expect(within(notice).getByRole("button", { name: addAliceName })).toBeInTheDocument();
  });

  it("reads the live active answer and other answers but omits their quoted snapshots", () => {
    seedMembershipDirectory(true);
    seedComposerStreamMembers([]);
    const otherUuid = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const replyTab = {
      id: "live",
      answer: "@Alice",
      createdAt: TEST_USER_TIMESTAMP,
      messageUuid: "11111111-2222-4333-8444-555555555555",
      senderUuid: aliceUuid,
      senderName: "Sender",
      quotedContent: `@Alice [Alice](urn:user:${aliceUuid})`,
      selectedText: `@Alice [Alice](urn:user:${aliceUuid})`,
    };
    renderWithProviders(
      <MessageComposer
        mentionContext={mentionContext}
        initialValue="    @Robin"
        workspaceReplyActiveTabId={replyTab.id}
        workspaceReplyTabs={[
          replyTab,
          {
            ...replyTab,
            id: "another",
            messageUuid: "22222222-2222-4333-8444-555555555555",
            answer: `    [Other](urn:user:${otherUuid})`,
          },
        ]}
      />,
    );
    const notice = screen.getByRole("list", { name: listName });
    expect(within(notice).getAllByRole("listitem")).toHaveLength(2);
    expect(within(notice).getByText("Robin is not in this channel.")).toBeInTheDocument();
    expect(within(notice).getByText("Other is not in this channel.")).toBeInTheDocument();
  });
});

describe("MessageComposer formatting shortcuts", () => {
  it.each(["b", "и"])("applies bold wrapper on mod+b when the layout types %s", async (key) => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const textbox = screen.getByRole("textbox");
    if (!(textbox instanceof HTMLTextAreaElement)) {
      throw new Error("Expected textarea element");
    }
    fireEvent.change(textbox, { target: { value: "hello" } });
    textbox.setSelectionRange(0, 5);

    fireEvent.keyDown(textbox, { key, code: "KeyB", ctrlKey: true });

    await waitFor(() => {
      expect(textbox).toHaveValue("**hello**");
    });
  });

  it("applies strikethrough and code wrappers on mod+shift+x and mod+e", async () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const textbox = screen.getByRole("textbox");
    if (!(textbox instanceof HTMLTextAreaElement)) {
      throw new Error("Expected textarea element");
    }
    fireEvent.change(textbox, { target: { value: "sample" } });
    textbox.setSelectionRange(0, 6);
    fireEvent.keyDown(textbox, { key: "x", code: "KeyX", ctrlKey: true, shiftKey: true });

    await waitFor(() => {
      expect(textbox).toHaveValue("~~sample~~");
    });

    textbox.setSelectionRange(2, 8);
    fireEvent.keyDown(textbox, { key: "e", code: "KeyE", ctrlKey: true });

    await waitFor(() => {
      expect(textbox).toHaveValue("~~`sample`~~");
    });
  });

  it("wraps current selection with spoiler marker from toolbar", async () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const textbox = screen.getByRole("textbox");
    if (!(textbox instanceof HTMLTextAreaElement)) {
      throw new Error("Expected textarea element");
    }
    fireEvent.change(textbox, { target: { value: "secret text" } });
    textbox.setSelectionRange(0, 6);
    expandComposerToolbar();

    fireEvent.click(screen.getByRole("button", { name: "Spoiler" }));

    await waitFor(() => {
      expect(textbox).toHaveValue("||secret|| text");
    });
  });

  it("wraps selected text with quote prefix from toolbar", async () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const textbox = screen.getByRole("textbox");
    if (!(textbox instanceof HTMLTextAreaElement)) {
      throw new Error("Expected textarea element");
    }
    fireEvent.change(textbox, { target: { value: "line one\nline two" } });
    textbox.setSelectionRange(0, textbox.value.length);
    expandComposerToolbar();

    fireEvent.click(screen.getByRole("button", { name: "Quote" }));

    await waitFor(() => {
      expect(textbox).toHaveValue("> line one\n> line two");
    });
  });

  it("inserts a UTC time at the selection, previews locally and sends the same Markdown", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-13T13:02:00+03:00"));
    try {
      const onSend = vi.fn();
      renderWithProviders(<MessageComposer initialValue="Meet old date here" onSend={onSend} />);
      const textbox = screen.getByRole<HTMLTextAreaElement>("textbox");
      textbox.setSelectionRange(5, 13);
      expandComposerToolbar();
      fireEvent.click(screen.getByRole("button", { name: "Insert date and time" }));
      const dialog = screen.getByRole("dialog", { name: "Insert date and time" });
      const minutes = within(dialog).getByRole("spinbutton", { name: "Minutes" });
      fireEvent.change(minutes, { target: { value: "15" } });
      fireEvent.keyDown(minutes, { key: "Enter" });
      fireEvent.click(within(dialog).getByRole("button", { name: "Insert" }));
      const expected = "Meet urn:time:2026-10-13T10:15:00Z here";
      await waitFor(() => expect(textbox).toHaveValue(expected));
      await waitFor(() => expect(textbox).toHaveFocus());
      expect(textbox.selectionStart).toBe(expected.indexOf(" here"));
      fireEvent.click(screen.getByRole("button", { name: "Preview" }));
      const preview = screen.getByRole("region", { name: "Preview" });
      expect(preview.querySelector("time")).toHaveAttribute("datetime", "2026-10-13T10:15:00Z");
      fireEvent.click(screen.getByRole("button", { name: "Write a message..." }));
      await waitFor(() => expect(onSend).toHaveBeenCalled());
      expect(onSend.mock.calls[0]?.[0]).toBe(expected);
    } finally {
      vi.useRealTimers();
    }
  });

  it("cancels time insertion on Escape and returns focus without changing the draft", () => {
    renderWithProviders(<MessageComposer initialValue="Keep this draft" onSend={vi.fn()} />);
    expandComposerToolbar();
    const trigger = screen.getByRole("button", { name: "Insert date and time" });
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog", { name: "Insert date and time" })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(screen.getByRole("textbox")).toHaveValue("Keep this draft");
  });

  it("inserts markdown link template from toolbar", async () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const textbox = screen.getByRole("textbox");
    if (!(textbox instanceof HTMLTextAreaElement)) {
      throw new Error("Expected textarea element");
    }
    fireEvent.change(textbox, { target: { value: "release notes" } });
    textbox.setSelectionRange(0, textbox.value.length);
    expandComposerToolbar();

    fireEvent.click(screen.getByRole("button", { name: "Link" }));

    await waitFor(() => {
      expect(textbox).toHaveValue("[release notes](https://)");
    });
  });
});

describe("MessageComposer preview mode", () => {
  it("renders the parent-provided full outgoing body", () => {
    renderWithProviders(
      <MessageComposer
        onSend={vi.fn()}
        outgoingBodyOverride={"Reply from the first tab\n\nReply from the second tab"}
      />,
    );

    openComposerPreview();

    const preview = screen.getByRole("region", { name: "Preview" });
    expect(within(preview).getByText("Reply from the first tab")).toBeInTheDocument();
    expect(within(preview).getByText("Reply from the second tab")).toBeInTheDocument();
  });

  it("hides preview tab when unsupported", () => {
    renderWithProviders(
      <MessageComposer
        onSend={vi.fn()}
        capabilities={{
          preview: {
            mode: "unsupported",
            unsupportedText: "Preview is not connected.",
          },
        }}
      />,
    );

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "**Hello** world" } });
    expandComposerToolbar();

    expect(screen.queryByRole("button", { name: "Preview" })).not.toBeInTheDocument();
  });

  it("opens preview mode and keeps draft intact", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "**Hello** world" } });
    expandComposerToolbar();
    const previewButton = screen.getByRole("button", { name: "Preview" });
    expect(previewButton).toBeInTheDocument();
    fireEvent.click(previewButton);

    expect(screen.getByRole("region", { name: "Preview" })).toHaveClass("max-h-32");

    fireEvent.click(screen.getByRole("button", { name: "Write" }));
    expect(screen.getByRole("textbox")).toHaveValue("**Hello** world");
  });

  it("disables toolbar collapse in preview mode", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "**Hello** world" },
    });
    openComposerPreview();

    const collapseToolbarButton = screen.getByRole("button", {
      name: /hide formatting tools/i,
    });
    expect(collapseToolbarButton).toBeDisabled();
    expect(collapseToolbarButton).toHaveClass("disabled:opacity-40");
    fireEvent.click(collapseToolbarButton);

    expect(screen.getByTestId("composer-toolbar-row")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Preview" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Write" }));
    expect(collapseToolbarButton).not.toBeDisabled();
  });

  it("keeps preview mode available after switching back to write mode", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "**Hello** world" } });

    openComposerPreview();
    expect(screen.getByRole("region", { name: "Preview" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Write" }));
    expect(screen.getByRole("textbox")).toHaveValue("**Hello** world");

    openComposerPreview();
    expect(screen.getByRole("region", { name: "Preview" })).toBeInTheDocument();
  });

  it("returns to write mode after sending from preview mode", async () => {
    const onSend = vi.fn();
    renderWithProviders(<MessageComposer onSend={onSend} />);

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "**Hello** world" } });
    openComposerPreview();
    expect(screen.getByRole("region", { name: "Preview" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /write a message/i }));

    await waitFor(() => {
      expect(onSend).toHaveBeenCalledWith("**Hello** world", "", undefined);
      expect(screen.getByRole("textbox")).toHaveValue("");
    });
    expect(screen.queryByRole("region", { name: "Preview" })).not.toBeInTheDocument();
  });

  it("shows empty preview state for empty draft", async () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const textbox = screen.getByRole("textbox");
    fireEvent.focus(textbox);
    openComposerPreview();

    await waitFor(() => {
      expect(screen.getByText("Nothing to preview yet")).toBeInTheDocument();
    });
  });

  it("renders controlled ready markdown and keeps pending/error actions in preview", () => {
    const fileUuid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const onRemoveAttachment = vi.fn();
    const onRetryAttachment = vi.fn();
    renderWithProviders(
      <MessageComposer
        onSend={vi.fn()}
        attachments={[
          {
            localId: "ready-id",
            fileName: "report.pdf",
            sizeBytes: 3,
            contentType: "application/pdf",
            previewUrl: null,
            status: "ready",
            loadedBytes: 3,
            totalBytes: 3,
            error: null,
            retryable: false,
            previewMarkdown: `[report.pdf](urn:file:${fileUuid}?name=report.pdf&content_type=application%2Fpdf&size=3)`,
          },
          {
            localId: "queued-id",
            fileName: "waiting.txt",
            sizeBytes: 4,
            contentType: "text/plain",
            previewUrl: null,
            status: "queued",
            loadedBytes: 0,
            totalBytes: 4,
            error: null,
            retryable: false,
          },
          {
            localId: "error-id",
            fileName: "failed.txt",
            sizeBytes: 4,
            contentType: "text/plain",
            previewUrl: null,
            status: "error",
            loadedBytes: 0,
            totalBytes: 4,
            error: "Upload failed",
            retryable: true,
          },
        ]}
        attachmentsBlockSend
        onAddAttachments={vi.fn()}
        onRemoveAttachment={onRemoveAttachment}
        onRetryAttachment={onRetryAttachment}
      />,
    );

    openComposerPreview();

    const preview = screen.getByRole("region", { name: "Preview" });
    expect(preview.querySelectorAll(`[data-workspace-file-uuid="${fileUuid}"]`)).toHaveLength(1);
    expect(preview.querySelector('[role="listitem"] [title="report.pdf"]')).toBeNull();
    expect(within(preview).getByText("Waiting to upload")).toBeInTheDocument();
    expect(within(preview).getByText("Upload failed")).toBeInTheDocument();
    expect(within(preview).queryByRole("progressbar")).not.toBeInTheDocument();

    fireEvent.click(within(preview).getByRole("button", { name: "Remove report.pdf" }));
    fireEvent.click(within(preview).getByRole("button", { name: "Retry upload of failed.txt" }));
    fireEvent.click(within(preview).getByRole("button", { name: "Remove waiting.txt" }));
    expect(onRetryAttachment).toHaveBeenCalledWith("error-id");
    expect(onRemoveAttachment).toHaveBeenNthCalledWith(1, "ready-id");
    expect(onRemoveAttachment).toHaveBeenNthCalledWith(2, "queued-id");
  });

  it("does not duplicate a ready controlled image thumbnail in preview", () => {
    const fileUuid = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    renderWithProviders(
      <MessageComposer
        onSend={vi.fn()}
        attachments={[
          {
            localId: "ready-image",
            fileName: "screen.png",
            sizeBytes: 8,
            contentType: "image/png",
            previewUrl: "blob:local-screen",
            status: "ready",
            loadedBytes: 8,
            totalBytes: 8,
            error: null,
            retryable: false,
            previewMarkdown: `![screen.png](urn:image:${fileUuid}?name=screen.png&content_type=image%2Fpng&size=8)`,
          },
        ]}
        onAddAttachments={vi.fn()}
        onRemoveAttachment={vi.fn()}
      />,
    );

    expect(screen.getByRole("img", { name: "screen.png" })).toHaveAttribute(
      "src",
      "blob:local-screen",
    );
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Inline ![screen.png] image" },
    });
    const inlineBadge = screen.getByText("TX");
    expect(inlineBadge).toHaveClass("bg-accent", "text-on-accent", "rounded-full");
    expect(screen.queryByText("8 B · In text")).not.toBeInTheDocument();
    openComposerPreview();

    const preview = screen.getByRole("region", { name: "Preview" });
    expect(preview.querySelectorAll(`[data-workspace-file-uuid="${fileUuid}"]`)).toHaveLength(1);
    expect(preview.querySelector('[src="blob:local-screen"]')).toBeNull();
    expect(within(preview).getByRole("button", { name: "Remove screen.png" })).toBeInTheDocument();
  });

  it("renders Workspace preview with mentions during edit session", () => {
    const userUuid = "11111111-1111-4111-8111-111111111111";

    renderWithProviders(
      <MessageComposer
        onSend={vi.fn()}
        onSubmitEdit={vi.fn().mockResolvedValue(undefined)}
        editSession={{
          messageId: 7,
          initialMarkdown: [
            `Hello [Alice Reed](urn:user:${userUuid})`,
            "",
            "> quoted line",
            "",
            "```ts",
            "const editPreview = true;",
            "```",
          ].join("\n"),
        }}
        resolveMention={(displayText) =>
          displayText === "Alice Reed"
            ? {
                userUuid,
                displayText: "Alice Reed",
              }
            : null
        }
      />,
    );

    openComposerPreview();

    const preview = screen.getByRole("region", { name: "Preview" });
    expect(within(preview).getByText("@Alice Reed")).toBeInTheDocument();
    expect(preview.querySelector("blockquote.workspace-message-quote")).not.toBeNull();
    expect(preview.querySelector('code[class*="language-ts"]')).not.toBeNull();
  });

  it("loads Workspace image URN previews during edit preview", async () => {
    const fileUuid = "22222222-2222-4222-8222-222222222222";
    const createObjectURLMock = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:composer-edit-workspace-preview");
    const revokeObjectURLMock = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const onLoadWorkspaceFilePreview = vi.fn().mockResolvedValue(
      new Blob(["image-bytes"], {
        type: "image/png",
      }),
    );

    try {
      const { unmount } = renderWithProviders(
        <MessageComposer
          onSend={vi.fn()}
          onSubmitEdit={vi.fn().mockResolvedValue(undefined)}
          editSession={{
            messageId: 7,
            initialMarkdown: `![screen.png](urn:image:${fileUuid}?name=screen.png&content_type=image%2Fpng)`,
          }}
          onLoadWorkspaceFilePreview={onLoadWorkspaceFilePreview}
        />,
      );

      openComposerPreview();

      expect(onLoadWorkspaceFilePreview).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "media",
          fileUuid,
          name: "screen.png",
          contentType: "image/png",
          mediaKind: "image",
        }),
        expect.any(AbortSignal),
      );
      await waitFor(() => {
        expect(createObjectURLMock).toHaveBeenCalledTimes(1);
      });

      const preview = screen.getByRole("region", { name: "Preview" });
      const image = preview.querySelector<HTMLImageElement>(
        "img[data-workspace-file-preview='true']",
      );
      expect(image).not.toBeNull();
      expect(image).toHaveAttribute("src", "blob:composer-edit-workspace-preview");
      expect(preview.innerHTML).not.toContain(`urn:image:${fileUuid}`);

      unmount();
      expect(revokeObjectURLMock).toHaveBeenCalledWith("blob:composer-edit-workspace-preview");
    } finally {
      createObjectURLMock.mockRestore();
      revokeObjectURLMock.mockRestore();
    }
  });

  it("renders attached local image files in preview mode with a blob URL", async () => {
    const createObjectURLMock = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:composer-preview-image");
    const revokeObjectURLMock = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    try {
      const { container } = renderWithProviders(<MessageComposer onSend={vi.fn()} />);
      const input = container.querySelector('input[type="file"]');
      if (!(input instanceof HTMLInputElement)) {
        throw new Error("Expected hidden file input");
      }

      const imageFile = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "preview.png", {
        type: "image/png",
      });
      fireEvent.change(input, { target: { files: [imageFile] } });
      openComposerPreview();

      const preview = screen.getByRole("region", { name: "Preview" });
      const thumbnail = await within(preview).findByRole("img", { name: "preview.png" });
      expect(thumbnail).toHaveAttribute("src", "blob:composer-preview-image");
      expect(within(preview).queryByText("preview.png")).not.toBeInTheDocument();
      expect(within(preview).queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
      expect(screen.queryByText("Nothing to preview yet")).not.toBeInTheDocument();
      expect(createObjectURLMock).toHaveBeenCalledTimes(1);
      expect(createObjectURLMock).toHaveBeenCalledWith(imageFile);
    } finally {
      createObjectURLMock.mockRestore();
      revokeObjectURLMock.mockRestore();
    }
  });

  it("renders attached non-image files as preview plaques", () => {
    const { container } = renderWithProviders(<MessageComposer onSend={vi.fn()} />);
    const input = container.querySelector('input[type="file"]');
    if (!(input instanceof HTMLInputElement)) {
      throw new Error("Expected hidden file input");
    }

    const file = new File([new Uint8Array(2048)], "brief.final.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(input, { target: { files: [file] } });
    openComposerPreview();

    const preview = screen.getByRole("region", { name: "Preview" });
    expect(within(preview).getByText("brief.final.pdf")).toBeInTheDocument();
    expect(within(preview).getByText("PDF")).toBeInTheDocument();
    expect(within(preview).getByText("2 KB")).toBeInTheDocument();
  });

  it("revokes attached image preview blob URLs when preview unmounts", async () => {
    const createObjectURLMock = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:composer-preview-unmount");
    const revokeObjectURLMock = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    try {
      const { container, unmount } = renderWithProviders(<MessageComposer onSend={vi.fn()} />);
      const input = container.querySelector('input[type="file"]');
      if (!(input instanceof HTMLInputElement)) {
        throw new Error("Expected hidden file input");
      }

      const imageFile = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "remove.png", {
        type: "image/png",
      });
      fireEvent.change(input, { target: { files: [imageFile] } });
      openComposerPreview();

      const preview = screen.getByRole("region", { name: "Preview" });
      await within(preview).findByRole("img", { name: "remove.png" });
      expect(within(preview).queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
      unmount();

      await waitFor(() => {
        expect(revokeObjectURLMock).toHaveBeenCalledWith("blob:composer-preview-unmount");
      });
    } finally {
      createObjectURLMock.mockRestore();
      revokeObjectURLMock.mockRestore();
    }
  });
});

describe("MessageComposer mode tabs", () => {
  it("keeps toolbar expansion across composer instances", () => {
    const firstComposer = renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /show formatting tools/i }));
    expect(screen.getByTestId("composer-toolbar-row")).toBeInTheDocument();

    firstComposer.unmount();
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    expect(screen.getByTestId("composer-toolbar-row")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /hide formatting tools/i })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("moves formatting tools from the compact footer to the bottom toolbar", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    expect(screen.queryByRole("toolbar", { name: /message composer/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /show formatting tools/i }));

    const toolbarRow = screen.getByTestId("composer-toolbar-row");
    expect(toolbarRow).toHaveClass("h-8", "overflow-x-auto", "scrollbar-none");
    expect(toolbarRow).not.toHaveClass("px-3", "pb-2");
    expect(toolbarRow.firstElementChild).toHaveClass("gap-2", "pl-2");
    expect(toolbarRow.firstElementChild).not.toHaveClass("pl-3", "pl-5");
    expect(screen.getByRole("toolbar", { name: /message composer/i })).toBeInTheDocument();
    const collapseToolbarButton = screen.getByRole("button", {
      name: /hide formatting tools/i,
    });
    expect(collapseToolbarButton).toHaveAttribute("aria-expanded", "true");
    expect(
      collapseToolbarButton.querySelector('[data-composer-icon="bottom-panel-open"]'),
    ).not.toBeNull();
  });

  it("places compact controls and the textarea in one row", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const compactRow = screen.getByTestId("composer-compact-input-row");
    const compactControls = screen.getByTestId("composer-compact-controls");
    const trailingControls = screen.getByTestId("composer-compact-trailing-controls");
    const textbox = screen.getByRole("textbox");
    const attachButton = screen.getByRole("button", { name: /attach file/i });
    const emojiButton = screen.getByRole("button", { name: /emoji/i });
    const toolbarToggle = screen.getByRole("button", { name: /show formatting tools/i });

    expect(screen.queryByTestId("composer-toolbar-row")).not.toBeInTheDocument();
    expect(compactRow).toContainElement(compactControls);
    expect(compactRow).toContainElement(trailingControls);
    expect(compactRow).toContainElement(textbox);
    expect(compactControls).toContainElement(toolbarToggle);
    expect(compactControls).not.toContainElement(attachButton);
    expect(trailingControls).toContainElement(attachButton);
    expect(trailingControls.lastElementChild).toBe(emojiButton);
    expect(
      attachButton.compareDocumentPosition(emojiButton) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(compactRow.lastElementChild).toBe(trailingControls);
    expect(compactRow).toHaveClass("items-end", "pl-2", "pr-2");
    expect(compactRow).not.toHaveClass("py-1");
    expect(compactControls).toHaveClass("self-end", "mb-1");
    expect(compactControls).not.toHaveClass("flex-col");
    expect(compactControls).not.toHaveClass("w-8");
    expect(compactControls.parentElement).toHaveClass("gap-2");
    expect(compactControls.parentElement).not.toHaveClass("gap-3");
    expect(trailingControls).toHaveClass("self-end", "mb-1", "gap-0");
    expect(trailingControls).not.toHaveClass("gap-1", "gap-2");
    expect(
      toolbarToggle.querySelector('[data-composer-icon="bottom-panel-close"]'),
    ).toHaveAttribute("width", "21.333");
    expect(attachButton.querySelector('[data-composer-icon="attach"]')).toHaveAttribute(
      "width",
      "14",
    );
    expect(emojiButton.querySelector('[data-composer-icon="emoji"]')).toHaveAttribute(
      "width",
      "24",
    );
    expect(textbox.parentElement).toHaveClass("self-stretch");
    expect(textbox).toHaveClass("px-0", "py-2");
  });

  it("keeps the compact action rail aligned with a tall textarea", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const textbox = screen.getByRole("textbox");
    Object.defineProperty(textbox, "scrollHeight", {
      configurable: true,
      value: 120,
    });
    fireEvent.change(textbox, {
      target: { value: "Line 1\nLine 2\nLine 3\nLine 4", selectionStart: 27 },
    });

    expect(textbox.style.height).toBe("120px");
    expect(screen.getByTestId("composer-compact-input-row")).toHaveClass("items-end");
    expect(screen.getByTestId("composer-compact-controls")).toHaveClass(
      "self-end",
      "flex-col",
      "w-8",
      "gap-1",
      "mb-1",
    );
    expect(screen.getByTestId("composer-compact-rail-actions")).toHaveClass("flex-col", "gap-1");
    expect(screen.queryByTestId("composer-compact-trailing-controls")).not.toBeInTheDocument();
    expect(textbox.parentElement).toHaveClass("self-stretch", "items-start");
    expect(screen.getByTestId("composer-compact-controls").parentElement).toHaveClass("gap-3");
  });

  it("keeps the same textarea when the formatting toolbar opens and closes", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const textbox = screen.getByRole("textbox");
    textbox.focus();
    fireEvent.change(textbox, { target: { value: "Draft stays in place" } });

    fireEvent.click(screen.getByRole("button", { name: /show formatting tools/i }));
    expect(screen.getByRole("textbox")).toBe(textbox);

    fireEvent.click(screen.getByRole("button", { name: /hide formatting tools/i }));
    expect(screen.getByRole("textbox")).toBe(textbox);
    expect(textbox).toHaveValue("Draft stays in place");
  });

  it("keeps the empty textarea vertically aligned when formatting tools open", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const textbox = screen.getByRole("textbox");
    expect(textbox).toHaveClass("py-2");

    fireEvent.click(screen.getByRole("button", { name: /show formatting tools/i }));

    expect(screen.getByRole("textbox")).toBe(textbox);
    expect(textbox.parentElement).toHaveClass("flex", "items-center");
    expect(textbox).toHaveClass("px-5", "py-2");
    expect(textbox).not.toHaveClass("py-4");
  });

  it("keeps the eye icon highlighted while preview mode is active", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);
    focusComposerInput();

    const previewButton = screen.getByRole("button", { name: "Preview" });
    const previewIcon = previewButton.querySelector("svg");

    expect(previewIcon).not.toBeNull();
    expect(previewIcon).toHaveAttribute("width", "25.834");
    expect(previewIcon).toHaveAttribute("height", "17.333");
    expect(previewButton).toHaveClass("text-composer-icon");

    fireEvent.click(previewButton);

    const writeButton = screen.getByRole("button", { name: "Write" });
    const activePreviewIcon = writeButton.querySelector('[data-composer-icon="visibility"]');
    expect(activePreviewIcon).not.toBeNull();
    expect(activePreviewIcon).toHaveAttribute("width", "25.834");
    expect(activePreviewIcon).toHaveAttribute("height", "17.333");
    expect(writeButton).toHaveClass("text-icon-active");
  });

  it("keeps the expand/collapse toggle on the same leading inset", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const compactRow = screen.getByTestId("composer-compact-input-row");
    expect(compactRow).toHaveClass("pl-2");
    expect(compactRow).not.toHaveClass("pl-3", "pl-5");

    fireEvent.click(screen.getByRole("button", { name: /show formatting tools/i }));

    const toolbarInner = screen.getByTestId("composer-toolbar-row").firstElementChild;
    expect(toolbarInner).toHaveClass("pl-2");
    expect(toolbarInner).not.toHaveClass("pl-3", "pl-5");
  });

  it("keeps compact bottom spacing in the expanded toolbar", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);
    focusComposerInput();

    const modeTabsRow = screen.getByTestId("composer-toolbar-row");

    expect(modeTabsRow).not.toBeNull();
    expect(modeTabsRow).toHaveClass("h-8");
    expect(modeTabsRow).not.toHaveClass("pb-2");
    expect(modeTabsRow.parentElement).toHaveClass("mt-1", "mr-[52px]");
    expect(modeTabsRow.parentElement).not.toHaveClass("mt-2", "mr-[60px]");
  });
});

describe("MessageComposer drag behavior", () => {
  it("ignores non-file dragover to avoid resetting text selection", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);
    const composer = screen.getByRole("form", { name: /message composer/i });

    fireEvent.dragOver(composer, {
      dataTransfer: { types: ["text/plain"] },
    });

    expect(composer.className).not.toContain("ring-2");
  });
});

describe("MessageComposer file attachments", () => {
  it("attaches selected files from file input and sends them", async () => {
    const onSend = vi.fn();
    const { container } = renderWithProviders(<MessageComposer onSend={onSend} />);
    const input = container.querySelector('input[type="file"]');
    if (!(input instanceof HTMLInputElement)) {
      throw new Error("Expected hidden file input");
    }
    const file = new File(["hello"], "spec.txt", { type: "text/plain" });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByText("spec.txt")).toBeInTheDocument();
    });

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "message with file" } });
    fireEvent.keyDown(textbox, { key: "Enter" });

    await waitFor(() => {
      expect(onSend).toHaveBeenCalledWith("message with file", "", [file]);
    });
  });

  it("attaches selected files when picker dispatches input event", async () => {
    const onSend = vi.fn();
    const { container } = renderWithProviders(<MessageComposer onSend={onSend} />);
    const input = container.querySelector('input[type="file"]');
    if (!(input instanceof HTMLInputElement)) {
      throw new Error("Expected hidden file input");
    }
    const file = new File(["hello"], "from-input-event.txt", { type: "text/plain" });
    fireEvent.input(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByText("from-input-event.txt")).toBeInTheDocument();
    });

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "message with input event file" } });
    fireEvent.keyDown(textbox, { key: "Enter" });

    await waitFor(() => {
      expect(onSend).toHaveBeenCalledWith("message with input event file", "", [file]);
    });
  });

  it("deduplicates paired input/change events from a single picker selection", async () => {
    const onSend = vi.fn();
    const { container } = renderWithProviders(<MessageComposer onSend={onSend} />);
    const input = container.querySelector('input[type="file"]');
    if (!(input instanceof HTMLInputElement)) {
      throw new Error("Expected hidden file input");
    }

    const file = new File(["same"], "single-selection.txt", { type: "text/plain" });
    fireEvent.input(input, { target: { files: [file] } });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getAllByText("single-selection.txt")).toHaveLength(1);
    });

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "message with single picker selection" } });
    fireEvent.keyDown(textbox, { key: "Enter" });

    await waitFor(() => {
      expect(onSend).toHaveBeenCalledWith("message with single picker selection", "", [file]);
    });
  });

  it("allows selecting the same file in separate selections and sends both attachments", async () => {
    const onSend = vi.fn();
    const { container } = renderWithProviders(<MessageComposer onSend={onSend} />);
    const input = container.querySelector('input[type="file"]');
    if (!(input instanceof HTMLInputElement)) {
      throw new Error("Expected hidden file input");
    }

    const file = new File(["dup"], "duplicate.txt", { type: "text/plain" });
    fireEvent.change(input, { target: { files: [file] } });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getAllByText("duplicate.txt")).toHaveLength(2);
    });

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "message with duplicate files" } });
    fireEvent.keyDown(textbox, { key: "Enter" });

    await waitFor(() => {
      expect(onSend).toHaveBeenCalledWith("message with duplicate files", "", [file, file]);
    });
  });

  it("attaches dropped files and includes them in send payload", async () => {
    const onSend = vi.fn();
    renderWithProviders(<MessageComposer onSend={onSend} />);

    const composer = screen.getByRole("form", { name: /message composer/i });
    const file = new File(["drop"], "dropped.png", { type: "image/png" });
    fireEvent.drop(composer, { dataTransfer: { types: ["Files"], files: [file] } });

    expect(screen.getByText("dropped.png")).toBeInTheDocument();

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "message from drop" } });
    fireEvent.keyDown(textbox, { key: "Enter" });

    await waitFor(() => {
      expect(onSend).toHaveBeenCalledWith("message from drop", "", [file]);
    });
  });

  it("shows extension and size metadata for non-image attachments", async () => {
    const { container } = renderWithProviders(<MessageComposer onSend={vi.fn()} />);
    const input = container.querySelector('input[type="file"]');
    if (!(input instanceof HTMLInputElement)) {
      throw new Error("Expected hidden file input");
    }

    const pdfFile = new File([new Uint8Array(2048)], "report.final.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(input, { target: { files: [pdfFile] } });

    await waitFor(() => {
      expect(screen.getByText("report.final.pdf")).toBeInTheDocument();
    });
    expect(screen.getByText("PDF")).toBeInTheDocument();
    expect(screen.getByText("2 KB")).toBeInTheDocument();
  });

  it("uses cancel-upload action for attached files during upload progress", async () => {
    const onCancelUpload = vi.fn();
    const { container } = renderWithProviders(
      <MessageComposer
        onSend={vi.fn()}
        uploadProgress={{ completed: 0, total: 1, activeFileName: "uploading.txt" }}
        onCancelUpload={onCancelUpload}
      />,
    );
    const input = container.querySelector('input[type="file"]');
    if (!(input instanceof HTMLInputElement)) {
      throw new Error("Expected hidden file input");
    }

    const file = new File(["payload"], "uploading.txt", { type: "text/plain" });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByTitle("uploading.txt")).toBeInTheDocument();
    });

    const cancelButton = screen.getByRole("button", { name: /cancel upload/i });
    fireEvent.click(cancelButton);

    expect(onCancelUpload).toHaveBeenCalledTimes(1);
    expect(screen.getByTitle("uploading.txt")).toBeInTheDocument();
  });

  it("renders image preview thumbnail for attached image files", async () => {
    const createObjectURLMock = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test-image");
    const revokeObjectURLMock = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    try {
      const { container, unmount } = renderWithProviders(<MessageComposer onSend={vi.fn()} />);
      const input = container.querySelector('input[type="file"]');
      if (!(input instanceof HTMLInputElement)) {
        throw new Error("Expected hidden file input");
      }

      const imageFile = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "preview.png", {
        type: "image/png",
      });
      fireEvent.change(input, { target: { files: [imageFile] } });

      const thumbnail = await screen.findByRole("img", { name: "preview.png" });
      expect(thumbnail).toHaveAttribute("src", "blob:test-image");
      expect(screen.getByText("preview.png")).toBeInTheDocument();
      expect(createObjectURLMock).toHaveBeenCalledWith(imageFile);

      unmount();
      expect(revokeObjectURLMock).toHaveBeenCalledWith("blob:test-image");
    } finally {
      createObjectURLMock.mockRestore();
      revokeObjectURLMock.mockRestore();
    }
  });

  it("renders image preview thumbnail when pasting clipboard image with empty File.type", async () => {
    const createObjectURLMock = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:test-paste-image");
    const revokeObjectURLMock = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    try {
      renderWithProviders(<MessageComposer onSend={vi.fn()} />);
      const textbox = screen.getByRole("textbox");
      const imageFile = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "image.png", {
        type: "",
      });

      fireEvent.paste(textbox, {
        clipboardData: {
          items: [
            {
              kind: "file",
              type: "image/png",
              getAsFile: () => imageFile,
            },
          ],
        },
      });

      const generatedName = /^pasted-image-\d{8}-\d{6}\.png$/;
      const thumbnail = await screen.findByRole("img", { name: generatedName });
      expect(thumbnail).toHaveAttribute("src", "blob:test-paste-image");
      expect(createObjectURLMock).toHaveBeenCalledWith(
        expect.objectContaining({ name: expect.stringMatching(generatedName), type: "image/png" }),
      );
    } finally {
      createObjectURLMock.mockRestore();
      revokeObjectURLMock.mockRestore();
    }
  });

  it("preserves meaningful names when pasting non-image files", async () => {
    const onSend = vi.fn();
    renderWithProviders(<MessageComposer onSend={onSend} />);
    const textbox = screen.getByRole("textbox");
    const file = new File(["document"], "requirements.pdf", { type: "application/pdf" });

    fireEvent.paste(textbox, {
      clipboardData: {
        items: [
          {
            kind: "file",
            type: "application/pdf",
            getAsFile: () => file,
          },
        ],
      },
    });

    expect(await screen.findByText("requirements.pdf")).toBeInTheDocument();
    fireEvent.change(textbox, { target: { value: "pasted document" } });
    fireEvent.keyDown(textbox, { key: "Enter" });

    await waitFor(() => {
      expect(onSend).toHaveBeenCalledWith("pasted document", "", [file]);
    });
  });
});

describe("MessageComposer controlled attachments", () => {
  const readyAttachment = {
    localId: "attachment-ready",
    fileName: "ready.pdf",
    sizeBytes: 5,
    contentType: "application/pdf",
    previewUrl: null,
    status: "ready" as const,
    loadedBytes: 5,
    totalBytes: 5,
    error: null,
    retryable: false,
  };
  const readyInlineImage = {
    ...readyAttachment,
    localId: "ready-image",
    fileName: "screen.png",
    contentType: "image/png",
    previewUrl: "blob:workspace-image",
    previewMarkdown:
      "![screen.png](urn:image:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb?name=screen.png&content_type=image%2Fpng&size=5)",
  };

  it("renders a ready controlled image with its persistent local thumbnail", () => {
    const onRemoveAttachment = vi.fn();
    renderWithProviders(
      <MessageComposer
        onSend={vi.fn()}
        attachments={[
          {
            ...readyAttachment,
            localId: "ready-image",
            fileName: "screen.png",
            contentType: "image/png",
            previewUrl: "blob:workspace-image",
          },
        ]}
        onAddAttachments={vi.fn()}
        onRemoveAttachment={onRemoveAttachment}
      />,
    );

    expect(screen.getByRole("img", { name: "screen.png" })).toHaveAttribute(
      "src",
      "blob:workspace-image",
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove screen.png" }));
    expect(onRemoveAttachment).toHaveBeenCalledWith("ready-image");
  });

  it("drags a readable image token and serializes it at its text position on send", async () => {
    const onSend = vi.fn();
    const onValueChange = vi.fn();
    renderWithProviders(
      <MessageComposer
        onSend={onSend}
        onValueChange={onValueChange}
        attachments={[readyInlineImage]}
        onAddAttachments={vi.fn()}
      />,
    );

    const dragSource = screen.getByTitle("Drag into message");
    expect(dragSource).toHaveAttribute("draggable", "true");
    expect(dragSource.parentElement).toHaveClass("pt-2");
    expect(dragSource.parentElement).not.toHaveClass("pb-0.5");
    const setData = vi.fn();
    const setDragImage = vi.fn();
    vi.spyOn(dragSource, "getBoundingClientRect").mockReturnValue({
      bottom: 100,
      height: 60,
      left: 20,
      right: 220,
      top: 40,
      width: 200,
      x: 20,
      y: 40,
      toJSON: () => ({}),
    });
    fireEvent.dragStart(dragSource, {
      clientY: 55,
      dataTransfer: { effectAllowed: "none", setData, setDragImage },
    });
    expect(setData).toHaveBeenCalledWith("text/plain", "![screen.png]");
    expect(setData).toHaveBeenCalledWith("application/x-workspace-inline-image", "ready-image");
    expect(setDragImage).toHaveBeenCalledOnce();
    const [dragPreview, pointerOffsetX, pointerOffsetY] = setDragImage.mock.calls[0] ?? [];
    if (!(dragPreview instanceof HTMLDivElement)) {
      throw new Error("Expected an HTML drag preview");
    }
    expect(dragPreview).toHaveAttribute("data-composer-inline-image-drag-preview");
    expect(dragPreview).toHaveStyle({ height: "60px" });
    const dragThumbnail = dragPreview.firstElementChild;
    if (!(dragThumbnail instanceof HTMLDivElement)) {
      throw new Error("Expected the current thumbnail inside the drag preview");
    }
    expect(dragThumbnail).toHaveClass(...dragSource.className.split(" "));
    const previewWidth = Number.parseFloat(dragPreview.style.width);
    const thumbnailWidth = Number.parseFloat(dragThumbnail.style.width);
    const transparentGap = Number.parseFloat(dragPreview.style.paddingLeft);
    expect(transparentGap).toBeGreaterThan(0);
    expect(previewWidth - thumbnailWidth).toBe(transparentGap);
    expect(pointerOffsetX).toBe(0);
    expect(pointerOffsetY).toBe(30);
    expect(document.body).toContainElement(dragPreview);
    fireEvent.dragEnd(dragSource);
    expect(document.body).not.toContainElement(dragPreview);

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "Before ![screen.png] after" } });
    expect(onValueChange).toHaveBeenCalledWith("Before  after");
    const inlineCard = screen.getByTitle("In text");
    expect(inlineCard).toHaveAttribute("draggable", "false");
    expect(inlineCard.parentElement).toHaveClass("pt-2", "pb-1.5");
    expect(inlineCard).toHaveClass("[&>span]:ring-accent/60");
    expect(within(inlineCard).getByText("TX")).toHaveClass(
      "bg-accent",
      "text-on-accent",
      "rounded-full",
    );
    expect(screen.queryByText("5 B · In text")).not.toBeInTheDocument();

    fireEvent.keyDown(textbox, { key: "Enter" });
    await waitFor(() => {
      expect(onSend).toHaveBeenCalledWith(
        `Before ${readyInlineImage.previewMarkdown} after`,
        "",
        undefined,
      );
    });
  });

  it("shows the inline image insertion caret at the current drag position", () => {
    renderWithProviders(
      <MessageComposer
        onSend={vi.fn()}
        initialValue={"Before after"}
        attachments={[readyInlineImage]}
        onAddAttachments={vi.fn()}
      />,
    );

    const textbox = screen.getByRole("textbox");
    if (!(textbox instanceof HTMLTextAreaElement)) {
      throw new Error("Expected textarea element");
    }
    vi.spyOn(textbox, "getBoundingClientRect").mockReturnValue({
      bottom: 130,
      height: 80,
      left: 100,
      right: 400,
      top: 50,
      width: 300,
      x: 100,
      y: 50,
      toJSON: () => ({}),
    });
    Object.defineProperties(textbox, {
      clientHeight: { configurable: true, value: 80 },
      clientWidth: { configurable: true, value: 300 },
    });

    const originalCaretPositionFromPoint = document.caretPositionFromPoint;
    document.caretPositionFromPoint = vi.fn(() => {
      const mirror = document.querySelector<HTMLElement>("[data-composer-drop-caret-mirror]");
      const offsetNode = mirror?.firstChild;
      if (offsetNode == null) return null;
      return {
        offset: 7,
        offsetNode,
        getClientRect: () => new DOMRect(174, 58, 0, 20),
      };
    });

    try {
      fireEvent.dragOver(textbox, {
        clientX: 174,
        clientY: 68,
        dataTransfer: { types: ["application/x-workspace-inline-image"] },
      });

      const caret = document.querySelector<HTMLElement>("[data-composer-drop-caret]");
      expect(caret).not.toBeNull();
      expect(caret).toHaveStyle({ height: "20px", left: "174px", top: "58px" });

      fireEvent.dragLeave(textbox);
      expect(document.querySelector("[data-composer-drop-caret]")).toBeNull();

      fireEvent.dragOver(textbox, {
        clientX: 174,
        clientY: 68,
        dataTransfer: { types: ["Files"] },
      });
      expect(document.querySelector("[data-composer-drop-caret]")).toBeNull();
    } finally {
      document.caretPositionFromPoint = originalCaretPositionFromPoint;
    }
  });

  it("offers an accessible inline remove control and keeps the attachment draggable after removing its token", async () => {
    const onRemoveAttachment = vi.fn();
    renderWithProviders(
      <MessageComposer
        onSend={vi.fn()}
        attachments={[readyInlineImage]}
        onAddAttachments={vi.fn()}
        onRemoveAttachment={onRemoveAttachment}
      />,
    );

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "Before ![screen.png] after" } });
    const inlineCard = screen.getByTitle("In text");
    const badge = within(inlineCard).getByText("TX");
    const removeFromText = within(badge).getByRole("button", {
      name: "Remove image from text",
    });
    expect(removeFromText).toHaveAttribute("title", "Remove image from text");
    expect(badge).toHaveClass(
      "transition-[min-width]",
      "duration-150",
      "ease-out",
      "-bottom-1",
      "-right-1",
      "min-w-0",
      "group-hover/inline-image:min-w-12",
      "group-focus-within/inline-image:min-w-12",
    );
    expect(badge).not.toHaveClass("-top-1", "-left-1");
    expect(removeFromText).toHaveClass("inline-flex", "w-0", "max-w-0", "pointer-events-none");
    const user = userEvent.setup();
    let tabCount = 0;
    while (document.activeElement !== removeFromText && tabCount < 40) {
      await user.tab();
      tabCount += 1;
    }
    expect(document.activeElement).toBe(removeFromText);
    expect(removeFromText).toHaveClass(
      "group-focus-within/inline-image:w-4",
      "group-focus-within/inline-image:max-w-4",
      "group-focus-within/inline-image:pointer-events-auto",
    );

    fireEvent.click(removeFromText);

    expect(textbox).toHaveValue("Before  after");
    expect(screen.queryByText("TX")).not.toBeInTheDocument();
    expect(screen.getByRole("img", { name: "screen.png" })).toBeInTheDocument();
    expect(onRemoveAttachment).not.toHaveBeenCalled();
    expect(inlineCard).toHaveAttribute("draggable", "true");
  });

  it("removes every occurrence when removing an inline image from text", () => {
    renderWithProviders(
      <MessageComposer
        onSend={vi.fn()}
        attachments={[readyInlineImage]}
        onAddAttachments={vi.fn()}
      />,
    );
    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "![screen.png] one ![screen.png] two" } });
    fireEvent.click(
      within(screen.getByText("TX")).getByRole("button", { name: "Remove image from text" }),
    );
    expect(textbox).toHaveValue(" one  two");
    expect(screen.getByRole("img", { name: "screen.png" })).toBeInTheDocument();
  });

  it("removes the readable image token together with its attachment", () => {
    const onRemoveAttachment = vi.fn();
    renderWithProviders(
      <MessageComposer
        onSend={vi.fn()}
        attachments={[readyInlineImage]}
        onAddAttachments={vi.fn()}
        onRemoveAttachment={onRemoveAttachment}
      />,
    );

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "Before ![screen.png] after" } });
    fireEvent.click(screen.getByRole("button", { name: "Remove screen.png" }));

    expect(textbox).toHaveValue("Before  after");
    expect(onRemoveAttachment).toHaveBeenCalledWith("ready-image");
  });

  it("hands picker, drop, and clipboard files to the controlled owner immediately", async () => {
    const onAddAttachments = vi.fn();
    const { container } = renderWithProviders(
      <MessageComposer onSend={vi.fn()} attachments={[]} onAddAttachments={onAddAttachments} />,
    );
    const input = container.querySelector('input[type="file"]');
    if (!(input instanceof HTMLInputElement)) throw new Error("Expected hidden file input");

    const pickedFile = new File(["picked"], "picked.png", { type: "image/png" });
    fireEvent.change(input, { target: { files: [pickedFile] } });

    const droppedFile = new File(["dropped"], "dropped.png", { type: "image/png" });
    fireEvent.drop(screen.getByRole("form", { name: /message composer/i }), {
      dataTransfer: { types: ["Files"], files: [droppedFile] },
    });

    const pastedFile = new File(["pasted"], "", { type: "" });
    fireEvent.paste(screen.getByRole("textbox"), {
      clipboardData: {
        items: [
          {
            kind: "file",
            type: "image/png",
            getAsFile: () => pastedFile,
          },
        ],
      },
    });

    await waitFor(() => expect(onAddAttachments).toHaveBeenCalledTimes(3));
    expect(onAddAttachments).toHaveBeenNthCalledWith(1, [pickedFile]);
    expect(onAddAttachments).toHaveBeenNthCalledWith(2, [droppedFile]);
    const clipboardFiles = onAddAttachments.mock.calls[2]?.[0] as readonly File[] | undefined;
    expect(clipboardFiles).toHaveLength(1);
    expect(clipboardFiles?.[0]?.name).toMatch(/^pasted-image-\d{8}-\d{6}\.png$/);
    expect(clipboardFiles?.[0]?.type).toBe("image/png");
  });

  it("blocks button and Enter while an attachment is pending without locking text or removal", () => {
    const onSend = vi.fn();
    const onRemoveAttachment = vi.fn();
    renderWithProviders(
      <MessageComposer
        onSend={onSend}
        attachments={[
          {
            ...readyAttachment,
            localId: "attachment-uploading",
            fileName: "uploading.pdf",
            status: "uploading",
            loadedBytes: 2,
          },
        ]}
        attachmentsBlockSend
        onAddAttachments={vi.fn()}
        onRemoveAttachment={onRemoveAttachment}
      />,
    );

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "text remains editable" } });
    expect(textbox).toHaveValue("text remains editable");
    expect(screen.getByRole("button", { name: "Write a message..." })).toBeDisabled();

    fireEvent.keyDown(textbox, { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Cancel upload of uploading.pdf" }));
    expect(onRemoveAttachment).toHaveBeenCalledWith("attachment-uploading");
  });

  it("blocks button and Enter with sendDisabled while keeping text editable", () => {
    const onSend = vi.fn();
    renderWithProviders(<MessageComposer onSend={onSend} sendDisabled />);

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "reply answer in progress" } });
    expect(textbox).toHaveValue("reply answer in progress");
    expect(screen.getByRole("button", { name: "Write a message..." })).toBeDisabled();

    fireEvent.keyDown(textbox, { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
    expect(textbox).toHaveValue("reply answer in progress");
  });

  it("allows sending a ready attachment without text", async () => {
    const onSend = vi.fn();
    renderWithProviders(
      <MessageComposer
        onSend={onSend}
        attachments={[readyAttachment]}
        attachmentsBlockSend={false}
        onAddAttachments={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Write a message..." }));

    await waitFor(() => expect(onSend).toHaveBeenCalledWith("", "", undefined));
  });
});

describe("MessageComposer upload progress", () => {
  it("renders upload progress inside the active attachment card", async () => {
    const { container } = renderWithProviders(
      <MessageComposer
        onSend={vi.fn()}
        uploadProgress={{ completed: 1, total: 3, activeFileName: "report.pdf" }}
      />,
    );
    const input = container.querySelector('input[type="file"]');
    if (!(input instanceof HTMLInputElement)) {
      throw new Error("Expected hidden file input");
    }

    fireEvent.change(input, {
      target: {
        files: [new File(["report"], "report.pdf", { type: "application/pdf" })],
      },
    });

    const progress = await screen.findByRole("progressbar", {
      name: "Uploading report.pdf: 33%",
    });
    expect(progress).toHaveAttribute("aria-valuenow", "33");
    expect(progress).toHaveAttribute("aria-valuemax", "100");
    expect(screen.queryByText("Uploading files 1/3")).not.toBeInTheDocument();
  });
});

describe("MessageComposer edit-last shortcut", () => {
  it("applies changed bindings immediately and keeps the empty-input condition", () => {
    const onEditLastMessage = vi.fn();
    const view = (overrides: HotkeyOverrides, enabled = true) => (
      <HotkeysProvider
        overrides={overrides}
        enabled={enabled}
        onOverridesChange={() => true}
        onEnabledChange={() => true}
      >
        <MessageComposer onSend={vi.fn()} onEditLastMessage={onEditLastMessage} />
      </HotkeysProvider>
    );
    const { rerender } = renderWithProviders(view({}));
    const textbox = screen.getByRole("textbox");
    fireEvent.keyDown(textbox, { key: "ArrowUp" });
    expect(onEditLastMessage).toHaveBeenCalledTimes(1);
    const overrides = { "composer.editLastMessage": "Alt+U" } as const;
    rerender(view(overrides));
    fireEvent.keyDown(textbox, { key: "ArrowUp" });
    expect(onEditLastMessage).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(textbox, { key: "u", code: "KeyU", altKey: true });
    expect(onEditLastMessage).toHaveBeenCalledTimes(2);
    fireEvent.change(textbox, { target: { value: "draft" } });
    fireEvent.keyDown(textbox, { key: "u", code: "KeyU", altKey: true });
    expect(onEditLastMessage).toHaveBeenCalledTimes(2);
    fireEvent.change(textbox, { target: { value: "" } });
    rerender(view(overrides, false));
    fireEvent.keyDown(textbox, { key: "u", code: "KeyU", altKey: true });
    expect(onEditLastMessage).toHaveBeenCalledTimes(2);
  });

  it("calls edit callback on ArrowUp when input is empty", () => {
    const onEditLastMessage = vi.fn();
    renderWithProviders(<MessageComposer onSend={vi.fn()} onEditLastMessage={onEditLastMessage} />);

    const textbox = screen.getByRole("textbox");
    fireEvent.keyDown(textbox, { key: "ArrowUp" });

    expect(onEditLastMessage).toHaveBeenCalledTimes(1);
  });

  it("calls edit callback on ArrowUp when input contains only whitespace", () => {
    const onEditLastMessage = vi.fn();
    renderWithProviders(<MessageComposer onSend={vi.fn()} onEditLastMessage={onEditLastMessage} />);

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: " \n\t " } });
    fireEvent.keyDown(textbox, { key: "ArrowUp" });

    expect(onEditLastMessage).toHaveBeenCalledTimes(1);
  });

  it("does not call edit callback on ArrowUp when input has text", () => {
    const onEditLastMessage = vi.fn();
    renderWithProviders(<MessageComposer onSend={vi.fn()} onEditLastMessage={onEditLastMessage} />);

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "draft" } });
    fireEvent.keyDown(textbox, { key: "ArrowUp" });

    expect(onEditLastMessage).not.toHaveBeenCalled();
  });

  it("does not call edit callback on Shift+ArrowUp", () => {
    const onEditLastMessage = vi.fn();
    renderWithProviders(<MessageComposer onSend={vi.fn()} onEditLastMessage={onEditLastMessage} />);

    const textbox = screen.getByRole("textbox");
    fireEvent.keyDown(textbox, { key: "ArrowUp", shiftKey: true });

    expect(onEditLastMessage).not.toHaveBeenCalled();
  });
});

describe("MessageComposer reply quote", () => {
  const sampleReplyQuote = {
    id: "55555555-5555-4555-8555-555555555555",
    content: "Original message",
    sender_full_name: "Alice",
  };

  it("focuses the textarea when replyQuote is set", () => {
    const { rerender } = renderWithProviders(<MessageComposer onSend={vi.fn()} />);
    const textbox = screen.getByRole("textbox");
    expect(textbox).not.toHaveFocus();

    rerender(<MessageComposer onSend={vi.fn()} replyQuote={sampleReplyQuote} />);

    expect(textbox).toHaveFocus();
  });

  it("does not steal focus when replyQuote id is unchanged", () => {
    const { rerender } = renderWithProviders(
      <MessageComposer onSend={vi.fn()} replyQuote={sampleReplyQuote} />,
    );
    const textbox = screen.getByRole("textbox");
    textbox.blur();
    expect(textbox).not.toHaveFocus();

    rerender(<MessageComposer onSend={vi.fn()} replyQuote={sampleReplyQuote} />);

    expect(textbox).not.toHaveFocus();
  });

  it("renders leading reply content inside the regular composer card", () => {
    renderWithProviders(
      <MessageComposer
        onSend={vi.fn()}
        leadingContent={<div data-testid="workspace-reply-tabs">Reply tabs</div>}
      />,
    );

    const composer = screen.getByRole("form", { name: /message composer/i });
    expect(composer).toContainElement(screen.getByTestId("workspace-reply-tabs"));
  });

  it("keeps the clear-reply control on the tabs row when multi-reply tabs are present", () => {
    const onClearReply = vi.fn();
    renderWithProviders(
      <MessageComposer
        onSend={vi.fn()}
        replyQuote={sampleReplyQuote}
        onClearReply={onClearReply}
        leadingContent={<div data-testid="workspace-reply-tabs">Reply tabs</div>}
      />,
    );

    const replyTabs = screen.getByTestId("workspace-reply-tabs");
    const clearReply = screen.getByRole("button", { name: /^cancel$/i });
    const replyQuoteLabel = screen.getByText("Reply: Alice");

    expect(
      clearReply.compareDocumentPosition(replyQuoteLabel) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(replyTabs.compareDocumentPosition(clearReply) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );

    // Tabs scroll in their own flex slot; the global dismiss stays a sibling (shrink-0).
    const tabsSlot = replyTabs.parentElement;
    const tabsRow = tabsSlot?.parentElement;
    expect(tabsSlot).not.toBeNull();
    expect(tabsRow).not.toBeNull();
    expect(tabsSlot?.className).toMatch(/min-w-0/);
    expect(tabsSlot?.className).toMatch(/flex-1/);
    expect(tabsRow).toContainElement(clearReply);
    expect(clearReply.className).toMatch(/shrink-0/);
    expect(tabsSlot).not.toContainElement(clearReply);

    fireEvent.click(clearReply);
    expect(onClearReply).toHaveBeenCalledTimes(1);
  });

  it("keeps the clear-reply control on the quote row for a single reply", () => {
    const onClearReply = vi.fn();
    renderWithProviders(
      <MessageComposer
        onSend={vi.fn()}
        replyQuote={sampleReplyQuote}
        onClearReply={onClearReply}
      />,
    );

    const clearReply = screen.getByRole("button", { name: /^cancel$/i });
    const replyQuoteLabel = screen.getByText("Reply: Alice");
    const quoteRow = replyQuoteLabel.closest("div.flex");
    expect(quoteRow).toContainElement(clearReply);

    fireEvent.click(clearReply);
    expect(onClearReply).toHaveBeenCalledTimes(1);
  });
});

describe("MessageComposer focus key", () => {
  it("focuses once for each keyboard navigation request", () => {
    const { rerender } = renderWithProviders(
      <MessageComposer onSend={vi.fn()} navigationFocusKey="navigation-a" />,
    );
    const textbox = screen.getByRole("textbox");
    expect(textbox).toHaveFocus();
    textbox.blur();
    rerender(<MessageComposer onSend={vi.fn()} navigationFocusKey="navigation-a" />);
    expect(textbox).not.toHaveFocus();
    rerender(<MessageComposer onSend={vi.fn()} navigationFocusKey="navigation-b" />);
    expect(textbox).toHaveFocus();
  });

  it("focuses the textarea when focusKey changes without reacting to draft updates", () => {
    const { rerender } = renderWithProviders(
      <MessageComposer onSend={vi.fn()} focusKey="reply-a" initialValue="answer A" />,
    );
    const textbox = screen.getByRole("textbox");
    textbox.blur();
    expect(textbox).not.toHaveFocus();

    rerender(<MessageComposer onSend={vi.fn()} focusKey="reply-a" initialValue="answer B" />);
    expect(textbox).not.toHaveFocus();

    rerender(<MessageComposer onSend={vi.fn()} focusKey="reply-b" initialValue="answer B" />);
    expect(textbox).toHaveFocus();
  });

  it("keeps the legacy composer path unchanged when focusKey is omitted", () => {
    const { rerender } = renderWithProviders(
      <MessageComposer onSend={vi.fn()} initialValue="answer A" />,
    );
    const textbox = screen.getByRole("textbox");
    textbox.blur();

    rerender(<MessageComposer onSend={vi.fn()} initialValue="answer B" />);

    expect(textbox).not.toHaveFocus();
  });
});

describe("MessageComposer draft session", () => {
  it("keeps attached files when the draft session changes to a reply tab", async () => {
    const onSend = vi.fn();
    const { container, rerender } = renderWithProviders(
      <MessageComposer
        onSend={onSend}
        draftSessionKey="workspace-chat:text"
        initialValue="draft before reply"
      />,
    );
    const input = container.querySelector('input[type="file"]');
    if (!(input instanceof HTMLInputElement)) {
      throw new Error("Expected hidden file input");
    }
    const file = new File(["attachment"], "reply-attachment.txt", { type: "text/plain" });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByText("reply-attachment.txt")).toBeInTheDocument();
    });

    rerender(
      <MessageComposer
        onSend={onSend}
        draftSessionKey="workspace-chat:reply:tab-a"
        initialValue="draft before reply"
      />,
    );

    expect(screen.getByRole("textbox")).toHaveValue("draft before reply");
    expect(screen.getByText("reply-attachment.txt")).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    await waitFor(() => {
      expect(onSend).toHaveBeenCalledWith("draft before reply", "", [file]);
    });
  });

  it("applies the initial value when the draft session changes", () => {
    const { rerender } = renderWithProviders(
      <MessageComposer
        onSend={vi.fn()}
        draftSessionKey="chat-a"
        initialValue="saved draft for chat A"
      />,
    );
    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "new text in chat A" } });

    rerender(
      <MessageComposer
        onSend={vi.fn()}
        draftSessionKey="chat-b"
        initialValue="saved draft for chat B"
      />,
    );

    expect(textbox).toHaveValue("saved draft for chat B");
  });

  it("sends input entered as the hydrated draft becomes available", async () => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    function Chat({ hydrated }: { readonly hydrated: boolean }) {
      // Type after the new session commits, before passive effects run.
      useLayoutEffect(() => {
        if (hydrated) {
          fireEvent.change(screen.getByRole("textbox"), { target: { value: "First draft" } });
        }
      }, [hydrated]);
      return (
        <MessageComposer
          onSend={onSend}
          draftSessionKey={hydrated ? "chat:hydrated:text" : "chat:initial:text"}
          initialValue=""
        />
      );
    }

    const { rerender } = renderWithProviders(<Chat hydrated={false} />);
    rerender(<Chat hydrated />);

    expect(screen.getByRole("textbox")).toHaveValue("First draft");
    fireEvent.click(screen.getByRole("button", { name: /write a message/i }));
    await waitFor(() =>
      expect(onSend).toHaveBeenCalledExactlyOnceWith("First draft", "", undefined),
    );
  });

  it("does not overwrite local input when initialValue arrives late in the same draft session", () => {
    const { rerender } = renderWithProviders(
      <MessageComposer onSend={vi.fn()} draftSessionKey="chat-a" initialValue="" />,
    );
    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "local input" } });

    rerender(
      <MessageComposer
        onSend={vi.fn()}
        draftSessionKey="chat-a"
        initialValue="late persisted draft"
      />,
    );

    expect(textbox).toHaveValue("local input");
  });

  it("keeps the legacy initialValue reset behavior when draftSessionKey is omitted", () => {
    const { rerender } = renderWithProviders(
      <MessageComposer onSend={vi.fn()} initialValue="initial draft" />,
    );
    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "local input" } });

    rerender(<MessageComposer onSend={vi.fn()} initialValue="updated draft" />);

    expect(textbox).toHaveValue("updated draft");
  });
});

describe("MessageComposer edit session", () => {
  it("shows controlled attachments during editing and blocks save while they upload", () => {
    const onSubmitEdit = vi.fn().mockResolvedValue(undefined);
    const attachment = {
      localId: "pending-draft-attachment",
      fileName: "draft-upload.pdf",
      sizeBytes: 10,
      contentType: "application/pdf",
      previewUrl: null,
      status: "uploading" as const,
      loadedBytes: 4,
      totalBytes: 10,
      error: null,
      retryable: false,
    };
    const baseProps = {
      onSend: vi.fn(),
      initialValue: "draft before edit",
      attachments: [attachment],
      attachmentsBlockSend: true,
      onAddAttachments: vi.fn(),
      onRemoveAttachment: vi.fn(),
      onSubmitEdit,
    };
    const { rerender } = renderWithProviders(<MessageComposer {...baseProps} />);

    expect(screen.getByText("draft-upload.pdf")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Write a message..." })).toBeDisabled();

    rerender(
      <MessageComposer
        {...baseProps}
        editSession={{ messageId: 42, initialMarkdown: "message to edit" }}
      />,
    );

    expect(screen.getByText("draft-upload.pdf")).toBeInTheDocument();
    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "edited body" } });
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.keyDown(textbox, { key: "Enter" });
    expect(onSubmitEdit).not.toHaveBeenCalled();

    rerender(<MessageComposer {...baseProps} />);
    expect(screen.getByText("draft-upload.pdf")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Write a message..." })).toBeDisabled();
  });

  it("submits edited content and restores previous draft after session closes", async () => {
    const onSubmitEdit = vi.fn().mockResolvedValue(undefined);
    const onValueChange = vi.fn();
    const onCancelEdit = vi.fn();
    const { rerender } = renderWithProviders(
      <MessageComposer
        onSend={vi.fn()}
        initialValue="draft before edit"
        onValueChange={onValueChange}
        onSubmitEdit={onSubmitEdit}
        onCancelEdit={onCancelEdit}
      />,
    );

    const textbox = screen.getByRole("textbox");
    expect(textbox).toHaveValue("draft before edit");

    rerender(
      <MessageComposer
        onSend={vi.fn()}
        initialValue="draft before edit"
        onValueChange={onValueChange}
        onSubmitEdit={onSubmitEdit}
        onCancelEdit={onCancelEdit}
        editSession={{ messageId: 42, initialMarkdown: "message to edit" }}
      />,
    );

    expect(textbox).toHaveValue("message to edit");
    fireEvent.change(textbox, { target: { value: "edited message body" } });
    fireEvent.keyDown(textbox, { key: "Enter" });

    await waitFor(() => {
      expect(onSubmitEdit).toHaveBeenCalledWith(42, "edited message body");
    });
    expect(onValueChange).not.toHaveBeenCalled();

    rerender(
      <MessageComposer
        onSend={vi.fn()}
        initialValue="draft before edit"
        onValueChange={onValueChange}
        onSubmitEdit={onSubmitEdit}
        onCancelEdit={onCancelEdit}
      />,
    );

    expect(textbox).toHaveValue("draft before edit");
  });

  it("serializes a readable inline image token when saving an edit", async () => {
    const onSubmitEdit = vi.fn().mockResolvedValue(undefined);
    const canonicalImage = "![screen.png](urn:image:edit-image)";
    renderWithProviders(
      <MessageComposer
        onSend={vi.fn()}
        onSubmitEdit={onSubmitEdit}
        editSession={{ messageId: 42, initialMarkdown: "Before image" }}
        attachments={[
          {
            localId: "edit-image",
            fileName: "screen.png",
            sizeBytes: 5,
            contentType: "image/png",
            previewUrl: "blob:edit-image",
            status: "ready",
            loadedBytes: 5,
            totalBytes: 5,
            error: null,
            retryable: false,
            previewMarkdown: canonicalImage,
          },
        ]}
        onAddAttachments={vi.fn()}
      />,
    );

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "Before ![screen.png] after" } });
    fireEvent.keyDown(textbox, { key: "Enter" });

    await waitFor(() => {
      expect(onSubmitEdit).toHaveBeenCalledWith(42, `Before ${canonicalImage} after`);
    });
  });

  it("submits an edit only once while the save request is pending", async () => {
    let resolveSubmit: () => void = () => undefined;
    const pendingSubmit = new Promise<void>((resolve) => {
      resolveSubmit = resolve;
    });
    const onSubmitEdit = vi.fn(() => pendingSubmit);
    renderWithProviders(
      <MessageComposer
        onSend={vi.fn()}
        onSubmitEdit={onSubmitEdit}
        editSession={{ messageId: 42, initialMarkdown: "message to edit" }}
      />,
    );
    const save = screen.getByRole("button", { name: "Save" });

    fireEvent.click(save);
    fireEvent.click(save);

    expect(onSubmitEdit).toHaveBeenCalledTimes(1);
    expect(save).toBeDisabled();
    resolveSubmit();
    await waitFor(() => expect(save).not.toBeDisabled());
  });

  it("cancels edit session on Escape and restores previous draft", () => {
    const onCancelEdit = vi.fn();
    const { rerender } = renderWithProviders(
      <MessageComposer onSend={vi.fn()} initialValue="draft text" onCancelEdit={onCancelEdit} />,
    );

    const textbox = screen.getByRole("textbox");
    rerender(
      <MessageComposer
        onSend={vi.fn()}
        initialValue="draft text"
        onCancelEdit={onCancelEdit}
        editSession={{ messageId: 7, initialMarkdown: "server markdown" }}
      />,
    );

    expect(textbox).toHaveValue("server markdown");
    fireEvent.keyDown(textbox, { key: "Escape" });
    expect(onCancelEdit).toHaveBeenCalledTimes(1);

    rerender(
      <MessageComposer onSend={vi.fn()} initialValue="draft text" onCancelEdit={onCancelEdit} />,
    );
    expect(textbox).toHaveValue("draft text");
  });

  it("restores original draft after switching edit target within one edit flow", () => {
    const onCancelEdit = vi.fn();
    const { rerender } = renderWithProviders(
      <MessageComposer onSend={vi.fn()} initialValue="draft text" onCancelEdit={onCancelEdit} />,
    );

    const textbox = screen.getByRole("textbox");
    expect(textbox).toHaveValue("draft text");

    rerender(
      <MessageComposer
        onSend={vi.fn()}
        initialValue="draft text"
        onCancelEdit={onCancelEdit}
        editSession={{ messageId: 7, initialMarkdown: "message A" }}
      />,
    );
    expect(textbox).toHaveValue("message A");

    fireEvent.change(textbox, { target: { value: "edited message A" } });

    rerender(
      <MessageComposer
        onSend={vi.fn()}
        initialValue="draft text"
        onCancelEdit={onCancelEdit}
        editSession={{ messageId: 8, initialMarkdown: "message B" }}
      />,
    );
    expect(textbox).toHaveValue("message B");

    fireEvent.keyDown(textbox, { key: "Escape" });
    expect(onCancelEdit).toHaveBeenCalledTimes(1);

    rerender(
      <MessageComposer onSend={vi.fn()} initialValue="draft text" onCancelEdit={onCancelEdit} />,
    );
    expect(textbox).toHaveValue("draft text");
  });

  it("restores the current draft session after edit mode ignores a late initial value", () => {
    const { rerender } = renderWithProviders(
      <MessageComposer
        onSend={vi.fn()}
        draftSessionKey="chat-a"
        initialValue="draft before edit"
      />,
    );
    const textbox = screen.getByRole("textbox");

    rerender(
      <MessageComposer
        onSend={vi.fn()}
        draftSessionKey="chat-a"
        initialValue="late persisted draft"
        editSession={{ messageId: 7, initialMarkdown: "message to edit" }}
      />,
    );
    expect(textbox).toHaveValue("message to edit");

    rerender(
      <MessageComposer
        onSend={vi.fn()}
        draftSessionKey="chat-a"
        initialValue="late persisted draft"
      />,
    );

    expect(textbox).toHaveValue("draft before edit");
  });

  it("edits a restored Workspace reply through the active tab body", async () => {
    const onSubmitEdit = vi.fn().mockResolvedValue(undefined);
    const onValueChange = vi.fn();
    const replyQuote = {
      id: "reply-a",
      content: "quoted message",
      sender_full_name: "Alice",
    };
    const { rerender } = renderWithProviders(
      <MessageComposer
        onSend={vi.fn()}
        onSubmitEdit={onSubmitEdit}
        onValueChange={onValueChange}
        replyQuote={replyQuote}
        outgoingBodyOverride="full restored body A"
        editSession={{
          messageId: 42,
          initialMarkdown: "answer A",
          preserveWorkspaceReplyContext: true,
          sessionKey: "reply-a",
        }}
      />,
    );

    const textbox = screen.getByRole("textbox");
    expect(textbox).toHaveValue("answer A");
    expect(screen.getByText("Reply: Alice")).toBeInTheDocument();

    fireEvent.change(textbox, { target: { value: "changed answer A" } });
    expect(onValueChange).toHaveBeenLastCalledWith("changed answer A");
    fireEvent.keyDown(textbox, { key: "Enter" });
    await waitFor(() => {
      expect(onSubmitEdit).toHaveBeenCalledWith(42, "full restored body A");
    });

    rerender(
      <MessageComposer
        onSend={vi.fn()}
        onSubmitEdit={onSubmitEdit}
        onValueChange={onValueChange}
        replyQuote={replyQuote}
        outgoingBodyOverride="full restored body B"
        editSession={{
          messageId: 42,
          initialMarkdown: "answer B",
          preserveWorkspaceReplyContext: true,
          sessionKey: "reply-b",
        }}
      />,
    );

    expect(textbox).toHaveValue("answer B");
  });

  it("places the edit notice above restored reply tabs and quote", () => {
    const replyQuote = {
      id: "reply-a",
      content: "quoted message",
      sender_full_name: "Alice",
    };
    renderWithProviders(
      <MessageComposer
        onSend={vi.fn()}
        joinedTop
        replyQuote={replyQuote}
        leadingContent={<div data-testid="reply-tabs">Reply tabs</div>}
        outgoingBodyOverride="full restored body"
        editSession={{
          messageId: 42,
          initialMarkdown: "answer",
          preserveWorkspaceReplyContext: true,
          sessionKey: "reply-a",
        }}
      />,
    );

    const editNotice = screen.getByText("Edit message");
    const replyTabs = screen.getByTestId("reply-tabs");
    const replyQuoteLabel = screen.getByText("Reply: Alice");
    expect(editNotice.parentElement).toHaveClass(
      "rounded-none",
      "border-b",
      "border-border-subtle",
      "bg-composer-outer",
      "py-1.5",
    );
    expect(editNotice.parentElement).not.toHaveClass("py-2.5");
    expect(editNotice.parentElement).not.toHaveClass("text-notice-base");
    expect(editNotice.parentElement?.querySelector("[data-notice-marker]")).toBeNull();
    expect(editNotice.compareDocumentPosition(replyTabs) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(
      replyTabs.compareDocumentPosition(replyQuoteLabel) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });
});

describe("MessageComposer send shortcuts", () => {
  it("renders icon-only send button while preserving accessible name", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const sendButton = screen.getByRole("button", { name: /write a message/i });
    const sendIcon = sendButton.querySelector("svg");
    expect(sendButton).toBeInTheDocument();
    expect(sendButton).not.toHaveTextContent(/write a message/i);
    expect(sendButton).toHaveClass("text-on-accent");
    expect(sendIcon).not.toBeNull();
    expect(sendIcon).toHaveClass("text-on-accent");
    expect(sendIcon).toHaveAttribute("data-composer-icon", "send");
    expect(sendIcon).toHaveAttribute("width", "24");
    expect(sendIcon).toHaveAttribute("height", "20");
  });

  it("uses a compact bottom-aligned send button and input shell", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const textbox = screen.getByRole("textbox");
    const paddedShell = textbox.closest(".p-2");
    const sendButton = screen.getByRole("button", { name: /write a message/i });
    const inputAndSendRow = sendButton.parentElement;
    const inputShell = inputAndSendRow?.firstElementChild;

    expect(paddedShell).not.toBeNull();
    expect(inputAndSendRow).toHaveClass("items-end");
    expect(inputShell).toHaveClass("min-h-10", "self-end");
    expect(sendButton).toHaveClass("h-10");
    expect(sendButton).toHaveClass("w-10");
    expect(sendButton).toHaveClass("self-end");
    expect(sendButton).toHaveClass("rounded-xl");
  });

  it("sends message on Enter", async () => {
    const onSend = vi.fn();
    renderWithProviders(<MessageComposer onSend={onSend} />);

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "hello" } });
    fireEvent.keyDown(textbox, { key: "Enter" });

    await waitFor(() => {
      expect(onSend).toHaveBeenCalledWith("hello", "", undefined);
    });
  });

  it("does not send message on Shift+Enter", () => {
    const onSend = vi.fn();
    renderWithProviders(<MessageComposer onSend={onSend} />);

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: "hello" } });
    fireEvent.keyDown(textbox, { key: "Enter", shiftKey: true });

    expect(onSend).not.toHaveBeenCalled();
  });

  it("continues bulleted list on Shift+Enter", () => {
    const onSend = vi.fn();
    renderWithProviders(<MessageComposer onSend={onSend} />);

    const textbox = screen.getByRole("textbox");
    if (!(textbox instanceof HTMLTextAreaElement)) {
      throw new Error("Expected textarea element");
    }

    fireEvent.change(textbox, { target: { value: "- item" } });
    textbox.setSelectionRange(textbox.value.length, textbox.value.length);
    fireEvent.keyDown(textbox, { key: "Enter", shiftKey: true });

    expect(onSend).not.toHaveBeenCalled();
    expect(textbox).toHaveValue("- item\n- ");
  });

  it("continues numbered list on Shift+Enter", () => {
    const onSend = vi.fn();
    renderWithProviders(<MessageComposer onSend={onSend} />);

    const textbox = screen.getByRole("textbox");
    if (!(textbox instanceof HTMLTextAreaElement)) {
      throw new Error("Expected textarea element");
    }

    fireEvent.change(textbox, { target: { value: "1. item" } });
    textbox.setSelectionRange(textbox.value.length, textbox.value.length);
    fireEvent.keyDown(textbox, { key: "Enter", shiftKey: true });

    expect(onSend).not.toHaveBeenCalled();
    expect(textbox).toHaveValue("1. item\n2. ");
  });

  it("exits list continuation on empty bullet marker line", () => {
    const onSend = vi.fn();
    renderWithProviders(<MessageComposer onSend={onSend} />);

    const textbox = screen.getByRole("textbox");
    if (!(textbox instanceof HTMLTextAreaElement)) {
      throw new Error("Expected textarea element");
    }

    fireEvent.change(textbox, { target: { value: "- " } });
    textbox.setSelectionRange(textbox.value.length, textbox.value.length);
    fireEvent.keyDown(textbox, { key: "Enter", shiftKey: true });

    expect(onSend).not.toHaveBeenCalled();
    expect(textbox).toHaveValue("");
  });
});

describe("MessageComposer emoji shortcode suggestions", () => {
  it("opens on a standalone colon and selects a filtered emoji with the keyboard", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    renderWithProviders(<MessageComposer onSend={onSend} />);

    const textbox = screen.getByRole("textbox");
    await user.type(textbox, "Привет :");
    expect(screen.getByRole("option", { name: ":heart:" })).toBeInTheDocument();

    await user.type(textbox, "smi");
    expect(screen.queryByRole("option", { name: ":heart:" })).not.toBeInTheDocument();
    const smile = screen.getByRole("option", { name: ":smile:" });
    expect(smile).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowDown}");
    expect(smile).toHaveAttribute("aria-selected", "false");
    await user.keyboard("{ArrowUp}{Enter}");

    expect(textbox).toHaveValue("Привет 😄");
    expect(textbox).toHaveFocus();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(onSend).not.toHaveBeenCalled();
  });

  it("replaces the full emoji query at the cursor and keeps the punctuation and text", async () => {
    const user = userEvent.setup();
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const textbox = screen.getByRole("textbox");
    if (!(textbox instanceof HTMLTextAreaElement)) {
      throw new Error("Expected textarea element");
    }
    act(() => textbox.focus());
    fireEvent.change(textbox, {
      target: { value: "Before :smile, after", selectionStart: 11, selectionEnd: 11 },
    });
    const smile = screen.getByRole("option", { name: ":smile:" });
    await user.pointer({ target: smile, keys: "[MouseLeft>]" });
    expect(textbox).toHaveFocus();
    expect(textbox).toHaveValue("Before :smile, after");
    await user.pointer("[/MouseLeft]");

    expect(textbox).toHaveValue("Before 😄, after");
    await waitFor(() => {
      expect(textbox.selectionStart).toBe("Before 😄".length);
      expect(textbox.selectionEnd).toBe(textbox.selectionStart);
      expect(textbox).toHaveFocus();
    });
  });

  it("closes on Tab and reopens when returning to the same caret", async () => {
    const user = userEvent.setup();
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const textbox = screen.getByRole("textbox");
    await user.type(textbox, ":smi");
    expect(screen.getByRole("option", { name: ":smile:" })).toHaveAttribute("tabindex", "-1");
    await user.tab();
    expect(textbox).not.toHaveFocus();
    expect(textbox).toHaveValue(":smi");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    await user.click(textbox);
    expect(screen.getByRole("option", { name: ":smile:" })).toBeVisible();
  });

  it("dismisses suggestions with Escape and keeps invalid or completed shortcodes literal", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const textbox = screen.getByRole("textbox");
    fireEvent.change(textbox, { target: { value: ":", selectionStart: 1 } });
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    fireEvent.keyDown(textbox, { key: "Escape" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    const drafts = [
      { value: "Привет:", selectionStart: 7 },
      { value: "12:30", selectionStart: 5 },
      { value: ": ", selectionStart: 2 },
      { value: ":\n", selectionStart: 2 },
      { value: "::", selectionStart: 2 },
      { value: ":smile:", selectionStart: 4 },
    ];
    for (const draft of drafts) {
      fireEvent.change(textbox, { target: draft });
      expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    }
    expect(textbox).toHaveValue(":smile:");
  });

  it("opens again in a new draft after sending a dismissed colon", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn().mockResolvedValue(undefined);
    renderWithProviders(<MessageComposer onSend={onSend} />);

    const textbox = screen.getByRole("textbox");
    await user.type(textbox, ":");
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    await user.keyboard("{Escape}{Enter}");
    await waitFor(() => expect(textbox).toHaveValue(""));
    expect(onSend).toHaveBeenCalledWith(":", "", undefined);

    await user.type(textbox, ":");
    expect(screen.getByRole("listbox")).toBeInTheDocument();
  });

  it("clears dismissal when switching to a draft with the same text and caret", () => {
    const onSend = vi.fn();
    const { rerender } = renderWithProviders(
      <MessageComposer onSend={onSend} draftSessionKey="first" initialValue=":" />,
    );

    const textbox = screen.getByRole("textbox");
    if (!(textbox instanceof HTMLTextAreaElement)) {
      throw new Error("Expected textarea element");
    }
    textbox.setSelectionRange(1, 1);
    fireEvent.click(textbox);
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    fireEvent.keyDown(textbox, { key: "Escape" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    rerender(<MessageComposer onSend={onSend} draftSessionKey="second" initialValue=":" />);
    fireEvent.click(textbox);
    expect(screen.getByRole("listbox")).toBeInTheDocument();
  });
});

describe("MessageComposer emoji picker behavior", () => {
  it("places the emoji trigger at the right edge of the compact input row", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const emojiButton = screen.getByRole("button", { name: /emoji/i });
    const compactRow = screen.getByTestId("composer-compact-input-row");
    const trailingControls = screen.getByTestId("composer-compact-trailing-controls");

    expect(compactRow).toContainElement(screen.getByRole("textbox"));
    expect(compactRow.lastElementChild).toBe(trailingControls);
    expect(trailingControls.lastElementChild).toBe(emojiButton);
    expect(emojiButton).toHaveClass("h-8");
    expect(emojiButton).toHaveClass("w-8");
  });

  it("returns focus to composer after emoji pick", async () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    const textbox = screen.getByRole("textbox");
    if (!(textbox instanceof HTMLTextAreaElement)) {
      throw new Error("Expected textarea element");
    }
    textbox.focus();
    expect(textbox).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: /emoji/i }));
    const pickEmojiButton = await screen.findByRole("button", { name: /pick emoji/i });
    pickEmojiButton.focus();
    expect(pickEmojiButton).toHaveFocus();

    fireEvent.click(pickEmojiButton);

    await waitFor(() => {
      expect(textbox).toHaveValue("😀");
    });
    expect(textbox).toHaveFocus();
  });

  it("passes composer emoji picker class for themed scrollbar styling", async () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /emoji/i }));
    await screen.findByRole("button", { name: /pick emoji/i });

    const props = emojiPickerMock.mock.calls.at(-1)?.[0] as
      { className?: string; emojiStyle?: string; width?: string; height?: string } | undefined;
    expect(props?.className).toContain("composer-emoji-picker");
    expect(props?.emojiStyle).toBe("native");
    expect(props?.width).toBe("100%");
    expect(props?.height).toBe("100%");
  });
});

describe("MessageComposer WebView keyboard adaptation", () => {
  it("adds bottom inset when virtual keyboard is open in WebView", () => {
    isWebViewMock.mockReturnValue(true);
    useViewportKeyboardMock.mockReturnValue({ isOpen: true, keyboardHeight: 256 });

    const { container } = renderWithProviders(<MessageComposer onSend={vi.fn()} />);
    const composer = container.querySelector('[data-focus-zone="composer"]');

    expect(composer).not.toBeNull();
    expect(composer).toHaveStyle({ paddingBottom: "256px" });
  });

  it("does not add keyboard inset outside WebView", () => {
    isWebViewMock.mockReturnValue(false);
    useViewportKeyboardMock.mockReturnValue({ isOpen: true, keyboardHeight: 256 });

    const { container } = renderWithProviders(<MessageComposer onSend={vi.fn()} />);
    const composer = container.querySelector('[data-focus-zone="composer"]');

    expect(composer).not.toBeNull();
    expect(composer).not.toHaveStyle({ paddingBottom: "256px" });
  });
});

describe("computeFloatingPickerPosition", () => {
  it("keeps popup inside viewport when anchor is near right edge", () => {
    const position = computeFloatingPickerPosition({
      anchorRect: { left: 980, top: 700, bottom: 736, width: 40 },
      pickerWidth: 320,
      pickerHeight: 360,
      viewportWidth: 1024,
      viewportHeight: 768,
    });

    expect(position.left + position.width).toBeLessThanOrEqual(1016);
    expect(position.left).toBeGreaterThanOrEqual(8);
  });

  it("falls back below anchor when there is not enough room above", () => {
    const position = computeFloatingPickerPosition({
      anchorRect: { left: 120, top: 20, bottom: 56, width: 40 },
      pickerWidth: 320,
      pickerHeight: 360,
      viewportWidth: 1024,
      viewportHeight: 768,
    });

    expect(position.top).toBeGreaterThan(56);
  });

  it("fits an enlarged picker above the anchor in a short, narrow viewport", () => {
    const position = computeFloatingPickerPosition({
      anchorRect: { left: 330, top: 448, bottom: 480, width: 32 },
      pickerWidth: 520,
      pickerHeight: 540,
      viewportWidth: 390,
      viewportHeight: 500,
      fitHeight: true,
    });

    expect(position).toEqual({ left: 8, top: 8, width: 374, height: 432 });
  });
});

describe("MessageComposer AI context wiring", () => {
  it("renders attach trigger inside formatting toolbar", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);
    focusComposerInput();

    const toolbar = screen.getByRole("toolbar", { name: /message composer/i });
    const attachButton = screen.getByRole("button", { name: /attach file/i });

    expect(toolbar).toContainElement(attachButton);
  });

  it("does not render schedule trigger inside formatting toolbar", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);
    focusComposerInput();

    const toolbar = screen.getByRole("toolbar", { name: /message composer/i });

    expect(
      within(toolbar).queryByRole("button", { name: /message menu/i }),
    ).not.toBeInTheDocument();
  });

  it("does not render a separate stickers trigger inside the formatting toolbar", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);
    focusComposerInput();

    const toolbar = screen.getByRole("toolbar", { name: /message composer/i });
    const stickersButton = within(toolbar).queryByRole("button", { name: "Stickers" });

    expect(stickersButton).not.toBeInTheDocument();
  });

  it("renders create call link trigger inside formatting toolbar", () => {
    const onCreateCallLink = vi.fn(() => "https://meet.example.org/test-room");
    renderWithProviders(<MessageComposer onSend={vi.fn()} onCreateCallLink={onCreateCallLink} />);
    focusComposerInput();

    const toolbar = screen.getByRole("toolbar", { name: /message composer/i });
    const createCallLinkButton = screen.getByRole("button", { name: /create call link/i });

    expect(toolbar).toContainElement(createCallLinkButton);
  });

  it("inserts generated call link into composer draft", () => {
    const onCreateCallLink = vi.fn(() => "https://meet.example.org/test-room");
    renderWithProviders(<MessageComposer onSend={vi.fn()} onCreateCallLink={onCreateCallLink} />);

    const textbox = focusComposerInput();
    fireEvent.change(textbox, { target: { value: "Agenda" } });

    fireEvent.click(screen.getByRole("button", { name: /create call link/i }));

    expect(onCreateCallLink).toHaveBeenCalledTimes(1);
    expect(textbox).toHaveValue("Agenda\nhttps://meet.example.org/test-room");
  });

  it("orders toolbar buttons into logical formatting groups", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);
    focusComposerInput();

    const toolbar = screen.getByRole("toolbar", { name: /message composer/i });
    const labels = within(toolbar)
      .getAllByRole("button")
      .map((button) => {
        const ariaLabel = button.getAttribute("aria-label");
        if (ariaLabel != null && ariaLabel.length > 0) {
          return ariaLabel;
        }
        return button.textContent?.replace(/\s+/g, " ").trim() ?? "";
      });

    expect(labels).toEqual([
      "Attach file",
      "Emoji and stickers",
      "Insert date and time",
      "Saved snippets",
      "AI",
      "Link",
      "Bold",
      "Italic",
      "Strikethrough",
      "Numbered list",
      "Bulleted list",
      "Quote",
      "Code block",
      "Code",
      "Spoiler",
    ]);
  });

  it("uses a unified media picker with emoji and stickers tabs", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /emoji/i }));

    const picker = screen.getByTestId("composer-media-picker");
    const tabs = within(picker).getAllByRole("tab");
    const emojiTab = tabs.find((tab) => /emoji/i.test(tab.getAttribute("aria-label") ?? ""));
    const stickersTab = tabs.find((tab) => /stickers/i.test(tab.getAttribute("aria-label") ?? ""));
    if (emojiTab == null || stickersTab == null) {
      throw new Error("Expected emoji and stickers tabs in composer media picker");
    }

    expect(emojiTab).toHaveAttribute("aria-selected", "true");
    expect(picker).toHaveStyle({ width: "520px", height: "540px" });
    const emojiPlacement = picker.getAttribute("style");

    fireEvent.click(stickersTab);

    expect(stickersTab).toHaveAttribute("aria-selected", "true");
    expect(picker.getAttribute("style")).toBe(emojiPlacement);
    expect(within(picker).getByTestId("sticker-picker-mock")).toBeInTheDocument();

    fireEvent.click(emojiTab);
    expect(picker.getAttribute("style")).toBe(emojiPlacement);
  });

  it("reopens the last tab and shares the preference with a different chat", () => {
    seedComposerWorkspaceStore();
    const first = renderWithProviders(
      <MessageComposer onSend={vi.fn()} draftSessionKey="topic-a" />,
    );
    const trigger = screen.getByRole("button", { name: "Emoji and stickers" });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("tab", { name: /stickers/i }));
    expect(trigger).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(trigger);
    expect(screen.queryByTestId("composer-media-picker")).not.toBeInTheDocument();
    fireEvent.click(trigger);
    expect(screen.getByRole("tab", { name: /stickers/i, selected: true })).toBeVisible();
    first.unmount();

    renderWithProviders(<MessageComposer onSend={vi.fn()} draftSessionKey="topic-b" />);
    fireEvent.click(screen.getByRole("button", { name: "Emoji and stickers" }));
    expect(screen.getByRole("tab", { name: /stickers/i, selected: true })).toBeVisible();

    act(() =>
      useWorkspaceAuthStore.getState().setSession({ ...composerSession, projectId: "other" }),
    );
    expect(screen.getByRole("tab", { name: /emoji/i, selected: true })).toBeVisible();
  });

  it("sends a selected sticker separately and keeps the draft", () => {
    const onSend = vi.fn();
    const onSendSticker = vi.fn();
    renderWithProviders(
      <MessageComposer onSend={onSend} onSendSticker={onSendSticker} initialValue="Draft text" />,
    );
    fireEvent.click(screen.getByRole("button", { name: /emoji/i }));
    fireEvent.click(
      within(screen.getByTestId("composer-media-picker")).getByRole("tab", { name: /stickers/i }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Select sticker" }));
    expect(onSendSticker).toHaveBeenCalledWith(":sticker:");
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox")).toHaveValue("Draft text");
  });

  it("blocks sending mixed sticker Markdown and preserves the draft", () => {
    const onSend = vi.fn();
    const draft = "Text ![sticker](urn:sticker:11111111-1111-4111-8111-111111111111)";
    renderWithProviders(<MessageComposer onSend={onSend} initialValue={draft} />);
    expect(screen.getByRole("alert")).toHaveTextContent(/send stickers by selecting/i);
    expect(screen.getByRole("button", { name: /write a message/i })).toBeDisabled();
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter", code: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox")).toHaveValue(draft);
  });

  it("renders AI tools trigger inside formatting toolbar", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);
    focusComposerInput();

    const toolbar = screen.getByRole("toolbar", { name: /message composer/i });
    const aiButton = screen.getByRole("button", { name: "AI" });

    expect(toolbar).toContainElement(aiButton);
  });

  it("closes AI menu when clicking outside", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);
    focusComposerInput();

    fireEvent.click(screen.getByRole("button", { name: "AI" }));
    expect(screen.getByTestId("composer-ai-unavailable-popover")).toBeInTheDocument();

    const backdrop = screen.getByTestId("composer-ai-menu-backdrop");
    fireEvent.click(backdrop);

    expect(screen.queryByTestId("composer-ai-menu-backdrop")).not.toBeInTheDocument();
    expect(screen.queryByTestId("composer-ai-unavailable-popover")).not.toBeInTheDocument();
  });

  it("shows temporary unavailable message when AI trigger is clicked", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);
    focusComposerInput();

    fireEvent.click(screen.getByRole("button", { name: "AI" }));

    expect(
      screen.getByText("AI features are temporarily unavailable in your organization."),
    ).toBeInTheDocument();
  });

  it("toggles AI unavailable popover on repeated AI trigger click", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);
    focusComposerInput();

    fireEvent.click(screen.getByRole("button", { name: "AI" }));
    expect(screen.getByTestId("composer-ai-unavailable-popover")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "AI" }));
    expect(screen.queryByTestId("composer-ai-unavailable-popover")).not.toBeInTheDocument();
  });

  it("closes other popovers when opening AI unavailable popover", () => {
    renderWithProviders(<MessageComposer onSend={vi.fn()} />);
    focusComposerInput();

    fireEvent.click(screen.getByRole("button", { name: /saved snippets/i }));
    expect(screen.getByTestId("composer-saved-snippets-picker")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "AI" }));
    expect(screen.queryByTestId("composer-saved-snippets-picker")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /emoji/i }));
    expect(screen.getByTestId("composer-media-picker")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "AI" }));
    expect(screen.queryByTestId("composer-media-picker")).not.toBeInTheDocument();
  });
});

describe("MessageComposer Electron text editing context menu", () => {
  it("leaves the browser context menu untouched when Electron text editing is unavailable", () => {
    delete (window as unknown as { electronAPI?: ElectronAPI }).electronAPI;
    renderWithProviders(<MessageComposer onSend={vi.fn()} initialValue="Browser text" />);

    const textbox = screen.getByRole("textbox");
    const contextMenuAllowed = fireEvent.contextMenu(textbox, { clientX: 30, clientY: 40 });

    expect(contextMenuAllowed).toBe(true);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Cut" })).not.toBeInTheDocument();
  });

  it("opens the narrow Electron menu on right click with actions in the expected order", () => {
    installElectronTextEditingApi();
    renderWithProviders(<MessageComposer onSend={vi.fn()} initialValue="Composer text" />);

    const textbox = screen.getByRole<HTMLTextAreaElement>("textbox");
    textbox.focus();
    textbox.setSelectionRange(0, 8);

    expect(fireEvent.contextMenu(textbox, { clientX: 30, clientY: 40 })).toBe(false);

    const menu = screen.getByRole("menu");
    expect(menu).toHaveClass("min-w-context-menu-narrow");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual(["Cut", "Copy", "Paste", "Select All"]);
  });

  it("opens from both keyboard context-menu shortcuts", async () => {
    installElectronTextEditingApi();
    renderWithProviders(<MessageComposer onSend={vi.fn()} initialValue="Composer text" />);

    const textbox = screen.getByRole("textbox");
    textbox.focus();

    expect(fireEvent.keyDown(textbox, { key: "ContextMenu" })).toBe(false);
    expect(screen.getByRole("menuitem", { name: "Paste" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: "Paste" }));
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());

    expect(fireEvent.keyDown(textbox, { key: "F10", shiftKey: true })).toBe(false);
    expect(screen.getByRole("menuitem", { name: "Paste" })).toBeInTheDocument();
  });

  it("restores textarea focus and selection when Escape closes the menu", async () => {
    installElectronTextEditingApi();
    renderWithProviders(<MessageComposer onSend={vi.fn()} initialValue="Composer text" />);

    const textbox = screen.getByRole<HTMLTextAreaElement>("textbox");
    textbox.focus();
    textbox.setSelectionRange(1, 8, "forward");
    fireEvent.contextMenu(textbox, { clientX: 30, clientY: 40 });

    const menu = screen.getByRole("menu");
    fireEvent.keyDown(menu, { key: "Escape" });

    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    expect(document.activeElement).toBe(textbox);
    expect(textbox.selectionStart).toBe(1);
    expect(textbox.selectionEnd).toBe(8);
    expect(textEditingExecuteMock).not.toHaveBeenCalled();
  });

  it("disables selection actions without a selection and Select All for empty text", () => {
    installElectronTextEditingApi();
    const { rerender } = renderWithProviders(
      <MessageComposer onSend={vi.fn()} initialValue="Composer text" />,
    );

    const textbox = screen.getByRole<HTMLTextAreaElement>("textbox");
    textbox.setSelectionRange(3, 3);
    fireEvent.contextMenu(textbox, { clientX: 30, clientY: 40 });

    expect(screen.getByRole("menuitem", { name: "Cut" })).toHaveAttribute("data-disabled", "");
    expect(screen.getByRole("menuitem", { name: "Copy" })).toHaveAttribute("data-disabled", "");
    expect(screen.getByRole("menuitem", { name: "Paste" })).not.toHaveAttribute("data-disabled");
    expect(screen.getByRole("menuitem", { name: "Select All" })).not.toHaveAttribute(
      "data-disabled",
    );

    fireEvent.click(screen.getByRole("menuitem", { name: "Paste" }));
    rerender(<MessageComposer onSend={vi.fn()} initialValue="" draftSessionKey="empty" />);
    const emptyTextbox = screen.getByRole("textbox");
    fireEvent.contextMenu(emptyTextbox, { clientX: 30, clientY: 40 });

    expect(screen.getByRole("menuitem", { name: "Select All" })).toHaveAttribute(
      "data-disabled",
      "",
    );
  });

  it("disables every action when the composer is disabled", () => {
    installElectronTextEditingApi();
    renderWithProviders(<MessageComposer onSend={vi.fn()} initialValue="Composer text" disabled />);

    const textbox = screen.getByRole<HTMLTextAreaElement>("textbox");
    textbox.setSelectionRange(0, 8);
    fireEvent.contextMenu(textbox, { clientX: 30, clientY: 40 });

    for (const item of screen.getAllByRole("menuitem")) {
      expect(item).toHaveAttribute("data-disabled", "");
    }
  });

  it("restores textarea focus and selection before each exact Electron command", async () => {
    installElectronTextEditingApi();
    renderWithProviders(<MessageComposer onSend={vi.fn()} initialValue="Composer text" />);

    const textbox = screen.getByRole<HTMLTextAreaElement>("textbox");
    const commands = [
      ["Cut", "cut"],
      ["Copy", "copy"],
      ["Paste", "paste"],
      ["Select All", "selectAll"],
    ] as const;

    for (const [label, command] of commands) {
      textbox.focus();
      textbox.setSelectionRange(1, 8, "forward");
      fireEvent.contextMenu(textbox, { clientX: 30, clientY: 40 });
      fireEvent.click(screen.getByRole("menuitem", { name: label }));

      expect(textEditingExecuteMock).toHaveBeenLastCalledWith(command);
      expect(document.activeElement).toBe(textbox);
      expect(textbox.selectionStart).toBe(1);
      expect(textbox.selectionEnd).toBe(8);
      await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    }

    expect(textEditingExecuteMock.mock.calls).toEqual([
      ["cut"],
      ["copy"],
      ["paste"],
      ["selectAll"],
    ]);
  });
});
