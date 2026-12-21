import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getLocale, setLocale } from "~/i18n/i18n";
import {
  calendarDayKey,
  calendarMonthDays,
  calendarWeekDays,
  moveCalendarMonth,
} from "../../model/calendar-dates.lib";
import { CalendarAgenda, CalendarDayAgenda } from "./calendar-agenda.ui";
import { CalendarMonth } from "./calendar-month.ui";
import { calendarEventsByDay, calendarWeekLayout } from "./calendar-schedule.lib";
import { CalendarWeek } from "./calendar-week.ui";
import type { CalendarEvent } from "../../model/calendar.types";

const at = (day: number, hours = 0, minutes = 0) => new Date(2026, 9, day, hours, minutes);

function event(id: string, startsAt: Date, endsAt: Date): CalendarEvent {
  return { id, title: id, startsAt, endsAt, calendarId: "work", color: "blue" };
}

describe("calendar period layout", () => {
  it("keeps month moves in the intended month and includes adjacent days in the month grid", () => {
    expect(moveCalendarMonth(new Date(2028, 0, 31, 10), 1)).toEqual(new Date(2028, 1, 29, 10));
    const days = calendarMonthDays(at(14));
    expect(days).toHaveLength(35);
    expect(days.at(0)).toEqual(new Date(2026, 8, 28));
    expect(days.at(-1)).toEqual(new Date(2026, 10, 1));
  });

  it("clips overnight meetings to both days and keeps midnight ends exclusive", () => {
    const halfNight = event("Evening", at(13, 23), at(14));
    const fullNight = event("Overnight", at(14, 23), at(15, 1));
    const empty = event("Empty", at(14), at(14));
    const days = calendarWeekDays(at(14));
    const byDay = calendarEventsByDay(days, [halfNight, fullNight, empty]);

    expect(byDay.get(calendarDayKey(at(13)))).toEqual([halfNight]);
    expect(byDay.get(calendarDayKey(at(14)))).toEqual([fullNight]);
    expect(byDay.get(calendarDayKey(at(15)))).toEqual([fullNight]);
    expect(byDay.get(calendarDayKey(at(16)))).toEqual([]);

    const columns = calendarWeekLayout(days, [halfNight, fullNight]);
    expect(columns[2]).toMatchObject({
      tiles: [{ event: fullNight, start: 1380, end: 1440 }],
    });
    expect(columns[3]).toMatchObject({
      tiles: [{ event: fullNight, start: 0, end: 60 }],
    });
  });

  it("packs connected overlaps across lanes and restores full width for adjacent meetings", () => {
    const events = [
      event("First", at(14, 10), at(14, 11)),
      event("Overlapping", at(14, 10, 30), at(14, 11, 30)),
      event("Transitive", at(14, 11), at(14, 12)),
      event("Adjacent", at(14, 12), at(14, 13)),
    ];
    const columns = calendarWeekLayout(calendarWeekDays(at(14)), events);

    expect(
      columns[2]?.tiles.map(({ event: meeting, lane, laneCount }) => [meeting.id, lane, laneCount]),
    ).toEqual([
      ["First", 0, 2],
      ["Overlapping", 1, 2],
      ["Transitive", 0, 2],
      ["Adjacent", 0, 1],
    ]);
  });
});

