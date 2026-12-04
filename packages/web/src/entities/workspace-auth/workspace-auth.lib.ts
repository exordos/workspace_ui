import {
  isWorkspaceRuntimeRequestContextCurrent,
  workspaceRuntimeOwnerKey,
} from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceRuntimeContext } from "~/platform/sessions/workspace-runtime.types";
import { getServerSettings } from "~/shared/api/messenger-client";
import type { WorkspaceMessengerServerSettingsDto } from "~/shared/api/messenger.types";
import type { WorkspaceClientOptions } from "~/shared/api/workspace-client";
import {
  DEFAULT_IAM_TOKEN_URL,
  decodeWorkspaceIamClaims,
  refreshWorkspaceIamToken,
  requestWorkspaceIamLoginPasswordToken,
  workspaceIamProjectScope,
  WorkspaceIamAuthError,
} from "~/shared/api/workspace-iam-auth";
import { getWorkspaceIamIntrospection } from "~/shared/api/workspace-iam-introspection.api";
import {
  getWorkspaceIamProjects,
  type WorkspaceIamProject,
} from "~/shared/api/workspace-iam-projects.api";
import { getWorkspaceMessengerAuthProfile } from "~/shared/api/workspace-messenger-profile.api";
import { env } from "~/shared/lib/env";
import { guard } from "~/shared/lib/guards";
import { createLogger } from "~/shared/lib/logger";
import { buildOrgRouteIdFromOrigin } from "~/shared/lib/org-route";
import { workspaceOrgOriginFromLoginServerUrlInput } from "~/shared/lib/workspace-org-origin.lib";
import { buildWorkspaceSessionRequestOptions } from "./workspace-auth-request-options.lib";
import {
  useWorkspaceAuthStore,
  workspaceAuthLoginId,
  workspaceAuthSessionIncarnation,
} from "./workspace-auth.model";
import { recordSuccessfulWorkspaceOrganization } from "./workspace-organization-history.lib";
import type { WorkspaceRequestOptionsOverrides } from "./workspace-auth-request-options.lib";
import type {
  WorkspaceAuthProfile,
  WorkspaceAuthSession,
  WorkspaceReauthRequiredAccount,
} from "./workspace-auth.model";

const TOKEN_REFRESH_SKEW_MS = 60_000;
const TERMINAL_REFRESH_FAILURE_WINDOW_MS = 60_000;
const TERMINAL_REFRESH_FAILURE_THRESHOLD = 3;
const authLogger = createLogger("auth:workspace");
interface PendingWorkspaceSessionRefresh {
  session: WorkspaceAuthSession;
  controller: AbortController;
  promise: Promise<WorkspaceAuthSession>;
}
const pendingWorkspaceSessionRefreshes = new Map<string, PendingWorkspaceSessionRefresh>();
const pendingWorkspaceReauthorizations = new Map<string, object>();
const terminalRefreshFailureAttemptsByAccountId = new Map<
  string,
  { count: number; firstFailureAtMs: number }
>();
let instanceIdFallbackCounter = 0;

type WorkspaceSessionRemovalReason = "explicit-logout" | "owner-mismatch";

// App supplies cleanup for resources owned outside auth and receives the removal's write guard.
type WorkspaceSessionCleanup = (
  ownerKey: string,
  isWriteCurrent: () => boolean,
  loginId: string | undefined,
) => Promise<void>;

let applicationSessionCleanup: { cleanup: WorkspaceSessionCleanup } | undefined;

// Install the application cleanup, with a disposer that only removes its own registration.
export function registerWorkspaceSessionCleanup(cleanup: WorkspaceSessionCleanup): () => void {
  const registration = { cleanup };
  applicationSessionCleanup = registration;
  return () => {
    if (applicationSessionCleanup === registration) applicationSessionCleanup = undefined;
  };
}

interface WorkspaceRefreshRecoveryDecision {
  requireReauthorization: boolean;
  terminalAttemptCount?: number;
  terminalAttemptThreshold?: number;
  terminalAttemptWindowMs?: number;
}

export interface LoginWorkspaceWithPasswordParams {
  organizationUrl: string;
  login: string;
  password: string;
  projectId?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

export interface LoginWorkspaceWithPasswordResult {
  session: WorkspaceAuthSession;
  serverSettings: WorkspaceMessengerServerSettingsDto;
}

export interface WorkspaceAuthProject {
  id: string;
  name: string;
  description?: string;
  organizationName?: string;
}

export interface PrepareWorkspaceProjectLoginParams {
  organizationUrl: string;
  login: string;
  password: string;
  otpCode?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

export interface PreparedWorkspaceProjectLogin {
  readonly organizationUrl: string;
  readonly organizationOrigin: string;
  readonly login: string;
  readonly userUuid: string;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly projects: readonly WorkspaceAuthProject[];
}

export interface CompleteWorkspaceProjectLoginParams {
  preparedLogin: PreparedWorkspaceProjectLogin;
  projectId: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

export interface ReauthorizeWorkspaceAccountParams {
  accountId: string;
  login: string;
  password: string;
  otpCode?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

export class WorkspaceAuthFlowError extends Error {
  readonly code:
    | "missing-project"
    | "missing-refresh-token"
    | "missing-claims"
    | "project-mismatch"
    | "project-login-failed"
    | "profile-load-failed"
    | "owner-mismatch"
    | "refresh-unavailable";

