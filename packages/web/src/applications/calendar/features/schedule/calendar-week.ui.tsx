import { useMemo } from "react";
import { useTranslation } from "~/i18n/i18n";
import { Button } from "~/shared/ui/button";
import { ScrollArea } from "~/shared/ui/scroll-area";
import { calendarDayKey, calendarWeekDays } from "../../model/calendar-dates.lib";
import { CalendarEventTile } from "./calendar-event-tile.ui";
import { calendarClockMinutes, calendarWeekLayout } from "./calendar-schedule.lib";
import "./calendar-schedule.css";
import type { CalendarGridProps } from "./calendar-schedule.lib";
import type { CSSProperties } from "react";

export function CalendarWeek({
  date,
  today,
  events,
  selectedEventId,
  onSelectEvent,
  onSelectDate,
}: Readonly<CalendarGridProps>) {
  const { t, locale } = useTranslation();
  const dateValue = date.getTime();
  const { columns, firstHour, lastHour } = useMemo(
    () => calendarWeekLayout(calendarWeekDays(new Date(dateValue)), events),
    [dateValue, events],
  );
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
  const hourCount = lastHour - firstHour;
  const hours = Array.from({ length: hourCount }, (_, index) => firstHour + index);
  const nowMinutes = calendarClockMinutes(today);
  const percentInTimeline = (minutes: number) =>
    ((minutes - firstHour * 60) / (hourCount * 60)) * 100;
  const showsToday = columns.some(({ day }) => calendarDayKey(day) === todayKey);
  const nowPosition = percentInTimeline(nowMinutes);
  const hasNow = showsToday && nowPosition >= 0 && nowPosition < 100;
  const currentHour = hasNow ? today.getHours() : undefined;
  const hasAllDay = columns.some(({ allDay }) => allDay.length > 0);

  return (
    <ScrollArea axis="both" className="calendar-week" aria-label={t("calendarUi.schedule.week")}>
      <div className="calendar-week__surface">
        <div className="calendar-week__headings">
          <div aria-hidden="true" />
          {columns.map(({ day }) => {
            const key = calendarDayKey(day);
            const isToday = key === todayKey;
            const fullDay = formatters.fullDay.format(day);
            const heading = (
              <>
                <span>{day.getDate()}</span> <small>{formatters.shortDay.format(day)}</small>
              </>
            );

            return (
              <div
                key={key}
                className="calendar-week__day-heading"
                data-today={isToday || undefined}
              >
                {onSelectDate ? (
                  <Button
                    type="button"
                    appearance="ghost"
                    variant="neutral"
                    size="sm"
                    className="calendar-week__day-button"
                    aria-label={fullDay}
                    aria-current={isToday ? "date" : undefined}
                    onClick={() => onSelectDate(day)}
                  >
                    {heading}
                  </Button>
                ) : (
                  <span aria-current={isToday ? "date" : undefined}>{heading}</span>
                )}
              </div>
            );
          })}
        </div>
        {hasAllDay ? (
          <div className="calendar-week__all-day">
            <span className="calendar-week__all-day-label">{t("calendarUi.schedule.allDay")}</span>
            {columns.map(({ day, allDay }) => (
              <div
                key={calendarDayKey(day)}
                className="calendar-week__all-day-events"
                data-today={calendarDayKey(day) === todayKey || undefined}
              >
                {allDay.map((event) => (
                  <CalendarEventTile
                    key={event.id}
                    event={event}
                    variant="month"
                    selected={event.id === selectedEventId}
                    onSelect={onSelectEvent}
                  />
                ))}
              </div>
            ))}
          </div>
        ) : null}
        <div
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
          {columns.map(({ day, tiles }) => {
            const key = calendarDayKey(day);
            const isToday = key === todayKey;
            const fullDay = formatters.fullDay.format(day);

            return (
              <section
                key={key}
                className="calendar-week__column"
                aria-label={fullDay}
                data-today={isToday || undefined}
              >
                <div className="calendar-week__timeline">
                  {hasNow && isToday ? (
                    <div
                      className="calendar-week__now"
                      style={{ insetBlockStart: `${nowPosition}%` }}
                    >
                      <span className="sr-only">
                        {t("calendarUi.schedule.currentTime", {
                          time: formatters.clock.format(
                            new Date(Date.UTC(2024, 0, 1, today.getHours(), today.getMinutes())),
                          ),
                        })}
                      </span>
                    </div>
                  ) : null}
                  {tiles.map(({ event, start, end, lane, laneCount }) => (
                    <div
                      className="calendar-week__event"
                      key={event.id}
                      style={{
                        insetBlockStart: `${percentInTimeline(start)}%`,
                        blockSize: `${percentInTimeline(end) - percentInTimeline(start)}%`,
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
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </ScrollArea>
  );
}
