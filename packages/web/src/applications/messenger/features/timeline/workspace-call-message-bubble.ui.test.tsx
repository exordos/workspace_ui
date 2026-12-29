// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  openWorkspaceCall,
  readWorkspaceMeet,
  useWorkspaceCall,
} from "~/applications/messenger/model/calls/workspace-call.model";
import type { MessengerMessage } from "~/applications/messenger/model/messenger.types";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { setLocale } from "~/i18n/i18n";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import {
  resetWorkspaceSessionScope,
  setWorkspaceSessionScope,
} from "~/test/workspace-session.fixture";
import { WorkspaceMessageBubble } from "./workspace-message-bubble.ui";
import { createWorkspaceMessageListServerItem } from "./workspace-message-list-grouping.lib";
import { WorkspaceMessageListWithPreparation } from "./workspace-message-list-with-preparation.ui";

vi.mock(
  import("~/applications/messenger/model/calls/workspace-call.model"),
  async (importOriginal) => ({
    ...(await importOriginal()),
    openWorkspaceCall: vi.fn(),
    readWorkspaceMeet: vi.fn(),
  }),
);

const meetUuid = "01000000-0000-4000-8000-000000000001";
const message: MessengerMessage = {
  uuid: "10000000-0000-4000-8000-000000000010",
  conversationId: "topic:stream:topic",
  projectId: "project-a",
  streamUuid: "stream",
  topicUuid: "topic",
  userUuid: "user-a",
  authorUuid: "author",
  payload: { kind: "call", meetUuid },
  createdAt: "2026-12-20T10:00:00Z",
  updatedAt: "2026-12-20T10:00:00Z",
  read: false,
  pinned: false,
  starred: false,
  isOwn: false,
  reactions: {},
  reactionUserUuidsByEmojiName: {},
  ownReactionUuidsByEmojiName: {},
};

const meet = {
  uuid: meetUuid,
  projectId: message.projectId,
  topicUuid: message.topicUuid,
  createdAt: message.createdAt,
  updatedAt: message.updatedAt,
};

function bubble(preview = false) {
  return (
    <WorkspaceMessageBubble
      message={createWorkspaceMessageListServerItem(message)}
      currentUserUuid={message.userUuid}
      usersById={{}}
      resolveAuthorLabel={() => "Anna Smith"}
      topicLabel="Planning"
      isFirstInGroup
      isLastInGroup
      presentationMode={preview ? "preview" : "message"}
    />
  );
}

