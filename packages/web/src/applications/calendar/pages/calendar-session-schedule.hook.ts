import { useEffect, useMemo, useState } from "react";
import {
  moveCalendarDay,
  moveCalendarMonth,
  startOfCalendarDay,
} from "../model/calendar-dates.lib";
import {
  CALENDAR_AGENDA_RANGE_DAYS,
  getCalendarAgendaRange,
  getCalendarGridRanges,
} from "../model/calendar-ranges.lib";
import { calendarEventRangeKey } from "../model/events/calendar-events.model";
import type { CalendarAgendaMode, CalendarRange } from "../model/calendar-ranges.lib";
import type { CalendarView } from "../model/calendar.types";
import type {
  CalendarEventRangeState,
  CalendarEventRecord,
} from "../model/events/calendar-events.model";
import type { CalendarRuntime } from "../runtime/calendar-runtime.lib";

interface AgendaWindow {
  mode: CalendarAgendaMode;
  pages: number;
}

function combineRangeRecords(batches: readonly (CalendarEventRangeState | undefined)[]) {
  const unique = new Map<string, CalendarEventRecord>();
  for (const batch of batches) {
    for (const event of batch?.events ?? []) unique.set(event.id, event);
  }
  return [...unique.values()];
}

function isLoading(state: CalendarEventRangeState | undefined) {
  return state == null || state.status === "idle" || state.status === "loading";
}

export function useCalendarSessionSchedule(
  model: CalendarRuntime["events"],
  ranges: ReadonlyMap<string, CalendarEventRangeState>,
) {
  const [today, setToday] = useState(() => new Date());
  const [date, setDate] = useState(() => startOfCalendarDay(today));
  const [view, setView] = useState<CalendarView>("week");
  const [showAgenda, setShowAgenda] = useState(true);
  const [agendaWindow, setAgendaWindow] = useState<AgendaWindow>({
    mode: "upcoming",
    pages: 1,
  });
  const gridRanges = useMemo(() => getCalendarGridRanges(view, date), [view, date]);
  const [gridRange] = gridRanges;
  const visibleAgenda = showAgenda && view !== "day";
  const { mode: agendaMode, pages: agendaPages } = agendaWindow;
  const dayStart = startOfCalendarDay(today);
  // Both modes cover today so the view can reclassify events without fetching again each minute.
  const agendaAnchor = (agendaMode === "past" ? moveCalendarDay(dayStart, 1) : dayStart).getTime();
  const agendaRanges = useMemo(() => {
    if (!visibleAgenda) return [];
    const anchor = new Date(agendaAnchor);
    return Array.from({ length: agendaPages }, (_, page) =>
      getCalendarAgendaRange(agendaMode, anchor, page * CALENDAR_AGENDA_RANGE_DAYS),
    );
  }, [visibleAgenda, agendaMode, agendaAnchor, agendaPages]);
  const grid = ranges.get(calendarEventRangeKey(gridRange));
  const agendaBatches = agendaRanges.map((range) => ranges.get(calendarEventRangeKey(range)));
  const failedRanges = agendaRanges.filter((_, index) => agendaBatches[index]?.status === "error");
  const agendaRecords = combineRangeRecords(agendaBatches);
  const gridRecords = useMemo(
    () =>
      view === "week"
        ? combineRangeRecords(gridRanges.map((range) => ranges.get(calendarEventRangeKey(range))))
        : (grid?.events ?? []),
    [view, gridRanges, ranges, grid],
  );

  useEffect(() => {
    const timer = setInterval(() => setToday(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);

  function changeAgendaMode(mode: CalendarAgendaMode) {
    setAgendaWindow((current) => (current.mode === mode ? current : { mode, pages: 1 }));
  }

  function goToToday() {
    const now = new Date();
    setToday(now);
    setDate(startOfCalendarDay(now));
    setAgendaWindow((current) => ({ ...current, pages: 1 }));
  }

  function navigate(direction: -1 | 1) {
    if (view === "month") setDate((current) => moveCalendarMonth(current, direction));
    else setDate((current) => moveCalendarDay(current, direction * (view === "week" ? 7 : 1)));
  }

  return {
    date,
    today,
    view,
    showAgenda,
    gridRanges,
    agendaRanges,
    gridRecords,
    agendaRecords,
    agendaMode,
    gridError: grid?.status === "error",
    agendaError: failedRanges.length > 0,
    gridLoading: isLoading(grid),
    agendaLoading: agendaBatches.some(isLoading),
    retryGrid: () => {
      void model.retryRange(gridRange);
    },
    retryAgenda: () => {
      for (const range of failedRanges) void model.retryRange(range);
    },
    loadMore: () => setAgendaWindow((current) => ({ ...current, pages: current.pages + 1 })),
    setDate,
    setView,
    navigate,
    changeAgendaMode,
    goToToday,
    toggleAgenda: () => setShowAgenda((current) => !current),
    openDay: (value: Date) => {
      setDate(value);
      setView("day");
    },
    findEvent: (id: string) =>
      gridRecords.find((event) => event.id === id) ??
      agendaRecords.find((event) => event.id === id),
  };
}

export function CalendarRangeSubscription({
  events,
  range: { from, to },
}: Readonly<{
  events: CalendarRuntime["events"];
  range: CalendarRange;
}>) {
  useEffect(() => events.openRange({ from, to }), [events, from, to]);
  return null;
}
