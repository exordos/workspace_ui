import { createContext, useLayoutEffect, useRef } from "react";
import { WORKSPACE_MESSAGE_META_ANCHOR_ATTRIBUTE } from "./workspace-message-bubble-inline-meta.hook";
import type { RefObject } from "react";

export const WorkspaceBookmarkLayoutContext = createContext<"smooth" | "classic">("smooth");

const CLOCK_WIDTH = "--clock-width";
const MOVE_ID = "bookmark-move";

function fitsOneLine(anchor: HTMLElement, available: number, clock: number): boolean {
  // A range excludes both the corner float and the animated ::after reserve.
  const range = document.createRange();
  range.selectNodeContents(anchor);
  if (!range.getBoundingClientRect) return false;
  const text = range.getBoundingClientRect();
  const lineHeight = Number.parseFloat(getComputedStyle(anchor).lineHeight);
  // Match the bubble's 88% cap and the space kept for quick actions.
  const limit = Math.min(available * 0.88, available - 48);
  // Include horizontal padding, the text-to-time gap and the expanded bookmark.
  return (
    text.width > 0 &&
    text.height <= lineHeight &&
    text.width + Math.ceil(clock) + 24 + 8 + 28 <= limit
  );
}

function placeBookmark(bubble: HTMLElement, clock: number | null, animate: boolean) {
  const changed = (bubble.dataset.bookmarkSlot === "inline") !== (clock != null);
  if (!changed && clock == null) return;
  const marker =
    changed && animate && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
      ? bubble.querySelector<HTMLElement>(":scope > [data-message-starred]")
      : null;
  const before = marker?.getBoundingClientRect();
  if (clock == null) {
    delete bubble.dataset.bookmarkSlot;
    bubble.style.removeProperty(CLOCK_WIDTH);
  } else {
    bubble.style.setProperty(CLOCK_WIDTH, clock + "px");
    bubble.dataset.bookmarkSlot = "inline";
  }
  if (!marker?.animate || !before) return;
  // Capture an interrupted move before cancelling it so reversing is continuous.
  marker
    .getAnimations()
    .find((animation) => animation.id === MOVE_ID)
    ?.cancel();
  const after = marker.getBoundingClientRect();
  marker.animate(
    [
      { translate: `${before.left - after.left}px ${before.top - after.top}px` },
      { translate: "0px 0px" },
    ],
    { id: MOVE_ID, duration: 180, easing: "cubic-bezier(.2,.7,.25,1)" },
  );
}

export function useWorkspaceMessageBookmarkPlacement(
  bubbleRef: RefObject<HTMLDivElement | null>,
  enabled: boolean,
  inline: boolean,
  contentKey: string,
): void {
  const initialized = useRef(false);
  useLayoutEffect(() => {
    const bubble = bubbleRef.current;
    if (!bubble) return;
    const animate = initialized.current && enabled;
    initialized.current = enabled;
    const anchor =
      enabled && inline
        ? bubble.querySelector<HTMLElement>(
            `[data-message-body] [${WORKSPACE_MESSAGE_META_ANCHOR_ATTRIBUTE}]:only-child`,
          )
        : null;
    const meta =
      anchor && bubble.querySelector<HTMLElement>('span[data-message-meta-placement="inline"]');
    // The row wrapper uses display:contents outside selection mode.
    const wrapper = bubble.parentElement;
    const row = wrapper?.parentElement;
    if (!anchor || !meta || !wrapper || !row) {
      placeBookmark(bubble, null, animate);
      return;
    }

    const update = () => {
      const clock = meta.getBoundingClientRect().width;
      const fits = fitsOneLine(anchor, wrapper.clientWidth || row.clientWidth, clock);
      placeBookmark(bubble, fits ? clock : null, animate);
    };
    update();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", update);
      return () => window.removeEventListener("resize", update);
    }
    // Observe the available width, never the bubble growing on hover.
    const observer = new ResizeObserver(update);
    observer.observe(row);
    observer.observe(wrapper);
    observer.observe(meta);
    return () => observer.disconnect();
  }, [bubbleRef, enabled, inline, contentKey]);
}
