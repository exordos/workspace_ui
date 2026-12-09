import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SwitchRow } from "./topic-summary-settings-shared.ui";

describe("SwitchRow", () => {
  it("exposes its state and toggles through the row", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <SwitchRow
        label="Summary"
        description="For this project"
        checked={false}
        disabled={false}
        onChange={onChange}
      />,
    );
    const toggle = screen.getByRole("switch", { name: "Summary" });
    expect(toggle).not.toBeChecked();
    expect(toggle).toHaveAccessibleDescription("For this project");
    fireEvent.click(toggle);
    expect(onChange).toHaveBeenCalledWith(true);
    rerender(<SwitchRow label="Summary" checked disabled onChange={onChange} />);
    expect(toggle).toBeChecked();
    expect(toggle).toBeDisabled();
    fireEvent.click(toggle);
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});
