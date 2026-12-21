import { useId } from "react";
import {
  selectCurrentWorkspaceRuntimeContext,
  useWorkspaceAuthStore,
} from "~/entities/workspace-auth/workspace-auth.model";
import { useTranslation } from "~/i18n/i18n";
import { workspaceCallLinkId } from "~/shared/lib/workspace-call-link.lib";
import { Button } from "~/shared/ui/button";
import { Icon } from "~/shared/ui/icon";
import { ScrollArea } from "~/shared/ui/scroll-area";
import { calendarDayKey } from "../../model/calendar-dates.lib";
import { CalendarPeople } from "./calendar-people.ui";
import type { CalendarMeetingDetailsProps } from "./calendar-meeting.types";
import "../../model/calendar-colors.css";
import "./calendar-meeting.css";

export function CalendarMeetingDetails({
  event,
  description,
  headingRef,
  onClose,
  onEdit,
  onMove,
}: Readonly<CalendarMeetingDetailsProps>) {
  const { t, locale } = useTranslation();
  const runtime = useWorkspaceAuthStore(selectCurrentWorkspaceRuntimeContext);
  const call =
    runtime && event.location && workspaceCallLinkId(event.location, runtime.organizationOrigin);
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
  const time = `${dateTimeFormatter.format(event.startsAt)} – ${dateTimeFormatter.format(event.endsAt)}`;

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
            {event.authorId && (
              <div>
                <dt>{t("calendarUi.meeting.organizer")}</dt>
                <dd>
                  <CalendarPeople ids={[event.authorId]} />
                </dd>
              </div>
            )}
            {!!event.participantIds?.length && (
              <div>
                <dt>{t("calendarUi.meeting.participants")}</dt>
                <dd>
                  <CalendarPeople ids={event.participantIds} />
                </dd>
              </div>
            )}
            {description ? (
              <div>
                <dt>{t("calendarUi.meeting.description")}</dt>
                <dd className="whitespace-pre-wrap">{description}</dd>
              </div>
            ) : null}
            {event.calendarName ? (
              <div>
                <dt>{t("nav.calendar")}</dt>
                <dd>{event.calendarName}</dd>
              </div>
            ) : null}
            {call ? (
              <div>
                <dt>{t("calendarUi.meeting.link")}</dt>
                <dd className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1">
                    <Icon name="videocam" size={18} />
                    {t("calendarUi.meeting.conference")}
                  </span>
                  <a
                    className="rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white hover:opacity-90"
                    href={event.location}
                  >
                    {t("calendarUi.meeting.join")}
                  </a>
                </dd>
              </div>
            ) : null}
            {!call && event.location ? (
              <div>
                <dt>{t("calendarUi.meeting.room")}</dt>
                <dd>
                  {/^https?:\/\//i.test(event.location) ? (
                    <a
                      href={event.location}
                      className="break-all text-accent underline"
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {event.location}
                    </a>
                  ) : (
                    event.location
                  )}
                </dd>
              </div>
            ) : null}
          </dl>
          <div className="calendar-meeting-details__actions">
            {onMove ? (
              <Button type="button" size="lg" variant="neutral" onClick={() => onMove(event)}>
                {t("calendarUi.meeting.move")}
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
