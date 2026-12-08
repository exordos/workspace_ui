export const LAYOUT_SIDEBAR_WIDTH_STORAGE_KEY = "workspace-sidebar-width";
export const LAYOUT_SIDEBAR_WIDTH_DEFAULT = 299;
export const LAYOUT_SIDEBAR_WIDTH_MIN_FALLBACK = 240;
export const LAYOUT_SIDEBAR_WIDTH_MAX_FALLBACK = 720;
export const LAYOUT_SIDEBAR_WIDTH_MIN_RATIO = 0.12;
export const LAYOUT_SIDEBAR_WIDTH_MAX_RATIO = 0.4;

export interface LayoutSidebarWidthBounds {
  min: number;
  max: number;
}

function resolveViewportWidth(viewportWidth?: number): number | null {
  if (typeof viewportWidth === "number" && Number.isFinite(viewportWidth)) {
    return viewportWidth;
  }
  if (typeof window === "undefined") return null;
  return window.innerWidth;
}

export function getLayoutSidebarWidthBounds(viewportWidth?: number): LayoutSidebarWidthBounds {
  const resolvedViewportWidth = resolveViewportWidth(viewportWidth);
  if (resolvedViewportWidth == null) {
    return {
      min: LAYOUT_SIDEBAR_WIDTH_MIN_FALLBACK,
      max: LAYOUT_SIDEBAR_WIDTH_MAX_FALLBACK,
    };
  }

  const max = Math.max(
    LAYOUT_SIDEBAR_WIDTH_MIN_FALLBACK,
    Math.min(
      LAYOUT_SIDEBAR_WIDTH_MAX_FALLBACK,
      Math.round(resolvedViewportWidth * LAYOUT_SIDEBAR_WIDTH_MAX_RATIO),
    ),
  );
  const min = Math.min(
    max,
    Math.max(
      LAYOUT_SIDEBAR_WIDTH_MIN_FALLBACK,
      Math.round(resolvedViewportWidth * LAYOUT_SIDEBAR_WIDTH_MIN_RATIO),
    ),
  );

  return { min, max };
}
