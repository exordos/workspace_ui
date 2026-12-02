import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  stickerFromDto,
  stickerRuntimeKey,
} from "~/applications/messenger/model/stickers/sticker-workspace.repository";
import { useStickerStore } from "~/applications/messenger/model/stickers/sticker.model";
import type { StickerCatalogRepository } from "~/applications/messenger/model/stickers/sticker.repository";
import type { Sticker } from "~/applications/messenger/model/stickers/sticker.types";
import { downloadSticker } from "~/shared/api/messenger-stickers.api";
import { renderWithProviders } from "~/test/render";
import { stickerDto, stickerSession } from "~/test/sticker-contract.fixture";
import { StickerMessage } from "./sticker-message.ui";

const STICKER_ID = "11111111-1111-4111-8111-111111111111";

vi.mock("~/shared/api/messenger-stickers.api", () => ({
  downloadSticker: vi.fn(() => Promise.resolve(new Blob(["image"], { type: "image/gif" }))),
}));

beforeEach(() => {
  useStickerStore.getState().clear();
  vi.clearAllMocks();
  stickerSession();
  vi.stubGlobal("IntersectionObserver", undefined);
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:workspace-sticker");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const STICKER: Sticker = stickerFromDto({
  ...stickerDto(STICKER_ID),
  media: { ...stickerDto(STICKER_ID).media, width: 480, height: 270 },
});

function createRepository(resolve: StickerCatalogRepository["resolve"]): StickerCatalogRepository {
  return {
    list: vi.fn(() => Promise.resolve([STICKER])),
    search: vi.fn(() => Promise.resolve([STICKER])),
    resolve,
  };
}

