import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installWorkspaceSessionCleanup } from "~/app/workspace-session/workspace-session-cleanup.lib";
import {
  useWorkspaceAuthStore,
  type WorkspaceAuthSession,
} from "~/entities/workspace-auth/workspace-auth.model";
import { useSettingsStore } from "~/features/settings/settings.model";
import { setLocale, t } from "~/i18n/i18n";
import { useUsersStore } from "~/modules/users/user.model";
import type * as UsersProfileModule from "~/modules/users/users-profile";
import * as messengerCacheDb from "~/shared/lib/workspace-messenger-cache-db";
import { renderWithProviders } from "~/test/render";
import { RightPanelShell as ProductionRightPanelShell } from "./right-panel-shell.ui";
import type { RightPanelAccountScreen, RightPanelProps } from "./right-panel.types";

function RightPanelShell(
  props: Readonly<Omit<RightPanelProps, "accountScreen" | "onAccountScreenChange">>,
) {
  const [accountScreen, setAccountScreen] = useState<RightPanelAccountScreen>("root");
  return (
    <ProductionRightPanelShell
      {...props}
      accountScreen={accountScreen}
      onAccountScreenChange={setAccountScreen}
    />
  );
}

const updateWorkspaceOwnStatusMock = vi.hoisted(() => vi.fn());

vi.mock("./right-panel-external-account.integration", () => ({
  RightPanelConnectExternalAccountDialog: ({ open }: { open: boolean }) =>
    open ? <div role="dialog">Connect external account</div> : null,
  RightPanelExternalAccountsList: ({ onConnect }: { onConnect: () => void }) => (
    <>
      <div data-testid="connected-external-accounts-list">Zulip · connected</div>
      <button type="button" data-testid="connect-external-account-trigger" onClick={onConnect}>
        Connect service
      </button>
    </>
  ),
}));

vi.mock("~/features/manage-external-provider/manage-external-provider-entry.ui", () => ({
  ManageExternalProviderEntry: ({
    runtimeContext,
  }: {
    runtimeContext: WorkspaceAuthSession | null;
  }) => (
    <div data-testid="manage-external-provider-entry">
      {runtimeContext?.organizationId ?? "no-runtime"}
    </div>
  ),
}));

vi.mock("~/modules/users/users-profile", async (importOriginal) => ({
  ...(await importOriginal<typeof UsersProfileModule>()),
  updateWorkspaceOwnStatus: (...args: unknown[]) => updateWorkspaceOwnStatusMock(...args),
}));

function LocationProbe() {
  return <span data-testid="location-path">{useLocation().pathname}</span>;
}

