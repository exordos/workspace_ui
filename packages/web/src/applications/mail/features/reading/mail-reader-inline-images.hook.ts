import { useEffect, useMemo, useState } from "react";
import { isInlineRaster } from "./mail-reader-inline-images.lib";
import type { MailReaderMessage } from "./mail-reader.types";

const EMPTY_INLINE_IMAGES: ReadonlyMap<string, string | null> = new Map();

interface InlineImageRequest {
  contentIds: readonly string[];
  load: NonNullable<MailReaderMessage["loadInlineImage"]>;
}

export function useMailReaderInlineImages(
  contentIds: readonly string[],
  load: MailReaderMessage["loadInlineImage"],
  active: boolean,
): ReadonlyMap<string, string | null> {
  const request = useMemo<InlineImageRequest | undefined>(
    () => (active && load != null && contentIds.length > 0 ? { contentIds, load } : undefined),
    [active, contentIds, load],
  );
  const [results, setResults] = useState<{
    request: InlineImageRequest;
    urls: ReadonlyMap<string, string | null>;
  }>();

  useEffect(() => {
    if (request == null) return;
    const controller = new AbortController();
    const urls = new Map<string, string | null>();

    for (const contentId of new Set(request.contentIds)) {
      void (async () => {
        let url: string | null = null;
        try {
          const blob = await request.load(contentId, controller.signal);
          if (!controller.signal.aborted && blob && isInlineRaster(blob)) {
            url = URL.createObjectURL(blob);
          }
        } catch {
          // A failed inline image keeps its alternative text.
        }
        if (controller.signal.aborted) return;
        urls.set(contentId, url);
        setResults({ request, urls: new Map(urls) });
      })();
    }

    return () => {
      controller.abort();
      for (const url of urls.values()) if (url) URL.revokeObjectURL(url);
    };
  }, [request]);

  return results != null && results.request === request ? results.urls : EMPTY_INLINE_IMAGES;
}
