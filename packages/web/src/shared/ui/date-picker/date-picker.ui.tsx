import { useId, useRef, useState } from "react";
import { useTranslation } from "~/i18n/i18n";
import { Button } from "~/shared/ui/button";
import { Icon } from "~/shared/ui/icon";
import {
  calendarDays,
  dayKey,
  dayValue,
  monthKey,
  moveDay,
  moveMonth,
  startOfDay,
  startOfWeek,
  validDate,
} from "./date-picker.lib";
import type { DatePickerProps } from "./date-picker.types";
import type { KeyboardEvent } from "react";

function dayShapeClass(column: number, wholeWeek: boolean): string {
  if (!wholeWeek) return "size-[25px] rounded-full";
  if (column === 0) return "h-[25px] w-full rounded-s-full";
  if (column === 6) return "h-[25px] w-full rounded-e-full";
  return "h-[25px] w-full";
}

function dayLabel(dayNumber: number, todayInWeek: boolean) {
  if (!todayInWeek) return <>{dayNumber}</>;
  return (
    <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-bg-elevated font-semibold text-text-primary">
      {dayNumber}
    </span>
  );
}

export function DatePicker({
  value,
  onValueChange,
  defaultMonth,
  min,
  max,
  disabled = false,
  readOnly = false,
  density = "default",
  selectionMode = "day",
  className = "",
  ...ariaProps
}: Readonly<DatePickerProps>) {
  const { t, locale } = useTranslation();
  const headingId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const selection = validDate(value);
  const compact = density === "compact";
  const weekSelection = selectionMode === "week";
  const selectedDay = selection == null ? null : dayKey(selection);
  const selectedWeekStart =
    weekSelection && selection != null ? dayKey(startOfWeek(selection)) : null;
  const lower = validDate(min);
  const upper = validDate(max);
  const valueTime = selection?.getTime();
  const [navigation, setNavigation] = useState(() => {
    const initial = selection ?? validDate(defaultMonth) ?? new Date();
    return { date: startOfDay(initial), valueTime };
  });
  let cursor =
    navigation.valueTime === valueTime ? navigation.date : (selection ?? navigation.date);
  if (lower != null && startOfDay(cursor) < startOfDay(lower)) cursor = startOfDay(lower);
  if (upper != null && startOfDay(cursor) > startOfDay(upper)) cursor = startOfDay(upper);
  const setCursor = (date: Date) => setNavigation({ date, valueTime });
  const days = calendarDays(cursor);
  const available = (day: Date) => dayValue(day, min, max);
  const focusDay =
    days.find((day) => dayKey(day) === dayKey(cursor) && available(day) != null) ??
    days.find((day) => monthKey(day) === monthKey(cursor) && available(day) != null);
  const focusDayKey = focusDay == null ? null : dayKey(focusDay);
  const dateFormatter = new Intl.DateTimeFormat(locale, { dateStyle: "full" });
  const monthFormatter = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" });
  const monthTitle = compact
    ? monthFormatter
        .formatToParts(cursor)
        .filter(({ type }) => type === "month" || type === "year")
        .map(({ value }) => value)
        .join(" ")
    : monthFormatter.format(cursor);
  const weekdayFormatter = new Intl.DateTimeFormat(locale, { weekday: "short" });
  const todayDate = new Date();
  const todayKey = dayKey(todayDate);
  const todayAvailable = available(todayDate) != null;
  const canVisit = (month: Date) =>
    calendarDays(month).some((day) => monthKey(day) === monthKey(month) && available(day) != null);
  const navigate = (next: Date, focus: boolean) => {
    const allowed = available(next);
    if (allowed == null) return;
    setCursor(startOfDay(allowed));
    if (focus)
      requestAnimationFrame(() => {
        rootRef.current
          ?.querySelector<HTMLButtonElement>(`[data-day="${dayKey(allowed)}"]`)
          ?.focus();
      });
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, day: Date) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
    let next: Date;
    switch (event.key) {
      case "ArrowLeft":
        next = moveDay(day, -1);
        break;
      case "ArrowRight":
        next = moveDay(day, 1);
        break;
      case "ArrowUp":
        next = moveDay(day, -7);
        break;
      case "ArrowDown":
        next = moveDay(day, 7);
        break;
      case "Home":
        next = startOfWeek(day);
        break;
      case "End":
        next = moveDay(startOfWeek(day), 6);
        break;
      case "PageUp":
        next = moveMonth(day, event.shiftKey ? -12 : -1);
        break;
      case "PageDown":
        next = moveMonth(day, event.shiftKey ? 12 : 1);
        break;
      default:
        return;
    }
    event.preventDefault();
    if (lower != null && startOfDay(next) < startOfDay(lower)) next = startOfDay(lower);
    if (upper != null && startOfDay(next) > startOfDay(upper)) next = startOfDay(upper);
    navigate(next, true);
  };
  const visitMonth = (offset: number) => {
    const next = moveMonth(cursor, offset);
    const firstAvailable = calendarDays(next).find(
      (day) => monthKey(day) === monthKey(next) && available(day) != null,
    );
    if (firstAvailable != null) navigate(available(next) == null ? firstAvailable : next, false);
  };

  const renderMonthButton = (direction: 1 | -1, enabled: boolean) => (
    <button
      type="button"
      hidden={!enabled}
      disabled={disabled || !canVisit(moveMonth(cursor, direction))}
      aria-label={t(direction === -1 ? "datePicker.previousMonth" : "datePicker.nextMonth")}
      data-icon-hover="custom"
      className={`row-start-1 flex shrink-0 items-center justify-center rounded-md hover:bg-card-bg-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-30 ${compact ? "size-5 text-icon-base" : "size-7 text-text-primary"} ${direction === -1 ? "col-start-1 justify-self-start" : "col-start-3 justify-self-end"}`}
      onClick={() => visitMonth(direction)}
    >
      <Icon name="calendar-next" size={20} className={direction === -1 ? "rotate-180" : ""} />
    </button>
  );

  return (
    <div
      {...ariaProps}
      ref={rootRef}
      role="group"
      aria-label={
        ariaProps["aria-label"] ??
        (ariaProps["aria-labelledby"] == null ? t("datePicker.label") : undefined)
      }
      aria-disabled={readOnly ? undefined : disabled || undefined}
      className={`@container max-w-full border border-border-subtle bg-bg-elevated text-text-primary ${compact ? "w-[301px] rounded-lg px-2 py-3" : "w-[371px] rounded-xl p-5"} ${className}`.trim()}
    >
      <div
        className={`mb-3 grid items-center ${compact ? "grid-cols-[20px_minmax(0,1fr)_20px] gap-x-1 px-[8%]" : "grid-cols-[minmax(28px,1fr)_auto_minmax(28px,1fr)] gap-x-1 gap-y-1"}`}
      >
        {renderMonthButton(-1, !readOnly)}
        <div
          id={headingId}
          aria-live={readOnly ? undefined : "polite"}
          className={`col-start-2 row-start-1 min-w-0 truncate text-center font-medium first-letter:uppercase ${compact ? "text-sm leading-5" : "text-base leading-9"}`}
        >
          {monthTitle}
        </div>
        {readOnly || compact ? null : (
          <Button
            type="button"
            size="sm"
            appearance="ghost"
            className="@[320px]:col-span-1 @[320px]:col-start-3 @[320px]:row-start-1 @[320px]:mr-8 col-span-3 row-start-2 !h-6 justify-self-end !px-1 !text-[10px]"
            disabled={disabled || !todayAvailable}
            onClick={() => {
              const next = available(new Date());
              if (next != null) {
                setCursor(next);
                onValueChange(next);
              }
            }}
          >
            {t("datePicker.today")}
          </Button>
        )}
        {renderMonthButton(1, !readOnly)}
      </div>
      <table
        role="grid"
        aria-labelledby={headingId}
        aria-readonly={readOnly || undefined}
        aria-multiselectable={weekSelection || undefined}
        className={`w-full table-fixed border-collapse text-center ${compact ? "text-xs" : "text-sm"}`}
      >
        <thead>
          <tr className="border-b border-border-subtle">
            {Array.from({ length: 7 }, (_, index) => (
              <th
                key={index}
                scope="col"
                className={`${compact ? "h-7" : "h-[26px]"} p-0 font-normal ${index > 4 ? "text-text-muted" : "text-text-primary"}`}
              >
                <abbr
                  className="no-underline"
                  title={new Intl.DateTimeFormat(locale, { weekday: "long" }).format(
                    new Date(2024, 0, index + 1),
                  )}
                >
                  {weekdayFormatter.format(new Date(2024, 0, index + 1))}
                </abbr>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: days.length / 7 }, (_, week) => {
            const weekDays = days.slice(week * 7, week * 7 + 7);
            const weekStart = weekDays[0];
            const wholeWeek = weekStart != null && dayKey(weekStart) === selectedWeekStart;
            return (
              <tr key={week}>
                {weekDays.map((day, column) => {
                  const key = dayKey(day);
                  const selected = weekSelection ? wholeWeek : key === selectedDay;
                  const today = key === todayKey;
                  const outsideMonth = monthKey(day) !== monthKey(cursor);
                  const unavailable = disabled || available(day) == null;
                  const weekend = day.getDay() === 0 || day.getDay() === 6;
                  const muted = !selected && !today && (outsideMonth || weekend || unavailable);
                  let fillClassName = "";
                  if (selected) fillClassName = "bg-accent text-on-accent";
                  else if (!readOnly) fillClassName = "hover:bg-card-bg-active";
                  const shapeClass = dayShapeClass(column, wholeWeek);
                  const dayClassName = `inline-flex items-center justify-center tabular-nums ${shapeClass} ${fillClassName} ${today && !wholeWeek ? "ring-1 ring-inset ring-accent" : ""} ${today && !selected ? "font-semibold text-accent" : ""} ${muted ? "text-text-muted" : ""}`;
                  const label = dayLabel(day.getDate(), today && wholeWeek);
                  return (
                    <td
                      key={key}
                      role="gridcell"
                      aria-selected={selected}
                      className={`h-[26px] p-0 ${compact || wholeWeek ? "align-middle leading-none" : ""}`}
                    >
                      {readOnly ? (
                        <span
                          aria-label={dateFormatter.format(day)}
                          aria-current={today ? "date" : undefined}
                          className={dayClassName}
                        >
                          {label}
                        </span>
                      ) : (
                        <button
                          type="button"
                          data-day={key}
                          aria-label={dateFormatter.format(day)}
                          aria-current={today ? "date" : undefined}
                          disabled={unavailable}
                          tabIndex={key === focusDayKey ? 0 : -1}
                          className={`${dayClassName} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 focus-visible:ring-offset-bg-elevated disabled:cursor-not-allowed ${unavailable ? "opacity-40" : ""}`}
                          onKeyDown={(event) => handleKeyDown(event, day)}
                          onClick={() => {
                            const next = available(day);
                            if (next != null) {
                              setCursor(startOfDay(next));
                              onValueChange(next);
                            }
                          }}
                        >
                          {label}
                        </button>
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
