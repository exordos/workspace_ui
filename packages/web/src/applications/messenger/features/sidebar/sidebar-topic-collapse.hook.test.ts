import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useSidebarTopicCollapse } from "./sidebar-topic-collapse.hook";

describe("useSidebarTopicCollapse", () => {
  it("recalculates the initial list on expiry and incoming messages without reopening", () => {
    vi.useFakeTimers();
    try {
      const current = { lastMessageCreatedAt: new Date().toISOString(), isDone: false };
      const expiring = {
        lastMessageCreatedAt: new Date(Date.now() - 3_600_000).toISOString(),
        isDone: false,
      };
      const { result, rerender, unmount } = renderHook(
        (topics) => useSidebarTopicCollapse(topics, 1, 1),
        { initialProps: [current, expiring] },
      );
      expect(result.current.visibleTopics).toHaveLength(2);
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(result.current.visibleTopics).toEqual([current]);
      act(() => result.current.toggleTopics());
      expect(result.current.toggleAction).toBe("collapse");
      act(() => result.current.toggleTopics());
      expect(result.current.visibleTopics).toEqual([current]);

      rerender([current, { ...expiring, lastMessageCreatedAt: new Date().toISOString() }]);
      expect(result.current.visibleTopics).toHaveLength(2);
      unmount();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
