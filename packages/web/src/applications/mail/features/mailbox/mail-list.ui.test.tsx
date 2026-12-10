import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "~/i18n/i18n";
import { useLoadedMailListSearch } from "./mail-list-search.hook";
import { MailList } from "./mail-list.ui";
import type { MailListItem, MailListProps } from "./mail-list.ui";

const now = new Date(2026, 7, 14, 12);
const messages: readonly MailListItem[] = [
  {
    id: "today",
    senderName: "Avery Green",
    senderAddress: "avery@example.test",
    subject: "Design notes",
    preview: "Please check the plan",
    sentAt: now,
    unread: true,
  },
  {
    id: "yesterday",
    senderName: "Charlie Rose",
    subject: "Release checklist",
    preview: "Build the app",
    sentAt: new Date(2026, 7, 13, 22),
    unread: false,
    hasAttachments: true,
  },
  {
    id: "week",
    senderName: "Sam Morgan",
    subject: "Design feedback",
    preview: "Suggestions below",
    sentAt: new Date(2026, 7, 11, 14),
    unread: true,
  },
];

function TestList({ messages, ...props }: Readonly<Omit<MailListProps, "search">>) {
  const list = useLoadedMailListSearch(messages);
  return <MailList {...props} {...list} />;
}

// The list notifies a controlled host of selections and actions.
function ControlledList({
  onOpenMessage,
  onAction,
}: Pick<React.ComponentProps<typeof MailList>, "onOpenMessage" | "onAction">) {
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  return (
    <TestList
      title="Inbox"
      messages={messages}
      now={now}
      selectedIds={selectedIds}
      onSelectionChange={setSelectedIds}
      onOpenMessage={onOpenMessage}
      onAction={onAction}
    />
  );
}

