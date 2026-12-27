import { useEffect, useMemo, useState } from "react";
import {
  resolveSidebarTopicCollapseState,
  type SidebarTopicRevealLevel,
} from "./sidebar-topic-collapse.lib";
import type { MessengerTopicListItem } from "../../model/messenger.types";

export function useSidebarTopicCollapse<
  T extends Pick<MessengerTopicListItem, "isDone" | "lastMessageCreatedAt">,
>(topics: readonly T[], hours: number, minimum: number) {
  const [revealLevel, setRevealLevel] = useState<SidebarTopicRevealLevel>("collapsed");
  const [now, setNow] = useState(Date.now);
  const { expiresAt, ...state } = useMemo(
    () => resolveSidebarTopicCollapseState(topics, revealLevel, hours, minimum, now),
    [topics, revealLevel, hours, minimum, now],
  );

  // Only refresh when a visible topic ages out. Browser timers cap long delays.
  useEffect(() => {
    if (expiresAt == null) return;
    const delay = Math.min(expiresAt - Date.now(), 2_147_483_647);
    const timer = setTimeout(() => setNow(Date.now()), delay);
    return () => clearTimeout(timer);
  }, [expiresAt, now]);

  function toggleTopics() {
    if (state.toggleAction === "showMore") setRevealLevel("unfinished");
    else if (state.toggleAction === "showCompleted") setRevealLevel("all");
    else setRevealLevel("collapsed");
  }

  return { ...state, toggleTopics };
}
