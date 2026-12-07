import { act, screen, waitFor } from "@testing-library/react";
import { Link, Outlet, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceAuthSession } from "~/entities/workspace-auth/workspace-auth.model";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { isWebView, onNativeMessage } from "~/shared/lib/webview";
import { renderWithProviders } from "~/test/render";
import App from "./app";
import { WebViewShell } from "./webview-shell";

const layoutOwners = vi.hoisted(() => [] as (string | null)[]);
vi.mock("~/pages/login/login-page.ui", () => ({ LoginPage: () => <div>login-page</div> }));

vi.mock("~/pages/inbox/inbox-page.ui", () => ({
  InboxPage: () => <div>inbox-page</div>,
}));
vi.mock("~/pages/mail/mail-page.ui", () => ({ MailPage: () => <div>mail-page</div> }));
vi.mock("~/pages/calendar/calendar-page.ui", () => ({
  CalendarPage: () => <div>calendar-page</div>,
}));

vi.mock("~/pages/licenses/licenses-page.ui", () => ({
  LicensesPage: () => <div>licenses-page</div>,
}));

vi.mock("~/applications/messenger/messenger", () => ({
  ChatPage: () => <div data-testid="chat-page">chat-page</div>,
}));

vi.mock("~/widgets/layout/layout.ui", () => {
  return {
    Layout: () => {
      layoutOwners.push(useWorkspaceAuthStore.getState().currentAccountId);
      const needsReauth = useWorkspaceAuthStore((state) =>
        state.reauthRequiredAccounts.some(
          (account) => account.accountId === state.currentAccountId,
        ),
      );
      return (
        <div data-testid="layout-shell">{needsReauth ? <span>reauth-host</span> : <Outlet />}</div>
      );
    },
  };
});

vi.mock("./workspace-session/workspace-session.hook", () => ({
  useWorkspaceSessionRuntime: () => vi.fn(),
}));

vi.mock("~/shared/lib/updater", () => ({
  useAppUpdate: () => ({
    status: "checked",
    check: vi.fn(),
  }),
}));

vi.mock("~/shared/lib/analytics/usePageView", () => ({
  usePageView: () => undefined,
}));

vi.mock("~/shared/lib/electron", () => ({
  getElectronAPI: () => null,
  isElectron: () => false,
}));

vi.mock("~/shared/lib/focus", () => ({
  initFocusManagement: () => undefined,
  focusMainContent: () => undefined,
}));

vi.mock("~/shared/lib/gestures", () => ({
  useSwipe: () => undefined,
}));

vi.mock("~/shared/lib/navigation-history", () => ({
  useNavigationHistory: () => ({ goBack: vi.fn(), goForward: vi.fn() }),
  initMouseNavigation: () => undefined,
}));

vi.mock("~/shared/lib/plugins", () => ({
  setPluginNavigate: () => undefined,
}));

vi.mock("~/shared/lib/webview", () => ({
  isWebView: vi.fn(() => false),
  getNativeBridge: () => ({
    setTitle: vi.fn(),
  }),
  onAuthFromNative: () => vi.fn(),
  onNativeMessage: vi.fn(() => () => {}),
}));

function LocationProbe() {
  const { pathname, search } = useLocation();
  return (
    <span data-testid="location-path" data-search={search}>
      {pathname}
    </span>
  );
}

