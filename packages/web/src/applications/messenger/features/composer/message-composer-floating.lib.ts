/**
 * Floating popover positioning for emoji, schedule, and saved-snippet menus.
 */
import { computeFloatingPickerPosition } from "~/shared/lib/floating-panel-position.lib";
import type { CSSProperties } from "react";

export function getFloatingPickerStyle(
  anchor: HTMLElement | null,
  pickerWidth: number,
  pickerHeight: number,
  { fitHeight = false }: { fitHeight?: boolean } = {},
): CSSProperties {
  if (typeof window === "undefined") return {};
  const { left, top, width, height } = computeFloatingPickerPosition({
    anchorRect: anchor?.getBoundingClientRect() ?? null,
    pickerWidth,
    pickerHeight,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    fitHeight,
  });
  return fitHeight ? { left, top, width, height } : { left, top, width };
}
