import { create } from "zustand";
import {
  isWorkspaceRuntimeRequestContextCurrent,
  workspaceRuntimeOwnerKey,
} from "~/platform/sessions/workspace-runtime.lib";
import type {
  WorkspaceRuntimeContext,
  WorkspaceRuntimeOwner,
} from "~/platform/sessions/workspace-runtime.types";
import { configureLocalStore } from "~/shared/lib/local-store";
import { logStoreAction } from "~/shared/lib/logger";
import {
  WORKSPACE_AUTH_CURRENT_ACCOUNT_KEY,
  WORKSPACE_AUTH_STORAGE_KEY,
} from "~/shared/lib/workspace-auth-storage.lib";

export interface WorkspaceAuthProfile {
  uuid: string;
  username: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  status?: "active" | "idle" | "offline" | "do_not_disturb";
}

export interface WorkspaceReauthRequiredAccount extends WorkspaceRuntimeOwner {
  organizationOrigin: string;
  projectName?: string;
  login: string;
  loginId?: string;
  profile: WorkspaceAuthProfile;
}

export interface WorkspaceAuthSession
  extends WorkspaceReauthRequiredAccount, WorkspaceRuntimeContext {
  expiresAtMs?: number;
  authorizedAtMs?: number;
  incarnationGeneration?: number; // A login replaces the live owner even when it keeps the durable key.
  screenGeneration?: number; // The most recent selection or active token refresh for this owner.
}

type NewWorkspaceAuthSession = Omit<
  WorkspaceAuthSession,
  | "runtimeGeneration"
  | "screenGeneration"
  | "incarnationGeneration"
  | "ownerRuntimeGeneration"
  | "loginId"
>;

interface StoredWorkspaceAuthState {
  sessions: WorkspaceAuthSession[];
  reauthRequiredAccounts: WorkspaceReauthRequiredAccount[];
  currentAccountId: string | null;
}

