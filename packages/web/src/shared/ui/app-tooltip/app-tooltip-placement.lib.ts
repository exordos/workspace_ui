export type TooltipSide = "top" | "bottom" | "left" | "right";
export type TooltipAlign = "start" | "center" | "end";

interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const VIEWPORT_MARGIN = 12;
const TRIGGER_GAP = 8;
const clippingOverflow = /^(auto|scroll|hidden|clip|overlay)$/;
const sideOrder: Record<TooltipSide, readonly TooltipSide[]> = {
  bottom: ["bottom", "top", "right", "left"],
  top: ["top", "bottom", "right", "left"],
  right: ["right", "left", "bottom", "top"],
  left: ["left", "right", "bottom", "top"],
};

function viewportBounds(): Bounds {
  const { clientWidth, clientHeight } = document.documentElement;
  const width = clientWidth || window.innerWidth;
  const height = clientHeight || window.innerHeight;
  const viewport = window.visualViewport;
  const left = viewport?.offsetLeft ?? 0;
  const top = viewport?.offsetTop ?? 0;
  return {
    left: Math.max(0, left),
    top: Math.max(0, top),
    right: Math.min(width, left + (viewport?.width ?? width)),
    bottom: Math.min(height, top + (viewport?.height ?? height)),
  };
}

function visibleTriggerBounds(trigger: HTMLElement, rect: Bounds, viewport: Bounds): Bounds | null {
  const visible = {
    left: Math.max(rect.left, viewport.left),
    top: Math.max(rect.top, viewport.top),
    right: Math.min(rect.right, viewport.right),
    bottom: Math.min(rect.bottom, viewport.bottom),
  };

  for (let ancestor = trigger.parentElement; ancestor && ancestor !== document.body;) {
    const style = window.getComputedStyle(ancestor);
    const clipX = clippingOverflow.test(style.overflowX);
    const clipY = clippingOverflow.test(style.overflowY);
    if (clipX || clipY) {
      const clip = ancestor.getBoundingClientRect();
      const scaleX = ancestor.offsetWidth ? clip.width / ancestor.offsetWidth : 1;
      const scaleY = ancestor.offsetHeight ? clip.height / ancestor.offsetHeight : 1;
      const left = clip.left + ancestor.clientLeft * scaleX;
      const top = clip.top + ancestor.clientTop * scaleY;
      if (clipX) {
        visible.left = Math.max(visible.left, left);
        visible.right = Math.min(visible.right, left + ancestor.clientWidth * scaleX);
      }
      if (clipY) {
        visible.top = Math.max(visible.top, top);
        visible.bottom = Math.min(visible.bottom, top + ancestor.clientHeight * scaleY);
      }
    }
    ancestor = ancestor.parentElement;
  }

  return visible.left < visible.right && visible.top < visible.bottom ? visible : null;
}

function availableBounds(side: TooltipSide, trigger: Bounds, viewport: Bounds): Bounds {
  switch (side) {
    case "bottom":
      return { ...viewport, top: Math.max(viewport.top, trigger.bottom + TRIGGER_GAP) };
    case "top":
      return { ...viewport, bottom: Math.min(viewport.bottom, trigger.top - TRIGGER_GAP) };
    case "right":
      return { ...viewport, left: Math.max(viewport.left, trigger.right + TRIGGER_GAP) };
    case "left":
      return { ...viewport, right: Math.min(viewport.right, trigger.left - TRIGGER_GAP) };
  }
}

interface PanelSize {
  width: number;
  height: number;
  minWidth: number;
  minHeight: number;
}

function fits(bounds: Bounds, panel: PanelSize) {
  return bounds.right - bounds.left >= panel.width && bounds.bottom - bounds.top >= panel.height;
}

