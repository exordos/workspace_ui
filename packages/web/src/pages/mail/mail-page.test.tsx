import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Suspense } from "react";
import { MemoryRouter, Outlet, useLocation, useNavigationType } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { AuthenticatedAppRoutes, WebViewAppRoutes } from "~/app/app-route-definitions";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { setLocale } from "~/i18n/i18n";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import type {
  WorkspaceMailAccountDto,
  WorkspaceMailFolderDto,
} from "~/shared/api/mail-catalog.api";
import type { WorkspaceMailMessageDto } from "~/shared/api/mail-messages.api";
import { resetToastStateForTests, useToastStore } from "~/shared/lib/toast/toast.model";
import { ToastHost } from "~/shared/ui/toast";
import { createSession } from "~/test/workspace-session.fixture";

vi.mock("~/widgets/layout/layout.ui", () => ({ Layout: () => <Outlet /> }));
vi.mock("~/shared/lib/env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/shared/lib/env")>();
  return {
    ...actual,
    env: {
      ...actual.env,
      MAIL_PRESETS: JSON.stringify([
        {
          id: "fixture",
          name: "Fixture provider",
          imap: { host: "imap.preset.example.test", port: 993, tls: "implicit" },
          smtp: { host: "smtp.preset.example.test", port: 465, tls: "implicit" },
        },
      ]),
    },
  };
});

const owner = {
  accountId: "workspace",
  instanceId: "instance",
  organizationId: "example.test",
  organizationOrigin: "https://example.test",
  projectId: "11111111-1111-4111-8111-111111111111",
  userUuid: "22222222-2222-4222-8222-222222222222",
};
const accountUuid = "33333333-3333-4333-8333-333333333333";
const inboxUuid = "44444444-4444-4444-8444-444444444444";
const archiveUuid = "55555555-5555-4555-8555-555555555555";
const messageUuid = "66666666-6666-4666-8666-666666666666";
const draftFolderUuid = "77777777-7777-4777-8777-777777777777";
const savedDraftUuid = "88888888-8888-4888-8888-888888888888";
const account: WorkspaceMailAccountDto = {
  uuid: accountUuid,
  provider: "imap_smtp",
  settings: { email: "inbox@example.test" },
  disabled: false,
  status: "active",
  capabilities: ["mail"],
};
const folders: WorkspaceMailFolderDto[] = [
  {
    uuid: inboxUuid,
    external_account_uuid: accountUuid,
    name: "Inbox",
    kind: "inbox",
    unread_count: 0,
  },
  {
    uuid: archiveUuid,
    external_account_uuid: accountUuid,
    name: "Archive",
    kind: "archive",
    unread_count: 0,
  },
];
const message: WorkspaceMailMessageDto = {
  uuid: messageUuid,
  project_id: owner.projectId,
  folder_uuid: archiveUuid,
  external_account_uuid: accountUuid,
  created_at: "2026-12-01T10:00:00.001234Z",
  updated_at: "2026-12-01T10:00:00Z",
  from_address: "sender@example.test",
  to_addresses: [],
  cc_addresses: [],
  bcc_addresses: [],
  subject: "Archive letter",
  payload: { kind: "multipart", parts: [{ kind: "text", content: "Authorized body" }] },
  attachment_urns: [],
  read: true,
  starred: true,
  draft: false,
  delivery_status: "received",
};

function requestUrl(input: Parameters<typeof fetch>[0]): URL {
  if (input instanceof URL) return input;
  return new URL(typeof input === "string" ? input : input.url, owner.organizationOrigin);
}

function isDetailRequest(input: Parameters<typeof fetch>[0]): boolean {
  return requestUrl(input).pathname.endsWith(`/mail/messages/${messageUuid}`);
}

function messagePage(items: WorkspaceMailMessageDto[]): Response {
  return Response.json(items, { headers: { "X-Pagination-Limit": "20" } });
}

function installMailApi(folderResponse?: Promise<Response>, savedDraft?: WorkspaceMailMessageDto) {
  const fetchImpl = vi.fn<typeof fetch>(async (input) => {
    const url = requestUrl(input);
    if (url.pathname.endsWith("/external_accounts/")) return Response.json([account]);
    if (url.pathname.endsWith("/mail/folders/")) return folderResponse ?? Response.json(folders);
    if (url.pathname.endsWith(`/mail/messages/${messageUuid}`)) return Response.json(message);
    if (url.pathname.endsWith("/mail/drafts/"))
      return Response.json(savedDraft ? [savedDraft] : []);
    if (url.pathname.endsWith("/mail/messages/")) {
      if (url.searchParams.has("q")) return messagePage([]);
      const folder = url.searchParams.get("folder_uuid");
      if (folder === draftFolderUuid) {
        return messagePage([{ ...message, folder_uuid: folder, subject: "Imported IMAP draft" }]);
      }
      return messagePage(folder === inboxUuid ? [] : [message]);
    }
    throw new Error(`Unexpected request path: ${url.pathname}`);
  });
  vi.stubGlobal("fetch", fetchImpl);
  return fetchImpl;
}

function LocationProbe() {
  const { pathname, search, hash } = useLocation();
  const navigation = useNavigationType();
  return <output data-testid="mail-location">{`${navigation} ${pathname}${search}${hash}`}</output>;
}

function renderMail(path: string, withToasts = false) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Suspense fallback={null}>
        {path.startsWith("/webview/") ? (
          <WebViewAppRoutes />
        ) : (
          <AuthenticatedAppRoutes defaultMessengerRoute="/" />
        )}
      </Suspense>
      <LocationProbe />
      {withToasts ? <ToastHost /> : null}
    </MemoryRouter>,
  );
}

function currentLocation() {
  return screen.getByTestId("mail-location").textContent;
}

beforeAll(async () => {
  await import("./mail-page.ui");
});

beforeEach(() => {
  setLocale("en");
  window.localStorage.clear();
  useWorkspaceAuthStore.getState().setSession(
    createSession("owner", {
      ...owner,
      expiresAtMs: Date.now() + 3_600_000,
    }),
  );
});

afterEach(() => {
  cleanup();
  useWorkspaceAuthStore.getState().clear();
  vi.unstubAllGlobals();
});