describe("RightPanelShell", () => {
  const workspaceUserUuid = "a225223c-637c-4afa-918f-5f2798b9305f";

  function createWorkspaceUserMenuSession(
    overrides: Partial<WorkspaceAuthSession> = {},
  ): WorkspaceAuthSession {
    const userUuid = overrides.userUuid ?? workspaceUserUuid;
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

  function setWorkspaceUserMenuSession(overrides?: Partial<WorkspaceAuthSession>) {
    const session = createWorkspaceUserMenuSession(overrides);
    useWorkspaceAuthStore.setState({
      currentAccountId: session.accountId,
      runtimeGeneration: 1,
      sessions: [session],
    });
    useUsersStore.getState().upsertUser({
      uuid: workspaceUserUuid,
      username: "alice",
      firstName: "Alice",
      lastName: "Workspace",
      displayName: "Alice Workspace",
      email: "alice@example.com",
      avatarUrl: null,
      status: "active",
      statusEmoji: null,
      statusText: null,
      lastPingAt: "2026-07-01T10:00:00Z",
      createdAt: "2026-07-01T10:00:00Z",
      updatedAt: "2026-07-01T10:00:00Z",
    });
  }

  beforeEach(() => {
    updateWorkspaceOwnStatusMock.mockReset();
    updateWorkspaceOwnStatusMock.mockResolvedValue({ ok: true, user: null });
    return installWorkspaceSessionCleanup();
  });

  afterEach(() => {
    useWorkspaceAuthStore.setState({
      sessions: [],
      currentAccountId: null,
      runtimeGeneration: 0,
    });
    useUsersStore.getState().clear();
    useSettingsStore.getState().resetToDefaults();
    act(() => {
      setLocale("en");
    });
    vi.restoreAllMocks();
  });

  it("renders explicit unsupported info state without Workspace info", () => {
    renderWithProviders(<RightPanelShell title="Legacy channel" />);

    expect(screen.getByText(t("workspaceMessenger.rightPanelUnsupported"))).toBeInTheDocument();
    expect(screen.queryByText("Legacy channel")).not.toBeInTheDocument();
  });

  it("renders settings mode without legacy chat info fallback", () => {
    renderWithProviders(<RightPanelShell mode="settings" title="Settings" />);

    fireEvent.click(screen.getByTestId("user-menu-settings-row"));
    expect(screen.getByTestId("right-panel-settings")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /notification sound/i })).toBeInTheDocument();
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /notification sound/i }));
    });
    expect(screen.getByRole("button", { name: /^digital$/i })).toBeInTheDocument();
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /^digital$/i }));
    });

    expect(useSettingsStore.getState().notificationSound).toBe("digital");
  });

  it("restores the controlled account screen and reports internal back navigation", () => {
    const onAccountScreenChange = vi.fn();
    const { rerender } = renderWithProviders(
      <ProductionRightPanelShell
        mode="user-menu"
        title="Profile"
        accountScreen="root"
        onAccountScreenChange={onAccountScreenChange}
      />,
    );

    fireEvent.click(screen.getByTestId("user-menu-appearance-row"));
    expect(onAccountScreenChange).toHaveBeenCalledWith("appearance");

    rerender(
      <ProductionRightPanelShell
        mode="user-menu"
        title="Profile"
        accountScreen="appearance"
        onAccountScreenChange={onAccountScreenChange}
      />,
    );
    expect(screen.getByTestId("right-panel-appearance")).toBeInTheDocument();

    rerender(
      <ProductionRightPanelShell
        mode="user-menu"
        title="Profile"
        accountScreen="root"
        onAccountScreenChange={onAccountScreenChange}
      />,
    );
    expect(screen.getByTestId("user-menu-appearance-row")).toBeInTheDocument();
  });

  it("uses the shared root menu row alignment for settings and appearance", () => {
    renderWithProviders(<RightPanelShell mode="user-menu" title="Profile" />);

    const rootRows = [
      ["user-menu-settings-row", t("settings.settings")],
      ["user-menu-appearance-row", t("settings.appearance")],
    ] as const;
    for (const [testId, label] of rootRows) {
      const row = screen.getByTestId(testId);
      expect(row).toHaveClass("w-full", "px-4", "py-1.5");
      expect(row).not.toHaveClass("-mx-2", "w-[calc(100%+1rem)]", "px-2");
      expect(row.querySelector(".h-8.w-8")).toBeTruthy();
      expect(within(row).getByText(label, { selector: "span" })).toHaveClass(
        "font-medium",
        "leading-5",
      );
    }
  });

  it("renders the about panel without user-facing technical details", () => {
    renderWithProviders(<RightPanelShell mode="about" title="About" />);

    expect(screen.getByText(t("settings.appVersion"))).toBeInTheDocument();
    expect(screen.getByText(t("licenses.title"))).toBeInTheDocument();
    expect(screen.queryByText("Technical details")).not.toBeInTheDocument();
  });

  it("switches the stream and topic ordering mode from the user menu", () => {
    renderWithProviders(<RightPanelShell mode="user-menu" title="Profile" />);

    fireEvent.click(screen.getByTestId("user-menu-appearance-row"));
    fireEvent.click(screen.getByRole("button", { name: /stream and topic order/i }));
    fireEvent.click(screen.getByRole("button", { name: /^unread first$/i }));

    expect(useSettingsStore.getState().messengerSidebarSortMode).toBe("unread_first");
    expect(screen.getByRole("button", { name: /^unread first$/i })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("renders current Workspace session in user menu", () => {
    setWorkspaceUserMenuSession();

    renderWithProviders(<RightPanelShell mode="user-menu" title="Profile" />);

    const currentServerItem = screen.getByTestId("user-menu-current-server-item");
    expect(within(currentServerItem).getByText(/workspace.example.com/i)).toBeInTheDocument();
    expect(within(currentServerItem).getByText("alice@example.com")).toBeInTheDocument();
    expect(
      within(currentServerItem).queryByRole("button", { name: t("auth.logoutFromOrg") }),
    ).not.toBeInTheDocument();

    const logoutButton = screen.getByTestId("user-menu-logout-button");
    expect(logoutButton).toHaveClass("text-danger");
    expect(logoutButton).toHaveAttribute("aria-label", t("auth.logoutFromOrg"));
    // Same MenuButton icon slot (h-8) + shared logout glyph as the rest of the list
    expect(logoutButton.querySelector("svg")).toHaveAttribute("width", "22");
    expect(logoutButton.querySelector(".h-8.w-8")).toBeTruthy();
  });

  it("opens the external-account feature from the profile and renders its compact list", () => {
    setWorkspaceUserMenuSession();

    renderWithProviders(<RightPanelShell mode="user-menu" title="Profile" />);

    expect(screen.queryByTestId("connected-external-accounts-list")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^external accounts$/i }));
    expect(screen.getByTestId("connected-external-accounts-list")).toHaveTextContent(
      "Zulip · connected",
    );
    expect(screen.getByTestId("manage-external-provider-entry")).toHaveTextContent(
      "workspace.example.com",
    );
    const connectTrigger = screen.getByTestId("connect-external-account-trigger");
    fireEvent.click(connectTrigger);
    expect(screen.getByRole("dialog", { name: "" })).toHaveTextContent("Connect external account");
  });

  it("navigates before user-menu cache cleanup and preserves later navigation", async () => {
    const firstSession = createWorkspaceUserMenuSession();
    const secondSession = createWorkspaceUserMenuSession({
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
    const nextLocation = "/org/next.example.com/project/project-b/calendar";

    renderWithProviders(
      <>
        <LocationProbe />
        <RightPanelShell mode="user-menu" title="Profile" />
        <Link to={nextLocation}>Open calendar</Link>
      </>,
      { route: "/org/workspace.example.com/project/project-a/message/old-message" },
    );

    fireEvent.click(screen.getByRole("button", { name: t("auth.logoutFromOrg") }));

    try {
      await waitFor(() => expect(deleteOwnerCache).toHaveBeenCalledOnce());
      expect(screen.getByTestId("location-path")).toHaveTextContent(
        "/org/next.example.com/project/project-b/inbox",
      );
      expect(useWorkspaceAuthStore.getState().currentAccountId).toBe(secondSession.accountId);
      fireEvent.click(screen.getByRole("link", { name: "Open calendar" }));
      await act(async () => {
        finishCleanup();
        await cleanup;
      });
      expect(screen.getByTestId("location-path")).toHaveTextContent(nextLocation);
    } finally {
      finishCleanup();
      deleteOwnerCache.mockRestore();
    }
  });

  it("saves Workspace status from the user menu", async () => {
    setWorkspaceUserMenuSession({ screenGeneration: 7 });
    renderWithProviders(<RightPanelShell mode="user-menu" title="Profile" />);

    fireEvent.click(screen.getByRole("button", { name: /^status/i }));
    const statusDialog = screen.getByRole("dialog", { name: /^status$/i });
    fireEvent.change(within(statusDialog).getByRole("textbox", { name: /^status$/i }), {
      target: { value: "Booting" },
    });
    fireEvent.click(within(statusDialog).getByRole("checkbox", { name: /away/i }));
    fireEvent.click(within(statusDialog).getByRole("button", { name: /^save$/i }));

    await waitFor(() => {
      expect(updateWorkspaceOwnStatusMock).toHaveBeenCalledWith(
        expect.objectContaining({
          runtimeContext: expect.objectContaining({ runtimeGeneration: 7 }),
          statusText: "Booting",
          away: true,
        }),
      );
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: /^status$/i })).not.toBeInTheDocument(),
    );
  });
});
