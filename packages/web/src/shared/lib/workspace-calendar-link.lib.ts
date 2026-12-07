import { extractOrgRouteFromPathname, withOrgRoutePrefix, type OrgRouteMatch } from "./org-route";
import { isWorkspaceUuid } from "./workspace-reference-urn.lib";

export interface WorkspaceCalendarLinkTarget {
  organizationId: string;
  projectId: string;
  eventId: string;
}

export function parseWorkspaceCalendarRoute(pathname: string): OrgRouteMatch | null {
  const route = extractOrgRouteFromPathname(pathname);
  return /^\/calendar\/?$/i.test(route.scopedPathname) ? route : null;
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
  const route = parseWorkspaceCalendarRoute(pathname);
  if (organizationId == null || route?.orgId == null || route.orgId === organizationId) {
    return pathname;
  }

  return withOrgRoutePrefix(pathname, organizationId);
}

export function parseWorkspaceCalendarLink(
  pathname: string,
  search: string,
): WorkspaceCalendarLinkTarget | null {
  const route = parseWorkspaceCalendarRoute(pathname);
  if (route?.orgId == null) return null;

  const query = new URLSearchParams(search);
  const projectId = readUniqueUuid(query, "project");
  const eventId = readUniqueUuid(query, "event");
  return projectId != null && eventId != null
    ? { organizationId: route.orgId, projectId, eventId }
    : null;
}