it.each([false, true])("connects a mailbox with an existing catalog: %s", async (hasMailbox) => {
  vi.stubGlobal("indexedDB", undefined);
  const user = userEvent.setup();
  const added: WorkspaceMailAccountDto = {
    ...account,
    uuid: "99999999-9999-4999-8999-999999999999",
    settings: { email: "added@example.test" },
    status: "new",
  };
  const addedInbox: WorkspaceMailFolderDto = {
    uuid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    external_account_uuid: added.uuid,
    name: "Inbox",
    kind: "inbox",
    unread_count: 0,
  };
  let visibleAccounts = hasMailbox ? [account] : [];
  let visibleFolders = hasMailbox ? folders : [];
  const submit = vi.fn<(body: RequestInit["body"]) => Response>();
  if (hasMailbox) submit.mockReturnValueOnce(new Response(null, { status: 403 }));
  submit.mockImplementation(() => {
    visibleAccounts = [...visibleAccounts, added];
    return Response.json(added, { status: 201 });
  });
  const fetchImpl = vi.fn<typeof fetch>((input, init) => {
    const path = requestUrl(input).pathname;
    if (path.endsWith("/external_accounts/")) {
      return Promise.resolve(
        init?.method === "POST" ? submit(init.body) : Response.json(visibleAccounts),
      );
    }
    return Promise.resolve(Response.json(path.endsWith("/mail/folders/") ? visibleFolders : []));
  });
  vi.stubGlobal("fetch", fetchImpl);

  const path = "/org/example.test/mail";
  renderMail(hasMailbox ? `${path}?account=${accountUuid}&folder=${archiveUuid}` : path);
  const action = await screen.findByRole("button", { name: "Connect mailbox" });
  expect(action.closest("aside") != null).toBe(hasMailbox);
  if (hasMailbox) {
    const previous = action.closest("li")?.previousElementSibling;
    expect(previous).toHaveTextContent(account.settings.email);
  }
  await user.click(action);
  const dialog = within(screen.getByRole("dialog", { name: "Connect a mailbox" }));
  await user.click(dialog.getByRole("combobox", { name: "Email service" }));
  await user.click(dialog.getByRole("option", { name: "Custom" }));
  for (const [label, value] of [
    ["Email address", added.settings.email],
    ["Password", "fixture-password"],
    ["IMAP server", "imap.example.test"],
    ["SMTP server", "smtp.example.test"],
  ] as const) {
    fireEvent.change(dialog.getByLabelText(label), { target: { value } });
  }

  if (hasMailbox) {
    await user.click(dialog.getByText("Advanced settings"));
    fireEvent.change(dialog.getByLabelText("Username"), { target: { value: "fixture-user" } });
    fireEvent.change(dialog.getByLabelText("SMTP port"), { target: { value: "587" } });
    await user.click(dialog.getByRole("combobox", { name: "SMTP encryption" }));
    await user.click(dialog.getByRole("option", { name: "STARTTLS" }));
  }
  await user.click(dialog.getByRole("button", { name: "Connect" }));
  if (hasMailbox) {
    expect(await dialog.findByRole("alert")).toHaveTextContent("You do not have permission");
    expect(dialog.getByLabelText("Password")).toHaveValue("fixture-password");
    await user.click(dialog.getByRole("button", { name: "Connect" }));
  }

  await screen.findByText("Connecting…");
  expect(screen.queryByRole("dialog", { name: "Connect a mailbox" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: added.settings.email })).toBeVisible();
  expect(submit).toHaveBeenLastCalledWith(
    JSON.stringify({
      provider: "imap_smtp",
      settings: {
        email: added.settings.email,
        password: "fixture-password",
        username: hasMailbox ? "fixture-user" : undefined,
        imap: { host: "imap.example.test", port: 993, tls: "implicit" },
        smtp: {
          host: "smtp.example.test",
          port: hasMailbox ? 587 : 465,
          tls: hasMailbox ? "starttls" : "implicit",
        },
      },
    }),
  );

  visibleAccounts = visibleAccounts.map((item) =>
    item === added ? { ...item, status: "active" } : item,
  );
  visibleFolders = [...visibleFolders, addedInbox];
  await act(() => {
    window.dispatchEvent(new Event("focus"));
    return Promise.resolve();
  });
  const expectedFolder = hasMailbox ? archiveUuid : addedInbox.uuid;
  await waitFor(() => expect(currentLocation()).toContain(`folder=${expectedFolder}`));
  await waitFor(() => expect(screen.queryByText("Connecting…")).not.toBeInTheDocument());
});

it("requires the address to delete a collapsed mailbox and keeps other mail open", async () => {
  vi.stubGlobal("indexedDB", undefined);
  const user = userEvent.setup();
  const failed: WorkspaceMailAccountDto = {
    ...account,
    uuid: "99999999-9999-4999-8999-999999999999",
    settings: { email: "failed@example.test" },
    status: "error",
  };
  let visibleAccounts = [account, failed];
  const remove = vi
    .fn<(init?: RequestInit) => Response>()
    .mockReturnValueOnce(new Response(null, { status: 400 }))
    .mockImplementation(() => {
      visibleAccounts = [account];
      return new Response(null, { status: 204 });
    });
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>((input, init) => {
      const path = requestUrl(input).pathname;
      if (path.endsWith(`/external_accounts/${failed.uuid}`)) return Promise.resolve(remove(init));
      if (path.endsWith("/external_accounts/"))
        return Promise.resolve(Response.json(visibleAccounts));
      return Promise.resolve(Response.json(path.endsWith("/mail/folders/") ? folders : []));
    }),
  );
  const path = `/org/example.test/mail?account=${accountUuid}&folder=${archiveUuid}`;
  renderMail(path);
  const menu = await screen.findByRole("button", {
    name: "Mailbox actions for failed@example.test",
  });
  const openDialog = async () => {
    await user.click(menu);
    await user.click(screen.getByRole("menuitem", { name: "Delete connection" }));
    return within(await screen.findByRole("dialog", { name: "Delete connection" }));
  };
  expect(screen.getByRole("button", { name: failed.settings.email })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  let dialog = await openDialog();
  const input = dialog.getByRole("textbox", { name: "Confirm email address" });
  expect(input).toHaveFocus();
  await user.type(input, "different@example.test{Enter}");
  expect(dialog.getByRole("button", { name: "Delete connection" })).toBeDisabled();
  expect(remove).not.toHaveBeenCalled();
  await user.click(dialog.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(menu).toHaveFocus());

  dialog = await openDialog();
  const confirmation = dialog.getByRole("textbox", { name: "Confirm email address" });
  expect(confirmation).toHaveValue("");
  await user.type(confirmation, ` ${failed.settings.email} `);
  await user.click(dialog.getByRole("button", { name: "Delete connection" }));
  expect(await dialog.findByRole("alert")).toHaveTextContent("Could not delete connection");
  expect(screen.getByText(failed.settings.email)).toBeInTheDocument();
  expect(remove).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ method: "DELETE" }));

  await user.click(dialog.getByRole("button", { name: "Delete connection" }));
  await waitFor(() => expect(screen.queryByText(failed.settings.email)).not.toBeInTheDocument());
  expect(currentLocation()).toContain(`folder=${archiveUuid}`);
});

