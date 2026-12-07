import { useMemo, useState, useSyncExternalStore } from "react";
import { useTranslation } from "~/i18n/i18n";
import { calendarColor, projectCalendarEvent } from "./calendar-event-projection.lib";
import type { CalendarFilterGroup } from "../features/navigation";
import type { CalendarCaldavAccount } from "../model/accounts/calendar-accounts.model";
import type { CalendarCatalogEntry } from "../model/calendars/calendars.model";
import type { CalendarEventRecord } from "../model/events/calendar-events.model";
import type { CalendarRuntime } from "../runtime/calendar-runtime.lib";

type FilterCalendar = CalendarFilterGroup["calendars"][number];

function catalogGroups(
  calendars: Iterable<CalendarCatalogEntry>,
  accounts: ReadonlyMap<string, CalendarCaldavAccount>,
  creatableIds: ReadonlySet<string>,
  personalName: string,
  importedName: string,
): CalendarFilterGroup[] {
  const personal: FilterCalendar[] = [];
  const imported: FilterCalendar[] = [];
  const groups = new Map<string, { name: string; calendars: FilterCalendar[] }>();
  for (const { id, name, externalAccountId, readOnly } of calendars) {
    const createOnly = externalAccountId != null && creatableIds.has(id);
    const row = {
      id,
      name,
      color: calendarColor(id),
      readOnly: readOnly || (externalAccountId != null && !createOnly),
      createOnly,
    };
    if (externalAccountId == null) {
      personal.push(row);
      continue;
    }
    const account = accounts.get(externalAccountId.toLowerCase());
    if (account == null) {
      imported.push(row);
      continue;
    }
    const group = groups.get(account.id) ?? { name: account.name, calendars: [] };
    group.calendars.push(row);
    groups.set(account.id, group);
  }
  return [
    { id: "personal", name: personalName, calendars: personal, defaultExpanded: true },
    ...[...groups].map(([id, group]) => ({ id, ...group, defaultExpanded: true })),
    { id: "imported", name: importedName, calendars: imported, defaultExpanded: true },
  ].filter((group) => group.calendars.length > 0);
}

function preferredCalendarId(
  writable: readonly CalendarCatalogEntry[],
  lastCreated: string | null,
) {
  if (lastCreated != null && writable.some(({ id }) => id === lastCreated)) return lastCreated;
  if (writable.length === 1) return writable[0]?.id ?? null;
  const primary = writable.filter((calendar) => calendar.primary);
  return primary.length === 1 ? (primary[0]?.id ?? null) : null;
}

export function useCalendarSessionCatalog({
  accounts,
  calendars,
  canCreateEvent,
}: CalendarRuntime) {
  const { t } = useTranslation();
  const connections = useSyncExternalStore(accounts.subscribe, accounts.getSnapshot);
  const catalog = useSyncExternalStore(calendars.subscribe, calendars.getSnapshot);
  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(() => new Set());
  const [lastCreatedCalendar, selectCreatedCalendar] = useState<string | null>(null);
  const entries = [...catalog.calendars.values()];
  const creatable = entries.filter(({ id }) => canCreateEvent(id));
  const creatableIds = new Set(creatable.map(({ id }) => id));
  const groups = catalogGroups(
    catalog.calendars.values(),
    connections.accounts,
    creatableIds,
    t("calendarUi.catalog.local"),
    t("calendarUi.catalog.imported"),
  );
  const enabled = useMemo(
    () => new Set([...catalog.calendars.keys()].filter((id) => !hiddenIds.has(id))),
    [catalog.calendars, hiddenIds],
  );
  const writable = entries.filter((calendar) => calendars.canWrite(calendar.id));
  const options = writable.map(({ id, name }) => ({ value: id, label: name }));
  const createOptions = creatable.map(({ id, name }) => ({ value: id, label: name }));
  const unavailable = !catalog.isComplete && catalog.status === "error";

  function projectRecord(record: CalendarEventRecord) {
    return projectCalendarEvent(record, catalog.calendars.get(record.calendarId)?.name);
  }

  function projectRecords(records: readonly CalendarEventRecord[]) {
    return records.filter(({ calendarId }) => enabled.has(calendarId)).map(projectRecord);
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
    writable,
    options,
    createOptions,
    connections,
    status: catalog.status === "idle" ? ("loading" as const) : catalog.status,
    loading: !catalog.isComplete && !unavailable,
    unavailable,
    canWrite: calendars.canWrite,
    preferred: preferredCalendarId(creatable, lastCreatedCalendar),
    calendarName: (id: string) => catalog.calendars.get(id)?.name,
    selectCreatedCalendar,
    projectRecord,
    projectRecords,
    toggleCalendar,
    retry: () => {
      void calendars.load();
    },
    refreshConnections: () => {
      void accounts.load();
    },
  };
}
