import {
  moveLocalDay,
  startOfLocalDay,
  startOfLocalWeek,
} from "~/shared/lib/local-calendar-date.lib";

export {
  localCalendarMonthDays as calendarMonthDays,
  moveLocalDay as moveCalendarDay,
  moveLocalMonth as moveCalendarMonth,
  startOfLocalDay as startOfCalendarDay,
  startOfLocalWeek as startOfCalendarWeek,
} from "~/shared/lib/local-calendar-date.lib";

export function calendarDayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

export function calendarWeekDays(date: Date): Date[] {
  const first = startOfLocalWeek(date);
  return Array.from({ length: 7 }, (_, index) => startOfLocalDay(moveLocalDay(first, index)));
}
