import { screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  stickerFromDto,
  stickerRuntimeKey,
} from "~/applications/messenger/model/stickers/sticker-workspace.repository";
import {
  stickerPreviewKey,
  useStickerStore,
} from "~/applications/messenger/model/stickers/sticker.model";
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
  it("renders a selected preview before lookup completes and hides a deleted sticker", async () => {
    const ownerKey = stickerRuntimeKey();
    useStickerStore.getState().rememberPreview(STICKER, {
      ownerKey,
      revision: useStickerStore.getState().revision,
      blob: new Blob(["image"], { type: "image/gif" }),
    });
    useStickerStore.getState().rememberSelection(ownerKey, STICKER);
    let finishLookup!: (sticker: Sticker | null) => void;
    const resolve = vi.fn(
      () =>
        new Promise<Sticker | null>((finish) => {
          finishLookup = finish;
        }),
    );
    renderWithProviders(
      <StickerMessage
        reference={STICKER.reference}
        repository={createRepository(resolve)}
        useSelectedPreview
      />,
    );

    expect(screen.getByRole("img", { name: STICKER.alt })).toHaveAttribute(
      "src",
      "blob:workspace-sticker",
    );
    expect(resolve).toHaveBeenCalledOnce();
    expect(downloadSticker).not.toHaveBeenCalled();

    finishLookup(null);
    expect(await screen.findByText("Sticker unavailable")).toBeVisible();
    expect(useStickerStore.getState().recentSelections).toHaveLength(0);
    expect(useStickerStore.getState().previews.has(stickerPreviewKey(STICKER))).toBe(false);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:workspace-sticker");
  });

  it("resolves a Workspace sticker ID and renders only the sticker media", async () => {
    const resolve = vi.fn(() => Promise.resolve(STICKER));

    renderWithProviders(
      <StickerMessage reference={STICKER.reference} repository={createRepository(resolve)} />,
    );

    const image = await screen.findByRole("img", { name: STICKER.alt });

    expect(resolve).toHaveBeenCalledWith(STICKER.reference, expect.any(AbortSignal));
    expect(image).toHaveAttribute("src", "blob:workspace-sticker");
    expect(image).toHaveAttribute("width", "480");
    expect(image).toHaveAttribute("height", "270");
    expect(image.parentElement).toHaveStyle({ aspectRatio: `${16 / 9}`, width: "240px" });
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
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
