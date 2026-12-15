import { afterEach, describe, expect, it } from "vitest";
import { saveLastMessengerRoute } from "~/shared/lib/last-messenger-route.lib";
import { setCurrentOrgRouteIdResolver } from "~/shared/lib/org-route";
import {
  resetWorkspaceSessionScope,
  setWorkspaceSessionScope,
} from "~/test/workspace-session.fixture";
import { resolveGlobalNavigationRoute } from "./app-shortcuts.lib";

describe("app-shortcuts", () => {
  afterEach(() => {
    setCurrentOrgRouteIdResolver(null);
    resetWorkspaceSessionScope();
  });

  it("prefixes shortcut routes with current org scope", () => {
    setCurrentOrgRouteIdResolver(() => "chat.example.com");
    expect(resolveGlobalNavigationRoute("navigation.messenger")).toBe("/org/chat.example.com");
    expect(resolveGlobalNavigationRoute("navigation.calls")).toBe("/org/chat.example.com/calls");
  });

  it("maps global shortcuts without a session", () => {
    expect(resolveGlobalNavigationRoute("navigation.messenger")).toBe("/");
    expect(resolveGlobalNavigationRoute("navigation.calendar")).toBe("/calendar");
    expect(resolveGlobalNavigationRoute("navigation.mail")).toBe("/mail");
    expect(resolveGlobalNavigationRoute("navigation.calls")).toBe("/calls");
    expect(resolveGlobalNavigationRoute("navigation.activity")).toBe("/");
  });

  it("opens project activity and restores the last chat when available", () => {
    const { sessionA } = setWorkspaceSessionScope();
    expect(resolveGlobalNavigationRoute("navigation.messenger")).toBe(
      "/project/project-a/messenger",
    );
    expect(resolveGlobalNavigationRoute("navigation.activity")).toBe(
      "/org/org-a/project/project-a/activity/favorites",
    );

    setCurrentOrgRouteIdResolver(() => sessionA.organizationId);
    const path = "/project/project-a/stream/stream-uuid";
    saveLastMessengerRoute(sessionA.instanceId, path);
    expect(resolveGlobalNavigationRoute("navigation.messenger", sessionA.instanceId)).toBe(
      `/org/org-a${path}`,
    );
  });
});
