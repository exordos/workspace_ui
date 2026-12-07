import * as Dialog from "@radix-ui/react-dialog";
import { useLayoutEffect, useRef } from "react";
import { useTranslation } from "~/i18n/i18n";
import { computeFloatingPickerPosition } from "~/shared/lib/floating-panel-position.lib";
import { DialogCloseIconButton } from "~/shared/ui/app-dialog";
import { Button } from "~/shared/ui/button";
import { Checkbox } from "~/shared/ui/checkbox";
import { DatePicker } from "~/shared/ui/date-picker";
import { DateTimePicker } from "~/shared/ui/date-time-picker";
import { Icon } from "~/shared/ui/icon";
import { calendarDayKey, startOfCalendarDay } from "../../model/calendar-dates.lib";
import type { CalendarMeetingDraft } from "./calendar-meeting.types";
import type { RefObject } from "react";

type Endpoint = "startsAt" | "endsAt";
type ScheduleDraft = Pick<CalendarMeetingDraft, Endpoint | "allDay">;

export interface CalendarMeetingSchedulePicker {
  endpoint: Endpoint | null;
  onEndpointChange: (endpoint: Endpoint | null) => void;
}

interface CalendarMeetingScheduleProps extends ScheduleDraft {
  onChange: (range: ScheduleDraft) => void;
  errorId?: string;
  picker: CalendarMeetingSchedulePicker;
  showAllDay?: boolean;
  disabled?: boolean;
}

function moveTimeToDay(time: Date, day: Date) {
  const result = new Date(time);
  result.setFullYear(day.getFullYear(), day.getMonth(), day.getDate());
  return result;
}

interface CalendarMeetingTimePopoverProps {
  anchorRef: RefObject<HTMLButtonElement | null>;
  endpoint: Endpoint;
  value: Date;
  allDay: boolean;
  onEndpointChange: (endpoint: Endpoint) => void;
  onValueChange: (value: Date) => void;
}

function CalendarMeetingTimePopover({
  anchorRef,
  endpoint,
  value,
  allDay,
  onEndpointChange,
  onValueChange,
}: Readonly<CalendarMeetingTimePopoverProps>) {
  const { t } = useTranslation();
  const panelRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    const panel = panelRef.current;
    if (!anchor || !panel) return;

    const updatePosition = () => {
      const { width, height } = panel.getBoundingClientRect();
      const { left, top } = computeFloatingPickerPosition({
        anchorRect: anchor.getBoundingClientRect(),
        pickerWidth: width,
        pickerHeight: height,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      });
      panel.style.left = `${left}px`;
      panel.style.top = `${top}px`;
    };

    updatePosition();
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(updatePosition);
    observer?.observe(anchor);
    observer?.observe(panel);
    const editor = anchor.closest(".calendar-meeting-dialog");
    if (editor) observer?.observe(editor);
    window.addEventListener("resize", updatePosition);
    editor?.addEventListener("scroll", updatePosition, { passive: true });

    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", updatePosition);
      editor?.removeEventListener("scroll", updatePosition);
    };
  }, [anchorRef]);

  const pickerLabel = t(
    endpoint === "endsAt" ? "calendarUi.meeting.endsAt" : "calendarUi.meeting.startsAt",
  );

  return (
    <Dialog.Content
      ref={panelRef}
      className="calendar-meeting-schedule__picker z-modal shadow-xl"
      aria-describedby={undefined}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        panelRef.current
          ?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
          ?.focus({ preventScroll: true });
      }}
      onEscapeKeyDown={(event) => {
        if (event.isComposing) event.preventDefault();
      }}
      onInteractOutside={(event) => {
        const target = event.target;
        if (target instanceof Element && target.closest("[data-calendar-meeting-minimize]")) {
          event.preventDefault();
        }
      }}
    >
      <Dialog.Title className="sr-only">{t("calendarUi.meeting.time")}</Dialog.Title>
      <div className="sticky top-0 z-10 flex items-start justify-between gap-2 border-b border-border-subtle bg-bg-elevated px-3 py-2">
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="neutral"
            aria-pressed={endpoint === "startsAt"}
            onClick={() => onEndpointChange("startsAt")}
          >
            {t("calendarUi.meeting.startsAt")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="neutral"
            aria-pressed={endpoint === "endsAt"}
            onClick={() => onEndpointChange("endsAt")}
          >
            {t("calendarUi.meeting.endsAt")}
          </Button>
        </div>
        <DialogCloseIconButton className="grid size-8 place-items-center" />
      </div>
      {allDay ? (
        <DatePicker
          className="!w-full !rounded-none !border-0 !px-4 !py-2"
          value={value}
          aria-label={pickerLabel}
          onValueChange={onValueChange}
        />
      ) : (
        <DateTimePicker
          className="!w-full"
          datePickerProps={{ className: "!rounded-none !border-0 !px-4 !py-2" }}
          timePickerProps={{
            className: "!m-0 !rounded-none !border-x-0 !border-b-0 !px-4 !py-2",
          }}
          value={value}
          aria-label={pickerLabel}
          onValueChange={onValueChange}
        />
      )}
    </Dialog.Content>
  );
}

