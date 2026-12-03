import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { setLocale } from "~/i18n/i18n";
import type { WorkspaceMailMessageDto } from "~/shared/api/mail-messages.api";
import { createMailMessageActions } from "../../model/messages/mail-message-actions.model";
import { createMailMessages } from "../../model/messages/mail-messages.model";
import { useMailActionProps } from "../actions/mail-action-props.hook";
import { MailList } from "./mail-list.ui";
import { useMailListProps } from "./mailbox-props.hook";
import type { Mailbox, MailDestination } from "../../model/mailboxes/mailboxes.model";

const owner = {
  accountId: "workspace",
  instanceId: "instance",
  organizationId: "example.test",
  organizationOrigin: "https://example.test",
  projectId: "11111111-1111-4111-8111-111111111111",
  userUuid: "22222222-2222-4222-8222-222222222222",
};
const inbox = {
  externalAccountUuid: "33333333-3333-4333-8333-333333333333",
  folderUuid: "44444444-4444-4444-8444-444444444444",
};
const archive = {
  externalAccountUuid: "55555555-5555-4555-8555-555555555555",
  folderUuid: "66666666-6666-4666-8666-666666666666",
};
const now = new Date(2026, 11, 2, 12);
const importedAt = new Date(2026, 11, 2, 11).toISOString();
const sentEarlier = new Date(2026, 11, 1, 8);
const nextMarker = "77777777-7777-4777-8777-777777777777";
const dto: WorkspaceMailMessageDto = {
  uuid: nextMarker,
  project_id: owner.projectId,
  folder_uuid: inbox.folderUuid,
  external_account_uuid: inbox.externalAccountUuid,
  created_at: importedAt,
  updated_at: importedAt,
  sent_at: importedAt,
  from_address: "sender@example.test",
  to_addresses: [],
  cc_addresses: [],
  bcc_addresses: [],
  subject: "Other message",
  payload: { kind: "multipart", parts: [] },
  attachment_urns: [],
  read: false,
  starred: false,
  draft: false,
  delivery_status: "received",
};
const unreadItem = {
  ...dto,
  uuid: "88888888-8888-4888-8888-888888888888",
  created_at: importedAt.replace(".000Z", ".000001Z"),
  sent_at: sentEarlier.toISOString(),
  subject: "Imported later",
  payload: {
    kind: "multipart",
    parts: [{ kind: "html", content: "<p>Preview</p><p>Details</p><script>unexpected</script>" }],
  },
} satisfies WorkspaceMailMessageDto;

afterEach(() => {
  useWorkspaceAuthStore.getState().clear();
  vi.unstubAllGlobals();
});

function startSession() {
  setLocale("en");
  const auth = useWorkspaceAuthStore.getState();
  auth.setSession({
    ...owner,
    accessToken: "fixture-access-token",
    expiresAtMs: Date.now() + 3_600_000,
    login: "owner@example.test",
    profile: {
      uuid: owner.userUuid,
      username: "owner",
      firstName: null,
      lastName: null,
      email: null,
    },
  });
  return auth.getCurrentRuntimeContext;
}

function messagePage(items: WorkspaceMailMessageDto[], marker?: string): Response {
  const headers = new Headers({ "X-Pagination-Limit": "20" });
  if (marker != null) headers.set("X-Pagination-Marker", marker);
  return Response.json(items, { headers });
}

it("keeps creation order and unread status, reopens a warm folder and retries its continuation", async () => {
  const getRuntimeContext = startSession();
  const messages = createMailMessages(owner, getRuntimeContext, {
    getAccess: () => "allowed",
    subscribe: () => () => {},
  });
  const fetchImpl = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(messagePage([unreadItem, dto], nextMarker))
    .mockResolvedValueOnce(messagePage([]))
    .mockResolvedValueOnce(Response.json({}, { status: 500 }))
    .mockResolvedValueOnce(messagePage([]));
  vi.stubGlobal("fetch", fetchImpl);
  let showBoundary: (() => void) | undefined;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        showBoundary = () => callback([{ isIntersecting: true }]);
      }
      observe() {}
      disconnect() {}
    },
  );
  const user = userEvent.setup();
  const onOpenMessage = vi.fn();

  function Folder({ destination }: Readonly<{ destination: MailDestination }>) {
    const list = useMailListProps(messages, destination, {
      runtimeGeneration: getRuntimeContext()?.runtimeGeneration ?? 0,
      title: "Folder",
      selectedIds: new Set<string>(),
      onSelectionChange: vi.fn(),
      onOpenMessage,
    });
    return <MailList {...list} now={now} />;
  }

  const { rerender } = render(<Folder destination={inbox} />);
  expect(screen.getByText("Loading messages…")).toBeVisible();
  const first = await screen.findByRole("button", { name: /Unread: Imported later/ });
  const group = screen.getByRole("region", { name: "Today" });
  expect(within(group).getAllByRole("button", { name: /^Unread:/ })[0]).toBe(first);
  expect(first).toHaveTextContent(
    new Intl.DateTimeFormat("en", { hour: "2-digit", minute: "2-digit" }).format(sentEarlier),
  );
  expect(screen.getByText("Preview Details")).toBeVisible();
  expect(screen.queryByText("unexpected")).not.toBeInTheDocument();
  await user.click(first);
  expect(onOpenMessage).toHaveBeenCalledExactlyOnceWith(unreadItem.uuid);
  expect(messages.getMessage(unreadItem.uuid)?.message.read).toBe(false);

  rerender(<Folder destination={archive} />);
  expect(await screen.findByText("This folder is empty")).toBeVisible();
  rerender(<Folder destination={inbox} />);
  expect(screen.getByRole("button", { name: /Unread: Imported later/ })).toBeVisible();
  expect(fetchImpl).toHaveBeenCalledTimes(2);

  act(() => showBoundary?.());
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not load more messages.");
  expect(screen.getByRole("button", { name: /Unread: Imported later/ })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Retry" }));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(fetchImpl).toHaveBeenCalledTimes(4);
  expect(fetchImpl.mock.calls[2]?.[0]).toContain(`page_marker=${nextMarker}`);
  expect(fetchImpl.mock.calls[3]?.[0]).toBe(fetchImpl.mock.calls[2]?.[0]);
});