it.each([false, true])(
  "disconnects the selected mailbox when another is available: %s",
  async (hasOther) => {
    vi.stubGlobal("indexedDB", undefined);
    const user = userEvent.setup();
    const other: WorkspaceMailAccountDto = {
      ...account,
      uuid: "99999999-9999-4999-8999-999999999999",
      settings: { email: "other@example.test" },
    };
    const otherInbox = {
      uuid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      external_account_uuid: other.uuid,
      name: "Inbox",
      kind: "inbox",
      unread_count: 0,
    } satisfies WorkspaceMailFolderDto;
    let current = account;
    const remove = vi.fn<(init?: RequestInit) => Response>(() => {
      current = { ...account, disabled: true };
      return Response.json(current);
    });
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>((input, init) => {
        const path = requestUrl(input).pathname;
        if (path.endsWith(`/external_accounts/${accountUuid}`))
          return Promise.resolve(remove(init));
        if (path.endsWith("/external_accounts/")) {
          return Promise.resolve(Response.json(hasOther ? [current, other] : [current]));
        }
        return Promise.resolve(
          Response.json(
            path.endsWith("/mail/folders/") ? [...folders, ...(hasOther ? [otherInbox] : [])] : [],
          ),
        );
      }),
    );
    const path = "/org/example.test/mail";
    renderMail(`${path}?account=${accountUuid}&folder=${archiveUuid}`);
    await user.click(
      await screen.findByRole("button", { name: `Mailbox actions for ${account.settings.email}` }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Disconnect mailbox" }));
    const dialog = within(screen.getByRole("dialog", { name: "Disconnect mailbox" }));
    expect(dialog.queryByRole("textbox")).not.toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Disconnect mailbox" }));
    expect(remove).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ disabled: true }),
      }),
    );
    const expected = hasOther ? `${path}?account=${other.uuid}&folder=${otherInbox.uuid}` : path;
    await waitFor(() => expect(currentLocation()).toBe(`REPLACE ${expected}`));
    expect(screen.queryByText(account.settings.email)).not.toBeInTheDocument();
    if (!hasOther)
      expect(await screen.findByText("Connect a mailbox to get started")).toBeVisible();
  },
);

it.each(["/mail", "/org/example.test/mail", "/webview/mail", "/webview/org/example.test/mail"])(
  "opens native mail and replaces the initial destination on %s",
  async (path) => {
    installMailApi();
    renderMail(`${path}?webview=1#reading`);

    await screen.findByRole("region", { name: "Mail" });
    await waitFor(() =>
      expect(currentLocation()).toBe(
        `REPLACE ${path}?webview=1&account=${accountUuid}&folder=${inboxUuid}#reading`,
      ),
    );
    expect(screen.queryByTitle("Mail")).not.toBeInTheDocument();
  },
);

it("restores the owner’s last folder and gives an explicit link priority", async () => {
  installMailApi();
  const key = `workspace-last-mail-destination:${workspaceRuntimeOwnerKey(owner)}`;
  const archive = `?account=${accountUuid}&folder=${archiveUuid}`;
  const inbox = `?account=${accountUuid}&folder=${inboxUuid}`;
  localStorage.setItem(key, archive);
  const first = renderMail("/mail");
  await waitFor(() => expect(currentLocation()).toContain(archive));
  first.unmount();
  renderMail(`/mail${inbox}`);
  await waitFor(() => expect(localStorage.getItem(key)).toBe(inbox));
  expect(currentLocation()).toContain(inbox);
});

