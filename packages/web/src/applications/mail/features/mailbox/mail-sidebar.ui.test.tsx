import { act, render, screen } from "@testing-library/react";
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

  it("creates a folder and requests confirmation before emptying Trash", async () => {
    const user = userEvent.setup();
    const create = vi.fn();
    const clear = vi.fn();
    render(
      <MailSidebar
        accounts={accounts}
        onSelectFolder={vi.fn()}
        onCompose={vi.fn()}
        onCreateFolder={create}
        onClearFolder={clear}
      />,
    );
    await user.click(screen.getByRole("button", { name: "New folder" }));
    await user.type(screen.getByRole("textbox", { name: "Folder name" }), "  Research ");
    await user.keyboard("{Enter}");
    expect(create).toHaveBeenCalledExactlyOnceWith("first", "Research");

    await user.click(screen.getByRole("button", { name: "Empty Trash" }));
    expect(clear).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Empty Trash" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Empty" }));
    expect(clear).toHaveBeenCalledExactlyOnceWith("first", "trash");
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

    expect(screen.getByRole("button", { name: "Empty Trash" })).toBeDisabled();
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