describe("MailList", () => {
  beforeEach(() => setLocale("en"));

  it("shows background progress over the message area while retaining the gap boundary", () => {
    const list = (refreshing: boolean, loadingMore = false) => (
      <TestList
        title="Inbox"
        messages={messages}
        now={now}
        selectedIds={new Set<string>()}
        onSelectionChange={vi.fn()}
        onOpenMessage={vi.fn()}
        gapBeforeId="yesterday"
        refreshing={refreshing}
        loadingMore={loadingMore}
      />
    );
    const { rerender } = render(list(true));
    const area = screen.getByRole("region", { name: "Inbox" });
    const scroll = screen.getByLabelText("Messages");
    const overlay = within(area).getByRole("status");
    expect(overlay).toHaveTextContent("Some messages have yet to be loaded.");
    expect(overlay.parentElement).toHaveClass("absolute", "top-2", "right-2");
    expect(overlay.parentElement?.parentElement).toBe(scroll.parentElement);
    expect(scroll).toHaveAttribute("aria-busy", "true");
    const gap = within(scroll).getByText("Some messages have yet to be loaded.");
    expect(gap).toBeVisible();
    expect(gap.parentElement).not.toHaveClass("h-0");
    expect(gap.parentElement).not.toHaveClass("border-t");

    rerender(list(false));
    expect(within(area).queryByRole("status")).not.toBeInTheDocument();
    expect(scroll).toHaveAttribute("aria-busy", "false");
    expect(within(scroll).getByText("Some messages have yet to be loaded.")).toBeVisible();
    rerender(list(false, true));
    expect(within(area).getByRole("status")).toHaveTextContent(
      "Some messages have yet to be loaded.",
    );
  });

  it("toggles read status from the row without opening or selecting the message", async () => {
    const user = userEvent.setup();
    const open = vi.fn();
    const onAction = vi.fn();
    const onSelectionChange = vi.fn();
    const list = (unread: boolean, pending: boolean) => (
      <TestList
        title="Inbox"
        messages={messages.map((message) => ({ ...message, unread }))}
        selectedIds={new Set<string>()}
        onSelectionChange={onSelectionChange}
        onOpenMessage={open}
        onAction={onAction}
        pendingActionIds={pending ? new Set(["today"]) : undefined}
      />
    );
    const { rerender } = render(list(true, false));
    await user.click(screen.getByRole("button", { name: "Mark as read: Design notes" }));
    expect(onAction).toHaveBeenLastCalledWith("toggleRead", ["today"]);
    expect(open).not.toHaveBeenCalled();
    expect(onSelectionChange).not.toHaveBeenCalled();

    rerender(list(false, false));
    const markUnread = screen.getByRole("button", { name: "Mark as unread: Design notes" });
    await user.click(markUnread);
    expect(onAction).toHaveBeenCalledTimes(2);
    expect(onAction).toHaveBeenLastCalledWith("toggleRead", ["today"]);
    rerender(list(false, true));
    expect(markUnread).toBeDisabled();
  });

  it("groups by calendar day, filters by unread and address, and opens from the keyboard", async () => {
    const user = userEvent.setup();
    const open = vi.fn();
    render(<ControlledList onOpenMessage={open} />);
    expect(screen.getByRole("heading", { name: "Today" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Yesterday" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "This week" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Unread" }));
    expect(screen.queryByText("Release checklist")).not.toBeInTheDocument();

    await user.type(screen.getByRole("searchbox"), "avery@example.test");
    expect(screen.queryByText("Design feedback")).not.toBeInTheDocument();
    screen.getByRole("button", { name: "Unread: Design notes from Avery Green" }).focus();
    await user.keyboard("{Enter}");
    expect(open).toHaveBeenCalledExactlyOnceWith("today");
  });

  it("counts active filters and allows toggling each filter independently from the menu", async () => {
    const user = userEvent.setup();
    const filterMessages = [
      ...messages.map((message) => ({ ...message, starred: message.id === "today" })),
      {
        id: "both",
        senderName: "Avery Green",
        subject: "Starred report with attachment",
        preview: "Report attached",
        sentAt: now,
        unread: false,
        starred: true,
        hasAttachments: true,
      },
    ];
    render(
      <TestList
        title="Inbox"
        messages={filterMessages}
        now={now}
        selectedIds={new Set<string>()}
        onSelectionChange={vi.fn()}
        onOpenMessage={vi.fn()}
      />,
    );

    const trigger = screen.getByRole("button", { name: "Filters" });
    expect(trigger).not.toHaveTextContent(/\d/);
    trigger.focus();
    await user.keyboard("{Enter}");

    const starred = () => screen.getByRole("menuitemcheckbox", { name: "Starred" });
    const attachments = () => screen.getByRole("menuitemcheckbox", { name: "Has attachments" });
    expect(starred()).not.toBeChecked();
    expect(attachments()).not.toBeChecked();

    await user.keyboard("{Enter}");
    expect(starred()).toBeChecked();
    expect(trigger).toHaveTextContent("1");
    expect(screen.getByText("Design notes")).toBeVisible();
    expect(screen.queryByText("Release checklist")).not.toBeInTheDocument();

    await user.click(attachments());
    expect(attachments()).toBeChecked();
    expect(trigger).toHaveTextContent("2");
    expect(screen.getByText("Starred report with attachment")).toBeVisible();
    expect(screen.queryByText("Design notes")).not.toBeInTheDocument();
    expect(screen.queryByText("Release checklist")).not.toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAccessibleDescription("Active filters (2)");
    await user.keyboard("{Enter}");
    expect(starred()).toBeChecked();
    expect(attachments()).toBeChecked();

    await user.click(starred());
    expect(starred()).not.toBeChecked();
    expect(attachments()).toBeChecked();
    expect(trigger).toHaveTextContent("1");
    expect(screen.getByText("Release checklist")).toBeVisible();
    expect(screen.queryByText("Design notes")).not.toBeInTheDocument();

    await user.click(attachments());
    expect(attachments()).not.toBeChecked();
    expect(trigger).not.toHaveTextContent(/\d/);
    expect(screen.getByText("Design notes")).toBeVisible();
  });

  it("loads another page manually when the current filter or page has no rows", async () => {
    const user = userEvent.setup();
    const onLoadMore = vi.fn();
    const observe = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe = observe;
        disconnect = disconnect;
      },
    );
    const list = (rows: readonly MailListItem[]) => (
      <TestList
        title="Inbox"
        messages={rows}
        now={now}
        selectedIds={new Set<string>()}
        onSelectionChange={vi.fn()}
        onOpenMessage={vi.fn()}
        onLoadMore={onLoadMore}
      />
    );

    try {
      const { rerender } = render(list(messages.map((message) => ({ ...message, unread: false }))));
      expect(observe).toHaveBeenCalledOnce();
      await user.click(screen.getByRole("button", { name: "Unread" }));
      expect(screen.getByText("No matching messages")).toBeVisible();
      expect(disconnect).toHaveBeenCalledOnce();
      expect(observe).toHaveBeenCalledOnce();
      expect(onLoadMore).not.toHaveBeenCalled();
      await user.click(screen.getByRole("button", { name: "Load more" }));
      expect(onLoadMore).toHaveBeenCalledOnce();

      rerender(list([]));
      expect(screen.getByText("This folder is empty")).toBeVisible();
      expect(screen.getByRole("button", { name: "Load more" })).toBeVisible();
      expect(observe).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("maintains a mixed select-all state, sends the selected IDs and exits via Escape", async () => {
    const user = userEvent.setup();
    const open = vi.fn();
    const onAction = vi.fn();
    render(<ControlledList onOpenMessage={open} onAction={onAction} />);
    expect(
      screen.queryByRole("checkbox", { name: "Select all visible messages" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: "Select Design notes" }));
    await user.click(screen.getByRole("button", { name: "Unread: Design notes from Avery Green" }));
    expect(open).toHaveBeenCalledExactlyOnceWith("today");

    const all = screen.getByRole("checkbox", { name: "Select all visible messages" });
    expect(all).toBePartiallyChecked();
    expect(screen.getByRole("status")).toHaveTextContent("1 message selected");
    const reply = screen.getByRole("button", { name: "Reply" });
    const forward = screen.getByRole("button", { name: "Forward" });
    expect(reply).toBeEnabled();
    expect(forward).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Unread" }));
    await user.click(all);
    expect(reply).toBeDisabled();
    expect(forward).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Archive" }));
    expect(onAction).toHaveBeenCalledExactlyOnceWith("archive", ["today", "week"]);
    expect(open).toHaveBeenCalledTimes(1);

    await user.keyboard("{Escape}");
    expect(
      screen.queryByRole("checkbox", { name: "Select all visible messages" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Select Design notes" })).not.toBeChecked();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("supports selecting with the keyboard and leaves drafts without selection controls", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ControlledList onOpenMessage={vi.fn()} onAction={vi.fn()} />);
    const checkbox = screen.getByRole("checkbox", { name: "Select Design notes" });
    checkbox.focus();
    await user.keyboard(" ");
    expect(checkbox).toBeChecked();
    await user.keyboard("{Escape}");
    expect(checkbox).not.toBeChecked();
    expect(checkbox).toHaveFocus();

    rerender(
      <TestList
        title="Drafts"
        draftsView
        messages={messages}
        selectedIds={new Set<string>()}
        onSelectionChange={vi.fn()}
        onOpenMessage={vi.fn()}
      />,
    );
    expect(screen.queryByRole("checkbox", { name: /Select .*notes/ })).not.toBeInTheDocument();
  });

  it("returns focus to search when select-all clears the last selection", async () => {
    const user = userEvent.setup();
    render(<ControlledList onOpenMessage={vi.fn()} onAction={vi.fn()} />);
    await user.click(screen.getByRole("checkbox", { name: "Select Design notes" }));
    const all = screen.getByRole("checkbox", { name: "Select all visible messages" });
    await user.click(all);
    expect(all).toBeChecked();
    await user.click(all);
    expect(
      screen.queryByRole("checkbox", { name: "Select all visible messages" }),
    ).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("searchbox")).toHaveFocus());
  });

  it("chooses a destination and confirms permanent deletion separately", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    const onMove = vi.fn();
    render(
      <TestList
        title="Trash"
        messages={messages}
        now={now}
        selectedIds={new Set(["today"])}
        onSelectionChange={vi.fn()}
        onOpenMessage={vi.fn()}
        enabledActions={new Set(["restore", "deleteForever"])}
        onAction={onAction}
        move={{ folders: [{ id: "archive-a", label: "Archive" }], onSelect: onMove }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Move to folder" }));
    await user.click(screen.getByRole("menuitem", { name: "Archive" }));
    expect(onMove).toHaveBeenCalledExactlyOnceWith("archive-a");
    await user.click(screen.getByRole("button", { name: "Restore from Trash" }));
    expect(onAction).toHaveBeenCalledExactlyOnceWith("restore", ["today"]);

    const deleteButton = screen.getByRole("button", { name: "Delete permanently" });
    await user.click(deleteButton);
    const dialog = screen.getByRole("dialog", { name: "Delete permanently" });
    expect(onAction).toHaveBeenCalledTimes(1);
    await user.click(within(dialog).getByRole("button", { name: "Delete permanently" }));
    expect(onAction).toHaveBeenLastCalledWith("deleteForever", ["today"]);
  });

  it("preserves filtered selections and blocks move and delete actions until all targets are visible", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(<ControlledList onOpenMessage={vi.fn()} onAction={onAction} />);
    const designNotes = screen.getByRole("checkbox", { name: "Select Design notes" });
    const releaseChecklist = screen.getByRole("checkbox", { name: "Select Release checklist" });
    await user.click(designNotes);
    await user.click(releaseChecklist);

    const search = screen.getByRole("searchbox");
    await user.type(search, "Design notes");
    const hiddenNotice = "Selected messages outside the visible list: 1.";
    expect(screen.getByText(hiddenNotice, { exact: false })).toBeVisible();
    expect(designNotes).toBeChecked();
    expect(releaseChecklist).not.toBeInTheDocument();

    for (const name of ["Archive", "Report spam", "Delete"]) {
      const action = screen.getByRole("button", { name });
      expect(action).toBeDisabled();
      await user.click(action);
    }
    expect(onAction).not.toHaveBeenCalled();

    await user.clear(search);
    expect(screen.queryByText(hiddenNotice, { exact: false })).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Select Release checklist" })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(onAction).toHaveBeenCalledExactlyOnceWith("delete", ["today", "yesterday"]);
  });

  it("clears hidden selections using the visible Done action", async () => {
    const user = userEvent.setup();
    render(<ControlledList onOpenMessage={vi.fn()} onAction={vi.fn()} />);
    await user.click(screen.getByRole("checkbox", { name: "Select Release checklist" }));
    await user.type(screen.getByRole("searchbox"), "Design notes");
    expect(screen.getByText(/Selected messages outside the visible list: 1/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByText(/Selected messages outside the visible list/)).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("searchbox")).toHaveFocus());
    await user.clear(screen.getByRole("searchbox"));
    expect(screen.getByRole("checkbox", { name: "Select Release checklist" })).not.toBeChecked();
  });
});