it("keeps a manual unread mark until reopening a cached starred message", async () => {
  const fetchImpl = installMailApi();
  const serve = fetchImpl.getMockImplementation();
  if (serve == null) throw new Error("Expected the fixture Mail API");
  const readWrites: boolean[] = [];
  fetchImpl.mockImplementation(async (input, init) => {
    const path = requestUrl(input).pathname;
    if (path.endsWith(`/mail/folders/${archiveUuid}`)) return Response.json(folders[1]);
    const flag = /\/actions\/(read|unread)\/invoke$/.exec(path)?.[1];
    if (flag == null) return serve(input, init);
    const read = flag === "read";
    readWrites.push(read);
    return Response.json({
      ...message,
      read,
      updated_at: `2026-12-01T10:0${readWrites.length}:00Z`,
    });
  });
  const user = userEvent.setup();
  renderMail("/org/example.test/mail");
  await waitFor(() => expect(currentLocation()).toContain(`folder=${inboxUuid}`));

  await user.click(screen.getByRole("button", { name: "Archive" }));
  expect(currentLocation()).toBe(
    `PUSH /org/example.test/mail?account=${accountUuid}&folder=${archiveUuid}`,
  );
  await user.click(screen.getByRole("button", { name: "Starred" }));
  const starred = `/org/example.test/mail?account=${accountUuid}&view=starred`;
  expect(currentLocation()).toBe(`PUSH ${starred}`);
  await user.click(await screen.findByRole("button", { name: /Archive letter from/ }));

  const reader = await screen.findByRole("article", { name: "sender@example.test" });
  expect(within(reader).getByText("Authorized body")).toBeVisible();
  expect(currentLocation()).toBe(`PUSH ${starred}&message=${messageUuid}`);
  expect(readWrites).toEqual([]);
  await user.click(screen.getByRole("button", { name: "Mark as unread" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Mark as read" })).toBeEnabled());
  expect(readWrites).toEqual([false]);
  await user.click(screen.getByRole("button", { name: "Back to messages" }));
  expect(currentLocation()).toBe(`POP ${starred}`);
  await user.click(await screen.findByRole("button", { name: /Unread: Archive letter from/ }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Mark as unread" })).toBeEnabled());
  expect(readWrites).toEqual([false, true]);
  expect(fetchImpl.mock.calls.some(([input]) => isDetailRequest(input))).toBe(false);
});

it("marks a mixed selection as read and reconciles the folder badge", async () => {
  const fetchImpl = installMailApi();
  const other = {
    ...message,
    uuid: "99999999-9999-4999-8999-999999999999",
    subject: "Unread letter",
    read: false,
  };
  const replies = Promise.withResolvers<void>();
  const requested: string[] = [];
  const folder = { ...folders[1]!, unread_count: 1 };
  fetchImpl.mockImplementation(async (input, init) => {
    const path = requestUrl(input).pathname;
    if (path.endsWith("/external_accounts/")) return Response.json([account]);
    if (path.endsWith("/mail/folders/")) return Response.json([folders[0], folder]);
    if (path.endsWith(`/mail/folders/${archiveUuid}`))
      return Response.json({ ...folder, unread_count: 0 });
    if (path.endsWith("/mail/messages/")) return messagePage([message, other]);
    if (init?.method === "POST" && path.endsWith("/actions/read/invoke")) {
      requested.push(path);
      await replies.promise;
      return Response.json(
        path.includes(other.uuid)
          ? { ...other, read: true, updated_at: "2026-12-01T10:01:00Z" }
          : message,
      );
    }
    throw new Error(`Unexpected request path: ${path}`);
  });
  const user = userEvent.setup();
  renderMail(`/org/example.test/mail?account=${accountUuid}&folder=${archiveUuid}`);
  const archive = await screen.findByTitle("Archive");
  expect(within(archive).getByText("1")).toBeVisible();
  await screen.findByRole("button", { name: /Unread: Unread letter from/ });
  await user.click(screen.getByRole("checkbox", { name: "Select Archive letter" }));
  await user.click(screen.getByRole("checkbox", { name: "Select Unread letter" }));
  const markRead = screen.getByRole("button", { name: "Mark as read" });
  await user.click(markRead);

  expect(markRead).toBeDisabled();
  expect(screen.getByText("Applying changes…")).toBeVisible();
  expect(requested).toEqual([
    `/api/workspace/v1/mail/messages/${messageUuid}/actions/read/invoke`,
    `/api/workspace/v1/mail/messages/${other.uuid}/actions/read/invoke`,
  ]);
  replies.resolve();

  expect(await screen.findByRole("button", { name: "Mark as unread" })).toBeEnabled();
  await waitFor(() => expect(within(archive).queryByText("1")).not.toBeInTheDocument());
  expect(
    screen.getByRole("button", { name: "Unread letter from sender@example.test" }),
  ).toBeVisible();
});

it("checks a lost flag response through GET and keeps the reader open on rejection", async () => {
  const fetchImpl = installMailApi();
  const serve = fetchImpl.getMockImplementation();
  if (serve == null) throw new Error("Expected the fixture Mail API");
  let current = { ...message, read: false };
  let markReadAttempts = 0;
  fetchImpl.mockImplementation(async (input, init) => {
    const url = requestUrl(input);
    const path = url.pathname;
    if (path.endsWith("/actions/unstar/invoke")) {
      current = { ...current, starred: false, updated_at: "2026-12-01T10:01:00Z" };
      throw new TypeError("Lost response");
    }
    if (path.endsWith("/actions/read/invoke")) {
      markReadAttempts++;
      return Response.json({}, { status: 400 });
    }
    if (path.endsWith(`/mail/folders/${archiveUuid}`)) return Response.json(folders[1]);
    if (isDetailRequest(input)) return Response.json(current);
    if (path.endsWith("/mail/messages/") && url.searchParams.has("starred")) {
      return messagePage(current.starred ? [current] : []);
    }
    return serve(input, init);
  });
  const user = userEvent.setup();
  renderMail(`/org/example.test/mail?account=${accountUuid}&view=starred`);
  await user.click(await screen.findByRole("button", { name: /Archive letter from/ }));
  const reader = await screen.findByRole("article", { name: "sender@example.test" });
  expect(within(reader).getByText("Authorized body")).toBeVisible();
  expect(markReadAttempts).toBe(1);

  await user.click(screen.getByRole("button", { name: "Remove from Starred" }));
  expect(await screen.findByRole("button", { name: "Add to Starred" })).toBeEnabled();
  expect(fetchImpl.mock.calls.filter(([input]) => isDetailRequest(input))).toHaveLength(1);

  const markRead = screen.getByRole("button", { name: "Mark as read" });
  await user.click(markRead);
  await waitFor(() => expect(markRead).toBeEnabled());
  expect(markReadAttempts).toBe(2);
  expect(within(reader).getByText("Authorized body")).toBeVisible();
  expect(fetchImpl.mock.calls.filter(([input]) => isDetailRequest(input))).toHaveLength(1);

  await user.click(screen.getByRole("button", { name: "Back to messages" }));
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: /Archive letter from/ })).not.toBeInTheDocument(),
  );
});

it("starts the cold detail with the catalog and replaces the link only after approval", async () => {
  vi.stubGlobal("indexedDB", undefined);
  const blocked = Promise.withResolvers<Response>();
  const fetchImpl = installMailApi(blocked.promise);
  const serve = fetchImpl.getMockImplementation();
  if (serve == null) throw new Error("Expected the fixture Mail API");
  let markReadAttempts = 0;
  fetchImpl.mockImplementation(async (input, init) => {
    const path = requestUrl(input).pathname;
    if (isDetailRequest(input)) return Response.json({ ...message, read: false });
    if (path.endsWith("/actions/read/invoke")) {
      markReadAttempts++;
      return Response.json({ ...message, updated_at: "2026-12-01T10:01:00Z" });
    }
    if (path.endsWith(`/mail/folders/${archiveUuid}`)) return Response.json(folders[1]);
    return serve(input, init);
  });
  const user = userEvent.setup();
  const path = "/webview/org/example.test/mail";
  renderMail(`${path}?message=${messageUuid}&webview=1#reading`);

  await waitFor(() =>
    expect(fetchImpl.mock.calls.some(([input]) => isDetailRequest(input))).toBe(true),
  );
  expect(await screen.findByText("Local mail storage is unavailable")).toHaveAttribute(
    "role",
    "status",
  );
  expect(screen.queryByText("Authorized body")).not.toBeInTheDocument();
  expect(markReadAttempts).toBe(0);
  expect(currentLocation()).toBe(`POP ${path}?message=${messageUuid}&webview=1#reading`);

  await act(async () => {
    blocked.resolve(Response.json(folders));
    await blocked.promise;
  });
  const reader = await screen.findByRole("article", { name: "sender@example.test" });
  expect(within(reader).getByText("Authorized body")).toBeVisible();
  await waitFor(() =>
    expect(currentLocation()).toBe(
      `REPLACE ${path}?webview=1&account=${accountUuid}&folder=${archiveUuid}&message=${messageUuid}#reading`,
    ),
  );
  expect(fetchImpl.mock.calls.filter(([input]) => isDetailRequest(input))).toHaveLength(1);
  expect(markReadAttempts).toBe(1);
  await user.click(screen.getByRole("button", { name: "Back to messages" }));
  expect(currentLocation()).toBe(
    `REPLACE ${path}?webview=1&account=${accountUuid}&folder=${archiveUuid}#reading`,
  );
});

it("refreshes the open folder and letter on network recovery and focus", async () => {
  vi.stubGlobal("indexedDB", undefined);
  const fetchImpl = installMailApi();
  const serve = fetchImpl.getMockImplementation();
  if (serve == null) throw new Error("Expected the fixture Mail API");
  const page = renderMail(
    `/org/example.test/mail?account=${accountUuid}&folder=${archiveUuid}&message=${messageUuid}`,
  );
  const reader = await screen.findByRole("article", { name: "sender@example.test" });
  await waitFor(() =>
    expect(
      fetchImpl.mock.calls.some(([input]) => {
        const url = requestUrl(input);
        return url.pathname.endsWith("/mail/messages/") && !url.searchParams.has("q");
      }),
    ).toBe(true),
  );

  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  try {
    fetchImpl.mockClear();
    await act(() => {
      window.dispatchEvent(new Event("focus"));
      return Promise.resolve();
    });
    expect(fetchImpl).not.toHaveBeenCalled();

    online.mockReturnValue(true);
    for (const event of ["online", "focus"]) {
      const release = Promise.withResolvers<void>();
      fetchImpl.mockClear();
      fetchImpl.mockImplementation(async (...args) => {
        await release.promise;
        return serve(...args);
      });
      await act(() => {
        window.dispatchEvent(new Event(event));
        window.dispatchEvent(new Event(event));
        return Promise.resolve();
      });
      try {
        await waitFor(() =>
          expect(
            fetchImpl.mock.calls
              .map(([input]) => {
                const url = requestUrl(input);
                return url.searchParams.has("q") ? `${url.pathname}?outbox` : url.pathname;
              })
              .sort((left, right) => left.localeCompare(right)),
          ).toEqual([
            "/api/workspace/v1/external_accounts/",
            "/api/workspace/v1/mail/folders/",
            "/api/workspace/v1/mail/messages/",
            ...(event === "online" ? ["/api/workspace/v1/mail/messages/?outbox"] : []),
            `/api/workspace/v1/mail/messages/${messageUuid}`,
          ]),
        );
        expect(within(reader).getByText("Authorized body")).toBeVisible();
      } finally {
        await act(() => {
          release.resolve();
          return release.promise;
        });
      }
    }

    page.unmount();
    fetchImpl.mockClear();
    await act(() => {
      window.dispatchEvent(new Event("online"));
      return Promise.resolve();
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  } finally {
    online.mockRestore();
  }
});

it("holds an organization link until the active IAM owner matches", async () => {
  const fetchImpl = installMailApi();
  renderMail(`/org/other.example.test/mail?message=${messageUuid}`);

  await screen.findByRole("status", { name: "Loading…" });
  expect(screen.queryByRole("region", { name: "Mail" })).not.toBeInTheDocument();
  expect(fetchImpl).not.toHaveBeenCalled();
});

it("opens a new draft and recovers a closed local draft only for its Workspace owner", async () => {
  const user = userEvent.setup();
  const fetchImpl = installMailApi();
  const serve = fetchImpl.getMockImplementation();
  if (serve == null) throw new Error("Expected the fixture Mail API");
  let saved: WorkspaceMailMessageDto | undefined;
  const saveDraft = vi
    .fn((draft: WorkspaceMailMessageDto) => {
      saved = draft;
      return Response.json(draft, { status: 201 });
    })
    .mockReturnValueOnce(new Response(null, { status: 503 }));
  const listRefresh = Promise.withResolvers<void>();
  const listSaved = vi.fn(async (draft: WorkspaceMailMessageDto) => {
    await listRefresh.promise;
    return Response.json([draft]);
  });
  fetchImpl.mockImplementation(async (input, init) => {
    const path = requestUrl(input).pathname;
    if (path.endsWith("/mail/drafts/")) {
      if (init?.method === "POST") {
        if (typeof init.body !== "string") throw new Error("Missing draft JSON body");
        const draft = JSON.parse(init.body) as WorkspaceMailMessageDto;
        return saveDraft({ ...message, ...draft, draft: true, delivery_status: "draft" });
      }
      if (
        saved != null &&
        useWorkspaceAuthStore.getState().getCurrentSession()?.accountId === owner.accountId
      ) {
        return listSaved(saved);
      }
    }
    if (/\/mail\/drafts\/[^/]+$/.test(path) && saved == null)
      return new Response(null, { status: 404 });
    return serve(input, init);
  });
  const firstView = renderMail("/mail");
  await user.click(await screen.findByRole("button", { name: "New message" }));
  let editor = within(await screen.findByRole("dialog", { name: "New message" }));
  await user.type(editor.getByRole("textbox", { name: "Subject" }), "Local draft");
  const body = editor.getByRole("textbox", { name: "Message" });
  body.textContent = "Draft body";
  fireEvent.input(body);
  await user.type(editor.getByRole("combobox", { name: "To" }), "draft@example.test{Enter}pending");
  await user.click(editor.getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("dialog", { name: "New message" })).toBeNull();
  await waitFor(() => expect(saveDraft).toHaveBeenCalledOnce());
  firstView.unmount();

  renderMail("/mail");
  await user.click(await screen.findByRole("button", { name: "New message" }));
  editor = within(await screen.findByRole("dialog", { name: "New message" }));
  expect(editor.getByRole("textbox", { name: "Subject" })).toHaveValue("");
  expect(editor.getByRole("textbox", { name: "Message" })).toBeEmptyDOMElement();
  expect(editor.queryByRole("button", { name: "Remove draft@example.test" })).toBeNull();
  await user.click(editor.getByRole("button", { name: "Close" }));

  await user.click(screen.getByRole("button", { name: "Workspace drafts" }));
  await user.click(await screen.findByText("Local draft"));
  editor = within(await screen.findByRole("dialog", { name: "New message" }));
  expect(editor.getByRole("textbox", { name: "Subject" })).toHaveValue("Local draft");
  expect(editor.getByRole("textbox", { name: "Message" })).toHaveTextContent("Draft body");
  expect(editor.getByRole("button", { name: "Remove draft@example.test" })).toBeVisible();
  expect(editor.getByRole("combobox", { name: "To" })).toHaveValue("");
  await user.click(editor.getByRole("button", { name: "From" }));
  expect(editor.getByRole("combobox", { name: "From" })).toHaveTextContent("inbox@example.test");

  await user.click(editor.getByRole("button", { name: "Close" }));
  try {
    await waitFor(() => expect(listSaved).toHaveBeenCalled());
    expect(screen.getAllByText("Local draft")).toHaveLength(1);
  } finally {
    await act(() => {
      listRefresh.resolve();
      return listRefresh.promise;
    });
  }
  expect(screen.getAllByText("Local draft")).toHaveLength(1);
  await user.click(screen.getByText("Local draft"));
  editor = within(await screen.findByRole("dialog", { name: "New message" }));
  expect(editor.getByRole("textbox", { name: "Message" })).toHaveTextContent("Draft body");

  const session = useWorkspaceAuthStore.getState().getCurrentSession();
  if (session == null) throw new Error("Missing test session");
  act(() => {
    useWorkspaceAuthStore.getState().setSession({ ...session, accountId: "another-owner" });
  });
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "New message" })).toBeNull());
  await user.click(await screen.findByRole("button", { name: "Workspace drafts" }));
  expect(await screen.findByText("No Workspace drafts yet")).toBeVisible();
  expect(screen.queryByText("Local draft")).toBeNull();
});

