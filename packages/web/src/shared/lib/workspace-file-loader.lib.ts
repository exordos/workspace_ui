import { downloadWorkspaceFile } from "~/shared/api/messenger-files.api";
import type {
  MessengerBinaryResult,
  MessengerClientOptions,
} from "~/shared/api/messenger-transport.internal";

export interface WorkspaceFileLoaderOptions {
  ownerKey: string;
  runtimeGeneration: number;
  fileUuid: string;
  requestOptions: MessengerClientOptions;
  signal?: AbortSignal;
}

interface Consumer {
  settled: boolean;
  onAbort: () => void;
  signal?: AbortSignal;
}

interface PendingRequest {
  key: string;
  invalidationVersion: number; // The owner/file version captured before downloading.
  controller: AbortController;
  consumers: Set<Consumer>;
  promise: Promise<MessengerBinaryResult>;
}

export interface WorkspaceFileResourceCache {
  load(options: WorkspaceFileLoaderOptions): Promise<MessengerBinaryResult>;
  clear(): void;
}

export interface WorkspaceFileResourceCacheOptions {
  maxEntries?: number;
  maxBytes?: number;
}

interface InvalidationListener {
  notify: () => void;
  includeDeleted?: boolean;
}

interface ResourceCacheEntry {
  abortController: AbortController;
  promise: Promise<MessengerBinaryResult>;
  invalidationVersion: number;
  sizeBytes: number | null;
  unsubscribe: () => void;
}

// Full video blobs are expensive, so retain only a small recent working set.
export const DEFAULT_WORKSPACE_FILE_CACHE_MAX_ENTRIES = 24;
export const DEFAULT_WORKSPACE_FILE_CACHE_MAX_BYTES = 256 * 1024 * 1024;

const pendingRequests = new Map<string, PendingRequest>();
const invalidationsByFileKey = new Map<string, { version: number; refreshedVersion: number }>();
const invalidationsByOwnerKey = new Map<string, number>();
const invalidationListenersByFileKey = new Map<string, Set<InvalidationListener>>();
let invalidationVersionSequence = 0;

function fileCacheKey(ownerKey: string, fileUuid: string): string {
  return JSON.stringify([ownerKey, fileUuid]);
}

function currentInvalidationVersion(ownerKey: string, fileUuid: string): number {
  return Math.max(
    invalidationsByOwnerKey.get(ownerKey) ?? 0,
    invalidationsByFileKey.get(fileCacheKey(ownerKey, fileUuid))?.version ?? 0,
  );
}

export function getWorkspaceFileResourceInvalidationVersion(
  ownerKey: string,
  fileUuid: string,
): number {
  return currentInvalidationVersion(ownerKey, fileUuid);
}

// Realtime file mutations do not have a metadata store. Bump this version so the
// next preview/download cannot reuse bytes fetched before the mutation.
export function invalidateWorkspaceFileResourceCache(
  ownerKey: string,
  fileUuid: string,
  options: { deleted?: boolean } = {},
): void {
  const key = fileCacheKey(ownerKey, fileUuid);
  const invalidation = invalidationsByFileKey.get(key) ?? { version: 0, refreshedVersion: 0 };
  invalidation.version = ++invalidationVersionSequence;
  invalidationsByFileKey.set(key, invalidation);
  // A retry can subscribe again. Only invalidate listeners present at the start.
  [...(invalidationListenersByFileKey.get(key) ?? [])].forEach((listener) => {
    // Deletion stops active media without retrying failed previews.
    if (!options.deleted || listener.includeDeleted) listener.notify();
  });
}

// Drop protected bytes from the owner's resources and force fresh HTTP authorization.
export function invalidateWorkspaceOwnerFileResources(ownerKey: string): void {
  invalidationsByOwnerKey.set(ownerKey, ++invalidationVersionSequence);
  const ownerPrefix = `[${JSON.stringify(ownerKey)},`;
  for (const [key, request] of pendingRequests) {
    if (key.startsWith(ownerPrefix)) {
      pendingRequests.delete(key);
      request.controller.abort();
    }
  }
  // Capture the keys before notifying because listeners may subscribe again.
  const ownerFileKeys = [...invalidationListenersByFileKey.keys()].filter((key) =>
    key.startsWith(ownerPrefix),
  );
  for (const key of ownerFileKeys) {
    [...(invalidationListenersByFileKey.get(key) ?? [])].forEach((listener) => listener.notify());
  }
}

