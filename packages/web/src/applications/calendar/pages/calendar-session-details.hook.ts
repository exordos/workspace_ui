import { useEffect, useState } from "react";
import { calendarEventFieldsMatch } from "../model/events/calendar-event.types";
import type { useCalendarSessionActions } from "./calendar-session-actions.hook";
import type { useCalendarSessionCatalog } from "./calendar-session-catalog.hook";
import type { CalendarWorkspaceProps } from "./calendar-workspace.ui";
import type {
  CalendarEventDetailsState,
  CalendarEventRecord,
} from "../model/events/calendar-events.model";
import type { CalendarRuntime } from "../runtime/calendar-runtime.lib";

type Details = ReadonlyMap<string, CalendarEventDetailsState>;

export interface CalendarLinkedEvent {
  id: string;
  onClose: () => void;
}

function useEventDetails(
  events: CalendarRuntime["events"],
  details: Details,
  id: string | null | undefined,
  fallback?: CalendarEventRecord | null,
) {
  useEffect(() => (id == null ? undefined : events.openDetails(id)), [events, id]);
  const state = id == null ? undefined : details.get(id);
  const record =
    state?.status === "missing" || state?.accessDenied ? null : (state?.event ?? fallback ?? null);
  return { state, record };
}

export function useCalendarSessionSelection(
  events: CalendarRuntime["events"],
  details: Details,
  findEvent: (id: string) => CalendarEventRecord | undefined,
  catalog: ReturnType<typeof useCalendarSessionCatalog>,
  linked?: CalendarLinkedEvent,
) {
  const [localId, selectLocal] = useState<string | null>(null);
  const linkedId = linked?.id;
  const id = linkedId ?? localId;
  const fallback = id == null || linkedId != null ? null : findEvent(id);
  const { record, state } = useEventDetails(events, details, id, fallback);
  useEffect(() => {
    if (linkedId != null) void events.retryDetails(linkedId);
  }, [events, linkedId]);

  function select(next: string | null) {
    if (linkedId != null && linkedId === next) return;
    selectLocal(next);
    linked?.onClose();
  }

  const visible =
    record != null &&
    catalog.canView(record) &&
    state?.status !== "error" &&
    (linkedId == null || state?.status === "ready")
      ? record
      : null;
  const close = () => select(null);
  let loadStatus: "loading" | "error" | "missing" = "loading";
  if (state?.status === "error" || catalog.unavailable) loadStatus = "error";
  else if (state?.status === "missing" || (state?.status === "ready" && !catalog.loading)) {
    loadStatus = "missing";
  }
  const status: CalendarWorkspaceProps["detailsStatus"] =
    id == null || visible != null
      ? undefined
      : {
          id,
          status: loadStatus,
          onClose: close,
          onRetry: () => {
            if (catalog.unavailable) catalog.retry();
            void events.retryDetails(id);
          },
        };
  return { id, record, visible, status, select, close };
}

export function calendarDetailsView(
  selection: ReturnType<typeof useCalendarSessionSelection>,
  catalog: ReturnType<typeof useCalendarSessionCatalog>,
  actions: ReturnType<typeof useCalendarSessionActions>,
): CalendarWorkspaceProps["details"] {
  const record = selection.visible;
  if (record == null) return undefined;
  const writable = catalog.canEdit(record);
  const canMove =
    writable &&
    catalog.organizer(record) &&
    catalog.options.some(({ value }) => value !== record.calendarId);
  return {
    event: catalog.projectRecord(record),
    description: record.description ?? undefined,
    onClose: selection.close,
    onEdit: writable ? () => actions.openEdit(record) : undefined,
    onMove: canMove ? () => actions.openMove(record.id) : undefined,
  };
}

function eventChanged(
  baseline: CalendarEventRecord | undefined,
  current: CalendarEventRecord | null,
) {
  return (
    baseline != null &&
    current != null &&
    (baseline.calendarId !== current.calendarId || !calendarEventFieldsMatch(baseline, current))
  );
}

export function useCalendarSessionEditor({
  events,
  details,
  selection,
  catalog,
  actions,
}: Readonly<{
  events: CalendarRuntime["events"];
  details: Details;
  selection: ReturnType<typeof useCalendarSessionSelection>;
  catalog: ReturnType<typeof useCalendarSessionCatalog>;
  actions: ReturnType<typeof useCalendarSessionActions>;
}>) {
  const { dialog } = actions;
  const baseline = dialog?.kind === "event" ? dialog.baseline : undefined;
  const editedId = dialog?.kind === "move" ? dialog.id : baseline?.id;
  const fallback = editedId != null && editedId === selection.id ? selection.record : baseline;
  const { record, state } = useEventDetails(events, details, editedId, fallback);
  const writable = record != null && catalog.canEdit(record);
  const destinationOptions = catalog.options.filter(
    (option) => option.value !== record?.calendarId,
  );
  const meeting: CalendarWorkspaceProps["meeting"] =
    dialog?.kind === "event"
      ? {
          draftKey: dialog.id,
          dialog: {
            open: actions.dialogVisible,
            mode: baseline == null ? "create" : "edit",
            draft: dialog.draft,
            participantEdit: baseline != null && !catalog.organizer(baseline),
            calendarOptions: catalog.options,
            calendarName: record == null ? undefined : catalog.calendarName(record.calendarId),
            resumeRequest: dialog.resume,
            onDraftChange: actions.setDraft,
            onOpenChange: (open) => {
              if (!open) actions.close();
            },
            onSubmit: actions.save,
            onDelete: baseline != null && writable ? actions.removeEvent : undefined,
            readOnly: baseline != null && !writable,
            accessDenied: state?.accessDenied,
            changedRemotely: eventChanged(baseline, record),
            pending: actions.pending,
            issue: actions.issue,
            onReconcile: actions.reconcile,
          },
        }
      : undefined;
  return { meeting, writable, destinationOptions };
}