it("keeps response drafts scoped to their source and action while New message opens empty", async () => {
  const user = userEvent.setup();
  const secondMessage: WorkspaceMailMessageDto = {
    ...message,
    uuid: "99999999-9999-4999-8999-999999999999",
    from_address: "second@example.test",
    subject: "Second letter",
  };
  const fetchImpl = installMailApi();
  const serve = fetchImpl.getMockImplementation();
  if (serve == null) throw new Error("Expected the fixture Mail API");
  fetchImpl.mockImplementation(async (input, init) => {
    const url = requestUrl(input);
    if (url.pathname.endsWith(`/mail/messages/${secondMessage.uuid}`))
      return Response.json(secondMessage);
    if (
      url.pathname.endsWith("/mail/messages/") &&
      url.searchParams.get("folder_uuid") === archiveUuid
    ) {
      return messagePage([message, secondMessage]);
    }
    return serve(input, init);
  });
  renderMail(`/mail?account=${accountUuid}&folder=${archiveUuid}&message=${messageUuid}`);

  const reader = within(await screen.findByRole("article", { name: message.from_address }));
  await user.click(await reader.findByRole("button", { name: "Reply" }));
  const reply = within(await screen.findByRole("dialog", { name: "Reply" }));
  expect(reply.getByRole("textbox", { name: "Subject" })).toHaveValue("Re: Archive letter");
  expect(reply.getByRole("textbox", { name: "Message" })).toHaveTextContent("Authorized body");
  expect(reply.getByRole("button", { name: "Remove sender@example.test" })).toBeVisible();
  fireEvent.change(reply.getByRole("textbox", { name: "Subject" }), {
    target: { value: "Edited reply" },
  });
  await user.click(reply.getByRole("button", { name: "Close" }));

  await user.click(screen.getByRole("button", { name: "New message" }));
  const compose = within(await screen.findByRole("dialog", { name: "New message" }));
  expect(compose.getByRole("textbox", { name: "Subject" })).toHaveValue("");
  expect(compose.getByRole("textbox", { name: "Message" })).toBeEmptyDOMElement();
  expect(compose.queryByRole("button", { name: "Remove sender@example.test" })).toBeNull();
  await user.click(compose.getByRole("button", { name: "Close" }));

  await user.click(reader.getByRole("button", { name: "Forward" }));
  const forward = within(await screen.findByRole("dialog", { name: "Forward" }));
  expect(forward.getByRole("textbox", { name: "Subject" })).toHaveValue("Fwd: Archive letter");
  await user.click(forward.getByRole("button", { name: "Close" }));

  await user.click(reader.getByRole("button", { name: "Reply" }));
  const reopened = within(await screen.findByRole("dialog", { name: "Reply" }));
  expect(reopened.getByRole("textbox", { name: "Subject" })).toHaveValue("Edited reply");
  await user.click(reopened.getByRole("button", { name: "Close" }));

  await user.click(screen.getByRole("button", { name: "Back to messages" }));
  await user.click(await screen.findByRole("button", { name: /Second letter from/ }));
  const secondReader = within(
    await screen.findByRole("article", { name: secondMessage.from_address }),
  );
  await user.click(secondReader.getByRole("button", { name: "Reply" }));
  const secondReply = within(await screen.findByRole("dialog", { name: "Reply" }));
  expect(secondReply.getByRole("textbox", { name: "Subject" })).toHaveValue("Re: Second letter");
  expect(secondReply.getByRole("button", { name: "Remove second@example.test" })).toBeVisible();
});

