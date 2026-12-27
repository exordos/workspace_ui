import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useThemeStore } from "~/entities/theme/theme.model";
import { useSettingsStore } from "~/features/settings/settings.model";
import { setLocale } from "~/i18n/i18n";
import { renderWithProviders } from "~/test/render";
import {
  resetWorkspaceSessionScope,
  setWorkspaceSessionScope,
} from "~/test/workspace-session.fixture";
import { RightPanelUserAppearance, RightPanelUserSettings } from "./right-panel-user-settings.ui";

vi.mock("~/shared/lib/notification-sound", () => ({
  playNotificationSound: vi.fn(),
}));

const { isElectronMock, isElectronDarwinMock } = vi.hoisted(() => ({
  isElectronMock: vi.fn(() => false),
  isElectronDarwinMock: vi.fn(() => false),
}));
vi.mock("~/shared/lib/electron", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isElectron: isElectronMock,
  isElectronDarwin: isElectronDarwinMock,
}));

describe("RightPanelUserSettings", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    isElectronMock.mockReturnValue(false);
    isElectronDarwinMock.mockReturnValue(false);
    act(() => {
      resetWorkspaceSessionScope();
      useSettingsStore.getState().resetToDefaults();
      useThemeStore.setState({ mode: "system", paletteId: "blue-cold" });
      setLocale("en");
    });
  });

  it("opens shortcuts over settings and restores focus without closing the drawer", async () => {
    const closeDrawer = vi.fn();
    renderWithProviders(<RightPanelUserSettings onBack={vi.fn()} onClose={closeDrawer} />);
    const trigger = screen.getByRole("button", { name: "Keyboard shortcuts" });
    fireEvent.click(trigger);
    const dialog = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(closeDrawer).not.toHaveBeenCalled();
  });

  it("lets users disable the audio animation independently of sound", () => {
    renderWithProviders(<RightPanelUserSettings onBack={vi.fn()} onClose={vi.fn()} />);
    const toggle = screen.getByRole("switch", { name: "Audio player animation" });
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    expect(toggle).not.toBeChecked();
    expect(useSettingsStore.getState().audioPlayerAnimation).toBe(false);
    expect(useSettingsStore.getState().notificationSound).toBe("default");
    fireEvent.click(toggle);
    expect(toggle).toBeChecked();
  });

  it("lets macOS desktop users disable and re-enable Dock bouncing", () => {
    isElectronDarwinMock.mockReturnValue(true);
    const { unmount } = renderWithProviders(
      <RightPanelUserSettings onBack={vi.fn()} onClose={vi.fn()} />,
    );
    const toggle = screen.getByRole("switch", { name: "Bounce Dock icon" });
    expect(toggle).toBeChecked();

    fireEvent.click(toggle);
    expect(toggle).not.toBeChecked();
    expect(useSettingsStore.getState().dockBounceEnabled).toBe(false);
    expect(useSettingsStore.getState().notificationSound).toBe("default");

    unmount();
    renderWithProviders(<RightPanelUserSettings onBack={vi.fn()} onClose={vi.fn()} />);
    const restoredToggle = screen.getByRole("switch", { name: "Bounce Dock icon" });
    expect(restoredToggle).not.toBeChecked();
    fireEvent.click(restoredToggle);
    expect(restoredToggle).toBeChecked();
  });

  it("hides the Dock bounce preference outside the macOS desktop app", () => {
    renderWithProviders(<RightPanelUserSettings onBack={vi.fn()} onClose={vi.fn()} />);
    expect(screen.queryByRole("switch", { name: "Bounce Dock icon" })).not.toBeInTheDocument();
  });

  it("does not offer a separate call window on desktop", () => {
    isElectronMock.mockReturnValue(true);
    renderWithProviders(<RightPanelUserSettings onBack={vi.fn()} onClose={vi.fn()} />);
    expect(
      screen.queryByRole("switch", { name: "Open calls in a separate window" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the latest topic hint inside its option before and after selecting either mode", () => {
    renderWithProviders(<RightPanelUserSettings onBack={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByText("What to open when clicking a chat")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("right-panel-settings-chat-click-trigger"));
    const general = screen.getByRole("button", { name: "General chat and topics" });
    const latest = screen.getByRole("button", { name: "Latest topic" });
    const panel = screen.getByTestId("right-panel-settings-chat-click-options");
    const hintText = "Click the avatar to open the general chat";
    const hint = within(latest).getByText(hintText);
    expect(within(panel).getAllByRole("listitem")).toHaveLength(2);
    expect(latest).toHaveAccessibleDescription(hintText);
    expect(hint).toBeVisible();
    expect(general).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(hint);
    expect(useSettingsStore.getState().chatClickAction).toBe("latestTopic");
    expect(latest).toHaveAttribute("aria-pressed", "true");
    expect(general).toHaveAttribute("aria-pressed", "false");
    expect(hint).toBeVisible();
    fireEvent.click(general);
    expect(useSettingsStore.getState().chatClickAction).toBe("general");
    expect(hint).toBeVisible();
    expect(within(panel).getAllByRole("listitem")).toHaveLength(2);
  });

  it("navigates back and closes from the nested header", () => {
    const onBack = vi.fn();
    const onClose = vi.fn();

    renderWithProviders(<RightPanelUserSettings onBack={onBack} onClose={onClose} />);

    expect(screen.getByRole("heading", { name: "Settings" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Back" })).not.toHaveAccessibleName("Settings");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    expect(onBack).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("applies typed and stepped topic settings immediately and keeps them on reopen", () => {
    setWorkspaceSessionScope();
    renderWithProviders(<RightPanelUserSettings onBack={vi.fn()} onClose={vi.fn()} />);
    const trigger = screen.getByRole("button", { name: "Topics in streams" });
    fireEvent.click(trigger);
    const hours = screen.getByRole("spinbutton", { name: "Activity period, h" });
    const minimum = screen.getByRole("spinbutton", { name: "Minimum topics" });
    expect(hours).toHaveValue(24);
    expect(minimum).toHaveValue(3);

    fireEvent.change(hours, { target: { value: "168" } });
    expect(useSettingsStore.getState().topicActivityHours).toBe(168);
    fireEvent.click(screen.getByRole("button", { name: "Increase activity period" }));
    expect(hours).toHaveValue(169);
    fireEvent.change(minimum, { target: { value: "2" } });
    const decrease = screen.getByRole("button", { name: "Decrease minimum topics" });
    fireEvent.click(decrease);
    expect(useSettingsStore.getState().minimumVisibleTopics).toBe(1);
    expect(decrease).toBeDisabled();
    fireEvent.click(trigger);
    fireEvent.click(trigger);
    expect(screen.getByRole("spinbutton", { name: "Activity period, h" })).toHaveValue(169);
    expect(screen.getByRole("spinbutton", { name: "Minimum topics" })).toHaveValue(1);
  });

  it("restores the last valid value after incomplete or invalid numeric input", () => {
    renderWithProviders(<RightPanelUserSettings onBack={vi.fn()} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Topics in streams" }));
    const minimum = screen.getByRole("spinbutton", { name: "Minimum topics" });
    fireEvent.change(minimum, { target: { value: "7" } });
    for (const value of ["", "0", "-2", "1.5", "9007199254740992"]) {
      fireEvent.change(minimum, { target: { value } });
      expect(useSettingsStore.getState().minimumVisibleTopics).toBe(7);
      fireEvent.blur(minimum);
      expect(minimum).toHaveValue(7);
    }
  });

  it("associates each independent settings trigger with its expandable region", () => {
    renderWithProviders(<RightPanelUserSettings onBack={vi.fn()} onClose={vi.fn()} />);

    expect(screen.getByTestId("right-panel-settings-sound-trigger")).toHaveClass(
      "-mx-2",
      "w-[calc(100%+1rem)]",
      "px-2",
      "py-1.5",
    );

    expect(screen.getByTestId("right-panel-settings-sound-trigger")).not.toHaveAttribute(
      "aria-label",
    );
    expect(screen.getByTestId("right-panel-settings-language-trigger")).not.toHaveAttribute(
      "aria-label",
    );
    expect(screen.getByTestId("right-panel-settings-timeout-trigger")).not.toHaveAttribute(
      "aria-label",
    );
    expect(screen.getByTestId("right-panel-settings-sound-trigger")).toHaveAccessibleName(
      /notification sound.*default/i,
    );
    expect(screen.getByTestId("right-panel-settings-language-trigger")).toHaveAccessibleName(
      /language.*english/i,
    );
    expect(screen.getByTestId("right-panel-settings-timeout-trigger")).toHaveAccessibleName(
      /auto sign-out.*3 days/i,
    );

    const sections = [
      ["topics", "right-panel-settings-topics-options"],
      ["sound", "right-panel-settings-sound-options"],
      ["language", "right-panel-settings-language-options"],
      ["timeout", "right-panel-settings-timeout-options"],
    ] as const;

    for (const [section, panelId] of sections) {
      const trigger = screen.getByTestId(`right-panel-settings-${section}-trigger`);
      expect(trigger).toHaveAttribute("aria-expanded", "false");
      expect(trigger).toHaveAttribute("aria-controls", panelId);
      fireEvent.click(trigger);
      expect(trigger).toHaveAttribute("aria-expanded", "true");
      expect(trigger).toHaveClass("-mx-2", "w-[calc(100%+1rem)]", "px-2");
      const panel = screen.getByTestId(panelId);
      expect(panel).toHaveAttribute("id", panelId);
      expect(panel).toHaveAttribute("role", "region");
      expect(panel).toHaveAttribute("aria-labelledby", trigger.id);
      expect(panel).toHaveClass("panel-menu-list", "w-full");
      expect(panel).toHaveAttribute("data-divider-inset", "compact");
      expect(panel).not.toHaveClass("-mx-2", "w-[calc(100%+1rem)]");
    }

    expect(screen.getByTestId("right-panel-settings-sound-options")).toBeInTheDocument();
    expect(screen.getByTestId("right-panel-settings-language-options")).toBeInTheDocument();
    expect(screen.getByTestId("right-panel-settings-timeout-options")).toBeInTheDocument();

    expect(screen.getByRole("button", { name: "Default" })).toHaveClass(
      "hover:bg-sidebar-hover",
      "focus-visible:ring-inset",
    );
  });

  it("keeps settings sections independently expanded and updates the timeout after saving", () => {
    setWorkspaceSessionScope();
    renderWithProviders(<RightPanelUserSettings onBack={vi.fn()} onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /notification sound/i }));
    expect(screen.getByTestId("right-panel-settings-sound-options")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /language/i }));
    expect(screen.getByTestId("right-panel-settings-sound-options")).toBeInTheDocument();
    expect(screen.getByTestId("right-panel-settings-language-options")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /auto sign-out/i }));
    expect(screen.getByTestId("right-panel-settings-sound-options")).toBeInTheDocument();
    expect(screen.getByTestId("right-panel-settings-language-options")).toBeInTheDocument();
    expect(screen.getByTestId("right-panel-settings-timeout-options")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /notification sound/i }));
    expect(screen.queryByTestId("right-panel-settings-sound-options")).not.toBeInTheDocument();
    expect(screen.getByTestId("right-panel-settings-language-options")).toBeInTheDocument();

    const sixHours = screen.getByRole("button", { name: "6 hours" });
    vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {
      throw new Error("storage unavailable");
    });
    fireEvent.click(sixHours);
    expect(sixHours).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "3 days" })).toHaveAttribute("aria-pressed", "true");
    expect(useSettingsStore.getState().authIdleTimeout).toBe("3d");

    fireEvent.click(sixHours);
    expect(sixHours).toHaveAttribute("aria-pressed", "true");
    expect(useSettingsStore.getState().authIdleTimeout).toBe("6h");
    expect(screen.getByTestId("right-panel-settings-timeout-options")).toBeInTheDocument();
  });
});

