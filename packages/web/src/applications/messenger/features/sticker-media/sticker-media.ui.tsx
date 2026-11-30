import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  stickerRequestOptions,
  stickerRuntimeKey,
} from "~/applications/messenger/model/stickers/sticker-workspace.repository";
import {
  stickerPreviewKey,
  useStickerStore,
} from "~/applications/messenger/model/stickers/sticker.model";
import type {
  Sticker,
  StickerPreview,
} from "~/applications/messenger/model/stickers/sticker.types";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { t } from "~/i18n/i18n";
import { MessengerApiError } from "~/shared/api/messenger-client";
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
  revalidatePreview = false,
  preview,
}: Readonly<{
  sticker: Sticker;
  retryEnabled?: boolean;
  className?: string;
  style?: React.CSSProperties;
  revalidatePreview?: boolean;
  preview?: StickerPreview;
}>) {
  const ownerKey = useWorkspaceAuthStore(() => stickerRuntimeKey());
  const revision = useStickerStore((state) => state.revision);
  const [attempt, setAttempt] = useState(0);
  const cachedPreview =
    attempt === 0 && preview?.ownerKey === ownerKey && preview.revision === revision
      ? preview
      : undefined;
  const { id, url: mediaUrl, format } = sticker;
  const previewKey = stickerPreviewKey(sticker);
  const key = `${ownerKey}:${revision}:${previewKey}:${attempt}`;
  const [state, setState] = useState<{
    key: string;
    url?: string;
    error?: boolean;
    loaded?: boolean;
    preview?: StickerPreview;
  }>({ key });
  const url = state.key === key ? state.url : undefined;
  const error = state.key === key && state.error === true;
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
    const isCurrent = () =>
      !controller.signal.aborted &&
      ownerKey === stickerRuntimeKey() &&
      revision === useStickerStore.getState().revision;
    let started = false;
    const start = () => {
      if (started) return;
      started = true;
      const expectedPreview = useStickerStore.getState().previews.get(previewKey);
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
            preview: revalidatePreview
              ? { blob, dataUrl: url.startsWith("data:") ? url : undefined, ownerKey, revision }
              : undefined,
          });
        } catch (error) {
          if (!isCurrent()) return;
          const inaccessible =
            error instanceof MessengerApiError && [401, 403, 404, 410].includes(error.status);
          if (cachedPreview && !inaccessible) return;

          mediaLog.warn("Sticker download failed");
          setState({ key, error: true });
          const store = useStickerStore.getState();
          if (inaccessible && (expectedPreview || !store.previews.has(previewKey))) {
            store.invalidatePreview({ id, url: mediaUrl, format }, expectedPreview);
          }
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
    previewKey,
    revalidatePreview,
    revision,
  ]);
  let status = "loading";
  let content = <span role="status">{t("sticker.loading")}</span>;
  if (error) {
    status = "unavailable";
    content = (
      <span
        className={`flex w-full flex-col items-center justify-center gap-2 text-center text-sm text-text-muted ${retryEnabled ? "min-h-40 pb-8" : ""}`}
      >
        <span role="img" aria-label={t("sticker.unavailable")}>
          {t("sticker.unavailable")}
        </span>
        {retryEnabled && (
          <button
            type="button"
            className="rounded px-2 py-1 text-accent hover:bg-card-bg-active"
            onClick={() => setAttempt((value) => value + 1)}
          >
            {t("sticker.retryLoad")}
          </button>
        )}
      </span>
    );
  } else if (url || cachedPreview) {
    status = state.key === key && state.loaded ? "ready" : "loading";
    content = (
      <img
        ref={cachedPreview ? attachCachedImage : undefined}
        src={cachedPreview ? cachedPreview.dataUrl : url}
        alt={sticker.alt}
        width={sticker.media.width}
        height={sticker.media.height}
        className="max-h-full max-w-full object-contain"
        style={{ maxHeight: style?.maxHeight }}
        loading={cachedPreview ? "eager" : "lazy"}
        draggable={false}
        onLoad={() => {
          const loadedPreview = state.key === key ? state.preview : undefined;
          setState({ key, url, loaded: true, preview: loadedPreview });
          if (!cachedPreview && loadedPreview)
            useStickerStore.getState().rememberPreview(sticker, loadedPreview);
        }}
        onError={() => {
          mediaLog.warn("Sticker image decoding failed");
          if (cachedPreview) {
            if (revalidatePreview) setAttempt((value) => value + 1);
            else setState({ key, error: true });
            useStickerStore.getState().invalidatePreview(sticker, cachedPreview);
          } else {
            setState({ key, error: true });
          }
        }}
      />
    );
  }
  return (
    <span ref={container} className={className} style={style} data-sticker-media-status={status}>
      {content}
    </span>
  );
}