it("keeps the editor usable after send rejection and preserves a newer edit when queued", async () => {
  const user = userEvent.setup();
  useToastStore.getState().clearAll();
  const fetchImpl = installMailApi();
  const fallback = fetchImpl.getMockImplementation()!;
  const sendResponse = Promise.withResolvers<Response>();
  const drafts = new Map<string, WorkspaceMailMessageDto>();
  const sendUuids: string[] = [];
  fetchImpl.mockImplementation(async (input, init) => {
    const path = requestUrl(input).pathname;
    const match = /\/mail\/drafts\/([^/]+)(\/actions\/send\/invoke)?$/.exec(path);
    const serverUuid = match?.[1];
    if (serverUuid != null && match?.[2]) {
      sendUuids.push(serverUuid);
      return sendUuids.length === 1 ? Response.json({}, { status: 400 }) : sendResponse.promise;
    }
    if (serverUuid != null && init?.method === "GET") return Response.json(drafts.get(serverUuid));
    if (path.includes("/mail/drafts/") && (init?.method === "POST" || init?.method === "PUT")) {
      if (typeof init.body !== "string") throw new Error("Missing draft JSON body");
      const body = JSON.parse(init.body) as WorkspaceMailMessageDto;
      const uuid = serverUuid ?? body.uuid;
      const draft = { ...message, ...body, uuid, draft: true, delivery_status: "draft" } as const;
      drafts.set(uuid, draft);
      return Response.json(draft);
    }
    return fallback(input, init);
  });
  renderMail(`/mail?account=${accountUuid}&folder=${inboxUuid}`);
  await user.click(await screen.findByRole("button", { name: "New message" }));
  const editor = within(await screen.findByRole("dialog", { name: "New message" }));
  const subject = editor.getByRole("textbox", { name: "Subject" });
  await user.type(subject, "First revision");
  const body = editor.getByRole("textbox", { name: "Message" });
  body.textContent = "Send this";
  fireEvent.input(body);
  expect(editor.queryByRole("button", { name: "Save draft" })).not.toBeInTheDocument();
  expect(editor.queryByText("Unsaved changes")).not.toBeInTheDocument();
  await waitFor(() =>
    expect([...drafts.values()]).toEqual([
      expect.objectContaining({
        subject: "First revision",
        draft: true,
        payload: expect.objectContaining({
          parts: expect.arrayContaining([expect.objectContaining({ content: "Send this" })]),
        }),
      }),
    ]),
  );
  await user.type(editor.getByRole("combobox", { name: "To" }), "draft@example.test");
  await user.click(editor.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(sendUuids).toHaveLength(1));
  const sentUuid = sendUuids[0]!;
  expect(drafts.get(sentUuid)?.to_addresses).toEqual(["draft@example.test"]);
  await waitFor(() => expect(editor.getByRole("button", { name: "Send" })).toBeEnabled());
  expect(subject).toHaveValue("First revision");

  await user.click(editor.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(sendUuids).toEqual([sentUuid, sentUuid]));
  expect(editor.getByRole("button", { name: "Preparing to send…" })).toBeDisabled();
  await user.type(subject, " with new text");
  act(() => {
    sendResponse.resolve(
      Response.json({ ...drafts.get(sentUuid), draft: false, delivery_status: "queued" }),
    );
  });
  await waitFor(() =>
    expect(useToastStore.getState().toasts).toContainEqual(
      expect.objectContaining({ message: "Queued" }),
    ),
  );
  expect(editor.getByRole("textbox", { name: "Subject" })).toBe(subject);
  expect(subject).toHaveValue("First revision with new text");
  expect(subject).toHaveFocus();
  await waitFor(() => expect(drafts.size).toBe(2));
  expect([...drafts.values()].find(({ uuid }) => uuid !== sentUuid)?.subject).toBe(
    "First revision with new text",
  );
  useToastStore.getState().clearAll();
});