function chooseSpace(
  preferred: TooltipSide,
  trigger: Bounds,
  visibleTrigger: Bounds,
  viewport: Bounds,
  panel: PanelSize,
) {
  let best: { side: TooltipSide; bounds: Bounds; area: number } | null = null;
  let visibleFit: { side: TooltipSide; bounds: Bounds } | null = null;
  for (const side of sideOrder[preferred]) {
    // Prefer a panel clear of the whole trigger, even if part of the trigger is clipped.
    const clear = availableBounds(side, trigger, viewport);
    if (fits(clear, panel)) return { side, bounds: clear };

    const bounds = availableBounds(side, visibleTrigger, viewport);
    if (visibleFit === null && fits(bounds, panel)) visibleFit = { side, bounds };
    const width = bounds.right - bounds.left;
    const height = bounds.bottom - bounds.top;
    if (width < panel.minWidth || height < panel.minHeight) continue;

    const area = Math.min(width, panel.width) * Math.min(height, panel.height);
    if (best === null || area > best.area) best = { side, bounds, area };
  }
  return visibleFit ?? best;
}

function alignWithin(
  align: TooltipAlign,
  start: number,
  end: number,
  length: number,
  min: number,
  max: number,
) {
  const endAligned = end - length;
  const aligned = { start, center: (start + endAligned) / 2, end: endAligned }[align];
  return Math.max(min, Math.min(aligned, max - length));
}

function measurePanel(panel: HTMLElement): PanelSize {
  const { width, height } = panel.getBoundingClientRect();
  const style = window.getComputedStyle(panel);
  const pixels = (value: string) => Number.parseFloat(value) || 0;
  const lineHeight = pixels(style.lineHeight) || pixels(style.fontSize);
  const horizontal =
    pixels(style.paddingLeft) +
    pixels(style.paddingRight) +
    pixels(style.borderLeftWidth) +
    pixels(style.borderRightWidth);
  const vertical =
    pixels(style.paddingTop) +
    pixels(style.paddingBottom) +
    pixels(style.borderTopWidth) +
    pixels(style.borderBottomWidth);
  return {
    width,
    height,
    minWidth: Math.min(width, Math.max(1, horizontal + lineHeight)),
    minHeight: Math.min(height, Math.max(1, vertical + lineHeight)),
  };
}

export function positionTooltip(
  trigger: HTMLElement,
  panel: HTMLElement,
  preferred: TooltipSide,
  align: TooltipAlign,
) {
  const viewport = viewportBounds();
  const triggerBounds = trigger.getBoundingClientRect();
  const anchor = visibleTriggerBounds(trigger, triggerBounds, viewport);
  const bounds = {
    left: viewport.left + VIEWPORT_MARGIN,
    top: viewport.top + VIEWPORT_MARGIN,
    right: viewport.right - VIEWPORT_MARGIN,
    bottom: viewport.bottom - VIEWPORT_MARGIN,
  };
  if (!anchor || bounds.right <= bounds.left || bounds.bottom <= bounds.top) {
    panel.style.visibility = "hidden";
    return;
  }

  // Measure without the previous placement's limits, then apply the new bounds.
  const scrollTop = panel.scrollTop;
  panel.style.maxWidth = `${bounds.right - bounds.left}px`;
  panel.style.maxHeight = "none";
  const space = chooseSpace(preferred, triggerBounds, anchor, bounds, measurePanel(panel));
  if (!space) {
    panel.style.visibility = "hidden";
    return;
  }

  const { side, bounds: available } = space;
  panel.style.maxWidth = `${available.right - available.left}px`;
  panel.style.maxHeight = `${available.bottom - available.top}px`;
  const { width, height } = panel.getBoundingClientRect();
  let left = alignWithin(align, anchor.left, anchor.right, width, available.left, available.right);
  let top = alignWithin(align, anchor.top, anchor.bottom, height, available.top, available.bottom);
  switch (side) {
    case "right":
      left = available.left;
      break;
    case "left":
      left = available.right - width;
      break;
    case "bottom":
      top = available.top;
      break;
    case "top":
      top = available.bottom - height;
      break;
  }
  panel.style.left = `${left}px`;
  panel.style.top = `${top}px`;
  panel.style.visibility = "visible";
  if (panel.scrollTop !== scrollTop) panel.scrollTop = scrollTop;
}
