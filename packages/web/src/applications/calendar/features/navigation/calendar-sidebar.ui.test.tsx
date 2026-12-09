import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CalendarSidebar } from "./calendar-sidebar.ui";

const group = {
  id: "mine",
  name: "My calendars",
  defaultExpanded: true,
  calendars: [
    { id: "work", name: "Work", color: "blue" as const, eventCount: 3 },
    { id: "personal", name: "Personal", color: "green" as const, readOnly: true },
  ],
};

describe("CalendarSidebar calendar filters", () => {
  it("preserves checkbox state, calendar colors, and selection callback", () => {
    const onToggleCalendar = vi.fn();
    const props = {
      date: new Date(2026, 11, 9),
      view: "week" as const,
      groups: [group],
      onToggleCalendar,
      onDateChange: vi.fn(),
      onCreate: vi.fn(),
    };
    const { rerender } = render(
      <CalendarSidebar {...props} enabledCalendarIds={new Set(["work"])} />,
    );
    const work = screen.getByRole("checkbox", { name: /Work/ });
    const personal = screen.getByRole("checkbox", { name: /Personal/ });
    expect(work).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("Work")).toHaveAttribute("title", "Work");
    expect(screen.getByText("Work")).toHaveClass("truncate");
    expect(personal).toHaveAttribute("aria-checked", "false");
    expect(work.closest("li")).toHaveAttribute("data-calendar-color", "blue");
    fireEvent.click(personal);
    expect(onToggleCalendar).toHaveBeenCalledWith("personal");
    rerender(<CalendarSidebar {...props} enabledCalendarIds={new Set(["work", "personal"])} />);
    expect(screen.getByRole("checkbox", { name: /Personal/ })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: /My calendars/ }));
    expect(screen.queryByRole("checkbox", { name: /Work/ })).not.toBeInTheDocument();
  });
});
