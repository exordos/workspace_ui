import { useLocation, useNavigate } from "react-router-dom";
import { WorkspaceLoginForm } from "~/features/workspace-login/workspace-login-form.ui";
import { isCallLinkPath } from "~/shared/lib/org-route";
import { parseWorkspaceCalendarRoute } from "~/shared/lib/workspace-calendar-link.lib";
import { parseWorkspaceMailRoute } from "~/shared/lib/workspace-mail-route.lib";
import { parseWorkspaceMessengerRoute } from "~/shared/lib/workspace-messenger-route.lib";
import { parseWorkspaceProfileShareHash } from "~/shared/lib/workspace-profile-link.lib";
import {
  resolveWorkspaceLoginRedirect,
  sanitizeInternalRedirectTarget,
} from "./login-redirect.lib";

export function LoginPage() {
  const { pathname, search, hash, state } = useLocation();
  const navigate = useNavigate();
  const directRoute = parseWorkspaceMessengerRoute(pathname);
  const directProfile = pathname === "/" && parseWorkspaceProfileShareHash(hash) != null;
  let redirectTarget = sanitizeInternalRedirectTarget(
    new URLSearchParams(search).get("redirectTo"),
  );
  if (
    directRoute?.kind === "message" ||
    parseWorkspaceMailRoute(pathname) != null ||
    parseWorkspaceCalendarRoute(pathname) != null
  ) {
    redirectTarget = sanitizeInternalRedirectTarget(`${pathname}${search}${hash}`);
  } else if (directProfile) {
    redirectTarget = `/${hash}`;
  }
  const callPath = (state as { callPath?: unknown } | null)?.callPath;
  if (typeof callPath === "string" && isCallLinkPath(callPath)) redirectTarget = callPath;
  const target =
    directRoute?.kind === "message"
      ? directRoute
      : parseWorkspaceMessengerRoute(redirectTarget?.split(/[?#]/, 1)[0] ?? "");
  const messageTarget = target?.kind === "message" ? target : null;
  const targetPathname = redirectTarget?.split(/[?#]/, 1)[0] ?? "";
  const targetOrganizationId = (
    parseWorkspaceMailRoute(targetPathname) ?? parseWorkspaceCalendarRoute(targetPathname)
  )?.orgId;
  const profileShare =
    redirectTarget?.startsWith("/#") === true &&
    parseWorkspaceProfileShareHash(redirectTarget.slice(1)) != null;
  return (
    <WorkspaceLoginForm
      messageTarget={messageTarget}
      targetOrganizationId={targetOrganizationId ?? undefined}
      profileShare={profileShare}
      onBackToWorkspace={() => void navigate("/", { replace: true })}
      onSuccess={(session) => {
        const nextRoute = resolveWorkspaceLoginRedirect({
          redirectTarget,
          organizationId: session.organizationId,
          projectId: session.projectId,
        });
        void navigate(nextRoute, { replace: true });
      }}
    />
  );
}
