import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CALENDAR_AGENDA_RANGE_DAYS,
  getCalendarAgendaRange,
  getCalendarGridRange,
  getCalendarGridRanges,
} from "./calendar-ranges.lib";

const iso = (year: number, month: number, date: number, hour = 0): string =>
  new Date(year, month - 1, date, hour).toISOString();

describe("calendar ranges", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("reads the day, Monday-based week, and complete grid month including adjacent dates", () => {
    const date = new Date(2026, 9, 14, 12);
    expect(getCalendarGridRange("day", date)).toEqual({
      from: iso(2026, 10, 14),
      to: iso(2026, 10, 15),
    });
    expect(getCalendarGridRange("week", date)).toEqual({
      from: iso(2026, 10, 12),
      to: iso(2026, 10, 19),
    });
    expect(getCalendarGridRange("month", date)).toEqual({
      from: iso(2026, 9, 28),
      to: iso(2026, 11, 2),
    });
    expect(getCalendarGridRange("month", new Date(2026, 7, 17))).toEqual({
      from: iso(2026, 7, 27),
      to: iso(2026, 9, 7),
    });
  });

  it("uses the same weekly ranges as the window crosses New Year", () => {
    const date = new Date(2026, 11, 31);
    const ranges = getCalendarGridRanges("week", date);
    const moved = getCalendarGridRanges("week", new Date(2027, 0, 7));

    expect(ranges).toEqual([
      { from: iso(2026, 12, 28), to: iso(2027, 1, 4) },
      { from: iso(2026, 12, 21), to: iso(2026, 12, 28) },
      { from: iso(2027, 1, 4), to: iso(2027, 1, 11) },
      { from: iso(2026, 12, 14), to: iso(2026, 12, 21) },
      { from: iso(2027, 1, 11), to: iso(2027, 1, 18) },
    ]);
    const [active, previous, next, , afterNext] = ranges;
    expect(moved).toEqual([
      next,
      active,
      afterNext,
      previous,
      { from: iso(2027, 1, 18), to: iso(2027, 1, 25) },
    ]);
    expect(getCalendarGridRanges("day", date)).toEqual([getCalendarGridRange("day", date)]);
    expect(getCalendarGridRanges("month", date)).toEqual([getCalendarGridRange("month", date)]);
  });

  it("anchors past and upcoming chunks at now without overlapping or skipping boundaries", () => {
    const now = new Date(2026, 9, 14, 12);
    expect(CALENDAR_AGENDA_RANGE_DAYS).toBe(30);
    const past = getCalendarAgendaRange("past", now);
    const upcoming = getCalendarAgendaRange("upcoming", now);
    expect(past).toEqual({ from: iso(2026, 9, 14, 12), to: now.toISOString() });
    expect(upcoming).toEqual({ from: now.toISOString(), to: iso(2026, 11, 13, 12) });
    expect(getCalendarAgendaRange("past", now, 30)).toEqual({
      from: iso(2026, 8, 15, 12),
      to: past.from,
    });
    expect(getCalendarAgendaRange("upcoming", now, 30)).toEqual({
      from: upcoming.to,
      to: iso(2026, 12, 13, 12),
    });
  });

  it("serializes both local midnights across 23- and 25-hour calendar days", () => {
    vi.stubEnv("TZ", "America/New_York");
    expect(getCalendarGridRange("day", new Date(2026, 2, 8, 12))).toEqual({
      from: "2026-03-08T05:00:00.000Z",
      to: "2026-03-09T04:00:00.000Z",
    });
    expect(getCalendarGridRange("day", new Date(2026, 10, 1, 12))).toEqual({
      from: "2026-11-01T04:00:00.000Z",
      to: "2026-11-02T05:00:00.000Z",
    });

    const repeatedHour = new Date("2026-11-01T06:30:00.000Z");
    expect(getCalendarAgendaRange("upcoming", repeatedHour, 0, 1)).toEqual({
      from: "2026-11-01T06:30:00.000Z",
      to: "2026-11-02T06:30:00.000Z",
    });
    expect(getCalendarAgendaRange("past", repeatedHour, 0, 1)).toEqual({
      from: "2026-10-31T05:30:00.000Z",
      to: "2026-11-01T06:30:00.000Z",
    });
  });
});
