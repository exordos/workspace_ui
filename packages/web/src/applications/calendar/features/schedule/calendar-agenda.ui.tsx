import { useId, useMemo, useState } from "react";
import { useTranslation } from "~/i18n/i18n";
import { Button } from "~/shared/ui/button";
import { Icon } from "~/shared/ui/icon";
import { ScrollArea } from "~/shared/ui/scroll-area";
import {
  calendarDayKey,
  moveCalendarDay,
  startOfCalendarDay,
} from "../../model/calendar-dates.lib";
import { CalendarEventTile } from "./calendar-event-tile.ui";
import { orderedCalendarEvents } from "./calendar-schedule.lib";
import "./calendar-schedule.css";
import type { CalendarScheduleProps } from "./calendar-schedule.lib";
import type { CalendarAgendaMode } from "../../model/calendar-ranges.lib";
import type { CalendarEvent } from "../../model/calendar.types";
import type { Ref } from "react";

type AgendaPlacement = "main" | "sidebar";

export interface CalendarAgendaData {
  events: readonly CalendarEvent[];
  mode: CalendarAgendaMode;
  onModeChange: (mode: CalendarAgendaMode) => void;
  loading?: boolean;
  onRetry?: () => void;
  onLoadMore?: () => void;
}

interface CalendarAgendaProps extends Omit<CalendarScheduleProps, "events">, CalendarAgendaData {
  placement?: AgendaPlacement;
  headingRef?: Ref<HTMLHeadingElement>;
  onClose?: () => void;
}

interface AgendaGroup {
  key: string;
  day: Date;
  events: CalendarEvent[];
}

function calendarAgendaGroups(
  events: readonly CalendarEvent[],
  now: Date,
  mode: CalendarAgendaMode,
  date?: Date,
): AgendaGroup[] {
  const ordered = orderedCalendarEvents(events);
  const groups = new Map<string, AgendaGroup>();
  const dayStart = date == null ? null : startOfCalendarDay(date);
  const dayEnd = dayStart == null ? null : startOfCalendarDay(moveCalendarDay(dayStart, 1));
  const nowTime = now.getTime();
  if (mode === "past") ordered.reverse();

  for (const event of ordered) {
    if (
      dayStart != null &&
      dayEnd != null &&
      (event.startsAt >= dayEnd || event.endsAt <= dayStart)
    ) {
      continue;
    }
    const finished = event.endsAt <= now || (dayEnd != null && dayEnd <= now);
    if (finished !== (mode === "past")) continue;

    // Ongoing meetings in the sidebar appear under today even if they started earlier.
    const displayTime =
      mode === "upcoming" && event.startsAt.getTime() < nowTime ? now : event.startsAt;
    const day = dayStart ?? startOfCalendarDay(displayTime);
    const key = calendarDayKey(day);
    const group = groups.get(key);
    if (group == null) groups.set(key, { key, day, events: [event] });
    else group.events.push(event);
  }

  return [...groups.values()];
}

