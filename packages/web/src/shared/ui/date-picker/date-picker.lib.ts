import { startOfLocalDay } from "~/shared/lib/local-calendar-date.lib";

export {
  localCalendarMonthDays as calendarDays,
  moveLocalDay as moveDay,
  moveLocalMonth as moveMonth,
  startOfLocalDay as startOfDay,
} from "~/shared/lib/local-calendar-date.lib";

export function validDate(value: Date | null | undefined): Date | null {
  return value != null && Number.isFinite(value.getTime()) ? value : null;
}

export function dayKey(value: Date): string {
  return `${value.getFullYear()}-${value.getMonth()}-${value.getDate()}`;
}

export function monthKey(value: Date): string {
  return `${value.getFullYear()}-${value.getMonth()}`;
}

/** Bounds compare local calendar days; the caller owns time-of-day constraints. */
export function dayValue(day: Date, min?: Date, max?: Date): Date | null {
  const result = startOfLocalDay(day);
  const lower = validDate(min);
  const upper = validDate(max);
  if (lower != null && result < startOfLocalDay(lower)) return null;
  if (upper != null && result > startOfLocalDay(upper)) return null;
  return result;
}