it("moves a fixed selection two at a time and retries only the failed message", async () => {
  const getRuntimeContext = startSession();
  const runtimeGeneration = getRuntimeContext()?.runtimeGeneration ?? 0;
  const archiveDestination = { ...inbox, folderUuid: archive.folderUuid };
  const mailbox: Mailbox = {
    uuid: inbox.externalAccountUuid,
    email: "owner@example.test",
    status: "active",
    errorDescription: null,
    unreadCount: 0,
    starred: { externalAccountUuid: inbox.externalAccountUuid, starred: true },
    folders: [
      { uuid: inbox.folderUuid, kind: "inbox", name: "Inbox", unread_count: 0 },
      { uuid: archive.folderUuid, kind: "archive", name: "Archive", unread_count: 0 },
    ],
  };
  const third = { ...dto, uuid: "99999999-9999-4999-8999-999999999999", subject: "Move failed" };
  const fourth = { ...dto, uuid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", subject: "Keep here" };
  const rows = new Map([dto, unreadItem, third, fourth].map((row) => [row.uuid, row]));
  const posted: string[] = [];
  const checked: string[] = [];
  const releaseFirst = Promise.withResolvers<void>();
  let rejectThird = true;
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input, owner.organizationOrigin);
      if (url.pathname.endsWith("/messages/")) {
        const folder = url.searchParams.get("folder_uuid");
        return messagePage([...rows.values()].filter(({ folder_uuid }) => folder_uuid === folder));
      }
      const id = url.pathname.split("/messages/")[1]?.split("/")[0] ?? "";
      const row = rows.get(id);
      if (row == null) return new Response(null, { status: 404 });
      if (init?.method !== "POST") {
        checked.push(id);
        return Response.json(row);
      }
      posted.push(id);
      if (id === dto.uuid) await releaseFirst.promise;
      if (id === third.uuid && rejectThird) return Response.json({}, { status: 422 });
      const moved = { ...row, folder_uuid: archive.folderUuid, updated_at: now.toISOString() };
      rows.set(id, moved);
      if (id === unreadItem.uuid) throw new TypeError("Lost response");
      return Response.json(moved);
    }),
  );
  const messages = createMailMessages(owner, getRuntimeContext, {
    getAccess: () => "allowed",
    subscribe: () => () => {},
  });
  const actions = createMailMessageActions(
    messages,
    { getMailbox: () => mailbox },
    getRuntimeContext,
  );
  await Promise.all([messages.refreshFolder(inbox), messages.refreshFolder(archiveDestination)]);

  function Inbox() {
    const [selectedIds, onSelectionChange] = useState<ReadonlySet<string>>(() => new Set());
    const list = useMailListProps(messages, inbox, {
      runtimeGeneration,
      title: "Inbox",
      selectedIds,
      onSelectionChange,
      onOpenMessage: vi.fn(),
    });
    const { listActions } = useMailActionProps(
      messages,
      actions,
      selectedIds,
      null,
      null,
      runtimeGeneration,
    );
    return <MailList {...list} {...listActions} now={now} />;
  }

  const user = userEvent.setup();
  render(<Inbox />);
  await user.click(screen.getByRole("button", { name: "Select" }));
  for (const { subject } of [dto, unreadItem, third]) {
    await user.click(screen.getByRole("checkbox", { name: `Select ${subject}` }));
  }
  await user.click(screen.getByRole("button", { name: "Move to folder" }));
  await user.click(screen.getByRole("menuitem", { name: "Archive" }));
  await vi.waitFor(() => expect(checked).toEqual([unreadItem.uuid]));
  expect(posted).toEqual([dto.uuid, unreadItem.uuid]);

  await user.click(screen.getByRole("button", { name: "Done" }));
  await user.click(screen.getByRole("button", { name: "Select" }));
  await user.click(screen.getByRole("checkbox", { name: `Select ${fourth.subject}` }));
  releaseFirst.resolve();
  expect(await screen.findByText("Changed: 2. Failed: 1. Move failed")).toBeVisible();
  expect(messages.getWindowSnapshot(archiveDestination).page?.confirmedUuids).toEqual([
    unreadItem.uuid,
    dto.uuid,
  ]);
  expect(posted).toEqual([dto.uuid, unreadItem.uuid, third.uuid]);

  rejectThird = false;
  await user.click(screen.getByRole("button", { name: "Retry failed" }));
  expect(await screen.findByText("Changed: 3. Failed: 0.")).toBeVisible();
  expect(screen.getByRole("checkbox", { name: `Select ${fourth.subject}` })).toBeChecked();
  expect(checked).toEqual([unreadItem.uuid, third.uuid]);
  expect(posted).toEqual([dto.uuid, unreadItem.uuid, third.uuid, third.uuid]);
});
