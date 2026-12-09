import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSidebarWidth } from "./sidebar-width.hook";

const getBounds = () => ({ min: 200, max: Math.min(600, window.innerWidth / 2) });

describe("useSidebarWidth", () => {
  beforeEach(() => {
    localStorage.removeItem("left-test");
    localStorage.removeItem("right-test");
    vi.stubGlobal("innerWidth", 1000);
  });
  afterEach(() => {
    localStorage.removeItem("left-test");
    localStorage.removeItem("right-test");
    vi.unstubAllGlobals();
  });

  it("keeps independent widths and restores the preferred width when the window expands", () => {
    const left = renderHook(() =>
      useSidebarWidth({ storageKey: "left-test", defaultWidth: 250, getBounds }),
    );
    const right = renderHook(() =>
      useSidebarWidth({ storageKey: "right-test", defaultWidth: 300, getBounds }),
    );
    act(() => {
      left.result.current.onWidthChange(450);
      right.result.current.onWidthChange(350);
    });
    vi.stubGlobal("innerWidth", 600);
    act(() => window.dispatchEvent(new Event("resize")));
    expect(left.result.current.width).toBe(300);
    expect(localStorage.getItem("left-test")).toBe("450");
    vi.stubGlobal("innerWidth", 1000);
    act(() => window.dispatchEvent(new Event("resize")));
    expect(left.result.current.width).toBe(450);
    expect(right.result.current.width).toBe(350);
    left.unmount();
    const restored = renderHook(() =>
      useSidebarWidth({ storageKey: "left-test", defaultWidth: 250, getBounds }),
    );
    expect(restored.result.current.width).toBe(450);
  });
});
