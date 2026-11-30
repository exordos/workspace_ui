import React, { useEffect, useState } from "react";
import { StickerMedia } from "~/applications/messenger/features/sticker-media/sticker-media.ui";
import { stickerRuntimeKey } from "~/applications/messenger/model/stickers/sticker-workspace.repository";
import {
  getCachedStickerFirstPage,
  stickerPreviewKey,
  useStickerStore,
} from "~/applications/messenger/model/stickers/sticker.model";
import type { Sticker } from "~/applications/messenger/model/stickers/sticker.types";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { t } from "~/i18n/i18n";
import type { StickerCategory } from "~/shared/api/messenger-stickers.api";
import { Icon } from "~/shared/ui/icon";
import { SearchInput } from "~/shared/ui/search-input";
import { Select } from "~/shared/ui/select";
import type { StickerPickerProps } from "./sticker-picker.types";

// Mount the catalog for the current workspace owner.
export const StickerPicker: React.FC<StickerPickerProps> = ({
  onSelect,
  onClose,
  embedded = false,
  adminAction,
}) => {
  const owner = useWorkspaceAuthStore(() => stickerRuntimeKey());
  return (
    <WorkspaceStickerPicker
      key={owner}
      owner={owner}
      onSelect={onSelect}
      onClose={onClose}
      embedded={embedded}
      adminAction={adminAction}
    />
  );
};
// Render catalog filters, favorites, and pagination.
function WorkspaceStickerPicker({
  owner,
  onSelect,
  onClose,
  embedded,
  adminAction,
}: Readonly<StickerPickerProps & { owner: string | null }>) {
  const items = useStickerStore((s) => s.items);
  const hasPage = useStickerStore((s) => s.hasPage);
  const loading = useStickerStore((s) => s.loading);
  const loadingMore = useStickerStore((s) => s.loadingMore);
  const error = useStickerStore((s) => s.error);
  const mutationError = useStickerStore((s) => s.mutationError);
  const pending = useStickerStore((s) => s.pendingFavorites);
  const next = useStickerStore((s) => s.nextPageMarker);
  const load = useStickerStore((s) => s.loadCatalog);
  const cancelLoad = useStickerStore((s) => s.cancelLoad);
  const query = useStickerStore((s) => s.query);
  const loadMore = useStickerStore((s) => s.loadMore);
  const toggle = useStickerStore((s) => s.toggleFavorite);
  const [q, setQ] = useState("");
  const [category, setCategory] = useState<StickerCategory | undefined>();
  const [favorite, setFavorite] = useState(false);
  const search = q.trim();
  const validQuery = Array.from(search).length <= 200;
  const cached = useStickerStore((s) =>
    getCachedStickerFirstPage(s, { q: search, category, favorite }),
  );
  useEffect(() => {
    if (!validQuery) return;
    const timeout = window.setTimeout(
      () => {
        void load({ q: search, category, favorite: favorite || undefined });
      },
      search ? 250 : 0,
    );
    return () => {
      window.clearTimeout(timeout);
      cancelLoad();
    };
  }, [search, category, favorite, load, validQuery, cancelLoad]);
  const matchesQuery =
    (query.q?.trim() ?? "") === search &&
    query.category === category &&
    Boolean(query.favorite) === favorite;
  const activePage = matchesQuery && hasPage;
  const visibleItems = activePage ? items : cached?.items;
  const visibleNext = activePage ? next : cached?.nextPageMarker;
  const loadError = matchesQuery ? error : null;
  const showLoading = (matchesQuery && loadingMore) || (!visibleItems && !loadError);
  return (
    <div
      className={`flex flex-col overflow-hidden bg-bg-elevated ${embedded ? "h-[320px] w-full" : "h-[420px] w-[340px] rounded-xl border border-border-subtle shadow-lg"}`}
    >
      <div className="flex items-center gap-2 border-b border-border-subtle px-3 py-2">
        <SearchInput
          value={q}
          onChange={setQ}
          placeholder={t("sticker.searchPlaceholder")}
          ariaLabel={t("sticker.searchAriaLabel")}
          className="flex-1"
        />
        {onClose && (
          <button type="button" onClick={onClose} aria-label={t("common.close")}>
            <Icon name="close" size={18} />
          </button>
        )}
      </div>
      <div className="flex gap-2 border-b border-border-subtle p-2 text-xs">
        <button type="button" aria-pressed={!favorite} onClick={() => setFavorite(false)}>
          {t("sticker.all")}
        </button>
        <button type="button" aria-pressed={favorite} onClick={() => setFavorite(true)}>
          {t("sticker.favorites")}
        </button>
        <Select
          aria-label={t("sticker.category")}
          className="h-6! w-36! text-xs!"
          size="compact"
          value={category ?? ""}
          onValueChange={(value) =>
            setCategory(value === "gif" || value === "sticker" ? value : undefined)
          }
          options={[
            { value: "", label: t("sticker.allCategories") },
            { value: "gif", label: "GIF" },
            { value: "sticker", label: t("sticker.stickers") },
          ]}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {!validQuery ? (
          <p role="alert">{t("sticker.queryTooLong")}</p>
        ) : (
          <>
            {showLoading && <p role="status">{t("sticker.loading")}</p>}
            {loadError && (
              <div role="alert">
                {t("sticker.loadError")}{" "}
                <button
                  type="button"
                  onClick={() => {
                    void (loadError.append && next
                      ? loadMore()
                      : load({ q: search, category, favorite: favorite || undefined }));
                  }}
                >
                  {t("sticker.retryLoad")}
                </button>
              </div>
            )}
            {mutationError && <p role="alert">{t("sticker.favoriteError")}</p>}
            {visibleItems && (
              <div className="grid grid-cols-4 gap-1">
                {visibleItems.map((sticker) => (
                  <div key={sticker.id} className="relative">
                    <StickerChoice
                      key={stickerPreviewKey(sticker)}
                      sticker={sticker}
                      onSelect={() => {
                        useStickerStore.getState().rememberSelection(owner, sticker);
                        onSelect(sticker);
                      }}
                    />
                    <button
                      type="button"
                      className="absolute bottom-0 right-0 rounded bg-bg-elevated px-1"
                      aria-label={sticker.isFavorite ? t("sticker.unstar") : t("sticker.star")}
                      aria-pressed={sticker.isFavorite ?? false}
                      disabled={pending.includes(sticker.id)}
                      onClick={() => {
                        void toggle(sticker);
                      }}
                    >
                      {sticker.isFavorite ? "★" : "☆"}
                    </button>
                  </div>
                ))}
              </div>
            )}
            {!loadError && visibleItems?.length === 0 && (
              <p className="p-6 text-center text-sm text-text-muted">
                {t("sticker.noSearchResults")}
              </p>
            )}
            {visibleNext && (
              <button
                type="button"
                className="w-full p-2 text-sm"
                disabled={!activePage || loading}
                onClick={() => {
                  void loadMore();
                }}
              >
                {t("sticker.loadMore")}
              </button>
            )}
          </>
        )}
      </div>
      {adminAction}
    </div>
  );
}

function StickerChoice({
  sticker,
  onSelect,
}: Readonly<{ sticker: Sticker; onSelect: () => void }>) {
  const key = stickerPreviewKey(sticker);
  const [initialPreview] = useState(() => useStickerStore.getState().previews.get(key));
  const cached = useStickerStore((state) =>
    state.previews.get(key) === initialPreview ? initialPreview : undefined,
  );
  return (
    <button
      type="button"
      className="flex h-20 w-full items-center justify-center rounded-lg p-1 hover:bg-card-bg-active"
      aria-label={sticker.alt || sticker.title}
      onClick={onSelect}
    >
      <StickerMedia
        sticker={sticker}
        preview={cached}
        revalidatePreview
        className="flex h-full w-full items-center justify-center"
      />
    </button>
  );
}
