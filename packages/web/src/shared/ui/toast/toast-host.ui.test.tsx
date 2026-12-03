import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetToastStateForTests, useToastStore } from "~/shared/lib/toast/toast.model";
import { ToastHost } from "./toast-host.ui";

describe("ToastHost", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetToastStateForTests();
  });

  afterEach(() => {
    resetToastStateForTests();
    vi.useRealTimers();
  });

  it("renders nothing when the queue is empty", () => {
    const { container } = render(<ToastHost />);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders error toast with alert role", () => {
    useToastStore.getState().push("Could not create folder", "error");
    render(<ToastHost />);
    expect(screen.getByTestId("toast-host")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Could not create folder");
  });

  it("removes toast after auto-dismiss", () => {
    useToastStore.getState().push("Temporary", "success");
    render(<ToastHost />);
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByTestId("toast-success-icon")).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("activates and dismisses an actionable toast with the keyboard", async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    const onSelect = vi.fn();
    useToastStore.getState().push("Could not send", "error", {
      action: { label: "Open outbox", onSelect },
    });
    render(<ToastHost />);

    await user.tab();
    const action = screen.getByRole("button", { name: "Open outbox" });
    expect(action).toHaveFocus();
    expect(action).toHaveAccessibleDescription("Could not send");
    await user.keyboard("{Enter}");

    expect(onSelect).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