it("offers a verified retry after closing the editor and clears the status after delivery", async () => {
  const user = userEvent.setup();
  resetToastStateForTests();
  const fetchImpl = installMailApi();
  const fallback = fetchImpl.getMockImplementation()!;
  const lookup = Promise.withResolvers<Response>();
  const missing = () => Response.json({ type: "RecordNotFound" }, { status: 404 });
  let saved: WorkspaceMailMessageDto | undefined;
  const dispatched: string[] = [];
  let firstLookup = true;
  let delivered = false;
  fetchImpl.mockImplementation(async (input, init) => {
    const path = requestUrl(input).pathname;
    const creating = path.endsWith("/mail/drafts/") && init?.method === "POST";
    const updating =
      saved != null && path.endsWith(`/mail/drafts/${saved.uuid}`) && init?.method === "PUT";
    if (creating || updating) {
      if (typeof init?.body !== "string") throw new Error("Missing draft JSON body");
      const body = JSON.parse(init.body) as WorkspaceMailMessageDto;
      saved = { ...message, ...saved, ...body, draft: true, delivery_status: "draft" };
      return Response.json(saved, { status: creating ? 201 : 200 });
    }
    if (saved != null && path.endsWith(`/mail/drafts/${saved.uuid}/actions/send/invoke`)) {
      dispatched.push(saved.uuid);
      if (dispatched.length === 1) throw new TypeError("response lost");
      return Response.json({ ...saved, draft: false, delivery_status: "queued" });
    }
    if (saved != null && path.endsWith(`/mail/messages/${saved.uuid}`)) {
      if (delivered) {
        return Response.json({
          ...saved,
          draft: false,
          delivery_status: "sent",
          sent_at: "2026-12-01T10:01:00Z",
        });
      }
      if (!firstLookup) return missing();
      firstLookup = false;
      return lookup.promise;
    }
    if (saved != null && path.endsWith(`/mail/drafts/${saved.uuid}`)) return Response.json(saved);
    return fallback(input, init);
  });
  const inbox = `/mail?account=${accountUuid}&folder=${inboxUuid}`;
  const view = renderMail(inbox, true);
  await user.click(await screen.findByRole("button", { name: "New message" }));
  const editor = within(await screen.findByRole("dialog", { name: "New message" }));
  const body = editor.getByRole("textbox", { name: "Message" });
  body.textContent = "Send this after confirmation";
  fireEvent.input(body);
  await user.type(editor.getByRole("combobox", { name: "To" }), "draft@example.test");
  await user.click(editor.getByRole("button", { name: "Send" }));
  expect(await editor.findByRole("button", { name: "Checking send status…" })).toBeDisabled();
  await user.click(editor.getByRole("button", { name: "Close" }));
  expect(screen.getByRole("heading", { name: "Inbox" })).toBeVisible();
  expect(screen.queryByText("Checking send status…")).toBeNull();
  expect(screen.queryByRole("button", { name: "Retry original send" })).toBeNull();

  lookup.resolve(missing());
  const popup = await screen.findByRole("button", { name: /open outbox/i });
  expect(screen.getByRole("button", { name: "Outbox" })).toHaveAccessibleDescription(
    "1 message needs attention",
  );
  await user.click(popup);
  expect(await screen.findByRole("heading", { name: "Outbox" })).toBeVisible();
  expect(currentLocation()).toBe(`PUSH /mail?account=${accountUuid}&view=outbox`);
  const retry = await screen.findByRole("button", { name: "Retry original send" });
  expect(dispatched).toEqual([saved?.uuid]);
  await user.click(retry);
  await waitFor(() => expect(retry).not.toBeInTheDocument());
  await waitFor(() => expect(dispatched).toEqual([saved?.uuid, saved?.uuid]));
  await waitFor(() =>
    expect(useToastStore.getState().toasts).toContainEqual(
      expect.objectContaining({ message: "Queued" }),
    ),
  );

  const status = screen.getByRole("list", { name: "Outbox" });
  expect(within(status).getByText("Queued")).toBeVisible();
  delivered = true;
  fireEvent.focus(window);
  await waitFor(() => expect(status).not.toBeInTheDocument());
  expect(useToastStore.getState().toasts).toContainEqual(
    expect.objectContaining({ message: "Sent", variant: "success" }),
  );

  view.unmount();
  resetToastStateForTests();
  renderMail(inbox);
  expect(await screen.findByRole("heading", { name: "Inbox" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Outbox" })).not.toBeInTheDocument();
  expect(useToastStore.getState().toasts).toEqual([]);
});

it("shows the SMTP failure outside the editor and opens a separate draft only on request", async () => {
  const user = userEvent.setup();
  resetToastStateForTests();
  const fetchImpl = installMailApi();
  const fallback = fetchImpl.getMockImplementation()!;
  const saved = new Map<string, WorkspaceMailMessageDto>();
  let failed = false;
  const dispatched: string[] = [];
  fetchImpl.mockImplementation(async (input, init) => {
    const path = requestUrl(input).pathname;
    if (path.endsWith("/mail/drafts/") && init?.method === "POST") {
      if (typeof init.body !== "string") throw new Error("Missing draft JSON body");
      const body = JSON.parse(init.body) as WorkspaceMailMessageDto;
      const draft = { ...message, ...body, draft: true, delivery_status: "draft" } as const;
      saved.set(draft.uuid, draft);
      return Response.json(draft, { status: 201 });
    }
    const draftUuid = /\/mail\/drafts\/([^/]+)$/.exec(path)?.[1];
    const existing = draftUuid == null ? undefined : saved.get(draftUuid);
    if (existing != null && init?.method === "GET") return Response.json(existing);
    if (existing != null && init?.method === "PUT") {
      if (typeof init.body !== "string") throw new Error("Missing draft JSON body");
      const body = JSON.parse(init.body) as Partial<WorkspaceMailMessageDto>;
      const updated = { ...existing, ...body };
      saved.set(updated.uuid, updated);
      return Response.json(updated);
    }
    const first = saved.values().next().value;
    if (first != null && path.endsWith(`/mail/drafts/${first.uuid}/actions/send/invoke`)) {
      dispatched.push(first.uuid);
      return Response.json({ ...first, draft: false, delivery_status: "queued" });
    }
    if (first != null && path.endsWith(`/mail/messages/${first.uuid}`)) {
      return Response.json({
        ...first,
        draft: false,
        delivery_status: failed ? "failed" : "queued",
      });
    }
    return fallback(input, init);
  });
  renderMail(`/mail?account=${accountUuid}&folder=${inboxUuid}`, true);
  await user.click(await screen.findByRole("button", { name: "New message" }));
  const editor = within(await screen.findByRole("dialog", { name: "New message" }));
  await user.type(editor.getByRole("textbox", { name: "Subject" }), "SMTP fixture");
  await waitFor(() => expect(saved.size).toBe(1));
  const body = editor.getByRole("textbox", { name: "Message" });
  body.textContent = "Original failed message";
  fireEvent.input(body);
  await user.type(editor.getByRole("combobox", { name: "To" }), "draft@example.test");
  await user.click(editor.getByRole("button", { name: "Send" }));
  const outboxButton = await screen.findByRole("button", { name: "Outbox" });
  expect(outboxButton).not.toHaveAccessibleDescription();
  expect(screen.queryByRole("dialog", { name: "New message" })).toBeNull();

  const first = saved.values().next().value!;
  failed = true;
  fireEvent.focus(window);
  const popup = await screen.findByRole("button", { name: /open outbox/i });
  expect(outboxButton).toHaveAccessibleDescription("1 message needs attention");
  await user.click(popup);
  const status = await screen.findByRole("list", { name: "Outbox" });
  expect(await within(status).findByText("Could not confirm sending")).toBeVisible();
  expect(within(status).getByText(/Sending again can create a duplicate/)).toBeVisible();
  expect(dispatched).toEqual([first.uuid]);
  await user.click(within(status).getByRole("button", { name: "Create draft copy" }));
  const copy = within(await screen.findByRole("dialog", { name: "New message" }));
  expect(copy.getByRole("textbox", { name: "Subject" })).toHaveValue("SMTP fixture");
  expect(copy.getByRole("textbox", { name: "Message" })).toHaveTextContent(
    "Original failed message",
  );
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog", { name: "New message" })).not.toBeInTheDocument();
  await waitFor(() => expect(saved.size).toBe(2));
  expect(dispatched).toEqual([first.uuid]);
});

it("restores server-backed outgoing mail without replaying older alerts", async () => {
  const user = userEvent.setup();
  resetToastStateForTests();
  const fetchImpl = installMailApi();
  const fallback = fetchImpl.getMockImplementation()!;
  fetchImpl.mockImplementation(async (input, init) => {
    const url = requestUrl(input);
    if (
      url.pathname.endsWith("/mail/messages/") &&
      url.searchParams.get("q")?.includes("delivery_status")
    ) {
      return messagePage([
        { ...message, subject: "Earlier failure", delivery_status: "failed" },
        { ...message, uuid: savedDraftUuid, subject: "Still queued", delivery_status: "queued" },
      ]);
    }
    return fallback(input, init);
  });

  renderMail(`/org/example.test/mail?view=outbox&account=${accountUuid}&panel=mail#content`, true);

  const status = await screen.findByRole("list", { name: "Outbox" });
  await waitFor(() =>
    expect(currentLocation()).toBe(
      `REPLACE /org/example.test/mail?panel=mail&account=${accountUuid}&view=outbox#content`,
    ),
  );
  expect(screen.getByRole("button", { name: "Outbox" })).toHaveAccessibleDescription(
    "1 message needs attention",
  );
  expect(within(status).getByText("Earlier failure")).toBeVisible();
  expect(within(status).getByText("Still queued")).toBeVisible();
  expect(screen.queryByRole("button", { name: /open outbox/i })).toBeNull();

  await user.click(screen.getByRole("button", { name: "Needs attention" }));
  expect(within(status).getByText("Earlier failure")).toBeVisible();
  expect(within(status).queryByText("Still queued")).toBeNull();
});

it("keeps mailbox outboxes separate and opens the affected mailbox from the popup", async () => {
  const user = userEvent.setup();
  resetToastStateForTests();
  const secondAccount: WorkspaceMailAccountDto = {
    ...account,
    uuid: "99999999-9999-4999-8999-999999999999",
    settings: { email: "second@example.test" },
  };
  const secondFolder: WorkspaceMailFolderDto = {
    uuid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    external_account_uuid: secondAccount.uuid,
    name: "Drafts",
    kind: "drafts",
    unread_count: 0,
  };
  const fetchImpl = installMailApi();
  const fallback = fetchImpl.getMockImplementation()!;
  let secondFailed = false;
  fetchImpl.mockImplementation(async (input, init) => {
    const url = requestUrl(input);
    if (url.pathname.endsWith("/external_accounts/"))
      return Response.json([account, secondAccount]);
    if (url.pathname.endsWith("/mail/folders/")) return Response.json([...folders, secondFolder]);
    if (url.pathname.endsWith("/mail/messages/") && url.searchParams.has("q")) {
      return messagePage([
        { ...message, subject: "First mailbox failure", delivery_status: "failed" },
        {
          ...message,
          uuid: savedDraftUuid,
          external_account_uuid: secondAccount.uuid,
          folder_uuid: secondFolder.uuid,
          subject: "Second mailbox message",
          delivery_status: secondFailed ? "failed" : "queued",
        },
      ]);
    }
    return fallback(input, init);
  });

  renderMail(`/mail?account=${accountUuid}&folder=${inboxUuid}`, true);
  const firstFolders = within(await screen.findByRole("list", { name: "inbox@example.test" }));
  const firstOutbox = await firstFolders.findByRole("button", { name: "Outbox" });
  const secondFolders = within(await screen.findByRole("list", { name: "second@example.test" }));
  const secondOutbox = secondFolders.getByRole("button", { name: "Outbox" });
  expect(firstOutbox).toHaveAccessibleDescription("1 message needs attention");
  expect(secondOutbox).not.toHaveAccessibleDescription();

  secondFailed = true;
  fireEvent(window, new Event("online"));
  await user.click(await screen.findByRole("button", { name: /open outbox/i }));
  expect(currentLocation()).toBe(`PUSH /mail?account=${secondAccount.uuid}&view=outbox`);
  expect(secondOutbox).toHaveAttribute("aria-current", "page");
  expect(secondOutbox).toHaveAccessibleDescription("1 message needs attention");
  const secondMessages = within(await screen.findByRole("list", { name: "Outbox" }));
  expect(secondMessages.getByText("Second mailbox message")).toBeVisible();
  expect(secondMessages.queryByText("First mailbox failure")).toBeNull();

  await user.click(firstOutbox);
  expect(currentLocation()).toBe(`PUSH /mail?account=${accountUuid}&view=outbox`);
  const firstMessages = within(await screen.findByRole("list", { name: "Outbox" }));
  expect(firstMessages.getByText("First mailbox failure")).toBeVisible();
  expect(firstMessages.queryByText("Second mailbox message")).toBeNull();
});

it("shows system folders in design order, then custom folders oldest first", async () => {
  const rows: [WorkspaceMailFolderDto["kind"], string, string?][] = [
    ["custom", "Alpha notes", "2026-12-01T10:00:00.001234Z"],
    ["trash", "Trash"],
    ["spam", "Spam"],
    ["custom", "Zeta projects", "2026-12-01T10:00:00.001230Z"],
    ["custom", "Middle queue", "2026-12-01T10:00:00.00123Z"],
    ["drafts", "Drafts"],
    ["sent", "Sent"],
  ];
  installMailApi(
    Promise.resolve(
      Response.json([
        ...rows.map(([kind, name, created_at], index) => ({
          ...folders[0],
          uuid: `99999999-9999-4999-8999-${String(index).padStart(12, "0")}`,
          kind,
          name,
          created_at,
        })),
        ...folders.toReversed(),
      ]),
    ),
  );

  renderMail(`/mail?account=${accountUuid}&folder=${inboxUuid}`);
  const inboxButton = await screen.findByRole("button", { name: "Inbox" });
  const folderList = inboxButton.closest("ul");
  if (folderList == null) throw new Error("Missing folder list");
  expect(
    within(folderList)
      .getAllByRole("button")
      .map(({ title }) => title)
      .filter(Boolean),
  ).toEqual([
    "Inbox",
    "Starred",
    "Sent",
    "Drafts",
    "Workspace drafts",
    "Archive",
    "Spam",
    "Trash",
    "Zeta projects",
    "Middle queue",
    "Alpha notes",
  ]);
  expect(within(folderList).getAllByRole("button").at(-1)).toHaveTextContent("New folder");
});

it("keeps Workspace drafts separate from physical IMAP Drafts and opens the saved draft editor", async () => {
  const user = userEvent.setup();
  const fetchImpl = installMailApi(
    Promise.resolve(
      Response.json([
        ...folders,
        {
          uuid: draftFolderUuid,
          external_account_uuid: accountUuid,
          name: "Drafts",
          kind: "drafts",
          unread_count: 0,
        },
      ]),
    ),
    {
      ...message,
      uuid: savedDraftUuid,
      folder_uuid: draftFolderUuid,
      subject: "Saved Workspace draft",
      draft: true,
      delivery_status: "draft",
    },
  );
  renderMail(`/mail?account=${accountUuid}&folder=${draftFolderUuid}`);
  expect(await screen.findByText("Imported IMAP draft")).toBeVisible();
  expect(screen.queryByText("Saved Workspace draft")).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Workspace drafts" }));
  expect(currentLocation()).toContain(`account=${accountUuid}&view=workspace-drafts`);
  const saved = await screen.findByText("Saved Workspace draft");
  expect(screen.queryByText("Imported IMAP draft")).not.toBeInTheDocument();
  const requests = fetchImpl.mock.calls.map(([url]) => requestUrl(url));
  expect(
    requests.some(
      (url) =>
        url.pathname.endsWith("/mail/drafts/") &&
        url.searchParams.get("external_account_uuid") === accountUuid,
    ),
  ).toBe(true);

  await user.click(saved);
  const editor = within(await screen.findByRole("dialog", { name: "New message" }));
  expect(editor.getByRole("textbox", { name: "Subject" })).toHaveValue("Saved Workspace draft");
  expect(editor.getByRole("textbox", { name: "Message" })).toHaveTextContent("Authorized body");
});
