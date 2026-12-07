import { useEffect } from "react";
import { isWebView } from "~/shared/lib/webview";
import type { CalendarRuntime } from "../runtime/calendar-runtime.lib";

function watchWebViewCalendar(runtime: CalendarRuntime) {
  const controller = new AbortController();
  const options = { signal: controller.signal };
  let timer: ReturnType<typeof setTimeout> | undefined;

  function refreshOpen() {
    timer = undefined;
    if (!runtime.hasOpenSurface() || document.visibilityState === "hidden") return;
    // A request already in flight can reflect state from before this return.
    runtime.accounts.invalidate();
    runtime.calendars.invalidate();
    runtime.events.invalidate();
    void Promise.allSettled([
      runtime.accounts.load(),
      runtime.calendars.load(),
      runtime.events.refreshOpen(),
    ]);
  }

  function scheduleRefresh() {
    if (document.visibilityState === "hidden" || timer != null || controller.signal.aborted) return;
    timer = setTimeout(refreshOpen, 100);
  }

  window.addEventListener("focus", scheduleRefresh, options);
  window.addEventListener("online", scheduleRefresh, options);
  window.addEventListener("pageshow", scheduleRefresh, options);
  document.addEventListener("visibilitychange", scheduleRefresh, options);
  return () => {
    controller.abort();
    clearTimeout(timer);
  };
}

export function useCalendarSessionLifecycle(runtime: CalendarRuntime, runtimeGeneration: number) {
  useEffect(() => runtime.retainSurface(), [runtime]);
  useEffect(() => {
    void runtime.accounts.load();
    void runtime.calendars.load();
    void runtime.events.refreshOpen();
  }, [runtime, runtimeGeneration]);
  useEffect(() => (isWebView() ? watchWebViewCalendar(runtime) : undefined), [runtime]);
}
