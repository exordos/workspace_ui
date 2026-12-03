import { afterEach, describe, expect, it, vi } from "vitest";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { downloadWorkspaceFile } from "~/shared/api/messenger-files.api";
import { workspaceGetJsonResult } from "~/shared/api/workspace-client";
import { DEFAULT_IAM_TOKEN_URL, decodeWorkspaceIamClaims } from "~/shared/api/workspace-iam-auth";
import { captureMailRequestContext } from "./mail-request-context.lib";

const origin = "https://workspace.example.com";
const projectId = "22222222-2222-4222-8222-222222222222";
const userUuid = "11111111-1111-4111-8111-111111111111";

function projectToken(signature: string): string {
  return `header.${btoa(JSON.stringify({ user_uuid: userUuid, project_id: projectId })).replace(/=+$/, "")}.${signature}`;
}

const oldToken = projectToken("old");
const freshToken = projectToken("fresh");

function startSession(accessToken = oldToken): void {
  useWorkspaceAuthStore.getState().setSession({
    accountId: "workspace-account",
    instanceId: "workspace-instance",
    organizationId: "workspace.example.com",
    organizationOrigin: origin,
    projectId,
    userUuid,
    login: "user@example.com",
    profile: { uuid: userUuid, username: "user", firstName: null, lastName: null, email: null },
    accessToken,
    refreshToken: "fixture-refresh-token",
    expiresAtMs: Date.now() + 3_600_000,
  });
}

function capture(signal?: AbortSignal) {
  const request = captureMailRequestContext(
    useWorkspaceAuthStore.getState().getCurrentRuntimeContext,
    signal,
  );
  if (request == null) throw new Error("Expected a current Mail request");
  return request;
}

describe("Mail request context", () => {
  afterEach(() => {
    useWorkspaceAuthStore.getState().clear();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each([true, false])("selects both API bases and keeps IAM project (dev: %s)", async (dev) => {
    vi.stubEnv("DEV", dev);
    startSession();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json([]))
      .mockResolvedValueOnce(Response.json([]))
      .mockResolvedValueOnce(new Response("attachment"));
    vi.stubGlobal("fetch", fetchImpl);

    const { workspaceOptions, messengerOptions } = capture();
    await workspaceGetJsonResult("/external_accounts/", workspaceOptions, {
      provider: "imap_smtp",
    });
    await workspaceGetJsonResult("/mail/messages/", workspaceOptions);
    await downloadWorkspaceFile(messengerOptions, "file");

    const base = `${dev ? "" : origin}/api/workspace/v1`;
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      `${base}/external_accounts/?provider=imap_smtp`,
      `${base}/mail/messages/`,
      `${base}/messenger/files/file/actions/download`,
    ]);
    for (const [, init] of fetchImpl.mock.calls) {
      const headers = new Headers(init?.headers);
      const token = headers.get("Authorization")?.replace(/^Bearer /, "");
      expect(decodeWorkspaceIamClaims(token ?? "")?.projectId).toBe(projectId);
      expect(headers.get("X-Workspace-Dev-Target-Origin")).toBe(dev ? origin : null);
    }
  });

  it("retries a 401 with the refreshed token and fences the older publication", async () => {
    startSession();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({}, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ access_token: freshToken, expires_in: 3600 }))
      .mockResolvedValueOnce(Response.json([]));
    vi.stubGlobal("fetch", fetchImpl);
    const request = capture();

    await expect(
      workspaceGetJsonResult("/mail/messages/", request.workspaceOptions),
    ).resolves.toMatchObject({ data: [] });

    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(fetchImpl.mock.calls[1]?.[0]).toBe(`${origin}${DEFAULT_IAM_TOKEN_URL}`);
    expect(new Headers(fetchImpl.mock.calls[0]?.[1]?.headers).get("Authorization")).toBe(
      `Bearer ${oldToken}`,
    );
    expect(new Headers(fetchImpl.mock.calls[2]?.[1]?.headers).get("Authorization")).toBe(
      `Bearer ${freshToken}`,
    );
    expect(request.isInvalidated()).toBe(true);
    expect(capture().isInvalidated()).toBe(false);
    expect(capture().loginId).toBe(request.loginId);
  });

  it("passes cancellation to fetch and invalidates the request", async () => {
    startSession();
    const controller = new AbortController();
    const fetchImpl = vi.fn<typeof fetch>((_url, init) => {
      controller.abort();
      if (init?.signal?.aborted === true) {
        return Promise.reject(new DOMException("The operation was aborted", "AbortError"));
      }
      return Promise.resolve(Response.json([]));
    });
    vi.stubGlobal("fetch", fetchImpl);
    const request = capture(controller.signal);

    await expect(
      workspaceGetJsonResult("/mail/messages/", request.workspaceOptions),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(request.isInvalidated()).toBe(true);
  });

  it("discards a delayed 401 after another login of the same owner", async () => {
    startSession();
    const fetchImpl = vi.fn<typeof fetch>(() => {
      startSession(freshToken);
      return Promise.resolve(Response.json({}, { status: 401 }));
    });
    vi.stubGlobal("fetch", fetchImpl);
    const request = capture();
    const loginId = request.loginId;

    await expect(
      workspaceGetJsonResult("/mail/messages/", request.workspaceOptions),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(request.isInvalidated()).toBe(true);
    expect(request.loginId).toBe(loginId);
    expect(capture().loginId).not.toBe(loginId);
  });
});
