import { useMemo, useRef, useState } from "react";
import { useTranslation } from "~/i18n/i18n";
import { Button } from "~/shared/ui/button";
import { DropdownMenu } from "~/shared/ui/dropdown-menu";
import { ScrollArea } from "~/shared/ui/scroll-area";
import { calendarDayKey, calendarMonthDays } from "../../model/calendar-dates.lib";
import { CalendarEventTile } from "./calendar-event-tile.ui";
import { calendarEventsByDay } from "./calendar-schedule.lib";
import "./calendar-schedule.css";
import type { CalendarGridProps } from "./calendar-schedule.lib";
import type { CalendarEvent } from "../../model/calendar.types";
import type { CSSProperties } from "react";

const MAX_INLINE_EVENTS = 3;

function CalendarMonthOverflow({
  events,
  dateLabel,
  onSelect,
}: Readonly<{
  events: readonly CalendarEvent[];
  dateLabel: string;
  onSelect: CalendarGridProps["onSelectEvent"];
}>) {
  const { t, locale } = useTranslation();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const selectedEvent = useRef<CalendarEvent | null>(null);
  const formatter = useMemo(
    () => new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }),
    [locale],
  );

  return (
    <DropdownMenu
      open={open}
      onOpenChange={setOpen}
      contentProps={{
        onCloseAutoFocus: (event) => {
          const selection = selectedEvent.current;
          selectedEvent.current = null;
          const trigger = triggerRef.current;
          if (!selection || !trigger) return;
          // Wait until the menu releases focus so details can take it.
          event.preventDefault();
          onSelect(selection, trigger);
        },
      }}
      items={events.map((event) => ({
        type: "action",
        key: event.id,
        label: t("calendarUi.schedule.eventLabel", {
          title: event.title,
          time: event.allDay ? t("calendarUi.schedule.allDay") : formatter.format(event.startsAt),
        }),
        onSelect: () => {
          selectedEvent.current = event;
        },
      }))}
      trigger={
        <Button
          ref={triggerRef}
          type="button"
          appearance="ghost"
          variant="neutral"
          size="sm"
          className="calendar-month__more"
          aria-label={t("calendarUi.schedule.moreEventsOnDate", {
            count: events.length,
            date: dateLabel,
          })}
        >
          {t("calendarUi.schedule.moreEvents", { count: events.length })}
        </Button>
      }
    />
  );
}

export function CalendarMonth({
  date,
  today,
  events,
  selectedEventId,
  onSelectDate,
  onSelectEvent,
}: Readonly<CalendarGridProps>) {
  const { t, locale } = useTranslation();
  const dateValue = date.getTime();
  const days = useMemo(() => calendarMonthDays(new Date(dateValue)), [dateValue]);
  const eventsByDay = useMemo(() => calendarEventsByDay(days, events), [days, events]);
  const formatters = useMemo(
    () => ({
      fullDay: new Intl.DateTimeFormat(locale, { dateStyle: "full" }),
      shortWeekday: new Intl.DateTimeFormat(locale, { weekday: "short" }),
      fullWeekday: new Intl.DateTimeFormat(locale, { weekday: "long" }),
      month: new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }),
    }),
    [locale],
  );
  const monthLabel = formatters.month.format(date);
  const todayKey = calendarDayKey(today);

  return (
    <ScrollArea
      axis="both"
      className="calendar-month"
      aria-label={t("calendarUi.schedule.month", { month: monthLabel })}
    >
      <div
        className="calendar-month__surface"
        style={{ "--calendar-month-rows": days.length / 7 } as CSSProperties}
      >
        {days.slice(0, 7).map((day) => (
          <div key={calendarDayKey(day)} className="calendar-month__weekday" aria-hidden="true">
            <abbr title={formatters.fullWeekday.format(day)}>
              {formatters.shortWeekday.format(day)}
            </abbr>
          </div>
        ))}
        {days.map((day) => {
          const key = calendarDayKey(day);
          const dayEvents = eventsByDay.get(key) ?? [];
          const dayLabel = formatters.fullDay.format(day);
          const isToday = key === todayKey;
          const hasOverflow = dayEvents.length > MAX_INLINE_EVENTS;
          const visibleCount = hasOverflow ? MAX_INLINE_EVENTS - 1 : MAX_INLINE_EVENTS;

          return (
            <section
              key={key}
              className="calendar-month__date"
              aria-label={dayLabel}
              data-today={isToday || undefined}
              data-outside={day.getMonth() !== date.getMonth() || undefined}
            >
              {onSelectDate ? (
                <Button
                  type="button"
                  appearance="ghost"
                  variant="neutral"
                  size="sm"
                  className="calendar-month__date-number"
                  aria-label={dayLabel}
                  aria-current={isToday ? "date" : undefined}
                  onClick={() => onSelectDate(day)}
                >
                  {day.getDate()}
                </Button>
              ) : (
                <span
                  className="calendar-month__date-number"
                  aria-current={isToday ? "date" : undefined}
                >
                  {day.getDate()}
                </span>
              )}
              <div className="calendar-month__events">
                {dayEvents.slice(0, visibleCount).map((event) => (
                  <CalendarEventTile
                    key={event.id}
                    event={event}
                    variant="month"
                    selected={event.id === selectedEventId}
                    onSelect={onSelectEvent}
                  />
                ))}
                {hasOverflow ? (
                  <CalendarMonthOverflow
                    events={dayEvents.slice(visibleCount)}
                    dateLabel={dayLabel}
                    onSelect={onSelectEvent}
                  />
                ) : null}
              </div>
            </section>
          );
        })}
      </div>
    </ScrollArea>
  );
}