export function subscribeWorkspaceFileResourceInvalidation(
  ownerKey: string,
  fileUuid: string,
  notify: () => void,
  options: { includeDeleted?: boolean } = {},
): () => void {
  const listener = { notify, includeDeleted: options.includeDeleted };
  const key = fileCacheKey(ownerKey, fileUuid);
  const listeners = invalidationListenersByFileKey.get(key) ?? new Set<InvalidationListener>();
  listeners.add(listener);
  invalidationListenersByFileKey.set(key, listeners);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && invalidationListenersByFileKey.get(key) === listeners) {
      invalidationListenersByFileKey.delete(key);
    }
  };
}

function requestKey(options: WorkspaceFileLoaderOptions): string {
  // A no-store consumer must never join a download that can use the browser cache.
  return JSON.stringify([
    options.ownerKey,
    options.runtimeGeneration,
    options.fileUuid,
    options.requestOptions.binaryCache === "no-store",
  ]);
}

function abortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new DOMException("The operation was aborted", "AbortError");
}

function removeConsumer(request: PendingRequest, consumer: Consumer): void {
  request.consumers.delete(consumer);
  if (request.consumers.size > 0) {
    return;
  }

  if (pendingRequests.get(request.key) === request) {
    pendingRequests.delete(request.key);
  }
  request.controller.abort();
}

function createPendingRequest(options: WorkspaceFileLoaderOptions): PendingRequest {
  const key = requestKey(options);
  const controller = new AbortController();
  const fileKey = fileCacheKey(options.ownerKey, options.fileUuid);
  const invalidation = invalidationsByFileKey.get(fileKey);
  const invalidationVersion = currentInvalidationVersion(options.ownerKey, options.fileUuid);
  // A no-store download bypasses HTTP caching without refreshing its saved copy.
  const needsFreshBytes =
    options.requestOptions.binaryCache !== "no-store" &&
    (invalidation?.refreshedVersion ?? 0) < invalidationVersion;
  const promise = downloadWorkspaceFile(
    {
      ...options.requestOptions,
      ...(needsFreshBytes ? { binaryCache: "reload" as const } : {}),
      signal: controller.signal,
    },
    options.fileUuid,
  );

  const request: PendingRequest = {
    key,
    invalidationVersion,
    controller,
    consumers: new Set(),
    promise,
  };

  void promise.then(
    () => {
      // A scoped retry must bypass HTTP-cached errors too. Resume browser cache
      // reuse only after a successful refresh of the latest file version.
      if (
        needsFreshBytes &&
        !controller.signal.aborted &&
        currentInvalidationVersion(options.ownerKey, options.fileUuid) === invalidationVersion
      ) {
        const current = invalidationsByFileKey.get(fileKey) ?? { version: 0, refreshedVersion: 0 };
        current.refreshedVersion = invalidationVersion;
        invalidationsByFileKey.set(fileKey, current);
      }
      if (pendingRequests.get(key) === request) {
        pendingRequests.delete(key);
      }
    },
    () => {
      if (pendingRequests.get(key) === request) {
        pendingRequests.delete(key);
      }
    },
  );

  pendingRequests.set(key, request);
  return request;
}

