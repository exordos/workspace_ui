import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { MessengerApiError } from "~/shared/api/messenger-client";
import {
  getCachedStickerFirstPage,
  getStickerAccessVersion,
  useStickerStore,
} from "./sticker.model";
import type { Sticker } from "./sticker.types";

const mocks = vi.hoisted(() => ({
  owner: "owner-a:1",
  load: vi.fn(),
  favorite: vi.fn(),
}));

vi.mock("./sticker-workspace.repository", () => ({
  stickerRuntimeKey: () => mocks.owner,
  stickerRequestOptions: () => ({ accessToken: "fixture" }),
  loadWorkspaceStickerPage: mocks.load,
}));
vi.mock("~/shared/api/messenger-stickers.api", () => ({ setStickerFavorite: mocks.favorite }));

const sticker: Sticker = {
  id: "11111111-1111-4111-8111-111111111111",
  title: "One",
  alt: "One",
  emoji: [],
  tags: [],
  media: {},
  reference: { kind: "workspace", stickerId: "11111111-1111-4111-8111-111111111111" },
  format: "png",
  url: "/media",
  isFavorite: false,
};

function switchOwner(owner: string): void {
  mocks.owner = owner;
  useWorkspaceAuthStore.setState({
    runtimeGeneration: useWorkspaceAuthStore.getState().runtimeGeneration + 1,
  });
}

