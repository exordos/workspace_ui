import React, { useEffect, useState } from "react";
import { StickerMedia } from "~/applications/messenger/features/sticker-media/sticker-media.ui";
import { stickerCatalogRepository } from "~/applications/messenger/model/stickers/sticker-catalog.api";
import { stickerRuntimeKey } from "~/applications/messenger/model/stickers/sticker-workspace.repository";
import {
  isStickerUnavailableError,
  useStickerStore,
} from "~/applications/messenger/model/stickers/sticker.model";
import type { StickerCatalogRepository } from "~/applications/messenger/model/stickers/sticker.repository";
import type {
  Sticker,
  StickerReference,
} from "~/applications/messenger/model/stickers/sticker.types";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { t } from "~/i18n/i18n";

interface StickerMessageProps {
  reference: StickerReference;
  loadEnabled?: boolean;
  repository?: StickerCatalogRepository;
}

const DEFAULT_FRAME_SIZE = { width: 160, aspectRatio: 1 };
const MAX_FRAME_SIZE = 240;

function stickerFrameSize(media?: Sticker["media"]) {
  const { width, height } = media ?? {};
  if (
    width == null ||
    height == null ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return undefined;
  }

  const scale = Math.min(1, MAX_FRAME_SIZE / Math.max(width, height));
  return { width: width * scale, aspectRatio: width / height };
}

function StickerPlaceholder({
  status,
}: Readonly<{ status: "loading" | "unavailable" }>): React.ReactElement {
  const label = status === "loading" ? t("sticker.loading") : t("sticker.unavailable");

  return (
    <div
      className="flex h-full w-full flex-col items-center justify-center gap-2 rounded-xl bg-card-bg px-2 text-center text-text-muted"
      data-sticker-status={status}
      role={status === "loading" ? "status" : "img"}
      aria-label={label}
    >
      <span className="text-4xl" aria-hidden>
        🎨
      </span>
      <span className="text-xs">{label}</span>
    </div>
  );
}

export function StickerMessage({
  reference,
  loadEnabled = true,
  repository = stickerCatalogRepository,
}: Readonly<StickerMessageProps>): React.ReactElement {
  const owner = useWorkspaceAuthStore(() => stickerRuntimeKey());
  const revision = useStickerStore((state) => state.revision);
  const { stickerId } = reference;
  const key = `${owner}:${revision}:${stickerId}`;
  const [firstRender] = useState(() => ({
    key,
    sticker: useStickerStore.getState().cachedStickers.get(stickerId)?.sticker,
  }));
  const initial = firstRender.key === key ? firstRender : undefined;
  const useCached = initial?.sticker != null;
  const cachedSticker = useStickerStore((store) =>
    useCached ? store.cachedStickers.get(stickerId)?.sticker : undefined,
  );
  const [lookup, setLookup] = useState<{ key: string; sticker: Sticker | null }>();
  const [decoded, setDecoded] = useState<{ key: string; size: typeof DEFAULT_FRAME_SIZE }>();

  useEffect(() => {
    if (!loadEnabled) return;

    const controller = new AbortController();
    void (async () => {
      let sticker: Sticker | null;
      let unavailable: boolean;
      try {
        sticker = await repository.resolve(reference, controller.signal);
        unavailable = sticker == null;
      } catch (error) {
        unavailable = isStickerUnavailableError(error);
        sticker =
          !unavailable && useCached
            ? (useStickerStore.getState().cachedStickers.get(stickerId)?.sticker ?? null)
            : null;
      }
      const store = useStickerStore.getState();
      if (controller.signal.aborted || owner !== stickerRuntimeKey() || revision !== store.revision)
        return;
      if (unavailable) store.markStickerUnavailable(stickerId);
      setLookup({ key, sticker });
    })();
    return () => controller.abort();
  }, [key, loadEnabled, owner, reference, repository, revision, stickerId, useCached]);

  const resolvedSticker = lookup?.key === key ? lookup.sticker : cachedSticker;
  const sticker = loadEnabled ? resolvedSticker : null;
  // Keep the opening dimensions stable for cached stickers during revalidation.
  const catalogSize =
    stickerFrameSize(initial?.sticker?.media) ?? stickerFrameSize(resolvedSticker?.media);
  const frameSize =
    catalogSize ?? (decoded?.key === key ? decoded.size : undefined) ?? DEFAULT_FRAME_SIZE;

  return (
    <div
      className="relative max-w-full overflow-hidden rounded-xl [&:has([data-sticker-media-status=unavailable])]:min-h-28 [&:has([data-sticker-media-status=unavailable])]:min-w-[min(100%,7rem)]"
      style={frameSize}
      data-sticker-message="true"
      data-sticker-load-enabled={loadEnabled}
      data-sticker-id={sticker?.id}
      data-sticker-status={sticker ? "ready" : undefined}
    >
      {sticker ? (
        <StickerMedia
          sticker={sticker}
          cacheMode="reuse"
          retryEnabled
          loadingPlaceholder={<StickerPlaceholder status="loading" />}
          className="absolute inset-0 flex items-center justify-center"
          onImageLoad={
            catalogSize
              ? undefined
              : ({ naturalWidth, naturalHeight }) => {
                  const size = stickerFrameSize({ width: naturalWidth, height: naturalHeight });
                  if (size) setDecoded({ key, size });
                }
          }
        />
      ) : (
        <StickerPlaceholder status={sticker === undefined ? "loading" : "unavailable"} />
      )}
    </div>
  );
}
