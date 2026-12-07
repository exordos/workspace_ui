import { afterEach, describe, expect, it, vi } from "vitest";
import {
  useWorkspaceAuthStore,
  workspaceAuthLoginId,
  type WorkspaceAuthSession,
} from "~/entities/workspace-auth/workspace-auth.model";
import { workspaceGetJsonResult } from "~/shared/api/workspace-client";
import { DEFAULT_IAM_TOKEN_URL, decodeWorkspaceIamClaims } from "~/shared/api/workspace-iam-auth";
import { captureCalendarRequestContext } from "./calendar-request-context.lib";

const origin = "https://workspace.example.com";
const organizationId = "workspace.example.com";
const projectId = "22222222-2222-4222-8222-222222222222";
const userUuid = "11111111-1111-4111-8111-111111111111";
const calendarsPath = "/calendar/calendars/";

function projectToken(signature: string): string {
  return `header.${btoa(JSON.stringify({ user_uuid: userUuid, project_id: projectId })).replace(/=+$/, "")}.${signature}`;
}

const oldToken = projectToken("old");
const refreshedToken = projectToken("refreshed");

function signIn(overrides: Partial<WorkspaceAuthSession> = {}): WorkspaceAuthSession {
  const auth = useWorkspaceAuthStore.getState();
  auth.setSession({
    accountId: "account-a",
    instanceId: "instance-a",
    organizationId,
    organizationOrigin: origin,
    projectId,
    userUuid,
    login: "user@example.com",
    profile: { uuid: userUuid, username: "user", firstName: null, lastName: null, email: null },
    accessToken: oldToken,
    refreshToken: "fixture-refresh-token",
    expiresAtMs: Date.now() + 3_600_000,
    ...overrides,
  });
  const session = auth.getCurrentSession();
  if (session == null) throw new Error("Expected a Workspace session");
  return session;
}

function capture(owner: WorkspaceAuthSession, signal?: AbortSignal) {
  const request = captureCalendarRequestContext({
    owner,
    loginId: workspaceAuthLoginId(owner),
    routeOrganizationId: owner.organizationId,
    signal,
  });
  if (request == null) throw new Error("Expected a current Calendar request");
  return request;
}

function authorization(init: RequestInit | undefined): string | null {
  return new Headers(init?.headers).get("Authorization");
}

