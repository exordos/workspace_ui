import {
  moveLocalDay,
  startOfLocalDay,
  startOfLocalWeek,
} from "~/shared/lib/local-calendar-date.lib";

export {
  localCalendarMonthDays as calendarMonthDays,
  localDayKey as calendarDayKey,
  moveLocalDay as moveCalendarDay,
  moveLocalMonth as moveCalendarMonth,
  startOfLocalDay as startOfCalendarDay,
  startOfLocalWeek as startOfCalendarWeek,
} from "~/shared/lib/local-calendar-date.lib";

export function calendarWeekDays(date: Date): Date[] {
  const first = startOfLocalWeek(date);
  return Array.from({ length: 7 }, (_, index) => startOfLocalDay(moveLocalDay(first, index)));
}