describe("StickerMessage", () => {
  it("reuses media from a previous history mount and hides it if the sticker was deleted", async () => {
    const first = renderWithProviders(
      <StickerMessage
        reference={STICKER.reference}
        repository={createRepository(() => Promise.resolve(STICKER))}
      />,
    );
    const firstImage = await screen.findByAltText(STICKER.alt);
    fireEvent.load(firstImage);
    expect(firstImage).toBeVisible();
    expect(downloadSticker).toHaveBeenCalledOnce();
    first.unmount();

    let finishLookup!: (sticker: Sticker | null) => void;
    const resolve = vi.fn(
      () =>
        new Promise<Sticker | null>((finish) => {
          finishLookup = finish;
        }),
    );
    const { container } = renderWithProviders(
      <StickerMessage reference={STICKER.reference} repository={createRepository(resolve)} />,
    );

    const frame = container.querySelector("[data-sticker-message]");
    const image = screen.getByAltText(STICKER.alt);
    expect(frame).toHaveStyle({ width: "240px", aspectRatio: "1.7777777777777777" });
    expect(image).toHaveAttribute("src", "blob:workspace-sticker");
    expect(image).not.toBeVisible();
    fireEvent.load(image);
    expect(image).toBeVisible();
    expect(resolve).toHaveBeenCalledOnce();
    expect(downloadSticker).toHaveBeenCalledOnce();

    finishLookup(null);
    expect(await screen.findByText("Sticker unavailable")).toBeVisible();
    expect(container.querySelector("[data-sticker-message]")).toBe(frame);
    expect(frame).toHaveStyle({ width: "240px", aspectRatio: "1.7777777777777777" });
    expect(useStickerStore.getState().cachedStickers.has(STICKER.id)).toBe(false);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:workspace-sticker");
  });

  it("sizes a cold frame from catalog dimensions before the actual image loads", async () => {
    const lookup = Promise.withResolvers<Sticker>();
    const resolve = vi.fn(() => lookup.promise);

    const { container } = renderWithProviders(
      <StickerMessage reference={STICKER.reference} repository={createRepository(resolve)} />,
    );

    const frame = container.querySelector("[data-sticker-message]");
    expect(frame).toHaveStyle({ width: "160px", aspectRatio: "1" });
    expect(screen.getByRole("status")).toBeVisible();

    lookup.resolve(STICKER);
    const image = await screen.findByAltText(STICKER.alt);

    expect(resolve).toHaveBeenCalledWith(STICKER.reference, expect.any(AbortSignal));
    expect(image).toHaveAttribute("src", "blob:workspace-sticker");
    expect(image).toHaveAttribute("width", "480");
    expect(image).toHaveAttribute("height", "270");
    expect(image).not.toBeVisible();
    expect(screen.getByRole("status")).toBeVisible();
    expect(container.querySelector("[data-sticker-message]")).toBe(frame);
    expect(frame).toHaveStyle({ width: "240px", aspectRatio: "1.7777777777777777" });

    fireEvent.load(image);
    expect(image).toBeVisible();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(frame).toHaveStyle({ width: "240px", aspectRatio: "1.7777777777777777" });
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("uses decoded dimensions for an older card and applies them immediately on remount", async () => {
    const sticker = { ...STICKER, media: {} };
    const pending = Promise.withResolvers<Sticker>();
    const view = (resolve: StickerCatalogRepository["resolve"]) => (
      <StickerMessage reference={sticker.reference} repository={createRepository(resolve)} />
    );
    const first = renderWithProviders(view(() => Promise.resolve(sticker)));
    const frame = first.container.querySelector("[data-sticker-message]");
    const image = await screen.findByAltText(sticker.alt);
    expect(frame).toHaveStyle({ width: "160px", aspectRatio: "1" });

    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(480);
    vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockReturnValue(192);
    fireEvent.load(image);
    expect(frame).toHaveStyle({ width: "240px", aspectRatio: "2.5" });
    first.unmount();

    const warm = renderWithProviders(view(() => pending.promise));
    const warmFrame = warm.container.querySelector("[data-sticker-message]");
    expect(warmFrame).toHaveStyle({ width: "240px", aspectRatio: "2.5" });
    await act(() => {
      pending.resolve(sticker);
      return pending.promise;
    });
    expect(warmFrame).toHaveStyle({ width: "240px", aspectRatio: "2.5" });
    expect(downloadSticker).toHaveBeenCalledOnce();
  });

  it("removes bytes cached by another surface while a missing-card lookup was pending", async () => {
    const lookup = Promise.withResolvers<Sticker | null>();
    renderWithProviders(
      <StickerMessage
        reference={STICKER.reference}
        repository={createRepository(() => lookup.promise)}
      />,
    );
    const store = useStickerStore.getState();
    const preview = {
      ownerKey: stickerRuntimeKey(),
      revision: store.revision,
      blob: new Blob(["image"]),
    };
    act(() => store.rememberPreview(STICKER, preview));
    expect(useStickerStore.getState().cachedStickers.has(STICKER.id)).toBe(true);

    lookup.resolve(null);
    expect(await screen.findByText("Sticker unavailable")).toBeVisible();
    expect(useStickerStore.getState().cachedStickers.has(STICKER.id)).toBe(false);
  });

  it("keeps the placeholder until replacement bytes for the same sticker load", () => {
    const ownerKey = stickerRuntimeKey();
    const store = useStickerStore.getState();
    const firstPreview = {
      ownerKey,
      revision: store.revision,
      blob: new Blob(["first"], { type: "image/gif" }),
    };
    store.rememberPreview(STICKER, firstPreview);
    vi.mocked(URL.createObjectURL)
      .mockReturnValueOnce("blob:first")
      .mockReturnValueOnce("blob:next");
    const lookup = Promise.withResolvers<Sticker>();

    renderWithProviders(
      <StickerMessage
        reference={STICKER.reference}
        repository={createRepository(() => lookup.promise)}
      />,
    );
    fireEvent.load(screen.getByAltText(STICKER.alt));
    expect(screen.getByRole("img", { name: STICKER.alt })).toBeVisible();

    act(() => {
      store.discardPreview(STICKER, firstPreview);
      store.rememberPreview(STICKER, { ...firstPreview, blob: new Blob(["next"]) });
    });
    const image = screen.getByAltText(STICKER.alt);
    expect(image).toHaveAttribute("src", "blob:next");
    expect(image).not.toBeVisible();
    expect(screen.getByRole("status")).toBeVisible();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:first");

    fireEvent.load(image);
    expect(image).toBeVisible();
    expect(downloadSticker).not.toHaveBeenCalled();
  });

  it("keeps a loaded image visible when its cached data URL is unchanged", () => {
    const ownerKey = stickerRuntimeKey();
    const store = useStickerStore.getState();
    const preview = {
      ownerKey,
      revision: store.revision,
      blob: new Blob(["image"], { type: "image/gif" }),
      dataUrl: "data:image/gif;base64,aW1hZ2U=",
    };
    store.rememberPreview(STICKER, preview);
    const lookup = Promise.withResolvers<Sticker>();

    renderWithProviders(
      <StickerMessage
        reference={STICKER.reference}
        repository={createRepository(() => lookup.promise)}
      />,
    );
    const image = screen.getByAltText(STICKER.alt);
    fireEvent.load(image);

    act(() => {
      store.discardPreview(STICKER, preview);
      store.rememberPreview(STICKER, { ...preview });
    });
    expect(image).toBeVisible();
    expect(image).toHaveAttribute("src", preview.dataUrl);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("renders a safe placeholder when the repository cannot resolve a sticker", async () => {
    const repository = createRepository(vi.fn(() => Promise.resolve(null)));

    renderWithProviders(<StickerMessage reference={STICKER.reference} repository={repository} />);

    expect(await screen.findByText("Sticker unavailable")).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("does not resolve media when passive loading is disabled", () => {
    const resolve = vi.fn(() => Promise.resolve(STICKER));

    renderWithProviders(
      <StickerMessage
        reference={STICKER.reference}
        repository={createRepository(resolve)}
        loadEnabled={false}
      />,
    );

    expect(screen.getByText("Sticker unavailable")).toBeInTheDocument();
    expect(resolve).not.toHaveBeenCalled();
  });
});
