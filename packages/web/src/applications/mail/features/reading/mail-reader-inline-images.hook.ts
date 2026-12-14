import { useEffect, useMemo, useState } from "react";
import type { MailReaderMessage } from "./mail-reader.types";

const EMPTY_INLINE_IMAGES: ReadonlyMap<string, string> = new Map();
const RASTER_TYPES = new Set(["image/avif", "image/gif", "image/jpeg", "image/png", "image/webp"]);

interface InlineImageRequest {
  contentIds: readonly string[];
  load: NonNullable<MailReaderMessage["loadInlineImage"]>;
}

export function useMailReaderInlineImages(
  contentIds: readonly string[],
  load: MailReaderMessage["loadInlineImage"],
  active: boolean,
): ReadonlyMap<string, string> {
  const request = useMemo<InlineImageRequest | undefined>(
    () => (active && load != null && contentIds.length > 0 ? { contentIds, load } : undefined),
    [active, contentIds, load],
  );
  const [results, setResults] = useState<{
    request: InlineImageRequest;
    urls: ReadonlyMap<string, string>;
  }>();

  useEffect(() => {
    if (request == null) return;
    const controller = new AbortController();
    const urls = new Map<string, string>();

    for (const contentId of new Set(request.contentIds)) {
      void (async () => {
        try {
          const blob = await request.load(contentId, controller.signal);
          if (controller.signal.aborted || !blob?.size || !RASTER_TYPES.has(blob.type)) return;
          urls.set(contentId, URL.createObjectURL(blob));
          setResults({ request, urls: new Map(urls) });
        } catch {
          // A failed inline image keeps its alternative text.
        }
      })();
    }

    return () => {
      controller.abort();
      for (const url of urls.values()) URL.revokeObjectURL(url);
    };
  }, [request]);

  return results != null && results.request === request ? results.urls : EMPTY_INLINE_IMAGES;
}