export function loadWorkspaceFile(
  options: WorkspaceFileLoaderOptions,
): Promise<MessengerBinaryResult> {
  if (options.signal?.aborted) {
    return Promise.reject(abortReason(options.signal));
  }

  const key = requestKey(options);
  const existing = pendingRequests.get(key);
  const request =
    existing?.invalidationVersion === currentInvalidationVersion(options.ownerKey, options.fileUuid)
      ? existing
      : createPendingRequest(options);

  return new Promise<MessengerBinaryResult>((resolve, reject) => {
    const consumer: Consumer = {
      settled: false,
      onAbort: () => {
        if (consumer.settled) {
          return;
        }
        consumer.settled = true;
        consumer.signal?.removeEventListener("abort", consumer.onAbort);
        removeConsumer(request, consumer);
        reject(
          consumer.signal == null
            ? new DOMException("The operation was aborted", "AbortError")
            : abortReason(consumer.signal),
        );
      },
      signal: options.signal,
    };

    request.consumers.add(consumer);
    options.signal?.addEventListener("abort", consumer.onAbort, { once: true });
    if (options.signal?.aborted) {
      consumer.onAbort();
      return;
    }

    void request.promise.then(
      (result) => {
        if (consumer.settled) {
          return;
        }
        consumer.settled = true;
        consumer.signal?.removeEventListener("abort", consumer.onAbort);
        request.consumers.delete(consumer);
        if (
          request.controller.signal.aborted ||
          request.invalidationVersion !==
            currentInvalidationVersion(options.ownerKey, options.fileUuid)
        ) {
          reject(abortReason(request.controller.signal));
          return;
        }
        resolve(result);
      },
      (error: unknown) => {
        if (consumer.settled) {
          return;
        }
        consumer.settled = true;
        consumer.signal?.removeEventListener("abort", consumer.onAbort);
        request.consumers.delete(consumer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

function waitForResource(
  promise: Promise<MessengerBinaryResult>,
  signal: AbortSignal | undefined,
): Promise<MessengerBinaryResult> {
  if (signal == null) {
    return promise;
  }
  if (signal.aborted) {
    return Promise.reject(abortReason(signal));
  }

  return new Promise<MessengerBinaryResult>((resolve, reject) => {
    const onAbort = () => {
      signal.removeEventListener("abort", onAbort);
      reject(abortReason(signal));
    };

    signal.addEventListener("abort", onAbort, { once: true });
    void promise.then(
      (result) => {
        signal.removeEventListener("abort", onAbort);
        if (signal.aborted) {
          reject(abortReason(signal));
          return;
        }
        resolve(result);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

export function createWorkspaceFileResourceCache(
  cacheOptions: WorkspaceFileResourceCacheOptions = {},
): WorkspaceFileResourceCache {
  const entries = new Map<string, ResourceCacheEntry>();
  const maxEntries = Math.max(
    0,
    cacheOptions.maxEntries ?? DEFAULT_WORKSPACE_FILE_CACHE_MAX_ENTRIES,
  );
  const maxBytes = Math.max(0, cacheOptions.maxBytes ?? DEFAULT_WORKSPACE_FILE_CACHE_MAX_BYTES);
  let completedBytes = 0;

  const removeEntry = (key: string, entry: ResourceCacheEntry, abort: boolean): void => {
    if (entries.get(key) !== entry) {
      return;
    }
    entries.delete(key);
    entry.unsubscribe();
    if (entry.sizeBytes != null) {
      completedBytes -= entry.sizeBytes;
    }
    if (abort) {
      entry.abortController.abort();
    }
  };

  const touchEntry = (key: string, entry: ResourceCacheEntry): void => {
    if (entries.get(key) !== entry) {
      return;
    }
    entries.delete(key);
    entries.set(key, entry);
  };

  const trimCompletedEntries = (): void => {
    for (const [key, entry] of entries) {
      if (entries.size <= maxEntries && completedBytes <= maxBytes) {
        return;
      }
      if (entry.sizeBytes != null) {
        removeEntry(key, entry, false);
      }
    }
  };

  return {
    load(options) {
      if (options.signal?.aborted) {
        return Promise.reject(abortReason(options.signal));
      }

      const key = requestKey(options);
      let entry = entries.get(key);
      const invalidationVersion = currentInvalidationVersion(options.ownerKey, options.fileUuid);
      if (entry != null && entry.invalidationVersion !== invalidationVersion) {
        removeEntry(key, entry, true);
        entry = undefined;
      }
      if (entry == null) {
        const abortController = new AbortController();
        const requestPromise = loadWorkspaceFile({
          ...options,
          signal: abortController.signal,
        });
        const newEntry: ResourceCacheEntry = {
          abortController,
          promise: requestPromise,
          invalidationVersion,
          sizeBytes: null,
          unsubscribe: subscribeWorkspaceFileResourceInvalidation(
            options.ownerKey,
            options.fileUuid,
            () => removeEntry(key, newEntry, true),
          ),
        };
        newEntry.promise = requestPromise.then(
          (result) => {
            if (entries.get(key) === newEntry) {
              newEntry.sizeBytes = result.blob.size;
              completedBytes += result.blob.size;
              touchEntry(key, newEntry);
              trimCompletedEntries();
            }
            return result;
          },
          (error: unknown) => {
            removeEntry(key, newEntry, false);
            throw error instanceof Error ? error : new Error(String(error));
          },
        );
        entry = newEntry;
        entries.set(key, newEntry);
      } else {
        touchEntry(key, entry);
      }

      return waitForResource(entry.promise, options.signal);
    },

    clear() {
      for (const [key, entry] of entries) {
        removeEntry(key, entry, true);
      }
      completedBytes = 0;
    },
  };
}
