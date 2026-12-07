import { useTranslation } from "~/i18n/i18n";
import { Avatar } from "~/shared/ui/avatar";
import { Button } from "~/shared/ui/button";
import { Icon } from "~/shared/ui/icon";
import type { CalendarPerson } from "../../model/calendar.types";

interface CalendarMeetingPersonProps {
  person: CalendarPerson;
  chip?: boolean;
  onRemove?: () => void;
}

export function CalendarMeetingPerson({
  person,
  chip = true,
  onRemove,
}: Readonly<CalendarMeetingPersonProps>) {
  const { t, locale } = useTranslation();
  const initials =
    person.initials ??
    person.name
      .trim()
      .split(/\s+/u)
      .slice(0, 2)
      .map((word) => Array.from(word)[0] ?? "")
      .join("")
      .toLocaleUpperCase(locale);

  return (
    <span className="calendar-meeting-person" data-chip={chip || undefined}>
      <span
        className="calendar-meeting-person__avatar"
        data-calendar-color={person.color}
        aria-hidden="true"
      >
        <Avatar src={person.avatarUrl} size="sm" className="calendar-meeting-person__avatar-image">
          {initials}
        </Avatar>
      </span>
      <span className="truncate" title={person.name}>
        {person.name}
      </span>
      {onRemove ? (
        <Button
          size="sm"
          variant="neutral"
          appearance="ghost"
          className="calendar-meeting-person__remove"
          type="button"
          aria-label={t("calendarUi.meeting.removeParticipant", { name: person.name })}
          onClick={onRemove}
        >
          <Icon name="close" size={14} />
        </Button>
      ) : null}
    </span>
  );
}
