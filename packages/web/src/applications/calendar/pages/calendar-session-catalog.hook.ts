import { useMemo, useState, useSyncExternalStore } from "react";
import { useTranslation } from "~/i18n/i18n";
import { calendarColor, projectCalendarEvent } from "./calendar-event-projection.lib";
import type { CalendarFilterGroup } from "../features/navigation";
import type { CalendarCatalogEntry } from "../model/calendars/calendars.model";
import type { CalendarEventRecord } from "../model/events/calendar-events.model";
import type { CalendarRuntime } from "../runtime/calendar-runtime.lib";

function preferredCalendarId(
  writable: readonly CalendarCatalogEntry[],
  lastCreated: string | null,
) {
  const primary = writable.find((calendar) => calendar.primary);
  if (primary) return primary.id;
  if (lastCreated != null && writable.some(({ id }) => id === lastCreated)) return lastCreated;
  return writable.length === 1 ? (writable[0]?.id ?? null) : null;
}

export function useCalendarSessionCatalog({ calendars, owner }: CalendarRuntime) {
  const { t } = useTranslation();
  const catalog = useSyncExternalStore(calendars.subscribe, calendars.getSnapshot);
  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(() => new Set());
  const entries = [...catalog.calendars.values()];
  const groups: CalendarFilterGroup[] =
    entries.length === 0
      ? []
      : [
          {
            id: "personal",
            name: t("calendarUi.catalog.local"),
            calendars: entries.map(({ id, name, readOnly }) => ({
              id,
              name,
              readOnly,
              color: calendarColor(id),
            })),
            defaultExpanded: true,
          },
        ];
  const enabled = useMemo(
    () => new Set([...catalog.calendars.keys()].filter((id) => !hiddenIds.has(id))),
    [catalog.calendars, hiddenIds],
  );
  const writable = entries.filter((calendar) => calendars.canWrite(calendar.id));
  const options = writable.map(({ id, name }) => ({ value: id, label: name }));
  const unavailable = !catalog.isComplete && catalog.status === "error";

  const user = owner.userUuid.toLowerCase();
  function organizer(record: CalendarEventRecord) {
    return record.authorId == null || record.authorId === user;
  }

  function canView(record: CalendarEventRecord) {
    return (
      catalog.calendars.has(record.calendarId) &&
      (organizer(record) || record.participantIds?.includes(user) === true)
    );
  }

  function projectRecord(record: CalendarEventRecord) {
    return projectCalendarEvent(record, catalog.calendars.get(record.calendarId)?.name);
  }

  function projectRecords(records: readonly CalendarEventRecord[]) {
    return records
      .filter((record) => enabled.has(record.calendarId) && canView(record))
      .map(projectRecord);
  }

  function toggleCalendar(id: string) {
    setHiddenIds((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return {
    groups,
    enabled,
    manageable: writable.filter((calendar) => !calendar.primary),
    options,
    status: catalog.status === "idle" ? ("loading" as const) : catalog.status,
    loading: !catalog.isComplete && !unavailable,
    unavailable,
    preferred: preferredCalendarId(writable, catalog.preferredCalendarId),
    canView,
    organizer,
    canEdit: (record: CalendarEventRecord) =>
      canView(record) &&
      calendars.canWrite(record.calendarId) &&
      (organizer(record) || record.participantsCanEdit === true),
    calendarName: (id: string) => catalog.calendars.get(id)?.name,
    projectRecord,
    projectRecords,
    toggleCalendar,
    retry: () => {
      void calendars.load();
    },
  };
}