describe("Calendar request context", () => {
  afterEach(() => {
    useWorkspaceAuthStore.getState().clear();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("uses the Workspace API and selected IAM project", async () => {
    vi.stubEnv("DEV", false);
    const owner = signIn();
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json([]));
    vi.stubGlobal("fetch", fetchImpl);

    const request = capture(owner);
    await expect(workspaceGetJsonResult(calendarsPath, request.options)).resolves.toMatchObject({
      data: [],
    });

    expect(fetchImpl.mock.calls[0]?.[0]).toBe(`${origin}/api/workspace/v1${calendarsPath}`);
    const token = authorization(fetchImpl.mock.calls[0]?.[1])?.replace(/^Bearer /, "");
    expect(decodeWorkspaceIamClaims(token ?? "")?.projectId).toBe(projectId);
    expect(request.options.projectId).toBe(projectId);
    expect(request.isInvalidated()).toBe(false);
  });

  it("rejects a mismatched route, owner, or login before acquiring options", () => {
    const owner = signIn();
    const loginId = workspaceAuthLoginId(owner);
    expect(
      captureCalendarRequestContext({ owner, loginId, routeOrganizationId: "elsewhere" }),
    ).toBe(null);
    expect(
      captureCalendarRequestContext({ owner: { ...owner, projectId: "other-project" }, loginId }),
    ).toBeNull();
    expect(captureCalendarRequestContext({ owner, loginId: "old-login" })).toBeNull();
    useWorkspaceAuthStore.getState().removeSession(owner.accountId);
    expect(captureCalendarRequestContext({ owner, loginId })).toBeNull();
  });

  it("retries authorization in the same login and fences the old response generation", async () => {
    const owner = signIn();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({}, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ access_token: refreshedToken, expires_in: 3600 }))
      .mockResolvedValueOnce(Response.json([]));
    vi.stubGlobal("fetch", fetchImpl);
    const request = capture(owner);

    await expect(workspaceGetJsonResult(calendarsPath, request.options)).resolves.toMatchObject({
      data: [],
    });

    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(authorization(fetchImpl.mock.calls[0]?.[1])).toBe(`Bearer ${oldToken}`);
    expect(fetchImpl.mock.calls[1]?.[0]).toBe(`${origin}${DEFAULT_IAM_TOKEN_URL}`);
    expect(authorization(fetchImpl.mock.calls[2]?.[1])).toBe(`Bearer ${refreshedToken}`);
    expect(request.isSelectionCurrent()).toBe(true);
    expect(request.isInvalidated()).toBe(true);
    expect(capture(owner).isInvalidated()).toBe(false);
  });

  it("rejects an in-flight retry after logout and re-login with the same owner", async () => {
    const owner = signIn();
    const refresh = Promise.withResolvers<Response>();
    const refreshStarted = Promise.withResolvers<void>();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({}, { status: 401 }))
      .mockImplementationOnce(() => {
        refreshStarted.resolve();
        return refresh.promise;
      });
    vi.stubGlobal("fetch", fetchImpl);
    const request = capture(owner);
    const result = workspaceGetJsonResult(calendarsPath, request.options);
    const rejected = expect(result).rejects.toMatchObject({ name: "AbortError" });

    await refreshStarted.promise;
    useWorkspaceAuthStore.getState().removeSession(owner.accountId);
    const newSession = signIn({ accessToken: projectToken("relogin") });
    refresh.resolve(Response.json({ access_token: refreshedToken, expires_in: 3600 }));
    await rejected;

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(useWorkspaceAuthStore.getState().getCurrentSession()?.accessToken).toBe(
      newSession.accessToken,
    );
    expect(request.isSelectionCurrent()).toBe(false);
    expect(request.isInvalidated()).toBe(true);
  });

  it("blocks the authorization retry after A → B → A within A's login", async () => {
    const owner = signIn();
    const fetchImpl = vi.fn<typeof fetch>().mockImplementationOnce(() => {
      signIn({ accountId: "account-b", instanceId: "instance-b" });
      useWorkspaceAuthStore.getState().setCurrentAccountId(owner.accountId);
      return Promise.resolve(Response.json({}, { status: 401 }));
    });
    vi.stubGlobal("fetch", fetchImpl);
    const request = capture(owner);

    await expect(workspaceGetJsonResult(calendarsPath, request.options)).rejects.toMatchObject({
      name: "AbortError",
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(request.isSelectionCurrent()).toBe(false);
    expect(request.isInvalidated()).toBe(true);
    expect(capture(owner).isInvalidated()).toBe(false);
  });

  it("blocks transport fallback after the selected account changes", async () => {
    const owner = signIn();
    const fetchImpl = vi.fn<typeof fetch>().mockImplementationOnce(() => {
      signIn({ accountId: "account-b", instanceId: "instance-b" });
      return Promise.resolve(Response.json({}, { status: 404 }));
    });
    vi.stubGlobal("fetch", fetchImpl);
    const request = capture(owner);

    await expect(workspaceGetJsonResult(calendarsPath, request.options)).rejects.toMatchObject({
      name: "AbortError",
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("propagates cancellation and invalidates a successful response that arrived late", async () => {
    const owner = signIn();
    const controller = new AbortController();
    const fetchImpl = vi.fn<typeof fetch>().mockImplementationOnce(() => {
      controller.abort();
      return Promise.resolve(Response.json([]));
    });
    vi.stubGlobal("fetch", fetchImpl);
    const request = capture(owner, controller.signal);

    await expect(workspaceGetJsonResult(calendarsPath, request.options)).resolves.toMatchObject({
      data: [],
    });

    expect(fetchImpl.mock.calls[0]?.[1]?.signal).toBe(controller.signal);
    expect(request.isInvalidated()).toBe(true);
    expect(
      captureCalendarRequestContext({
        owner,
        loginId: workspaceAuthLoginId(owner),
        signal: controller.signal,
      }),
    ).toBeNull();
  });
});
