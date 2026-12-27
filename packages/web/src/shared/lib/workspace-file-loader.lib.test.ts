import { beforeEach, describe, expect, it, vi } from "vitest";
import { downloadWorkspaceFile } from "~/shared/api/messenger-files.api";
import type { MessengerBinaryResult } from "~/shared/api/messenger-transport.internal";
import {
  createWorkspaceFileResourceCache,
  invalidateWorkspaceFileResourceCache,
  invalidateWorkspaceOwnerFileResources,
  loadWorkspaceFile,
  subscribeWorkspaceFileResourceInvalidation,
  type WorkspaceFileLoaderOptions,
} from "./workspace-file-loader.lib";

vi.mock("~/shared/api/messenger-files.api", () => ({
  downloadWorkspaceFile: vi.fn(),
}));

const downloadMock = vi.mocked(downloadWorkspaceFile);

const FILE_UUID = "33333333-3333-4333-8333-333333333333";

function options(overrides: Partial<WorkspaceFileLoaderOptions> = {}): WorkspaceFileLoaderOptions {
  return {
    ownerKey: "owner-a",
    runtimeGeneration: 1,
    fileUuid: FILE_UUID,
    requestOptions: { accessToken: "access-token" },
    ...overrides,
  };
}

function result(text = "file"): MessengerBinaryResult {
  return {
    blob: new Blob([text], { type: "text/plain" }),
    headers: new Headers({
      "Content-Disposition": 'attachment; filename="workspace.txt"',
      "Content-Type": "text/plain",
      "X-File": "workspace",
    }),
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve;
    reject = nextReject;
  });
  return { promise, resolve, reject };
}

function requestSignal(index = 0): AbortSignal {
  const call = downloadMock.mock.calls[index];
  const signal = call?.[0]?.signal;
  if (signal == null) {
    throw new Error("Expected a shared request signal");
  }
  return signal;
}

