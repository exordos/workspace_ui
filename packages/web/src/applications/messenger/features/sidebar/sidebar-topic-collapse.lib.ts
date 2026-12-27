import type { MessengerTopicListItem } from "../../model/messenger.types";

export type SidebarTopicRevealLevel = "collapsed" | "unfinished" | "all";

export type SidebarTopicToggleAction = "showMore" | "showCompleted" | "collapse";

type Topic = Pick<MessengerTopicListItem, "isDone" | "lastMessageCreatedAt">;

// Unread, muted and completed groups can put newer messages below older ones.
// Choose by message time, then filter the original list to preserve its order.
function initialTopics<T extends Topic>(
  topics: readonly T[],
  hours: number,
  minimum: number,
  now: number,
) {
  const windowMs = hours * 3_600_000;
  const selected = new Set<T>();
  const older: { topic: T; time: number }[] = [];
  let expiresAt = Infinity;

  for (const topic of topics) {
    const time = topic.lastMessageCreatedAt ? Date.parse(topic.lastMessageCreatedAt) : NaN;
    if (time >= now - windowMs) {
      selected.add(topic);
      expiresAt = Math.min(expiresAt, time + windowMs + 1);
    } else {
      older.push({ topic, time: Number.isFinite(time) ? time : -Infinity });
    }
  }

  if (selected.size < minimum) {
    older.sort((a, b) => b.time - a.time);
    for (const { topic } of older) {
      selected.add(topic);
      if (selected.size >= minimum) break;
    }
  }

  // At the minimum, an expiring topic stays visible as one of the newest.
  return { selected, expiresAt: selected.size > minimum ? expiresAt : null };
}

export function resolveSidebarTopicCollapseState<T extends Topic>(
  topics: readonly T[],
  revealLevel: SidebarTopicRevealLevel,
  hours: number,
  minimum: number,
  now: number,
) {
  const { selected, expiresAt } = initialTopics(topics, hours, minimum, now);
  let hiddenUnfinished = 0;
  let hiddenCompleted = 0;
  const visibleTopics = topics.filter((topic) => {
    if (selected.has(topic) || revealLevel === "all") return true;
    if (!topic.isDone && revealLevel === "unfinished") return true;
    if (topic.isDone) hiddenCompleted++;
    else hiddenUnfinished++;
    return false;
  });
  const expanded = visibleTopics.length > selected.size;
  let toggleAction: SidebarTopicToggleAction | null = null;
  if (hiddenUnfinished > 0) toggleAction = "showMore";
  else if (hiddenCompleted > 0) toggleAction = "showCompleted";
  else if (expanded) toggleAction = "collapse";

  return {
    expanded,
    expiresAt,
    hiddenCount: hiddenUnfinished || hiddenCompleted,
    toggleAction,
    visibleTopics,
  };
}
