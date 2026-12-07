import { createStore } from "zustand/vanilla";
import {
  createCaldavAccount,
  disableCaldavAccount,
  getCaldavAccount,
  listCaldavAccounts,
  reconnectCaldavAccount,
} from "~/shared/api/calendar-caldav.api";
import type {
  CaldavAccountConnection,
  WorkspaceCaldavAccountDto,
} from "~/shared/api/calendar-caldav.api";
import { MessengerApiError } from "~/shared/api/messenger-client";
import { visitWorkspacePages } from "~/shared/api/workspace-pagination.lib";
import type { CalendarRequestContext, CaptureCalendarRequest } from "../calendar-request.types";
import type { CalendarWriteResult } from "../calendar-write.types";

export interface CalendarCaldavAccount {
  id: string;
  name: string;
  disabled: boolean;
  status: WorkspaceCaldavAccountDto["status"];
}

interface CalendarAccountsSnapshot {
  status: "idle" | "loading" | "ready" | "error";
  accounts: ReadonlyMap<string, CalendarCaldavAccount>;
  writing: ReadonlySet<string>;
}

type AccountWrite = (request: CalendarRequestContext) => Promise<WorkspaceCaldavAccountDto>;
const NEW_ACCOUNT = "new";

function wasRejected(error: unknown): boolean {
  return (
    error instanceof MessengerApiError &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 408
  );
}

async function connectionFingerprint({ url, username }: CaldavAccountConnection): Promise<string> {
  // The endpoint may contain a private path or a signed query. Keep only its fingerprint.
  const data = new TextEncoder().encode(JSON.stringify([url, username]));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function assertCurrent(request: CalendarRequestContext): void {
  if (request.isInvalidated()) throw new DOMException("CalDAV request is stale", "AbortError");
}

function safeAccount({
  uuid,
  settings,
  disabled,
  status,
}: WorkspaceCaldavAccountDto): CalendarCaldavAccount {
  return {
    id: uuid.toLowerCase(),
    name: `${new URL(settings.url).host} · ${settings.username}`,
    disabled,
    status,
  };
}

async function collectAccounts(request: CalendarRequestContext) {
  const accounts = new Map<string, CalendarCaldavAccount>();
  const completed = await visitWorkspacePages(
    (pageMarker) => listCaldavAccounts(request.options, { pageLimit: 100, pageMarker }),
    request.isInvalidated,
    (page) => {
      for (const dto of page) {
        const account = safeAccount(dto);
        accounts.set(account.id, account);
      }
    },
  );
  return completed ? accounts : null;
}

export function createCalendarAccounts(
  captureRequest: CaptureCalendarRequest,
  lifetime?: AbortSignal,
) {
  const store = createStore<CalendarAccountsSnapshot>(() => ({
    status: "idle",
    accounts: new Map(),
    writing: new Set(),
  }));
  let read: {
    controller: AbortController;
    request: CalendarRequestContext;
    promise: Promise<boolean>;
  } | null = null;
  const pendingConnections = new Map<string, string>();

  function stopRead() {
    const controller = read?.controller;
    read = null;
    controller?.abort();
  }

  function invalidate() {
    stopRead();
    if (!lifetime?.aborted) store.setState({ status: "idle" });
  }

  function loadAccounts(retryAfterRefresh: boolean): Promise<boolean> {
    if (lifetime?.aborted) return Promise.resolve(false);
    if (read != null && !read.request.isInvalidated()) return read.promise;
    stopRead();

    const controller = new AbortController();
    const signal =
      lifetime == null ? controller.signal : AbortSignal.any([lifetime, controller.signal]);
    const captured = captureRequest(signal);
    if (captured == null || captured.isInvalidated()) return Promise.resolve(false);
    const request = captured;

    function finish(
      accounts: ReadonlyMap<string, CalendarCaldavAccount> | null,
      permissionDenied = false,
    ) {
      if (read?.controller !== controller) return false;
      read = null;
      if (!request.isSelectionCurrent() || lifetime?.aborted) return false;
      if (request.isInvalidated()) {
        if (retryAfterRefresh) return loadAccounts(false);
        store.setState({ status: "error" });
        return false;
      }
      if (accounts == null) {
        if (permissionDenied) store.setState({ status: "error", accounts: new Map() });
        else store.setState({ status: "error" });
        return false;
      }
      store.setState({ status: "ready", accounts });
      return true;
    }

    const promise = collectAccounts(request).then(
      (accounts) => finish(accounts),
      (error: unknown) => finish(null, error instanceof MessengerApiError && error.status === 403),
    );
    read = { controller, request, promise };
    store.setState({ status: "loading" });
    return promise;
  }

  function load() {
    return loadAccounts(true);
  }

  async function write(
    key: string,
    execute: AccountWrite,
    confirm?: () => void,
  ): Promise<CalendarWriteResult<CalendarCaldavAccount>> {
    const request = captureRequest(lifetime);
    if (request == null || request.isInvalidated()) return { status: "stale" };
    if (store.getState().writing.has(key)) return { status: "failed", error: null };
    store.setState(({ writing }) => ({ writing: new Set([...writing, key]) }));
    try {
      const saved = safeAccount(await execute(request));
      if (!request.isSelectionCurrent() || lifetime?.aborted) return { status: "stale" };
      if (request.isInvalidated()) {
        void load();
        return { status: "unknown", error: null };
      }
      confirm?.();
      stopRead();
      store.setState(({ accounts }) => ({ accounts: new Map(accounts).set(saved.id, saved) }));
      void load();
      return { status: "confirmed", value: saved };
    } catch (error) {
      if (!request.isSelectionCurrent() || lifetime?.aborted) return { status: "stale" };
      if (wasRejected(error)) {
        return { status: "failed", error: null };
      }
      void load();
      return { status: "unknown", error: null };
    } finally {
      if (!lifetime?.aborted) {
        store.setState(({ writing }) => {
          const next = new Set(writing);
          next.delete(key);
          return { writing: next };
        });
      }
    }
  }

  function connect(connection: CaldavAccountConnection) {
    let fingerprint: string | undefined;
    return write(
      NEW_ACCOUNT,
      async (request) => {
        fingerprint = await connectionFingerprint(connection);
        assertCurrent(request);
        const previous = pendingConnections.get(fingerprint);
        const id = previous ?? crypto.randomUUID();
        if (previous != null) {
          const existing = await getCaldavAccount(request.options, id);
          if (existing != null) return existing;
          assertCurrent(request);
        }

        pendingConnections.set(fingerprint, id);
        try {
          return await createCaldavAccount(request.options, id, connection);
        } catch (error) {
          if (request.isInvalidated()) throw error;
          if (previous == null && wasRejected(error)) {
            pendingConnections.delete(fingerprint);
            throw error;
          }
          // A lost response or a conflict with the original POST can conceal a saved account.
          const existing = await getCaldavAccount(request.options, id);
          if (existing != null) return existing;
          throw error;
        }
      },
      () => {
        if (fingerprint !== undefined) pendingConnections.delete(fingerprint);
      },
    );
  }

  lifetime?.addEventListener(
    "abort",
    () => {
      stopRead();
      pendingConnections.clear();
    },
    { once: true },
  );

  return {
    getSnapshot: store.getState,
    subscribe: store.subscribe,
    load,
    invalidate,
    connect,
    disconnect: (id: string) => write(id, ({ options }) => disableCaldavAccount(options, id)),
    reconnect: (id: string, password: string) =>
      write(id, ({ options }) => reconnectCaldavAccount(options, id, password)),
  };
}
