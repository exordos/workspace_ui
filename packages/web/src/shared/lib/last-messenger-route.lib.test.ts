import { afterEach, describe, expect, it } from "vitest";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import {
  createSession,
  resetWorkspaceSessionScope,
  setWorkspaceSessionScope,
} from "~/test/workspace-session.fixture";
import {
  extractPersistableMessengerChatPath,
  loadLastMessengerRoute,
  resolveMessengerNavigationPath,
  saveLastMessengerRoute,
  TRAY_MESSENGER_OPEN_ROUTE,
} from "./last-messenger-route.lib";

describe("last-messenger-route", () => {
  const instanceId = "instance-a";
  const projectId = "project-a";
  const context = { instanceId, projectId };
  const root = "/project/project-a/messenger";
  const stream = "/project/project-a/stream/stream-uuid";
  afterEach(resetWorkspaceSessionScope);

  it.each([root, stream, `${stream}/topic/topic-uuid`, "/project/project-a/message/message-uuid"])(
    "extracts %s without org prefix",
    (path) => {
      expect(extractPersistableMessengerChatPath(`/org/acme${path}`)).toBe(path);
    },
  );

  it.each([
    "/calendar",
    "/inbox",
    "/activity/starred",
    "/stream/5-engineering/topic/bugs",
    "/dm/12-34",
    "/message/12345",
  ])("rejects non-chat and legacy paths like %s", (path) => {
    setWorkspaceSessionScope();
    expect(extractPersistableMessengerChatPath(`/org/acme${path}`)).toBeNull();
    saveLastMessengerRoute(instanceId, path);
    expect(loadLastMessengerRoute(instanceId)).toBeNull();
  });

  it("isolates switch targets and ignores legacy routes with no known owner", () => {
    const { setSession, setCurrentAccountId } = useWorkspaceAuthStore.getState();
    const project = { ...context, organizationId: "acme", organizationOrigin: "https://acme.test" };
    const sessionA = createSession("a", project);
    setSession(sessionA);
    localStorage.setItem(
      "workspace-last-messenger-route",
      JSON.stringify({ [instanceId]: stream }),
    );
    expect(loadLastMessengerRoute(instanceId)).toBeNull();
    saveLastMessengerRoute(instanceId, stream);
    setSession(createSession("b", project));
    expect(resolveMessengerNavigationPath(context)).toBe(root);
    expect(
      resolveMessengerNavigationPath({ ...context, ownerKey: workspaceRuntimeOwnerKey(sessionA) }),
    ).toBe(stream);
    setCurrentAccountId(sessionA.accountId);
    expect(resolveMessengerNavigationPath(context)).toBe(stream);
  });

  it("falls back to the requested project or app root when the context differs", () => {
    setWorkspaceSessionScope();
    saveLastMessengerRoute(instanceId, stream);
    expect(resolveMessengerNavigationPath({ instanceId: null, projectId })).toBe(root);
    expect(resolveMessengerNavigationPath({ instanceId: "other", projectId })).toBe(root);
    expect(resolveMessengerNavigationPath({ instanceId, projectId: "b" })).toBe(
      "/project/b/messenger",
    );
    expect(resolveMessengerNavigationPath({ instanceId, projectId: null })).toBe("/");
    expect(resolveMessengerNavigationPath({ instanceId, projectId: " " })).toBe("/");
  });

  it("exposes tray open sentinel route", () => {
    expect(TRAY_MESSENGER_OPEN_ROUTE).toBe("/open/messenger");
  });
});