describe("loadWorkspaceFile", () => {
  beforeEach(() => {
    downloadMock.mockReset();
  });

  it("does not invalidate a retry started by the same notification", () => {
    const retry = vi.fn();
    let stopRetry: (() => void) | undefined;
    const stop = subscribeWorkspaceFileResourceInvalidation("owner-a", FILE_UUID, () => {
      stopRetry = subscribeWorkspaceFileResourceInvalidation("owner-a", FILE_UUID, retry);
    });
    invalidateWorkspaceFileResourceCache("owner-a", FILE_UUID);
    stop();
    expect(retry).not.toHaveBeenCalled();
    invalidateWorkspaceFileResourceCache("owner-a", FILE_UUID);
    stopRetry?.();
    expect(retry).toHaveBeenCalledOnce();
  });

  it("notifies only matching owner/file subscribers and releases them independently", () => {
    const first = vi.fn();
    const second = vi.fn();
    const unsubscribeFirst = subscribeWorkspaceFileResourceInvalidation(
      "owner-a",
      FILE_UUID,
      first,
    );
    const unsubscribeSecond = subscribeWorkspaceFileResourceInvalidation(
      "owner-a",
      FILE_UUID,
      second,
    );
    invalidateWorkspaceFileResourceCache("owner-b", FILE_UUID);
    invalidateWorkspaceFileResourceCache("owner-a", "other-file");
    expect(first).not.toHaveBeenCalled();

    invalidateWorkspaceFileResourceCache("owner-a", FILE_UUID);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
    unsubscribeFirst();
    invalidateWorkspaceFileResourceCache("owner-a", FILE_UUID);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(2);
    unsubscribeSecond();

    const unsubscribeNext = subscribeWorkspaceFileResourceInvalidation("owner-a", FILE_UUID, first);
    unsubscribeSecond();
    invalidateWorkspaceFileResourceCache("owner-a", FILE_UUID);
    expect(first).toHaveBeenCalledTimes(2);
    unsubscribeNext();
    invalidateWorkspaceFileResourceCache("owner-a", FILE_UUID);
    expect(first).toHaveBeenCalledTimes(2);
  });

  it("joins simultaneous requests with the same owner, runtime, and file key", async () => {
    const request = deferred<MessengerBinaryResult>();
    downloadMock.mockReturnValue(request.promise);
    const transportSignal = new AbortController().signal;

    const first = loadWorkspaceFile(
      options({ requestOptions: { accessToken: "access-token", signal: transportSignal } }),
    );
    const second = loadWorkspaceFile(options());

    expect(downloadMock).toHaveBeenCalledTimes(1);
    expect(requestSignal()).not.toBe(transportSignal);

    const value = result();
    request.resolve(value);
    await expect(first).resolves.toBe(value);
    await expect(second).resolves.toBe(value);
  });

  it.each([
    ["ownerKey", { ownerKey: "owner-b" }],
    ["runtimeGeneration", { runtimeGeneration: 2 }],
  ])("does not join requests with a different %s", async (_name, override) => {
    downloadMock.mockResolvedValue(result());

    const first = loadWorkspaceFile(options());
    const second = loadWorkspaceFile(options(override));

    expect(downloadMock).toHaveBeenCalledTimes(2);
    await expect(first).resolves.toBeDefined();
    await expect(second).resolves.toBeDefined();
  });

  it("cancels only the first consumer while another consumer remains", async () => {
    const request = deferred<MessengerBinaryResult>();
    downloadMock.mockReturnValue(request.promise);
    const firstController = new AbortController();
    const secondController = new AbortController();

    const first = loadWorkspaceFile(options({ signal: firstController.signal }));
    const second = loadWorkspaceFile(options({ signal: secondController.signal }));
    firstController.abort();

    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    expect(requestSignal().aborted).toBe(false);
    expect(requestSignal()).not.toBe(firstController.signal);
    expect(requestSignal()).not.toBe(secondController.signal);

    const value = result();
    request.resolve(value);
    await expect(second).resolves.toBe(value);
  });

  it("cancels the shared request when the last consumer is canceled", async () => {
    const request = deferred<MessengerBinaryResult>();
    downloadMock.mockReturnValue(request.promise);
    const firstController = new AbortController();
    const secondController = new AbortController();

    const first = loadWorkspaceFile(options({ signal: firstController.signal }));
    const second = loadWorkspaceFile(options({ signal: secondController.signal }));
    const sharedSignal = requestSignal();

    firstController.abort();
    secondController.abort();

    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    await expect(second).rejects.toMatchObject({ name: "AbortError" });
    expect(sharedSignal.aborted).toBe(true);
    expect(downloadMock).toHaveBeenCalledTimes(1);
  });

  it("starts a new request after the previous request has completed", async () => {
    downloadMock.mockResolvedValueOnce(result("first")).mockResolvedValueOnce(result("second"));

    const first = await loadWorkspaceFile(options());
    const second = await loadWorkspaceFile(options());

    expect(downloadMock).toHaveBeenCalledTimes(2);
    expect(await first.blob.text()).toBe("first");
    expect(await second.blob.text()).toBe("second");
  });

  it("passes through a download error to every active consumer", async () => {
    const request = deferred<MessengerBinaryResult>();
    downloadMock.mockReturnValue(request.promise);
    const error = new Error("download failed");

    const first = loadWorkspaceFile(options());
    const second = loadWorkspaceFile(options());
    request.reject(error);

    await expect(first).rejects.toBe(error);
    await expect(second).rejects.toBe(error);
    expect(downloadMock).toHaveBeenCalledTimes(1);
  });

  it("reuses a completed result from the resource cache", async () => {
    const resourceCache = createWorkspaceFileResourceCache();
    const value = result("cached");
    downloadMock.mockResolvedValue(value);

    const first = await resourceCache.load(options());
    const second = await resourceCache.load(options());

    expect(first).toBe(value);
    expect(second).toBe(value);
    expect(downloadMock).toHaveBeenCalledTimes(1);
    expect(second.headers.get("content-disposition")).toBe('attachment; filename="workspace.txt"');
  });

  it("evicts the least recently used completed result when the entry limit is exceeded", async () => {
    const resourceCache = createWorkspaceFileResourceCache({ maxEntries: 2 });
    downloadMock.mockImplementation((_requestOptions, fileUuid) =>
      Promise.resolve(result(fileUuid)),
    );
    const fileB = "44444444-4444-4444-8444-444444444444";
    const fileC = "55555555-5555-4555-8555-555555555555";

    await resourceCache.load(options());
    await resourceCache.load(options({ fileUuid: fileB }));
    await resourceCache.load(options());
    await resourceCache.load(options({ fileUuid: fileC }));
    await resourceCache.load(options({ fileUuid: fileB }));

    expect(downloadMock).toHaveBeenCalledTimes(4);
    expect(downloadMock.mock.calls.map((call) => call[1])).toEqual([
      FILE_UUID,
      fileB,
      fileC,
      fileB,
    ]);
  });

  it("does not retain completed blobs above the total byte limit", async () => {
    const resourceCache = createWorkspaceFileResourceCache({
      maxEntries: 10,
      maxBytes: 5,
    });
    const fileB = "44444444-4444-4444-8444-444444444444";
    downloadMock.mockResolvedValueOnce(result("123")).mockResolvedValueOnce(result("456"));

    await resourceCache.load(options());
    await resourceCache.load(options({ fileUuid: fileB }));
    downloadMock.mockResolvedValueOnce(result("123"));
    await resourceCache.load(options());

    expect(downloadMock).toHaveBeenCalledTimes(3);
  });

  it("never evicts or aborts an active request while trimming completed blobs", async () => {
    const resourceCache = createWorkspaceFileResourceCache({ maxEntries: 1 });
    const pendingRequest = deferred<MessengerBinaryResult>();
    const fileB = "44444444-4444-4444-8444-444444444444";
    downloadMock.mockReturnValueOnce(pendingRequest.promise).mockResolvedValueOnce(result("done"));

    const pending = resourceCache.load(options());
    const pendingSignal = requestSignal();
    await resourceCache.load(options({ fileUuid: fileB }));

    expect(pendingSignal.aborted).toBe(false);
    pendingRequest.resolve(result("pending"));
    await expect(pending).resolves.toMatchObject({ blob: expect.any(Blob) });
    await resourceCache.load(options());

    expect(downloadMock).toHaveBeenCalledTimes(2);
    expect(pendingSignal.aborted).toBe(false);
  });

  it("joins simultaneous resource-cache consumers", async () => {
    const resourceCache = createWorkspaceFileResourceCache();
    const request = deferred<MessengerBinaryResult>();
    downloadMock.mockReturnValue(request.promise);

    const first = resourceCache.load(options());
    const second = resourceCache.load(options());

    expect(downloadMock).toHaveBeenCalledTimes(1);

    const value = result("shared");
    request.resolve(value);
    await expect(first).resolves.toBe(value);
    await expect(second).resolves.toBe(value);
  });

  it("does not reuse bytes cached before a realtime file mutation", async () => {
    const resourceCache = createWorkspaceFileResourceCache();
    downloadMock.mockResolvedValueOnce(result("before")).mockResolvedValueOnce(result("after"));

    expect(await (await resourceCache.load(options())).blob.text()).toBe("before");

    invalidateWorkspaceFileResourceCache("owner-a", FILE_UUID);

    expect(await (await resourceCache.load(options())).blob.text()).toBe("after");
    expect(downloadMock).toHaveBeenCalledTimes(2);
  });

  it("evicts only the owner whose cursor expired, including in-flight protected bytes", async () => {
    const cache = createWorkspaceFileResourceCache();
    const expired = options({ ownerKey: "expired-projection" });
    const otherOwner = options({ ownerKey: "other-projection" });
    const pending = deferred<MessengerBinaryResult>();
    downloadMock
      .mockResolvedValueOnce(result("old"))
      .mockResolvedValueOnce(result("other"))
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(result("fresh"));

    await cache.load(expired);
    await cache.load(otherOwner);
    const loading = cache.load({ ...expired, fileUuid: "other-file" });
    const loadingSignal = requestSignal(2);
    invalidateWorkspaceOwnerFileResources(expired.ownerKey);

    await expect(loading).rejects.toMatchObject({ name: "AbortError" });
    expect(loadingSignal.aborted).toBe(true);
    const otherBytes = await cache.load(otherOwner);
    const freshBytes = await cache.load(expired);
    expect(await otherBytes.blob.text()).toBe("other");
    expect(await freshBytes.blob.text()).toBe("fresh");
    expect(downloadMock).toHaveBeenCalledTimes(4);
    expect(downloadMock.mock.calls[3]?.[0].binaryCache).toBe("reload");

    pending.resolve(result("stale"));
    cache.clear();
  });

  it("isolates no-store downloads and keeps the browser refresh pending after invalidation", async () => {
    const cache = createWorkspaceFileResourceCache();
    const normal = options({ ownerKey: "no-store-test" });
    const isolated = {
      ...normal,
      requestOptions: { ...normal.requestOptions, binaryCache: "no-store" as const },
    };
    downloadMock.mockResolvedValue(result());
    await Promise.all([cache.load(normal), cache.load(isolated)]);
    invalidateWorkspaceFileResourceCache(normal.ownerKey, FILE_UUID);
    await cache.load(isolated);
    await cache.load(normal);
    expect(downloadMock.mock.calls.map(([request]) => request.binaryCache)).toEqual([
      undefined,
      "no-store",
      "no-store",
      "reload",
    ]);
    cache.clear();
  });

  it("reloads the browser cache after invalidation until one fresh download succeeds", async () => {
    const resourceCache = createWorkspaceFileResourceCache();
    const scopedOptions = options({ ownerKey: "browser-cache-policy-owner" });
    downloadMock.mockResolvedValueOnce(result("before"));
    await resourceCache.load(scopedOptions);
    expect(downloadMock.mock.calls[0]?.[0].binaryCache).toBeUndefined();

    invalidateWorkspaceFileResourceCache(scopedOptions.ownerKey, FILE_UUID);
    downloadMock.mockRejectedValueOnce(new Error("still unavailable"));
    await expect(resourceCache.load(scopedOptions)).rejects.toThrow("still unavailable");
    expect(downloadMock.mock.calls[1]?.[0].binaryCache).toBe("reload");

    downloadMock.mockResolvedValue(result("after"));
    await resourceCache.load(scopedOptions);
    expect(downloadMock.mock.calls[2]?.[0].binaryCache).toBe("reload");
    resourceCache.clear();
    await resourceCache.load(scopedOptions);
    expect(downloadMock.mock.calls[3]?.[0].binaryCache).toBeUndefined();
    resourceCache.clear();
  });

  it("does not publish an in-flight result invalidated by a realtime file mutation", async () => {
    const resourceCache = createWorkspaceFileResourceCache();
    const staleRequest = deferred<MessengerBinaryResult>();
    downloadMock.mockReturnValueOnce(staleRequest.promise).mockResolvedValueOnce(result("after"));

    const stale = resourceCache.load(options());
    const staleSignal = requestSignal();

    invalidateWorkspaceFileResourceCache("owner-a", FILE_UUID);
    const fresh = resourceCache.load(options());

    await expect(stale).rejects.toMatchObject({ name: "AbortError" });
    expect(staleSignal.aborted).toBe(true);
    await expect(fresh).resolves.toMatchObject({ blob: expect.any(Blob) });
    expect(await (await fresh).blob.text()).toBe("after");
    expect(downloadMock).toHaveBeenCalledTimes(2);

    staleRequest.resolve(result("before"));
  });

  it.each([
    ["ownerKey", { ownerKey: "owner-b" }],
    ["runtimeGeneration", { runtimeGeneration: 2 }],
    ["fileUuid", { fileUuid: "44444444-4444-4444-8444-444444444444" }],
  ])("does not reuse a completed result with a different %s", async (_name, override) => {
    const resourceCache = createWorkspaceFileResourceCache();
    downloadMock.mockResolvedValue(result());

    await resourceCache.load(options());
    await resourceCache.load(options(override));

    expect(downloadMock).toHaveBeenCalledTimes(2);
  });

  it("removes a failed result from the resource cache", async () => {
    const resourceCache = createWorkspaceFileResourceCache();
    downloadMock.mockRejectedValueOnce(new Error("download failed")).mockResolvedValue(result());

    await expect(resourceCache.load(options())).rejects.toThrow("download failed");
    await expect(resourceCache.load(options())).resolves.toBeDefined();

    expect(downloadMock).toHaveBeenCalledTimes(2);
  });

  it("supports aborting one resource-cache consumer without aborting another", async () => {
    const resourceCache = createWorkspaceFileResourceCache();
    const request = deferred<MessengerBinaryResult>();
    downloadMock.mockReturnValue(request.promise);
    const firstController = new AbortController();
    const secondController = new AbortController();

    const first = resourceCache.load(options({ signal: firstController.signal }));
    const second = resourceCache.load(options({ signal: secondController.signal }));
    firstController.abort();

    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    request.resolve(result());
    await expect(second).resolves.toBeDefined();
    expect(requestSignal().aborted).toBe(false);
  });

  it("clears cached resources and aborts their in-flight request", async () => {
    const resourceCache = createWorkspaceFileResourceCache();
    const request = deferred<MessengerBinaryResult>();
    downloadMock.mockReturnValue(request.promise);
    const consumerController = new AbortController();

    const pending = resourceCache.load(options({ signal: consumerController.signal }));
    const sharedSignal = requestSignal();
    resourceCache.clear();

    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(sharedSignal.aborted).toBe(true);
  });

  it("starts a new request after clearing a completed resource cache", async () => {
    const resourceCache = createWorkspaceFileResourceCache();
    downloadMock.mockResolvedValueOnce(result("before")).mockResolvedValueOnce(result("after"));

    expect(await (await resourceCache.load(options())).blob.text()).toBe("before");
    resourceCache.clear();
    expect(await (await resourceCache.load(options())).blob.text()).toBe("after");

    expect(downloadMock).toHaveBeenCalledTimes(2);
  });
});
