import React from "react";
import { t } from "~/i18n/i18n";
import type { DiagnosticsPageSnapshot } from "./diagnostics-collect.lib";

export interface LogsPageOverviewProps {
  snapshot: DiagnosticsPageSnapshot;
}

const STATUS_DOT: Record<DiagnosticsPageSnapshot["overallStatus"], string> = {
  healthy: "bg-indicator-green",
  degraded: "bg-indicator-yellow",
  offline: "bg-indicator-red",
  connecting: "bg-indicator-yellow",
  unavailable: "bg-text-muted",
};

const STATUS_LABEL_KEY: Record<DiagnosticsPageSnapshot["overallStatus"], string> = {
  healthy: "settings.diagnosticsStatusHealthy",
  degraded: "settings.diagnosticsStatusDegraded",
  offline: "settings.diagnosticsStatusOffline",
  connecting: "settings.diagnosticsStatusConnecting",
  unavailable: "settings.diagnosticsStatusUnavailable",
};

const CONNECTION_LABEL_KEY: Record<DiagnosticsPageSnapshot["connection"]["phase"], string> = {
  connected: "settings.diagnosticsConnectionConnected",
  starting: "settings.diagnosticsStatusConnecting",
  connecting: "settings.diagnosticsStatusConnecting",
  catching_up: "settings.diagnosticsConnectionSyncing",
  auth_refreshing: "settings.diagnosticsConnectionRefreshing",
  reconnecting: "settings.diagnosticsConnectionReconnecting",
  failed: "settings.diagnosticsConnectionFailed",
  offline: "settings.diagnosticsStatusOffline",
  idle: "settings.diagnosticsConnectionInactive",
  stopped: "settings.diagnosticsConnectionInactive",
  disconnecting: "settings.diagnosticsConnectionInactive",
  unavailable: "settings.diagnosticsConnectionUnavailable",
};

export const LogsPageOverview: React.FC<LogsPageOverviewProps> = ({ snapshot }) => {
  return (
    <section className="space-y-2" aria-label={t("settings.diagnosticsOverview")}>
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-bg px-2.5 py-1 text-xs font-medium text-text-primary`}
        >
          <span
            className={`h-2 w-2 rounded-full ${STATUS_DOT[snapshot.overallStatus]}`}
            aria-hidden
          />
          {t(STATUS_LABEL_KEY[snapshot.overallStatus])}
        </span>
        <span className="text-xs text-text-muted">v{snapshot.environment.appVersion}</span>
      </div>

      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        <DiagnosticCard title={t("settings.diagnosticsConnection")}>
          <p className="font-medium text-text-primary">
            {t(CONNECTION_LABEL_KEY[snapshot.connection.phase])}
          </p>
          {snapshot.connection.reconnectAttempt > 0 && (
            <p className="text-text-muted">
              {t("settings.diagnosticsReconnectAttempt", {
                count: snapshot.connection.reconnectAttempt,
              })}
            </p>
          )}
        </DiagnosticCard>

        <DiagnosticCard title={t("settings.diagnosticsSession")}>
          <p className="truncate font-medium text-text-primary">
            {snapshot.workspaceSession.login ?? t("settings.diagnosticsNoSession")}
          </p>
          <p className="truncate text-text-muted">
            {snapshot.workspaceSession.organizationOrigin ?? "—"}
          </p>
          <p className="text-text-muted">
            {t("settings.diagnosticsWorkspaceSessionsCount", {
              count: snapshot.workspaceSession.count,
            })}
          </p>
          {snapshot.session.sessionRemainingMs != null && (
            <p className="text-text-muted">
              {t("settings.diagnosticsSessionRemaining", {
                minutes: Math.ceil(snapshot.session.sessionRemainingMs / 60_000),
              })}
            </p>
          )}
        </DiagnosticCard>

        <DiagnosticCard title={t("settings.diagnosticsNotifications")}>
          <p className="font-medium capitalize text-text-primary">
            {snapshot.notifications.permission}
          </p>
          <p className="text-text-muted">{t("settings.diagnosticsNotificationPermission")}</p>
        </DiagnosticCard>
      </div>
    </section>
  );
};

interface DiagnosticCardProps {
  title: string;
  children: React.ReactNode;
}

const DiagnosticCard: React.FC<DiagnosticCardProps> = ({ title, children }) => (
  <article className="rounded-lg border border-border-subtle bg-card-bg p-3">
    <h3 className="mb-1.5 text-xs font-medium text-text-primary">{title}</h3>
    <div className="space-y-0.5 text-[11px] leading-snug">{children}</div>
  </article>
);

export const LogsPageCacheSection: React.FC<{ cache: DiagnosticsPageSnapshot["cache"] }> = ({
  cache,
}) => (
  <details className="rounded-lg border border-border-subtle bg-card-bg p-2">
    <summary className="cursor-pointer text-xs font-medium text-text-primary">
      {t("settings.diagnosticsCache")}
    </summary>
    <div className="mt-2 space-y-0.5 text-[11px] leading-snug text-text-muted">
      {cache == null ? (
        <p>{t("settings.diagnosticsCacheUnavailable")}</p>
      ) : (
        <>
          <p>{t("settings.diagnosticsCachePartitions", { count: cache.messagesCount })}</p>
          <p>
            {cache.hasOwnerMeta
              ? t("settings.diagnosticsCacheChatListYes")
              : t("settings.diagnosticsCacheChatListNo")}
          </p>
          {cache.foldersCount != null && (
            <p>{t("settings.diagnosticsCacheFolders", { count: cache.foldersCount })}</p>
          )}
        </>
      )}
    </div>
  </details>
);
