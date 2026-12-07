export function startOfLocalDay(date: Date): Date {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  return start;
}

export function moveLocalDay(date: Date, offset: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + offset);
  return next;
}

export function moveLocalMonth(date: Date, offset: number): Date {
  const next = new Date(date);
  next.setDate(1);
  next.setMonth(next.getMonth() + offset);
  const last = new Date(next);
  last.setMonth(last.getMonth() + 1, 0);
  next.setDate(Math.min(date.getDate(), last.getDate()));
  return next;
}

export function startOfLocalWeek(date: Date): Date {
  const weekday = (date.getDay() + 6) % 7;
  return startOfLocalDay(moveLocalDay(date, -weekday));
}

export function localDayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/** Monday-first month grid with at least five complete weeks. */
export function localCalendarMonthDays(date: Date): Date[] {
  const first = new Date(date);
  first.setDate(1);
  const start = startOfLocalWeek(first);
  const last = moveLocalMonth(first, 1);
  last.setDate(0);
  const leadingDays = (first.getDay() + 6) % 7;
  const count = Math.max(35, Math.ceil((leadingDays + last.getDate()) / 7) * 7);
  return Array.from({ length: count }, (_, index) => startOfLocalDay(moveLocalDay(start, index)));
}