function CalendarAgendaGroup({
  group,
  heading,
  currentTime,
  selectedEventId,
  onSelectEvent,
  placement,
}: Readonly<{
  group: AgendaGroup;
  heading: string;
  currentTime: Date | null;
  placement: AgendaPlacement;
  selectedEventId?: string;
  onSelectEvent: CalendarScheduleProps["onSelectEvent"];
}>) {
  const { t, locale } = useTranslation();
  const listId = useId();
  const [expanded, setExpanded] = useState(true);
  const nextEventIndex =
    currentTime == null ? -1 : group.events.findIndex((event) => event.startsAt > currentTime);
  const currentLabel =
    currentTime == null
      ? ""
      : t("calendarUi.schedule.currentTime", {
          time: currentTime.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }),
        });

  return (
    <section className="calendar-agenda__group" aria-label={heading}>
      <Button
        type="button"
        appearance="ghost"
        variant="neutral"
        className="calendar-agenda__group-control"
        aria-expanded={expanded}
        aria-controls={listId}
        onClick={() => setExpanded((previous) => !previous)}
      >
        <span>{heading}</span>
        <Icon name={expanded ? "chevron-up" : "chevron-down"} size={16} />
      </Button>
      <ul className="calendar-agenda__list" id={listId} hidden={!expanded}>
        {group.events.map((event, index) => (
          <li key={event.id}>
            {nextEventIndex === index && index > 0 ? (
              <div className="calendar-agenda__now">
                <span className="sr-only">{currentLabel}</span>
              </div>
            ) : null}
            <CalendarEventTile
              event={event}
              variant="agenda"
              selected={event.id === selectedEventId}
              muted={
                placement === "main" && selectedEventId != null && event.id !== selectedEventId
              }
              onSelect={onSelectEvent}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

export function CalendarAgenda({
  date,
  today,
  events,
  selectedEventId,
  onSelectEvent,
  mode,
  onModeChange,
  loading = false,
  onRetry,
  onLoadMore,
  placement = "sidebar",
  headingRef,
  onClose,
}: Readonly<CalendarAgendaProps>) {
  const { t, locale } = useTranslation();
  const titleId = useId();
  const todayKey = calendarDayKey(today);
  const tomorrowKey = calendarDayKey(moveCalendarDay(today, 1));
  const isCurrentDay = calendarDayKey(date) === todayKey;
  const nowTime = today.getTime();
  const dayTime = placement === "main" ? date.getTime() : undefined;
  const groups = useMemo(
    () =>
      calendarAgendaGroups(
        events,
        new Date(nowTime),
        mode,
        dayTime == null ? undefined : new Date(dayTime),
      ),
    [events, nowTime, mode, dayTime],
  );
  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long" }),
    [locale],
  );

  return (
    <section className="calendar-agenda" data-placement={placement} aria-labelledby={titleId}>
      <div className="calendar-agenda__header">
        <h2 id={titleId} ref={headingRef} tabIndex={headingRef ? -1 : undefined}>
          {t("calendarUi.schedule.events")}
        </h2>
        {onClose ? (
          <Button
            type="button"
            appearance="ghost"
            variant="neutral"
            size="sm"
            className="calendar-agenda__close"
            aria-label={t("calendarUi.schedule.closeEvents")}
            onClick={onClose}
          >
            <Icon name="close" size={20} />
          </Button>
        ) : null}
      </div>
      <div
        className="calendar-agenda__modes"
        role="group"
        aria-label={t("calendarUi.schedule.eventTimeFilter")}
      >
        {(["upcoming", "past"] as const).map((nextMode) => (
          <Button
            key={nextMode}
            type="button"
            appearance="ghost"
            variant="neutral"
            size="lg"
            aria-pressed={mode === nextMode}
            onClick={() => onModeChange(nextMode)}
          >
            {t(`calendarUi.schedule.${nextMode}`)}
          </Button>
        ))}
      </div>
      <ScrollArea className="calendar-agenda__groups">
        {groups.length === 0 && !loading && onRetry == null ? (
          <p className="calendar-agenda__empty">{t(`calendarUi.schedule.empty.${mode}`)}</p>
        ) : null}
        {groups.map((group) => {
          let day = dateFormatter.format(group.day);
          if (group.key === todayKey) day = t("calendarUi.schedule.today");
          else if (group.key === tomorrowKey) day = t("calendarUi.schedule.tomorrow");

          return (
            <CalendarAgendaGroup
              key={`${mode}-${group.key}`}
              group={group}
              heading={t("calendarUi.schedule.groupHeading", {
                date: day,
                count: group.events.length,
              })}
              currentTime={
                placement === "main" &&
                mode === "upcoming" &&
                isCurrentDay &&
                group.key === todayKey
                  ? today
                  : null
              }
              selectedEventId={selectedEventId}
              onSelectEvent={onSelectEvent}
              placement={placement}
            />
          );
        })}
        {loading ? (
          <p role="status" className="calendar-agenda__empty">
            {t("calendarUi.schedule.loading")}
          </p>
        ) : null}
        {onRetry ? (
          <div className="calendar-agenda__actions">
            <p role="alert" className="calendar-agenda__empty">
              {t("calendarUi.schedule.loadError")}
            </p>
            <Button appearance="ghost" variant="neutral" onClick={onRetry}>
              {t("calendarUi.schedule.retry")}
            </Button>
          </div>
        ) : null}
        {onLoadMore && onRetry == null ? (
          <div className="calendar-agenda__actions">
            <Button appearance="ghost" variant="neutral" disabled={loading} onClick={onLoadMore}>
              {t("calendarUi.schedule.loadMore")}
            </Button>
          </div>
        ) : null}
      </ScrollArea>
    </section>
  );
}

export function CalendarDayAgenda({
  date,
  today,
  ...props
}: Readonly<
  CalendarScheduleProps & Pick<CalendarAgendaProps, "headingRef" | "loading" | "onRetry">
>) {
  const [mode, setMode] = useState<CalendarAgendaMode>(() =>
    startOfCalendarDay(date) < startOfCalendarDay(today) ? "past" : "upcoming",
  );

  return (
    <CalendarAgenda
      {...props}
      date={date}
      today={today}
      placement="main"
      mode={mode}
      onModeChange={setMode}
    />
  );
}
