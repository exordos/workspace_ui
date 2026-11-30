import { create } from "zustand";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { MessengerApiError } from "~/shared/api/messenger-client";
import { setStickerFavorite } from "~/shared/api/messenger-stickers.api";
import type { StickerCategory, StickerListQuery } from "~/shared/api/messenger-stickers.api";
import {
  loadWorkspaceStickerPage,
  stickerRequestOptions,
  stickerRuntimeKey,
} from "./sticker-workspace.repository";
import type { Sticker, StickerPreview } from "./sticker.types";

interface StickerPage {
  items: Sticker[];
  nextPageMarker: string | null;
}

// Only the six filter combinations without a search term are cached.
type FirstPageKey = `${StickerCategory | "all"}:${boolean}`;
type StickerMediaIdentity = Pick<Sticker, "id" | "format" | "url">;

interface CachedSticker {
  sticker: Sticker;
  preview?: StickerPreview;
}

const MAX_PREVIEWS = 64;
const MAX_PREVIEW_BYTES = 32 * 1024 * 1024;

interface StickerState extends StickerPage {
  ownerKey: string | null;
  firstPages: Partial<Record<FirstPageKey, StickerPage>>;
  query: StickerListQuery;
  hasPage: boolean;
  loading: boolean;
  loadingMore: boolean;
  error: { message: string; append: boolean } | null;
  mutationError: string | null;
  pendingFavorites: readonly string[];
  revision: number;
  cachedStickers: ReadonlyMap<string, CachedSticker>;
  stickerAccessVersions: ReadonlyMap<string, number>;
  rememberPreview: (sticker: Sticker, preview: StickerPreview) => void;
  discardPreview: (sticker: StickerMediaIdentity, preview: StickerPreview) => void;
  markStickerUnavailable: (stickerId: string) => void;
  rememberSelection: (owner: string | null, sticker: Sticker) => void;
  loadCatalog: (query?: StickerListQuery) => Promise<void>;
  loadMore: () => Promise<void>;
  toggleFavorite: (sticker: Sticker) => Promise<void>;
  refresh: () => Promise<void>;
  clear: () => void;
  cancelLoad: () => void;
}
let generation = 0;
// A clear ends pending mutations even if the same runtime remains selected.
let lifecycleGeneration = 0;
let controller: AbortController | null = null;
const visitedMarkers = new Set<string>();
const emptyView = {
  items: [],
  query: {},
  nextPageMarker: null,
  hasPage: false,
  loading: false,
  loadingMore: false,
  error: null,
};
const emptyCachedStickers: ReadonlyMap<string, CachedSticker> = new Map();
const emptyStickerAccessVersions: ReadonlyMap<string, number> = new Map();
const initial = {
  ...emptyView,
  ownerKey: null,
  firstPages: {},
  mutationError: null,
  pendingFavorites: [],
  revision: 0,
  cachedStickers: emptyCachedStickers,
  stickerAccessVersions: emptyStickerAccessVersions,
};

export function getStickerAccessVersion(
  state: Pick<StickerState, "stickerAccessVersions">,
  stickerId: string,
): number {
  return state.stickerAccessVersions.get(stickerId) ?? 0;
}

export function isStickerUnavailableError(error: unknown): boolean {
  return error instanceof MessengerApiError && [401, 403, 404, 410].includes(error.status);
}

export function stickerPreviewKey(sticker: StickerMediaIdentity): string {
  return `${sticker.id}:${sticker.format}:${sticker.url}`;
}

function retainedPreviewBytes(preview?: StickerPreview): number {
  return preview ? preview.blob.size + (preview.dataUrl?.length ?? 0) * 2 : 0;
}

export function getCachedStickerForMedia(
  state: Pick<StickerState, "cachedStickers">,
  sticker: StickerMediaIdentity,
): CachedSticker | undefined {
  const cached = state.cachedStickers.get(sticker.id);
  return cached?.sticker.url === sticker.url && cached.sticker.format === sticker.format
    ? cached
    : undefined;
}

