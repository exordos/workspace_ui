import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  stickerRequestOptions,
  stickerRuntimeKey,
} from "~/applications/messenger/model/stickers/sticker-workspace.repository";
import {
  getCachedStickerForMedia,
  getStickerAccessVersion,
  isStickerUnavailableError,
  stickerPreviewKey,
  useStickerStore,
} from "~/applications/messenger/model/stickers/sticker.model";
import type {
  Sticker,
  StickerPreview,
} from "~/applications/messenger/model/stickers/sticker.types";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { t } from "~/i18n/i18n";
import { downloadSticker } from "~/shared/api/messenger-stickers.api";
import { createLogger } from "~/shared/lib/logger";
import { createDisplayableBlobUrl } from "~/shared/lib/media-display-url.lib";

const mediaLog = createLogger("sticker-media");

// Load and display authenticated sticker media for the active workspace.
export function StickerMedia({
  sticker,
  className,
  style,
  retryEnabled = false,
  cacheMode,
  initialAccessVersion,
  loadingPlaceholder,
}: Readonly<{
  sticker: Sticker;
  retryEnabled?: boolean;
  className?: string;
  style?: React.CSSProperties;
  cacheMode?: "reuse" | "revalidate";
  initialAccessVersion?: number;
  loadingPlaceholder?: React.ReactElement;
}>) {
  const ownerKey = useWorkspaceAuthStore(() => stickerRuntimeKey());
  const revision = useStickerStore((state) => state.revision);
  const { id, url: mediaUrl, format } = sticker;
  const accessVersion = useStickerStore((state) => getStickerAccessVersion(state, id));
  const preview = useStickerStore((state) =>
    cacheMode ? getCachedStickerForMedia(state, sticker)?.preview : undefined,
  );
  const revalidatePreview = cacheMode === "revalidate";
  const mediaKey = `${ownerKey}:${revision}:${stickerPreviewKey(sticker)}`;
  const [request, setRequest] = useState(() => ({
    mediaKey,
    version: initialAccessVersion ?? accessVersion,
    attempt: 0,
  }));
  const currentRequest = request.mediaKey === mediaKey ? request : undefined;
  const attempt = currentRequest?.attempt ?? 0;
  const version = currentRequest?.version ?? initialAccessVersion ?? accessVersion;
  const retry = () => setRequest({ mediaKey, version: accessVersion, attempt: attempt + 1 });
  const key = `${mediaKey}:${version}:${attempt}`;
  const [state, setState] = useState<{
    key: string;
    url?: string;
    error?: boolean;
    loaded?: string | StickerPreview;
    pendingPreview?: StickerPreview;
  }>({ key });
  const url = state.key === key ? state.url : undefined;
  // Keep the mounted URL when the image publishes a shared preview.
  const cachedPreview = url == null && attempt === 0 ? preview : undefined;
  const src = cachedPreview ? cachedPreview.dataUrl : url;
  const source = src ?? cachedPreview;
  const loaded = source != null && state.key === key && state.loaded === source;
  const error = version !== accessVersion || (state.key === key && state.error === true);
  const container = useRef<HTMLSpanElement>(null);
  const attachCachedImage = useCallback(
    (image: HTMLImageElement | null) => {
      if (!image || !cachedPreview || cachedPreview.dataUrl) return;
      // Each rendered image owns its URL independently of the cached bytes.
      const url = URL.createObjectURL(cachedPreview.blob);
      image.src = url;
      return () => URL.revokeObjectURL(url);
    },
    [cachedPreview],
  );
  useEffect(() => {
    if (error || (cachedPreview && !revalidatePreview)) return;
    const controller = new AbortController();
    const urls: string[] = [];
    const isCurrent = () => {
      const store = useStickerStore.getState();
      return (
        !controller.signal.aborted &&
        ownerKey === stickerRuntimeKey() &&
        revision === store.revision &&
        version === getStickerAccessVersion(store, id)
      );
    };
    let started = false;
    const start = () => {
      if (started) return;
      started = true;
      void (async () => {
        try {
          const blob = await downloadSticker(stickerRequestOptions(controller.signal), {
            id,
            media: { url: mediaUrl, format },
          });
          // Picker previews revalidate via the authenticated download. The file bytes are immutable.
          if (cachedPreview || !isCurrent()) return;
          const url = await createDisplayableBlobUrl(blob, urls);
          if (!isCurrent()) {
            for (const objectUrl of urls) URL.revokeObjectURL(objectUrl);
            return;
          }
          setState({
            key,
            url,
            pendingPreview: cacheMode
              ? {
                  blob,
                  dataUrl: url.startsWith("data:") ? url : undefined,
                  ownerKey,
                  revision,
                  accessVersion: version,
                }
              : undefined,
          });
        } catch (error) {
          if (!isCurrent()) return;
          const inaccessible = isStickerUnavailableError(error);
          if (cachedPreview && !inaccessible) return;

          mediaLog.warn("Sticker download failed");
          setState({ key, error: true });
          if (inaccessible) useStickerStore.getState().markStickerUnavailable(id);
        }
      })();
    };
    const observer =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(
            (entries) => {
              if (entries.some((entry) => entry.isIntersecting)) {
                start();
                observer?.disconnect();
              }
            },
            { rootMargin: "160px" },
          );
    if (observer && container.current) observer.observe(container.current);
    else start();
    return () => {
      controller.abort();
      observer?.disconnect();
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, [
    cachedPreview,
    error,
    format,
    id,
    key,
    mediaUrl,
    ownerKey,
    revalidatePreview,
    revision,
    version,
    cacheMode,
  ]);
  let status = loaded ? "ready" : "loading";
  let content = loadingPlaceholder ?? <span role="status">{t("sticker.loading")}</span>;
  if (error) {
    status = "unavailable";
    content = (
      <span
        className={`flex w-full flex-col items-center justify-center gap-2 text-center text-sm text-text-muted ${retryEnabled ? "px-2 pb-6" : ""}`}
      >
        <span role="img" aria-label={t("sticker.unavailable")}>
          {t("sticker.unavailable")}
        </span>
        {retryEnabled && (
          <button
            type="button"
            className="rounded px-2 py-1 text-accent hover:bg-card-bg-active"
            onClick={retry}
          >
            {t("sticker.retryLoad")}
          </button>
        )}
      </span>
    );
  } else if (source != null) {
    const showPlaceholder = loadingPlaceholder != null && !loaded;
    content = (
      <>
        {showPlaceholder ? loadingPlaceholder : null}
        <img
          key={key}
          ref={attachCachedImage}
          src={src}
          alt={sticker.alt}
          width={sticker.media.width}
          height={sticker.media.height}
          className="max-h-full max-w-full object-contain"
          style={{
            maxHeight: style?.maxHeight,
            ...(showPlaceholder ? { visibility: "hidden", position: "absolute" } : undefined),
          }}
          loading={cachedPreview || loadingPlaceholder ? "eager" : "lazy"}
          draggable={false}
          onLoad={() => {
            const pending = state.key === key ? state.pendingPreview : undefined;
            setState({ key, url, loaded: source });
            if (pending) useStickerStore.getState().rememberPreview(sticker, pending);
          }}
          onError={() => {
            mediaLog.warn("Sticker image decoding failed");
            if (cachedPreview && revalidatePreview) retry();
            else setState({ key, error: true });
            if (cachedPreview) useStickerStore.getState().discardPreview(sticker, cachedPreview);
          }}
        />
      </>
    );
  }
  return (
    <span ref={container} className={className} style={style} data-sticker-media-status={status}>
      {content}
    </span>
  );
}
