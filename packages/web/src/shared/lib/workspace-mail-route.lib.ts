import { extractOrgRouteFromPathname, type OrgRouteMatch } from "./org-route";

export function parseWorkspaceMailRoute(pathname: string): OrgRouteMatch | null {
  const route = extractOrgRouteFromPathname(pathname.replace(/^\/webview(?=\/)/i, ""));
  return /^\/mail\/?$/i.test(route.scopedPathname) ? route : null;
}