function firstPageKey(query: StickerListQuery): FirstPageKey | null {
  if (query.q?.trim() || query.uuid || query.format || query.pageLimit !== undefined) return null;
  return `${query.category ?? "all"}:${query.favorite === true}`;
}

export function getCachedStickerFirstPage(
  state: Pick<StickerState, "firstPages">,
  query: StickerListQuery,
): StickerPage | undefined {
  const key = firstPageKey(query);
  return key === null ? undefined : state.firstPages[key];
}

function stickerLoadFailure(
  error: unknown,
  append: boolean,
  revision: number,
): Partial<StickerState> {
  const status = error instanceof MessengerApiError ? error.status : null;
  const accessDenied = status === 401 || status === 403;
  return {
    loading: false,
    loadingMore: false,
    error: { message: error instanceof Error ? error.message : "Sticker request failed", append },
    ...(status === 400 ? { nextPageMarker: null } : {}),
    ...(accessDenied
      ? {
          firstPages: {},
          cachedStickers: emptyCachedStickers,
          stickerAccessVersions: emptyStickerAccessVersions,
          revision: revision + 1,
          items: [],
          hasPage: false,
          nextPageMarker: null,
        }
      : {}),
  };
}

export const useStickerStore = create<StickerState>((set, get) => {
  const rememberSticker = (entry: CachedSticker) => {
    const cachedStickers = new Map(get().cachedStickers);
    cachedStickers.delete(entry.sticker.id);
    let bytes = retainedPreviewBytes(entry.preview);
    for (const cached of cachedStickers.values()) bytes += retainedPreviewBytes(cached.preview);
    for (const [id, cached] of cachedStickers) {
      if (cachedStickers.size < MAX_PREVIEWS && bytes <= MAX_PREVIEW_BYTES) break;
      cachedStickers.delete(id);
      bytes -= retainedPreviewBytes(cached.preview);
    }
    cachedStickers.set(entry.sticker.id, entry);
    set({ cachedStickers });
  };

  const load = async (query: StickerListQuery, append: boolean) => {
    const state = get();
    const ownerKey = stickerRuntimeKey();
    if (ownerKey === null) return;
    if (append && (state.loading || !state.nextPageMarker || state.ownerKey !== ownerKey)) return;
    const key = append ? null : firstPageKey(query);
    const cached = key !== null && state.ownerKey === ownerKey ? state.firstPages[key] : undefined;
    controller?.abort();
    const request = new AbortController();
    controller = request;
    const version = ++generation;
    const marker = append ? state.nextPageMarker : null;
    if (!append) visitedMarkers.clear();
    const current = () =>
      version === generation && ownerKey === stickerRuntimeKey() && !request.signal.aborted;
    set({
      ownerKey,
      query,
      loading: true,
      loadingMore: append,
      error: null,
      ...(append
        ? {}
        : {
            items: cached?.items ?? [],
            nextPageMarker: cached?.nextPageMarker ?? null,
            hasPage: cached !== undefined,
          }),
    });
    try {
      const page = await loadWorkspaceStickerPage(
        { ...query, pageMarker: marker ?? undefined },
        request.signal,
      );
      if (!current()) return;
      checkPageMarker(page.nextPageMarker, marker);
      const byId = new Map((append ? get().items : []).map((item) => [item.id, item]));
      for (const item of page.items) byId.set(item.id, item);
      const loaded = { items: [...byId.values()], nextPageMarker: page.nextPageMarker };
      set((state) => ({
        ...loaded,
        hasPage: true,
        loading: false,
        loadingMore: false,
        ...(key === null ? {} : { firstPages: { ...state.firstPages, [key]: loaded } }),
      }));
    } catch (error) {
      if (current()) set((state) => stickerLoadFailure(error, append, state.revision));
    }
  };
  return {
    ...initial,
    rememberPreview(sticker, preview) {
      const state = get();
      if (
        preview.ownerKey === null ||
        preview.ownerKey !== stickerRuntimeKey() ||
        preview.revision !== state.revision ||
        preview.accessVersion !== getStickerAccessVersion(state, sticker.id) ||
        // The file behind a sticker UUID is immutable. Keep the first decoded preview.
        state.cachedStickers.get(sticker.id)?.preview ||
        retainedPreviewBytes(preview) > MAX_PREVIEW_BYTES
      )
        return;
      rememberSticker({ sticker, preview });
    },
    discardPreview(sticker, preview) {
      const state = get();
      if (getCachedStickerForMedia(state, sticker)?.preview !== preview) return;
      const cachedStickers = new Map(state.cachedStickers);
      cachedStickers.delete(sticker.id);
      set({ cachedStickers });
    },
    markStickerUnavailable(stickerId) {
      const state = get();
      // Keep the version independently of capacity eviction and pending downloads.
      const stickerAccessVersions = new Map(state.stickerAccessVersions);
      stickerAccessVersions.set(stickerId, getStickerAccessVersion(state, stickerId) + 1);
      const cachedStickers = new Map(state.cachedStickers);
      cachedStickers.delete(stickerId);
      set({ cachedStickers, stickerAccessVersions });
    },
    rememberSelection(owner, sticker) {
      if (owner === null || owner !== stickerRuntimeKey()) return;
      if (!get().cachedStickers.has(sticker.id)) rememberSticker({ sticker });
    },
    loadCatalog: (query = {}) => load(query, false),
    loadMore: () => load(get().query, true),
    cancelLoad() {
      controller?.abort();
      generation += 1;
      set(emptyView);
    },
    async refresh() {
      set((state) => ({
        revision: state.revision + 1,
        firstPages: {},
        cachedStickers: emptyCachedStickers,
        stickerAccessVersions: emptyStickerAccessVersions,
      }));
      await load(get().query, false);
    },
    async toggleFavorite(sticker) {
      // Serialize each card by disabling its action until the server confirms it.
      if (get().pendingFavorites.includes(sticker.id)) return;
      const owner = stickerRuntimeKey();
      const lifecycle = lifecycleGeneration;
      const current = () => owner === stickerRuntimeKey() && lifecycle === lifecycleGeneration;
      const favorite = !sticker.isFavorite;
      set((state) => ({
        pendingFavorites: [...state.pendingFavorites, sticker.id],
        mutationError: null,
      }));
      try {
        await setStickerFavorite(stickerRequestOptions(), sticker.id, favorite);
        if (!current()) return;
        set((state) => {
          const firstPages: StickerState["firstPages"] = {};
          for (const category of ["all", "gif", "sticker"] as const) {
            const key = `${category}:false` as const;
            const page = state.firstPages[key];
            if (page) firstPages[key] = { ...page, items: updateFavorite(page.items) };
          }
          // Favorites have their own server order, so reload them on the next visit.
          return { firstPages, items: updateFavorite(state.items, state.query.favorite) };
        });
        if (get().loading) await load(get().query, false);
      } catch (error) {
        if (current())
          set({
            mutationError: error instanceof Error ? error.message : "Sticker favorite failed",
          });
      } finally {
        if (current())
          set((state) => ({
            pendingFavorites: state.pendingFavorites.filter((id) => id !== sticker.id),
          }));
      }

      function updateFavorite(items: Sticker[], favoritesOnly = false): Sticker[] {
        return items.flatMap((item) => {
          if (item.id !== sticker.id) return [item];
          return favoritesOnly && !favorite ? [] : [{ ...item, isFavorite: favorite }];
        });
      }
    },
    clear() {
      controller?.abort();
      generation += 1;
      lifecycleGeneration += 1;
      set(initial);
    },
  };
});
let runtimeKey = stickerRuntimeKey();
useWorkspaceAuthStore.subscribe(() => {
  const next = stickerRuntimeKey();
  if (next !== runtimeKey) {
    runtimeKey = next;
    useStickerStore.getState().clear();
  }
});

function checkPageMarker(next: string | null, previous: string | null): void {
  if (next && (next === previous || visitedMarkers.has(next)))
    throw new Error("Repeated sticker page marker");
  if (previous) visitedMarkers.add(previous);
}
