import { useLayoutEffect, useRef, useState } from "react";
import { observeFloatingPickerLayout } from "~/shared/lib/floating-panel-position.lib";
import {
  createTextareaMirror,
  getTextareaClientBounds,
  syncTextareaMirror,
} from "./message-composer-textarea-mirror.lib";
import type { CSSProperties, RefObject } from "react";

const CARET_GAP = 4;
const VIEWPORT_MARGIN = 8;

const supportsComposerCaretLayout =
  typeof Range !== "undefined" && typeof Range.prototype.getBoundingClientRect === "function";

function getSuggestionPosition(
  textarea: HTMLTextAreaElement,
  mirror: HTMLDivElement,
  range: Range,
  panel: HTMLDivElement,
  view: Window,
) {
  const bounds = getTextareaClientBounds(textarea);
  if (textarea.selectionStart !== textarea.selectionEnd || bounds.height <= 0) return null;

  syncTextareaMirror(mirror, textarea, bounds);
  if (mirror.firstChild == null) return null;
  range.setStart(mirror.firstChild, textarea.selectionStart);
  range.collapse(true);
  const caret = range.getBoundingClientRect();
  const viewport = view.visualViewport;
  const viewportLeft = viewport?.offsetLeft ?? 0;
  const viewportTop = viewport?.offsetTop ?? 0;
  const viewportRight = viewportLeft + (viewport?.width ?? view.innerWidth);
  const viewportBottom = viewportTop + (viewport?.height ?? view.innerHeight);
  if (
    caret.height <= 0 ||
    caret.left < Math.max(bounds.left, viewportLeft) ||
    caret.left > Math.min(bounds.right, viewportRight) ||
    caret.bottom <= Math.max(bounds.top, viewportTop) ||
    caret.top >= Math.min(bounds.bottom, viewportBottom)
  ) {
    return null;
  }

  const top = Math.max(caret.top, bounds.top, viewportTop);
  const bottom = Math.min(caret.bottom, bounds.bottom, viewportBottom);
  const above = top - CARET_GAP - viewportTop - VIEWPORT_MARGIN;
  const below = viewportBottom - VIEWPORT_MARGIN - bottom - CARET_GAP;
  const rootFontSize = Number.parseFloat(
    view.getComputedStyle(view.document.documentElement).fontSize,
  );
  const panelHeight = panel.scrollHeight + panel.offsetHeight - panel.clientHeight;
  const placeAbove = above >= Math.min(panelHeight, 12 * rootFontSize) || above >= below;
  const maxHeight = placeAbove ? above : below;
  const maxWidth = viewportRight - viewportLeft - VIEWPORT_MARGIN * 2;
  if (maxHeight <= 0 || maxWidth <= 0) return null;

  const maxLeft = viewportRight - VIEWPORT_MARGIN - Math.min(panel.offsetWidth, maxWidth);
  const left = Math.min(Math.max(caret.left, viewportLeft + VIEWPORT_MARGIN), maxLeft);
  return {
    left,
    top: placeAbove ? top - CARET_GAP : bottom + CARET_GAP,
    placeAbove,
    maxHeight,
    maxWidth,
  };
}

type SuggestionPosition = ReturnType<typeof getSuggestionPosition>;

export function useComposerSuggestionPosition(
  textareaRef: RefObject<HTMLTextAreaElement | null>,
  panelRef: RefObject<HTMLDivElement | null>,
  open: boolean,
  value: string,
): CSSProperties | undefined {
  const [position, setPosition] = useState<SuggestionPosition>(null);
  const updatePositionRef = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    const panel = panelRef.current;
    if (!supportsComposerCaretLayout || !open || textarea == null || panel == null) return;

    const document = textarea.ownerDocument;
    const view = document.defaultView;
    if (view == null) return;
    const mirror = createTextareaMirror(textarea);
    // Keep the draft out of page selection and find-in-page while measuring its layout.
    mirror.style.visibility = "hidden";
    const range = document.createRange();
    const updatePosition = () => {
      const next = getSuggestionPosition(textarea, mirror, range, panel, view);
      setPosition((previous) =>
        previous?.left === next?.left &&
        previous?.top === next?.top &&
        previous?.placeAbove === next?.placeAbove &&
        previous?.maxHeight === next?.maxHeight &&
        previous?.maxWidth === next?.maxWidth
          ? previous
          : next,
      );
    };
    updatePositionRef.current = updatePosition;
    const stop = observeFloatingPickerLayout(textarea, panel, updatePosition);
    document.addEventListener("selectionchange", updatePosition);
    view.visualViewport?.addEventListener("resize", updatePosition);
    view.visualViewport?.addEventListener("scroll", updatePosition);
    return () => {
      stop();
      document.removeEventListener("selectionchange", updatePosition);
      view.visualViewport?.removeEventListener("resize", updatePosition);
      view.visualViewport?.removeEventListener("scroll", updatePosition);
      mirror.remove();
      updatePositionRef.current = null;
    };
  }, [open, panelRef, textareaRef]);

  useLayoutEffect(() => {
    updatePositionRef.current?.();
  }, [value]);

  if (!supportsComposerCaretLayout) return undefined;
  return {
    position: "fixed",
    bottom: "auto",
    margin: 0,
    visibility: position == null ? "hidden" : undefined,
    left: position?.left,
    top: position?.top,
    maxWidth: position?.maxWidth,
    maxHeight: position == null ? undefined : `min(12rem, ${position.maxHeight}px)`,
    transform: position?.placeAbove ? "translateY(-100%)" : undefined,
  };
}