export function CalendarMeetingSchedule({
  startsAt,
  endsAt,
  allDay,
  errorId,
  showAllDay = true,
  disabled = false,
  picker: { endpoint, onEndpointChange },
  onChange,
}: Readonly<CalendarMeetingScheduleProps>) {
  const { t, locale } = useTranslation();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const open = endpoint != null && !disabled;
  const formatDate = new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const formatTime = new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const start = formatDate.format(startsAt);
  const end = formatDate.format(endsAt);
  const oneDay = calendarDayKey(startsAt) === calendarDayKey(endsAt);
  let dateLabel = oneDay ? start : `${start} – ${end}`;
  if (!allDay) {
    const endTime = formatTime.format(endsAt);
    const endLabel = oneDay ? endTime : `${end} · ${endTime}`;
    dateLabel = `${start} · ${formatTime.format(startsAt)} – ${endLabel}`;
  }

  function updateEndpoint(value: Date) {
    if (endpoint === "startsAt") {
      if (allDay) {
        onChange({
          startsAt: moveTimeToDay(startsAt, value),
          endsAt: value > startOfCalendarDay(endsAt) ? moveTimeToDay(endsAt, value) : endsAt,
          allDay,
        });
        return;
      }
      const duration = Math.max(30 * 60_000, endsAt.getTime() - startsAt.getTime());
      onChange({
        startsAt: value,
        endsAt: value >= endsAt ? new Date(value.getTime() + duration) : endsAt,
        allDay,
      });
    } else if (endpoint === "endsAt") {
      onChange({ startsAt, endsAt: allDay ? moveTimeToDay(endsAt, value) : value, allDay });
    }
  }

  return (
    <div className="calendar-meeting-schedule">
      <span className="calendar-meeting__label">{t("calendarUi.meeting.time")}</span>
      <Dialog.Root
        modal={false}
        open={open}
        onOpenChange={(nextOpen) => onEndpointChange(nextOpen ? "startsAt" : null)}
      >
        <Dialog.Trigger asChild>
          <button
            ref={triggerRef}
            type="button"
            className="calendar-meeting__date-control"
            aria-describedby={errorId}
            disabled={disabled}
          >
            <span className="sr-only">{t("calendarUi.meeting.time")}: </span>
            <span className="truncate">{dateLabel}</span>
            <Icon name="calendar_month" size={22} className="text-text-muted" />
          </button>
        </Dialog.Trigger>
        {open && endpoint != null ? (
          <CalendarMeetingTimePopover
            anchorRef={triggerRef}
            endpoint={endpoint}
            value={endpoint === "endsAt" ? endsAt : startsAt}
            allDay={allDay}
            onEndpointChange={onEndpointChange}
            onValueChange={updateEndpoint}
          />
        ) : null}
      </Dialog.Root>
      {showAllDay ? (
        <label className="calendar-meeting-schedule__all-day">
          <Checkbox
            shape="square"
            checked={allDay}
            disabled={disabled}
            onChange={(event) => onChange({ startsAt, endsAt, allDay: event.target.checked })}
          />
          {t("calendarUi.meeting.allDay")}
        </label>
      ) : null}
    </div>
  );
}
