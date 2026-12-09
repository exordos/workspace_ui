import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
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
