import { createStore } from "zustand/vanilla";

interface MailSearchScope {
  readonly externalAccountUuid: string;
  readonly folderUuid?: string;
  readonly read?: boolean;
  readonly starred?: boolean;
}

export type MailSearchQuery = MailSearchScope &
  (
    | { readonly mode: "server"; readonly subject?: string; readonly fromAddress?: string }
    | { readonly mode: "local"; readonly text: string; readonly hasAttachments?: boolean }
  );

export interface MailSearchIntent {
  readonly key: string;
  readonly query: MailSearchQuery;
  readonly signal: AbortSignal;
}

export function createMailSearchIntent(ownerKey: string, order: string, signal?: AbortSignal) {
  const store = createStore<MailSearchIntent | null>(() => null);
  let controller: AbortController | undefined;

  function setSearchQuery(query: MailSearchQuery | null): MailSearchIntent | null {
    if (query == null || signal?.aborted) {
      controller?.abort();
      controller = undefined;
      store.setState(null, true);
      return null;
    }

    const key = JSON.stringify([
      ownerKey,
      "mail-search",
      query.externalAccountUuid,
      query.folderUuid ?? null,
      query.mode,
      query.read ?? null,
      query.starred ?? null,
      ...(query.mode === "server"
        ? [query.subject ?? null, query.fromAddress ?? null]
        : [query.text, query.hasAttachments ?? null]),
      order,
    ]);
    const current = store.getState();
    if (current?.key === key) return current;

    controller?.abort();
    controller = new AbortController();
    const next = { key, query, signal: controller.signal };
    store.setState(next, true);
    return next;
  }

  signal?.addEventListener("abort", () => setSearchQuery(null), { once: true });

  return {
    setSearchQuery,
    getSearchIntent: store.getState,
    subscribeSearchIntent(listener: () => void): () => void {
      return store.subscribe(listener);
    },
    isSearchIntentCurrent(intent: MailSearchIntent): boolean {
      return store.getState() === intent && !intent.signal.aborted;
    },
  };
}
