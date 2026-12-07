import { createStore } from "zustand/vanilla";
import {
  createCaldavAccount,
  disableCaldavAccount,
  listCaldavAccounts,
  reconnectCaldavAccount,
} from "~/shared/api/calendar-caldav.api";
import type {
  CaldavAccountConnection,
  WorkspaceCaldavAccountDto,
} from "~/shared/api/calendar-caldav.api";
import { MessengerApiError } from "~/shared/api/messenger-client";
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

type AccountWrite = (
  request: CalendarRequestContext["options"],
) => Promise<WorkspaceCaldavAccountDto>;
const NEW_ACCOUNT = "new";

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
  const markers = new Set<string>();
  let marker: string | undefined;
  do {
    if (request.isInvalidated()) return null;
    const page = await listCaldavAccounts(request.options, { pageLimit: 100, pageMarker: marker });
    for (const account of page.items)
      accounts.set(account.uuid.toLowerCase(), safeAccount(account));
    marker = page.nextPageMarker ?? undefined;
    if (marker != null) {
      if (markers.has(marker)) throw new Error("Repeated CalDAV page marker");
      markers.add(marker);
    }
  } while (marker != null);
  return accounts;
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
  ): Promise<CalendarWriteResult<CalendarCaldavAccount>> {
    const request = captureRequest(lifetime);
    if (request == null || request.isInvalidated()) return { status: "stale" };
    if (store.getState().writing.has(key)) return { status: "failed", error: null };
    store.setState(({ writing }) => ({ writing: new Set([...writing, key]) }));
    try {
      const saved = safeAccount(await execute(request.options));
      if (!request.isSelectionCurrent() || lifetime?.aborted) return { status: "stale" };
      if (request.isInvalidated()) {
        void load();
        return { status: "unknown", error: null };
      }
      stopRead();
      store.setState(({ accounts }) => ({ accounts: new Map(accounts).set(saved.id, saved) }));
      void load();
      return { status: "confirmed", value: saved };
    } catch (error) {
      if (!request.isSelectionCurrent() || lifetime?.aborted) return { status: "stale" };
      if (
        error instanceof MessengerApiError &&
        error.status >= 400 &&
        error.status < 500 &&
        error.status !== 408
      ) {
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

  lifetime?.addEventListener("abort", stopRead, { once: true });

  return {
    getSnapshot: store.getState,
    subscribe: store.subscribe,
    load,
    invalidate,
    connect: (connection: CaldavAccountConnection) =>
      write(NEW_ACCOUNT, (options) => createCaldavAccount(options, connection)),
    disconnect: (id: string) => write(id, (options) => disableCaldavAccount(options, id)),
    reconnect: (id: string, password: string) =>
      write(id, (options) => reconnectCaldavAccount(options, id, password)),
  };
}