  constructor(code: WorkspaceAuthFlowError["code"], message: string) {
    super(message);
    this.name = "WorkspaceAuthFlowError";
    this.code = code;
  }
}

export type WorkspaceAuthRefreshFailure =
  | { reason: "transient-failed"; error: unknown }
  | { reason: "refresh-expired"; status?: number; error: unknown }
  | { reason: "owner-mismatch"; error: unknown }
  | { reason: "network-offline"; error: unknown }
  | { reason: "server-unavailable"; status?: number; error: unknown }
  | { reason: "unknown-transient"; error: unknown };

function joinOriginPath(origin: string, path: string): string {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  return `${cleanOrigin}${cleanPath}`;
}

function messengerBaseUrlForOrganizationOrigin(origin: string): string {
  return joinOriginPath(origin, "/api/workspace/v1/messenger");
}

function workspaceBaseUrlForOrganizationOrigin(origin: string): string {
  return joinOriginPath(origin, "/api/workspace/v1");
}

function iamTokenUrlForOrganizationOrigin(origin: string): string {
  return joinOriginPath(origin, DEFAULT_IAM_TOKEN_URL);
}

function expiresAtMsFromToken(expiresIn: number | undefined, expiresAtSeconds: number | undefined) {
  if (expiresAtSeconds != null && Number.isFinite(expiresAtSeconds)) {
    return Math.trunc(expiresAtSeconds * 1000);
  }
  if (expiresIn != null && Number.isFinite(expiresIn)) {
    return Date.now() + Math.trunc(expiresIn * 1000);
  }
  return undefined;
}

function profileFromWorkspaceUser(
  user: Awaited<ReturnType<typeof getWorkspaceMessengerAuthProfile>>,
  fallbackLogin: string,
): WorkspaceAuthProfile {
  const fullName = [user.first_name, user.last_name].filter(Boolean).join(" ").trim();
  const fallbackUsername = fallbackLogin.trim();
  return {
    uuid: user.uuid,
    username:
      user.username?.trim() || fullName || user.email?.trim() || fallbackUsername || user.uuid,
    firstName: user.first_name,
    lastName: user.last_name,
    email: user.email,
    ...(user.status != null ? { status: user.status } : {}),
  };
}

function fallbackProfileFromIdentity(userUuid: string, login: string): WorkspaceAuthProfile {
  const normalizedLogin = login.trim();
  const username = normalizedLogin.length > 0 ? normalizedLogin : userUuid;
  return {
    uuid: userUuid,
    username,
    firstName: null,
    lastName: null,
    email: normalizedLogin.includes("@") ? normalizedLogin : null,
  };
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function knownErrorText(value: unknown): string {
  if (typeof value === "string") return value.toLowerCase();
  if (!isRecord(value)) return "";
  const textFields = ["error", "error_description", "message", "detail", "code"];
  return textFields
    .map((field) => value[field])
    .filter((fieldValue): fieldValue is string => typeof fieldValue === "string")
    .join(" ")
    .toLowerCase();
}

function normalizeAuthErrorMarker(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function hasAuthErrorMarker(text: string, marker: string): boolean {
  const normalizedText = normalizeAuthErrorMarker(text);
  return `_${normalizedText}_`.includes(`_${marker}_`);
}

function knownErrorCodeTexts(value: unknown): string[] {
  if (!isRecord(value)) return [];
  const codeFields = ["error", "code", "error_code", "errorCode", "reason", "type"];
  return codeFields
    .map((field) => value[field])
    .filter((fieldValue): fieldValue is string => typeof fieldValue === "string");
}

function hasExplicitTerminalRefreshMarker(data: unknown): boolean {
  const text = knownErrorText(data);
  if (
    hasAuthErrorMarker(text, "invalid_grant") ||
    hasAuthErrorMarker(text, "invalid_token") ||
    hasAuthErrorMarker(text, "revoked")
  ) {
    return true;
  }

  const terminalCodes = new Set([
    "expired_token",
    "invalid_refresh_token",
    "refresh_token_expired",
    "refresh_token_invalid",
    "refresh_token_revoked",
    "revoked_token",
    "token_expired",
    "token_revoked",
  ]);
  return knownErrorCodeTexts(data).some((codeText) =>
    terminalCodes.has(normalizeAuthErrorMarker(codeText)),
  );
}

function isNavigatorOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

function isNetworkError(error: unknown): boolean {
  if (!(error instanceof TypeError)) return false;
  const message = error.message.toLowerCase();
  return message.includes("fetch") || message.includes("network") || message.includes("offline");
}

function isRefreshTokenAuthRejection(error: unknown): error is WorkspaceIamAuthError {
  if (!(error instanceof WorkspaceIamAuthError)) return false;
  if (error.status !== 400 && error.status !== 401 && error.status !== 403) return false;
  return hasExplicitTerminalRefreshMarker(error.data);
}

function isServerUnavailable(error: unknown): error is WorkspaceIamAuthError {
  return (
    error instanceof WorkspaceIamAuthError &&
    (error.status === 408 || error.status === 429 || error.status >= 500)
  );
}

function resetTerminalRefreshFailureAttempts(accountId: string): void {
  terminalRefreshFailureAttemptsByAccountId.delete(accountId);
}

function shouldReauthorizeAfterTerminalRefreshFailure(
  accountId: string,
  nowMs = Date.now(),
): WorkspaceRefreshRecoveryDecision {
  const current = terminalRefreshFailureAttemptsByAccountId.get(accountId);
  const isWithinWindow =
    current != null && nowMs - current.firstFailureAtMs <= TERMINAL_REFRESH_FAILURE_WINDOW_MS;
  const nextAttempt = {
    count: isWithinWindow ? current.count + 1 : 1,
    firstFailureAtMs: isWithinWindow ? current.firstFailureAtMs : nowMs,
  };

  if (nextAttempt.count >= TERMINAL_REFRESH_FAILURE_THRESHOLD) {
    resetTerminalRefreshFailureAttempts(accountId);
    return {
      requireReauthorization: true,
      terminalAttemptCount: nextAttempt.count,
      terminalAttemptThreshold: TERMINAL_REFRESH_FAILURE_THRESHOLD,
      terminalAttemptWindowMs: TERMINAL_REFRESH_FAILURE_WINDOW_MS,
    };
  }

  terminalRefreshFailureAttemptsByAccountId.set(accountId, nextAttempt);
  return {
    requireReauthorization: false,
    terminalAttemptCount: nextAttempt.count,
    terminalAttemptThreshold: TERMINAL_REFRESH_FAILURE_THRESHOLD,
    terminalAttemptWindowMs: TERMINAL_REFRESH_FAILURE_WINDOW_MS,
  };
}

function recoveryDecisionAfterRefreshFailure(
  accountId: string,
  failure: WorkspaceAuthRefreshFailure,
): WorkspaceRefreshRecoveryDecision {
  if (failure.reason === "refresh-expired") {
    return shouldReauthorizeAfterTerminalRefreshFailure(accountId);
  }
  resetTerminalRefreshFailureAttempts(accountId);
  return { requireReauthorization: false };
}

function abortSignalError(): Error {
  const error = new Error("Workspace auth refresh aborted");
  error.name = "AbortError";
  return error;
}

function assertWorkspaceLoginCurrent(
  signal: AbortSignal | undefined,
  initialSession: WorkspaceAuthSession | null,
  initialSelectionGeneration: number,
): void {
  const state = useWorkspaceAuthStore.getState();
  const currentSession = state.getCurrentSession();
  if (
    state.runtimeSuspended ||
    signal?.aborted === true ||
    state.sessionSelectionGeneration !== initialSelectionGeneration ||
    currentSession?.accountId !== initialSession?.accountId ||
    currentSession?.instanceId !== initialSession?.instanceId
  ) {
    throw new DOMException("Workspace login is no longer current", "AbortError");
  }
}

function promiseRejectionError(error: unknown): Error {
  if (error instanceof Error) return error;
  return new Error("Workspace auth refresh failed");
}

function raceWithAbortSignal<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (signal == null) return promise;
  if (signal.aborted) return Promise.reject(abortSignalError());

  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(abortSignalError());
    signal.addEventListener("abort", abort, { once: true });
    void promise
      .then(
        (value) => {
          signal.removeEventListener("abort", abort);
          resolve(value);
        },
        (error: unknown) => {
          signal.removeEventListener("abort", abort);
          reject(promiseRejectionError(error));
        },
      )
      .catch((error: unknown) => {
        signal.removeEventListener("abort", abort);
        reject(promiseRejectionError(error));
      });
  });
}

function findWorkspaceSession(accountId: string): WorkspaceAuthSession | undefined {
  return useWorkspaceAuthStore
    .getState()
    .sessions.find((session) => session.accountId === accountId);
}

function findWorkspaceReauthAccount(accountId: string): WorkspaceReauthRequiredAccount | undefined {
  return useWorkspaceAuthStore
    .getState()
    .reauthRequiredAccounts.find((account) => account.accountId === accountId);
}

// A credential request cannot write on behalf of a later login, even with the same owner key.
function isWorkspaceCredentialCurrent(session: WorkspaceAuthSession): boolean {
  const current = useWorkspaceAuthStore.getState().getRuntimeContextForOwner(session);
  return (
    current != null &&
    workspaceAuthSessionIncarnation(current) === workspaceAuthSessionIncarnation(session) &&
    isWorkspaceRuntimeRequestContextCurrent(session, () => current)
  );
}

useWorkspaceAuthStore.subscribe((state, previous) => {
  for (const refresh of pendingWorkspaceSessionRefreshes.values()) {
    if (!isWorkspaceCredentialCurrent(refresh.session)) refresh.controller.abort();
  }
  if (state.sessions === previous.sessions) return;
  for (const old of previous.sessions) {
    const current = state.getRuntimeContextForOwner(old);
    if (
      current == null ||
      workspaceAuthSessionIncarnation(current) !== workspaceAuthSessionIncarnation(old)
    )
      resetTerminalRefreshFailureAttempts(old.accountId);
  }
});

// Application cleanup failures do not undo the synchronous session removal.
async function cleanupWorkspaceApplicationSession(
  ownerKey: string,
  isWriteCurrent: () => boolean,
  loginId: string | undefined,
): Promise<void> {
  if (!isWriteCurrent()) return;
  try {
    await applicationSessionCleanup?.cleanup(ownerKey, isWriteCurrent, loginId);
  } catch (error) {
    authLogger.warn("Application cleanup failed during Workspace session removal", {
      errorName: error instanceof Error ? error.name : typeof error,
    });
  }
}

// Keep a removal's writes fenced even if the replacing login ends before the cleanup settles.
async function revokeAndCleanupWorkspaceSession(
  account: WorkspaceReauthRequiredAccount,
  session?: WorkspaceAuthSession,
): Promise<void> {
  const ownerKey = workspaceRuntimeOwnerKey(account);
  const incarnation = session == null ? undefined : workspaceAuthSessionIncarnation(session);
  const hasOwnerKey = (candidate: WorkspaceAuthSession) =>
    workspaceRuntimeOwnerKey(candidate) === ownerKey;
  let ownerReentered = false;
  const unsubscribe = useWorkspaceAuthStore.subscribe((state, previous) => {
    if (state.sessions === previous.sessions) return;
    ownerReentered ||= state.sessions.some(
      (candidate) =>
        hasOwnerKey(candidate) && workspaceAuthSessionIncarnation(candidate) !== incarnation,
    );
  });
  const isWriteCurrent = () =>
    !ownerReentered && !useWorkspaceAuthStore.getState().sessions.some(hasOwnerKey);
  try {
    useWorkspaceAuthStore.getState().removeSession(account.accountId);
    await cleanupWorkspaceApplicationSession(
      ownerKey,
      isWriteCurrent,
      session == null ? account.loginId : workspaceAuthLoginId(session),
    );
  } finally {
    unsubscribe();
  }
}

async function endWorkspaceSession(
  accountId: string,
  session = findWorkspaceSession(accountId),
  reason: WorkspaceSessionRemovalReason = "explicit-logout",
): Promise<void> {
  if (session != null && !isWorkspaceCredentialCurrent(session)) return;
  const account = session ?? findWorkspaceReauthAccount(accountId);
  if (account == null) return;
  authLogger.warn("Workspace session removal requested", {
    accountId,
    reason,
    sessionPresent: session != null,
    organizationId: account.organizationId,
    projectId: account.projectId,
    userUuid: account.userUuid,
  });
  resetTerminalRefreshFailureAttempts(accountId);
  await revokeAndCleanupWorkspaceSession(account, session);
  authLogger.warn("Workspace session removed", {
    accountId,
    reason,
    sessionPresentBeforeRemoval: session != null,
  });
}

async function loadWorkspaceProfileOrFallback(params: {
  accessToken: string;
  baseUrl: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  userUuid: string;
  login: string;
}): Promise<WorkspaceAuthProfile> {
  try {
    const profileDto = await getWorkspaceMessengerAuthProfile(
      {
        accessToken: params.accessToken,
        baseUrl: params.baseUrl,
        fetchImpl: params.fetchImpl,
        signal: params.signal,
      },
      params.userUuid,
    );
    if (profileDto.uuid !== params.userUuid) {
      throw new WorkspaceAuthFlowError(
        "profile-load-failed",
        "Workspace profile does not match token user",
      );
    }
    return profileFromWorkspaceUser(profileDto, params.login);
  } catch (error) {
    if (error instanceof WorkspaceAuthFlowError || isAbortError(error)) {
      throw error;
    }
    authLogger.warn("Workspace profile unavailable during login", {
      errorName: error instanceof Error ? error.name : typeof error,
    });
    return fallbackProfileFromIdentity(params.userUuid, params.login);
  }
}

function userUuidFromClaims(
  claims: ReturnType<typeof decodeWorkspaceIamClaims>,
): string | undefined {
  return claims?.userUuid ?? claims?.subject;
}

function workspaceProjectFromIamDto(value: WorkspaceIamProject): WorkspaceAuthProject {
  const description = value.description?.trim();
  const organizationName = value.organization?.name?.trim();
  return {
    id: value.uuid,
    name: value.name,
    ...(description != null && description.length > 0 ? { description } : {}),
    ...(organizationName != null && organizationName.length > 0 ? { organizationName } : {}),
  };
}

function resolveWorkspaceRefreshOwnerMismatch(
  session: WorkspaceAuthSession,
  claims: ReturnType<typeof decodeWorkspaceIamClaims>,
): string | null {
  const tokenUserUuid = userUuidFromClaims(claims);
  if (tokenUserUuid != null && tokenUserUuid !== session.userUuid) {
    return "user_uuid";
  }
  if (claims?.projectId != null && claims.projectId !== session.projectId) {
    return "project_id";
  }
  return null;
}

function generateInstanceId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  instanceIdFallbackCounter += 1;
  return `workspace-${Date.now().toString(36)}-${instanceIdFallbackCounter.toString(36)}`;
}

export function buildWorkspaceAccountId(input: {
  organizationId: string;
  projectId: string;
  userUuid: string;
}): string {
  return `${input.organizationId}:${input.projectId}:${input.userUuid}`;
}

export function getDefaultWorkspaceProjectId(): string {
  return env.DEFAULT_WORKSPACE_PROJECT_ID.trim();
}

export async function fetchWorkspaceServerSettingsForOrganization(
  organizationUrl: string,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {},
): Promise<WorkspaceMessengerServerSettingsDto> {
  const organizationOrigin = workspaceOrgOriginFromLoginServerUrlInput(organizationUrl);
  const safeOrigin = guard.nonEmpty(organizationOrigin, "workspaceAuth.organizationOrigin");
  return getServerSettings({
    baseUrl: messengerBaseUrlForOrganizationOrigin(safeOrigin),
    fetchImpl: options.fetchImpl,
    signal: options.signal,
  });
}

export function shouldRefreshWorkspaceSession(session: Pick<WorkspaceAuthSession, "expiresAtMs">) {
  return session.expiresAtMs != null && session.expiresAtMs - Date.now() <= TOKEN_REFRESH_SKEW_MS;
}

export function classifyWorkspaceAuthRefreshError(error: unknown): WorkspaceAuthRefreshFailure {
  if (error instanceof WorkspaceAuthFlowError && error.code === "owner-mismatch") {
    return { reason: "owner-mismatch", error };
  }
  if (isRefreshTokenAuthRejection(error)) {
    return { reason: "refresh-expired", status: error.status, error };
  }
  if (isNavigatorOffline() || isNetworkError(error)) {
    return { reason: "network-offline", error };
  }
  if (isServerUnavailable(error)) {
    return { reason: "server-unavailable", status: error.status, error };
  }
  if (isAbortError(error) || error instanceof WorkspaceIamAuthError) {
    return { reason: "transient-failed", error };
  }
  return { reason: "unknown-transient", error };
}

async function refreshWorkspaceAuthSessionOnce(
  session: WorkspaceAuthSession,
  signal: AbortSignal | undefined,
): Promise<WorkspaceAuthSession> {
  if (session.refreshToken == null || session.refreshToken.trim() === "") {
    throw new WorkspaceAuthFlowError("refresh-unavailable", "Workspace refresh token is missing");
  }

  const token = await refreshWorkspaceIamToken(
    { refreshToken: session.refreshToken },
    { tokenUrl: iamTokenUrlForOrganizationOrigin(session.organizationOrigin), signal },
  );
  if (signal?.aborted === true || !isWorkspaceCredentialCurrent(session)) {
    throw abortSignalError();
  }
  const claims = decodeWorkspaceIamClaims(token.accessToken);
  const ownerMismatchClaim = resolveWorkspaceRefreshOwnerMismatch(session, claims);
  if (ownerMismatchClaim != null) {
    authLogger.warn("Workspace refresh token owner claim mismatch", {
      accountId: session.accountId,
      organizationId: session.organizationId,
      projectId: session.projectId,
      userUuid: session.userUuid,
      claim: ownerMismatchClaim,
      tokenUserUuid: userUuidFromClaims(claims),
      tokenProjectId: claims?.projectId,
      hasClaims: claims != null,
    });
    throw new WorkspaceAuthFlowError(
      "owner-mismatch",
      "Workspace refresh token returned another owner",
    );
  }
  if (claims?.projectId == null) {
    authLogger.warn("Workspace refresh token returned incomplete local claims", {
      accountId: session.accountId,
      organizationId: session.organizationId,
      projectId: session.projectId,
      userUuid: session.userUuid,
      hasClaims: claims != null,
      hasUserUuid: userUuidFromClaims(claims) != null,
      hasProjectId: claims?.projectId != null,
    });
  }

  const updated = useWorkspaceAuthStore.getState().updateTokens(session.accountId, {
    accessToken: token.accessToken,
    refreshToken: token.refreshToken ?? session.refreshToken,
    expiresAtMs: expiresAtMsFromToken(token.expiresIn, claims?.expiresAtSeconds),
  });
  if (!updated) throw abortSignalError();

  const refreshedSession = useWorkspaceAuthStore.getState().getRuntimeContextForOwner(session);
  if (
    refreshedSession == null ||
    workspaceAuthSessionIncarnation(refreshedSession) !== workspaceAuthSessionIncarnation(session)
  )
    throw abortSignalError();
  return refreshedSession;
}

async function refreshWorkspaceAuthSessionForAccount(
  session: WorkspaceAuthSession,
  signal: AbortSignal,
): Promise<WorkspaceAuthSession> {
  try {
    const refreshedSession = await refreshWorkspaceAuthSessionOnce(session, signal);
    if (!isWorkspaceCredentialCurrent(refreshedSession)) throw abortSignalError();
    resetTerminalRefreshFailureAttempts(session.accountId);
    authLogger.info("Workspace auth refresh succeeded", {
      accountId: session.accountId,
      organizationId: session.organizationId,
      projectId: session.projectId,
      userUuid: session.userUuid,
      refreshTokenRotated: refreshedSession.refreshToken !== session.refreshToken,
      expiresAtMs: refreshedSession.expiresAtMs,
    });
    return refreshedSession;
  } catch (error) {
    if (signal.aborted || !isWorkspaceCredentialCurrent(session)) throw abortSignalError();
    const failure = classifyWorkspaceAuthRefreshError(error);
    const recovery = recoveryDecisionAfterRefreshFailure(session.accountId, failure);
    authLogger.warn("Workspace auth refresh failed", {
      accountId: session.accountId,
      organizationId: session.organizationId,
      projectId: session.projectId,
      userUuid: session.userUuid,
      reason: failure.reason,
      status: "status" in failure ? failure.status : undefined,
      errorName: error instanceof Error ? error.name : typeof error,
      errorMessage: error instanceof Error ? error.message : undefined,
      willRemoveSession: failure.reason === "owner-mismatch",
      willRequireReauthorization: recovery.requireReauthorization,
      terminalAttemptCount: recovery.terminalAttemptCount,
      terminalAttemptThreshold: recovery.terminalAttemptThreshold,
      terminalAttemptWindowMs: recovery.terminalAttemptWindowMs,
    });
    if (failure.reason === "owner-mismatch") {
      await endWorkspaceSession(session.accountId, session, "owner-mismatch");
    } else if (recovery.requireReauthorization) {
      useWorkspaceAuthStore.getState().requireReauthorization(session.accountId);
    }
    throw error;
  }
}

export function ensureFreshWorkspaceSession(
  accountId: string,
  options: { force?: boolean; signal?: AbortSignal } = {},
): Promise<WorkspaceAuthSession> {
  const session = findWorkspaceSession(accountId);
  if (session == null) {
    return Promise.reject(
      new WorkspaceAuthFlowError("refresh-unavailable", "Workspace session is missing"),
    );
  }
  if (!isWorkspaceCredentialCurrent(session) || options.signal?.aborted === true) {
    return Promise.reject(abortSignalError());
  }
  if (options.force !== true && !shouldRefreshWorkspaceSession(session)) {
    return Promise.resolve(session);
  }

  const refreshKey = `${workspaceRuntimeOwnerKey(session)}:${session.runtimeGeneration}`;
  const pending = pendingWorkspaceSessionRefreshes.get(refreshKey);
  if (pending != null && !pending.controller.signal.aborted) {
    return raceWithAbortSignal(pending.promise, options.signal);
  }

  const controller = new AbortController();
  const refreshPromise = refreshWorkspaceAuthSessionForAccount(session, controller.signal);
  pendingWorkspaceSessionRefreshes.set(refreshKey, {
    session,
    controller,
    promise: refreshPromise,
  });
  void refreshPromise
    .finally(() => {
      if (pendingWorkspaceSessionRefreshes.get(refreshKey)?.promise === refreshPromise) {
        pendingWorkspaceSessionRefreshes.delete(refreshKey);
      }
    })
    .catch(() => undefined);
  return raceWithAbortSignal(refreshPromise, options.signal);
}

// Build options for the common Workspace API with the captured runtime's auth session.
export function buildWorkspaceRequestOptions(
  runtimeContext: WorkspaceRuntimeContext,
  overrides?: WorkspaceRequestOptionsOverrides,
  signal?: AbortSignal,
): WorkspaceClientOptions {
  return buildWorkspaceSessionRequestOptions({
    runtimeContext,
    refreshSession: ensureFreshWorkspaceSession,
    apiPath: "/api/workspace/v1",
    overrides,
    signal,
  });
}

async function requestWorkspaceLoginCredentials({
  organizationUrl,
  login,
  password,
  otpCode,
  fetchImpl,
  signal,
}: PrepareWorkspaceProjectLoginParams): Promise<Omit<PreparedWorkspaceProjectLogin, "projects">> {
  const organizationOrigin = workspaceOrgOriginFromLoginServerUrlInput(organizationUrl);
  const safeOrigin = guard.nonEmpty(organizationOrigin, "workspaceAuth.organizationOrigin");
  const token = await requestWorkspaceIamLoginPasswordToken(
    { login: login.trim(), password, ...(otpCode == null ? {} : { otpCode }) },
    { tokenUrl: iamTokenUrlForOrganizationOrigin(safeOrigin), fetchImpl, signal },
  );
  const refreshToken = token.refreshToken?.trim();
  if (refreshToken == null || refreshToken.length === 0) {
    throw new WorkspaceAuthFlowError(
      "missing-refresh-token",
      "Workspace IAM login did not return a refresh token",
    );
  }

  const claims = decodeWorkspaceIamClaims(token.accessToken);
  const userUuid = userUuidFromClaims(claims);
  if (userUuid == null) {
    throw new WorkspaceAuthFlowError("missing-claims", "Workspace IAM token has no owner claims");
  }

  return {
    organizationUrl,
    organizationOrigin: safeOrigin,
    login: login.trim(),
    userUuid,
    accessToken: token.accessToken,
    refreshToken,
  };
}

async function loadWorkspaceLoginProjects(
  credentials: Omit<PreparedWorkspaceProjectLogin, "projects">,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal },
): Promise<WorkspaceAuthProject[]> {
  const projects = await getWorkspaceIamProjects({
    accessToken: credentials.accessToken,
    baseUrl: credentials.organizationOrigin,
    ...options,
  });
  return projects.map(workspaceProjectFromIamDto);
}

export async function prepareWorkspaceProjectLogin(
  params: PrepareWorkspaceProjectLoginParams,
): Promise<PreparedWorkspaceProjectLogin> {
  const credentials = await requestWorkspaceLoginCredentials(params);
  const projects = await loadWorkspaceLoginProjects(credentials, {
    fetchImpl: params.fetchImpl,
    signal: params.signal,
  });

  return { ...credentials, projects };
}

async function resolveWorkspaceProjectLogin({
  preparedLogin,
  projectId,
  fetchImpl,
  signal,
  requireVerifiedProject = false,
}: CompleteWorkspaceProjectLoginParams & { requireVerifiedProject?: boolean }): Promise<{
  session: Omit<WorkspaceAuthSession, "runtimeGeneration" | "instanceId">;
  serverSettings: WorkspaceMessengerServerSettingsDto;
}> {
  const trimmedProjectId = projectId.trim();
  const project = preparedLogin.projects.find((item) => item.id === trimmedProjectId);
  if (project == null) {
    throw new WorkspaceAuthFlowError(
      "missing-project",
      "Selected Workspace project is unavailable",
    );
  }

  const token = await refreshWorkspaceIamToken(
    {
      refreshToken: preparedLogin.refreshToken,
      scope: workspaceIamProjectScope(trimmedProjectId),
    },
    {
      tokenUrl: iamTokenUrlForOrganizationOrigin(preparedLogin.organizationOrigin),
      fetchImpl,
      signal,
    },
  );
  const claims = decodeWorkspaceIamClaims(token.accessToken);
  const userUuid = userUuidFromClaims(claims);
  if (userUuid == null) {
    throw new WorkspaceAuthFlowError("missing-claims", "Workspace IAM token has no owner claims");
  }
  if (userUuid !== preparedLogin.userUuid) {
    throw new WorkspaceAuthFlowError("owner-mismatch", "Workspace IAM token user mismatch");
  }
  let tokenProjectId = claims?.projectId;
  if (requireVerifiedProject && tokenProjectId == null) {
    // Core can omit the project claim from the bearer. Verify that same bearer before unlocking local data.
    const identity = await getWorkspaceIamIntrospection({
      accessToken: token.accessToken,
      baseUrl: preparedLogin.organizationOrigin,
      fetchImpl,
      signal,
    });
    if (identity.userInfo.uuid !== userUuid) {
      throw new WorkspaceAuthFlowError("owner-mismatch", "Workspace IAM token user mismatch");
    }
    tokenProjectId = identity.projectId ?? undefined;
  }
  if ((requireVerifiedProject || tokenProjectId != null) && tokenProjectId !== trimmedProjectId) {
    throw new WorkspaceAuthFlowError("project-mismatch", "Workspace IAM token project mismatch");
  }

  const workspaceBaseUrl = workspaceBaseUrlForOrganizationOrigin(preparedLogin.organizationOrigin);
  const [serverSettings, profile] = await Promise.all([
    fetchWorkspaceServerSettingsForOrganization(preparedLogin.organizationUrl, {
      fetchImpl,
      signal,
    }),
    loadWorkspaceProfileOrFallback({
      accessToken: token.accessToken,
      baseUrl: workspaceBaseUrl,
      fetchImpl,
      signal,
      userUuid,
      login: preparedLogin.login,
    }),
  ]);
  const organizationId = buildOrgRouteIdFromOrigin(preparedLogin.organizationOrigin);
  const accountId = buildWorkspaceAccountId({
    organizationId,
    projectId: trimmedProjectId,
    userUuid,
  });
  return {
    session: {
      accountId,
      organizationId,
      organizationOrigin: preparedLogin.organizationOrigin,
      projectId: trimmedProjectId,
      projectName: project.name,
      userUuid,
      login: preparedLogin.login,
      accessToken: token.accessToken,
      refreshToken: token.refreshToken ?? preparedLogin.refreshToken,
      expiresAtMs: expiresAtMsFromToken(token.expiresIn, claims?.expiresAtSeconds),
      profile,
    },
    serverSettings,
  };
}

export async function completeWorkspaceProjectLogin(
  params: CompleteWorkspaceProjectLoginParams,
): Promise<LoginWorkspaceWithPasswordResult> {
  const initialState = useWorkspaceAuthStore.getState();
  const initialSession = initialState.getCurrentSession();
  const initialSelectionGeneration = initialState.sessionSelectionGeneration;
  assertWorkspaceLoginCurrent(params.signal, initialSession, initialSelectionGeneration);
  const { session, serverSettings } = await resolveWorkspaceProjectLogin(params);
  assertWorkspaceLoginCurrent(params.signal, initialSession, initialSelectionGeneration);
  return storeWorkspaceLogin(session, serverSettings);
}

export async function reauthorizeWorkspaceAccount({
  accountId,
  login,
  password,
  otpCode,
  fetchImpl,
  signal,
}: ReauthorizeWorkspaceAccountParams): Promise<WorkspaceAuthSession> {
  const account = findWorkspaceReauthAccount(accountId);
  if (account == null || signal?.aborted || useWorkspaceAuthStore.getState().runtimeSuspended) {
    throw new DOMException("Workspace reauthorization is no longer current", "AbortError");
  }

  const attempt = {};
  pendingWorkspaceReauthorizations.set(accountId, attempt);
  const assertCurrent = () => {
    if (
      signal?.aborted ||
      pendingWorkspaceReauthorizations.get(accountId) !== attempt ||
      useWorkspaceAuthStore.getState().runtimeSuspended ||
      findWorkspaceReauthAccount(accountId) !== account
    ) {
      throw new DOMException("Workspace reauthorization is no longer current", "AbortError");
    }
  };

  try {
    const credentials = await requestWorkspaceLoginCredentials({
      organizationUrl: account.organizationOrigin,
      login,
      password,
      otpCode,
      fetchImpl,
      signal,
    });
    assertCurrent();

    if (
      credentials.userUuid !== account.userUuid ||
      credentials.organizationOrigin !== account.organizationOrigin
    ) {
      throw new WorkspaceAuthFlowError(
        "owner-mismatch",
        "Workspace reauthorization account mismatch",
      );
    }

    try {
      const projects = await loadWorkspaceLoginProjects(credentials, { fetchImpl, signal });
      assertCurrent();
      const { session } = await resolveWorkspaceProjectLogin({
        preparedLogin: { ...credentials, projects },
        projectId: account.projectId,
        fetchImpl,
        signal,
        requireVerifiedProject: true,
      });
      assertCurrent();

      if (session.accountId !== account.accountId) {
        throw new WorkspaceAuthFlowError(
          "owner-mismatch",
          "Workspace reauthorization account mismatch",
        );
      }
      const restored = useWorkspaceAuthStore
        .getState()
        .restoreReauthorizedSession(account, { ...session, instanceId: account.instanceId });
      const restoredSession = restored ? findWorkspaceSession(accountId) : undefined;
      if (restoredSession == null) {
        throw new DOMException("Workspace reauthorization is no longer current", "AbortError");
      }
      resetTerminalRefreshFailureAttempts(accountId);
      recordSuccessfulWorkspaceOrganization(account.organizationOrigin);
      return restoredSession;
    } catch (error) {
      // Only a rejection of the password grant can prompt the user for a code.
      if (error instanceof WorkspaceIamAuthError && error.status === 401) {
        throw new WorkspaceAuthFlowError("project-login-failed", "Workspace project login failed");
      }
      throw error;
    }
  } catch (error) {
    assertCurrent();
    throw error;
  } finally {
    if (pendingWorkspaceReauthorizations.get(accountId) === attempt) {
      pendingWorkspaceReauthorizations.delete(accountId);
    }
  }
}

function storeWorkspaceLogin(
  session: Omit<WorkspaceAuthSession, "runtimeGeneration" | "instanceId">,
  serverSettings: WorkspaceMessengerServerSettingsDto,
): LoginWorkspaceWithPasswordResult {
  const { accountId } = session;
  const store = useWorkspaceAuthStore.getState();
  const instanceId =
    findWorkspaceSession(accountId)?.instanceId ??
    findWorkspaceReauthAccount(accountId)?.instanceId ??
    generateInstanceId();
  resetTerminalRefreshFailureAttempts(accountId);
  store.setSession({ ...session, instanceId });
  recordSuccessfulWorkspaceOrganization(session.organizationOrigin);

  return {
    session: findWorkspaceSession(accountId) ?? { ...session, instanceId, runtimeGeneration: 0 },
    serverSettings,
  };
}

export async function loginWorkspaceWithPassword({
  organizationUrl,
  login,
  password,
  projectId = getDefaultWorkspaceProjectId(),
  fetchImpl,
  signal,
}: LoginWorkspaceWithPasswordParams): Promise<LoginWorkspaceWithPasswordResult> {
  const initialState = useWorkspaceAuthStore.getState();
  const initialSession = initialState.getCurrentSession();
  const initialSelectionGeneration = initialState.sessionSelectionGeneration;
  assertWorkspaceLoginCurrent(signal, initialSession, initialSelectionGeneration);
  const organizationOrigin = workspaceOrgOriginFromLoginServerUrlInput(organizationUrl);
  const trimmedProjectId = projectId.trim();
  if (trimmedProjectId.length === 0) {
    throw new WorkspaceAuthFlowError(
      "missing-project",
      "Default Workspace project id is not configured",
    );
  }
  const safeOrigin = guard.nonEmpty(organizationOrigin, "workspaceAuth.organizationOrigin");
  const workspaceBaseUrl = workspaceBaseUrlForOrganizationOrigin(safeOrigin);
  const tokenUrl = iamTokenUrlForOrganizationOrigin(safeOrigin);

  const serverSettings = await fetchWorkspaceServerSettingsForOrganization(organizationUrl, {
    fetchImpl,
    signal,
  });
  const token = await requestWorkspaceIamLoginPasswordToken(
    {
      login: login.trim(),
      password,
      projectId: trimmedProjectId,
    },
    { tokenUrl, fetchImpl, signal },
  );
  const claims = decodeWorkspaceIamClaims(token.accessToken);
  const userUuid = userUuidFromClaims(claims);
  const tokenProjectId = claims?.projectId;
  if (userUuid == null) {
    throw new WorkspaceAuthFlowError("missing-claims", "Workspace IAM token has no owner claims");
  }
  if (tokenProjectId != null && tokenProjectId !== trimmedProjectId) {
    throw new WorkspaceAuthFlowError("project-mismatch", "Workspace IAM token project mismatch");
  }

  const profile = await loadWorkspaceProfileOrFallback({
    accessToken: token.accessToken,
    baseUrl: workspaceBaseUrl,
    fetchImpl,
    signal,
    userUuid,
    login,
  });

  const organizationId = buildOrgRouteIdFromOrigin(safeOrigin);
  const accountId = buildWorkspaceAccountId({
    organizationId,
    projectId: trimmedProjectId,
    userUuid,
  });
  assertWorkspaceLoginCurrent(signal, initialSession, initialSelectionGeneration);
  return storeWorkspaceLogin(
    {
      accountId,
      organizationId,
      organizationOrigin: safeOrigin,
      projectId: trimmedProjectId,
      userUuid,
      login: login.trim(),
      accessToken: token.accessToken,
      refreshToken: token.refreshToken,
      expiresAtMs: expiresAtMsFromToken(token.expiresIn, claims?.expiresAtSeconds),
      profile,
    },
    serverSettings,
  );
}

export async function removeWorkspaceSession(accountId: string): Promise<void> {
  await endWorkspaceSession(accountId);
}
