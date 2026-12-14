import { useLayoutEffect, useRef } from "react";
import { useTranslation } from "~/i18n/i18n";
import { Button } from "~/shared/ui/button";
import { FloatingLoadingOverlay } from "~/shared/ui/loading";
import { Sidebar } from "~/shared/ui/sidebar";
import { CalendarMeetingDetails, CalendarMeetingDialog } from "../features/meeting";
import { CalendarSidebar, CalendarToolbar } from "../features/navigation";
import { CalendarAgenda, CalendarDayAgenda } from "../features/schedule/calendar-agenda.ui";
import { CalendarMonth } from "../features/schedule/calendar-month.ui";
import { CalendarWeek } from "../features/schedule/calendar-week.ui";
import { calendarDayKey } from "../model/calendar-dates.lib";
import { calendarSidebarResize } from "./calendar-sidebar-resize.ui";
import type { CalendarMeetingDetailsProps, CalendarEventDialogProps } from "../features/meeting";
import type { CalendarFilterGroup, CalendarSidebarCatalogProps } from "../features/navigation";
import type { CalendarAgendaData } from "../features/schedule/calendar-agenda.ui";
import type { CalendarEvent, CalendarView } from "../model/calendar.types";
import "./calendar-workspace.css";

export interface CalendarWorkspaceProps {
  date: Date;
  today: Date;
  view: CalendarView;
  events: readonly CalendarEvent[];
  eventsLoading?: boolean;
  onRetryEvents?: () => void;
  agenda: CalendarAgendaData;
  groups: readonly CalendarFilterGroup[];
  enabledCalendarIds: ReadonlySet<string>;
  catalog?: CalendarSidebarCatalogProps;
  details?: CalendarMeetingDetailsProps;
  detailsStatus?: {
    id: string;
    status: "loading" | "error" | "missing";
    onClose: () => void;
    onRetry: () => void;
  };
  meeting?: { draftKey: string; dialog: CalendarEventDialogProps };
  showAgenda: boolean;
  onToggleAgenda: () => void;
  onDateChange: (date: Date) => void;
  onViewChange: (view: CalendarView) => void;
  onNavigate: (direction: -1 | 1) => void;
  onToday: () => void;
  onToggleCalendar: (id: string) => void;
  onCreate: () => void;
  onSelectEvent: (event: CalendarEvent) => void;
  onSelectGridDate: (date: Date) => void;
}

