import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Link, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { installWorkspaceSessionCleanup } from "~/app/workspace-session/workspace-session-cleanup.lib";
import { useMessengerStore } from "~/applications/messenger/model/chats/messenger.model";
import type { MessengerStream } from "~/applications/messenger/model/messenger.types";
import { useDownloadStore } from "~/entities/download/download.model";
import {
  useWorkspaceAuthStore,
  type WorkspaceAuthSession,
} from "~/entities/workspace-auth/workspace-auth.model";
import { t } from "~/i18n/i18n";
import { useUsersStore } from "~/modules/users/user.model";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import { ELECTRON_MAC_TITLEBAR_STRIP_CLASS } from "~/shared/lib/electron-title-bar.lib";
import { setCurrentOrgRouteIdResolver } from "~/shared/lib/org-route";
import * as messengerCacheDb from "~/shared/lib/workspace-messenger-cache-db";
import { createUser } from "~/test/factories";
import { renderWithProviders } from "~/test/render";
import { useRightDrawerStore } from "~/widgets/right-panel/right-drawer.model";
import { useSearchModalStore } from "~/widgets/search-modal/search-modal.model";
import { TOP_BAR_PROFILE_STATUS_MAX_CH } from "./top-bar.lib";
import { TopBar } from "./top-bar.ui";

const downloadActions = vi.hoisted(() => ({
  cancel: vi.fn<() => Promise<void>>(() => Promise.resolve()),
  dismiss: vi.fn<() => Promise<void>>(() => Promise.resolve()),
  open: vi.fn<() => Promise<void>>(() => Promise.resolve()),
  retry: vi.fn<() => Promise<void>>(() => Promise.resolve()),
  reveal: vi.fn<() => Promise<void>>(() => Promise.resolve()),
}));

vi.mock("~/features/workspace-file-download/workspace-file-download.lib", () => ({
  cancelWorkspaceDownload: downloadActions.cancel,
  dismissWorkspaceDownloads: downloadActions.dismiss,
  openWorkspaceDownload: downloadActions.open,
  retryWorkspaceDownload: downloadActions.retry,
  revealWorkspaceDownload: downloadActions.reveal,
}));

vi.mock("~/features/workspace-file-download/workspace-file-download-sync.hook", () => ({
  useWorkspaceDownloadSync: vi.fn(),
}));

const CURRENT_USER_UUID = "a225223c-637c-4afa-918f-5f2798b9305f";

function installElectronDownloadsBridge(): void {
  (window as unknown as { electronAPI: Partial<ElectronAPI> }).electronAPI = {
    downloads: {
      start: vi.fn(),
      getSnapshot: vi.fn(),
      cancel: vi.fn(),
      open: vi.fn(),
      reveal: vi.fn(),
      dismiss: vi.fn(),
      onChanged: vi.fn(),
    },
  };
}

function LocationProbe() {
  return <span data-testid="location-path">{useLocation().pathname}</span>;
}

function resetTopBarRelatedStores(): void {
  useMessengerStore.getState().clear();
  useUsersStore.getState().clear();
  useDownloadStore.setState({ entries: [], duplicateRequestTick: 0 });
  useWorkspaceAuthStore.setState({
    sessions: [],
    reauthRequiredAccounts: [],
    currentAccountId: null,
    runtimeGeneration: 0,
  });
  setCurrentOrgRouteIdResolver(null);
  useSearchModalStore.getState().closeModal();
  useRightDrawerStore.getState().clearAll();
  for (const action of Object.values(downloadActions)) action.mockClear();
}

function createWorkspaceSession(
  overrides: Partial<WorkspaceAuthSession> = {},
): WorkspaceAuthSession {
  const userUuid = overrides.userUuid ?? CURRENT_USER_UUID;
  return {
    accountId: "account-a",
    instanceId: "instance-a",
    organizationId: "workspace.example.com",
    organizationOrigin: "https://workspace.example.com",
    projectId: "project-a",
    userUuid,
    login: "alice@example.com",
    accessToken: "access-token",
    runtimeGeneration: 1,
    profile: {
      uuid: userUuid,
      username: "alice",
      firstName: "Alice",
      lastName: "Workspace",
      email: "alice@example.com",
      status: "active",
    },
    ...overrides,
  };
}

function seedWorkspaceSession(userUuid = CURRENT_USER_UUID): void {
  const session = createWorkspaceSession({ userUuid });
  useWorkspaceAuthStore.setState({
    currentAccountId: session.accountId,
    runtimeGeneration: 1,
    sessions: [session],
  });
}

