import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import type { EncryptedChatInfoScreen } from "~/applications/messenger/features/chat-details/encrypted-chat-info/encrypted-chat-info.types";
import type { MessengerUuid } from "~/applications/messenger/model/messenger.types";
import {
  selectCurrentWorkspaceRuntimeContext,
  useWorkspaceAuthStore,
} from "~/entities/workspace-auth/workspace-auth.model";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import type { OpenRightDrawerInfoOptions } from "~/shared/contexts/right-drawer.types";
import { logStoreAction } from "~/shared/lib/logger";

export type RightDrawerMode = "info" | "settings" | "user-menu" | "about" | "personal-info";
export type RightDrawerLayerKind = "chat-info" | "account" | "about";
export type RightDrawerAccountScreen =
  "root" | "settings" | "appearance" | "about" | "personal-info";
export type RightDrawerProfileOverride =
  | { kind: "legacy-user-id"; userId: number }
  | { kind: "workspace-user-uuid"; userUuid: MessengerUuid };

interface RightDrawerSessionScope {
  readonly ownerKey: string | null;
  readonly sessionSelectionGeneration: number;
}

export interface RightDrawerChatScope extends RightDrawerSessionScope {
  readonly ownerKey: string;
  readonly streamUuid: MessengerUuid;
}
export interface RightDrawerChatScreen extends RightDrawerChatScope {
  readonly screen: EncryptedChatInfoScreen;
  readonly keyUuid?: string;
}
export function sameRightDrawerChatScope(
  left: RightDrawerChatScope | null | undefined,
  right: RightDrawerChatScope | null | undefined,
): boolean {
  return (
    left != null &&
    right != null &&
    sameRightDrawerSessionScope(left, right) &&
    left.streamUuid === right.streamUuid
  );
}

export interface RightDrawerScreen {
  mode: RightDrawerMode;
  accountScreen?: RightDrawerAccountScreen;
  chatScreen?: RightDrawerChatScreen;
  profileOverride?: RightDrawerProfileOverride;
  membersRequest?: symbol;
}

export interface RightDrawerLayer {
  kind: RightDrawerLayerKind;
  screens: RightDrawerScreen[];
  chatTarget?: RightDrawerChatScope;
}

type RightDrawerView = ReturnType<typeof project>;

interface RightDrawerState extends RightDrawerView {
  sessionScope: RightDrawerSessionScope;
  setOpen: (open: boolean) => void;
  toggleVisibility: () => void;
  toggleChatInfo: () => void;
  toggleUserMenu: () => void;
  openLayer: (layer: RightDrawerLayer) => void;
  openScreen: (screen: RightDrawerScreen) => void;
  openAccountScreen: (screen: RightDrawerAccountScreen) => void;
  openChatScreen: (screen: RightDrawerChatScreen) => void;
  completeMembersRequest: (request: symbol) => void;
  resetChatScreens: (scope: RightDrawerChatScope | null) => void;
  back: () => void;
  closeCurrent: () => void;
  clearAll: () => void;

  /** Compatibility actions for existing entry points. */
  close: () => void;
  openInfo: (options?: OpenRightDrawerInfoOptions) => void;
  openSettings: () => void;
  openUserMenu: () => void;
  openAbout: () => void;
  openPersonalInfo: () => void;
  openUserProfile: (userId: number) => void;
  openWorkspaceUserProfile: (userUuid: MessengerUuid) => void;
  clearUserProfileOverride: () => void;
}

const CHAT_INFO_SCREEN: RightDrawerScreen = { mode: "info" };
const ACCOUNT_ROOT_SCREEN: RightDrawerScreen = {
  mode: "user-menu",
  accountScreen: "root",
};

function accountScreen(screen: RightDrawerAccountScreen): RightDrawerScreen {
  return { mode: "user-menu", accountScreen: screen };
}