export function CalendarWorkspace({
  date,
  today,
  view,
  events,
  eventsLoading,
  onRetryEvents,
  agenda,
  groups,
  enabledCalendarIds,
  catalog,
  details,
  detailsStatus,
  meeting,
  showAgenda,
  onToggleAgenda,
  onDateChange,
  onViewChange,
  onNavigate,
  onToday,
  onToggleCalendar,
  onCreate,
  onSelectEvent,
  onSelectGridDate,
}: Readonly<CalendarWorkspaceProps>) {
  const { t } = useTranslation();
  const detailsHeading = useRef<HTMLHeadingElement>(null);
  const dayHeading = useRef<HTMLHeadingElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const detailsTrigger = useRef<HTMLButtonElement | null>(null);
  const focusDetailsId = useRef<string | null>(null);
  const restoreDetailsFocus = useRef(false);
  const focusDay = useRef(false);
  const selectedEventId = details?.event.id ?? detailsStatus?.id;

  useLayoutEffect(() => {
    if (selectedEventId != null) {
      if (focusDetailsId.current === selectedEventId) {
        focusDetailsId.current = null;
        detailsHeading.current?.focus();
      }
      return;
    }
    const trigger = detailsTrigger.current;
    detailsTrigger.current = null;
    focusDetailsId.current = null;
    if (!restoreDetailsFocus.current) return;

    restoreDetailsFocus.current = false;
    const target =
      trigger?.isConnected && !trigger.closest("[inert]")
        ? trigger
        : (dayHeading.current ?? menuButton.current);
    target?.focus({ preventScroll: true });
  }, [selectedEventId]);

  useLayoutEffect(() => {
    if (view === "day" && focusDay.current) {
      focusDay.current = false;
      dayHeading.current?.focus();
    }
  }, [view]);

  const selectEvent = (event: CalendarEvent, trigger: HTMLButtonElement) => {
    detailsTrigger.current = trigger;
    if (event.id === selectedEventId) detailsHeading.current?.focus();
    else focusDetailsId.current = event.id;
    onSelectEvent(event);
  };
  const showGridDate = (selected: Date) => {
    focusDay.current = true;
    onSelectGridDate(selected);
  };

  const scheduleProps = { date, today, selectedEventId, onSelectEvent: selectEvent };
  const agendaVisible = view !== "day" && showAgenda;
  const hasDetails = details != null || detailsStatus != null;
  const rightVisible = hasDetails || agendaVisible;
  const agendaCovered = !agendaVisible || hasDetails;
  const loadError = onRetryEvents ? (
    <>
      <p role="alert" className="text-text-muted">
        {t("calendarUi.schedule.loadError")}
      </p>
      <Button appearance="ghost" variant="neutral" onClick={onRetryEvents}>
        {t("calendarUi.schedule.retry")}
      </Button>
    </>
  ) : null;

  return (
    <section
      aria-label={t("nav.calendar")}
      className="calendar-workspace"
      data-side-panel={rightVisible || undefined}
    >
      <Sidebar
        className="calendar-workspace__left"
        resize={{
          ...calendarSidebarResize("left"),
          label: t("calendarUi.navigation.resizeCalendars"),
        }}
      >
        <CalendarSidebar
          date={date}
          view={view}
          groups={groups}
          enabledCalendarIds={enabledCalendarIds}
          catalog={catalog}
          onDateChange={onDateChange}
          onToggleCalendar={onToggleCalendar}
          onCreate={onCreate}
        />
      </Sidebar>
      <div className="calendar-workspace__center">
        <div className="calendar-workspace__toolbar">
          <CalendarToolbar
            date={date}
            view={view}
            onViewChange={onViewChange}
            onPrevious={() => onNavigate(-1)}
            onNext={() => onNavigate(1)}
            onToday={onToday}
            onDateChange={onDateChange}
            showAgenda={showAgenda}
            onToggleAgenda={view === "day" ? undefined : onToggleAgenda}
            menuButtonRef={menuButton}
          />
        </div>
        {view === "month" && eventsLoading ? (
          <p role="status" className="calendar-workspace__toolbar text-text-muted">
            {t("calendarUi.schedule.loading")}
          </p>
        ) : null}
        {view === "month" && loadError ? (
          <div className="calendar-workspace__toolbar flex flex-wrap items-center gap-2">
            {loadError}
          </div>
        ) : null}
        {view === "week" ? (
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
            <CalendarWeek
              {...scheduleProps}
              events={events}
              onSelectDate={showGridDate}
              onWeekChange={onDateChange}
            />
            <FloatingLoadingOverlay
              visible={Boolean(eventsLoading) && loadError == null}
              label={t("calendarUi.schedule.loading")}
              position="bottom-center"
            />
            {loadError ? (
              <div className="pointer-events-none absolute inset-x-2 bottom-2 z-float flex justify-center">
                <div className="pointer-events-auto flex max-w-full flex-wrap items-center gap-2 rounded-lg border border-border-subtle bg-bg-elevated px-3 py-1 shadow-sm">
                  {loadError}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
        {view === "month" ? (
          <CalendarMonth {...scheduleProps} events={events} onSelectDate={showGridDate} />
        ) : null}
        {view === "day" ? (
          <CalendarDayAgenda
            key={calendarDayKey(date)}
            {...scheduleProps}
            events={events}
            headingRef={dayHeading}
            loading={eventsLoading}
            onRetry={onRetryEvents}
          />
        ) : null}
      </div>
      <Sidebar
        className="calendar-workspace__right"
        hidden={!rightVisible}
        resize={{
          ...calendarSidebarResize("right"),
          label: t("calendarUi.navigation.resizeEvents"),
          handleClassName: "calendar-workspace__right-resize",
        }}
      >
        <div
          className="calendar-workspace__right-view"
          aria-hidden={agendaCovered || undefined}
          inert={agendaCovered || undefined}
        >
          <CalendarAgenda
            {...scheduleProps}
            {...agenda}
            onClose={() => {
              onToggleAgenda();
              menuButton.current?.focus({ preventScroll: true });
            }}
          />
        </div>
        {details ? (
          <div className="calendar-workspace__right-view">
            <CalendarMeetingDetails
              {...details}
              headingRef={detailsHeading}
              onClose={() => {
                restoreDetailsFocus.current = true;
                details.onClose();
              }}
            />
          </div>
        ) : null}
        {detailsStatus ? (
          <aside className="calendar-workspace__right-view flex flex-col gap-3 bg-bg-elevated p-4">
            <h2 tabIndex={-1} ref={detailsHeading}>
              {t("calendarUi.meeting.meeting")}
            </h2>
            <p role={detailsStatus.status === "error" ? "alert" : "status"}>
              {t(`calendarUi.meeting.detailsStatus.${detailsStatus.status}`)}
            </p>
            {detailsStatus.status === "error" ? (
              <Button type="button" variant="neutral" onClick={detailsStatus.onRetry}>
                {t("calendarUi.schedule.retry")}
              </Button>
            ) : null}
            <Button
              type="button"
              variant="neutral"
              onClick={() => {
                restoreDetailsFocus.current = true;
                detailsStatus.onClose();
              }}
            >
              {t("common.close")}
            </Button>
          </aside>
        ) : null}
      </Sidebar>
      {meeting?.dialog.open ? (
        <CalendarMeetingDialog
          key={meeting.draftKey}
          {...meeting.dialog}
          getFallbackFocus={
            meeting.dialog.getFallbackFocus ??
            (() => detailsHeading.current ?? dayHeading.current ?? menuButton.current)
          }
        />
      ) : null}
    </section>
  );
}
