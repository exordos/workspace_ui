import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Suspense } from "react";
import { MemoryRouter, Outlet, useLocation, useNavigationType } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { AuthenticatedAppRoutes, WebViewAppRoutes } from "~/app/app-route-definitions";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { setLocale } from "~/i18n/i18n";
import type {
  WorkspaceMailAccountDto,
  WorkspaceMailFolderDto,
} from "~/shared/api/mail-catalog.api";
import type { WorkspaceMailMessageDto } from "~/shared/api/mail-messages.api";
import { resetToastStateForTests, useToastStore } from "~/shared/lib/toast/toast.model";

vi.mock("~/widgets/layout/layout.ui", () => ({ Layout: () => <Outlet /> }));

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

function renderMail(path: string) {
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
  useWorkspaceAuthStore.getState().setSession({
    ...owner,
    login: "owner@example.test",
    accessToken: "fixture-access-token",
    expiresAtMs: Date.now() + 3_600_000,
    profile: {
      uuid: owner.userUuid,
      username: "owner",
      firstName: null,
      lastName: null,
      email: null,
    },
  });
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

it("pushes a folder and an opened starred message, then returns to the original view", async () => {
  const fetchImpl = installMailApi();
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
  expect(fetchImpl.mock.calls.some(([input]) => isDetailRequest(input))).toBe(false);
  await user.click(screen.getByRole("button", { name: "Back to messages" }));
  expect(currentLocation()).toBe(`POP ${starred}`);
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
  await user.click(screen.getByRole("button", { name: "Select" }));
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
  fetchImpl.mockImplementation(async (input, init) => {
    const url = requestUrl(input);
    const path = url.pathname;
    if (path.endsWith("/actions/unstar/invoke")) {
      current = { ...current, starred: false, updated_at: "2026-12-01T10:01:00Z" };
      throw new TypeError("Lost response");
    }
    if (path.endsWith("/actions/read/invoke")) return Response.json({}, { status: 400 });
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
  expect(fetchImpl.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);

  await user.click(screen.getByRole("button", { name: "Remove from Starred" }));
  expect(await screen.findByRole("button", { name: "Add to Starred" })).toBeEnabled();
  expect(fetchImpl.mock.calls.filter(([input]) => isDetailRequest(input))).toHaveLength(1);

  const markRead = screen.getByRole("button", { name: "Mark as read" });
  await user.click(markRead);
  await waitFor(() => expect(markRead).toBeEnabled());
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
      fetchImpl.mock.calls.some(([input]) =>
        requestUrl(input).pathname.endsWith("/mail/messages/"),
      ),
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
              .map(([input]) => requestUrl(input).pathname)
              .sort((left, right) => left.localeCompare(right)),
          ).toEqual([
            "/api/workspace/v1/external_accounts/",
            "/api/workspace/v1/mail/folders/",
            "/api/workspace/v1/mail/messages/",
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

it("keeps draft fields across editor and route reopening and scopes them to the Workspace owner", async () => {
  const user = userEvent.setup();
  installMailApi();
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
  firstView.unmount();

  renderMail("/mail");
  await user.click(await screen.findByRole("button", { name: "New message" }));
  editor = within(await screen.findByRole("dialog", { name: "New message" }));
  expect(editor.getByRole("textbox", { name: "Subject" })).toHaveValue("Local draft");
  expect(editor.getByRole("textbox", { name: "Message" })).toHaveTextContent("Draft body");
  expect(editor.getByRole("button", { name: "Remove draft@example.test" })).toBeVisible();
  expect(editor.getByRole("combobox", { name: "To" })).toHaveValue("");
  await user.click(editor.getByRole("button", { name: "From" }));
  expect(editor.getByRole("combobox", { name: "From" })).toHaveTextContent("inbox@example.test");

  const session = useWorkspaceAuthStore.getState().getCurrentSession();
  if (session == null) throw new Error("Missing test session");
  act(() => {
    useWorkspaceAuthStore.getState().setSession({ ...session, accountId: "another-owner" });
  });
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "New message" })).toBeNull());
  await user.click(await screen.findByRole("button", { name: "New message" }));
  editor = within(await screen.findByRole("dialog", { name: "New message" }));
  expect(editor.getByRole("textbox", { name: "Subject" })).toHaveValue("");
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
  await user.click(editor.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(drafts.size).toBe(2));
  expect([...drafts.values()].find(({ uuid }) => uuid !== sentUuid)?.subject).toBe(
    "First revision with new text",
  );
  useToastStore.getState().clearAll();
});

it("offers an explicit retry after the editor closes and the original draft is verified", async () => {
  const user = userEvent.setup();
  resetToastStateForTests();
  const fetchImpl = installMailApi();
  const fallback = fetchImpl.getMockImplementation()!;
  const lookup = Promise.withResolvers<Response>();
  const missing = () => Response.json({ type: "RecordNotFound" }, { status: 404 });
  let saved: WorkspaceMailMessageDto | undefined;
  const dispatched: string[] = [];
  let firstLookup = true;
  fetchImpl.mockImplementation(async (input, init) => {
    const path = requestUrl(input).pathname;
    if (path.endsWith("/mail/drafts/") && init?.method === "POST") {
      if (typeof init.body !== "string") throw new Error("Missing draft JSON body");
      const body = JSON.parse(init.body) as WorkspaceMailMessageDto;
      saved = { ...message, ...body, draft: true, delivery_status: "draft" };
      return Response.json(saved, { status: 201 });
    }
    if (saved != null && path.endsWith(`/mail/drafts/${saved.uuid}/actions/send/invoke`)) {
      dispatched.push(saved.uuid);
      if (dispatched.length === 1) throw new TypeError("response lost");
      return Response.json({ ...saved, draft: false, delivery_status: "queued" });
    }
    if (saved != null && path.endsWith(`/mail/messages/${saved.uuid}`)) {
      if (!firstLookup) return missing();
      firstLookup = false;
      return lookup.promise;
    }
    if (saved != null && path.endsWith(`/mail/drafts/${saved.uuid}`)) return Response.json(saved);
    return fallback(input, init);
  });
  renderMail(`/mail?account=${accountUuid}&folder=${inboxUuid}`);
  await user.click(await screen.findByRole("button", { name: "New message" }));
  const editor = within(await screen.findByRole("dialog", { name: "New message" }));
  const body = editor.getByRole("textbox", { name: "Message" });
  body.textContent = "Send this after confirmation";
  fireEvent.input(body);
  await user.type(editor.getByRole("combobox", { name: "To" }), "draft@example.test");
  await user.click(editor.getByRole("button", { name: "Send" }));
  expect(await editor.findByRole("button", { name: "Checking send status…" })).toBeDisabled();
  await user.click(editor.getByRole("button", { name: "Close" }));
  expect(screen.getByText("Checking send status…")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Retry original send" })).toBeNull();

  lookup.resolve(missing());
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
  useToastStore.getState().clearAll();
});

it("shows the SMTP failure outside the editor and opens a separate draft only on request", async () => {
  const user = userEvent.setup();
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
  renderMail(`/mail?account=${accountUuid}&folder=${inboxUuid}`);
  await user.click(await screen.findByRole("button", { name: "New message" }));
  const editor = within(await screen.findByRole("dialog", { name: "New message" }));
  await user.type(editor.getByRole("textbox", { name: "Subject" }), "SMTP fixture");
  const body = editor.getByRole("textbox", { name: "Message" });
  body.textContent = "Original failed message";
  fireEvent.input(body);
  await user.type(editor.getByRole("combobox", { name: "To" }), "draft@example.test");
  await user.click(editor.getByRole("button", { name: "Send" }));
  const status = await screen.findByRole("list", { name: "Outgoing mail status" });
  expect(within(status).getByText("Queued")).toBeVisible();
  expect(screen.queryByRole("dialog", { name: "New message" })).toBeNull();

  const first = saved.values().next().value!;
  failed = true;
  fireEvent.focus(window);
  expect(await within(status).findByText("Delivery failed")).toBeVisible();
  expect(within(status).getByText(/Sending again can create a duplicate/)).toBeVisible();
  expect(dispatched).toEqual([first.uuid]);
  await user.click(within(status).getByRole("button", { name: "Create new draft" }));
  const copy = within(await screen.findByRole("dialog", { name: "New message" }));
  expect(copy.getByRole("textbox", { name: "Subject" })).toHaveValue("SMTP fixture");
  expect(copy.getByRole("textbox", { name: "Message" })).toHaveTextContent(
    "Original failed message",
  );
  await user.click(copy.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(saved.size).toBe(2));
  expect(dispatched).toEqual([first.uuid]);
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
