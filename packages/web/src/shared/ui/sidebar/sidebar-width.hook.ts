import { useEffect, useState } from "react";

export interface SidebarWidthBounds {
  min: number;
  max: number;
}

export interface SidebarWidthOptions {
  /** Stable key for this panel; use a different key for each independent width. */
  storageKey: string;
  defaultWidth: number;
  getBounds: () => SidebarWidthBounds;
}

function loadWidth(storageKey: string, defaultWidth: number): number {
  try {
    const value = window.localStorage.getItem(storageKey);
    if (value !== null && value.trim() !== "" && Number.isFinite(Number(value)))
      return Number(value);
  } catch {
    // Width remains usable when storage is unavailable.
  }
  return defaultWidth;
}

export function useSidebarWidth({ storageKey, defaultWidth, getBounds }: SidebarWidthOptions) {
  const [stored, setStored] = useState(() => ({
    key: storageKey,
    value: loadWidth(storageKey, defaultWidth),
  }));
  const [, updateViewport] = useState(0);
  useEffect(() => {
    const update = () => updateViewport(window.innerWidth);
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  const bounds = getBounds();
  const preferred = stored.key === storageKey ? stored.value : loadWidth(storageKey, defaultWidth);
  const clamp = (width: number) => Math.min(bounds.max, Math.max(bounds.min, Math.round(width)));
  const onWidthChange = (width: number) => {
    const value = clamp(width);
    setStored({ key: storageKey, value });
    try {
      window.localStorage.setItem(storageKey, String(value));
    } catch {
      // Width remains usable when storage is unavailable.
    }
  };
  return { width: clamp(preferred), min: bounds.min, max: bounds.max, onWidthChange };
}
