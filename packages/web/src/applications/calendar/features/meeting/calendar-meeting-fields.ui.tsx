import { useId, useRef } from "react";
import { useTranslation } from "~/i18n/i18n";
import AddLinkIcon from "~/shared/assets/icons/composer-add-link.svg?react";
import { Button } from "~/shared/ui/button";
import { CompactTextField, CompactTextFieldInput } from "~/shared/ui/compact-text-field";
import { InlineTextField } from "~/shared/ui/inline-text-field";
import { Select } from "~/shared/ui/select";
import type { SelectOption } from "~/shared/ui/select";
import { CalendarMeetingSchedule } from "./calendar-meeting-schedule.ui";
import type { CalendarMeetingSchedulePicker } from "./calendar-meeting-schedule.ui";
import type {
  CalendarEventDialogProps,
  CalendarMeetingDraft,
  CalendarMeetingPreviewDialogProps,
} from "./calendar-meeting.types";

const repeatValues = ["none", "daily", "weekly", "monthly"] as const;
const notificationValues = ["email", "none"] as const;
const reminderValues = ["none", "5", "15", "30", "60"] as const;

interface MeetingSelectProps {
  label: string;
  value: string;
  options: readonly SelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
}

function MeetingSelect({
  label,
  value,
  options,
  onChange,
  placeholder,
  disabled,
}: Readonly<MeetingSelectProps>) {
  const controlId = useId();
  return (
    <div className="min-w-0">
      <label className="calendar-meeting__label" htmlFor={controlId}>
        {label}
      </label>
      <Select
        id={controlId}
        className="calendar-meeting__select"
        value={value}
        options={options}
        placeholder={placeholder}
        disabled={disabled}
        onValueChange={onChange}
      />
    </div>
  );
}

interface CalendarMeetingFieldsProps extends Pick<
  CalendarMeetingPreviewDialogProps,
  "draft" | "calendarOptions" | "categories" | "onDraftChange" | "onRequestLink"
> {
  invalidRange: boolean;
  schedulePicker: CalendarMeetingSchedulePicker;
}

interface CalendarEventFieldsProps extends Pick<
  CalendarEventDialogProps,
  "mode" | "draft" | "calendarOptions" | "calendarName" | "onDraftChange"
> {
  invalidRange: boolean;
  schedulePicker: CalendarMeetingSchedulePicker;
  disabled: boolean;
}

export function CalendarEventFields({
  mode,
  draft,
  calendarOptions,
  calendarName,
  onDraftChange,
  invalidRange,
  schedulePicker,
  disabled,
}: Readonly<CalendarEventFieldsProps>) {
  const { t } = useTranslation();
  const locationId = useId();
  const descriptionId = useId();
  const rangeErrorId = useId();

  return (
    <div className="calendar-meeting-dialog__fields">
      {mode === "create" ? (
        <MeetingSelect
          label={t("nav.calendar")}
          options={calendarOptions}
          value={draft.calendarId}
          placeholder={t("calendarUi.meeting.chooseCalendar")}
          disabled={disabled}
          onChange={(calendarId) => onDraftChange({ ...draft, calendarId })}
        />
      ) : (
        <div className="min-w-0">
          <span className="calendar-meeting__label">{t("nav.calendar")}</span>
          <p className="flex min-h-10 items-center break-all px-2">{calendarName}</p>
        </div>
      )}
      <CalendarMeetingSchedule
        startsAt={draft.startsAt}
        endsAt={draft.endsAt}
        allDay={false}
        showAllDay={false}
        disabled={disabled}
        errorId={invalidRange ? rangeErrorId : undefined}
        picker={schedulePicker}
        onChange={({ startsAt, endsAt }) => onDraftChange({ ...draft, startsAt, endsAt })}
      />
      {invalidRange ? (
        <p id={rangeErrorId} className="calendar-meeting-dialog__range-error" role="alert">
          {t("calendarUi.meeting.invalidRange")}
        </p>
      ) : null}
      <div className="col-span-full min-w-0">
        <label htmlFor={locationId} className="calendar-meeting__label">
          {t("calendarUi.meeting.room")}
        </label>
        <CompactTextField className="calendar-meeting__text-field">
          <CompactTextFieldInput
            id={locationId}
            className="calendar-meeting__input"
            value={draft.location}
            disabled={disabled}
            onChange={(event) => onDraftChange({ ...draft, location: event.target.value })}
          />
        </CompactTextField>
      </div>
      <div className="col-span-full min-w-0">
        <label htmlFor={descriptionId} className="calendar-meeting__label">
          {t("calendarUi.meeting.description")}
        </label>
        <InlineTextField
          id={descriptionId}
          className="focus-within:ring-accent/60 rounded-lg bg-compact-field-bg px-2 focus-within:ring-2"
          value={draft.description}
          disabled={disabled}
          onChange={(event) => onDraftChange({ ...draft, description: event.target.value })}
        />
      </div>
    </div>
  );
}

