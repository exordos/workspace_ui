import {
  calendarDayKey,
  moveCalendarDay,
  startOfCalendarDay,
} from "../../model/calendar-dates.lib";
import type { CalendarEvent } from "../../model/calendar.types";

export interface CalendarScheduleProps {
  date: Date;
  today: Date;
  events: readonly CalendarEvent[];
  selectedEventId?: string;
  onSelectEvent: (event: CalendarEvent, trigger: HTMLButtonElement) => void;
}

export interface CalendarGridProps extends CalendarScheduleProps {
  onSelectDate?: (date: Date) => void;
}

interface CalendarInterval {
  event: CalendarEvent;
  start: number;
  end: number;
}

export interface CalendarWeekTile extends CalendarInterval {
  lane: number;
  laneCount: number;
}

export interface CalendarWeekColumn {
  day: Date;
  allDay: readonly CalendarEvent[];
  tiles: readonly CalendarWeekTile[];
}

const MINUTES_IN_DAY = 24 * 60;
const SHORTEST_TIMELINE_TILE_MINUTES = 22;

function isValidEvent(event: CalendarEvent): boolean {
  const start = event.startsAt.getTime();
  const end = event.endsAt.getTime();
  return Number.isFinite(start) && Number.isFinite(end) && start < end;
}

export function orderedCalendarEvents(events: readonly CalendarEvent[]): CalendarEvent[] {
  return events
    .filter(isValidEvent)
    .sort(
      (a, b) =>
        a.startsAt.getTime() - b.startsAt.getTime() ||
        a.endsAt.getTime() - b.endsAt.getTime() ||
        a.id.localeCompare(b.id),
    );
}

export function calendarEventsByDay(
  days: readonly Date[],
  events: readonly CalendarEvent[],
): Map<string, CalendarEvent[]> {
  const ordered = orderedCalendarEvents(events);
  return new Map(
    days.map((date) => {
      const start = startOfCalendarDay(date);
      const next = startOfCalendarDay(moveCalendarDay(start, 1));
      const dayEvents = ordered.filter((event) => event.startsAt < next && event.endsAt > start);
      return [calendarDayKey(start), dayEvents];
    }),
  );
}

export function calendarClockMinutes(date: Date): number {
  return date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60;
}

function timelineInterval(event: CalendarEvent, day: Date, nextDay: Date): CalendarInterval {
  const start = event.startsAt <= day ? 0 : calendarClockMinutes(event.startsAt);
  let end = event.endsAt >= nextDay ? MINUTES_IN_DAY : calendarClockMinutes(event.endsAt);

  // A repeated clock hour can put a later instant before its start on the local time axis.
  if (end < start) {
    end = start + (event.endsAt.getTime() - event.startsAt.getTime()) / 60_000;
  }

  const visualEnd = Math.min(MINUTES_IN_DAY, Math.max(end, start + SHORTEST_TIMELINE_TILE_MINUTES));
  return {
    event,
    start: Math.min(start, MINUTES_IN_DAY - SHORTEST_TIMELINE_TILE_MINUTES),
    end: visualEnd,
  };
}

function layoutTimelineIntervals(intervals: CalendarInterval[]): CalendarWeekTile[] {
  // Adjacent meetings can share a lane. A connected group keeps equal lane widths.
  intervals.sort((a, b) => a.start - b.start || b.end - a.end);
  const placed: CalendarWeekTile[] = [];
  let group: Omit<CalendarWeekTile, "laneCount">[] = [];
  let laneEnds: number[] = [];
  let groupEnd = 0;

  function finishGroup() {
    for (const tile of group) placed.push({ ...tile, laneCount: laneEnds.length });
    group = [];
    laneEnds = [];
  }

  for (const interval of intervals) {
    if (interval.start >= groupEnd && group.length > 0) finishGroup();
    const freeLane = laneEnds.findIndex((end) => end <= interval.start);
    const lane = freeLane === -1 ? laneEnds.length : freeLane;
    laneEnds[lane] = interval.end;
    group.push({ ...interval, lane });
    groupEnd = Math.max(groupEnd, interval.end);
  }

  finishGroup();
  return placed;
}

export function calendarWeekLayout(
  days: readonly Date[],
  events: readonly CalendarEvent[],
): { columns: CalendarWeekColumn[]; firstHour: number; lastHour: number } {
  const byDay = calendarEventsByDay(days, events);
  let firstHour = 9;
  let lastHour = 21;

  const columns = days.map((day) => {
    const nextDay = startOfCalendarDay(moveCalendarDay(day, 1));
    const allDay: CalendarEvent[] = [];
    const timed: CalendarInterval[] = [];

    for (const event of byDay.get(calendarDayKey(day)) ?? []) {
      if (event.allDay) {
        allDay.push(event);
        continue;
      }

      const interval = timelineInterval(event, day, nextDay);
      timed.push(interval);
      firstHour = Math.min(firstHour, Math.floor(interval.start / 60));
      lastHour = Math.max(lastHour, Math.ceil(interval.end / 60));
    }

    return { day, allDay, tiles: layoutTimelineIntervals(timed) };
  });

  return { columns, firstHour, lastHour };
}

export function formatCalendarEventTime(
  event: CalendarEvent,
  formatter: Intl.DateTimeFormat,
): string {
  if (event.startsAt.getTime() === event.endsAt.getTime()) {
    return formatter.format(event.startsAt);
  }
  return formatter.formatRange(event.startsAt, event.endsAt);
}