describe("RightPanelUserAppearance", () => {
  afterEach(() => {
    useSettingsStore.getState().resetToDefaults();
    useThemeStore.setState({ mode: "system", paletteId: "blue-cold" });
  });

  it("applies theme mode, palette, sorting, folder layout, and density actions", () => {
    renderWithProviders(<RightPanelUserAppearance onBack={vi.fn()} onClose={vi.fn()} />);

    expect(screen.getByRole("heading", { name: "Appearance" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Back" })).not.toHaveAccessibleName("Appearance");

    fireEvent.click(screen.getByRole("button", { name: /theme settings/i }));
    fireEvent.click(screen.getByTestId("settings-theme-mode-dark"));
    fireEvent.click(screen.getByTestId("settings-theme-palette-emerald-chat"));
    expect(useThemeStore.getState().mode).toBe("dark");
    expect(useThemeStore.getState().paletteId).toBe("emerald-chat");

    fireEvent.click(screen.getByRole("button", { name: /stream and topic order/i }));
    fireEvent.click(screen.getByRole("button", { name: "Unread first" }));
    expect(useSettingsStore.getState().messengerSidebarSortMode).toBe("unread_first");
    fireEvent.click(screen.getByRole("button", { name: "By name" }));
    expect(useSettingsStore.getState().messengerSidebarSortMode).toBe("alphabetical");

    fireEvent.click(screen.getByRole("button", { name: /folder layout/i }));
    fireEvent.click(screen.getByRole("button", { name: "Horizontal tabs" }));
    expect(useSettingsStore.getState().folderRailLayout).toBe("horizontal");

    fireEvent.click(screen.getByRole("button", { name: /chat list density/i }));
    fireEvent.click(screen.getByRole("button", { name: "Compact" }));
    expect(useSettingsStore.getState().chatListDensity).toBe("compact");
    expect(screen.getByTestId("right-panel-appearance-theme-options")).toBeInTheDocument();
    expect(screen.getByTestId("right-panel-appearance-sorting-options")).toBeInTheDocument();
    expect(screen.getByTestId("right-panel-appearance-folder-options")).toBeInTheDocument();
    expect(screen.getByTestId("right-panel-appearance-density-options")).toBeInTheDocument();
  });

  it("keeps the muted chat switch independent of the three sorting options", () => {
    renderWithProviders(<RightPanelUserAppearance onBack={vi.fn()} onClose={vi.fn()} />);
    const toggle = screen.getByRole("switch", { name: "Show muted chats at the bottom" });
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    expect(toggle).not.toBeChecked();
    fireEvent.click(screen.getByTestId("right-panel-appearance-sorting-trigger"));
    const options = within(screen.getByTestId("right-panel-appearance-sorting-options"));
    expect(options.getAllByRole("button")).toHaveLength(3);
    expect(options.getByRole("button", { name: "Last message" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const byName = options.getByRole("button", { name: "By name" });
    fireEvent.click(byName);
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(toggle).toBeChecked();
    expect(byName).toHaveAttribute("aria-pressed", "true");
  });

  it("uses the Figma theme glyph for each mode segment", () => {
    renderWithProviders(<RightPanelUserAppearance onBack={vi.fn()} onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /theme settings/i }));

    // Figma Bridge 17068:37729 uses these exact leaf-vector exports.
    const expectedIcons = [
      ["light", "18", "0 0 18 18", "#FFD633"],
      ["dark", "16", "0 0 16 16", "#F7FDFF"],
      ["system", "17", "0 0 17 15", "#707070"],
    ] as const;

    for (const [mode, size, viewBox, fill] of expectedIcons) {
      const button = screen.getByTestId(`settings-theme-mode-${mode}`);
      const icon = button.querySelector("svg");
      expect(button).toHaveClass("rounded-[8px]");
      expect(icon?.parentElement).toHaveClass("h-5", "w-5");
      expect(icon).toHaveAttribute("width", size);
      expect(icon).toHaveAttribute("height", size);
      expect(icon).toHaveAttribute("viewBox", viewBox);
      expect(icon?.querySelector("path")).toHaveAttribute("fill", fill);
    }

    const segmentGroup = screen.getByTestId("settings-theme-mode-system").parentElement;
    expect(segmentGroup).toHaveClass("rounded-[8px]", "p-1", "gap-2");
    expect(screen.getByTestId("settings-theme-mode-system")).toHaveClass("bg-card-bg");
    expect(screen.getByTestId("settings-theme-mode-system")).not.toHaveClass("bg-card-bg-active");

    fireEvent.click(screen.getByTestId("settings-theme-mode-dark"));
    expect(screen.getByTestId("settings-theme-mode-dark")).toHaveClass("bg-card-bg");
    expect(screen.getByTestId("settings-theme-mode-dark")).not.toHaveClass("bg-card-bg-active");
  });

  it("uses the Figma list_arrow glyph for stream and topic order", () => {
    renderWithProviders(<RightPanelUserAppearance onBack={vi.fn()} onClose={vi.fn()} />);

    const sortingTrigger = screen.getByTestId("right-panel-appearance-sorting-trigger");
    const sortingIcon = sortingTrigger.querySelector("svg");

    expect(sortingIcon).toHaveAttribute("viewBox", "0 0 24 17");
    expect(sortingIcon?.querySelector("path")).toHaveAttribute("fill", "#707070");
  });

  it("keeps all appearance regions open and linked independently", () => {
    renderWithProviders(<RightPanelUserAppearance onBack={vi.fn()} onClose={vi.fn()} />);

    const appearanceSections = screen.getByTestId("right-panel-appearance-sections");
    expect(appearanceSections).toHaveClass("panel-menu-list", "space-y-0", "px-2");
    expect(appearanceSections).toHaveAttribute("data-divider-inset", "none");
    expect(appearanceSections.children).toHaveLength(6);

    expect(screen.getByTestId("right-panel-appearance-theme-trigger")).toHaveClass(
      "-mx-2",
      "w-[calc(100%+1rem)]",
      "px-2",
      "py-1.5",
    );

    const sections = [
      ["theme", "right-panel-appearance-theme-options"],
      ["sorting", "right-panel-appearance-sorting-options"],
      ["folder", "right-panel-appearance-folder-options"],
      ["density", "right-panel-appearance-density-options"],
      ["background", "right-panel-appearance-background-options"],
    ] as const;

    for (const [section, panelId] of sections) {
      const trigger = screen.getByTestId(`right-panel-appearance-${section}-trigger`);
      expect(trigger).toHaveAttribute("aria-expanded", "false");
      expect(trigger).toHaveAttribute("aria-controls", panelId);
      fireEvent.click(trigger);
      expect(trigger).toHaveAttribute("aria-expanded", "true");
      expect(trigger).toHaveClass("-mx-2", "w-[calc(100%+1rem)]", "px-2");
      const panel = screen.getByTestId(panelId);
      expect(panel).toHaveAttribute("role", "region");
      expect(panel).toHaveAttribute("aria-labelledby", trigger.id);
      expect(panel).toHaveClass("panel-menu-list", "w-full");
      expect(panel).toHaveAttribute("data-divider-inset", "compact");
      expect(panel).not.toHaveClass("-mx-2", "w-[calc(100%+1rem)]");
    }

    expect(screen.getByTestId("right-panel-appearance-theme-options")).toBeInTheDocument();
    expect(screen.getByTestId("right-panel-appearance-sorting-options")).toBeInTheDocument();
    expect(screen.getByTestId("right-panel-appearance-folder-options")).toBeInTheDocument();
    expect(screen.getByTestId("right-panel-appearance-density-options")).toBeInTheDocument();
  });
});
