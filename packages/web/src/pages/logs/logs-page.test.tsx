import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  useWorkspaceAuthStore,
  type WorkspaceAuthSession,
} from "~/entities/workspace-auth/workspace-auth.model";
import * as clipboard from "~/platform/desktop/clipboard";
import { publishWorkspaceConnection } from "~/platform/realtime/workspace-connection.model";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import * as diagnosticsMemory from "~/shared/lib/diagnostics-memory.lib";
import { clearLogHistory, createLogger, setMinLevel } from "~/shared/lib/logger";
import {
  readWorkspaceMessengerCacheDiagnostics,
  type WorkspaceMessengerCacheDiagnostics,
} from "~/shared/lib/workspace-messenger-cache-db";
import type * as WorkspaceMessengerCacheDb from "~/shared/lib/workspace-messenger-cache-db";
import { renderWithProviders } from "~/test/render";
import { LogsPage } from "./logs-page.ui";

const downloadLogsAsFileMock = vi.fn();

vi.mock("~/shared/lib/workspace-messenger-cache-db", async (importOriginal) => ({
  ...(await importOriginal<typeof WorkspaceMessengerCacheDb>()),
  readWorkspaceMessengerCacheDiagnostics: vi.fn(),
}));

vi.mock("./logs-export.lib", () => ({
  downloadLogsAsFile: (...args: unknown[]) => downloadLogsAsFileMock(...args),
}));

function session(accountId: string): WorkspaceAuthSession {
  return {
    accountId,
    instanceId: accountId,
    organizationId: accountId,
    organizationOrigin: `https://${accountId}.example.invalid`,
    projectId: accountId,
    userUuid: accountId,
    accessToken: "test-token",
    runtimeGeneration: 1,
    login: accountId,
    profile: {
      uuid: accountId,
      username: accountId,
      firstName: null,
      lastName: null,
      email: null,
    },
  };
}

function openLogsModal() {
  fireEvent.click(screen.getByRole("button", { name: /view logs/i }));
}

