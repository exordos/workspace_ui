import { describe, expect, it } from "vitest";
import { resolveSidebarTopicCollapseState } from "./sidebar-topic-collapse.lib";

const now = Date.parse("2026-03-01T10:00:00Z");
const topic = (age: number, isDone = false) => ({
  lastMessageCreatedAt: new Date(now - age * 3_600_000).toISOString(),
  isDone,
});

describe("sidebar topic activity", () => {
  it("includes the boundary and recent completed topics in sidebar order without a cap", () => {
    const topics = [topic(12), topic(25), topic(1), topic(24), topic(3, true), topic(26, true)];
    const initial = resolveSidebarTopicCollapseState(topics, "collapsed", 24, 3, now);
    expect(initial.visibleTopics).toEqual([topics[0], topics[2], topics[3], topics[4]]);
    expect(initial).toMatchObject({ hiddenCount: 1, toggleAction: "showMore" });
    const more = resolveSidebarTopicCollapseState(topics, "unfinished", 24, 3, now);
    expect(more.visibleTopics).toEqual(topics.slice(0, 5));
    expect(more).toMatchObject({ hiddenCount: 1, toggleAction: "showCompleted" });
  });

  it("fills with the newest messages before undated topics, retaining ties in list order", () => {
    const undated = { lastMessageCreatedAt: null, isDone: false };
    const topics = [undated, topic(48), topic(2), topic(48, true), topic(36, true)];
    const result = resolveSidebarTopicCollapseState(topics, "collapsed", 1, 3, now);
    expect(result.visibleTopics).toEqual([topics[1], topics[2], topics[4]]);
    expect(result.expiresAt).toBeNull();
    expect(resolveSidebarTopicCollapseState(topics, "collapsed", 1, 6, now)).toMatchObject({
      visibleTopics: topics,
      toggleAction: null,
    });
    expect(resolveSidebarTopicCollapseState([], "collapsed", 1, 1, now).visibleTopics).toEqual([]);
  });
});
