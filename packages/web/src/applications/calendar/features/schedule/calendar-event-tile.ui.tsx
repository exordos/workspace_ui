import { useMemo } from "react";
import { useTranslation } from "~/i18n/i18n";
import { AppTooltip } from "~/shared/ui/app-tooltip";
import "../../model/calendar-colors.css";
import { formatCalendarEventTime } from "./calendar-schedule.lib";
import "./calendar-schedule.css";
import type { CalendarEvent } from "../../model/calendar.types";

export interface CalendarEventTileProps {
  event: CalendarEvent;
  variant: "week" | "short" | "month" | "agenda";
  selected?: boolean;
  muted?: boolean;
  onSelect: (event: CalendarEvent, trigger: HTMLButtonElement) => void;
}

export function CalendarEventTile({
  event,
  variant,
  selected = false,
  muted = false,
  onSelect,
}: Readonly<CalendarEventTileProps>) {
  const { t, locale } = useTranslation();
  const clock = useMemo(
    () => new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }),
    [locale],
  );
  const timeRange = formatCalendarEventTime(event, clock);
  const label = t("calendarUi.schedule.eventLabel", { title: event.title, time: timeRange });
  const isCompact = variant === "month";

  const tile = (
    <button
      type="button"
      className="calendar-event-tile"
      data-calendar-color={event.color}
      data-variant={variant}
      data-muted={muted || undefined}
      data-icon-hover="custom"
      aria-pressed={selected}
      aria-label={label}
      onClick={(click) => onSelect(event, click.currentTarget)}
    >
      {isCompact ? (
        <time className="calendar-event-tile__time" dateTime={event.startsAt.toISOString()}>
          {clock.format(event.startsAt)}
        </time>
      ) : null}
      <span className="calendar-event-tile__title">{event.title}</span>
      {isCompact ? null : (
        <span className="calendar-event-tile__meta">
          {variant === "short" ? null : (
            <span className="calendar-event-tile__time">{timeRange}</span>
          )}
        </span>
      )}
    </button>
  );

  if (variant === "week" || variant === "short") {
    return (
      <AppTooltip content={label} side="bottom" align="start" wrapperClassName="size-full">
        {tile}
      </AppTooltip>
    );
  }

  return tile;
}
