import { extractOrgRouteFromPathname } from "./org-route";
import type { OrgRouteMatch } from "./org-route";

interface WorkspaceAccountRoute extends OrgRouteMatch {
  section: "calendar" | "mail";
}

export function parseWorkspaceAccountRoute(pathname: string): WorkspaceAccountRoute | null {
  const route = extractOrgRouteFromPathname(pathname.replace(/^\/webview(?=\/)/i, ""));
  const section = route.scopedPathname.replace(/^\/|\/$/g, "").toLowerCase();
  return section === "calendar" || section === "mail" ? { ...route, section } : null;
}
