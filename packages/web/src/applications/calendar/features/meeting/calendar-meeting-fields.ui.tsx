import { useId } from "react";
import { useTranslation } from "~/i18n/i18n";
import { Button } from "~/shared/ui/button";
import { CompactTextField, CompactTextFieldInput } from "~/shared/ui/compact-text-field";
import { Icon } from "~/shared/ui/icon";
import { InlineTextField } from "~/shared/ui/inline-text-field";
import { Select } from "~/shared/ui/select";
import type { SelectOption } from "~/shared/ui/select";
import { CalendarMeetingSchedule } from "./calendar-meeting-schedule.ui";
import type { CalendarMeetingSchedulePicker } from "./calendar-meeting-schedule.ui";
import type { CalendarEventDialogProps } from "./calendar-meeting.types";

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

interface CalendarEventFieldsProps extends Pick<
  CalendarEventDialogProps,
  "mode" | "draft" | "calendarOptions" | "calendarName" | "onDraftChange"
> {
  onCreateLink?: () => void;
  linkFailed: boolean;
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
  onCreateLink,
  linkFailed,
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
        <div className="flex flex-wrap items-center gap-2">
          <CompactTextField className="calendar-meeting__text-field min-w-0 flex-[1_1_12rem]">
            <CompactTextFieldInput
              id={locationId}
              placeholder={t("calendarUi.meeting.placeHint")}
              className="calendar-meeting__input"
              value={draft.location}
              disabled={disabled}
              onChange={(event) => onDraftChange({ ...draft, location: event.target.value })}
            />
          </CompactTextField>
          {onCreateLink && (
            <Button
              type="button"
              variant="neutral"
              size="lg"
              leadingIcon={<Icon name="links" size={18} />}
              onClick={onCreateLink}
              disabled={disabled || !!draft.location.trim()}
              title={draft.location.trim() ? t("calendarUi.meeting.clearLocation") : undefined}
            >
              {t("workspaceCall.createLink")}
            </Button>
          )}
        </div>
        {linkFailed && !draft.location && (
          <p className="text-sm text-danger" role="alert">
            {t("workspaceCall.linkFailure")}
          </p>
        )}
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