// The auth store exposes every credential context and a separate selected-screen context.
export interface WorkspaceAuthState extends StoredWorkspaceAuthState {
  runtimeGeneration: number; // Selected-screen generation for UI subscribers.
  runtimeGenerationSequence: number; // Sequence shared by credential and selection changes.
  // Unlike runtimeGeneration, this does not change during token refresh.
  sessionSelectionGeneration: number;
  runtimeSuspended: boolean; // Revokes this document's owner contexts until a cold reload.
  setSession: (session: NewWorkspaceAuthSession) => void;
  requireReauthorization: (accountId: string) => void;
  restoreReauthorizedSession: (
    account: WorkspaceReauthRequiredAccount,
    session: NewWorkspaceAuthSession,
  ) => boolean;
  updateProfileForRuntime: (
    runtime: WorkspaceRuntimeContext,
    profile: WorkspaceAuthProfile,
  ) => boolean;
  setCurrentAccountId: (accountId: string | null) => void;
  updateTokens: (
    accountId: string,
    tokens: Pick<WorkspaceAuthSession, "accessToken"> &
      Partial<Pick<WorkspaceAuthSession, "refreshToken" | "expiresAtMs">>,
  ) => boolean;
  removeSession: (accountId: string) => void;
  clear: () => void;
  getCurrentSession: () => WorkspaceAuthSession | null;
  getCurrentRuntimeContext: () => WorkspaceRuntimeContext | null;
  getRuntimeContextForOwner: (owner: WorkspaceRuntimeOwner) => WorkspaceAuthSession | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

function stringField(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

function optionalStringField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" ? value : null;
}

function numberField(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function normalizeProfile(value: unknown): WorkspaceAuthProfile | null {
  if (!isRecord(value)) return null;
  const uuid = stringField(value, "uuid");
  const username = stringField(value, "username");
  if (uuid == null || username == null) return null;
  const status = stringField(value, "status");
  return {
    uuid,
    username,
    firstName: optionalStringField(value, "firstName"),
    lastName: optionalStringField(value, "lastName"),
    email: optionalStringField(value, "email"),
    ...(status === "active" ||
    status === "idle" ||
    status === "offline" ||
    status === "do_not_disturb"
      ? { status }
      : {}),
  };
}

function normalizeStoredAccount(
  item: Record<string, unknown>,
): WorkspaceReauthRequiredAccount | null {
  const accountId = stringField(item, "accountId");
  const instanceId = stringField(item, "instanceId");
  const organizationId = stringField(item, "organizationId");
  const organizationOrigin = stringField(item, "organizationOrigin");
  const projectId = stringField(item, "projectId");
  const projectName = stringField(item, "projectName");
  const userUuid = stringField(item, "userUuid");
  const login = stringField(item, "login");
  const profile = normalizeProfile(item.profile);
  if (
    !accountId ||
    !instanceId ||
    !organizationId ||
    !organizationOrigin ||
    !projectId ||
    !userUuid ||
    !login ||
    profile == null
  ) {
    return null;
  }
  return {
    accountId,
    instanceId,
    organizationId,
    organizationOrigin,
    projectId,
    projectName,
    userUuid,
    login,
    loginId: stringField(item, "loginId"),
    profile,
  };
}

function normalizeStoredAccounts(
  value: unknown,
): Pick<StoredWorkspaceAuthState, "sessions" | "reauthRequiredAccounts"> {
  const sessions: WorkspaceAuthSession[] = [];
  const reauthRequiredAccounts: WorkspaceReauthRequiredAccount[] = [];
  const accountedIds = new Set<string>();
  if (Array.isArray(value)) {
    for (const item of value) {
      if (!isRecord(item)) continue;
      const account = normalizeStoredAccount(item);
      if (account == null || accountedIds.has(account.accountId)) continue;
      if (item.reauthRequired === true) {
        reauthRequiredAccounts.push(account);
        accountedIds.add(account.accountId);
        continue;
      }
      const accessToken = stringField(item, "accessToken");
      if (accessToken == null) continue;
      const runtimeGeneration = numberField(item, "runtimeGeneration") ?? 0;
      sessions.push({
        ...account,
        accessToken,
        refreshToken: stringField(item, "refreshToken"),
        expiresAtMs: numberField(item, "expiresAtMs"),
        authorizedAtMs: numberField(item, "authorizedAtMs"),
        runtimeGeneration,
        incarnationGeneration: numberField(item, "incarnationGeneration") ?? runtimeGeneration,
        screenGeneration: numberField(item, "screenGeneration") ?? runtimeGeneration,
      });
      accountedIds.add(account.accountId);
    }
  }
  return { sessions, reauthRequiredAccounts };
}

function parseStoredAccounts(raw: string | null) {
  try {
    return normalizeStoredAccounts(raw == null ? null : (JSON.parse(raw) as unknown));
  } catch {
    return normalizeStoredAccounts(null);
  }
}

function hasSavedAccount(
  state: Pick<StoredWorkspaceAuthState, "sessions" | "reauthRequiredAccounts">,
  accountId: string,
): boolean {
  return (
    state.sessions.some((session) => session.accountId === accountId) ||
    state.reauthRequiredAccounts.some((account) => account.accountId === accountId)
  );
}

function loadFromStorage(): StoredWorkspaceAuthState {
  const empty = { sessions: [], reauthRequiredAccounts: [], currentAccountId: null };
  if (typeof window === "undefined") return empty;
  try {
    const raw = window.localStorage.getItem(WORKSPACE_AUTH_STORAGE_KEY);
    const accounts = parseStoredAccounts(raw);
    const currentRaw = window.localStorage.getItem(WORKSPACE_AUTH_CURRENT_ACCOUNT_KEY);
    const currentAccountId =
      currentRaw != null && hasSavedAccount(accounts, currentRaw)
        ? currentRaw
        : (accounts.sessions[0]?.accountId ??
          accounts.reauthRequiredAccounts[0]?.accountId ??
          null);
    return { ...accounts, currentAccountId };
  } catch {
    return empty;
  }
}

type StoredWorkspaceAuthAccount =
  WorkspaceAuthSession | (WorkspaceReauthRequiredAccount & { reauthRequired: true });

interface WorkspaceAuthStorageChange {
  accountId: string;
  before?: WorkspaceAuthSession | WorkspaceReauthRequiredAccount;
  after?: StoredWorkspaceAuthAccount;
}

function matchesStoredAccount(
  expected: WorkspaceAuthSession | WorkspaceReauthRequiredAccount,
  stored: StoredWorkspaceAuthAccount | undefined,
): boolean {
  if (stored == null || workspaceRuntimeOwnerKey(expected) !== workspaceRuntimeOwnerKey(stored)) {
    return false;
  }
  if ("accessToken" in expected) {
    return (
      "accessToken" in stored && workspaceAuthLoginId(expected) === workspaceAuthLoginId(stored)
    );
  }
  return "reauthRequired" in stored && expected.loginId === stored.loginId;
}

// Persist only the changed account to keep a stale tab from restoring an older login.
function persist(
  change: WorkspaceAuthStorageChange | "clear" | null,
  currentAccountId?: string | null,
): boolean {
  if (typeof window === "undefined") return true;
  try {
    const storage = window.localStorage;
    if (change === "clear") {
      storage.setItem(WORKSPACE_AUTH_STORAGE_KEY, "[]");
    } else if (change != null) {
      const raw = storage.getItem(WORKSPACE_AUTH_STORAGE_KEY);
      const { sessions, reauthRequiredAccounts } = parseStoredAccounts(raw);
      const accounts: StoredWorkspaceAuthAccount[] = [
        ...sessions,
        ...reauthRequiredAccounts.map((account) => ({ ...account, reauthRequired: true as const })),
      ];
      const index = accounts.findIndex((account) => account.accountId === change.accountId);
      if (change.before != null) {
        if (raw == null) return true; // Keep a memory-only session without restoring it on disk.
        if (!matchesStoredAccount(change.before, accounts[index])) return false;
      }
      if (index >= 0) {
        accounts.splice(index, 1, ...(change.after == null ? [] : [change.after]));
      } else if (change.after != null) {
        accounts.push(change.after);
      }
      storage.setItem(WORKSPACE_AUTH_STORAGE_KEY, JSON.stringify(accounts));
      if (
        change.after == null &&
        storage.getItem(WORKSPACE_AUTH_CURRENT_ACCOUNT_KEY) === change.accountId
      ) {
        storage.removeItem(WORKSPACE_AUTH_CURRENT_ACCOUNT_KEY);
      }
    }
    if (currentAccountId === null) storage.removeItem(WORKSPACE_AUTH_CURRENT_ACCOUNT_KEY);
    else if (currentAccountId !== undefined)
      storage.setItem(WORKSPACE_AUTH_CURRENT_ACCOUNT_KEY, currentAccountId);
  } catch {
    /* storage may be restricted */
  }
  return true;
}

function latestSessionGeneration(sessions: readonly WorkspaceAuthSession[]): number {
  return sessions.reduce(
    (latest, session) => Math.max(latest, session.runtimeGeneration, session.screenGeneration ?? 0),
    0,
  );
}

function nextRuntimeGeneration(state: WorkspaceAuthState): number {
  return (
    Math.max(
      state.runtimeGeneration,
      state.runtimeGenerationSequence,
      latestSessionGeneration(state.sessions),
    ) + 1
  );
}

// Credential refresh keeps the incarnation introduced by login stable.
export function workspaceAuthSessionIncarnation(session: WorkspaceAuthSession): number {
  return session.incarnationGeneration ?? session.runtimeGeneration;
}

// Old saved sessions resolve to the same ID in every tab until the next login.
export function workspaceAuthLoginId(session: WorkspaceAuthSession): string {
  return session.loginId ?? `legacy:${workspaceAuthSessionIncarnation(session)}`;
}

export function getStoredWorkspaceAuthLoginId(owner: WorkspaceRuntimeOwner): string | null {
  const ownerKey = workspaceRuntimeOwnerKey(owner);
  const session = loadFromStorage().sessions.find(
    (candidate) => workspaceRuntimeOwnerKey(candidate) === ownerKey,
  );
  return session == null ? null : workspaceAuthLoginId(session);
}

function createLoginId(): string {
  return crypto.getRandomValues(new Uint32Array(4)).join("-");
}

const selectedRuntimeContexts = new WeakMap<WorkspaceAuthSession, WorkspaceRuntimeContext>();
const initialState = loadFromStorage();

export const useWorkspaceAuthStore = create<WorkspaceAuthState>((set, get) => ({
  ...initialState,
  runtimeGeneration: selectCurrentWorkspaceRuntimeContext(initialState)?.runtimeGeneration ?? 0,
  runtimeGenerationSequence: latestSessionGeneration(initialState.sessions),
  sessionSelectionGeneration: 0,
  runtimeSuspended: false,

  setSession: (session) => {
    set((state) => {
      const runtimeGeneration = nextRuntimeGeneration(state);
      const existing = state.sessions.find((item) => item.accountId === session.accountId);
      const reauthRequired = state.reauthRequiredAccounts.find(
        (account) => account.accountId === session.accountId,
      );
      const nextSession: WorkspaceAuthSession = {
        ...session,
        instanceId: existing?.instanceId ?? reauthRequired?.instanceId ?? session.instanceId,
        projectName: session.projectName ?? existing?.projectName ?? reauthRequired?.projectName,
        runtimeGeneration,
        loginId: createLoginId(),
        incarnationGeneration: runtimeGeneration,
        screenGeneration: runtimeGeneration,
        authorizedAtMs: Date.now(),
      };
      const sessions =
        existing == null
          ? [...state.sessions, nextSession]
          : state.sessions.map((item) =>
              item.accountId === session.accountId ? nextSession : item,
            );
      const reauthRequiredAccounts =
        reauthRequired == null
          ? state.reauthRequiredAccounts
          : state.reauthRequiredAccounts.filter((item) => item !== reauthRequired);
      const currentAccountId = session.accountId;

      logStoreAction("workspaceAuth", "setSession", {
        accountId: session.accountId,
        organizationId: session.organizationId,
        projectId: session.projectId,
        userUuid: session.userUuid,
      });

      persist({ accountId: session.accountId, after: nextSession }, currentAccountId);
      return {
        sessions,
        reauthRequiredAccounts,
        currentAccountId,
        runtimeGeneration,
        runtimeGenerationSequence: runtimeGeneration,
        sessionSelectionGeneration: state.sessionSelectionGeneration + 1,
      };
    });
  },

  requireReauthorization: (accountId) => {
    set((state) => {
      const session = state.sessions.find((item) => item.accountId === accountId);
      if (session == null) return state;

      const account: WorkspaceReauthRequiredAccount = {
        accountId,
        instanceId: session.instanceId,
        organizationId: session.organizationId,
        organizationOrigin: session.organizationOrigin,
        projectId: session.projectId,
        projectName: session.projectName,
        userUuid: session.userUuid,
        login: session.login,
        loginId: workspaceAuthLoginId(session),
        profile: session.profile,
      };
      const sessions = state.sessions.filter((item) => item.accountId !== accountId);
      const reauthRequiredAccounts = [...state.reauthRequiredAccounts, account];
      const isSelected = state.currentAccountId === accountId;
      const runtimeGeneration = isSelected ? nextRuntimeGeneration(state) : state.runtimeGeneration;

      const saved = persist({
        accountId,
        before: session,
        after: { ...account, reauthRequired: true },
      });
      if (!saved) return state;
      return {
        sessions,
        reauthRequiredAccounts,
        runtimeGeneration,
        runtimeGenerationSequence: isSelected ? runtimeGeneration : state.runtimeGenerationSequence,
        sessionSelectionGeneration: state.sessionSelectionGeneration + (isSelected ? 1 : 0),
      };
    });
  },

  restoreReauthorizedSession: (account, session) => {
    let restored = false;
    set((state) => {
      if (!state.reauthRequiredAccounts.includes(account)) return state;

      const runtimeGeneration = nextRuntimeGeneration(state);
      const nextSession = {
        ...session,
        runtimeGeneration,
        loginId: createLoginId(),
        incarnationGeneration: runtimeGeneration,
        screenGeneration: runtimeGeneration,
        authorizedAtMs: Date.now(),
      };
      const sessions = [...state.sessions, nextSession];
      const reauthRequiredAccounts = state.reauthRequiredAccounts.filter(
        (item) => item !== account,
      );
      const isSelected = state.currentAccountId === account.accountId;
      if (!persist({ accountId: account.accountId, before: account, after: nextSession }))
        return state;
      restored = true;
      return {
        sessions,
        reauthRequiredAccounts,
        runtimeGeneration: isSelected ? runtimeGeneration : state.runtimeGeneration,
        runtimeGenerationSequence: runtimeGeneration,
        sessionSelectionGeneration: state.sessionSelectionGeneration + (isSelected ? 1 : 0),
      };
    });
    return restored;
  },

  setCurrentAccountId: (accountId) => {
    set((state) => {
      if (state.currentAccountId === accountId) return state;
      if (accountId != null && !hasSavedAccount(state, accountId)) {
        return state;
      }

      const runtimeGeneration = nextRuntimeGeneration(state);
      const sessions = state.sessions.map((session) =>
        session.accountId === accountId
          ? { ...session, screenGeneration: runtimeGeneration }
          : session,
      );

      logStoreAction("workspaceAuth", "setCurrentAccountId", { accountId });

      persist(null, accountId);
      return {
        currentAccountId: accountId,
        runtimeGeneration,
        runtimeGenerationSequence: runtimeGeneration,
        sessions,
        sessionSelectionGeneration: state.sessionSelectionGeneration + 1,
      };
    });
  },

  updateProfileForRuntime: (runtime, profile) => {
    let applied = false;
    set((state) => {
      if (
        profile.uuid !== runtime.userUuid ||
        !isWorkspaceRuntimeRequestContextCurrent(runtime, () =>
          selectCurrentWorkspaceRuntimeContext(state),
        )
      ) {
        return state;
      }
      const session = state.sessions.find((item) => item.accountId === runtime.accountId);
      if (session == null) return state;
      const nextSession = {
        ...session,
        profile,
        login: session.login === session.profile.username ? profile.username : session.login,
      };
      if (!persist({ accountId: runtime.accountId, before: session, after: nextSession }))
        return state;
      applied = true;
      // Identity edits do not replace tokens or restart the messenger runtime.
      return { sessions: state.sessions.map((item) => (item === session ? nextSession : item)) };
    });
    return applied;
  },

  updateTokens: (accountId, tokens) => {
    let applied = false;
    set((state) => {
      const session = state.sessions.find((item) => item.accountId === accountId);
      if (session == null) return state;

      const credentialGeneration = nextRuntimeGeneration(state);
      const active = state.currentAccountId === accountId;
      const nextSession = {
        ...session,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken ?? session.refreshToken,
        expiresAtMs: tokens.expiresAtMs ?? session.expiresAtMs,
        runtimeGeneration: credentialGeneration,
        incarnationGeneration: workspaceAuthSessionIncarnation(session),
        screenGeneration: active
          ? credentialGeneration
          : (session.screenGeneration ?? session.runtimeGeneration),
      };
      if (!persist({ accountId, before: session, after: nextSession })) return state;

      logStoreAction("workspaceAuth", "updateTokens", { accountId });

      applied = true;
      return {
        sessions: state.sessions.map((item) => (item === session ? nextSession : item)),
        runtimeGeneration: active ? credentialGeneration : state.runtimeGeneration,
        runtimeGenerationSequence: credentialGeneration,
      };
    });
    return applied;
  },

  removeSession: (accountId) => {
    set((state) => {
      const account =
        state.sessions.find((item) => item.accountId === accountId) ??
        state.reauthRequiredAccounts.find((item) => item.accountId === accountId);
      if (account == null) return state;

      const authorized = state.sessions.filter((session) => session.accountId !== accountId);
      const reauthRequiredAccounts = state.reauthRequiredAccounts.filter(
        (account) => account.accountId !== accountId,
      );
      const removedSelected = state.currentAccountId === accountId;
      const currentAccountId = removedSelected
        ? (authorized[0]?.accountId ?? reauthRequiredAccounts[0]?.accountId ?? null)
        : state.currentAccountId;
      const runtimeGeneration = removedSelected
        ? nextRuntimeGeneration(state)
        : state.runtimeGeneration;
      const sessions = removedSelected
        ? authorized.map((session) =>
            session.accountId === currentAccountId
              ? { ...session, screenGeneration: runtimeGeneration }
              : session,
          )
        : authorized;

      logStoreAction("workspaceAuth", "removeSession", { accountId });

      persist({ accountId, before: account });
      return {
        sessions,
        reauthRequiredAccounts,
        currentAccountId,
        runtimeGeneration,
        runtimeGenerationSequence: removedSelected
          ? runtimeGeneration
          : state.runtimeGenerationSequence,
        sessionSelectionGeneration: state.sessionSelectionGeneration + (removedSelected ? 1 : 0),
      };
    });
  },

  clear: () => {
    set((state) => {
      if (
        state.sessions.length === 0 &&
        state.reauthRequiredAccounts.length === 0 &&
        state.currentAccountId == null
      )
        return state;
      const runtimeGeneration = nextRuntimeGeneration(state);
      logStoreAction("workspaceAuth", "clear", {});
      const empty = { sessions: [], reauthRequiredAccounts: [], currentAccountId: null };
      persist("clear", null);
      return {
        ...empty,
        runtimeGeneration,
        runtimeGenerationSequence: runtimeGeneration,
        sessionSelectionGeneration: state.sessionSelectionGeneration + 1,
      };
    });
  },

  getCurrentSession: () => {
    const { currentAccountId, sessions } = get();
    return sessions.find((session) => session.accountId === currentAccountId) ?? null;
  },

  getCurrentRuntimeContext: () => {
    return selectCurrentWorkspaceRuntimeContext(get());
  },

  getRuntimeContextForOwner: (owner) => {
    const state = get();
    if (state.runtimeSuspended) return null;
    const key = workspaceRuntimeOwnerKey(owner);
    return state.sessions.find((session) => workspaceRuntimeOwnerKey(session) === key) ?? null;
  },
}));

configureLocalStore({
  resolve(ownerKey) {
    const state = useWorkspaceAuthStore.getState();
    if (state.runtimeSuspended) return null;
    const owner =
      ownerKey == null
        ? selectCurrentWorkspaceRuntimeContext(state)
        : state.sessions.find((session) => workspaceRuntimeOwnerKey(session) === ownerKey);
    if (!owner) return null;
    return { ownerKey: workspaceRuntimeOwnerKey(owner), legacyInstanceId: owner.instanceId };
  },
  subscribe: (listener) => useWorkspaceAuthStore.subscribe(listener),
});

// Revoke all request contexts without persisting any change to the IAM sessions.
export function suspendWorkspaceRuntimeForColdStart(): void {
  useWorkspaceAuthStore.setState({ runtimeSuspended: true });
}

export function selectCurrentWorkspaceRuntimeContext(
  state: Pick<WorkspaceAuthState, "sessions" | "currentAccountId"> &
    Partial<Pick<WorkspaceAuthState, "runtimeSuspended">>,
): WorkspaceRuntimeContext | null {
  if (state.runtimeSuspended) return null;
  const session = state.sessions.find((item) => item.accountId === state.currentAccountId) ?? null;
  if (session == null) return null;
  const cached = selectedRuntimeContexts.get(session);
  if (cached != null) return cached;
  const context = {
    accountId: session.accountId,
    instanceId: session.instanceId,
    organizationId: session.organizationId,
    organizationOrigin: session.organizationOrigin,
    projectId: session.projectId,
    userUuid: session.userUuid,
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
    runtimeGeneration: session.screenGeneration ?? session.runtimeGeneration,
    ownerRuntimeGeneration: session.runtimeGeneration,
  };
  // Background changes keep the same selected request context and its subscriptions.
  selectedRuntimeContexts.set(session, context);
  return context;
}

// Accept either a live credential context or the current screen's request, then bind it to its owner.
export function resolveWorkspaceOwnerRuntimeForRequest(
  request: WorkspaceRuntimeContext,
): WorkspaceAuthSession | null {
  const auth = useWorkspaceAuthStore.getState();
  const owner = auth.getRuntimeContextForOwner(request);
  if (owner == null) return null;
  if (request.ownerRuntimeGeneration == null) {
    return owner.runtimeGeneration === request.runtimeGeneration ? owner : null;
  }
  return owner.runtimeGeneration === request.ownerRuntimeGeneration &&
    isWorkspaceRuntimeRequestContextCurrent(request, auth.getCurrentRuntimeContext)
    ? owner
    : null;
}
