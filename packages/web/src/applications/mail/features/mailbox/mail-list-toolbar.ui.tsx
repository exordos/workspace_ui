import { useState } from "react";
import { useTranslation } from "~/i18n/i18n";
import { Badge } from "~/shared/ui/badge";
import { Button } from "~/shared/ui/button";
import { Checkbox, CheckboxIndicator } from "~/shared/ui/checkbox";
import { DropdownMenu } from "~/shared/ui/dropdown-menu";
import { Icon } from "~/shared/ui/icon";
import { SearchInput } from "~/shared/ui/search-input";
import type { RefObject } from "react";

/** Search text and filters selected by the user. */
export interface MailListFilters {
  query: string;
  unreadOnly: boolean;
  starredOnly: boolean;
  attachmentsOnly: boolean;
}

interface MailListToolbarProps {
  draftsView?: boolean;
  filters: MailListFilters;
  onFiltersChange: (filters: MailListFilters) => void;
  selecting: boolean;
  onToggleSelectionMode: () => void;
  selectModeButton: RefObject<HTMLButtonElement | null>; // Receives focus when selection is cancelled.
  allVisibleSelected: boolean;
  someVisibleSelected: boolean;
  visibleCount: number;
  toggleVisibleSelection: () => void;
}

/** Keep the desktop scope, selection and search controls usable as the pane narrows. */
export function MailListToolbar({
  draftsView,
  filters,
  onFiltersChange,
  selecting,
  onToggleSelectionMode,
  selectModeButton,
  allVisibleSelected,
  someVisibleSelected,
  visibleCount,
  toggleVisibleSelection,
}: Readonly<MailListToolbarProps>) {
  const { t } = useTranslation();
  const { query, unreadOnly, starredOnly, attachmentsOnly } = filters;
  const [filterOpen, setFilterOpen] = useState(false);
  const filterCount = Number(starredOnly) + Number(attachmentsOnly);
  const filterActive = filterCount > 0;
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
      {draftsView ? null : (
        <div className="flex min-w-0 max-w-full items-center gap-2">
          <div
            role="group"
            aria-label={t("mail.list.scope")}
            className="mail-list-scope grid h-10 w-[364px] min-w-0 max-w-[42cqw] flex-1 grid-cols-2 overflow-hidden rounded-lg bg-card-bg"
          >
            <button
              type="button"
              aria-pressed={!unreadOnly}
              onClick={() => onFiltersChange({ ...filters, unreadOnly: false })}
              className={`min-w-0 rounded-l-lg px-2 text-sm ${!unreadOnly ? "bg-card-bg-active text-text-primary" : "hover:bg-card-bg-active/60 text-text-secondary"}`}
            >
              {t("mail.list.all")}
            </button>
            <button
              type="button"
              aria-pressed={unreadOnly}
              onClick={() => onFiltersChange({ ...filters, unreadOnly: true })}
              className={`min-w-0 rounded-r-lg px-2 text-sm ${unreadOnly ? "bg-card-bg-active text-text-primary" : "hover:bg-card-bg-active/60 text-text-secondary"}`}
            >
              {t("mail.list.unread")}
            </button>
          </div>
          <Button
            ref={selectModeButton}
            type="button"
            variant="neutral"
            appearance="outline"
            size="lg"
            aria-pressed={selecting}
            onClick={onToggleSelectionMode}
            leadingIcon={<Icon name="list_checks" size={28} />}
            className="text-text-secondary! shrink-0"
          >
            {t(selecting ? "mail.list.done" : "mail.list.select")}
          </Button>
          {selecting ? (
            <label className="flex shrink-0 items-center gap-2 text-sm text-text-secondary">
              <Checkbox
                ref={(input) => {
                  if (input != null) input.indeterminate = someVisibleSelected;
                }}
                checked={allVisibleSelected}
                shape="square"
                onChange={toggleVisibleSelection}
                disabled={visibleCount === 0}
                className="mail-square-checkbox"
              />
              <span className="sr-only">{t("mail.list.selectAll")}</span>
              <span aria-hidden="true">{t("mail.list.all")}</span>
            </label>
          ) : null}
        </div>
      )}
      <div className="flex min-w-0 max-w-full grow basis-44 items-center justify-end gap-2">
        <SearchInput
          value={query}
          onChange={(value) => onFiltersChange({ ...filters, query: value })}
          ariaLabel={t("mail.list.search")}
          placeholder={t("mail.list.search")}
          size="md"
          className="keyboard-focus-field-border bg-search-bg! w-full min-w-32 max-w-[364px] shrink"
          inputClassName="text-sm!"
        />
        {draftsView ? null : (
          <DropdownMenu
            open={filterOpen}
            onOpenChange={setFilterOpen}
            items={[
              {
                type: "checkbox",
                label: t("mail.list.filterStarred"),
                icon: <CheckboxIndicator checked={starredOnly} shape="square" />,
                checked: starredOnly,
                onCheckedChange: (checked) =>
                  onFiltersChange({ ...filters, starredOnly: checked === true }),
                keepOpenOnSelect: true,
              },
              {
                type: "checkbox",
                label: t("mail.list.filterAttachments"),
                icon: <CheckboxIndicator checked={attachmentsOnly} shape="square" />,
                checked: attachmentsOnly,
                onCheckedChange: (checked) =>
                  onFiltersChange({ ...filters, attachmentsOnly: checked === true }),
                keepOpenOnSelect: true,
              },
            ]}
            contentProps={{ align: "end" }}
            trigger={
              <Button
                type="button"
                size="lg"
                variant="neutral"
                appearance={filterActive ? "filled" : "ghost"}
                aria-label={t("mail.list.filters")}
                aria-description={
                  filterActive ? t("mail.list.activeFilters", { count: filterCount }) : undefined
                }
                className={`px-0! relative size-10 shrink-0 ${filterActive ? "text-accent!" : "text-icon-base!"}`}
              >
                <Icon name="tune" size={32} />
                {filterActive ? (
                  <span aria-hidden="true" className="pointer-events-none absolute end-0 top-0">
                    <Badge count={filterCount} size="sm" className="bg-accent! text-on-accent!" />
                  </span>
                ) : null}
              </Button>
            }
          />
        )}
      </div>
    </div>
  );
}