function createDirectWorkspaceStream(overrides: Partial<MessengerStream> = {}): MessengerStream {
  const now = "2026-07-02T10:00:00Z";
  return {
    uuid: "75309057-419c-4b12-a7c1-3932429ec4a6",
    projectId: "project-a",
    ownerUuid: "owner-a",
    userUuid: "current-user",
    role: "member",
    notificationMode: "all_messages",
    name: "Alice Workspace",
    description: "",
    unreadCount: 0,
    sourceName: "native",
    audience: "private",
    isPrivate: true,
    inviteOnly: false,
    announce: false,
    isArchived: false,
    directUserUuid: "a225223c-637c-4afa-918f-5f2798b9305f",
    lastMessageUuid: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("TopBar", () => {
  beforeEach(installWorkspaceSessionCleanup);

  afterEach(() => {
    resetTopBarRelatedStores();
    delete (window as unknown as Record<string, unknown>).electronAPI;
  });

  it("navigates to calendar when calendar section is clicked", () => {
    renderWithProviders(
      <>
        <LocationProbe />
        <TopBar />
      </>,
      { route: "/" },
    );

    fireEvent.click(screen.getByRole("button", { name: /calendar/i }));
    expect(screen.getByTestId("location-path")).toHaveTextContent("/calendar");
  });

  it("does not render calls or services nav buttons by default", () => {
    renderWithProviders(
      <>
        <LocationProbe />
        <TopBar />
      </>,
      { route: "/" },
    );

    expect(screen.queryByRole("button", { name: /^calls$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^services$/i })).not.toBeInTheDocument();
  });

  it("navigates to the app root when chat is selected without Workspace project", () => {
    renderWithProviders(
      <>
        <LocationProbe />
        <TopBar />
      </>,
      { route: "/calendar" },
    );

    fireEvent.click(screen.getByRole("button", { name: /chats\s*&\s*channels/i }));
    expect(screen.getByTestId("location-path")).toHaveTextContent("/");
  });

  it("navigates to Workspace messenger root when chat is selected with Workspace project", () => {
    seedWorkspaceSession();
    setCurrentOrgRouteIdResolver(() => "workspace.example.com");

    renderWithProviders(
      <>
        <LocationProbe />
        <TopBar />
      </>,
      { route: "/calendar" },
    );

    fireEvent.click(screen.getByRole("button", { name: /chats\s*&\s*channels/i }));
    expect(screen.getByTestId("location-path")).toHaveTextContent(
      "/org/workspace.example.com/project/project-a/messenger",
    );
  });

  it("sets aria-current on the section that matches the URL", () => {
    renderWithProviders(<TopBar />, { route: "/calendar" });

    const calendarButton = screen.getByRole("button", { name: /calendar/i });
    expect(calendarButton).toHaveAttribute("aria-current", "page");
    expect(calendarButton).toHaveClass("h-12", "w-12");

    const chatsButton = screen.getByRole("button", { name: /chats\s*&\s*channels/i });
    expect(chatsButton).not.toHaveAttribute("aria-current");
    expect(chatsButton).toHaveClass("h-12", "w-12");
  });

  it("hides the unfinished global search action", () => {
    renderWithProviders(<TopBar />);

    expect(screen.queryByRole("button", { name: /search/i })).not.toBeInTheDocument();
  });

  it("does not render temporary notification debug controls", () => {
    renderWithProviders(<TopBar />);

    expect(screen.queryByTestId("topbar-notification-dev")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Perm" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "OS" })).not.toBeInTheDocument();
  });

  it("opens Workspace people search without legacy message filters", () => {
    renderWithProviders(<TopBar />, {
      route: "/org/workspace.example.com/project/project-a/messenger",
    });

    act(() => {
      useSearchModalStore.getState().openModal();
    });

    expect(screen.getByPlaceholderText(t("search.search"))).not.toBeDisabled();
    expect(screen.queryByPlaceholderText(t("search.filterStream"))).not.toBeInTheDocument();
  });

  it("opens selected Workspace user from top-bar search through direct-private stream route", () => {
    seedWorkspaceSession("b225223c-637c-4afa-918f-5f2798b9305f");
    const runtime = useWorkspaceAuthStore.getState().getCurrentRuntimeContext()!;
    const ownerKey = workspaceRuntimeOwnerKey(runtime);
    useUsersStore.getState().upsertUser(
      createUser({
        uuid: "a225223c-637c-4afa-918f-5f2798b9305f",
        username: "alice.workspace",
        displayName: "Alice Workspace",
        email: "alice.workspace@example.com",
        status: "active",
      }),
    );
    useMessengerStore.getState().startBootstrap(ownerKey);
    useMessengerStore.getState().replaceBootstrapState(ownerKey, {
      streams: [createDirectWorkspaceStream({ userUuid: runtime.userUuid })],
      streamBindings: [],
      topics: [],
      conversations: [],
      folders: [],
    });

    renderWithProviders(
      <>
        <LocationProbe />
        <TopBar />
      </>,
      { route: "/org/workspace.example.com/project/project-a/messenger" },
    );

    act(() => {
      useSearchModalStore.getState().openModal();
    });
    fireEvent.change(screen.getByPlaceholderText(t("search.search")), {
      target: { value: "alice.workspace" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Alice Workspace/i }));

    expect(screen.getByTestId("location-path")).toHaveTextContent(
      "/org/workspace.example.com/project/project-a/stream/75309057-419c-4b12-a7c1-3932429ec4a6",
    );
    expect(useSearchModalStore.getState().open).toBe(false);
  });

  it("opens user menu in right drawer when profile trigger is clicked", () => {
    renderWithProviders(<TopBar />);

    const profileButton = screen.getByRole("button", { name: /profile/i });
    expect(profileButton).toHaveAttribute("aria-expanded", "false");

    act(() => {
      fireEvent.click(profileButton);
    });

    const drawer = useRightDrawerStore.getState();
    expect(drawer.open).toBe(true);
    expect(drawer.mode).toBe("user-menu");
    expect(profileButton).toHaveAttribute("aria-expanded", "true");
  });

  it("collapses user menu when profile trigger is clicked again", () => {
    renderWithProviders(<TopBar />);

    const profileButton = screen.getByRole("button", { name: /profile/i });
    act(() => {
      fireEvent.click(profileButton);
    });
    expect(useRightDrawerStore.getState().open).toBe(true);

    act(() => {
      fireEvent.click(profileButton);
    });

    const drawer = useRightDrawerStore.getState();
    expect(drawer.open).toBe(false);
    expect(profileButton).toHaveAttribute("aria-expanded", "false");
  });

  it("collapses and restores the active account screen without clearing its history", () => {
    renderWithProviders(<TopBar />);

    const profileButton = screen.getByRole("button", { name: /profile/i });
    act(() => {
      useRightDrawerStore.getState().openUserMenu();
      useRightDrawerStore.getState().openSettings();
    });

    fireEvent.click(profileButton);
    expect(useRightDrawerStore.getState()).toMatchObject({
      open: false,
      accountScreen: "settings",
    });

    fireEvent.click(profileButton);
    expect(useRightDrawerStore.getState()).toMatchObject({
      open: true,
      accountScreen: "settings",
    });
  });

  it("promotes existing account history over chat instead of duplicating it", () => {
    renderWithProviders(<TopBar />);

    act(() => {
      useRightDrawerStore.getState().openUserMenu();
      useRightDrawerStore.getState().openSettings();
      useRightDrawerStore.getState().openInfo();
    });

    fireEvent.click(screen.getByRole("button", { name: /profile/i }));

    expect(useRightDrawerStore.getState()).toMatchObject({
      open: true,
      accountScreen: "settings",
    });
    expect(useRightDrawerStore.getState().layers.map(({ kind }) => kind)).toEqual([
      "chat-info",
      "account",
    ]);

    act(() => useRightDrawerStore.getState().closeCurrent());
    expect(useRightDrawerStore.getState()).toMatchObject({ open: true, mode: "info" });
    act(() => useRightDrawerStore.getState().closeCurrent());
    expect(useRightDrawerStore.getState()).toMatchObject({ open: false, layers: [] });
  });

  it("uses semantic token class for active section background from route", () => {
    renderWithProviders(<TopBar />, { route: "/mail" });

    expect(screen.getByRole("button", { name: /mail/i })).toHaveClass("bg-card-bg-active");
  });

  it("uses tokenized geometry for top bar shell", () => {
    renderWithProviders(<TopBar />);

    const header = screen.getByRole("banner", { name: /top bar/i });
    expect(header).toHaveClass("rounded-b-lg");
    // Matches left/right sidebars + chat header across themes
    expect(header).toHaveClass("bg-bg-elevated");
    expect(screen.getByTestId("topbar-toolbar-row")).toHaveClass("p-2");
  });

  it("uses left slot inset to align server switcher with folder rail", () => {
    renderWithProviders(<TopBar />);

    const leftSlot = screen.getByTestId("topbar-left-slot");
    expect(leftSlot).toHaveClass("pl-5");
  });

  it("reserves macOS traffic light region when Electron reports darwin", () => {
    (window as unknown as Record<string, unknown>).electronAPI = {
      platform: "darwin",
      notifications: { show: vi.fn() },
    };
    renderWithProviders(<TopBar />);

    const strip = screen.getByTestId("topbar-mac-titlebar-strip");
    expect(strip).toHaveClass("electron-drag");
    expect(strip).toHaveClass(ELECTRON_MAC_TITLEBAR_STRIP_CLASS);

    const leftSlot = screen.getByTestId("topbar-left-slot");
    expect(leftSlot).toHaveClass("pl-5");
  });

  it("centers compact section buttons in the toolbar", () => {
    renderWithProviders(<TopBar />);

    const toolbar = screen.getByTestId("topbar-toolbar-row");
    expect(toolbar).toHaveClass("relative");
    expect(toolbar).toHaveClass("justify-between");

    const sectionsCenter = screen.getByTestId("topbar-sections-center");
    expect(sectionsCenter).toHaveClass("absolute");
    expect(sectionsCenter).toHaveClass("inset-0");
    expect(sectionsCenter).toHaveClass("justify-center");
    expect(sectionsCenter).toHaveClass("pointer-events-none");

    const sectionsSlot = screen.getByTestId("topbar-sections-slot");
    expect(sectionsSlot).toHaveClass("items-center");
    expect(sectionsSlot).toHaveClass("pointer-events-auto");
    expect(sectionsSlot).not.toHaveClass("items-start");
    expect(sectionsSlot).not.toHaveClass("pl-2");
    expect(sectionsSlot.querySelector(".gap-3")).toBeTruthy();

    const chatsButton = screen.getByRole("button", { name: /chats\s*&\s*channels/i });
    expect(chatsButton).toHaveClass("h-12");
    expect(chatsButton).toHaveClass("w-12");
    expect(chatsButton).toHaveClass("rounded-2xl");
    expect(chatsButton.querySelector("svg")).toHaveAttribute("width", "32");

    const calendarButton = screen.getByRole("button", { name: /calendar/i });
    expect(calendarButton).toHaveClass("h-12");
    expect(calendarButton).toHaveClass("w-12");
    expect(calendarButton).toHaveClass("hover:bg-card-bg-active");
    expect(calendarButton.querySelector("svg")).toHaveAttribute("width", "32");
  });

  it("uses semantic token classes for presence indicators", () => {
    seedWorkspaceSession();
    useUsersStore.getState().upsertUser(
      createUser({
        uuid: CURRENT_USER_UUID,
        full_name: "Alice",
        presence: { status: "active", timestamp: Date.now() },
      }),
    );

    renderWithProviders(<TopBar />);
    expect(screen.getByLabelText(/online/i)).toHaveClass("bg-indicator-green");

    act(() => {
      useUsersStore.getState().upsertUser(
        createUser({
          uuid: CURRENT_USER_UUID,
          full_name: "Alice",
          presence: { status: "idle", timestamp: Date.now() },
        }),
      );
    });
    expect(screen.getByLabelText(/away/i)).toHaveClass("bg-indicator-orange");
    expect(screen.getByLabelText(/away/i)).toHaveClass(
      "bottom-[calc(14.65%-4px)]",
      "right-[calc(14.65%-4px)]",
    );
  });

  it("updates profile trigger avatar src when users store avatar changes", () => {
    seedWorkspaceSession();
    useUsersStore.getState().upsertUser(
      createUser({
        uuid: CURRENT_USER_UUID,
        full_name: "Alice",
        email: "alice@example.com",
        avatar_url: "urn:url:https://cdn.example.com/avatar/old.png",
      }),
    );

    renderWithProviders(<TopBar />);
    const profileButton = screen.getByRole("button", { name: /profile/i });
    const profileAvatarBefore = profileButton.querySelector("img");
    expect(profileAvatarBefore?.getAttribute("src")).toContain("cdn.example.com/avatar/old.png");

    act(() => {
      useUsersStore.getState().upsertUser(
        createUser({
          uuid: CURRENT_USER_UUID,
          avatar_url: "urn:url:https://cdn.example.com/avatar/new.png",
        }),
      );
    });

    const profileAvatarAfter = profileButton.querySelector("img");
    expect(profileAvatarAfter?.getAttribute("src")).toContain("cdn.example.com/avatar/new.png");
  });

  it("shows current user email under display name in profile trigger", () => {
    seedWorkspaceSession();
    useUsersStore.getState().upsertUser(
      createUser({
        uuid: CURRENT_USER_UUID,
        full_name: "Dmitrii Korobkin",
        email: "dmitrii@example.com",
      }),
    );

    renderWithProviders(<TopBar />);

    const profileButton = screen.getByRole("button", { name: /profile/i });
    const profileScope = within(profileButton);
    expect(profileScope.getByText("Dmitrii Korobkin")).toHaveClass("whitespace-nowrap");

    const email = profileScope.getByText("dmitrii@example.com");
    expect(email).toHaveClass("text-[11px]");
    expect(email).toHaveClass("text-text-secondary");
    expect(email).toHaveClass("whitespace-nowrap");
    expect(email).not.toHaveClass("truncate");
  });

  it("shows Workspace auth profile when legacy user store is empty", () => {
    seedWorkspaceSession();

    renderWithProviders(<TopBar />);

    const profileButton = screen.getByRole("button", { name: /profile/i });
    const profileScope = within(profileButton);
    expect(profileScope.getByText("Alice Workspace")).toBeInTheDocument();
    expect(profileScope.getByText("alice@example.com")).toBeInTheDocument();
    expect(screen.getByLabelText(/online/i)).toBeInTheDocument();
  });

  it.each([
    { firstName: " Bob ", lastName: " Workspace ", expected: "Bob Workspace" },
    { firstName: null, lastName: null, expected: "bob" },
    { firstName: "  ", lastName: " ", expected: "bob" },
    { firstName: "Bob", lastName: null, expected: "Bob" },
  ])(
    "shows the hovered account name immediately: $expected",
    ({ firstName, lastName, expected }) => {
      const bounds = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect");
      bounds.mockReturnValue(new DOMRect(100, 100, 160, 40));
      onTestFinished(() => {
        bounds.mockRestore();
      });
      const currentSession = createWorkspaceSession();
      const otherSession = createWorkspaceSession({
        accountId: "account-b",
        userUuid: "b225223c-637c-4afa-918f-5f2798b9305f",
        login: "bob@example.com",
        profile: {
          ...currentSession.profile,
          uuid: "b225223c-637c-4afa-918f-5f2798b9305f",
          username: "bob",
          firstName,
          lastName,
        },
      });
      useWorkspaceAuthStore.setState({
        sessions: [currentSession, otherSession],
        currentAccountId: currentSession.accountId,
      });
      renderWithProviders(<TopBar />);

      const button = screen.getByTestId("instance-quick-account-b");
      expect(button).not.toHaveAttribute("title");
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
      fireEvent.pointerEnter(button);
      const tooltip = screen.getByRole("tooltip");
      expect(tooltip).toBeVisible();
      expect(tooltip.textContent).toBe(expected);
      expect(button).toHaveAttribute("aria-describedby", tooltip.id);

      fireEvent.pointerLeave(button);
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
      fireEvent.pointerEnter(button);
      fireEvent.keyDown(button, { key: "Escape" });
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
      act(() => button.focus());
      expect(screen.getByRole("tooltip").textContent).toBe(expected);
    },
  );

  it.each([true, false])(
    "keeps logout navigation independent of cache cleanup (current account=%s)",
    async (removeCurrent) => {
      const firstSession = createWorkspaceSession();
      const secondSession = createWorkspaceSession({
        accountId: "account-b",
        instanceId: "instance-b",
        organizationId: "next.example.com",
        organizationOrigin: "https://next.example.com",
        projectId: "project-b",
        userUuid: "b225223c-637c-4afa-918f-5f2798b9305f",
        login: "bob@example.com",
        runtimeGeneration: 1,
        profile: {
          uuid: "b225223c-637c-4afa-918f-5f2798b9305f",
          username: "bob",
          firstName: "Bob",
          lastName: "Workspace",
          email: "bob@example.com",
          status: "active",
        },
      });
      useWorkspaceAuthStore.setState({
        currentAccountId: firstSession.accountId,
        runtimeGeneration: 1,
        sessions: [firstSession, secondSession],
      });
      vi.spyOn(window, "confirm").mockReturnValue(true);
      let finishCleanup: () => void = () => undefined;
      const cleanup = new Promise<void>((resolve) => {
        finishCleanup = () => resolve();
      });
      const deleteOwnerCache = vi
        .spyOn(messengerCacheDb, "deleteWorkspaceMessengerOwnerCache")
        .mockReturnValueOnce(cleanup);
      const firstPath = "/org/workspace.example.com/project/project-a/stream/old-stream";
      const nextInbox = "/org/next.example.com/project/project-b/inbox";
      const nextLocation = removeCurrent
        ? "/org/next.example.com/project/project-b/calendar"
        : "/org/workspace.example.com/project/project-a/calendar";

      renderWithProviders(
        <>
          <LocationProbe />
          <TopBar />
          <Link to={nextLocation}>Open calendar</Link>
        </>,
        { route: firstPath },
      );

      const accountMenuTrigger = screen
        .getAllByRole("button", { name: t("auth.selectServer") })
        .find((button) => button.getAttribute("aria-haspopup") === "menu");
      expect(accountMenuTrigger).toBeDefined();
      fireEvent.pointerDown(accountMenuTrigger!, { button: 0, ctrlKey: false });
      const logoutButtons = await screen.findAllByRole("button", { name: t("auth.logoutFromOrg") });
      fireEvent.click(logoutButtons[removeCurrent ? 0 : 1]!);

      try {
        await waitFor(() => expect(deleteOwnerCache).toHaveBeenCalledOnce());
        expect(screen.getByTestId("location-path")).toHaveTextContent(
          removeCurrent ? nextInbox : firstPath,
        );
        expect(useWorkspaceAuthStore.getState().currentAccountId).toBe(
          removeCurrent ? secondSession.accountId : firstSession.accountId,
        );
        const accountMenu = screen.queryByRole("menu");
        if (accountMenu != null) fireEvent.keyDown(accountMenu, { key: "Escape" });
        fireEvent.click(await screen.findByRole("link", { name: "Open calendar" }));
        await act(async () => {
          finishCleanup();
          await cleanup;
        });
        expect(screen.getByTestId("location-path")).toHaveTextContent(nextLocation);
      } finally {
        finishCleanup();
        deleteOwnerCache.mockRestore();
      }
    },
  );

  it("reauthorizes a background account without replacing the open chat", async () => {
    const current = createWorkspaceSession();
    const background = createWorkspaceSession({
      accountId: "account-b",
      instanceId: "instance-b",
      projectId: "project-b",
      login: "bob@example.com",
    });
    useWorkspaceAuthStore.setState({
      sessions: [current, background],
      currentAccountId: current.accountId,
    });
    useWorkspaceAuthStore.getState().requireReauthorization(background.accountId);
    const lockedAccount = useWorkspaceAuthStore.getState().reauthRequiredAccounts[0]!;
    const route = "/org/workspace.example.com/project/project-a/stream/current-stream";
    renderWithProviders(
      <>
        <LocationProbe />
        <TopBar />
      </>,
      { route },
    );

    const trigger = screen.getByTestId("instance-quick-account-b");
    expect(trigger.getAttribute("aria-label")).toContain(t("auth.reauthRequired"));
    act(() => trigger.focus());
    fireEvent.click(trigger);
    const dialog = await screen.findByRole("dialog", { name: t("auth.reauthTitle") });
    expect(within(dialog).getByLabelText(t("auth.emailOrLogin"))).toHaveValue(background.login);
    expect(within(dialog).getByLabelText(t("auth.password"))).toHaveValue("");
    expect(useWorkspaceAuthStore.getState().currentAccountId).toBe(current.accountId);

    fireEvent.click(within(dialog).getByRole("button", { name: t("common.cancel") }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: t("auth.reauthTitle") })).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
    });
    fireEvent.click(trigger);
    await screen.findByRole("dialog", { name: t("auth.reauthTitle") });
    act(() => {
      useWorkspaceAuthStore.getState().restoreReauthorizedSession(lockedAccount, {
        ...background,
        accessToken: "new-background-token",
      });
    });

    expect(screen.queryByRole("dialog", { name: t("auth.reauthTitle") })).not.toBeInTheDocument();
    expect(trigger.getAttribute("aria-label")).not.toContain(t("auth.reauthRequired"));
    expect(useWorkspaceAuthStore.getState().currentAccountId).toBe(current.accountId);
    expect(screen.getByTestId("location-path")).toHaveTextContent(route);
  });

  it("announces reauthorization on the overflow trigger when the account is outside the quick slots", async () => {
    const sessions = ["a", "b", "c", "d"].map((id) =>
      createWorkspaceSession({
        accountId: `account-${id}`,
        instanceId: `instance-${id}`,
        login: `${id}@example.com`,
      }),
    );
    useWorkspaceAuthStore.setState({ sessions, currentAccountId: "account-a" });
    useWorkspaceAuthStore.getState().requireReauthorization("account-d");
    renderWithProviders(<TopBar />);

    expect(screen.queryByTestId("instance-quick-account-d")).not.toBeInTheDocument();
    const menuTrigger = screen.getByRole("button", {
      name: `${t("auth.selectServer")} · ${t("auth.reauthRequired")}`,
    });
    fireEvent.pointerDown(menuTrigger, { button: 0, ctrlKey: false });
    const status = await screen.findByText(t("auth.reauthRequired"));
    expect(status.closest('[role="menuitem"]')).toHaveTextContent("d@example.com");
  });

  it("shows short profile status without a hover title", () => {
    seedWorkspaceSession();
    useUsersStore.getState().upsertUser(
      createUser({
        uuid: CURRENT_USER_UUID,
        full_name: "Dmitrii Korobkin",
        status: { text: "In a meeting", away: false },
      }),
    );

    renderWithProviders(<TopBar />);

    const profileButton = screen.getByRole("button", { name: /profile/i });
    const status = within(profileButton).getByText("In a meeting");
    expect(status).toHaveClass("truncate");
    expect(status).toHaveClass(`max-w-[${TOP_BAR_PROFILE_STATUS_MAX_CH}ch]`);
    expect(status).not.toHaveAttribute("title");
  });

  it("shows profile status emoji with status text in profile trigger", () => {
    seedWorkspaceSession();
    useUsersStore.getState().upsertUser(
      createUser({
        uuid: CURRENT_USER_UUID,
        full_name: "Dmitrii Korobkin",
        statusEmoji: "☕",
        statusText: "Focus",
      }),
    );

    renderWithProviders(<TopBar />);

    const profileButton = screen.getByRole("button", { name: /profile/i });
    expect(within(profileButton).getByText("☕ Focus")).toBeInTheDocument();
  });

  it("shows full profile status on hover when truncated", () => {
    const longStatus = "a".repeat(TOP_BAR_PROFILE_STATUS_MAX_CH + 5);
    seedWorkspaceSession();
    useUsersStore.getState().upsertUser(
      createUser({
        uuid: CURRENT_USER_UUID,
        full_name: "Dmitrii Korobkin",
        status: { text: longStatus, away: false },
      }),
    );

    renderWithProviders(<TopBar />);

    const profileButton = screen.getByRole("button", { name: /profile/i });
    const status = within(profileButton).getByText(longStatus);
    expect(status).toHaveClass("truncate");
    expect(status).toHaveClass(`max-w-[${TOP_BAR_PROFILE_STATUS_MAX_CH}ch]`);
    expect(status).toHaveAttribute("title", longStatus);
  });

  it("shows download center entries and keeps active downloads when clearing", () => {
    useDownloadStore.setState({
      duplicateRequestTick: 0,
      entries: [
        {
          id: "download-1",
          ownerKey: "owner-a",
          accountId: "account-a",
          fileUuid: "file-1",
          fileName: "report.pdf",
          status: "downloading",
          receivedBytes: 512,
          totalBytes: 1024,
          startedAt: 1,
        },
      ],
    });

    renderWithProviders(<TopBar />);

    fireEvent.click(screen.getByRole("button", { name: /open downloads/i }));

    expect(screen.getByRole("dialog", { name: /downloads/i })).toBeInTheDocument();
    expect(screen.getByText("report.pdf")).toBeInTheDocument();
    expect(screen.getByText(/50%/i)).toBeInTheDocument();

    expect(screen.getByRole("button", { name: /^clear$/i })).toBeDisabled();
    const progress = screen.getByRole("progressbar", { name: /report\.pdf: 50%/i });
    expect(progress).toHaveAttribute("aria-valuemin", "0");
    expect(progress).toHaveAttribute("aria-valuemax", "100");
    expect(progress).toHaveAttribute("aria-valuenow", "50");
    expect(progress).not.toHaveAttribute("aria-live");
    expect(screen.queryByRole("button", { name: /cancel download report\.pdf/i })).toBeNull();
  });

  it("marks download trigger as dialog popup control", () => {
    useDownloadStore.setState({
      duplicateRequestTick: 0,
      entries: [
        {
          id: "download-2",
          ownerKey: "owner-a",
          accountId: "account-a",
          fileUuid: "file-2",
          fileName: "spec.pdf",
          status: "downloading",
          receivedBytes: 256,
          totalBytes: 1024,
          startedAt: 10,
        },
      ],
    });

    renderWithProviders(<TopBar />);

    const trigger = screen.getByRole("button", { name: /open downloads/i });
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
  });

  it("announces download status and provides file-specific actions", () => {
    installElectronDownloadsBridge();
    useDownloadStore.setState({
      duplicateRequestTick: 0,
      entries: [
        {
          id: "download-3",
          ownerKey: "owner-a",
          accountId: "account-a",
          fileUuid: "file-3",
          fileName: "report.pdf",
          status: "downloaded",
          receivedBytes: 512,
          totalBytes: 1024,
          startedAt: 20,
        },
      ],
    });

    renderWithProviders(<TopBar />);

    fireEvent.click(screen.getByRole("button", { name: /open downloads/i }));

    const status = screen.getByText(/ready/i);
    expect(status).toHaveAttribute("role", "status");
    expect(status).toHaveAttribute("aria-live", "polite");
    fireEvent.click(screen.getByRole("button", { name: /open file report\.pdf/i }));
    const revealButton = screen.getByRole("button", { name: /show in folder report\.pdf/i });
    expect(revealButton.querySelector("svg")).toHaveAttribute("width", "18");
    expect(revealButton.querySelector("svg")).toHaveAttribute("height", "18");
    fireEvent.click(revealButton);
    expect(screen.getByRole("button", { name: /remove report\.pdf/i })).toBeInTheDocument();
    expect(downloadActions.open).toHaveBeenCalledWith("download-3");
    expect(downloadActions.reveal).toHaveBeenCalledWith("download-3");
  });

  it("retries failed downloads and clears only dismissible entries", () => {
    installElectronDownloadsBridge();
    useDownloadStore.setState({
      duplicateRequestTick: 0,
      entries: [
        {
          id: "download-active",
          ownerKey: "owner-a",
          accountId: "account-a",
          fileUuid: "file-active",
          fileName: "active.pdf",
          status: "downloading",
          receivedBytes: 0,
          totalBytes: null,
          startedAt: 1,
        },
        {
          id: "download-error",
          ownerKey: "owner-a",
          accountId: "account-a",
          fileUuid: "file-error",
          fileName: "failed.pdf",
          status: "error",
          receivedBytes: 0,
          totalBytes: null,
          startedAt: 2,
          errorCode: "interrupted",
        },
      ],
    });

    renderWithProviders(<TopBar />);
    fireEvent.click(screen.getByRole("button", { name: /open downloads/i }));
    fireEvent.click(screen.getByRole("button", { name: /retry download failed\.pdf/i }));
    fireEvent.click(screen.getByRole("button", { name: /^clear$/i }));

    expect(downloadActions.retry).toHaveBeenCalledWith("download-error");
    expect(downloadActions.dismiss).toHaveBeenCalledWith(["download-error"]);
  });

  it("hides native file actions in a browser", () => {
    useDownloadStore.setState({
      duplicateRequestTick: 0,
      entries: [
        {
          id: "download-ready",
          ownerKey: "owner-a",
          accountId: "account-a",
          fileUuid: "file-ready",
          fileName: "ready.pdf",
          status: "downloaded",
          receivedBytes: 10,
          totalBytes: 10,
          startedAt: 1,
        },
        {
          id: "download-failed",
          ownerKey: "owner-a",
          accountId: "account-a",
          fileUuid: "file-failed",
          fileName: "failed.pdf",
          status: "error",
          receivedBytes: 0,
          totalBytes: null,
          startedAt: 2,
          errorCode: "interrupted",
        },
      ],
    });

    renderWithProviders(<TopBar />);
    fireEvent.click(screen.getByRole("button", { name: /open downloads/i }));

    expect(screen.queryByRole("button", { name: /open file ready\.pdf/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /show in folder ready\.pdf/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /retry download failed\.pdf/i })).toBeNull();
    expect(screen.getByRole("button", { name: /remove ready\.pdf/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /remove failed\.pdf/i })).toBeInTheDocument();
  });
});

