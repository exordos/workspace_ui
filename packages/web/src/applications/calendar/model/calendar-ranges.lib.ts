import {
  calendarMonthDays,
  calendarWeekDays,
  moveCalendarDay,
  startOfCalendarDay,
} from "./calendar-dates.lib";
import type { CalendarView } from "./calendar.types";

export interface CalendarRange {
  from: string;
  to: string;
}

export type CalendarAgendaMode = "upcoming" | "past";

export const CALENDAR_AGENDA_RANGE_DAYS = 30;
export const CALENDAR_WEEK_BUFFER = 2;

export function getCalendarGridRange(view: CalendarView, date: Date): CalendarRange {
  const startOfDay = startOfCalendarDay(date);
  if (view === "day") {
    const end = startOfCalendarDay(moveCalendarDay(startOfDay, 1));
    return { from: startOfDay.toISOString(), to: end.toISOString() };
  }

  const days = view === "month" ? calendarMonthDays(date) : calendarWeekDays(date);
  const first = days[0] ?? startOfDay;
  const last = days.at(-1) ?? first;
  const end = startOfCalendarDay(moveCalendarDay(last, 1));

  return { from: first.toISOString(), to: end.toISOString() };
}

export function getCalendarGridRanges(
  view: CalendarView,
  date: Date,
): readonly [active: CalendarRange, ...adjacent: CalendarRange[]] {
  const active = getCalendarGridRange(view, date);
  if (view !== "week") return [active];

  const adjacent: CalendarRange[] = [];
  for (let distance = 1; distance <= CALENDAR_WEEK_BUFFER; distance++) {
    adjacent.push(
      getCalendarGridRange(view, moveCalendarDay(date, -7 * distance)),
      getCalendarGridRange(view, moveCalendarDay(date, 7 * distance)),
    );
  }
  return [active, ...adjacent];
}

export function getCalendarAgendaRange(
  mode: CalendarAgendaMode,
  now: Date,
  offsetDays = 0,
  days = CALENDAR_AGENDA_RANGE_DAYS,
): CalendarRange {
  if (!Number.isInteger(offsetDays) || offsetDays < 0 || !Number.isInteger(days) || days < 1) {
    throw new RangeError("Calendar agenda requires a nonnegative offset and a positive day count");
  }

  const direction = mode === "upcoming" ? 1 : -1;
  const nearer = offsetDays === 0 ? now : moveCalendarDay(now, direction * offsetDays);
  const farther = moveCalendarDay(now, direction * (offsetDays + days));

  return mode === "upcoming"
    ? { from: nearer.toISOString(), to: farther.toISOString() }
    : { from: farther.toISOString(), to: nearer.toISOString() };
}
