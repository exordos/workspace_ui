import { useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import type { CalendarLinkedEvent } from "~/applications/calendar/pages/calendar-session-details.hook";
import { CalendarSessionPage } from "~/applications/calendar/pages/calendar-session-page.ui";
import { getCalendarRuntime } from "~/applications/calendar/runtime/calendar-runtime.lib";
import {
  selectCurrentWorkspaceRuntimeContext,
  useWorkspaceAuthStore,
  workspaceAuthLoginId,
} from "~/entities/workspace-auth/workspace-auth.model";
import { useTranslation } from "~/i18n/i18n";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceRuntimeContext } from "~/platform/sessions/workspace-runtime.types";
import { parseWorkspaceAccountRoute } from "~/shared/lib/workspace-account-route.lib";
import {
  calendarLinkDismissPathname,
  hasWorkspaceCalendarLinkQuery,
  parseWorkspaceCalendarLink,
  withoutWorkspaceCalendarLinkQuery,
} from "~/shared/lib/workspace-calendar-link.lib";
import { Button } from "~/shared/ui/button";
import { PageLoader } from "~/shared/ui/error-boundary";

function CalendarSession({
  owner,
  loginId,
  linkedEvent,
}: Readonly<{
  owner: WorkspaceRuntimeContext;
  loginId: string;
  linkedEvent?: CalendarLinkedEvent;
}>) {
  const [runtime] = useState(() => getCalendarRuntime(owner, loginId));
  return (
    <CalendarSessionPage
      runtime={runtime}
      runtimeGeneration={owner.runtimeGeneration}
      linkedEvent={linkedEvent}
    />
  );
}

function CalendarLinkUnavailable({ onClose }: Readonly<{ onClose: () => void }>) {
  const { t } = useTranslation();
  return (
    <section
      aria-label={t("nav.calendar")}
      className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center"
    >
      <p role="status">{t("calendarUi.meeting.linkUnavailable")}</p>
      <Button type="button" variant="neutral" onClick={onClose}>
        {t("common.close")}
      </Button>
    </section>
  );
}

export function CalendarPage() {
  const location = useLocation();
  const { pathname, search } = location;
  const navigate = useNavigate();
  const latestLocation = useRef(location);
  useLayoutEffect(() => {
    latestLocation.current = location;
  }, [location]);
  const route = parseWorkspaceAccountRoute(pathname);
  const owner = useWorkspaceAuthStore(selectCurrentWorkspaceRuntimeContext);
  const loginId = useWorkspaceAuthStore((state) => {
    const session = state.getCurrentSession();
    return session == null ? null : workspaceAuthLoginId(session);
  });

  if (route?.section !== "calendar" || owner == null || loginId == null) {
    return <PageLoader />;
  }
  const routeOwnerMatches = route.orgId == null || route.orgId === owner.organizationId;
  const organizationId = owner.organizationId;
  const target = parseWorkspaceCalendarLink(pathname, search);

  function closeLink() {
    if (latestLocation.current.key !== location.key) return;
    void navigate(
      {
        pathname: calendarLinkDismissPathname(pathname, organizationId),
        search: withoutWorkspaceCalendarLinkQuery(search),
        hash: location.hash,
      },
      { replace: true },
    );
  }

  if (
    hasWorkspaceCalendarLinkQuery(search) &&
    (!routeOwnerMatches || target?.projectId !== owner.projectId.toLowerCase())
  ) {
    return <CalendarLinkUnavailable onClose={closeLink} />;
  }
  if (!routeOwnerMatches) return <PageLoader />;

  return (
    <CalendarSession
      key={JSON.stringify([workspaceRuntimeOwnerKey(owner), loginId])}
      owner={owner}
      loginId={loginId}
      linkedEvent={target == null ? undefined : { id: target.eventId, onClose: closeLink }}
    />
  );
}
