import * as Dialog from "@radix-ui/react-dialog";
import { useLayoutEffect, useRef } from "react";
import { useTranslation } from "~/i18n/i18n";
import {
  computeFloatingPickerPosition,
  observeFloatingPickerLayout,
} from "~/shared/lib/floating-panel-position.lib";
import { DialogCloseIconButton } from "~/shared/ui/app-dialog";
import { Button } from "~/shared/ui/button";
import { DateTimePicker } from "~/shared/ui/date-time-picker";
import { Icon } from "~/shared/ui/icon";
import { calendarDayKey } from "../../model/calendar-dates.lib";
import type { CalendarEventDraft } from "./calendar-meeting.types";
import type { RefObject } from "react";

type Endpoint = "startsAt" | "endsAt";
type ScheduleDraft = Pick<CalendarEventDraft, Endpoint>;

export interface CalendarMeetingSchedulePicker {
  endpoint: Endpoint | null;
  onEndpointChange: (endpoint: Endpoint | null) => void;
}

interface CalendarMeetingScheduleProps extends ScheduleDraft {
  onChange: (range: ScheduleDraft) => void;
  errorId?: string;
  picker: CalendarMeetingSchedulePicker;
  disabled?: boolean;
}

interface CalendarMeetingTimePopoverProps {
  anchorRef: RefObject<HTMLButtonElement | null>;
  endpoint: Endpoint;
  value: Date;
  onEndpointChange: (endpoint: Endpoint) => void;
  onValueChange: (value: Date) => void;
}

function CalendarMeetingTimePopover({
  anchorRef,
  endpoint,
  value,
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

    return observeFloatingPickerLayout(
      anchor,
      panel,
      updatePosition,
      anchor.closest(".calendar-meeting-dialog"),
    );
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
    </Dialog.Content>
  );
}

export function CalendarMeetingSchedule({
  startsAt,
  endsAt,
  errorId,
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
  const endTime = formatTime.format(endsAt);
  const endLabel = oneDay ? endTime : `${end} · ${endTime}`;
  const dateLabel = `${start} · ${formatTime.format(startsAt)} – ${endLabel}`;

  function updateEndpoint(value: Date) {
    if (endpoint === "startsAt") {
      const duration = Math.max(30 * 60_000, endsAt.getTime() - startsAt.getTime());
      onChange({
        startsAt: value,
        endsAt: value >= endsAt ? new Date(value.getTime() + duration) : endsAt,
      });
    } else if (endpoint === "endsAt") {
      onChange({ startsAt, endsAt: value });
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
            onEndpointChange={onEndpointChange}
            onValueChange={updateEndpoint}
          />
        ) : null}
      </Dialog.Root>
    </div>
  );
}