export function CalendarMeetingFields({
  draft,
  calendarOptions,
  categories,
  onDraftChange,
  onRequestLink,
  invalidRange,
  schedulePicker,
}: Readonly<CalendarMeetingFieldsProps>) {
  const { t } = useTranslation();
  const locationId = useId();
  const locationRef = useRef<HTMLInputElement>(null);
  const rangeErrorId = useId();
  const category = categories.find((item) => item.id === draft.categoryId);
  const hasLocation = draft.location.trim().length > 0;
  const editLocationLabel = /^https?:\/\//i.test(draft.location.trim())
    ? t("calendarUi.meeting.editLink")
    : t("calendarUi.meeting.editLocation");

  function setField<Key extends keyof CalendarMeetingDraft>(
    key: Key,
    value: CalendarMeetingDraft[Key],
  ) {
    onDraftChange({ ...draft, [key]: value });
  }

  return (
    <div className="calendar-meeting-dialog__fields">
      <MeetingSelect
        label={t("nav.calendar")}
        options={calendarOptions}
        value={draft.calendarId}
        onChange={(value) => setField("calendarId", value)}
      />
      <div className="calendar-meeting-dialog__category" data-calendar-color={category?.color}>
        <MeetingSelect
          label={t("calendarUi.meeting.category")}
          options={categories.map((entry) => ({ value: entry.id, label: entry.name }))}
          value={draft.categoryId}
          onChange={(value) => setField("categoryId", value)}
        />
      </div>
      <CalendarMeetingSchedule
        startsAt={draft.startsAt}
        endsAt={draft.endsAt}
        allDay={draft.allDay}
        errorId={invalidRange ? rangeErrorId : undefined}
        picker={schedulePicker}
        onChange={(range) => onDraftChange({ ...draft, ...range })}
      />
      <MeetingSelect
        label={t("calendarUi.meeting.recurrence")}
        options={repeatValues.map((value) => ({
          value,
          label: t(`calendarUi.meeting.repeat.${value}`),
        }))}
        value={draft.repeat}
        onChange={(value) => {
          const repeat = repeatValues.find((option) => option === value);
          if (repeat) setField("repeat", repeat);
        }}
      />
      {invalidRange ? (
        <p id={rangeErrorId} className="calendar-meeting-dialog__range-error" role="alert">
          {t("calendarUi.meeting.invalidRange")}
        </p>
      ) : null}
      <MeetingSelect
        label={t("calendarUi.meeting.notificationLabel")}
        options={notificationValues.map((value) => ({
          value,
          label: t(`calendarUi.meeting.notification.${value}`),
        }))}
        value={draft.notification}
        onChange={(value) => {
          const notification = notificationValues.find((option) => option === value);
          if (notification) setField("notification", notification);
        }}
      />
      <MeetingSelect
        label={t("calendarUi.meeting.reminderLabel")}
        options={reminderValues.map((value) => ({
          value,
          label: t(`calendarUi.meeting.reminder.${value}`),
        }))}
        value={draft.reminder}
        onChange={(value) => {
          const reminder = reminderValues.find((option) => option === value);
          if (reminder) setField("reminder", reminder);
        }}
      />
      <div className="calendar-meeting-dialog__location">
        <div className="min-w-0">
          <label htmlFor={locationId} className="calendar-meeting__label">
            {t("calendarUi.meeting.location")}
          </label>
          <CompactTextField className="calendar-meeting__text-field">
            <CompactTextFieldInput
              id={locationId}
              ref={locationRef}
              className="calendar-meeting__input"
              value={draft.location}
              placeholder={t("calendarUi.meeting.locationPlaceholder")}
              onChange={(event) => setField("location", event.target.value)}
            />
          </CompactTextField>
        </div>
        {hasLocation || onRequestLink ? (
          <Button
            type="button"
            size="lg"
            variant="neutral"
            leadingIcon={<AddLinkIcon width={22} height={22} aria-hidden="true" />}
            onClick={() => {
              if (!hasLocation) {
                onRequestLink?.();
                return;
              }
              locationRef.current?.focus();
              locationRef.current?.select();
            }}
          >
            {hasLocation ? editLocationLabel : t("calendarUi.meeting.createLink")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
