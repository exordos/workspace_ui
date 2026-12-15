import { localStore } from "./local-store";
import { extractOrgRouteFromPathname } from "./org-route";

const STORAGE_KEY = "workspace-last-messenger-route";
const WORKSPACE_MESSENGER_PATH =
  /^\/project\/([^/]+)\/(?:messenger|stream\/[^/]+(?:\/topic\/[^/]+)?|message\/[^/]+)\/?$/;

export interface MessengerNavigationContext {
  ownerKey?: string;
  instanceId: string | null;
  projectId: string | null;
}

/** Internal route sent from Electron tray to open the last messenger chat. */
export const TRAY_MESSENGER_OPEN_ROUTE = "/open/messenger";

export function isTrayMessengerOpenRoute(route: string): boolean {
  return route === TRAY_MESSENGER_OPEN_ROUTE;
}

export function isPersistableMessengerChatPath(scopedPathname: string): boolean {
  return WORKSPACE_MESSENGER_PATH.test(scopedPathname);
}

/** Returns org-stripped `/project/:projectId/...` when the pathname is a Workspace messenger route. */
export function extractPersistableMessengerChatPath(pathname: string): string | null {
  const { scopedPathname } = extractOrgRouteFromPathname(pathname);
  if (!isPersistableMessengerChatPath(scopedPathname)) {
    return null;
  }
  return scopedPathname;
}

function routeProjectId(scopedPathname: string): string | null {
  const match = WORKSPACE_MESSENGER_PATH.exec(scopedPathname);
  if (!match?.[1]) {
    return null;
  }
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function normalizeProjectId(projectId: string | null): string | null {
  if (projectId == null) {
    return null;
  }
  const trimmed = projectId.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function defaultWorkspaceMessengerPath(projectId: string): string {
  return `/project/${encodeURIComponent(projectId)}/messenger`;
}

// Earlier instance-only routes cannot be attributed to one account on a shared server.
const lastRoute = localStore.define({
  key: STORAGE_KEY,
  defaults: { instanceId: "", path: "" },
});

export function loadLastMessengerRoute(instanceId: string, ownerKey?: string): string | null {
  const saved = ownerKey == null ? lastRoute.get() : lastRoute.getForOwner(ownerKey);
  return saved.instanceId === instanceId && isPersistableMessengerChatPath(saved.path)
    ? saved.path
    : null;
}

export function saveLastMessengerRoute(instanceId: string, path: string): void {
  if (!isPersistableMessengerChatPath(path) || loadLastMessengerRoute(instanceId) === path) return;
  lastRoute.set({ instanceId, path });
}

/** Org-stripped messenger path: last opened Workspace route, project root, or app root. */
export function resolveMessengerNavigationPath(context: MessengerNavigationContext): string {
  const projectId = normalizeProjectId(context.projectId);
  if (projectId == null) {
    return "/";
  }

  if (context.instanceId != null) {
    const saved = loadLastMessengerRoute(context.instanceId, context.ownerKey);
    if (saved != null && routeProjectId(saved) === projectId) {
      return saved;
    }
  }
  return defaultWorkspaceMessengerPath(projectId);
}