describe("Workspace call message", () => {
  beforeEach(() => {
    setWorkspaceSessionScope();
    setLocale("en");
    vi.mocked(readWorkspaceMeet).mockResolvedValue(meet);
  });

  afterEach(() => {
    cleanup();
    useWorkspaceCall.setState({ call: null });
    resetWorkspaceSessionScope();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });

  it("uses the high-contrast call foreground on the author, topic and timestamp", () => {
    const styles = document.createElement("style");
    styles.textContent = readFileSync(
      resolve(import.meta.dirname, "workspace-message-bubble-meta.css"),
      "utf8",
    );
    document.head.append(styles);
    try {
      const { container } = render(bubble(true));
      container.style.setProperty("--color-text-primary", "#fff");
      container.style.setProperty("--color-msg-call-bg", "#000");
      const labels = container.querySelectorAll(
        "[data-peer-author-label], [data-topic-label], [data-message-time]",
      );
      expect(labels).toHaveLength(3);
      for (const label of labels)
        expect(getComputedStyle(label).color).toBe("color(srgb 0.75 0.75 0.75)");
    } finally {
      styles.remove();
    }
  });

  it("shows a native peer card and joins only the referenced topic and meet", async () => {
    const { container } = render(
      <WorkspaceMessageListWithPreparation
        messages={[message]}
        conversationId={message.conversationId}
        currentUserUuid={message.userUuid}
        resolveAuthorLabel={() => "Anna Smith"}
        presentation={{ serviceMessages: "account" }}
      />,
    );
    const join = await screen.findByRole("button", { name: "Join" });
    expect(screen.getByText("Anna Smith")).toBeVisible();
    expect(screen.getByText("Video call")).toBeVisible();
    expect(container.querySelector("[data-payload-kind=call]")).toHaveClass("bg-msg-call-bg");
    expect(container).not.toHaveTextContent(meetUuid);
    expect(openWorkspaceCall).not.toHaveBeenCalled();
    fireEvent.click(join);
    expect(openWorkspaceCall).toHaveBeenCalledExactlyOnceWith(
      useWorkspaceAuthStore.getState().getCurrentRuntimeContext(),
      { topicUuid: message.topicUuid, meetUuid },
    );
  });

  it("keeps server-only cards out of bulk reply and forward selection", async () => {
    const onToggleMessageSelection = vi.fn();
    const { container } = render(
      <WorkspaceMessageListWithPreparation
        messages={[message]}
        conversationId={message.conversationId}
        currentUserUuid={message.userUuid}
        selectionMode
        actions={{ onToggleMessageSelection }}
      />,
    );
    await screen.findByRole("button", { name: "Join" });
    fireEvent.click(screen.getByText("Video call"));
    expect(container.querySelector("[data-workspace-message-selectable-row]")).toBeNull();
    expect(onToggleMessageSelection).not.toHaveBeenCalled();
  });

  it("removes Join immediately when the call closes between checking and joining", async () => {
    const { sessionA } = setWorkspaceSessionScope();
    render(bubble());
    fireEvent.click(await screen.findByRole("button", { name: "Join" }));
    const ended = {
      error: "ended" as const,
      topicUuid: message.topicUuid,
      meetUuid,
      ownerKey: workspaceRuntimeOwnerKey(sessionA),
    };
    act(() => {
      useWorkspaceCall.setState({ call: { ...ended, meetUuid: "other-meet" } });
    });
    expect(screen.getByRole("button", { name: "Join" })).toBeVisible();
    act(() => {
      useWorkspaceCall.setState({ call: ended });
      useWorkspaceCall.setState({ call: null });
    });
    expect(screen.getByText("Call ended")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Join" })).toBeNull();
  });

  it("preserves the card after closure and stops rechecking a retired UUID", async () => {
    vi.useFakeTimers();
    vi.mocked(readWorkspaceMeet).mockResolvedValueOnce(meet).mockResolvedValue(null);
    render(bubble());
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByRole("button", { name: "Join" })).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(screen.getByText("Call ended")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Join" })).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(readWorkspaceMeet).toHaveBeenCalledTimes(2);
    expect(openWorkspaceCall).not.toHaveBeenCalled();
  });

  it("keeps check failures and mismatched topics non-joinable until a successful retry", async () => {
    vi.mocked(readWorkspaceMeet)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ ...meet, topicUuid: "other-topic" });
    render(bubble());
    for (const count of [1, 2]) {
      const retry = await screen.findByRole("button", { name: "Retry" });
      expect(readWorkspaceMeet).toHaveBeenCalledTimes(count);
      expect(screen.queryByRole("button", { name: "Join" })).toBeNull();
      fireEvent.click(retry);
    }
    expect(await screen.findByRole("button", { name: "Join" })).toBeVisible();
    expect(openWorkspaceCall).not.toHaveBeenCalled();
  });

  it("does not fetch for a preview and aborts pending requests on account switch", async () => {
    const { rerender } = render(bubble(true));
    expect(screen.getByText("Video call")).toBeVisible();
    expect(readWorkspaceMeet).not.toHaveBeenCalled();
    const pending = Promise.withResolvers<typeof meet>();
    vi.mocked(readWorkspaceMeet).mockReturnValueOnce(pending.promise);
    rerender(bubble());
    const signal = vi.mocked(readWorkspaceMeet).mock.calls[0]?.[2];
    expect(signal?.aborted).toBe(false);
    act(() => {
      useWorkspaceAuthStore.setState({ currentAccountId: "account-b" });
    });
    expect(signal?.aborted).toBe(true);
    await act(async () => {
      pending.resolve(meet);
      await pending.promise;
    });
    expect(screen.queryByRole("button", { name: "Join" })).toBeNull();
    expect(readWorkspaceMeet).toHaveBeenCalledTimes(1);
  });

  it("only refreshes while the card is on screen", async () => {
    vi.useFakeTimers();
    let intersect: (visible: boolean) => void;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
          intersect = (isIntersecting) => callback([{ isIntersecting }]);
        }
        observe() {}
        disconnect() {}
      },
    );
    render(bubble());
    expect(readWorkspaceMeet).not.toHaveBeenCalled();
    act(() => {
      intersect(true);
    });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(readWorkspaceMeet).toHaveBeenCalledTimes(1);
    act(() => {
      intersect(false);
    });
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(readWorkspaceMeet).toHaveBeenCalledTimes(1);
    act(() => {
      intersect(true);
    });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(readWorkspaceMeet).toHaveBeenCalledTimes(2);
  });
});
