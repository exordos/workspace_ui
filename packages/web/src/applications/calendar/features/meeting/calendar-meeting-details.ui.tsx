import { useId } from "react";
import { useTranslation } from "~/i18n/i18n";
import { Button } from "~/shared/ui/button";
import { Icon } from "~/shared/ui/icon";
import { ScrollArea } from "~/shared/ui/scroll-area";
import { calendarDayKey } from "../../model/calendar-dates.lib";
import { CalendarMeetingPerson } from "./calendar-meeting-person.ui";
import type { CalendarMeetingDetailsProps } from "./calendar-meeting.types";
import "../../model/calendar-colors.css";
import "./calendar-meeting.css";

export function CalendarMeetingDetails({
  event,
  description,
  headingRef,
  onClose,
  onJoin,
  onEdit,
  onMove,
}: Readonly<CalendarMeetingDetailsProps>) {
  const { t, locale } = useTranslation();
  const headingId = useId();
  const timeFormatter = new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const spansDays = calendarDayKey(event.startsAt) !== calendarDayKey(event.endsAt);
  const dateTimeFormatter = spansDays
    ? new Intl.DateTimeFormat(locale, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      })
    : timeFormatter;
  const time = event.allDay
    ? t("calendarUi.meeting.allDay")
    : `${dateTimeFormatter.format(event.startsAt)} – ${dateTimeFormatter.format(event.endsAt)}`;

  return (
    <aside className="calendar-meeting-details" aria-labelledby={headingId}>
      <ScrollArea className="min-h-0 flex-1">
        <div className="calendar-meeting-details__body">
          <div className="calendar-meeting-details__header">
            <span>{t("calendarUi.meeting.meeting")}</span>
            {onEdit ? (
              <Button
                type="button"
                size="sm"
                appearance="ghost"
                variant="neutral"
                className="calendar-meeting__icon-button ml-auto"
                aria-label={t("calendarUi.meeting.edit")}
                onClick={() => onEdit(event)}
              >
                <Icon name="border_color" size={18} />
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              appearance="ghost"
              variant="neutral"
              className="calendar-meeting__icon-button"
              aria-label={t("common.close")}
              onClick={onClose}
            >
              <Icon name="close" size={20} />
            </Button>
          </div>
          <div>
            <h2
              id={headingId}
              ref={headingRef}
              tabIndex={headingRef ? -1 : undefined}
              className="calendar-meeting-details__title"
            >
              {event.title}
            </h2>
            <p className="calendar-meeting-details__title">{time}</p>
          </div>
          <dl className="calendar-meeting-details__fields">
            {description ? (
              <div>
                <dt>{t("calendarUi.meeting.description")}</dt>
                <dd className="whitespace-pre-wrap">{description}</dd>
              </div>
            ) : null}
            {event.organizer ? (
              <div>
                <dt>{t("calendarUi.meeting.organizer")}</dt>
                <dd>
                  <CalendarMeetingPerson person={event.organizer} chip={false} />
                </dd>
              </div>
            ) : null}
            {event.participants?.length ? (
              <div>
                <dt>{t("calendarUi.meeting.participants")}</dt>
                <dd>
                  <ul className="calendar-meeting__people">
                    {event.participants.map((person) => (
                      <li key={person.id}>
                        <CalendarMeetingPerson person={person} />
                      </li>
                    ))}
                  </ul>
                </dd>
              </div>
            ) : null}
            {event.repeat ? (
              <div>
                <dt>{t("calendarUi.meeting.repeatDetails")}</dt>
                <dd>{event.repeat}</dd>
              </div>
            ) : null}
            {event.calendarName ? (
              <div>
                <dt>{t("nav.calendar")}</dt>
                <dd>{event.calendarName}</dd>
              </div>
            ) : null}
            {event.categoryName ? (
              <div>
                <dt>{t("calendarUi.meeting.category")}</dt>
                <dd className="flex items-center gap-2">
                  <span
                    className="calendar-meeting__swatch"
                    data-calendar-color={event.color}
                    aria-hidden="true"
                  />
                  {event.categoryName}
                </dd>
              </div>
            ) : null}
            {event.meetingUrl ? (
              <div>
                <dt>{t("calendarUi.meeting.link")}</dt>
                <dd className="flex items-center justify-between gap-2">
                  {t("calendarUi.meeting.videoCall")}
                  <Icon name="videocam" size={20} className="text-indicator-blue" />
                </dd>
              </div>
            ) : null}
            {event.location && !event.meetingUrl ? (
              <div>
                <dt>{t("calendarUi.meeting.room")}</dt>
                <dd>{event.location}</dd>
              </div>
            ) : null}
          </dl>
          <div className="calendar-meeting-details__actions">
            {onMove ? (
              <Button type="button" size="lg" variant="neutral" onClick={() => onMove(event)}>
                {t("calendarUi.meeting.move")}
              </Button>
            ) : null}
            {onJoin && event.meetingUrl ? (
              <Button type="button" size="lg" onClick={() => onJoin(event)} className="flex-1">
                {t("calendarUi.meeting.join")}
              </Button>
            ) : null}
            <Button
              type="button"
              size="lg"
              variant="neutral"
              onClick={onClose}
              className="min-w-28"
            >
              {t("common.cancel")}
            </Button>
          </div>
        </div>
      </ScrollArea>
    </aside>
  );
}
