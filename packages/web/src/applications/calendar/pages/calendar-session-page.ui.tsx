import { useSyncExternalStore } from "react";
import { CalendarEventMoveDialog } from "../features/meeting";
import { CalendarCaldavDialog, CalendarCatalogDialog } from "../features/navigation";
import { calendarEventRangeKey } from "../model/events/calendar-events.model";
import { useCalendarSessionActions } from "./calendar-session-actions.hook";
import { useCalendarSessionCatalog } from "./calendar-session-catalog.hook";
import {
  calendarDetailsView,
  useCalendarSessionEditor,
  useCalendarSessionSelection,
} from "./calendar-session-details.hook";
import { useCalendarSessionLifecycle } from "./calendar-session-lifecycle.hook";
import {
  CalendarRangeSubscription,
  useCalendarSessionSchedule,
} from "./calendar-session-schedule.hook";
import { CalendarWorkspace } from "./calendar-workspace.ui";
import type { CalendarLinkedEvent } from "./calendar-session-details.hook";
import type { CalendarRuntime } from "../runtime/calendar-runtime.lib";

function CalendarSessionDialogs({
  runtime,
  actions,
  catalog,
  editor,
}: Readonly<{
  runtime: CalendarRuntime;
  actions: ReturnType<typeof useCalendarSessionActions>;
  catalog: ReturnType<typeof useCalendarSessionCatalog>;
  editor: ReturnType<typeof useCalendarSessionEditor>;
}>) {
  const sharedProps = {
    open: actions.dialogVisible,
    onClose: actions.close,
    onCloseAutoFocus: actions.restoreOpener,
    pending: actions.pending,
    issue: actions.issue,
    onReconcile: actions.reconcile,
  };
  switch (actions.dialog?.kind) {
    case "move":
      return (
        <CalendarEventMoveDialog
          key={actions.dialog.id}
          {...sharedProps}
          options={editor.destinationOptions}
          readOnly={!editor.writable}
          onMove={actions.moveEvent}
        />
      );
    case "catalog":
      return (
        <CalendarCatalogDialog
          {...sharedProps}
          calendars={catalog.writable}
          onSubmit={actions.saveCalendar}
          onClearIssue={actions.clearIssue}
        />
      );
    case "accounts":
      return (
        <CalendarCaldavDialog
          accounts={[...catalog.connections.accounts.values()]}
          status={catalog.connections.status}
          onLoad={catalog.refreshConnections}
          onConnect={runtime.accounts.connect}
          onDisconnect={runtime.accounts.disconnect}
          onReconnect={runtime.accounts.reconnect}
          onClose={actions.close}
          onCloseAutoFocus={actions.restoreOpener}
        />
      );
    default:
      return null;
  }
}

export function CalendarSessionPage({
  runtime,
  runtimeGeneration,
  linkedEvent,
}: Readonly<{
  runtime: CalendarRuntime;
  runtimeGeneration: number;
  linkedEvent?: CalendarLinkedEvent;
}>) {
  const { events } = runtime;
  const snapshot = useSyncExternalStore(events.subscribe, events.getSnapshot);
  const catalog = useCalendarSessionCatalog(runtime);
  const schedule = useCalendarSessionSchedule(events, snapshot.ranges);
  const selection = useCalendarSessionSelection(
    events,
    snapshot.details,
    schedule.findEvent,
    linkedEvent,
  );
  const actions = useCalendarSessionActions({
    runtime,
    selectEvent: selection.select,
  });
  const editor = useCalendarSessionEditor({
    events,
    details: snapshot.details,
    selection,
    catalog,
    actions,
  });
  useCalendarSessionLifecycle(runtime, runtimeGeneration);

  const agendaError = catalog.unavailable || schedule.agendaError;
  const agendaLoading = catalog.loading || schedule.agendaLoading;

  function retryGrid() {
    if (catalog.unavailable) catalog.retry();
    if (schedule.gridError) schedule.retryGrid();
  }

  function retryAgenda() {
    if (catalog.unavailable) catalog.retry();
    schedule.retryAgenda();
  }

  return (
    <>
      {schedule.gridRanges.map((range) => (
        <CalendarRangeSubscription
          key={calendarEventRangeKey(range)}
          events={events}
          range={range}
        />
      ))}
      {schedule.agendaRanges.map((range) => (
        <CalendarRangeSubscription
          key={calendarEventRangeKey(range)}
          events={events}
          range={range}
        />
      ))}
      <CalendarWorkspace
        date={schedule.date}
        today={schedule.today}
        view={schedule.view}
        events={catalog.projectRecords(schedule.gridRecords)}
        eventsLoading={catalog.loading || schedule.gridLoading}
        onRetryEvents={catalog.unavailable || schedule.gridError ? retryGrid : undefined}
        agenda={{
          events: catalog.projectRecords(schedule.agendaRecords),
          mode: schedule.agendaMode,
          onModeChange: schedule.changeAgendaMode,
          loading: agendaLoading,
          onRetry: agendaError ? retryAgenda : undefined,
          onLoadMore: agendaLoading || agendaError ? undefined : schedule.loadMore,
        }}
        groups={catalog.groups}
        enabledCalendarIds={catalog.enabled}
        catalog={{
          status: catalog.status,
          createEventAvailable: catalog.createOptions.length > 0,
          onRetry: catalog.retry,
          onManage: actions.openCatalog,
          onManageAccounts: actions.openAccounts,
          onResumeWrite: actions.issue === "unknown" ? actions.resume : undefined,
        }}
        details={calendarDetailsView(selection, catalog, actions)}
        detailsStatus={selection.status}
        meeting={editor.meeting}
        showAgenda={schedule.showAgenda}
        onToggleAgenda={schedule.toggleAgenda}
        onDateChange={schedule.setDate}
        onViewChange={schedule.setView}
        onNavigate={schedule.navigate}
        onToday={schedule.goToToday}
        onToggleCalendar={catalog.toggleCalendar}
        onCreate={() => actions.openCreate(schedule.date, catalog.preferred)}
        onSelectEvent={(event) => selection.select(event.id)}
        onSelectGridDate={schedule.openDay}
      />
      <CalendarSessionDialogs
        runtime={runtime}
        actions={actions}
        catalog={catalog}
        editor={editor}
      />
    </>
  );
}