describe("LogsPage", () => {
  beforeEach(() => {
    clearLogHistory();
    setMinLevel("debug");
    downloadLogsAsFileMock.mockReset();
    vi.mocked(readWorkspaceMessengerCacheDiagnostics).mockReset().mockResolvedValue(null);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    useWorkspaceAuthStore.setState({ sessions: [], currentAccountId: null });
    clearLogHistory();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("discards a late cache snapshot for the previously selected account", async () => {
    const first = session("first");
    const second = session("second");
    const firstKey = workspaceRuntimeOwnerKey(first);
    const secondKey = workspaceRuntimeOwnerKey(second);
    function snapshot(ownerKey: string, messagesCount: number): WorkspaceMessengerCacheDiagnostics {
      return {
        ownerKey,
        messagesCount,
        hasOwnerMeta: false,
        ownerMetaLastHydratedAt: null,
        streamsCount: 0,
        conversationsCount: 0,
        foldersCount: 0,
      };
    }
    const previous = Promise.withResolvers<WorkspaceMessengerCacheDiagnostics>();
    vi.mocked(readWorkspaceMessengerCacheDiagnostics).mockImplementation((ownerKey) =>
      ownerKey === firstKey ? previous.promise : Promise.resolve(snapshot(secondKey, 222)),
    );
    useWorkspaceAuthStore.setState({
      sessions: [first, second],
      currentAccountId: first.accountId,
    });
    renderWithProviders(<LogsPage />);
    expect(readWorkspaceMessengerCacheDiagnostics).toHaveBeenCalledWith(firstKey);

    act(() => {
      useWorkspaceAuthStore.getState().setCurrentAccountId(second.accountId);
    });
    const cache = await screen.findByText("222 cached messages");
    expect(cache).not.toBeVisible();
    fireEvent.click(screen.getByText("Local cache"));
    expect(cache).toBeVisible();
    await act(() => {
      previous.resolve(snapshot(firstKey, 111));
      return previous.promise.then(() => undefined);
    });
    expect(screen.getByText("222 cached messages")).toBeVisible();
  });

  it("renders in-memory log entries in the logs modal", () => {
    const log = createLogger("logs-test");
    log.warn("Something odd happened", { status: 500 });

    renderWithProviders(<LogsPage />);
    openLogsModal();

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText(/something odd happened/i)).toBeInTheDocument();
    expect(screen.getAllByText(/logs-test/i).length).toBeGreaterThan(0);
  });

  it("keeps log list hidden until the modal is opened", () => {
    const log = createLogger("logs-test");
    log.info("Hidden until modal opens");

    renderWithProviders(<LogsPage />);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByText(/hidden until modal opens/i)).not.toBeInTheDocument();
  });

  it("clears log history from the modal", () => {
    const log = createLogger("logs-test");
    log.error("Critical issue");

    renderWithProviders(<LogsPage />);
    openLogsModal();
    fireEvent.click(screen.getByRole("button", { name: /clear logs/i }));

    expect(screen.getByText(/no logs yet/i)).toBeInTheDocument();
  });

  it("exports current log history on demand from the modal", () => {
    const log = createLogger("logs-test");
    log.info("Ready to export");

    renderWithProviders(<LogsPage />);
    openLogsModal();
    fireEvent.click(screen.getByRole("button", { name: /export logs/i }));

    expect(downloadLogsAsFileMock).toHaveBeenCalledTimes(1);
  });

  it("filters displayed entries by selected log level", () => {
    const log = createLogger("logs-test");
    log.info("Info entry");
    log.error("Error entry");

    renderWithProviders(<LogsPage />);
    openLogsModal();

    fireEvent.click(screen.getByRole("combobox", { name: /log level/i }));
    fireEvent.click(within(screen.getByRole("listbox")).getByRole("option", { name: "Error" }));

    const logList = within(screen.getByRole("list", { name: /session log entries/i }));
    expect(logList.getByText(/error entry/i)).toBeInTheDocument();
    expect(logList.queryByText(/info entry/i)).not.toBeInTheDocument();
  });

  it("filters entries by scope and search query", () => {
    const alphaLog = createLogger("alpha-scope");
    const betaLog = createLogger("beta-scope");
    alphaLog.info("alpha handshake complete");
    betaLog.error("beta critical failure");

    renderWithProviders(<LogsPage />);
    openLogsModal();

    fireEvent.click(screen.getByRole("combobox", { name: /log scope/i }));
    fireEvent.click(
      within(screen.getByRole("listbox")).getByRole("option", { name: "beta-scope" }),
    );

    const logList = within(screen.getByRole("list", { name: /session log entries/i }));
    expect(logList.getByText(/beta critical failure/i)).toBeInTheDocument();
    expect(logList.queryByText(/alpha handshake complete/i)).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole("searchbox", { name: /search logs/i }), {
      target: { value: "critical" },
    });
    expect(logList.getByText(/beta critical failure/i)).toBeInTheDocument();

    fireEvent.change(screen.getByRole("searchbox", { name: /search logs/i }), {
      target: { value: "handshake" },
    });
    expect(logList.queryByText(/beta critical failure/i)).not.toBeInTheDocument();
  });

  it("does not render settings navigation action in diagnostics header", () => {
    renderWithProviders(<LogsPage />);

    expect(screen.queryByRole("button", { name: /^settings$/i })).not.toBeInTheDocument();
  });

  it("renders compact filter controls to preserve log viewport space", () => {
    renderWithProviders(<LogsPage />);
    openLogsModal();

    const searchInput = screen.getByRole("searchbox", { name: /search logs/i });
    const resetButton = screen.getByRole("button", { name: /reset filters/i });

    expect(searchInput).toHaveClass("h-8");
    expect(resetButton).toHaveClass("h-8");
    expect(resetButton).not.toHaveClass("mt-5");
  });

  it("updates list when new logs arrive via subscribeLogHistory", async () => {
    renderWithProviders(<LogsPage />);
    openLogsModal();
    expect(screen.queryByText(/live entry/i)).not.toBeInTheDocument();

    const log = createLogger("live-subscribe");
    log.info("Live entry");

    await waitFor(() => {
      expect(screen.getByText(/live entry/i)).toBeInTheDocument();
    });
  });

  it("filters entries by log source", () => {
    const apiLog = createLogger("api");
    const actionLog = createLogger("action");
    apiLog.info("API trace");
    actionLog.info("User switched org");

    renderWithProviders(<LogsPage />);
    openLogsModal();

    fireEvent.click(screen.getByRole("combobox", { name: /log source/i }));
    fireEvent.click(within(screen.getByRole("listbox")).getByRole("option", { name: "Actions" }));

    expect(screen.getByText(/user switched org/i)).toBeInTheDocument();
    expect(screen.queryByText(/api trace/i)).not.toBeInTheDocument();
  });

  it("renders compact log rows for denser diagnostics scanning", () => {
    const log = createLogger("compact-row");
    log.info("Compact row entry");

    renderWithProviders(<LogsPage />);
    openLogsModal();

    const entryMessage = screen.getByText(/compact row entry/i);
    const row = entryMessage.closest("li");

    expect(row).not.toBeNull();
    expect(row).toHaveClass("p-2");
    expect(entryMessage).toHaveClass("text-xs");
  });

  it("shows log counts only inside the modal", () => {
    createLogger("logs-test").warn("Count me");
    renderWithProviders(<LogsPage />);
    expect(screen.queryByRole("group", { name: "Log counts" })).not.toBeInTheDocument();

    openLogsModal();
    const counts = within(screen.getByRole("dialog")).getByRole("group", { name: "Log counts" });
    expect(counts).toHaveTextContent("warn: 1");
  });

  it("updates connection status live and drops it on account change", () => {
    const owner = session("first");
    const second = session("second");
    useWorkspaceAuthStore.setState({
      sessions: [owner, second],
      currentAccountId: owner.accountId,
    });
    const controller = new AbortController();
    renderWithProviders(<LogsPage />);
    expect(screen.getByText("Unavailable")).toBeInTheDocument();
    act(() => {
      publishWorkspaceConnection(
        {
          owner,
          ownerKey: workspaceRuntimeOwnerKey(owner),
          mode: "connected",
          reconnectAttempt: 0,
        },
        controller.signal,
      );
    });
    expect(screen.getByText("Healthy")).toBeInTheDocument();
    act(() => useWorkspaceAuthStore.getState().setCurrentAccountId(second.accountId));
    expect(screen.getByText("Unavailable")).toBeInTheDocument();
    controller.abort();
  });

  it.each([
    ["Connection report", true, "Connection report copied"],
    ["Full snapshot", true, "Snapshot copied"],
    ["Connection report", false, "Copy failed"],
  ] as const)("copies %s (success = %s) from the keyboard menu", async (name, success, label) => {
    const write = vi.spyOn(clipboard, "writeText").mockResolvedValue(success);
    renderWithProviders(<LogsPage />);
    fireEvent.keyDown(screen.getByRole("button", { name: "Copy" }), { key: "ArrowDown" });
    fireEvent.click(screen.getByRole("menuitem", { name }));

    expect(await screen.findByRole("button", { name: label })).toBeVisible();
    const text = await write.mock.calls[0]?.[0];
    if (text == null) throw new Error("Missing clipboard payload");
    const payload = JSON.parse(text) as Record<string, unknown>;
    expect(payload).toHaveProperty("connection");
    expect("performance" in payload).toBe(name === "Full snapshot");
  });

  it("does not re-read memory or cache when logs arrive", async () => {
    const owner = session("first");
    useWorkspaceAuthStore.setState({ sessions: [owner], currentAccountId: owner.accountId });
    vi.useFakeTimers();
    const collect = vi.spyOn(diagnosticsMemory, "collectDiagnosticsMemorySnapshot");
    renderWithProviders(<LogsPage />);
    expect(collect).toHaveBeenCalledTimes(1);
    expect(readWorkspaceMessengerCacheDiagnostics).toHaveBeenCalledTimes(1);

    await act(async () => {
      createLogger("logs-test").info("Live entry");
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(collect).toHaveBeenCalledTimes(1);
    expect(readWorkspaceMessengerCacheDiagnostics).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /^refresh$/i }));
    expect(collect).toHaveBeenCalledTimes(2);
    expect(readWorkspaceMessengerCacheDiagnostics).toHaveBeenCalledTimes(2);
  });

  it("shows the version beside status and keeps performance in the advanced snapshot", async () => {
    renderWithProviders(<LogsPage />);
    const overview = within(screen.getByRole("region", { name: "Overview" }));
    expect(overview.getByText(/^connection$/i)).toBeInTheDocument();
    expect(overview.getByText(/^session$/i)).toBeInTheDocument();
    const version = overview.getByText(`v${import.meta.env.VITE_APP_VERSION ?? "dev"}`);
    expect(version.parentElement).toHaveTextContent(/unavailable/i);
    expect(
      overview.queryByText(/^(realtime|stores|runtime|performance)$/i),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("Advanced snapshot"));
    expect(await screen.findByText(/"performance":/)).toBeVisible();
  });

  it("shows recent errors section when errors exist", () => {
    const log = createLogger("logs-test");
    log.error("Recent failure");

    renderWithProviders(<LogsPage />);
    openLogsModal();

    expect(screen.getByText(/recent errors/i)).toBeInTheDocument();
    expect(screen.getAllByText(/recent failure/i).length).toBeGreaterThan(0);
  });

  it("keeps Chromium heap metrics hidden until memory is expanded", async () => {
    vi.stubGlobal("performance", {
      now: performance.now.bind(performance),
      memory: {
        usedJSHeapSize: 20 * 1024 * 1024,
        totalJSHeapSize: 24 * 1024 * 1024,
        jsHeapSizeLimit: 100 * 1024 * 1024,
      },
    });

    renderWithProviders(<LogsPage />);

    const heap = await screen.findByText(/20\.0 MB/i);
    expect(heap).not.toBeVisible();
    fireEvent.click(screen.getByText(/^memory$/i));
    expect(heap).toBeVisible();

    vi.unstubAllGlobals();
  });

  it("shows electron process table and cpu column when electron diagnostics API is available", async () => {
    vi.stubGlobal("performance", {
      now: performance.now.bind(performance),
      memory: {
        usedJSHeapSize: 20 * 1024 * 1024,
        totalJSHeapSize: 24 * 1024 * 1024,
        jsHeapSizeLimit: 100 * 1024 * 1024,
      },
    });
    (window as unknown as Record<string, unknown>).electronAPI = {
      platform: "darwin",
      diagnostics: {
        getMemorySnapshot: vi.fn().mockResolvedValue({
          collectedAt: "2026-01-01T00:00:00.000Z",
          main: { rss: 100, heapUsed: 50, heapTotal: 80, external: 0, arrayBuffers: 0 },
          system: { total: 16000, free: 8000 },
          processes: [
            {
              pid: 42,
              type: "Browser",
              memory: { workingSetSize: 256, peakWorkingSetSize: 300 },
              cpu: { percentCPUUsage: 12.5 },
            },
          ],
          totalWorkingSetKb: 256,
        }),
        getRendererMemory: vi.fn().mockResolvedValue({
          processMemory: { private: 200, residentSet: 180, shared: 20 },
          heapStatistics: { usedHeapSize: 64 },
          blinkMemoryInfo: { allocated: 32, total: 40 },
        }),
      },
    };

    renderWithProviders(<LogsPage />);

    fireEvent.click(screen.getByText(/^memory$/i));
    await waitFor(() => {
      expect(screen.getByText("Browser")).toBeInTheDocument();
      expect(screen.getByText("42")).toBeInTheDocument();
      expect(screen.getByText("12.5%")).toBeInTheDocument();
    });

    delete (window as unknown as Record<string, unknown>).electronAPI;
    vi.unstubAllGlobals();
  });
});
