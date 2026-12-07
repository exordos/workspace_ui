const PICKER_VIEWPORT_MARGIN = 8;
const PICKER_GAP = 8;

interface PickerPositionInput {
  anchorRect: Pick<DOMRect, "left" | "top" | "bottom" | "width"> | null;
  pickerWidth: number;
  pickerHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  fitHeight?: boolean;
}

export function computeFloatingPickerPosition({
  anchorRect,
  pickerWidth,
  pickerHeight,
  viewportWidth,
  viewportHeight,
  fitHeight = false,
}: PickerPositionInput): { left: number; top: number; width: number; height: number } {
  const width = Math.min(pickerWidth, Math.max(160, viewportWidth - PICKER_VIEWPORT_MARGIN * 2));
  const availableHeight = anchorRect
    ? Math.max(anchorRect.top, viewportHeight - anchorRect.bottom) -
      PICKER_GAP -
      PICKER_VIEWPORT_MARGIN
    : viewportHeight - PICKER_VIEWPORT_MARGIN * 2;
  const height = fitHeight ? Math.max(0, Math.min(pickerHeight, availableHeight)) : pickerHeight;
  const fallbackTop = Math.max(
    PICKER_VIEWPORT_MARGIN,
    viewportHeight - height - PICKER_VIEWPORT_MARGIN,
  );
  if (anchorRect == null) {
    return { left: PICKER_VIEWPORT_MARGIN, top: fallbackTop, width, height };
  }

  const desiredLeft = anchorRect.left + anchorRect.width / 2 - width / 2;
  const maxLeft = Math.max(PICKER_VIEWPORT_MARGIN, viewportWidth - width - PICKER_VIEWPORT_MARGIN);
  const left = Math.min(Math.max(PICKER_VIEWPORT_MARGIN, desiredLeft), maxLeft);

  const topAbove = anchorRect.top - height - PICKER_GAP;
  if (topAbove >= PICKER_VIEWPORT_MARGIN) {
    return { left, top: topAbove, width, height };
  }

  const topBelow = anchorRect.bottom + PICKER_GAP;
  return {
    left,
    top: Math.min(Math.max(PICKER_VIEWPORT_MARGIN, topBelow), fallbackTop),
    width,
    height,
  };
}

export function observeFloatingPickerLayout(
  anchor: HTMLElement,
  panel: HTMLElement,
  updatePosition: () => void,
  layoutContainer?: Element | null,
): () => void {
  const view = anchor.ownerDocument.defaultView;
  updatePosition();
  const observer =
    typeof ResizeObserver === "undefined" ? null : new ResizeObserver(updatePosition);
  observer?.observe(anchor);
  observer?.observe(panel);
  if (layoutContainer) observer?.observe(layoutContainer);
  view?.addEventListener("resize", updatePosition);
  // Capture allows scroll in any ancestor of the trigger, including a dialog body.
  const onScroll = (event: Event) => {
    if (event.target instanceof Node && panel.contains(event.target)) return;
    updatePosition();
  };
  view?.addEventListener("scroll", onScroll, { capture: true, passive: true });

  return () => {
    observer?.disconnect();
    view?.removeEventListener("resize", updatePosition);
    view?.removeEventListener("scroll", onScroll, true);
  };
}
