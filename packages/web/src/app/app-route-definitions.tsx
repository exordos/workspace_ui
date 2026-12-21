import React from "react";
import { Routes, Route, Navigate, useLocation, useParams } from "react-router-dom";
import type { WorkspaceAuthSession } from "~/entities/workspace-auth/workspace-auth.model";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { IS_CONNECTION_DIAGNOSTICS_ENABLED } from "~/shared/config/constants";
import {
  workspaceInboxRoute,
  workspaceMessengerRootRoute,
} from "~/shared/lib/workspace-messenger-route.lib";
import {
  parseWorkspaceProfileShareHash,
  preserveWorkspaceProfileShareHash,
} from "~/shared/lib/workspace-profile-link.lib";
import { Layout } from "~/widgets/layout/layout.ui";
import { resolveProfileShareEntryRoute } from "./app-profile-share-redirect.lib";
import { WebViewShell } from "./webview-shell";
import { useWorkspaceNotificationOwners } from "./workspace-session/workspace-session-notifications.hook";

const LoginPage = React.lazy(() =>
  import("~/pages/login/login-page.ui").then((m) => ({ default: m.LoginPage })),
);
const ChatPage = React.lazy(() =>
  import("~/applications/messenger/messenger").then((m) => ({ default: m.ChatPage })),
);
const FavoritesPage = React.lazy(() =>
  import("~/applications/messenger/messenger").then((m) => ({ default: m.FavoritesPage })),
);
const ActivityPage = React.lazy(() =>
  import("~/pages/activity/activity-page.ui").then((m) => ({ default: m.ActivityPage })),
);
const CalendarPage = React.lazy(() =>
  import("~/pages/calendar/calendar-page.ui").then((m) => ({ default: m.CalendarPage })),
);
const MailPage = React.lazy(() =>
  import("~/pages/mail/mail-page.ui").then((m) => ({ default: m.MailPage })),
);
const CallLinkPage = React.lazy(() =>
  import("~/pages/calls/call-link-page.ui").then((m) => ({ default: m.CallLinkPage })),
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
const EncryptedChatPreview = React.lazy(() =>
  import("~/applications/messenger/pages/encrypted-chat/encrypted-chat-preview.ui").then((m) => ({
    default: m.EncryptedChatPreview,
  })),
);
function resolveWorkspaceMessengerRootFromSessions(params: {
  sessions: Pick<WorkspaceAuthSession, "accountId" | "organizationId" | "projectId">[];
  currentAccountId: string | null;
  orgId?: string;
}): string {
  const currentSession =
    params.sessions.find((session) => session.accountId === params.currentAccountId) ?? null;
  const routeSession =
    params.orgId != null && currentSession?.organizationId !== params.orgId
      ? (params.sessions.find((session) => session.organizationId === params.orgId) ??
        currentSession)
      : currentSession;

  if (routeSession == null) {
    return "/";
  }

  return workspaceMessengerRootRoute(routeSession.organizationId, routeSession.projectId);
}

export const WorkspaceMessengerRootRedirect: React.FC = () => {
  const { hash } = useLocation();
  const { orgId } = useParams<{ orgId?: string }>();
  const sessions = useWorkspaceAuthStore((state) => state.sessions);
  const reauthRequiredAccounts = useWorkspaceAuthStore((state) => state.reauthRequiredAccounts);
  const currentAccountId = useWorkspaceAuthStore((state) => state.currentAccountId);
  const target = resolveWorkspaceMessengerRootFromSessions({
    sessions: [...sessions, ...reauthRequiredAccounts],
    currentAccountId,
    orgId,
  });
  return <Navigate to={preserveWorkspaceProfileShareHash(target, hash)} replace />;
};

export const WorkspaceMessengerDefaultRedirect: React.FC = () => {
  const { hash } = useLocation();
  const { orgId, projectId } = useParams<{ orgId?: string; projectId?: string }>();
  if (orgId == null || orgId.length === 0 || projectId == null || projectId.length === 0) {
    return <WorkspaceMessengerRootRedirect />;
  }
  return (
    <Navigate
      to={preserveWorkspaceProfileShareHash(workspaceInboxRoute(orgId, projectId), hash)}
      replace
    />
  );
};

const WorkspaceShareEntryRedirect: React.FC<{ fallback: string }> = ({ fallback }) => {
  const { hash } = useLocation();
  const sessions = useWorkspaceAuthStore((state) => state.sessions);
  const currentAccountId = useWorkspaceAuthStore((state) => state.currentAccountId);
  const target =
    parseWorkspaceProfileShareHash(hash) == null
      ? fallback
      : resolveProfileShareEntryRoute({
          sessions,
          currentAccountId,
          hash,
          browserOrigin: window.location.origin,
        });
  return <Navigate to={target} replace />;
};

export const WebViewAppRoutes: React.FC = () => (
  <Routes>
    <Route path="/webview/*" element={<WebViewShell />} />
    <Route path="/*" element={<WebViewShell />} />
  </Routes>
);

const callLinkRoute = <Route path="/public/calls/links/:linkUuid" element={<CallLinkPage />} />;

export const LoginAppRoutes: React.FC = () => (
  <Routes>
    {import.meta.env.DEV ? (
      <Route path="/login/e2ee-preview" element={<EncryptedChatPreview />} />
    ) : null}
    {callLinkRoute}
    <Route path="*" element={<LoginPage />} />
  </Routes>
);

export interface AuthenticatedAppRoutesProps {
  defaultMessengerRoute: string;
  currentAccountNeedsReauth?: boolean;
  retryWorkspaceBootstrap?: () => void; // Forward the shell's retry intent to the session owner.
}

// Bind session-owned projections to the shell that owns viewport and notification clicks.
function WorkspaceSessionLayout({
  retryWorkspaceBootstrap,
}: Readonly<Pick<AuthenticatedAppRoutesProps, "retryWorkspaceBootstrap">>) {
  const notificationOwners = useWorkspaceNotificationOwners();
  return (
    <Layout
      retryWorkspaceBootstrap={retryWorkspaceBootstrap}
      notificationOwners={notificationOwners}
    />
  );
}

export const AuthenticatedAppRoutes: React.FC<AuthenticatedAppRoutesProps> = ({
  defaultMessengerRoute,
  currentAccountNeedsReauth = false,
  retryWorkspaceBootstrap,
}) => {
  const location = useLocation();
  const diagnosticsRouteElement = IS_CONNECTION_DIAGNOSTICS_ENABLED ? (
    <LogsPage />
  ) : (
    <Navigate to={defaultMessengerRoute} replace />
  );
  const licensesRouteElement = currentAccountNeedsReauth ? (
    <WorkspaceSessionLayout retryWorkspaceBootstrap={retryWorkspaceBootstrap} />
  ) : (
    <LicensesPage />
  );

  return (
    <Routes>
      {import.meta.env.DEV ? (
        <Route path="/login/e2ee-preview" element={<EncryptedChatPreview />} />
      ) : null}
      {callLinkRoute}
      <Route path="/login" element={<LoginPage />} />
      <Route path="/" element={<WorkspaceShareEntryRedirect fallback={defaultMessengerRoute} />} />
      <Route path="/org/:orgId" element={<WorkspaceMessengerRootRedirect />} />
      <Route path="/licenses" element={licensesRouteElement} />
      <Route path="/org/:orgId/licenses" element={licensesRouteElement} />
      <Route element={<WorkspaceSessionLayout retryWorkspaceBootstrap={retryWorkspaceBootstrap} />}>
        <Route path="/calendar" element={<CalendarPage />} />
        <Route path="/mail" element={<MailPage />} />
        <Route path="/call" element={<CallsPage />} />
        <Route path="/calls" element={<CallsPage />} />
        <Route path="/settings/logs" element={diagnosticsRouteElement} />
        <Route path="/settings/*" element={<Navigate to={defaultMessengerRoute} replace />} />
        <Route path="/logs" element={diagnosticsRouteElement} />
        <Route path="/services" element={<ServicesPage />} />
        <Route path="/all-services" element={<ServicesPage />} />
      </Route>
      <Route
        path="/org/:orgId"
        element={<WorkspaceSessionLayout retryWorkspaceBootstrap={retryWorkspaceBootstrap} />}
      >
        <Route
          path="project/:projectId/messenger"
          element={<WorkspaceMessengerDefaultRedirect />}
        />
        <Route path="project/:projectId/inbox" element={<InboxPage />} />
        <Route
          path="project/:projectId/activity/favorites"
          element={<FavoritesPage key={location.pathname} />}
        />
        <Route
          path="project/:projectId/activity/:filter"
          element={<ActivityPage key={location.pathname} />}
        />
        <Route path="project/:projectId/feed" element={<FeedPage />} />
        <Route
          path="project/:projectId/stream/:streamUuid"
          element={<ChatPage key={location.pathname} />}
        />
        <Route
          path="project/:projectId/stream/:streamUuid/topic/:topicUuid"
          element={<ChatPage key={location.pathname} />}
        />
        <Route
          path="project/:projectId/message/:messageUuid"
          element={<ChatPage key={location.pathname} />}
        />
        <Route path="calendar" element={<CalendarPage />} />
        <Route path="mail" element={<MailPage />} />
        <Route path="call" element={<CallsPage />} />
        <Route path="calls" element={<CallsPage />} />
        <Route path="settings/logs" element={diagnosticsRouteElement} />
        <Route path="settings/*" element={<WorkspaceMessengerRootRedirect />} />
        <Route path="logs" element={diagnosticsRouteElement} />
        <Route path="services" element={<ServicesPage />} />
        <Route path="all-services" element={<ServicesPage />} />
      </Route>
      <Route path="/org/:orgId/*" element={<WorkspaceMessengerRootRedirect />} />
      <Route path="*" element={<Navigate to={defaultMessengerRoute} replace />} />
    </Routes>
  );
};
