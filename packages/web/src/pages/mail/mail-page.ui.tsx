import { useState } from "react";
import { useLocation } from "react-router-dom";
import { MailSessionPage } from "~/applications/mail/pages/mail-session-page.ui";
import { getMailRuntime } from "~/applications/mail/runtime/mail-runtime.lib";
import {
  selectCurrentWorkspaceRuntimeContext,
  useWorkspaceAuthStore,
  workspaceAuthLoginId,
} from "~/entities/workspace-auth/workspace-auth.model";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceRuntimeContext } from "~/platform/sessions/workspace-runtime.types";
import { parseWorkspaceAccountRoute } from "~/shared/lib/workspace-account-route.lib";
import { PageLoader } from "~/shared/ui/error-boundary";

function Session({
  owner,
  loginId,
}: Readonly<{ owner: WorkspaceRuntimeContext; loginId: string }>) {
  const [runtime] = useState(() => getMailRuntime(owner, loginId));
  return <MailSessionPage runtime={runtime} runtimeGeneration={owner.runtimeGeneration} />;
}

export function MailPage() {
  const { pathname } = useLocation();
  const route = parseWorkspaceAccountRoute(pathname);
  const owner = useWorkspaceAuthStore(selectCurrentWorkspaceRuntimeContext);
  const loginId = useWorkspaceAuthStore((state) => {
    const session = state.getCurrentSession();
    return session == null ? null : workspaceAuthLoginId(session);
  });
  if (
    owner == null ||
    loginId == null ||
    route?.section !== "mail" ||
    (route.orgId != null && route.orgId !== owner.organizationId)
  ) {
    return <PageLoader />;
  }
  return (
    <Session
      key={JSON.stringify([workspaceRuntimeOwnerKey(owner), loginId])}
      owner={owner}
      loginId={loginId}
    />
  );
}
