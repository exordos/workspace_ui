import { useLayoutEffect, useRef } from "react";

export function useMembersAnchor<Element extends HTMLElement>(onMembersScroll?: () => void) {
  const anchorRef = useRef<Element>(null);

  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    const viewport = anchor?.parentElement;
    if (onMembersScroll == null || anchor == null || viewport == null) return;

    // Both member lists are last in their scroll area. Clamping keeps short lists fully visible.
    viewport.scrollTop +=
      anchor.getBoundingClientRect().top -
      viewport.getBoundingClientRect().top -
      viewport.clientTop;
    onMembersScroll();
  }, [onMembersScroll]);

  return anchorRef;
}