function project(open: boolean, layers: RightDrawerLayer[]) {
  const screen = layers.at(-1)?.screens.at(-1);
  const profileOverride = screen?.profileOverride;

  return {
    open,
    layers,
    mode: screen?.mode ?? ("info" as const),
    accountScreen: screen?.accountScreen ?? null,
    chatScreen: screen?.chatScreen ?? null,
    membersRequest: screen?.membersRequest,
    userIdOverride: profileOverride?.kind === "legacy-user-id" ? profileOverride.userId : null,
    workspaceUserUuidOverride:
      profileOverride?.kind === "workspace-user-uuid" ? profileOverride.userUuid : null,
  };
}

const EMPTY_DRAWER_VIEW = project(false, []);

function selectRightDrawerSessionScope(
  auth: ReturnType<typeof useWorkspaceAuthStore.getState>,
): RightDrawerSessionScope {
  const runtime = selectCurrentWorkspaceRuntimeContext(auth);
  return {
    ownerKey: runtime == null ? null : workspaceRuntimeOwnerKey(runtime),
    sessionSelectionGeneration: auth.sessionSelectionGeneration,
  };
}

function sameRightDrawerSessionScope(
  left: RightDrawerSessionScope,
  right: RightDrawerSessionScope,
) {
  return (
    left.ownerKey === right.ownerKey &&
    left.sessionSelectionGeneration === right.sessionSelectionGeneration
  );
}

function profileScreen(profileOverride: RightDrawerProfileOverride): RightDrawerScreen {
  return { mode: "info", profileOverride };
}

function sameProfileOverride(
  left: RightDrawerProfileOverride | undefined,
  right: RightDrawerProfileOverride | undefined,
): boolean {
  if (left == null || right == null) return left === right;
  if (left.kind !== right.kind) return false;
  if (left.kind === "legacy-user-id") {
    return right.kind === "legacy-user-id" && left.userId === right.userId;
  }
  return right.kind === "workspace-user-uuid" && left.userUuid === right.userUuid;
}

function sameScreen(left: RightDrawerScreen | undefined, right: RightDrawerScreen): boolean {
  return (
    left?.mode === right.mode &&
    left.accountScreen === right.accountScreen &&
    (left.chatScreen === right.chatScreen ||
      (sameRightDrawerChatScope(left.chatScreen, right.chatScreen) &&
        left.chatScreen?.screen === right.chatScreen?.screen &&
        left.chatScreen?.keyUuid === right.chatScreen?.keyUuid)) &&
    sameProfileOverride(left.profileOverride, right.profileOverride)
  );
}

function openUniqueLayer(
  layers: RightDrawerLayer[],
  requestedLayer: RightDrawerLayer,
  preserveBackground = true,
): RightDrawerLayer[] {
  const existingIndex = layers.findIndex(({ kind }) => kind === requestedLayer.kind);
  if (existingIndex < 0) return [...layers, requestedLayer];
  if (existingIndex === layers.length - 1) {
    return [...layers.slice(0, -1), requestedLayer];
  }

  const existingLayer = layers[existingIndex];
  if (existingLayer == null) return layers;
  return [
    ...layers.slice(0, existingIndex),
    ...layers.slice(existingIndex + 1),
    preserveBackground ? existingLayer : requestedLayer,
  ];
}

