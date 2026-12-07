/**
 * WebView Shell — minimal app shell for pages loaded in native WebView.
 *
 * No sidebar, no top bar, no folder rail — just the page content.
 * Used when native iOS/Android app opens a web page in WKWebView/WebView.
 *
 * Route: /webview/* mirrors the main app routes but without the Layout wrapper.
 * Workspace pages use the persisted IAM session or the Workspace login form.
 */
import React, { Suspense, useEffect } from "react";
import { Routes, Route, useNavigate, useLocation, Navigate, useParams } from "react-router-dom";
import { removeWorkspaceSession } from "~/entities/workspace-auth/workspace-auth.lib";
import type { WorkspaceAuthSession } from "~/entities/workspace-auth/workspace-auth.model";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { useSettingsStore } from "~/features/settings/settings.model";
import { selectMode, selectPalette } from "~/features/theme-picker/theme-picker.model";
import { WorkspaceLoginForm } from "~/features/workspace-login/workspace-login-form.ui";
import { setLocale } from "~/i18n/i18n";
import { IS_CONNECTION_DIAGNOSTICS_ENABLED } from "~/shared/config/constants";
import { wipeCredentials } from "~/shared/lib/auth-guard";
import { withCurrentOrgRoute } from "~/shared/lib/org-route";
import { reportUnexpectedError } from "~/shared/lib/unexpected-error.lib";
import {
  getNativeBridge,
  onNativeMessage,
  onAuthFromNative,
  type NativeMessage,
} from "~/shared/lib/webview";
import { parseWorkspaceAccountRoute } from "~/shared/lib/workspace-account-route.lib";
import {
  calendarLinkDismissPathname,
  hasWorkspaceCalendarLinkQuery,
  withoutWorkspaceCalendarLinkQuery,
} from "~/shared/lib/workspace-calendar-link.lib";
import {
  isLegacyMessengerPathname,
  workspaceInboxRoute,
  workspaceMessengerRootRoute,
} from "~/shared/lib/workspace-messenger-route.lib";
import { ErrorBoundary, PageErrorFallback, PageLoader } from "~/shared/ui/error-boundary";

const ActivityPage = React.lazy(() =>
  import("~/pages/activity/activity-page.ui").then((m) => ({ default: m.ActivityPage })),
);
const CalendarPage = React.lazy(() =>
  import("~/pages/calendar/calendar-page.ui").then((m) => ({ default: m.CalendarPage })),
);
const MailPage = React.lazy(() =>
  import("~/pages/mail/mail-page.ui").then((m) => ({ default: m.MailPage })),
);
const CallsPage = React.lazy(() =>
  import("~/pages/calls/calls-page.ui").then((m) => ({ default: m.CallsPage })),
);
const LogsPage = React.lazy(() =>
  import("~/pages/logs/logs-page.ui").then((m) => ({ default: m.LogsPage })),
);
const ServicesPage = React.lazy(() =>
  import("~/pages/services/services-page.ui").then((m) => ({ default: m.ServicesPage })),
);
const LicensesPage = React.lazy(() =>
  import("~/pages/licenses/licenses-page.ui").then((m) => ({ default: m.LicensesPage })),
);
const InboxPage = React.lazy(() =>
  import("~/pages/inbox/inbox-page.ui").then((m) => ({ default: m.InboxPage })),
);
const FeedPage = React.lazy(() =>
  import("~/pages/feed/feed-page.ui").then((m) => ({ default: m.FeedPage })),
);
const LoginPage = React.lazy(() =>
  import("~/pages/login/login-page.ui").then((m) => ({ default: m.LoginPage })),
);
const ChatPage = React.lazy(() =>
  import("~/applications/messenger/messenger").then((m) => ({ default: m.ChatPage })),
);

function resolveWebviewWorkspaceMessengerRoot(params: {
  sessions: WorkspaceAuthSession[];
  currentAccountId: string | null;
  orgId?: string;
}): string {
  const currentSession =
    params.sessions.find((session) => session.accountId === params.currentAccountId) ?? null;
  const routeSession =
    params.orgId != null
      ? (params.sessions.find((session) => session.organizationId === params.orgId) ??
        currentSession)
      : currentSession;

  if (routeSession == null) {
    return "/login";
  }

  return workspaceMessengerRootRoute(routeSession.organizationId, routeSession.projectId);
}