describe("calendar schedule interactions", () => {
  const originalLocale = getLocale();
  beforeEach(() => setLocale("en"));
  afterEach(() => setLocale(originalLocale));

  it("places one minute-accurate time marker across the week that contains today", () => {
    const props = { date: at(14), events: [], onSelectEvent: vi.fn(), onWeekChange: vi.fn() };
    const { container, rerender } = render(<CalendarWeek {...props} today={at(14, 12, 30)} />);
    const today = screen.getByRole("region", { name: /Wednesday, October 14/ });
    expect(today).toHaveAttribute("data-today");
    const marker = screen.getByText("Current time: 12:30").parentElement;
    if (!marker) throw new Error("Missing current time marker");
    expect(marker.parentElement).toBe(today.parentElement);
    expect(parseFloat(marker.style.insetBlockStart)).toBeCloseTo((12.5 / 24) * 100);
    expect(container.querySelector(".calendar-week [data-current]")).toBeNull();

    rerender(<CalendarWeek {...props} today={at(14)} />);
    expect(screen.getByText("Current time: 00:00")).toBeInTheDocument();
    rerender(<CalendarWeek {...props} today={at(14, 23, 59)} />);
    expect(screen.getByText("Current time: 23:59")).toBeInTheDocument();
  });

  it("shows all 24 hours on empty weeks and keeps the same scale for late meetings", () => {
    const props = { today: at(14, 12), onSelectEvent: vi.fn(), onWeekChange: vi.fn() };
    const { container, rerender } = render(<CalendarWeek {...props} date={at(14)} events={[]} />);
    const hours = () => container.querySelectorAll(".calendar-week__hour");
    expect(hours()).toHaveLength(24);
    expect(hours()[0]).toHaveTextContent("00:00");
    expect(hours()[23]).toHaveTextContent("23:00");

    const late = event("Late", at(21, 23), at(22));
    rerender(<CalendarWeek {...props} date={at(21)} events={[late]} />);
    expect(hours()).toHaveLength(24);
    const tile = screen
      .getByRole("button", { name: /^Late,/ })
      .closest<HTMLElement>(".calendar-week__event");
    if (!tile) throw new Error("Missing meeting position");
    expect(parseFloat(tile.style.insetBlockStart)).toBeCloseTo((23 / 24) * 100);
    expect(parseFloat(tile.style.blockSize)).toBeCloseTo(100 / 24);
  });

  it("exposes overflow meetings in a keyboard-accessible month menu", async () => {
    const user = userEvent.setup();
    const events = ["Design", "Planning", "Review", "Support", "Wrap-up"].map((title, index) =>
      event(title, at(14, 9 + index), at(14, 10 + index)),
    );
    const select = vi.fn();
    render(
      <CalendarMonth date={at(14)} today={at(14, 12)} events={events} onSelectEvent={select} />,
    );

    const day = screen.getByRole("region", { name: /Wednesday, October 14/ });
    expect(within(day).getByRole("button", { name: /Design/ })).toBeVisible();
    const more = within(day).getByRole("button", { name: /3 more events/ });
    more.focus();
    await user.keyboard("{Enter}");
    const review = await screen.findByRole("menuitem", { name: /Review/ });
    expect(review).toHaveFocus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(select).toHaveBeenCalledWith(events[2], more));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("switches between ongoing/upcoming meetings and past meetings and collapses groups", async () => {
    const user = userEvent.setup();
    const finished = event("Completed", at(14, 10), at(14, 11));
    const ongoing = event("Current", at(14, 12), at(14, 13));
    const future = event("Next", at(14, 14), at(14, 15));
    const select = vi.fn();
    render(
      <CalendarDayAgenda
        date={at(14)}
        today={at(14, 12, 30)}
        events={[finished, ongoing, future, event("Tomorrow", at(15, 10), at(15, 11))]}
        onSelectEvent={select}
      />,
    );

    expect(screen.getByRole("button", { name: /^Current,/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Completed,/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Tomorrow,/ })).not.toBeInTheDocument();
    expect(screen.getByText(/^Current time/)).toBeInTheDocument();
    const today = screen.getByRole("button", { name: "Today (2)" });
    await user.click(today);
    expect(today).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: /^Current,/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Past" }));
    const completed = screen.getByRole("button", { name: /^Completed,/ });
    await user.click(completed);
    expect(select).toHaveBeenCalledWith(finished, completed);
  });

  it("shows the portion of a multi-day event on the selected past day", () => {
    render(
      <CalendarDayAgenda
        date={at(14)}
        today={at(15, 12)}
        events={[
          event("Earlier", at(13, 9), at(13, 10)),
          event("Long meeting", at(13, 23), at(16, 1)),
          event("Ends at midnight", at(13, 22), at(14)),
        ]}
        onSelectEvent={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Past" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /^Long meeting,/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Earlier,/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Ends at midnight,/ })).not.toBeInTheDocument();
  });

  it("keeps sidebar tabs relative to now and delegates loading to its owner", async () => {
    const user = userEvent.setup();
    const onModeChange = vi.fn();
    const onLoadMore = vi.fn();
    const onRetry = vi.fn();
    const events = [event("Upcoming", at(15, 9), at(15, 10))];
    const props = {
      date: at(20),
      today: at(14, 12),
      events,
      mode: "upcoming" as const,
      onSelectEvent: vi.fn(),
      onModeChange,
    };
    const { rerender } = render(<CalendarAgenda {...props} onLoadMore={onLoadMore} />);

    expect(screen.getByRole("button", { name: /^Upcoming,/ })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Past" }));
    await user.click(screen.getByRole("button", { name: "Load more events" }));
    expect(onModeChange).toHaveBeenCalledWith("past");
    expect(onLoadMore).toHaveBeenCalledOnce();

    rerender(<CalendarAgenda {...props} onLoadMore={onLoadMore} loading />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading events");
    expect(screen.getByRole("button", { name: "Load more events" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^Upcoming,/ })).toBeVisible();

    rerender(<CalendarAgenda {...props} onRetry={onRetry} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load events");
    expect(screen.getByRole("button", { name: /^Upcoming,/ })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