describe("TopBar with VITE_TOP_BAR_CALLS_NAV / VITE_TOP_BAR_SERVICES_NAV", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
    resetTopBarRelatedStores();
  });

  it("navigates to mail, calls, and services when both build flags are enabled", async () => {
    vi.stubEnv("VITE_TOP_BAR_CALLS_NAV", "true");
    vi.stubEnv("VITE_TOP_BAR_SERVICES_NAV", "true");
    vi.resetModules();
    const { TopBar: TopBarWithNav } = await import("./top-bar.ui");

    renderWithProviders(
      <>
        <LocationProbe />
        <TopBarWithNav />
      </>,
      { route: "/" },
    );

    fireEvent.click(screen.getByRole("button", { name: /mail/i }));
    expect(screen.getByTestId("location-path")).toHaveTextContent("/mail");

    fireEvent.click(screen.getByRole("button", { name: /calls/i }));
    expect(screen.getByTestId("location-path")).toHaveTextContent("/calls");

    fireEvent.click(screen.getByRole("button", { name: /services/i }));
    expect(screen.getByTestId("location-path")).toHaveTextContent("/services");
  });

  it("shows only calls when only VITE_TOP_BAR_CALLS_NAV is set", async () => {
    vi.stubEnv("VITE_TOP_BAR_CALLS_NAV", "true");
    vi.resetModules();
    const { TopBar: TopBarCallsOnly } = await import("./top-bar.ui");

    renderWithProviders(
      <>
        <LocationProbe />
        <TopBarCallsOnly />
      </>,
      { route: "/" },
    );

    expect(screen.getByRole("button", { name: /calls/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^services$/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /calls/i }));
    expect(screen.getByTestId("location-path")).toHaveTextContent("/calls");
  });
});
