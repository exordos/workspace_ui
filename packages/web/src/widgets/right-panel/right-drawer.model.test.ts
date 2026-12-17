import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import { createSession } from "~/test/workspace-session.fixture";
import { useRightDrawerStore } from "./right-drawer.model";

const SESSION = createSession("a");

describe("useRightDrawerStore navigation", () => {
  beforeEach(() => useWorkspaceAuthStore.getState().setSession(SESSION));
  afterEach(() => {
    useWorkspaceAuthStore.getState().clear();
    useRightDrawerStore.getState().clearAll();
  });

  function chatScope(streamUuid = "stream") {
    return {
      streamUuid,
      ownerKey: workspaceRuntimeOwnerKey(SESSION),
      sessionSelectionGeneration: useWorkspaceAuthStore.getState().sessionSelectionGeneration,
    };
  }

  it("collapses and expands without deleting layer or screen history", () => {
    const store = useRightDrawerStore.getState();
    store.openUserMenu();
    store.openAccountScreen("appearance");
    store.toggleVisibility();

    expect(useRightDrawerStore.getState()).toMatchObject({
      open: false,
      accountScreen: "appearance",
    });

    store.toggleVisibility();
    expect(useRightDrawerStore.getState()).toMatchObject({
      open: true,
      accountScreen: "appearance",
    });
    expect(useRightDrawerStore.getState().layers[0]?.screens).toHaveLength(2);
  });

  it("X closes the active layer and reveals the previous one", () => {
    const store = useRightDrawerStore.getState();
    store.openInfo();
    store.openAccountScreen("settings");
    store.openInfo();
    store.closeCurrent();

    expect(useRightDrawerStore.getState()).toMatchObject({
      open: true,
      mode: "user-menu",
      accountScreen: "settings",
    });
    expect(useRightDrawerStore.getState().layers.map(({ kind }) => kind)).toEqual(["account"]);
  });

  it("promotes an existing account layer instead of duplicating it", () => {
    const store = useRightDrawerStore.getState();
    store.openUserMenu();
    store.openAccountScreen("settings");
    store.openInfo();
    store.openUserMenu();

    expect(useRightDrawerStore.getState()).toMatchObject({
      open: true,
      accountScreen: "settings",
    });
    expect(useRightDrawerStore.getState().layers.map(({ kind }) => kind)).toEqual([
      "chat-info",
      "account",
    ]);

    store.closeCurrent();
    expect(useRightDrawerStore.getState()).toMatchObject({ open: true, mode: "info" });
    store.closeCurrent();
    expect(useRightDrawerStore.getState()).toMatchObject({ open: false, layers: [] });
  });

  it("preserves internal screens when promoting a root layer", () => {
    const store = useRightDrawerStore.getState();
    store.openInfo();
    store.openUserProfile(42);
    store.openUserMenu();
    store.openInfo();

    expect(useRightDrawerStore.getState()).toMatchObject({
      open: true,
      userIdOverride: 42,
    });
    expect(useRightDrawerStore.getState().layers).toHaveLength(2);
  });

  it("applies a requested nested screen after promoting its root layer", () => {
    const store = useRightDrawerStore.getState();
    store.openUserMenu();
    store.openAccountScreen("appearance");
    store.openInfo();
    store.openAccountScreen("settings");

    expect(useRightDrawerStore.getState()).toMatchObject({
      open: true,
      accountScreen: "settings",
    });
    expect(useRightDrawerStore.getState().layers.map(({ kind }) => kind)).toEqual([
      "chat-info",
      "account",
    ]);
  });

  it("Back pops only internal screen history", () => {
    const store = useRightDrawerStore.getState();
    store.openUserMenu();
    store.openAccountScreen("settings");
    store.back();

    expect(useRightDrawerStore.getState()).toMatchObject({
      open: true,
      mode: "user-menu",
      accountScreen: "root",
    });
    expect(useRightDrawerStore.getState().layers).toHaveLength(1);
  });

  it("closing the last layer hides the drawer and leaves an empty stack", () => {
    const store = useRightDrawerStore.getState();
    store.openAbout();
    store.closeCurrent();

    expect(useRightDrawerStore.getState()).toMatchObject({
      open: false,
      layers: [],
      mode: "info",
      accountScreen: null,
    });
  });

  it("clearAll resets visibility and all history", () => {
    const store = useRightDrawerStore.getState();
    store.openInfo();
    store.openAccountScreen("settings");
    store.clearAll();

    expect(useRightDrawerStore.getState()).toMatchObject({
      open: false,
      layers: [],
      mode: "info",
      accountScreen: null,
    });
  });

  it("chat and account toggles collapse only their active layer", () => {
    const store = useRightDrawerStore.getState();
    store.toggleChatInfo();
    store.toggleChatInfo();
    expect(useRightDrawerStore.getState()).toMatchObject({ open: false, mode: "info" });

    store.toggleUserMenu();
    expect(useRightDrawerStore.getState()).toMatchObject({
      open: true,
      accountScreen: "root",
    });
    store.openAccountScreen("appearance");
    store.toggleUserMenu();
    expect(useRightDrawerStore.getState()).toMatchObject({
      open: false,
      accountScreen: "appearance",
    });
  });

  it("openInfo resets a nested profile while preserving earlier root layers", () => {
    const store = useRightDrawerStore.getState();
    store.openUserMenu();
    store.openWorkspaceUserProfile("33333333-3333-4333-8333-333333333333");
    store.openInfo();

    expect(useRightDrawerStore.getState()).toMatchObject({
      open: true,
      mode: "info",
      userIdOverride: null,
      workspaceUserUuidOverride: null,
    });
    expect(useRightDrawerStore.getState().layers.map(({ kind }) => kind)).toEqual([
      "account",
      "chat-info",
    ]);
  });

  it("replaces a background chat panel and gives each Members click a fresh request", () => {
    const store = useRightDrawerStore.getState();
    store.openInfo({ streamUuid: "chat-a" });
    store.openUserProfile(42);
    store.openUserMenu();
    store.openInfo({ streamUuid: "chat-b", section: "members" });

    expect(useRightDrawerStore.getState().userIdOverride).toBeNull();
    expect(useRightDrawerStore.getState().layers.at(-1)?.chatTarget?.streamUuid).toBe("chat-b");
    const firstRequest = useRightDrawerStore.getState().membersRequest!;

    store.openInfo({ streamUuid: "chat-b", section: "members" });
    const secondRequest = useRightDrawerStore.getState().membersRequest!;
    expect(secondRequest).not.toBe(firstRequest);
    store.completeMembersRequest(firstRequest);
    expect(useRightDrawerStore.getState().membersRequest).toBe(secondRequest);
    store.completeMembersRequest(secondRequest);
    expect(useRightDrawerStore.getState().membersRequest).toBeUndefined();

    store.openUserMenu();
    store.openInfo();
    expect(useRightDrawerStore.getState().layers.at(-1)?.chatTarget).toBeUndefined();
  });

  it("keeps profiles inside chat history for Back and supports UUID and legacy ids", () => {
    const store = useRightDrawerStore.getState();
    store.openInfo();
    store.openWorkspaceUserProfile("33333333-3333-4333-8333-333333333333");
    expect(useRightDrawerStore.getState().workspaceUserUuidOverride).toBe(
      "33333333-3333-4333-8333-333333333333",
    );

    store.back();
    expect(useRightDrawerStore.getState()).toMatchObject({
      open: true,
      workspaceUserUuidOverride: null,
    });

    store.openUserProfile(42);
    expect(useRightDrawerStore.getState()).toMatchObject({
      userIdOverride: 42,
      workspaceUserUuidOverride: null,
    });
    store.clearUserProfileOverride();
    expect(useRightDrawerStore.getState()).toMatchObject({
      open: true,
      userIdOverride: null,
      workspaceUserUuidOverride: null,
    });
  });

  it("does not duplicate the active account screen", () => {
    const store = useRightDrawerStore.getState();
    store.openUserMenu();
    store.openAccountScreen("settings");
    store.openAccountScreen("settings");

    expect(useRightDrawerStore.getState().layers[0]?.screens).toHaveLength(2);
  });
  it("preserves encrypted chat screens across collapse and account layers; Back walks the three screens", () => {
    const store = useRightDrawerStore.getState();
    const scope = chatScope();
    store.openInfo();
    store.openChatScreen({ ...scope, screen: "settings" });
    store.openChatScreen({ ...scope, screen: "key" });
    store.toggleVisibility();
    store.toggleVisibility();
    expect(useRightDrawerStore.getState().chatScreen?.screen).toBe("key");
    store.openAccountScreen("settings");
    store.closeCurrent();
    expect(useRightDrawerStore.getState().chatScreen?.screen).toBe("key");
    store.back();
    expect(useRightDrawerStore.getState().chatScreen?.screen).toBe("settings");
    store.back();
    expect(useRightDrawerStore.getState().chatScreen).toBeNull();
    expect(useRightDrawerStore.getState().layers.at(-1)?.screens).toHaveLength(1);
  });
  it("retains navigation for the same stream and resets hidden chat screens on a stream change", () => {
    const store = useRightDrawerStore.getState();
    const scope = chatScope();
    store.openInfo();
    store.openChatScreen({ ...scope, screen: "settings" });
    store.openChatScreen({ ...scope, screen: "key" });
    store.resetChatScreens({ ...scope });
    expect(useRightDrawerStore.getState().chatScreen?.screen).toBe("key");
    store.openAccountScreen("appearance");
    store.resetChatScreens({ ...scope, streamUuid: "other-stream" });
    expect(useRightDrawerStore.getState().accountScreen).toBe("appearance");
    store.closeCurrent();
    expect(useRightDrawerStore.getState().chatScreen).toBeNull();
    expect(useRightDrawerStore.getState().layers.at(-1)?.screens).toHaveLength(1);
  });
  it("keeps local-key UUIDs distinct and returns to the existing list without a Back loop", () => {
    const store = useRightDrawerStore.getState();
    const scope = chatScope();
    store.openInfo();
    store.openChatScreen({ ...scope, screen: "settings" });
    store.openChatScreen({ ...scope, screen: "key" });
    store.openChatScreen({ ...scope, screen: "local-key", keyUuid: "historical-a" });
    store.openChatScreen({ ...scope, screen: "local-key", keyUuid: "historical-b" });
    expect(useRightDrawerStore.getState().chatScreen?.keyUuid).toBe("historical-b");
    store.back();
    expect(useRightDrawerStore.getState().chatScreen?.keyUuid).toBe("historical-a");
    store.openChatScreen({ ...scope, screen: "key" });
    expect(useRightDrawerStore.getState().layers.at(-1)?.screens).toHaveLength(3);
    store.back();
    expect(useRightDrawerStore.getState().chatScreen?.screen).toBe("settings");
  });

  it("preserves the selected channel, profile and Back history through token refresh", () => {
    const auth = useWorkspaceAuthStore.getState();
    const store = useRightDrawerStore.getState();
    const scope = chatScope();
    const runtimeBeforeRefresh = auth.getCurrentRuntimeContext();
    store.openInfo({ streamUuid: scope.streamUuid, section: "members" });
    store.openChatScreen({ ...scope, screen: "settings" });
    store.openWorkspaceUserProfile("profile-uuid");

    expect(auth.updateTokens(SESSION.accountId, { accessToken: "refreshed-token" })).toBe(true);
    expect(auth.getCurrentRuntimeContext()?.runtimeGeneration).not.toBe(
      runtimeBeforeRefresh?.runtimeGeneration,
    );
    store.resetChatScreens(chatScope());
    expect(useRightDrawerStore.getState().workspaceUserUuidOverride).toBe("profile-uuid");
    store.back();
    expect(useRightDrawerStore.getState().chatScreen?.screen).toBe("settings");
    store.back();
    expect(useRightDrawerStore.getState().layers.at(-1)?.chatTarget).toEqual(scope);
    expect(useRightDrawerStore.getState().membersRequest).toBeTypeOf("symbol");
  });

  it("clears the stack on each selection change and rejects nested screens from an old login", () => {
    const auth = useWorkspaceAuthStore.getState();
    const store = useRightDrawerStore.getState();
    const sessionB = createSession("b");
    auth.setSession(sessionB);
    auth.setCurrentAccountId(SESSION.accountId);
    const oldScope = chatScope();
    store.openInfo({ streamUuid: oldScope.streamUuid });
    store.openChatScreen({ ...oldScope, screen: "key" });
    store.openUserMenu();

    auth.setCurrentAccountId(sessionB.accountId);
    expect(useRightDrawerStore.getState()).toMatchObject({ open: false, layers: [] });
    store.openUserMenu();
    auth.setCurrentAccountId(SESSION.accountId);
    expect(useRightDrawerStore.getState()).toMatchObject({ open: false, layers: [] });

    store.openInfo({ streamUuid: oldScope.streamUuid, section: "members" });
    store.openWorkspaceUserProfile("profile-uuid");
    const scopeBeforeReplacement = chatScope();
    auth.setSession(SESSION);
    expect(useRightDrawerStore.getState()).toMatchObject({
      open: false,
      layers: [],
      sessionScope: { ownerKey: scopeBeforeReplacement.ownerKey },
    });

    store.openInfo({ streamUuid: oldScope.streamUuid });
    auth.clear();
    expect(useRightDrawerStore.getState()).toMatchObject({ open: false, layers: [] });
    auth.setSession(SESSION);
    store.openChatScreen({ ...scopeBeforeReplacement, screen: "key" });
    expect(useRightDrawerStore.getState()).toMatchObject({ open: false, layers: [] });
  });
});
