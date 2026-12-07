import { useId, useRef } from "react";
import { useTranslation } from "~/i18n/i18n";
import { InputSelector } from "~/shared/ui/input-selector";
import { CalendarMeetingPerson } from "./calendar-meeting-person.ui";
import type { CalendarPerson } from "../../model/calendar.types";

interface CalendarMeetingAttendeesProps {
  participants: readonly CalendarPerson[];
  contacts: readonly CalendarPerson[];
  query: string;
  onQueryChange: (query: string) => void;
  onChange: (people: readonly CalendarPerson[]) => void;
}

export function CalendarMeetingAttendees({
  participants,
  contacts,
  query,
  onQueryChange,
  onChange,
}: Readonly<CalendarMeetingAttendeesProps>) {
  const { t } = useTranslation();
  const peopleId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const participantIds = new Set(participants.map((person) => person.id));
  const contactOptions = contacts.filter((contact) => !participantIds.has(contact.id));

  return (
    <div className="calendar-meeting-dialog__participants">
      <label htmlFor={peopleId} className="calendar-meeting__label">
        {t("calendarUi.meeting.participants")}
      </label>
      <InputSelector
        ref={searchRef}
        id={peopleId}
        aria-label={t("calendarUi.meeting.participants")}
        className="calendar-meeting__select"
        value={query}
        onValueChange={onQueryChange}
        onOptionSelect={(id) => {
          const person = contactOptions.find((entry) => entry.id === id);
          if (!person) return;
          onChange([...participants, person]);
          onQueryChange("");
        }}
        options={contactOptions.map((person) => ({
          value: person.id,
          label: person.name,
          description: person.username,
        }))}
        placeholder={t("calendarUi.meeting.participantPlaceholder")}
        emptyText={t("search.noResults")}
        searchable
        showToggle={false}
        submitOnEnter={false}
      />
      {participants.length > 0 ? (
        <ul className="calendar-meeting__people">
          {participants.map((person) => (
            <li key={person.id}>
              <CalendarMeetingPerson
                person={person}
                onRemove={() => {
                  onChange(participants.filter((entry) => entry.id !== person.id));
                  searchRef.current?.focus();
                }}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
