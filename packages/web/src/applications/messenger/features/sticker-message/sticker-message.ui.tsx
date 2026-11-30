import React, { useEffect, useState } from "react";
import { StickerMedia } from "~/applications/messenger/features/sticker-media/sticker-media.ui";
import { stickerCatalogRepository } from "~/applications/messenger/model/stickers/sticker-catalog.api";
import { stickerRuntimeKey } from "~/applications/messenger/model/stickers/sticker-workspace.repository";
import {
  stickerPreviewKey,
  useStickerStore,
} from "~/applications/messenger/model/stickers/sticker.model";
import type { StickerCatalogRepository } from "~/applications/messenger/model/stickers/sticker.repository";
import type {
  Sticker,
  StickerReference,
} from "~/applications/messenger/model/stickers/sticker.types";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { t } from "~/i18n/i18n";
import { MessengerApiError } from "~/shared/api/messenger-client";

interface StickerMessageProps {
  reference: StickerReference;
  loadEnabled?: boolean;
  repository?: StickerCatalogRepository;
  useSelectedPreview?: boolean;
}

type StickerMessageState =
  | { referenceKey: string; status: "loading" }
  | { referenceKey: string; status: "ready"; sticker: Sticker }
  | { referenceKey: string; status: "unavailable" };

function referenceKey(reference: StickerReference): string {
  return `workspace:${reference.stickerId}`;
}

function StickerPlaceholder({
  status,
}: Readonly<{ status: "loading" | "unavailable" }>): React.ReactElement {
  const label = status === "loading" ? t("sticker.loading") : t("sticker.unavailable");

  return (
    <div
      className="flex h-40 w-40 flex-col items-center justify-center gap-2 rounded-xl bg-card-bg text-text-muted"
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
  useSelectedPreview = false,
}: Readonly<StickerMessageProps>): React.ReactElement {
  const owner = useWorkspaceAuthStore(() => stickerRuntimeKey());
  const revision = useStickerStore((state) => state.revision);
  const currentReferenceKey = `${owner}:${revision}:${referenceKey(reference)}`;
  const [selection] = useState(() => ({
    referenceKey: currentReferenceKey,
    entry: useSelectedPreview
      ? useStickerStore
          .getState()
          .recentSelections.find(({ sticker }) => sticker.id === reference.stickerId)
      : undefined,
  }));
  const cached =
    useSelectedPreview && selection.referenceKey === currentReferenceKey
      ? selection.entry
      : undefined;
  const cachedPreview = useStickerStore((store) =>
    cached ? store.previews.get(cached.previewKey) : undefined,
  );
  const hasRecentSelection = useStickerStore(
    (store) =>
      cached != null &&
      store.recentSelections.some((entry) => entry.previewKey === cached.previewKey),
  );
  const [state, setState] = useState<StickerMessageState>({
    referenceKey: currentReferenceKey,
    status: "loading",
  });

  useEffect(() => {
    if (!loadEnabled) return;

    const controller = new AbortController();
    const isCurrent = () =>
      !controller.signal.aborted &&
      owner === stickerRuntimeKey() &&
      revision === useStickerStore.getState().revision;
    const expectedPreview = cached
      ? useStickerStore.getState().previews.get(cached.previewKey)
      : undefined;
    const invalidatePreview = () => {
      const store = useStickerStore.getState();
      if (cached && (expectedPreview || !store.previews.has(cached.previewKey))) {
        store.invalidatePreview(cached.sticker, expectedPreview);
      }
    };

    void repository
      .resolve(reference, controller.signal)
      .then((sticker) => {
        if (!isCurrent()) return;
        if (sticker == null) invalidatePreview();
        setState(
          sticker == null
            ? { referenceKey: currentReferenceKey, status: "unavailable" }
            : { referenceKey: currentReferenceKey, status: "ready", sticker },
        );
      })
      .catch((error: unknown) => {
        if (!isCurrent()) return;
        const denied =
          error instanceof MessengerApiError && [401, 403, 404, 410].includes(error.status);
        if (denied) invalidatePreview();
        const hasCachedSticker =
          cached != null &&
          useStickerStore
            .getState()
            .recentSelections.some((entry) => entry.previewKey === cached.previewKey);
        if (denied || !hasCachedSticker) {
          setState({ referenceKey: currentReferenceKey, status: "unavailable" });
        }
      });

    return () => controller.abort();
  }, [cached, currentReferenceKey, loadEnabled, owner, reference, repository, revision]);

  if (!loadEnabled) {
    return (
      <div data-sticker-message="true" data-sticker-load-enabled="false">
        <StickerPlaceholder status="unavailable" />
      </div>
    );
  }

  const effectiveState: StickerMessageState =
    state.referenceKey === currentReferenceKey
      ? state
      : { referenceKey: currentReferenceKey, status: "loading" };

  const cachedSticker =
    effectiveState.status === "loading" && hasRecentSelection ? cached?.sticker : undefined;
  const sticker = effectiveState.status === "ready" ? effectiveState.sticker : cachedSticker;
  if (sticker == null) {
    return (
      <div data-sticker-message="true" data-sticker-load-enabled="true">
        <StickerPlaceholder
          status={effectiveState.status === "unavailable" ? "unavailable" : "loading"}
        />
      </div>
    );
  }

  const preview = cached?.previewKey === stickerPreviewKey(sticker) ? cachedPreview : undefined;
  const renderedWidth = Math.min(Math.max(sticker.media.width ?? 160, 1), 240);

  return (
    <div
      className="max-w-[240px]"
      data-sticker-message="true"
      data-sticker-id={sticker.id}
      data-sticker-status="ready"
    >
      <StickerMedia
        sticker={sticker}
        preview={preview}
        retryEnabled
        className="flex max-h-[240px] max-w-[240px] rounded-xl object-contain"
        style={{ aspectRatio: sticker.media.aspectRatio, width: renderedWidth, maxHeight: 240 }}
      />
    </div>
  );
}
