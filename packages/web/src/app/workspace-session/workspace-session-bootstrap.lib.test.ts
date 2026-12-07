import { beforeEach, describe, expect, it, vi } from "vitest";
import { getCalendarRuntime } from "~/applications/calendar/runtime/calendar-runtime.lib";
import {
  invalidateMessengerSessionProtectedResources,
  markMessengerSessionBootstrapError,
  prepareMessengerSessionSnapshot,
  restoreMessengerSessionCatalog,
} from "~/applications/messenger/runtime/sync/messenger-session-snapshot.lib";
import { loadExternalAccounts } from "~/entities/external-account/external-account-loader.lib";
import type * as WorkspaceAuthModule from "~/entities/workspace-auth/workspace-auth.lib";
import { ensureFreshWorkspaceSession } from "~/entities/workspace-auth/workspace-auth.lib";
import {
  useWorkspaceAuthStore,
  workspaceAuthLoginId,
  type WorkspaceAuthSession,
} from "~/entities/workspace-auth/workspace-auth.model";
import {
  refreshWorkspaceSessionUsers,
  restoreWorkspaceSessionUsers,
} from "~/modules/users/users-runtime";
import type { WorkspaceRealtimeRuntimeContext } from "~/platform/realtime/workspace-realtime-runtime.lib";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceMessengerEpochDto } from "~/shared/api/messenger.types";
import { getEpoch } from "~/shared/api/workspace-client";
import { prepareWorkspaceSessionSnapshots } from "./workspace-session-bootstrap.lib";

vi.mock("~/applications/messenger/runtime/sync/messenger-session-snapshot.lib", () => ({
  invalidateMessengerSessionProtectedResources: vi.fn(),
  markMessengerSessionBootstrapError: vi.fn(),
  prepareMessengerSessionSnapshot: vi.fn(),
  restoreMessengerSessionCatalog: vi.fn(),
}));
vi.mock("~/entities/external-account/external-account-loader.lib", () => ({
  loadExternalAccounts: vi.fn(),
}));
vi.mock("~/modules/users/users-runtime", () => ({
  refreshWorkspaceSessionUsers: vi.fn(),
  restoreWorkspaceSessionUsers: vi.fn(),
}));
vi.mock("~/entities/workspace-auth/workspace-auth.lib", async (importOriginal) => ({
  ...(await importOriginal<typeof WorkspaceAuthModule>()),
  ensureFreshWorkspaceSession: vi.fn(),
}));
vi.mock("~/shared/api/workspace-client", () => ({ getEpoch: vi.fn() }));

function createSession(accountId: string): WorkspaceAuthSession {
  return {
    accountId,
    instanceId: `${accountId}-instance`,
    organizationId: `${accountId}-org`,
    organizationOrigin: `https://${accountId}.example.invalid`,
    projectId: `${accountId}-project`,
    userUuid: `${accountId}-user`,
    login: "tester",
    accessToken: "test-token",
    runtimeGeneration: 1,
    profile: {
      uuid: `${accountId}-user`,
      username: "tester",
      firstName: null,
      lastName: null,
      email: null,
    },
  };
}

function contextFor(
  session: WorkspaceAuthSession,
  surface: WorkspaceRealtimeRuntimeContext["surface"] = "active",
  signal?: AbortSignal,
): WorkspaceRealtimeRuntimeContext {
  return { owner: session, ownerKey: workspaceRuntimeOwnerKey(session), surface, signal };
}