const WebviewWorkspaceMessengerRootRedirect: React.FC = () => {
  const { orgId } = useParams<{ orgId?: string }>();
  const sessions = useWorkspaceAuthStore((state) => state.sessions);
  const currentAccountId = useWorkspaceAuthStore((state) => state.currentAccountId);
  const target = resolveWebviewWorkspaceMessengerRoot({ sessions, currentAccountId, orgId });
  return <Navigate to={target} replace />;
};

const WebviewWorkspaceMessengerDefaultRedirect: React.FC = () => {
  const { orgId, projectId } = useParams<{ orgId?: string; projectId?: string }>();
  if (orgId == null || orgId.length === 0 || projectId == null || projectId.length === 0) {
    return <WebviewWorkspaceMessengerRootRedirect />;
  }
  return <Navigate to={workspaceInboxRoute(orgId, projectId)} replace />;
};

export const WebViewShell: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const accountRoute = parseWorkspaceAccountRoute(location.pathname);
  const isAccountRoute = accountRoute != null;
  const isCalendarLink =
    accountRoute?.section === "calendar" && hasWorkspaceCalendarLinkQuery(location.search);
  const routeOrgId = accountRoute?.orgId;
  const reauthAccount = useWorkspaceAuthStore((state) =>
    state.reauthRequiredAccounts.find((account) => account.accountId === state.currentAccountId),
  );
  const canOpenAccountRoute = useWorkspaceAuthStore((state) => {
    if (!isAccountRoute) return false;
    const runtime = state.getCurrentRuntimeContext();
    return (
      runtime != null &&
      (isCalendarLink || routeOrgId == null || runtime.organizationId === routeOrgId)
    );
  });
  const showReauth =
    reauthAccount != null &&
    location.pathname !== "/login" &&
    (!isAccountRoute || routeOrgId == null || reauthAccount.organizationId === routeOrgId);
  const mailRouteElement = canOpenAccountRoute ? <MailPage /> : <LoginPage />;
  const calendarRouteElement = canOpenAccountRoute ? <CalendarPage /> : <LoginPage />;
  const diagnosticsRouteElement = IS_CONNECTION_DIAGNOSTICS_ENABLED ? (
    <LogsPage />
  ) : (
    <WebviewWorkspaceMessengerRootRedirect />
  );

  useEffect(() => {
    return onAuthFromNative(() => {});
  }, []);

  useEffect(() => {
    const bridge = getNativeBridge();
    const title = document.title;
    if (title) bridge.setTitle(title);
  }, [location.pathname]);

  useEffect(() => {
    return onNativeMessage((msg: NativeMessage) => {
      if (msg.type === "navigate") {
        const cleaned = msg.path.replace(/^\/webview/, "");
        // Only allow internal app paths — reject absolute URLs, protocol handlers,
        // and any path that doesn't start with "/" (prevents javascript:, data:, etc.)
        if (
          cleaned.startsWith("/") &&
          !cleaned.startsWith("//") &&
          !isLegacyMessengerPathname(cleaned)
        ) {
          void navigate(withCurrentOrgRoute(cleaned));
        }
      }
      if (msg.type === "back") {
        if (isCalendarLink) {
          const owner = useWorkspaceAuthStore.getState().getCurrentRuntimeContext();
          void navigate(
            {
              pathname: calendarLinkDismissPathname(location.pathname, owner?.organizationId),
              search: withoutWorkspaceCalendarLinkQuery(location.search),
              hash: location.hash,
            },
            { replace: true },
          );
        } else {
          void navigate(-1);
        }
      }
      if (msg.type === "theme") {
        const mode = msg.mode ?? msg.theme;
        if (mode) selectMode(mode);
        if (msg.paletteId) selectPalette(msg.paletteId);
      }
      if (msg.type === "locale") {
        if (msg.locale === "ru" || msg.locale === "en") {
          setLocale(msg.locale);
          useSettingsStore.getState().setLanguage(msg.locale);
        }
      }
      if (msg.type === "logout") {
        const accountId = useWorkspaceAuthStore.getState().currentAccountId;
        if (accountId == null) {
          wipeCredentials();
        } else {
          void removeWorkspaceSession(accountId).catch((error: unknown) =>
            reportUnexpectedError("webview:logout", error),
          );
        }
        const query = new URLSearchParams();
        if (new URLSearchParams(location.search).get("webview") === "1") query.set("webview", "1");
        if (isAccountRoute) {
          query.set("redirectTo", `${location.pathname}${location.search}${location.hash}`);
        }
        const loginSearch = query.toString();
        void navigate(loginSearch === "" ? "/login" : `/login?${loginSearch}`, { replace: true });
      }
    });
  }, [isAccountRoute, isCalendarLink, location, navigate]);

  return (
    <div className="safe-area-all flex h-screen flex-col bg-bg text-text-primary">
      <ErrorBoundary fallback={(api) => <PageErrorFallback onRetry={api.resetErrorBoundary} />}>
        <Suspense fallback={<PageLoader />}>
          <main
            className={`touch-scroll flex min-h-0 flex-1 flex-col overflow-auto ${canOpenAccountRoute && !showReauth ? "pt-1" : ""}`}
          >
            {showReauth ? (
              <WorkspaceLoginForm key={reauthAccount.accountId} reauthAccount={reauthAccount} />
            ) : (
              <Routes>
                <Route path="/login" element={<LoginPage />} />
                <Route path="/" element={<WebviewWorkspaceMessengerRootRedirect />} />
                <Route path="/org/:orgId" element={<WebviewWorkspaceMessengerRootRedirect />} />
                <Route path="/calendar" element={calendarRouteElement} />
                <Route path="/mail" element={mailRouteElement} />
                <Route path="/call" element={<CallsPage />} />
                <Route path="/calls" element={<CallsPage />} />
                <Route path="/settings/logs" element={diagnosticsRouteElement} />
                <Route path="/settings/*" element={<WebviewWorkspaceMessengerRootRedirect />} />
                <Route path="/logs" element={diagnosticsRouteElement} />
                <Route path="/services" element={<ServicesPage />} />
                <Route path="/all-services" element={<ServicesPage />} />
                <Route path="/licenses" element={<LicensesPage />} />
                <Route
                  path="/org/:orgId/project/:projectId/messenger"
                  element={<WebviewWorkspaceMessengerDefaultRedirect />}
                />
                <Route path="/org/:orgId/project/:projectId/inbox" element={<InboxPage />} />
                <Route
                  path="/org/:orgId/project/:projectId/activity/:filter"
                  element={<ActivityPage key={location.pathname} />}
                />
                <Route path="/org/:orgId/project/:projectId/feed" element={<FeedPage />} />
                <Route
                  path="/org/:orgId/project/:projectId/stream/:streamUuid"
                  element={<ChatPage key={location.pathname} />}
                />
                <Route
                  path="/org/:orgId/project/:projectId/stream/:streamUuid/topic/:topicUuid"
                  element={<ChatPage key={location.pathname} />}
                />
                <Route
                  path="/org/:orgId/project/:projectId/message/:messageUuid"
                  element={<ChatPage key={location.pathname} />}
                />
                <Route path="/org/:orgId/calendar" element={calendarRouteElement} />
                <Route path="/org/:orgId/mail" element={mailRouteElement} />
                <Route path="/org/:orgId/call" element={<CallsPage />} />
                <Route path="/org/:orgId/calls" element={<CallsPage />} />
                <Route path="/org/:orgId/settings/logs" element={diagnosticsRouteElement} />
                <Route
                  path="/org/:orgId/settings/*"
                  element={<WebviewWorkspaceMessengerRootRedirect />}
                />
                <Route path="/org/:orgId/logs" element={diagnosticsRouteElement} />
                <Route path="/org/:orgId/services" element={<ServicesPage />} />
                <Route path="/org/:orgId/all-services" element={<ServicesPage />} />
                <Route path="/org/:orgId/licenses" element={<LicensesPage />} />
                <Route path="/org/:orgId/*" element={<WebviewWorkspaceMessengerRootRedirect />} />
                <Route path="*" element={<WebviewWorkspaceMessengerRootRedirect />} />
              </Routes>
            )}
          </main>
        </Suspense>
      </ErrorBoundary>
    </div>
  );
};
