import { useEffect } from "react";
import type { CalendarRuntime } from "../runtime/calendar-runtime.lib";

export function useCalendarSessionLifecycle(runtime: CalendarRuntime, runtimeGeneration: number) {
  useEffect(() => runtime.retainSurface(), [runtime]);
  useEffect(() => {
    void runtime.accounts.load();
    void runtime.calendars.load();
    void runtime.events.refreshOpen();
  }, [runtime, runtimeGeneration]);
}
