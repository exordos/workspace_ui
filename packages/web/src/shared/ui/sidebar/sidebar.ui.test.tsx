import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Sidebar } from "./sidebar.ui";

describe("Sidebar", () => {
  beforeEach(() => localStorage.removeItem("right-panel-test"));
  afterEach(() => localStorage.removeItem("right-panel-test"));
  it("renders fixed content without a resize handle", () => {
    render(
      <Sidebar as="aside" aria-label="Panel">
        Content
      </Sidebar>,
    );
    expect(screen.getByRole("complementary", { name: "Panel" })).toHaveTextContent("Content");
    expect(screen.queryByRole("slider")).not.toBeInTheDocument();
  });

  it("follows the current minimum until a user chooses a width", () => {
    vi.stubGlobal("innerWidth", 2560);
    const name = "left-panel-minimum";
    const panel = <Sidebar resize={{ name, label: "Resize" }}>Navigation</Sidebar>;
    try {
      const { unmount } = render(panel);
      const slider = screen.getByRole("slider");
      expect(slider).toHaveAttribute("aria-valuenow", "307");
      vi.stubGlobal("innerWidth", 1280);
      fireEvent.resize(window);
      expect(slider).toHaveAttribute("aria-valuenow", "240");
      expect(localStorage.getItem(name)).toBeNull();
      fireEvent.keyDown(slider, { key: "ArrowRight" });
      expect(localStorage.getItem(name)).toBe("256");
      unmount();
      render(panel);
      expect(screen.getByRole("slider")).toHaveAttribute("aria-valuenow", "256");
    } finally {
      vi.unstubAllGlobals();
      localStorage.removeItem(name);
    }
  });

  it("clamps right-side dragging and cleans up after cancellation", () => {
    const { unmount } = render(
      <Sidebar
        resize={{
          side: "right",
          label: "Resize",
          name: "right-panel-test",
          defaultWidth: 300,
          getBounds: () => ({ min: 200, max: 400 }),
        }}
      >
        Content
      </Sidebar>,
    );
    const slider = screen.getByRole("slider", { name: "Resize" });
    fireEvent(slider, new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 500 }));
    fireEvent(window, new MouseEvent("pointermove", { clientX: 100 }));
    expect(slider).toHaveAttribute("aria-valuenow", "400");
    expect(localStorage.getItem("right-panel-test")).toBe("400");
    fireEvent(window, new MouseEvent("pointercancel"));
    expect(document.body.style.cursor).toBe("");
    fireEvent(window, new MouseEvent("pointermove", { clientX: 400 }));
    expect(slider).toHaveAttribute("aria-valuenow", "400");
    unmount();
    render(
      <Sidebar
        resize={{
          name: "right-panel-test",
          label: "Resize",
          getBounds: () => ({ min: 200, max: 400 }),
        }}
      >
        Content
      </Sidebar>,
    );
    expect(screen.getByRole("slider", { name: "Resize" })).toHaveAttribute("aria-valuenow", "400");
  });
});