function deferred<Value>() {
  let resolve!: (value: Value) => void;
  const promise = new Promise<Value>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const A = createSession("account-a");
const B = createSession("account-b");
const context = contextFor(A);
const stored = { epochGeneration: "old", epochVersion: 120 };
const epoch: WorkspaceMessengerEpochDto = {
  epoch_generation: "new",
  epoch_version: 130,
  current_epoch_version: 130,
  minimum_epoch_version: 80,
};
const newCursor = { epochGeneration: "new", epochVersion: 130 };
const mail = vi.hoisted(() => ({
  hasRealtimeBaseline: vi.fn(),
  prepareRealtimeSnapshot: vi.fn(),
}));
vi.mock("~/applications/mail/runtime/mail-runtime.lib", () => ({ getMailRuntime: () => mail }));
const expiry = {
  type: "EventsCursorExpiredError" as const,
  code: 410 as const,
  error: "epoch_pruned" as const,
  reason: "epoch_pruned",
  message: "Retained history starts after the saved position",
  epoch_generation: "new",
  current_epoch_version: 128,
  minimum_epoch_version: 121,
};

describe("Workspace session snapshot coordination", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    useWorkspaceAuthStore.setState({ sessions: [A, B], currentAccountId: A.accountId });
    vi.mocked(getEpoch).mockResolvedValue(epoch);
    mail.hasRealtimeBaseline.mockResolvedValue(true);
    mail.prepareRealtimeSnapshot.mockResolvedValue(undefined);
    vi.mocked(ensureFreshWorkspaceSession).mockResolvedValue(A);
    vi.mocked(restoreWorkspaceSessionUsers).mockResolvedValue({ status: "empty" });
    vi.mocked(restoreMessengerSessionCatalog).mockResolvedValue("missing");
    vi.mocked(refreshWorkspaceSessionUsers).mockResolvedValue({ status: "applied" });
    vi.mocked(prepareMessengerSessionSnapshot).mockResolvedValue({
      status: "applied",
      ownerKey: context.ownerKey,
    });
    vi.mocked(loadExternalAccounts).mockResolvedValue({
      status: "applied",
      ownerKey: context.ownerKey,
    });
  });

  it("applies users independently while the catalog is pending and after a catalog failure", async () => {
    const catalog = deferred<Awaited<ReturnType<typeof prepareMessengerSessionSnapshot>>>();
    vi.mocked(prepareMessengerSessionSnapshot).mockReturnValueOnce(catalog.promise);
    const barrier = prepareWorkspaceSessionSnapshots(context, {
      savedCursor: null,
      expiry: null,
      resetRequired: false,
    });
    const rejected = expect(barrier).rejects.toThrow("folders unavailable");
    await vi.waitFor(() => {
      expect(refreshWorkspaceSessionUsers).toHaveBeenCalledOnce();
      expect(prepareMessengerSessionSnapshot).toHaveBeenCalledOnce();
    });
    expect(vi.mocked(getEpoch).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(refreshWorkspaceSessionUsers).mock.invocationCallOrder[0] ?? 0,
    );
    expect(await vi.mocked(refreshWorkspaceSessionUsers).mock.results[0]?.value).toEqual({
      status: "applied",
    });
    catalog.resolve({ status: "failed", error: "folders unavailable", ownerKey: context.ownerKey });
    await rejected;
  });

  it("resumes a saved cursor only after all participants have a baseline", async () => {
    vi.mocked(restoreWorkspaceSessionUsers).mockResolvedValue({ status: "applied" });
    vi.mocked(restoreMessengerSessionCatalog).mockResolvedValue("restored");
    await expect(
      prepareWorkspaceSessionSnapshots(context, {
        savedCursor: stored,
        expiry: null,
        resetRequired: false,
      }),
    ).resolves.toEqual(stored);
    expect(getEpoch).not.toHaveBeenCalled();
    expect(mail.prepareRealtimeSnapshot).not.toHaveBeenCalled();

    vi.mocked(restoreWorkspaceSessionUsers).mockResolvedValue({ status: "empty" });
    await expect(
      prepareWorkspaceSessionSnapshots(context, {
        savedCursor: stored,
        expiry: null,
        resetRequired: false,
      }),
    ).resolves.toEqual(newCursor);
    expect(getEpoch).toHaveBeenCalledOnce();
  });

  it("waits for Mail to mark an older saved baseline before exposing the new cursor", async () => {
    vi.mocked(restoreWorkspaceSessionUsers).mockResolvedValue({ status: "applied" });
    vi.mocked(restoreMessengerSessionCatalog).mockResolvedValue("restored");
    mail.hasRealtimeBaseline.mockResolvedValue(false);
    const marker = Promise.withResolvers<void>();
    mail.prepareRealtimeSnapshot.mockReturnValue(marker.promise);
    const prepared = vi.fn();
    const snapshot = prepareWorkspaceSessionSnapshots(context, {
      savedCursor: stored,
      expiry: null,
      resetRequired: false,
    }).then(prepared);
    await vi.waitFor(() =>
      expect(mail.prepareRealtimeSnapshot).toHaveBeenCalledWith(newCursor, expect.any(Function)),
    );
    expect(prepared).not.toHaveBeenCalled();
    marker.resolve();
    await snapshot;
    expect(prepared).toHaveBeenCalledWith(newCursor);
  });

  it("starts users HTTP when an older saved cursor is missing a users baseline and catalog cache is stalled", async () => {
    const catalogCache = deferred<Awaited<ReturnType<typeof restoreMessengerSessionCatalog>>>();
    vi.mocked(restoreMessengerSessionCatalog).mockReturnValueOnce(catalogCache.promise);
    await expect(
      prepareWorkspaceSessionSnapshots(context, {
        savedCursor: stored,
        expiry: null,
        resetRequired: false,
      }),
    ).resolves.toEqual(newCursor);
    expect(refreshWorkspaceSessionUsers).toHaveBeenCalledOnce();
    expect(prepareMessengerSessionSnapshot).toHaveBeenCalledOnce();
    catalogCache.resolve("missing");
  });

  it("uses a fresh epoch before all background expiry snapshots and retries on failure", async () => {
    const background = contextFor(B, "background");
    vi.mocked(loadExternalAccounts).mockResolvedValueOnce({
      status: "failed",
      ownerKey: background.ownerKey,
      error: "external accounts unavailable",
    });
    await expect(
      prepareWorkspaceSessionSnapshots(background, {
        savedCursor: null,
        expiry,
        resetRequired: true,
      }),
    ).rejects.toThrow("external accounts unavailable");
    const secondEpoch = { ...epoch, epoch_version: 137 };
    vi.mocked(getEpoch).mockResolvedValueOnce(secondEpoch);
    await expect(
      prepareWorkspaceSessionSnapshots(background, {
        savedCursor: null,
        expiry,
        resetRequired: true,
      }),
    ).resolves.toEqual({ ...newCursor, epochVersion: 137 });
    for (const ownerOperation of [
      refreshWorkspaceSessionUsers,
      prepareMessengerSessionSnapshot,
      loadExternalAccounts,
    ]) {
      expect(ownerOperation).toHaveBeenCalledTimes(2);
      expect(ownerOperation).toHaveBeenCalledWith(
        expect.objectContaining({ runtimeContext: B, surface: "background" }),
      );
      expect(vi.mocked(getEpoch).mock.invocationCallOrder[1]).toBeLessThan(
        vi.mocked(ownerOperation).mock.invocationCallOrder[1] ?? 0,
      );
    }
    expect(restoreMessengerSessionCatalog).not.toHaveBeenCalled();
    expect(restoreWorkspaceSessionUsers).not.toHaveBeenCalled();
  });

  it("invalidates protected resources on a gap even when the new epoch cannot be fetched", async () => {
    vi.mocked(getEpoch).mockRejectedValueOnce(new Error("epoch unavailable"));
    await expect(
      prepareWorkspaceSessionSnapshots(context, { savedCursor: null, expiry, resetRequired: true }),
    ).rejects.toThrow("epoch unavailable");
    expect(invalidateMessengerSessionProtectedResources).toHaveBeenCalledBefore(
      vi.mocked(getEpoch),
    );
    expect(prepareMessengerSessionSnapshot).not.toHaveBeenCalled();
    expect(refreshWorkspaceSessionUsers).not.toHaveBeenCalled();
  });

  it("marks Calendar before 410 recovery and finishes the shared boundary while Calendar REST is blocked", async () => {
    const calendar = getCalendarRuntime(A, workspaceAuthLoginId(A));
    const closeCalendar = calendar.retainSurface();
    const catalogInvalidation = vi.spyOn(calendar.calendars, "invalidate");
    const eventInvalidation = vi.spyOn(calendar.events, "invalidate");
    const accountRefresh = vi.spyOn(calendar.accounts, "load").mockResolvedValue(true);
    const catalogRefresh = vi.spyOn(calendar.calendars, "load");
    const eventRefresh = vi.spyOn(calendar.events, "refreshOpen");
    const waitingCalendar = Promise.withResolvers<boolean>();
    const waitingEpoch = deferred<WorkspaceMessengerEpochDto>();
    let calendarRevision = 1;
    const observedRevisions: number[] = [];
    vi.mocked(getEpoch).mockReturnValueOnce(waitingEpoch.promise);
    catalogRefresh.mockRejectedValueOnce(new Error("Calendar is offline"));
    eventRefresh
      .mockImplementationOnce(() => {
        observedRevisions.push(calendarRevision);
        return Promise.resolve(true);
      })
      .mockImplementationOnce(() => {
        observedRevisions.push(calendarRevision);
        return waitingCalendar.promise;
      });
    try {
      const prepared = prepareWorkspaceSessionSnapshots(context, {
        savedCursor: null,
        expiry,
        resetRequired: true,
      });
      expect(catalogInvalidation).toHaveBeenCalledBefore(vi.mocked(ensureFreshWorkspaceSession));
      expect(eventInvalidation).toHaveBeenCalledBefore(vi.mocked(ensureFreshWorkspaceSession));
      await vi.waitFor(() => {
        expect(catalogRefresh).toHaveBeenCalledOnce();
        expect(observedRevisions).toEqual([1]);
      });

      calendarRevision = 2;
      waitingEpoch.resolve(epoch);
      await expect(prepared).resolves.toEqual(newCursor);
      expect(mail.prepareRealtimeSnapshot).toHaveBeenCalledWith(newCursor, expect.any(Function));
      expect(eventInvalidation).toHaveBeenCalledTimes(2);
      await vi.waitFor(() => expect(observedRevisions).toEqual([1, 2]));
    } finally {
      waitingCalendar.resolve(true);
      waitingEpoch.resolve(epoch);
      closeCalendar();
      useWorkspaceAuthStore.getState().removeSession(A.accountId);
      catalogInvalidation.mockRestore();
      eventInvalidation.mockRestore();
      accountRefresh.mockRestore();
      catalogRefresh.mockRestore();
      eventRefresh.mockRestore();
    }
  });

  it("can finish an owner snapshot after switching the selected account", async () => {
    const delayedEpoch = deferred<WorkspaceMessengerEpochDto>();
    vi.mocked(getEpoch).mockReturnValueOnce(delayedEpoch.promise);
    const barrier = prepareWorkspaceSessionSnapshots(context, {
      savedCursor: null,
      expiry: null,
      resetRequired: false,
    });
    await vi.waitFor(() => expect(getEpoch).toHaveBeenCalledOnce());
    useWorkspaceAuthStore.getState().setCurrentAccountId(B.accountId);
    delayedEpoch.resolve(epoch);
    await expect(barrier).resolves.toEqual(newCursor);
    expect(prepareMessengerSessionSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({
        runtimeContext: expect.objectContaining({ accountId: A.accountId }),
      }),
    );
    expect(refreshWorkspaceSessionUsers).toHaveBeenCalledWith(
      expect.objectContaining({
        runtimeContext: expect.objectContaining({ accountId: A.accountId }),
      }),
    );
  });

  it("discards a late epoch after the owner logs out", async () => {
    const delayedEpoch = deferred<WorkspaceMessengerEpochDto>();
    vi.mocked(getEpoch).mockReturnValueOnce(delayedEpoch.promise);
    const barrier = prepareWorkspaceSessionSnapshots(context, {
      savedCursor: null,
      expiry: null,
      resetRequired: false,
    });
    const rejected = expect(barrier).rejects.toHaveProperty("name", "AbortError");
    await vi.waitFor(() => expect(getEpoch).toHaveBeenCalledOnce());
    useWorkspaceAuthStore.getState().removeSession(A.accountId);
    delayedEpoch.resolve(epoch);
    await rejected;
    expect(prepareMessengerSessionSnapshot).not.toHaveBeenCalled();
    expect(refreshWorkspaceSessionUsers).not.toHaveBeenCalled();
    expect(markMessengerSessionBootstrapError).not.toHaveBeenCalled();
  });
});
