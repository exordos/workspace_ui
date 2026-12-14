import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation } from "react-router-dom";
import { useThemeStore } from "~/entities/theme/theme.model";
import {
  selectCurrentWorkspaceRuntimeContext,
  useWorkspaceAuthStore,
} from "~/entities/workspace-auth/workspace-auth.model";
import { getWorkspaceSessionStorageScopeFromAuthState } from "~/entities/workspace-auth/workspace-session-storage-scope.lib";
import { authIdleTimeoutToMs } from "~/features/settings/auth-idle-timeout.lib";
import { useSettingsStore } from "~/features/settings/settings.model";
import { t } from "~/i18n/i18n";
import { writeText } from "~/platform/desktop/clipboard";
import { useWorkspaceConnection } from "~/platform/realtime/workspace-connection.model";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceRuntimeContext } from "~/platform/sessions/workspace-runtime.types";
import { SCROLL_AREA_CLASS } from "~/shared/config/constants";
import { getSessionRemainingMs } from "~/shared/lib/auth-guard";
import type { DiagnosticsMemorySnapshot } from "~/shared/lib/diagnostics-memory.lib";
import { getDiagnosticVitalsSnapshot } from "~/shared/lib/diagnostics-vitals.lib";
import {
  clearLogHistory,
  getLogHistory,
  subscribeLogHistory,
  type LogEntry,
} from "~/shared/lib/logger";
import { isOnline, onStatusChange } from "~/shared/lib/network";
import {
  readWorkspaceMessengerCacheDiagnostics,
  type WorkspaceMessengerCacheDiagnostics,
} from "~/shared/lib/workspace-messenger-cache-db";
import { DropdownMenu } from "~/shared/ui/dropdown-menu";
import { Icon } from "~/shared/ui/icon";
import {
  buildConnectionReportSnapshot,
  collectDiagnosticsPageSnapshot,
  type DiagnosticsPageSnapshot,
} from "./diagnostics-collect.lib";
import { downloadLogsAsFile } from "./logs-export.lib";
import { filterLogEntries } from "./logs-page-logs.ui";
import { LogsPageMemorySection } from "./logs-page-memory.ui";
import { LogsPageCacheSection, LogsPageOverview } from "./logs-page-overview.ui";
import { LogsViewModal } from "./logs-view-modal.ui";
import type { LogSourceFilter } from "./logs-source-filter.lib";

