import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppTooltip } from "./app-tooltip.ui";

function renderTooltip(closeDelay?: number) {
  return render(
    <AppTooltip content="Files are stored without end-to-end encryption." closeDelay={closeDelay}>
      <button type="button" aria-describedby="existing-description">
        Chat information
      </button>
    </AppTooltip>,
  );
}

describe("AppTooltip", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.role === "tooltip" ? new DOMRect(0, 0, 320, 180) : new DOMRect(120, 80, 32, 32);
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("opens on hover, describes the actual trigger and allows reading inside the portal", () => {
    const { container } = renderTooltip();
    const button = screen.getByRole("button", { name: "Chat information" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    fireEvent.pointerEnter(button);
    const tooltip = screen.getByRole("tooltip");
    expect(button).toHaveAttribute("aria-describedby", `existing-description ${tooltip.id}`);
    expect(container).not.toContainElement(tooltip);

    fireEvent.pointerLeave(button);
    fireEvent.pointerEnter(tooltip);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(tooltip).toBeInTheDocument();
    fireEvent.pointerLeave(tooltip);
    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(button).toHaveAttribute("aria-describedby", "existing-description");
  });

  it("keeps the hint closed on click and lets the focused button scroll it on re-entry", () => {
    render(
      <AppTooltip content="Toggle" closeOnClick>
        <button type="button">Action</button>
      </AppTooltip>,
    );
    const button = screen.getByRole("button", { name: "Action" });
    fireEvent.pointerEnter(button);
    act(() => button.focus());
    fireEvent.click(button);
    expect(button).toHaveFocus();
    expect(button).not.toHaveAttribute("aria-describedby");

    // The icon changed, but the pointer never left the button.
    fireEvent.pointerEnter(button);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    fireEvent.pointerLeave(button);
    fireEvent.pointerEnter(button);
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip).toBeVisible();
    Object.defineProperties(tooltip, {
      scrollHeight: { value: 500 },
      clientHeight: { value: 100 },
    });
    fireEvent.keyDown(button, { key: "PageDown" });
    expect(tooltip.scrollTop).toBe(100);
    expect(button).toHaveFocus();

    fireEvent.pointerLeave(button);
    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("reopens from a neighbouring element if replacing the icon swallowed pointer leave", () => {
    render(
      <>
        <span>Outside</span>
        <AppTooltip content="Toggle" closeOnClick>
          <button type="button">Action</button>
        </AppTooltip>
      </>,
    );
    const button = screen.getByRole("button", { name: "Action" });
    fireEvent.pointerEnter(button);
    act(() => button.focus());
    fireEvent.click(button);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    // The old icon was detached before it could bubble a pointerout to the trigger.
    fireEvent.pointerOut(screen.getByText("Outside"), { relatedTarget: button });
    expect(screen.getByRole("tooltip")).toBeVisible();
  });

  it("uses a custom close delay and cancels it when the trigger is hovered again", () => {
    renderTooltip(500);
    const button = screen.getByRole("button", { name: "Chat information" });
    fireEvent.pointerEnter(button);
    fireEvent.pointerLeave(button);
    act(() => {
      vi.advanceTimersByTime(499);
    });
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    fireEvent.pointerEnter(button);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    fireEvent.pointerLeave(button);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("closes immediately with zero delay while preserving keyboard focus behavior", () => {
    renderTooltip(0);
    const button = screen.getByRole("button", { name: "Chat information" });
    fireEvent.pointerEnter(button);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    fireEvent.pointerLeave(button);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(0);

    act(() => button.focus());
    fireEvent.pointerEnter(button);
    fireEvent.pointerLeave(button);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    act(() => button.blur());
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("opens on keyboard focus, dismisses on Escape and releases focus normally", () => {
    renderTooltip();
    const button = screen.getByRole("button", { name: "Chat information" });
    act(() => button.focus());
    expect(screen.getByRole("tooltip")).toBeInTheDocument();

    fireEvent.keyDown(button, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(button).toHaveFocus();

    act(() => button.blur());
    act(() => button.focus());
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    act(() => button.blur());
    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("keeps the tooltip visible while its trigger has keyboard focus", () => {
    renderTooltip();
    const button = screen.getByRole("button", { name: "Chat information" });
    act(() => button.focus());
    fireEvent.pointerEnter(button);
    fireEvent.pointerLeave(button);
    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
  });

  it("scrolls overflowing content from the focused trigger without capturing Tab or Escape", () => {
    renderTooltip();
    const button = screen.getByRole("button", { name: "Chat information" });
    act(() => button.focus());
    const tooltip = screen.getByRole("tooltip");
    Object.defineProperties(tooltip, {
      scrollHeight: { value: 500 },
      clientHeight: { value: 100 },
    });
    expect(tooltip).toHaveAttribute("tabindex", "-1");

    const scrollCases = [
      ["ArrowDown", 40],
      ["PageDown", 140],
      ["ArrowUp", 100],
      ["PageUp", 0],
      ["End", 400],
      ["ArrowDown", 400],
      ["Home", 0],
    ] as const;
    for (const [key, scrollTop] of scrollCases) {
      expect(fireEvent.keyDown(button, { key })).toBe(false);
      expect(tooltip.scrollTop).toBe(scrollTop);
      expect(button).toHaveFocus();
      expect(tooltip).toBeInTheDocument();
    }
    expect(fireEvent.keyDown(button, { key: "ArrowDown", ctrlKey: true })).toBe(true);
    expect(tooltip.scrollTop).toBe(0);
    expect(fireEvent.keyDown(button, { key: "Tab" })).toBe(true);
    fireEvent.keyDown(button, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(fireEvent.keyDown(button, { key: "PageDown" })).toBe(true);
    act(() => button.blur());
    expect(button).not.toHaveFocus();
  });

  it("leaves scrolling keys alone when the panel fits or the trigger is only hovered", () => {
    renderTooltip();
    const button = screen.getByRole("button", { name: "Chat information" });
    act(() => button.focus());
    expect(fireEvent.keyDown(button, { key: "ArrowDown" })).toBe(true);
    const tooltip = screen.getByRole("tooltip");
    Object.defineProperties(tooltip, {
      scrollHeight: { value: 500 },
      clientHeight: { value: 100 },
    });
    fireEvent.pointerEnter(button);
    act(() => button.blur());
    expect(fireEvent.keyDown(button, { key: "PageDown" })).toBe(true);
    expect(tooltip.scrollTop).toBe(0);
  });

  it("aligns at the right viewport edge and flips upward when space below is limited", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      const tooltip = this.getAttribute("role") === "tooltip";
      const left = tooltip ? 0 : window.innerWidth - 36;
      const top = tooltip ? 0 : window.innerHeight - 36;
      const width = tooltip ? 320 : 32;
      const height = tooltip ? 180 : 32;
      return {
        x: left,
        y: top,
        left,
        top,
        width,
        height,
        right: left + width,
        bottom: top + height,
        toJSON: () => ({}),
      };
    });
    renderTooltip();
    fireEvent.pointerEnter(screen.getByRole("button", { name: "Chat information" }));
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip).toHaveStyle({
      left: `${window.innerWidth - 320 - 12}px`,
      top: `${window.innerHeight - 36 - 8 - 180}px`,
      visibility: "visible",
      maxWidth: `${window.innerWidth - 24}px`,
    });
  });

  it.each([
    [350, 478],
    [900, 572],
  ])("uses the side with room beside a clipped tall trigger at x=%s", (left, expectedLeft) => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.role === "tooltip"
        ? new DOMRect(0, 0, 320, 180)
        : new DOMRect(left, -200, 120, window.innerHeight + 400);
    });
    renderTooltip();
    fireEvent.pointerEnter(screen.getByRole("button", { name: "Chat information" }));

    expect(screen.getByRole("tooltip")).toHaveStyle({
      left: `${expectedLeft}px`,
      visibility: "visible",
    });
  });

  it("anchors to the visible portion inside a scroll container and follows scrolling", async () => {
    let top = -200;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.role === "tooltip") return new DOMRect(0, 0, 320, 180);
      if (this.dataset.testid === "scrollport") return new DOMRect(0, 100, 800, 400);
      return new DOMRect(5, top, window.innerWidth - 10, 800);
    });
    render(
      <div data-testid="scrollport" style={{ overflowY: "auto" }}>
        <AppTooltip content="Scrollable trigger" align="start">
          <button type="button">Details</button>
        </AppTooltip>
      </div>,
    );
    const scrollport = screen.getByTestId("scrollport");
    Object.defineProperty(scrollport, "clientHeight", { value: 400 });
    const trigger = screen.getByRole("button", { name: "Details" });
    act(() => trigger.focus());
    expect(screen.getByRole("tooltip")).toHaveStyle({ top: "508px" });

    top = -1_000;
    fireEvent.scroll(scrollport);
    await act(() => vi.advanceTimersToNextFrame());
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    top = -450;
    fireEvent.scroll(scrollport);
    await act(() => vi.advanceTimersToNextFrame());
    expect(screen.getByRole("tooltip")).toHaveStyle({ top: "358px" });
  });

  it("hides when the trigger occupies the viewport and preserves the trigger's accessible name", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.role === "tooltip"
        ? new DOMRect(0, 0, 320, 180)
        : new DOMRect(0, 0, window.innerWidth, window.innerHeight);
    });
    renderTooltip();
    const button = screen.getByRole("button", { name: "Chat information" });
    act(() => button.focus());

    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(button).toHaveAccessibleName("Chat information");
  });

  it("cleans up its portal, dismissal timer and positioning listeners on unmount", () => {
    const removeListener = vi.spyOn(window, "removeEventListener");
    const { unmount } = renderTooltip();
    const button = screen.getByRole("button", { name: "Chat information" });
    fireEvent.pointerEnter(button);
    fireEvent.pointerLeave(button);
    unmount();

    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(0);
    expect(removeListener).toHaveBeenCalledWith("resize", expect.any(Function));
    expect(removeListener).toHaveBeenCalledWith("scroll", expect.any(Function), true);
  });
});
