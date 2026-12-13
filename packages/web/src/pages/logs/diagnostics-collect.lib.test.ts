import { describe, expect, it } from "vitest";
import type { WorkspaceConnection } from "~/platform/realtime/workspace-connection.model";
import type { LogEntry } from "~/shared/lib/logger";
import {
  collectDiagnosticsPageSnapshot,
  resolveDiagnosticsOverallStatus,
} from "./diagnostics-collect.lib";

const readyConnection: WorkspaceConnection = { mode: "connected", reconnectAttempt: 0 };

function createEntry(partial: Partial<LogEntry> & Pick<LogEntry, "level" | "message">): LogEntry {
  return {
    timestamp: partial.timestamp ?? new Date().toISOString(),
    level: partial.level,
    scope: partial.scope ?? "test",
    runtime: partial.runtime ?? "browser",
    message: partial.message,
    data: partial.data,
  };
}

describe("resolveDiagnosticsOverallStatus", () => {
  it.each([
    ["connected", "healthy"],
    ["offline", "offline"],
    ["starting", "connecting"],
    ["catching_up", "connecting"],
    ["auth_refreshing", "connecting"],
    ["reconnecting", "degraded"],
    ["failed", "degraded"],
    ["stopped", "unavailable"],
    ["unavailable", "unavailable"],
  ] as const)("maps %s to %s", (phase, status) => {
    expect(resolveDiagnosticsOverallStatus(phase)).toBe(status);
  });
});

describe("collectDiagnosticsPageSnapshot", () => {
  it("collects runtime notification permission without push state", () => {
    const snapshot = collectDiagnosticsPageSnapshot({
      pathname: "/settings/logs",
      entries: [],
      filteredCount: 0,
      connection: readyConnection,
      online: false,
      memorySnapshot: null,
      vitals: [],
      cache: null,
      sessionRemainingMs: null,
      authIdleTimeoutMs: null,
      currentUserUuid: "user-uuid-1",
      workspaceSessionsCount: 1,
      workspaceAccountId: "account-1",
      workspaceInstanceId: "instance-1",
      workspaceOrganizationOrigin: "https://workspace.example.com",
      workspaceProjectId: "project-1",
      workspaceUserUuid: "user-uuid-1",
      workspaceLogin: "user@example.com",
      workspaceOwnerKey: "owner-key-1",
      settingsLanguage: "en",
      themeMode: "dark",
      themePalette: "orange-warm",
      prioritizePersonalUnread: false,
      prioritizeUnmutedUnreadChannels: false,
      notificationSound: "default",
      folderRailLayout: "expanded",
    });

    expect(snapshot.overallStatus).toBe("offline");
    expect(snapshot.connection.phase).toBe("offline");
    expect(snapshot).not.toHaveProperty("push");
    expect(snapshot).not.toHaveProperty("stores");
    expect(snapshot.realtime).toEqual({
      online: snapshot.runtime.online,
      tabVisible: snapshot.runtime.tabVisible,
    });
    expect(snapshot.notifications.permission).toBe("unsupported");
  });

  it("keeps recent log errors separate from a healthy connection", () => {
    const snapshot = collectDiagnosticsPageSnapshot({
      pathname: "/settings/logs",
      entries: [
        createEntry({ level: "error", message: "boom", scope: "api" }),
        createEntry({ level: "info", message: "ok" }),
      ],
      filteredCount: 2,
      connection: readyConnection,
      online: true,
      memorySnapshot: null,
      vitals: [],
      cache: null,
      sessionRemainingMs: 120_000,
      authIdleTimeoutMs: 86_400_000,
      currentUserUuid: null,
      workspaceSessionsCount: 0,
      workspaceAccountId: null,
      workspaceInstanceId: null,
      workspaceOrganizationOrigin: null,
      workspaceProjectId: null,
      workspaceUserUuid: null,
      workspaceLogin: null,
      workspaceOwnerKey: null,
      settingsLanguage: "en",
      themeMode: "dark",
      themePalette: "orange-warm",
      prioritizePersonalUnread: false,
      prioritizeUnmutedUnreadChannels: false,
      notificationSound: "default",
      folderRailLayout: "expanded",
    });

    expect(snapshot.logs.recentErrors).toHaveLength(1);
    expect(snapshot.logs.recentErrors[0]?.message).toBe("boom");
    expect(snapshot.overallStatus).toBe("healthy");
  });
});