export const LogsPage: React.FC = () => {
  const location = useLocation();
  const [entries, setEntries] = useState<readonly LogEntry[]>(() => [...getLogHistory()].reverse());
  const [levelFilter, setLevelFilter] = useState<LogEntry["level"] | "all">("all");
  const [sourceFilter, setSourceFilter] = useState<LogSourceFilter>("all");
  const [scopeFilter, setScopeFilter] = useState("all");
  const [runtimeFilter, setRuntimeFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [snapshotOpen, setSnapshotOpen] = useState(false);
  const [memorySnapshot, setMemorySnapshot] = useState<DiagnosticsMemorySnapshot | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const online = React.useSyncExternalStore(onStatusChange, isOnline, isOnline);
  const [cacheResult, setCacheResult] = useState<{
    runtime: WorkspaceRuntimeContext;
    snapshot: WorkspaceMessengerCacheDiagnostics | null;
  } | null>(null);
  const [logsModalOpen, setLogsModalOpen] = useState(false);

  const currentWorkspaceSession = useWorkspaceAuthStore((s) => {
    const accountId = s.currentAccountId;
    return accountId != null
      ? (s.sessions.find((session) => session.accountId === accountId) ?? null)
      : null;
  });
  const workspaceSessionsCount = useWorkspaceAuthStore((s) => s.sessions.length);
  const workspaceOwnerKey = useWorkspaceAuthStore(
    (s) => getWorkspaceSessionStorageScopeFromAuthState(s).ownerKey,
  );
  const runtime = useWorkspaceAuthStore(selectCurrentWorkspaceRuntimeContext);
  const connection = useWorkspaceConnection(runtime);
  const cacheSnapshot = cacheResult?.runtime === runtime ? cacheResult.snapshot : null;
  const themeMode = useThemeStore((s) => s.mode);
  const themePalette = useThemeStore((s) => s.paletteId);
  const settingsLanguage = useSettingsStore((s) => s.language);
  const notificationSound = useSettingsStore((s) => s.notificationSound);
  const prioritizePersonalUnread = useSettingsStore((s) => s.prioritizePersonalUnread);
  const prioritizeUnmutedUnreadChannels = useSettingsStore(
    (s) => s.prioritizeUnmutedUnreadChannels,
  );
  const folderRailLayout = useSettingsStore((s) => s.folderRailLayout);
  const authIdleTimeout = useSettingsStore((s) => s.authIdleTimeout);

  const refreshLogs = useCallback(() => {
    setEntries([...getLogHistory()].reverse());
  }, []);

  const refreshDashboard = useCallback(() => {
    refreshLogs();
    setRefreshToken((token) => token + 1);
  }, [refreshLogs]);

  useEffect(() => {
    return subscribeLogHistory(refreshLogs);
  }, [refreshLogs]);

  useEffect(() => {
    if (runtime == null) return undefined;
    let cancelled = false;
    void readWorkspaceMessengerCacheDiagnostics(workspaceRuntimeOwnerKey(runtime)).then(
      (snapshot) => {
        if (!cancelled && useWorkspaceAuthStore.getState().getCurrentRuntimeContext() === runtime) {
          setCacheResult({ runtime, snapshot });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [runtime, refreshToken]);

  const exportLogs = useCallback(() => {
    downloadLogsAsFile(entries);
  }, [entries]);

  const hasEntries = entries.length > 0;

  const filteredCount = useMemo(
    () =>
      filterLogEntries(entries, levelFilter, sourceFilter, scopeFilter, runtimeFilter, searchQuery)
        .length,
    [entries, levelFilter, runtimeFilter, scopeFilter, searchQuery, sourceFilter],
  );

  const diagnosticsSnapshot = useMemo(
    () =>
      collectDiagnosticsPageSnapshot({
        pathname: location.pathname,
        entries,
        filteredCount,
        connection,
        online,
        memorySnapshot,
        vitals: getDiagnosticVitalsSnapshot(),
        cache: cacheSnapshot,
        sessionRemainingMs: getSessionRemainingMs(),
        authIdleTimeoutMs: authIdleTimeoutToMs(authIdleTimeout),
        currentUserUuid: currentWorkspaceSession?.userUuid ?? null,
        workspaceSessionsCount,
        workspaceAccountId: currentWorkspaceSession?.accountId ?? null,
        workspaceInstanceId: currentWorkspaceSession?.instanceId ?? null,
        workspaceOrganizationOrigin: currentWorkspaceSession?.organizationOrigin ?? null,
        workspaceProjectId: currentWorkspaceSession?.projectId ?? null,
        workspaceUserUuid: currentWorkspaceSession?.userUuid ?? null,
        workspaceLogin: currentWorkspaceSession?.login ?? null,
        workspaceOwnerKey,
        settingsLanguage,
        themeMode,
        themePalette,
        prioritizePersonalUnread,
        prioritizeUnmutedUnreadChannels,
        notificationSound,
        folderRailLayout,
      }),
    [
      authIdleTimeout,
      cacheSnapshot,
      connection,
      online,
      currentWorkspaceSession?.accountId,
      currentWorkspaceSession?.instanceId,
      currentWorkspaceSession?.login,
      currentWorkspaceSession?.organizationOrigin,
      currentWorkspaceSession?.projectId,
      currentWorkspaceSession?.userUuid,
      entries,
      filteredCount,
      folderRailLayout,
      location.pathname,
      memorySnapshot,
      notificationSound,
      prioritizePersonalUnread,
      prioritizeUnmutedUnreadChannels,
      settingsLanguage,
      themeMode,
      themePalette,
      workspaceOwnerKey,
      workspaceSessionsCount,
    ],
  );

  const resetFilters = useCallback(() => {
    setSearchQuery("");
    setLevelFilter("all");
    setSourceFilter("all");
    setScopeFilter("all");
    setRuntimeFilter("all");
  }, []);

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <header className="border-b border-border-subtle bg-card-bg px-3 py-2.5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h1 className="truncate text-base font-semibold text-text-primary">
              {t("settings.connectionDiagnostics")}
            </h1>
            <p className="mt-0.5 text-xs text-text-muted">{t("settings.diagnosticsHint")}</p>
          </div>
          <div className="flex max-w-full items-center gap-1 overflow-x-auto pb-0.5">
            <button
              type="button"
              onClick={() => setLogsModalOpen(true)}
              className="h-8 shrink-0 rounded-md border border-border-subtle bg-card-bg px-2.5 text-xs font-medium text-text-primary transition-colors hover:bg-bg-elevated"
            >
              {t("settings.logsViewModal")}
            </button>
            <button
              type="button"
              onClick={refreshDashboard}
              className="h-8 shrink-0 rounded-md border border-border-subtle bg-card-bg px-2.5 text-xs text-text-primary transition-colors hover:bg-bg-elevated"
            >
              {t("settings.logsRefresh")}
            </button>
            <DiagnosticsCopyMenu key={workspaceOwnerKey} snapshot={diagnosticsSnapshot} />
          </div>
        </div>
      </header>

      <div className={`flex min-h-0 flex-1 flex-col overflow-auto p-2 ${SCROLL_AREA_CLASS}`}>
        <div className="flex flex-col gap-2">
          <LogsPageOverview snapshot={diagnosticsSnapshot} />
          <LogsPageMemorySection
            memorySnapshot={memorySnapshot}
            onSnapshotChange={setMemorySnapshot}
            refreshToken={refreshToken}
          />

          <LogsPageCacheSection cache={diagnosticsSnapshot.cache} />

          <details
            className="rounded-lg border border-border-subtle bg-card-bg p-2"
            onToggle={(event) => setSnapshotOpen(event.currentTarget.open)}
          >
            <summary className="cursor-pointer text-xs font-medium text-text-primary">
              {t("settings.diagnosticsAdvancedSnapshot")}
            </summary>
            <pre
              className={`mt-2 max-h-52 overflow-auto rounded bg-bg p-1.5 text-[11px] leading-snug text-text-muted ${SCROLL_AREA_CLASS}`}
            >
              {snapshotOpen && JSON.stringify(diagnosticsSnapshot, null, 2)}
            </pre>
          </details>
        </div>
      </div>

      <LogsViewModal
        open={logsModalOpen}
        onOpenChange={setLogsModalOpen}
        entries={entries}
        countsByLevel={diagnosticsSnapshot.logs.byLevel}
        recentErrors={diagnosticsSnapshot.logs.recentErrors}
        levelFilter={levelFilter}
        sourceFilter={sourceFilter}
        scopeFilter={scopeFilter}
        runtimeFilter={runtimeFilter}
        searchQuery={searchQuery}
        hasEntries={hasEntries}
        onLevelFilterChange={setLevelFilter}
        onSourceFilterChange={setSourceFilter}
        onScopeFilterChange={setScopeFilter}
        onRuntimeFilterChange={setRuntimeFilter}
        onSearchQueryChange={setSearchQuery}
        onResetFilters={resetFilters}
        onRefresh={refreshDashboard}
        onClear={clearLogHistory}
        onExport={exportLogs}
      />
    </div>
  );
};

function DiagnosticsCopyMenu({ snapshot }: { snapshot: DiagnosticsPageSnapshot }) {
  const [copyMenuOpen, setCopyMenuOpen] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "report" | "snapshot" | "error">("idle");

  const copyDiagnostics = async (target: "report" | "snapshot") => {
    const data = target === "report" ? buildConnectionReportSnapshot(snapshot) : snapshot;
    const ok = await writeText(JSON.stringify(data, null, 2));
    setCopyState(ok ? target : "error");
  };

  useEffect(() => {
    if (copyState === "idle") return;
    const timer = window.setTimeout(() => setCopyState("idle"), 2000);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  const copyLabel = {
    idle: t("settings.diagnosticsCopy"),
    report: t("settings.diagnosticsCopyReportSuccess"),
    snapshot: t("settings.diagnosticsCopySuccess"),
    error: t("settings.diagnosticsCopyError"),
  }[copyState];

  return (
    <DropdownMenu
      open={copyMenuOpen}
      onOpenChange={(open) => {
        if (open) setCopyState("idle");
        setCopyMenuOpen(open);
      }}
      contentProps={{ align: "end" }}
      trigger={
        <button
          type="button"
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-border-subtle bg-card-bg px-2.5 text-xs text-text-primary transition-colors hover:bg-bg-elevated"
        >
          <span aria-live="polite">{copyLabel}</span>
          <Icon name="chevron-down" size={14} />
        </button>
      }
      items={[
        {
          type: "action",
          label: t("settings.diagnosticsCopyConnectionReport"),
          onSelect: () => void copyDiagnostics("report"),
        },
        {
          type: "action",
          label: t("settings.diagnosticsCopySnapshot"),
          onSelect: () => void copyDiagnostics("snapshot"),
        },
      ]}
    />
  );
}