export const useRightDrawerStore = create<RightDrawerState>((set, get) => ({
  ...EMPTY_DRAWER_VIEW,
  sessionScope: selectRightDrawerSessionScope(useWorkspaceAuthStore.getState()),
  setOpen(open) {
    logStoreAction("rightDrawer", "setOpen", { open });
    set((state) => {
      if (!open) return { ...state, open: false };
      if (state.layers.length > 0) return { ...state, open: true };
      return project(true, [{ kind: "chat-info", screens: [CHAT_INFO_SCREEN] }]);
    });
  },
  toggleVisibility() {
    logStoreAction("rightDrawer", "toggleVisibility", {});
    set((state) => {
      if (state.layers.length === 0) {
        return project(true, [{ kind: "chat-info", screens: [CHAT_INFO_SCREEN] }]);
      }
      return { ...state, open: !state.open };
    });
  },
  toggleChatInfo() {
    const state = get();
    if (state.layers.at(-1)?.kind === "chat-info") {
      state.toggleVisibility();
      return;
    }
    state.openInfo();
  },
  toggleUserMenu() {
    const state = get();
    if (state.layers.at(-1)?.kind === "account") {
      state.toggleVisibility();
      return;
    }
    state.openUserMenu();
  },
  openLayer(layer) {
    set((state) => {
      return project(true, openUniqueLayer(state.layers, layer));
    });
  },
  openScreen(screen) {
    set((state) => {
      const layers = [...state.layers];
      const active = layers.at(-1);
      if (active == null) return state;
      if (sameScreen(active.screens.at(-1), screen)) return project(true, layers);

      layers[layers.length - 1] = { ...active, screens: [...active.screens, screen] };
      return project(true, layers);
    });
  },
  openAccountScreen(screen) {
    const state = get();
    if (state.layers.at(-1)?.kind !== "account") {
      state.openLayer({
        kind: "account",
        screens: [ACCOUNT_ROOT_SCREEN],
      });
      if (screen !== "root") get().openScreen(accountScreen(screen));
      return;
    }
    state.openScreen(accountScreen(screen));
  },
  openChatScreen(chatScreen) {
    if (chatScreen.screen === "local-key" && !chatScreen.keyUuid) return;
    const state = get();
    if (!sameRightDrawerSessionScope(chatScreen, state.sessionScope)) return;
    if (state.layers.at(-1)?.kind !== "chat-info") {
      state.openLayer({ kind: "chat-info", screens: [CHAT_INFO_SCREEN] });
    }
    const requested: RightDrawerScreen = { mode: "info", chatScreen };
    const active = get().layers.at(-1);
    const existingIndex = active?.screens.findIndex((screen) => sameScreen(screen, requested));
    // Returning from key details reuses the list screen instead of adding a loop to Back.
    if (active && existingIndex !== undefined && existingIndex >= 0) {
      const layers = get().layers.slice(0, -1);
      set(
        project(true, [
          ...layers,
          { ...active, screens: active.screens.slice(0, existingIndex + 1) },
        ]),
      );
      return;
    }
    get().openScreen(requested);
  },
  completeMembersRequest(request) {
    set((state) => {
      const activeLayer = state.layers.at(-1);
      const screen = activeLayer?.screens.at(-1);
      if (activeLayer == null || screen?.membersRequest !== request) return state;

      const layers = state.layers.slice(0, -1);
      const screens = activeLayer.screens.slice(0, -1);
      screens.push({ ...screen, membersRequest: undefined });
      layers.push({ ...activeLayer, screens });
      return project(state.open, layers);
    });
  },
  resetChatScreens(scope) {
    set((state) => {
      if (scope != null && !sameRightDrawerSessionScope(scope, state.sessionScope)) return state;
      let changed = false;
      const layers = state.layers.map((layer) => {
        const screens = layer.screens.filter(
          (screen) =>
            screen.chatScreen == null || sameRightDrawerChatScope(screen.chatScreen, scope),
        );
        if (screens.length === layer.screens.length) return layer;
        changed = true;
        return { ...layer, screens: screens.length > 0 ? screens : [CHAT_INFO_SCREEN] };
      });
      return changed ? project(state.open, layers) : state;
    });
  },
  back() {
    logStoreAction("rightDrawer", "back", {});
    set((state) => {
      const layers = [...state.layers];
      const active = layers.at(-1);
      if (active == null || active.screens.length <= 1) return state;
      layers[layers.length - 1] = { ...active, screens: active.screens.slice(0, -1) };
      return project(true, layers);
    });
  },
  closeCurrent() {
    logStoreAction("rightDrawer", "closeCurrent", {});
    set((state) => {
      const layers = state.layers.slice(0, -1);
      return project(layers.length > 0, layers);
    });
  },
  clearAll() {
    logStoreAction("rightDrawer", "clearAll", {});
    set(EMPTY_DRAWER_VIEW);
  },
  close() {
    get().closeCurrent();
  },
  openInfo(options) {
    logStoreAction("rightDrawer", "openInfo", {});
    const streamUuid = options?.streamUuid;
    const screen =
      options?.section === "members"
        ? { ...CHAT_INFO_SCREEN, membersRequest: Symbol() }
        : CHAT_INFO_SCREEN;
    set((state) => {
      const { ownerKey } = state.sessionScope;
      const chatTarget =
        streamUuid != null && ownerKey != null
          ? { ...state.sessionScope, ownerKey, streamUuid }
          : undefined;
      if (streamUuid != null && chatTarget == null) return state;

      const preserveBackground =
        streamUuid == null &&
        options?.section == null &&
        !state.layers.some(({ chatTarget }) => chatTarget != null);
      return project(
        true,
        openUniqueLayer(
          state.layers,
          { kind: "chat-info", screens: [screen], chatTarget },
          preserveBackground,
        ),
      );
    });
  },
  openSettings() {
    logStoreAction("rightDrawer", "openSettings", {});
    get().openAccountScreen("settings");
  },
  openUserMenu() {
    logStoreAction("rightDrawer", "openUserMenu", {});
    get().openLayer({ kind: "account", screens: [ACCOUNT_ROOT_SCREEN] });
  },
  openAbout() {
    logStoreAction("rightDrawer", "openAbout", {});
    get().openLayer({ kind: "about", screens: [{ mode: "about" }] });
  },
  openPersonalInfo() {
    logStoreAction("rightDrawer", "openPersonalInfo", {});
    get().openAccountScreen("personal-info");
  },
  openUserProfile(userId) {
    logStoreAction("rightDrawer", "openUserProfile", { userId });
    const state = get();
    const screen = profileScreen({ kind: "legacy-user-id", userId });
    if (state.layers.at(-1)?.kind === "chat-info") state.openScreen(screen);
    else {
      state.openLayer({ kind: "chat-info", screens: [CHAT_INFO_SCREEN] });
      get().openScreen(screen);
    }
  },
  openWorkspaceUserProfile(userUuid) {
    logStoreAction("rightDrawer", "openWorkspaceUserProfile", { userUuid });
    const state = get();
    const screen = profileScreen({ kind: "workspace-user-uuid", userUuid });
    if (state.layers.at(-1)?.kind === "chat-info") state.openScreen(screen);
    else {
      state.openLayer({ kind: "chat-info", screens: [CHAT_INFO_SCREEN] });
      get().openScreen(screen);
    }
  },
  clearUserProfileOverride() {
    logStoreAction("rightDrawer", "clearUserProfileOverride", {});
    const state = get();
    if (state.layers.at(-1)?.screens.at(-1)?.profileOverride != null) state.back();
  },
}));

const unsubscribeAuth = useWorkspaceAuthStore.subscribe((auth) => {
  const sessionScope = selectRightDrawerSessionScope(auth);
  if (!sameRightDrawerSessionScope(useRightDrawerStore.getState().sessionScope, sessionScope)) {
    useRightDrawerStore.setState({ ...EMPTY_DRAWER_VIEW, sessionScope });
  }
});

if (import.meta.hot) import.meta.hot.dispose(unsubscribeAuth);

export function useRightDrawerView<Value>(select: (view: RightDrawerView) => Value): Value {
  const sessionScope = useWorkspaceAuthStore(useShallow(selectRightDrawerSessionScope));
  return useRightDrawerStore((state) =>
    select(
      sameRightDrawerSessionScope(state.sessionScope, sessionScope) ? state : EMPTY_DRAWER_VIEW,
    ),
  );
}
