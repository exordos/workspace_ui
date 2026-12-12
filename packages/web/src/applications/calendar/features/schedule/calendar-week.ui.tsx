import { useMemo } from "react";
import { useTranslation } from "~/i18n/i18n";
import { Button } from "~/shared/ui/button";
import { ScrollArea } from "~/shared/ui/scroll-area";
import {
  calendarDayKey,
  calendarWeekDays,
  moveCalendarDay,
  startOfCalendarWeek,
} from "../../model/calendar-dates.lib";
import { CALENDAR_WEEK_BUFFER } from "../../model/calendar-ranges.lib";
import { CalendarEventTile } from "./calendar-event-tile.ui";
import { calendarClockMinutes, calendarWeekLayout } from "./calendar-schedule.lib";
import { useCalendarWeekScroll } from "./calendar-week-scroll.hook";
import "./calendar-schedule.css";
import type { CalendarGridProps, CalendarWeekColumn } from "./calendar-schedule.lib";
import type { CSSProperties } from "react";

interface CalendarWeekProps extends CalendarGridProps {
  onWeekChange: (date: Date) => void;
}

export function CalendarWeek({
  date,
  today,
  events,
  selectedEventId,
  onSelectEvent,
  onSelectDate,
  onWeekChange,
}: Readonly<CalendarWeekProps>) {
  const { t, locale } = useTranslation();
  const weekStart = startOfCalendarWeek(date);
  const weekKey = calendarDayKey(weekStart);
  const weekStartTime = weekStart.getTime();
  const { current, weeks } = useMemo(() => {
    const monday = new Date(weekStartTime);
    const layout = (start: Date) => ({
      key: calendarDayKey(start),
      ...calendarWeekLayout(calendarWeekDays(start), events),
    });
    const current = layout(monday);
    const weeks = Array.from({ length: 2 * CALENDAR_WEEK_BUFFER + 1 }, (_, index) => {
      const offset = index - CALENDAR_WEEK_BUFFER;
      return offset === 0 ? current : layout(moveCalendarDay(monday, offset * 7));
    });
    return { current, weeks };
  }, [weekStartTime, events]);

  const { activeWeekRef, bodyRef, surfaceRef, visibleWeeks, range, onKeyDown } =
    useCalendarWeekScroll({
      date,
      weekKey,
      firstHour: current.firstHour,
      lastHour: current.lastHour,
      onWeekChange,
    });
  const formatters = useMemo(
    () => ({
      fullDay: new Intl.DateTimeFormat(locale, { dateStyle: "full" }),
      shortDay: new Intl.DateTimeFormat(locale, { weekday: "short" }),
      clock: new Intl.DateTimeFormat(locale, {
        hour: "numeric",
        minute: "2-digit",
        hourCycle: "h23",
        timeZone: "UTC",
      }),
    }),
    [locale],
  );
  const todayKey = calendarDayKey(today);
  const hourCount = range.lastHour - range.firstHour;
  const hours = Array.from({ length: hourCount }, (_, index) => range.firstHour + index);
  const nowMinutes = calendarClockMinutes(today);
  const percentInTimeline = (minutes: number) =>
    ((minutes - range.firstHour * 60) / (hourCount * 60)) * 100;
  const nowPosition = percentInTimeline(nowMinutes);
  const hasNow = nowPosition >= 0 && nowPosition < 100;
  const currentHour =
    hasNow && current.columns.some(({ day }) => calendarDayKey(day) === todayKey)
      ? today.getHours()
      : undefined;
  const currentTime = hasNow
    ? t("calendarUi.schedule.currentTime", {
        time: formatters.clock.format(
          new Date(Date.UTC(2024, 0, 1, today.getHours(), today.getMinutes())),
        ),
      })
    : undefined;

  return (
    <ScrollArea
      axis="both"
      className="calendar-week"
      role="region"
      aria-label={t("calendarUi.schedule.week")}
      data-active-week={weekKey}
      tabIndex={0}
      onKeyDown={onKeyDown}
    >
      <div
        ref={surfaceRef}
        className="calendar-week__surface"
        style={{ "--calendar-week-window-size": weeks.length } as CSSProperties}
      >
        <div className="calendar-week__headings">
          <div aria-hidden="true" />
          {weeks.map(({ key, columns }, index) => (
            <div
              key={key}
              className="calendar-week__days"
              data-week-start={key}
              data-week-index={index}
              inert={!(visibleWeeks & (1 << index))}
            >
              {columns.map(({ day }) => (
                <WeekDayHeading
                  key={calendarDayKey(day)}
                  day={day}
                  today={calendarDayKey(day) === todayKey}
                  fullDay={formatters.fullDay.format(day)}
                  shortDay={formatters.shortDay.format(day)}
                  onSelectDate={onSelectDate}
                />
              ))}
            </div>
          ))}
        </div>
        <div
          ref={bodyRef}
          className="calendar-week__body"
          style={{ "--calendar-hour-count": hourCount } as CSSProperties}
        >
          <div className="calendar-week__hour-stripes" aria-hidden="true">
            {hours.map((hour) => (
              <div
                key={hour}
                className="calendar-week__hour-stripe"
                data-current={hour === currentHour || undefined}
              />
            ))}
          </div>
          <div className="calendar-week__hours" aria-hidden="true">
            {hours.map((hour) => (
              <div
                key={hour}
                className="calendar-week__hour"
                data-current={hour === currentHour || undefined}
              >
                {formatters.clock.format(new Date(Date.UTC(2024, 0, 1, hour)))}
              </div>
            ))}
          </div>
          {weeks.map(({ key, columns }, index) => (
            <div
              key={key}
              ref={key === weekKey ? activeWeekRef : undefined}
              className="calendar-week__days"
              data-week-start={key}
              data-week-index={index}
              inert={!(visibleWeeks & (1 << index))}
            >
              {columns.map(({ day, tiles }) => (
                <WeekDayColumn
                  key={calendarDayKey(day)}
                  tiles={tiles}
                  today={calendarDayKey(day) === todayKey}
                  fullDay={formatters.fullDay.format(day)}
                  currentTime={currentTime}
                  nowPosition={nowPosition}
                  percentInTimeline={percentInTimeline}
                  selectedEventId={selectedEventId}
                  onSelectEvent={onSelectEvent}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
    </ScrollArea>
  );
}

interface WeekDayHeadingProps {
  day: Date;
  today: boolean;
  fullDay: string;
  shortDay: string;
  onSelectDate?: NonNullable<CalendarGridProps["onSelectDate"]>;
}

function WeekDayHeading({
  day,
  today,
  fullDay,
  shortDay,
  onSelectDate,
}: Readonly<WeekDayHeadingProps>) {
  const heading = (
    <>
      <span>{day.getDate()}</span> <small>{shortDay}</small>
    </>
  );

  return (
    <div className="calendar-week__day-heading" data-today={today || undefined}>
      {onSelectDate ? (
        <Button
          type="button"
          appearance="ghost"
          variant="neutral"
          size="sm"
          className="calendar-week__day-button"
          aria-label={fullDay}
          aria-current={today ? "date" : undefined}
          onClick={() => onSelectDate(day)}
        >
          {heading}
        </Button>
      ) : (
        <span aria-current={today ? "date" : undefined}>{heading}</span>
      )}
    </div>
  );
}

interface WeekDayColumnProps {
  tiles: CalendarWeekColumn["tiles"];
  today: boolean;
  fullDay: string;
  currentTime: string | undefined;
  nowPosition: number;
  percentInTimeline: (minutes: number) => number;
  selectedEventId?: string;
  onSelectEvent: CalendarGridProps["onSelectEvent"];
}

function WeekDayColumn({
  tiles,
  today,
  fullDay,
  currentTime,
  nowPosition,
  percentInTimeline,
  selectedEventId,
  onSelectEvent,
}: Readonly<WeekDayColumnProps>) {
  return (
    <section className="calendar-week__column" aria-label={fullDay} data-today={today || undefined}>
      <div className="calendar-week__timeline">
        {today && currentTime ? (
          <div className="calendar-week__now" style={{ insetBlockStart: `${nowPosition}%` }}>
            <span className="sr-only">{currentTime}</span>
          </div>
        ) : null}
        {tiles.map(({ event, start, end, lane, laneCount }) => {
          const top = Math.max(0, percentInTimeline(start));
          const bottom = Math.min(100, percentInTimeline(end));
          if (bottom <= top) return null;

          return (
            <div
              className="calendar-week__event"
              key={event.id}
              style={{
                insetBlockStart: `${top}%`,
                blockSize: `${bottom - top}%`,
                insetInlineStart: `${(lane / laneCount) * 100}%`,
                inlineSize: `${100 / laneCount}%`,
              }}
            >
              <CalendarEventTile
                event={event}
                variant={end - start < 45 ? "short" : "week"}
                selected={event.id === selectedEventId}
                onSelect={onSelectEvent}
              />
            </div>
          );
        })}
      </div>
    </section>
  );
}
