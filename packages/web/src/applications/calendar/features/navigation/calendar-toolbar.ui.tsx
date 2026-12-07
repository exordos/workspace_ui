import { useRef, useState } from "react";
import { useTranslation } from "~/i18n/i18n";
import { AppDialog } from "~/shared/ui/app-dialog";
import { Button } from "~/shared/ui/button";
import { DatePicker } from "~/shared/ui/date-picker";
import { DropdownMenu } from "~/shared/ui/dropdown-menu";
import type { DropdownMenuItem } from "~/shared/ui/dropdown-menu";
import { Icon } from "~/shared/ui/icon";
import type { CalendarView } from "../../model/calendar.types";
import type { RefObject } from "react";

const views = ["day", "week", "month"] as const;
const toolbarButton =
  "bg-[color-mix(in_srgb,var(--color-text-primary)_5%,var(--color-bg))]! hover:bg-bg-elevated!";
const segmentFocus = "relative focus-visible:z-10 focus-visible:ring-inset";

interface CalendarToolbarProps {
  date: Date;
  view: CalendarView;
  onViewChange: (view: CalendarView) => void;
  onPrevious: () => void;
  onNext: () => void;
  onToday: () => void;
  onDateChange: (date: Date) => void;
  showAgenda?: boolean;
  onToggleAgenda?: () => void;
  menuButtonRef?: RefObject<HTMLButtonElement | null>;
}

export function CalendarToolbar({
  date,
  view,
  onViewChange,
  onPrevious,
  onNext,
  onToday,
  onDateChange,
  showAgenda,
  onToggleAgenda,
  menuButtonRef,
}: Readonly<CalendarToolbarProps>) {
  const { t } = useTranslation();
  const [moreOpen, setMoreOpen] = useState(false);
  const [dateOpen, setDateOpen] = useState(false);
  const internalMenuButton = useRef<HTMLButtonElement>(null);
  const moreButton = menuButtonRef ?? internalMenuButton;
  const dateMenuItem: DropdownMenuItem = {
    type: "action",
    label: t("calendarUi.navigation.goToDate"),
    icon: "calendar",
    onSelect: () => setDateOpen(true),
  };
  const items: readonly DropdownMenuItem[] = onToggleAgenda
    ? [
        dateMenuItem,
        {
          type: "checkbox",
          label: t("calendarUi.navigation.showEvents"),
          checked: showAgenda ?? false,
          onCheckedChange: onToggleAgenda,
        },
      ]
    : [dateMenuItem];

  return (
    <div
      role="group"
      aria-label={t("calendarUi.navigation.toolbar")}
      className="flex min-w-0 flex-wrap items-center gap-2"
    >
      <div className="inline-flex gap-px">
        <Button
          type="button"
          size="lg"
          variant="neutral"
          appearance="ghost"
          aria-label={t("calendarUi.navigation.previous")}
          className={`${toolbarButton} ${segmentFocus} rounded-e-none! px-0! text-text-primary! w-[52px]`}
          onClick={onPrevious}
        >
          <Icon name="chevron-right" size={20} className="rotate-180" />
        </Button>
        <Button
          type="button"
          size="lg"
          variant="neutral"
          appearance="ghost"
          aria-label={t("calendarUi.navigation.next")}
          className={`${toolbarButton} ${segmentFocus} rounded-s-none! px-0! text-text-primary! w-[52px]`}
          onClick={onNext}
        >
          <Icon name="chevron-right" size={20} />
        </Button>
      </div>
      <Button
        type="button"
        size="lg"
        variant="neutral"
        appearance="ghost"
        className={`${toolbarButton} text-text-primary!`}
        onClick={onToday}
      >
        {t("datePicker.today")}
      </Button>
      <div role="group" aria-label={t("calendarUi.navigation.view")} className="inline-flex gap-px">
        {views.map((option) => (
          <Button
            key={option}
            type="button"
            size="lg"
            variant="neutral"
            appearance="ghost"
            aria-pressed={option === view}
            className={`${segmentFocus} rounded-none! first:rounded-s-lg! last:rounded-e-lg! ${
              option === view
                ? "bg-bg-elevated! text-text-primary!"
                : `${toolbarButton} text-text-secondary! hover:text-text-primary!`
            }`}
            onClick={() => onViewChange(option)}
          >
            {t(`calendarUi.navigation.views.${option}`)}
          </Button>
        ))}
      </div>
      <DropdownMenu
        open={moreOpen}
        onOpenChange={setMoreOpen}
        items={items}
        contentProps={{
          align: "start",
          onCloseAutoFocus: (event) => {
            if (dateOpen) event.preventDefault();
          },
        }}
        trigger={
          <Button
            ref={moreButton}
            type="button"
            size="lg"
            variant="neutral"
            appearance="ghost"
            className={`${toolbarButton} text-text-primary! gap-2`}
          >
            <span>{t("calendarUi.navigation.more")}</span>
            <Icon name="chevron-down" size={20} />
          </Button>
        }
      />
      <AppDialog
        open={dateOpen}
        onOpenChange={setDateOpen}
        title={t("calendarUi.navigation.goToDate")}
        maxWidthClassName="max-w-[344px]"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          moreButton.current?.focus();
        }}
      >
        <DatePicker
          density="compact"
          value={date}
          onValueChange={(selected) => {
            onDateChange(selected);
            setDateOpen(false);
          }}
        />
      </AppDialog>
    </div>
  );
}