describe("sticker runtime ownership", () => {
  beforeEach(() => {
    mocks.owner = "owner-a:1";
    mocks.load.mockReset();
    mocks.favorite.mockReset();
    useStickerStore.getState().clear();
  });

  afterEach(() => useStickerStore.getState().clear());

  it("keeps newer cached bytes when an earlier request invalidates", () => {
    const store = useStickerStore.getState();
    const oldPreview = {
      ownerKey: mocks.owner,
      revision: store.revision,
      accessVersion: 0,
      blob: new Blob(["old"]),
    };
    const newerPreview = { ...oldPreview, blob: new Blob(["newer"]) };
    store.rememberSelection(mocks.owner, sticker);
    store.rememberPreview(sticker, oldPreview);
    store.discardPreview(sticker, oldPreview);
    store.rememberPreview(sticker, newerPreview);
    store.discardPreview(sticker, oldPreview);
    store.rememberPreview(sticker, oldPreview);
    expect(useStickerStore.getState().cachedStickers.get(sticker.id)).toEqual({
      sticker,
      preview: newerPreview,
    });

    store.discardPreview(sticker, newerPreview);
    expect(useStickerStore.getState().cachedStickers.has(sticker.id)).toBe(false);
  });

  it("fills a selection added during download and rejects bytes from before an access refusal", () => {
    const store = useStickerStore.getState();
    const preview = {
      ownerKey: mocks.owner,
      revision: store.revision,
      accessVersion: 0,
      blob: new Blob(["image"]),
    };
    store.rememberSelection(mocks.owner, sticker);
    store.rememberPreview(sticker, preview);
    expect(useStickerStore.getState().cachedStickers.get(sticker.id)?.preview).toBe(preview);

    store.markStickerUnavailable(sticker.id);
    store.rememberPreview(sticker, preview);
    expect(useStickerStore.getState().cachedStickers.has(sticker.id)).toBe(false);

    const accessVersion = getStickerAccessVersion(useStickerStore.getState(), sticker.id);
    store.rememberPreview(sticker, { ...preview, accessVersion });
    expect(useStickerStore.getState().cachedStickers.get(sticker.id)?.preview?.accessVersion).toBe(
      accessVersion,
    );
  });

  it("drops cached media on runtime change and ignores writes from the old runtime", () => {
    const store = useStickerStore.getState();
    const oldPreview = {
      ownerKey: mocks.owner,
      revision: store.revision,
      accessVersion: 0,
      blob: new Blob(["old"]),
    };
    store.rememberPreview(sticker, oldPreview);
    expect(useStickerStore.getState().cachedStickers.get(sticker.id)?.preview).toBe(oldPreview);

    switchOwner("owner-b:2");
    switchOwner("owner-a:3");
    store.rememberPreview(sticker, oldPreview);
    expect(useStickerStore.getState().cachedStickers.size).toBe(0);
  });

  it("caches empty pages and keeps pagination and searches out of cached filter results", async () => {
    const second = { ...sticker, id: "22222222-2222-4222-8222-222222222222" };
    mocks.load
      .mockResolvedValueOnce({ items: [sticker], nextPageMarker: "page-2" })
      .mockResolvedValueOnce({ items: [second], nextPageMarker: null })
      .mockResolvedValueOnce({ items: [], nextPageMarker: null })
      .mockResolvedValueOnce({ items: [second], nextPageMarker: null });
    const store = useStickerStore.getState();
    await store.loadCatalog();
    await store.loadMore();
    expect(useStickerStore.getState().items).toEqual([sticker, second]);
    await store.loadCatalog({ category: "gif" });
    await store.loadCatalog({ q: "second" });
    store.cancelLoad();

    const state = useStickerStore.getState();
    expect(getCachedStickerFirstPage(state, {})).toEqual({
      items: [sticker],
      nextPageMarker: "page-2",
    });
    expect(getCachedStickerFirstPage(state, { category: "gif" })).toEqual({
      items: [],
      nextPageMarker: null,
    });
    expect(getCachedStickerFirstPage(state, { q: "second" })).toBeUndefined();
  });

  it("retains the page across a transient refresh error and drops it when access is denied", async () => {
    mocks.load
      .mockResolvedValueOnce({ items: [sticker], nextPageMarker: null })
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new MessengerApiError("forbidden", 403, null));
    const store = useStickerStore.getState();
    await store.loadCatalog();
    await store.loadCatalog();
    expect(useStickerStore.getState().items).toEqual([sticker]);
    await store.loadCatalog();
    expect(useStickerStore.getState().items).toEqual([]);
    expect(getCachedStickerFirstPage(useStickerStore.getState(), {})).toBeUndefined();
  });

  it("updates cached stars only after confirmation and invalidates cached favorite lists", async () => {
    mocks.load
      .mockResolvedValueOnce({ items: [sticker], nextPageMarker: null })
      .mockResolvedValueOnce({ items: [], nextPageMarker: null });
    mocks.favorite.mockResolvedValueOnce(undefined);
    const store = useStickerStore.getState();
    await store.loadCatalog();
    await store.loadCatalog({ favorite: true });
    store.cancelLoad();

    const change = store.toggleFavorite(sticker);
    expect(getCachedStickerFirstPage(useStickerStore.getState(), {})?.items[0]?.isFavorite).toBe(
      false,
    );
    await change;
    const state = useStickerStore.getState();
    expect(getCachedStickerFirstPage(state, {})?.items[0]?.isFavorite).toBe(true);
    expect(getCachedStickerFirstPage(state, { favorite: true })).toBeUndefined();
  });

  it("ignores a catalog response after switching away and back to the same owner", async () => {
    let finish!: (value: unknown) => void;
    mocks.load.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const pending = useStickerStore.getState().loadCatalog();
    switchOwner("owner-b:2");
    switchOwner("owner-a:3");
    finish({ items: [sticker], nextPageMarker: null });
    await pending;
    expect(useStickerStore.getState().items).toEqual([]);
    expect(useStickerStore.getState().loading).toBe(false);
  });

  it("does not apply a favorite response or pending state to a new runtime", async () => {
    let finish!: () => void;
    mocks.favorite.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    useStickerStore.setState({ items: [sticker] });
    const pending = useStickerStore.getState().toggleFavorite(sticker);
    expect(useStickerStore.getState().pendingFavorites).toEqual([sticker.id]);
    switchOwner("owner-b:2");
    switchOwner("owner-a:3");
    useStickerStore.setState({ items: [sticker] });
    finish();
    await pending;
    expect(useStickerStore.getState().items[0]?.isFavorite).toBe(false);
    expect(useStickerStore.getState().pendingFavorites).toEqual([]);
  });

  it("ignores a favorite response after clearing the same runtime", async () => {
    let finish!: () => void;
    mocks.favorite.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    const pending = useStickerStore.getState().toggleFavorite(sticker);
    useStickerStore.getState().clear();
    useStickerStore.setState({ items: [sticker], pendingFavorites: [sticker.id] });
    finish();
    await pending;
    expect(useStickerStore.getState().items[0]?.isFavorite).toBe(false);
    expect(useStickerStore.getState().pendingFavorites).toEqual([sticker.id]);
  });

  it("keeps the newer search when an earlier request resolves last", async () => {
    let finish!: (value: unknown) => void;
    mocks.load.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    mocks.load.mockResolvedValueOnce({ items: [], nextPageMarker: null });
    const old = useStickerStore.getState().loadCatalog({ q: "old" });
    await useStickerStore.getState().loadCatalog({ q: "new" });
    finish({ items: [sticker], nextPageMarker: null });
    await old;
    expect(useStickerStore.getState().query.q).toBe("new");
    expect(useStickerStore.getState().items).toEqual([]);
  });
});
