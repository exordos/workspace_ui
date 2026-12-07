import { useId, useState } from "react";
import { useTranslation } from "~/i18n/i18n";
import { Badge } from "~/shared/ui/badge";
import { Button } from "~/shared/ui/button";
import { Checkbox } from "~/shared/ui/checkbox";
import { DatePicker } from "~/shared/ui/date-picker";
import { Icon } from "~/shared/ui/icon";
import { ScrollArea } from "~/shared/ui/scroll-area";
import type { CalendarColor, CalendarView } from "../../model/calendar.types";
import "../../model/calendar-colors.css";

interface CalendarFilter {
  id: string;
  name: string;
  color: CalendarColor;
  eventCount?: number;
  readOnly?: boolean;
  createOnly?: boolean;
}

export interface CalendarFilterGroup {
  id: string;
  name: string;
  calendars: readonly CalendarFilter[];
  eventCount?: number;
  defaultExpanded?: boolean;
}

export interface CalendarSidebarCatalogProps {
  status: "loading" | "ready" | "error";
  createEventAvailable: boolean;
  onRetry: () => void;
  onManage: () => void;
  onManageAccounts?: () => void;
  onResumeWrite?: () => void;
}

interface CalendarSidebarProps {
  date: Date;
  view: CalendarView;
  groups: readonly CalendarFilterGroup[];
  enabledCalendarIds: ReadonlySet<string>;
  catalog?: CalendarSidebarCatalogProps;
  onDateChange: (date: Date) => void;
  onToggleCalendar: (id: string) => void;
  onCreate: () => void;
}

function CalendarFilterGroupRows({
  group,
  expandedInitially,
  enabledCalendarIds,
  onToggleCalendar,
}: Readonly<{
  group: CalendarFilterGroup;
  expandedInitially: boolean;
  enabledCalendarIds: ReadonlySet<string>;
  onToggleCalendar: (id: string) => void;
}>) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(expandedInitially);
  const listId = useId();
  return (
    <li className="min-w-0">
      <Button
        type="button"
        variant="neutral"
        appearance="ghost"
        aria-expanded={expanded}
        aria-controls={listId}
        fullWidth
        className="h-5! justify-start! px-3! text-text-primary! gap-2"
        onClick={() => setExpanded(!expanded)}
      >
        <Icon
          name={expanded ? "chevron-up" : "chevron-down"}
          size={20}
          className="shrink-0 text-icon-base"
        />
        <span className="min-w-0 flex-1 truncate text-start" title={group.name}>
          {group.name}
        </span>
        {group.eventCount != null && group.eventCount > 0 ? (
          <Badge count={group.eventCount} variant="muted" size="sm" className="shrink-0" />
        ) : null}
      </Button>
      <ul id={listId} hidden={!expanded} className="mt-2 divide-y divide-border-subtle">
        {group.calendars.map((calendar) => (
          <li key={calendar.id} data-calendar-color={calendar.color}>
            <label className="hover:bg-sidebar-item-hover flex min-h-[42px] cursor-pointer items-center gap-3 px-3 text-sm text-text-primary [--checkbox-checked-color:var(--calendar-color)]">
              <Checkbox
                shape="square"
                checked={enabledCalendarIds.has(calendar.id)}
                onChange={() => onToggleCalendar(calendar.id)}
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate" title={calendar.name}>
                  {calendar.name}
                </span>
                {calendar.readOnly ? (
                  <span className="block text-xs text-text-secondary">
                    {t("calendarUi.catalog.readOnly")}
                  </span>
                ) : null}
                {calendar.createOnly ? (
                  <span className="block text-xs text-text-secondary">
                    {t("calendarUi.catalog.createOnly")}
                  </span>
                ) : null}
              </span>
              {calendar.eventCount != null && calendar.eventCount > 0 ? (
                <Badge count={calendar.eventCount} variant="muted" size="sm" className="shrink-0" />
              ) : null}
            </label>
          </li>
        ))}
      </ul>
    </li>
  );
}

export function CalendarSidebar({
  date,
  view,
  groups,
  enabledCalendarIds,
  catalog,
  onDateChange,
  onToggleCalendar,
  onCreate,
}: Readonly<CalendarSidebarProps>) {
  const { t } = useTranslation();
  return (
    <aside
      aria-label={t("calendarUi.navigation.calendars")}
      className="flex min-h-0 min-w-0 flex-col rounded-e-lg bg-bg-elevated text-text-primary"
    >
      <ScrollArea className="flex flex-1 flex-col gap-5 px-2 py-5">
        <Button
          type="button"
          size="lg"
          fullWidth
          leadingIcon={<Icon name="add" size={20} />}
          disabled={catalog != null && !catalog.createEventAvailable}
          onClick={onCreate}
        >
          {t("calendarUi.navigation.create")}
        </Button>
        <DatePicker
          density="compact"
          selectionMode={view === "week" ? "week" : "day"}
          value={date}
          onValueChange={onDateChange}
          className="w-full!"
        />
        {catalog ? (
          <div className="grid gap-2">
            <Button type="button" size="sm" variant="neutral" onClick={catalog.onManage}>
              {t("calendarUi.catalog.manage")}
            </Button>
            {catalog.onManageAccounts ? (
              <Button type="button" size="sm" variant="neutral" onClick={catalog.onManageAccounts}>
                {t("calendarUi.caldav.title")}
              </Button>
            ) : null}
            {catalog.onResumeWrite ? (
              <Button type="button" size="sm" variant="neutral" onClick={catalog.onResumeWrite}>
                {t("calendarUi.operation.resume")}
              </Button>
            ) : null}
            {catalog.status === "loading" ? (
              <p role="status" className="text-sm text-text-secondary">
                {t("calendarUi.catalog.loading")}
              </p>
            ) : null}
            {catalog.status === "error" ? (
              <>
                <p role="alert" className="text-sm text-indicator-red">
                  {t("calendarUi.catalog.loadError")}
                </p>
                <Button type="button" variant="neutral" size="sm" onClick={catalog.onRetry}>
                  {t("calendarUi.schedule.retry")}
                </Button>
              </>
            ) : null}
            {catalog.status === "ready" && !catalog.createEventAvailable ? (
              <p className="text-sm text-text-secondary">{t("calendarUi.catalog.firstCalendar")}</p>
            ) : null}
          </div>
        ) : null}
        <ul className="flex flex-col gap-5">
          {groups.map((group, index) => (
            <CalendarFilterGroupRows
              key={group.id}
              group={group}
              expandedInitially={group.defaultExpanded ?? index === 0}
              enabledCalendarIds={enabledCalendarIds}
              onToggleCalendar={onToggleCalendar}
            />
          ))}
        </ul>
      </ScrollArea>
    </aside>
  );
}
