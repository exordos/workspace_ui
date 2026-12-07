export type CalendarWriteResult<T> =
  | { status: "confirmed"; value: T }
  | { status: "failed"; error: unknown }
  | { status: "unknown"; error: unknown }
  | { status: "stale" };
