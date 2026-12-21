import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "~/i18n/i18n";
import { MailSidebar } from "./mail-sidebar.ui";
import type { MailSidebarAccount } from "./mail-sidebar.ui";

const accounts: MailSidebarAccount[] = [
  {
    id: "first",
    address: "design@example.test",
    folders: [
      { id: "inbox", kind: "inbox" },
      { id: "trash", kind: "trash" },
    ],
  },
  {
    id: "second",
    address: "updates@example.test",
    folders: [{ id: "inbox", kind: "inbox" }],
  },
];

describe("MailSidebar", () => {
  beforeEach(() => setLocale("en"));

  it("clamps persisted folder width to chat limits without losing the saved preference", () => {
    vi.stubGlobal("innerWidth", 1600);
    localStorage.setItem("workspace-mail-sidebar-width", "200");
    try {
      render(<MailSidebar accounts={[]} onSelectFolder={vi.fn()} />);
      const slider = screen.getByRole("slider", { name: "Resize mail folders panel" });
      expect(slider).toHaveAttribute("aria-valuenow", "240");
      expect(slider).toHaveAttribute("aria-valuemax", "640");
      expect(localStorage.getItem("workspace-mail-sidebar-width")).toBe("200");
      vi.stubGlobal("innerWidth", 2560);
      fireEvent.resize(window);
      expect(slider).toHaveAttribute("aria-valuemin", "307");
      expect(slider).toHaveAttribute("aria-valuemax", "720");
    } finally {
      vi.unstubAllGlobals();
      localStorage.removeItem("workspace-mail-sidebar-width");
    }
  });

  it("opens a mailbox outbox and describes its warning count", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const onSelectFolder = vi.fn();
    const { rerender } = render(
      <MailSidebar
        accounts={accounts.map((account) =>
          account.id === "first"
            ? { ...account, outbox: { selected: false, attentionCount: 2, onSelect } }
            : account,
        )}
        onSelectFolder={onSelectFolder}
      />,
    );

    const outbox = screen.getByRole("button", { name: "Outbox" });
    expect(outbox).toHaveAccessibleDescription("2 messages need attention");
    expect(outbox).not.toHaveAttribute("aria-current");
    outbox.focus();
    await user.keyboard("{Enter}");
    expect(onSelect).toHaveBeenCalledOnce();
    expect(onSelectFolder).not.toHaveBeenCalled();

    rerender(
      <MailSidebar
        accounts={accounts.map((account) =>
          account.id === "first"
            ? { ...account, outbox: { selected: true, attentionCount: 0, onSelect } }
            : account,
        )}
        onSelectFolder={onSelectFolder}
      />,
    );

    expect(outbox).toHaveAttribute("aria-current", "page");
    expect(outbox).not.toHaveAccessibleDescription();
  });

  it("shows each mailbox outbox separately and places it after drafts", async () => {
    const user = userEvent.setup();
    const openPrimaryOutbox = vi.fn();
    const openSecondaryOutbox = vi.fn();
    render(
      <MailSidebar
        accounts={[
          {
            id: "primary",
            address: "design@example.test",
            outbox: { selected: false, attentionCount: 1, onSelect: openPrimaryOutbox },
            folders: [
              { id: "sent", kind: "sent" },
              { id: "imap-drafts", kind: "drafts" },
              { id: "workspace-drafts", kind: "drafts", name: "Workspace drafts" },
              { id: "archive", kind: "archive" },
            ],
          },
          {
            id: "second",
            address: "updates@example.test",
            folders: [{ id: "drafts", kind: "drafts" }],
            outbox: { selected: false, attentionCount: 2, onSelect: openSecondaryOutbox },
          },
        ]}
        onSelectFolder={vi.fn()}
      />,
    );

    const primaryFolders = within(screen.getByRole("list", { name: "design@example.test" }));
    const outboxRow = primaryFolders.getByRole("button", { name: "Outbox" }).closest("li");
    expect(outboxRow?.previousElementSibling).toHaveTextContent("Workspace drafts");
    expect(outboxRow?.nextElementSibling).toHaveTextContent("Archive");

    await user.click(screen.getByRole("button", { name: "design@example.test" }));
    expect(screen.queryByRole("button", { name: "Workspace drafts" })).toBeNull();
    const collapsedFolders = within(screen.getByRole("list", { name: "design@example.test" }));
    expect(collapsedFolders.getByRole("button", { name: "Outbox" })).toHaveAccessibleDescription(
      "1 message needs attention",
    );
    await user.click(screen.getByRole("button", { name: "updates@example.test" }));
    const secondaryFolders = within(screen.getByRole("list", { name: "updates@example.test" }));
    const secondaryOutbox = secondaryFolders.getByRole("button", { name: "Outbox" });
    expect(secondaryOutbox).toHaveAccessibleDescription("2 messages need attention");
    expect(secondaryOutbox.closest("li")?.previousElementSibling).toHaveTextContent("Drafts");
    await user.click(secondaryOutbox);
    expect(openSecondaryOutbox).toHaveBeenCalledOnce();
    expect(openPrimaryOutbox).not.toHaveBeenCalled();
  });

  it("distinguishes loading, failed refresh and an empty catalog", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    const onSelectFolder = vi.fn();
    const { rerender } = render(
      <MailSidebar accounts={[]} loading onSelectFolder={onSelectFolder} />,
    );

    expect(screen.getByText("Loading mailboxes…")).toBeVisible();
    rerender(
      <MailSidebar
        accounts={accounts}
        error="Could not load mailboxes."
        onRetry={onRetry}
        onSelectFolder={onSelectFolder}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load mailboxes.");
    expect(screen.getByRole("button", { name: "Inbox" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledOnce();

    rerender(<MailSidebar accounts={[]} onSelectFolder={onSelectFolder} />);
    expect(screen.getByText("No mailboxes connected")).toBeVisible();
  });

  it("discloses mailboxes and submits the matching account for a shared folder ID", async () => {
    const user = userEvent.setup();
    const select = vi.fn();
    render(
      <MailSidebar
        accounts={accounts}
        activeAccountId="first"
        activeFolderId="inbox"
        onSelectFolder={select}
        onCompose={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Inbox" })).toHaveAttribute("aria-current", "page");
    const second = screen.getByRole("button", { name: "updates@example.test" });
    expect(second).toHaveAttribute("aria-expanded", "false");
    second.focus();
    await user.keyboard("{Enter}");
    expect(second).toHaveAttribute("aria-expanded", "true");
    const inboxButtons = screen.getAllByRole("button", { name: "Inbox" });
    expect(inboxButtons).toHaveLength(2);
    const secondInbox = inboxButtons[1];
    if (secondInbox == null) throw new Error("Expected two inbox buttons");
    await user.click(secondInbox);
    expect(select).toHaveBeenCalledExactlyOnceWith("second", "inbox");
  });

  it("reports folders visible in the sidebar while scrolling, disclosing and leaving mail", async () => {
    type Entry = Pick<IntersectionObserverEntry, "target" | "isIntersecting" | "intersectionRatio">;
    const user = userEvent.setup();
    const onVisibleFoldersChange = vi.fn();
    const observe = vi.fn<(target: Element) => void>();
    const disconnect = vi.fn();
    const configure = vi.fn();
    let update: ((entries: Entry[]) => void) | undefined;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe = observe;
        disconnect = disconnect;
        takeRecords = () => [];

        constructor(callback: (entries: Entry[]) => void, options: IntersectionObserverInit) {
          update = callback;
          configure(options);
        }
      },
    );

    try {
      const { unmount } = render(
        <MailSidebar
          accounts={accounts.map((account) =>
            account.id === "second"
              ? { ...account, folders: [{ id: "research", kind: "custom", name: "Research" }] }
              : account,
          )}
          onSelectFolder={vi.fn()}
          onVisibleFoldersChange={onVisibleFoldersChange}
        />,
      );
      expect(configure).toHaveBeenCalledWith(
        expect.objectContaining({ root: screen.getByRole("navigation", { name: "Mail folders" }) }),
      );
      const inbox = screen.getByRole("button", { name: "Inbox" }).closest("li");
      const research = observe.mock.calls.find(([row]) => row.textContent === "Research")?.[0];
      const second = screen.getByRole("button", { name: "updates@example.test" });
      if (inbox == null || research == null || update == null) {
        throw new Error("Expected both folders to be observed");
      }
      const publishIntersection = (target: Element, isIntersecting: boolean) =>
        act(() =>
          update?.([{ target, isIntersecting, intersectionRatio: isIntersecting ? 1 : 0 }]),
        );

      publishIntersection(inbox, true);
      expect(onVisibleFoldersChange).toHaveBeenLastCalledWith([
        { accountId: "first", folderId: "inbox" },
      ]);

      expect(research).not.toBeVisible();
      await user.click(second);
      expect(research).toBeVisible();
      publishIntersection(research, true);
      expect(onVisibleFoldersChange).toHaveBeenLastCalledWith([
        { accountId: "first", folderId: "inbox" },
        { accountId: "second", folderId: "research" },
      ]);

      publishIntersection(inbox, false);
      expect(onVisibleFoldersChange).toHaveBeenLastCalledWith([
        { accountId: "second", folderId: "research" },
      ]);

      await user.click(second);
      expect(research).not.toBeVisible();
      publishIntersection(research, false);
      expect(onVisibleFoldersChange).toHaveBeenLastCalledWith([]);

      await user.click(second);
      publishIntersection(research, true);
      unmount();
      expect(disconnect).toHaveBeenCalledOnce();
      expect(onVisibleFoldersChange).toHaveBeenLastCalledWith([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("creates a folder with the trimmed name", async () => {
    const user = userEvent.setup();
    const create = vi.fn();
    render(
      <MailSidebar
        accounts={accounts}
        onSelectFolder={vi.fn()}
        onCompose={vi.fn()}
        onCreateFolder={create}
      />,
    );
    await user.click(screen.getByRole("button", { name: "New folder" }));
    await user.type(screen.getByRole("textbox", { name: "Folder name" }), "  Research ");
    await user.keyboard("{Enter}");
    expect(create).toHaveBeenCalledExactlyOnceWith("first", "Research");
  });

  it("renames custom folders and shows the delete rejection without clearing the folder", async () => {
    const user = userEvent.setup();
    const renameFolder = vi.fn().mockResolvedValue(undefined);
    const deleteFolder = vi
      .fn()
      .mockResolvedValue("Move the messages out of this folder before deleting it.");
    const onSelectFolder = vi.fn();
    render(
      <MailSidebar
        accounts={[
          {
            id: "first",
            address: "design@example.test",
            folders: [
              { id: "custom", kind: "custom", name: "Research" },
              { id: "trash", kind: "trash" },
            ],
          },
        ]}
        activeAccountId="first"
        activeFolderId="custom"
        onSelectFolder={onSelectFolder}
        folderActions={{ rename: renameFolder, delete: deleteFolder }}
      />,
    );

    expect(screen.queryByRole("button", { name: "Empty Trash" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Actions for Research" }));
    await user.click(screen.getByRole("menuitem", { name: "Rename" }));
    const input = screen.getByRole("textbox", { name: "Folder name" });
    expect(input).toHaveValue("Research");
    await user.clear(input);
    await user.type(input, "Projects");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(renameFolder).toHaveBeenCalledExactlyOnceWith("first", "custom", "Projects");

    await user.click(screen.getByRole("button", { name: "Actions for Research" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(deleteFolder).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Delete Research" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(deleteFolder).toHaveBeenCalledExactlyOnceWith("first", "custom");
    expect(screen.getByRole("alert")).toHaveTextContent("Move the messages out of this folder");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Research" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(onSelectFolder).not.toHaveBeenCalled();
  });
});