describe("App default routing", () => {
  afterEach(() => {
    vi.mocked(isWebView).mockReturnValue(false);
    vi.mocked(onNativeMessage).mockClear();
    layoutOwners.length = 0;
    useWorkspaceAuthStore.setState({
      sessions: [],
      reauthRequiredAccounts: [],
      currentAccountId: null,
      runtimeGeneration: 0,
    });
  });

  function createSession(): WorkspaceAuthSession {
    return {
      accountId: "zulip.example.com:project-a:user-a",
      instanceId: "inst-1",
      organizationId: "zulip.example.com",
      organizationOrigin: "https://zulip.example.com",
      projectId: "project-a",
      userUuid: "user-a",
      login: "user@example.com",
      accessToken: "access-token",
      refreshToken: "refresh-token",
      runtimeGeneration: 1,
      profile: {
        uuid: "user-a",
        username: "user",
        firstName: "User",
        lastName: null,
        email: "user@example.com",
      },
    };
  }

  function createSessionWithOverrides(
    overrides: Partial<WorkspaceAuthSession> = {},
  ): WorkspaceAuthSession {
    return {
      ...createSession(),
      ...overrides,
      profile: {
        ...createSession().profile,
        ...overrides.profile,
      },
    };
  }

  function setAuthorizedSession(): void {
    const session = createSession();
    useWorkspaceAuthStore.setState({
      sessions: [session],
      currentAccountId: session.accountId,
      runtimeGeneration: 1,
    });
  }

  it("opens project Inbox when route is not specified", async () => {
    setAuthorizedSession();

    renderWithProviders(<App />, { route: "/" });

    expect(await screen.findByText("inbox-page")).toBeInTheDocument();
  });

  it("requests sign-in at startup for a selected account idle past the default limit", async () => {
    const session = createSession();
    useWorkspaceAuthStore.setState({
      sessions: [{ ...session, authorizedAtMs: Date.now() - 4 * 24 * 60 * 60 * 1_000 }],
      currentAccountId: session.accountId,
    });

    renderWithProviders(<App />, {
      route: "/org/zulip.example.com/project/project-a/stream/stream-uuid",
    });

    expect(await screen.findByText("reauth-host")).toBeInTheDocument();
    expect(screen.queryByTestId("chat-page")).not.toBeInTheDocument();
    expect(useWorkspaceAuthStore.getState().currentAccountId).toBe(session.accountId);
  });

  it("keeps the only saved account in the shell when it requires reauthorization", async () => {
    const session = createSession();
    setAuthorizedSession();
    useWorkspaceAuthStore.getState().requireReauthorization(session.accountId);

    renderWithProviders(
      <>
        <App />
        <LocationProbe />
      </>,
      { route: "/" },
    );

    expect(await screen.findByText("reauth-host")).toBeInTheDocument();
    expect(screen.queryByText("login-page")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByTestId("location-path")).toHaveTextContent(
        "/org/zulip.example.com/project/project-a/messenger",
      ),
    );
    expect(useWorkspaceAuthStore.getState().currentAccountId).toBe(session.accountId);
  });

  it("keeps a locked message deep link through reauthorization", async () => {
    const session = createSession();
    setAuthorizedSession();
    useWorkspaceAuthStore.getState().requireReauthorization(session.accountId);
    const lockedAccount = useWorkspaceAuthStore.getState().reauthRequiredAccounts[0]!;
    const route = "/org/zulip.example.com/project/project-a/message/message-uuid";

    renderWithProviders(
      <>
        <App />
        <LocationProbe />
      </>,
      { route },
    );

    expect(await screen.findByText("reauth-host")).toBeInTheDocument();
    expect(screen.queryByTestId("chat-page")).not.toBeInTheDocument();
    act(() => {
      useWorkspaceAuthStore.getState().restoreReauthorizedSession(lockedAccount, {
        ...session,
        accessToken: "new-access-token",
      });
    });

    expect(await screen.findByTestId("chat-page")).toBeInTheDocument();
    expect(screen.getByTestId("location-path")).toHaveTextContent(route);
  });

  it("renders licenses route outside layout shell", async () => {
    setAuthorizedSession();

    renderWithProviders(<App />, { route: "/licenses" });

    expect(await screen.findByText("licenses-page")).toBeInTheDocument();
    expect(screen.queryByTestId("layout-shell")).not.toBeInTheDocument();
  });

  it("redirects removed personal-info settings route to messenger root", async () => {
    setAuthorizedSession();

    renderWithProviders(<App />, {
      route: "/org/zulip.example.com/settings/personal-info",
    });

    expect(await screen.findByText("inbox-page")).toBeInTheDocument();
  });

  it("redirects the removed force-update route to the messenger root", async () => {
    setAuthorizedSession();

    renderWithProviders(<App />, {
      route: "/org/zulip.example.com/force-update",
    });

    expect(await screen.findByText("inbox-page")).toBeInTheDocument();
  });

  it("redirects unknown org routes to project Inbox", async () => {
    setAuthorizedSession();

    renderWithProviders(<App />, {
      route: "/org/zulip.example.com/stream/general",
    });

    expect(await screen.findByText("inbox-page")).toBeInTheDocument();
  });

  it("redirects workspace messenger root to project Inbox", async () => {
    setAuthorizedSession();

    renderWithProviders(<App />, {
      route: "/org/zulip.example.com/project/project-a/messenger",
    });

    expect(await screen.findByText("inbox-page")).toBeInTheDocument();
  });

  it("renders workspace stream routes with ChatPage", async () => {
    setAuthorizedSession();

    renderWithProviders(<App />, {
      route: "/org/zulip.example.com/project/project-a/stream/stream-uuid",
    });

    expect(await screen.findByTestId("chat-page")).toBeInTheDocument();
  });

  it("keeps the selected account when multiple sessions share one organization route", async () => {
    const firstSession = createSessionWithOverrides({
      accountId: "zulip.example.com:project-a:user-a",
      instanceId: "inst-a",
      userUuid: "user-a",
      login: "alice@example.com",
      profile: {
        uuid: "user-a",
        username: "alice",
        firstName: "Alice",
        lastName: null,
        email: "alice@example.com",
      },
    });
    const secondSession = createSessionWithOverrides({
      accountId: "zulip.example.com:project-a:user-b",
      instanceId: "inst-b",
      userUuid: "user-b",
      login: "bob@example.com",
      profile: {
        uuid: "user-b",
        username: "bob",
        firstName: "Bob",
        lastName: null,
        email: "bob@example.com",
      },
    });
    useWorkspaceAuthStore.setState({
      sessions: [firstSession, secondSession],
      currentAccountId: secondSession.accountId,
      runtimeGeneration: 1,
    });

    renderWithProviders(<App />, {
      route: "/org/zulip.example.com/project/project-a/stream/stream-uuid",
    });

    expect(await screen.findByTestId("chat-page")).toBeInTheDocument();
    await waitFor(() => {
      expect(useWorkspaceAuthStore.getState().currentAccountId).toBe(secondSession.accountId);
    });
  });

  it("redirects an unavailable workspace project route to the matched session project", async () => {
    setAuthorizedSession();

    renderWithProviders(
      <>
        <App />
        <LocationProbe />
      </>,
      {
        route: "/org/zulip.example.com/project/project-b/stream/stream-uuid",
      },
    );

    await waitFor(() => {
      expect(screen.getByTestId("location-path")).toHaveTextContent(
        "/org/zulip.example.com/project/project-a/inbox",
      );
    });
  });

  it("redirects unknown webview org routes to project Inbox", async () => {
    setAuthorizedSession();

    renderWithProviders(<WebViewShell />, {
      route: "/org/zulip.example.com/message/legacy-message",
    });

    expect(await screen.findByText("inbox-page")).toBeInTheDocument();
  });

  it.each([
    "/calendar",
    "/org/zulip.example.com/calendar",
    "/webview/calendar",
    "/webview/org/zulip.example.com/calendar",
  ])("redirects the legacy WebView Calendar route %s to project Inbox", async (path) => {
    vi.mocked(isWebView).mockReturnValue(true);
    setAuthorizedSession();

    renderWithProviders(<App />, { route: `${path}?webview=1` });

    expect(await screen.findByText("inbox-page")).toBeInTheDocument();
    expect(screen.queryByText("calendar-page")).not.toBeInTheDocument();
  });

  it.each([
    "/org/unknown/project/project-a/message/message-uuid",
    "/org/zulip.example.com/project/unknown/message/message-uuid",
  ])(
    "preserves unmatched message target %s and asks for login without mounting the shell",
    async (route) => {
      setAuthorizedSession();
      renderWithProviders(
        <>
          <App />
          <LocationProbe />
        </>,
        { route },
      );
      expect(await screen.findByText("login-page")).toBeInTheDocument();
      expect(screen.getByTestId("location-path")).toHaveTextContent(route);
      expect(screen.queryByTestId("layout-shell")).not.toBeInTheDocument();
      expect(layoutOwners).toEqual([]);
    },
  );

  it("selects the exact message project before mounting the shell", async () => {
    const current = createSession();
    const target = createSessionWithOverrides({
      accountId: "target-account",
      projectId: "target-project",
    });
    useWorkspaceAuthStore.setState({
      sessions: [current, target],
      currentAccountId: current.accountId,
      runtimeGeneration: 1,
    });
    renderWithProviders(<App />, {
      route: "/org/zulip.example.com/project/target-project/message/message-uuid",
    });
    expect(await screen.findByTestId("chat-page")).toBeInTheDocument();
    expect(layoutOwners.length).toBeGreaterThan(0);
    expect(layoutOwners.every((owner) => owner === target.accountId)).toBe(true);
  });

  it("keeps the active matching account when another account has the same organization/project", async () => {
    const other = createSession();
    const active = createSessionWithOverrides({ accountId: "active-account" });
    useWorkspaceAuthStore.setState({
      sessions: [other, active],
      currentAccountId: active.accountId,
      runtimeGeneration: 1,
    });
    renderWithProviders(<App />, {
      route: "/org/zulip.example.com/project/project-a/message/message-uuid",
    });
    expect(await screen.findByTestId("chat-page")).toBeInTheDocument();
    expect(layoutOwners.every((owner) => owner === active.accountId)).toBe(true);
  });

  it("selects a message account even when the current account is missing", async () => {
    const target = createSession();
    useWorkspaceAuthStore.setState({
      sessions: [target],
      currentAccountId: null,
      runtimeGeneration: 1,
    });
    renderWithProviders(<App />, {
      route: "/org/zulip.example.com/project/project-a/message/message-uuid",
    });
    expect(await screen.findByTestId("chat-page")).toBeInTheDocument();
    expect(layoutOwners.every((owner) => owner === target.accountId)).toBe(true);
  });

  it("renders workspace webview routes with ChatPage", async () => {
    setAuthorizedSession();

    renderWithProviders(<WebViewShell />, {
      route: "/org/zulip.example.com/project/project-a/message/message-uuid",
    });

    expect(await screen.findByTestId("chat-page")).toBeInTheDocument();
  });

  it.each(["mail", "calendar"])(
    "keeps an explicit %s link for an organization that needs sign-in",
    async (section) => {
      setAuthorizedSession();
      const path = `/org/other.example.com/${section}`;
      renderWithProviders(
        <>
          <App />
          <LocationProbe />
        </>,
        { route: `${path}?message=mail-1` },
      );

      expect(await screen.findByText("login-page")).toBeInTheDocument();
      expect(screen.queryByText(`${section}-page`)).not.toBeInTheDocument();
      expect(screen.getByTestId("location-path")).toHaveTextContent(path);
    },
  );

  it.each([
    "?project=1b4660ff-d505-414b-ab52-f185ed3acc96&event=b96d21c0-6a1a-4bfc-a2ed-0c8b3275fefa",
    "?project=invalid&event=invalid&event=duplicate",
  ])("routes a personal Calendar link through the selected account for %s", async (search) => {
    const active = createSession();
    const saved = createSessionWithOverrides({
      accountId: "saved-account",
      organizationId: "saved.example.com",
      organizationOrigin: "https://saved.example.com",
    });
    useWorkspaceAuthStore.setState({
      sessions: [active, saved],
      currentAccountId: active.accountId,
      runtimeGeneration: 1,
    });
    const pathname = "/org/saved.example.com/calendar";
    renderWithProviders(
      <>
        <App />
        <LocationProbe />
      </>,
      { route: pathname + search },
    );

    expect(await screen.findByText("calendar-page")).toBeInTheDocument();
    expect(screen.queryByText("login-page")).not.toBeInTheDocument();
    expect(useWorkspaceAuthStore.getState().currentAccountId).toBe(active.accountId);
    expect(new Set(layoutOwners)).toEqual(new Set([active.accountId]));
    expect(screen.getByTestId("location-path")).toHaveTextContent(pathname);
  });

  it("opens WebView mail under its saved account and revokes that account on native logout", async () => {
    vi.mocked(isWebView).mockReturnValue(true);
    const old = createSession();
    const target = createSessionWithOverrides({
      accountId: "mail-account",
      organizationId: "mail.example.com",
      organizationOrigin: "https://mail.example.com",
    });
    useWorkspaceAuthStore.setState({ sessions: [old, target], currentAccountId: old.accountId });
    const link = "/webview/org/mail.example.com/mail?webview=1&message=mail-1#reading";
    renderWithProviders(
      <>
        <App />
        <LocationProbe />
        <Link to={link}>Open mail link</Link>
      </>,
      { route: link },
    );

    expect(await screen.findByText("mail-page")).toBeInTheDocument();
    expect(useWorkspaceAuthStore.getState().currentAccountId).toBe(target.accountId);
    act(() => vi.mocked(onNativeMessage).mock.lastCall?.[0]({ type: "logout" }));
    expect(await screen.findByText("login-page")).toBeInTheDocument();
    expect(useWorkspaceAuthStore.getState().sessions.map(({ accountId }) => accountId)).toEqual([
      old.accountId,
    ]);
    const loginQuery = new URLSearchParams(
      screen.getByTestId("location-path").getAttribute("data-search") ?? "",
    );
    expect(loginQuery.get("webview")).toBe("1");
    expect(loginQuery.get("redirectTo")).toBe(link);

    act(() => screen.getByRole("link", { name: "Open mail link" }).click());
    expect(await screen.findByText("login-page")).toBeInTheDocument();
    expect(screen.queryByText("mail-page")).not.toBeInTheDocument();
  });
});
