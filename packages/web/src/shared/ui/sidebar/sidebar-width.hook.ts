import { useEffect, useMemo, useState } from "react";
import { localStore } from "~/shared/lib/local-store";

export interface SidebarWidthBounds {
  min: number;
  max: number;
}

export interface SidebarWidthOptions {
  /** Stable key for this panel; use a different key for each independent width. */
  storageKey: string;
  defaultWidth?: number;
  getBounds: () => SidebarWidthBounds;
}

export function useSidebarWidth({ storageKey, defaultWidth, getBounds }: SidebarWidthOptions) {
  // Keep the absence of a user preference distinct from a saved pixel width.
  const widths = useMemo(
    () =>
      localStore.define({
        key: storageKey,
        scope: "global",
        defaults: { width: defaultWidth ?? null },
        format: "text",
        serialize: ({ width }) => String(width),
        parse: (raw) => ({
          width:
            typeof raw === "string" && raw.trim() && Number.isFinite(Number(raw))
              ? Number(raw)
              : (defaultWidth ?? null),
        }),
      }),
    [storageKey, defaultWidth],
  );
  const [stored, setStored] = useState(() => ({
    key: storageKey,
    value: widths.get().width,
  }));
  const [, updateViewport] = useState(0);
  useEffect(() => {
    const update = () => updateViewport(window.innerWidth);
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  const bounds = getBounds();
  const preferred = stored.key === storageKey ? stored.value : widths.get().width;
  const clamp = (width: number) => Math.min(bounds.max, Math.max(bounds.min, Math.round(width)));
  const onWidthChange = (width: number) => {
    const value = clamp(width);
    setStored({ key: storageKey, value });
    widths.set({ width: value });
  };
  return { width: clamp(preferred ?? bounds.min), min: bounds.min, max: bounds.max, onWidthChange };
}
