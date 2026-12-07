import { withOrgRoutePrefix } from "./org-route";
import { parseWorkspaceAccountRoute } from "./workspace-account-route.lib";
import { isWorkspaceUuid } from "./workspace-reference-urn.lib";

export interface WorkspaceCalendarLinkTarget {
  organizationId: string;
  projectId: string;
  eventId: string;
}

function readUniqueUuid(query: URLSearchParams, name: string): string | null {
  const values = query.getAll(name);
  const value = values[0];
  return values.length === 1 && isWorkspaceUuid(value) ? value.toLowerCase() : null;
}

export function hasWorkspaceCalendarLinkQuery(search: string): boolean {
  const query = new URLSearchParams(search);
  return query.has("project") || query.has("event");
}

export function withoutWorkspaceCalendarLinkQuery(search: string): string {
  const query = new URLSearchParams(search);
  query.delete("project");
  query.delete("event");
  const remaining = query.toString();
  return remaining === "" ? "" : `?${remaining}`;
}

export function calendarLinkDismissPathname(pathname: string, organizationId?: string): string {
  const route = parseWorkspaceAccountRoute(pathname);
  if (
    organizationId == null ||
    route?.section !== "calendar" ||
    route.orgId == null ||
    route.orgId === organizationId
  ) {
    return pathname;
  }

  const webviewPrefix = /^\/webview(?=\/)/i.exec(pathname)?.[0] ?? "";
  const scopedPath = pathname.slice(webviewPrefix.length);
  return webviewPrefix + withOrgRoutePrefix(scopedPath, organizationId);
}

export function parseWorkspaceCalendarLink(
  pathname: string,
  search: string,
): WorkspaceCalendarLinkTarget | null {
  const route = parseWorkspaceAccountRoute(pathname);
  if (route?.section !== "calendar" || route.orgId == null) return null;

  const query = new URLSearchParams(search);
  const projectId = readUniqueUuid(query, "project");
  const eventId = readUniqueUuid(query, "event");
  return projectId != null && eventId != null
    ? { organizationId: route.orgId, projectId, eventId }
    : null;
}
