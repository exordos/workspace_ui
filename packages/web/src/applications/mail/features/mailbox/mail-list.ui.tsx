import { Fragment, useEffect, useMemo, useRef } from "react";
import { useTranslation } from "~/i18n/i18n";
import { Button } from "~/shared/ui/button";
import { FloatingLoadingOverlay, Spinner } from "~/shared/ui/loading";
import { ScrollArea } from "~/shared/ui/scroll-area";
import { MailActions } from "../actions/mail-actions.ui";
import { MailListToolbar } from "./mail-list-toolbar.ui";
import { MailMessageRow } from "./mail-message-row.ui";
import type { MailListFilters } from "./mail-list-toolbar.ui";
import type { MailActionId, MailActionsProps } from "../actions/mail-actions.ui";
import type { KeyboardEvent, ReactNode } from "react";
import "./mail-list.css";

/** Presentational subset needed for a mail list row. */
export interface MailListItem {
  id: string;
  senderName: string;
  senderAddress?: string;
  senderAvatarUrl?: string;
  subject: string;
  preview: string;
  sentAt: Date;
  createdAt?: Date; // Workspace orders and groups by creation time.
  unread: boolean;
  starred?: boolean;
  hasAttachments?: boolean; // Enables filtering for mail with attachments.
  threadCount?: number; // Badge is shown for conversations with multiple messages.
}

/** Inputs and intent callbacks for a folder view. */
export interface MailListProps {
  title: string; // Current folder name.
  draftsView?: boolean;
  messages: readonly MailListItem[];
  preserveOrder?: boolean;
  selectedIds: ReadonlySet<string>; // The host scopes selection to the active folder.
  onSelectionChange: (ids: ReadonlySet<string>) => void;
  onOpenMessage: (id: string) => void;
  onAction?: (action: MailActionId, ids: readonly string[]) => void;
  enabledActions?: ReadonlySet<MailActionId>;
  actionLabels?: MailActionsProps["actionLabels"];
  move?: MailActionsProps["move"];
  pendingActionIds?: ReadonlySet<string>;
  batchPending?: boolean;
  batchNotice?: ReactNode;
  loading?: boolean;
  loadingMore?: boolean;
  refreshing?: boolean;
  error?: string;
  onRetry?: () => void;
  gapBeforeId?: string | null;
  onLoadMore?: () => void;
  search: {
    filters: MailListFilters;
    onFiltersChange: (filters: MailListFilters) => void;
    hasUnfilteredMessages?: boolean;
    scopeLabel?: string;
    scannedCount?: number;
  };
  now?: Date; // Optional clock for deterministic previews.
  className?: string;
}

type DayGroup = "today" | "yesterday" | "week" | "older";
const dayGroups: readonly DayGroup[] = ["today", "yesterday", "week", "older"];
const dayMs = 24 * 60 * 60 * 1000;
const singleMessageActions = new Set<MailActionId>(["reply", "forward"]);
const allTargetsVisibleActions = new Set<MailActionId>([
  ...singleMessageActions,
  "archive",
  "reportSpam",
  "delete",
  "restore",
  "deleteForever",
]);

// Comparing calendar ordinals avoids subtracting 23- or 25-hour days around DST.
function localDay(date: Date): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / dayMs;
}

// Use the mail screenshots' Today/Yesterday/Week sections and keep older data accessible.
function groupMessages(messages: readonly MailListItem[], today: number, preserveOrder: boolean) {
  const groups: Record<DayGroup, MailListItem[]> = {
    today: [],
    yesterday: [],
    week: [],
    older: [],
  };
  const sorted = preserveOrder
    ? messages
    : messages.toSorted((a, b) => b.sentAt.getTime() - a.sentAt.getTime());
  for (const message of sorted) {
    const age = today - localDay(message.createdAt ?? message.sentAt);
    if (age <= 0) groups.today.push(message);
    else if (age === 1) groups.yesterday.push(message);
    else if (age < 7) groups.week.push(message);
    else groups.older.push(message);
  }
  return groups;
}

interface MailMessageGroupsProps {
  groups: Record<DayGroup, MailListItem[]>;
  selectedIds: ReadonlySet<string>;
  selectable: boolean;
  timeFormat: Intl.DateTimeFormat;
  onActivateMessage: (id: string) => void;
  onToggleSelection: (id: string) => void;
  onToggleRead?: (id: string) => void;
  onToggleStar?: (id: string) => void;
  pendingActionIds?: ReadonlySet<string>;
  gapBeforeId?: string | null;
}

/** Render only populated date groups, keeping the localized time format shared by the rows. */
function MailMessageGroups({
  groups,
  selectedIds,
  selectable,
  timeFormat,
  onActivateMessage,
  onToggleSelection,
  onToggleRead,
  onToggleStar,
  pendingActionIds,
  gapBeforeId,
  gap,
}: Readonly<MailMessageGroupsProps & { gap?: ReactNode }>) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3 pb-2">
      {dayGroups.map((group) => {
        if (groups[group].length === 0) return null;
        const heading = t(`mail.list.groups.${group}`);
        return (
          <section key={group} aria-label={heading}>
            <h3 className="mb-1 text-sm font-medium leading-5 text-text-muted">{heading}</h3>
            <ul>
              {groups[group].map((message) => (
                <Fragment key={message.id}>
                  {message.id === gapBeforeId ? <li>{gap}</li> : null}
                  <MailMessageRow
                    message={message}
                    selectable={selectable}
                    selected={selectedIds.has(message.id)}
                    time={
                      Number.isFinite(message.sentAt.getTime())
                        ? timeFormat.format(message.sentAt)
                        : ""
                    }
                    onActivate={() => onActivateMessage(message.id)}
                    onToggleSelected={() => onToggleSelection(message.id)}
                    onToggleRead={onToggleRead == null ? undefined : () => onToggleRead(message.id)}
                    onToggleStar={onToggleStar == null ? undefined : () => onToggleStar(message.id)}
                    actionPending={pendingActionIds?.has(message.id)}
                  />
                </Fragment>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

// Keep selection independent from local filters so hidden rows remain explicitly selected.
function useMailListSelection(
  selectedIds: ReadonlySet<string>,
  visibleMessages: readonly MailListItem[],
  onSelectionChange: MailListProps["onSelectionChange"],
  move: MailListProps["move"],
) {
  const selecting = selectedIds.size > 0;
  const visibleSelectionCount = visibleMessages.reduce(
    (count, message) => (selectedIds.has(message.id) ? count + 1 : count),
    0,
  );
  const allVisibleSelected =
    visibleMessages.length > 0 && visibleSelectionCount === visibleMessages.length;
  const someVisibleSelected = visibleSelectionCount > 0 && !allVisibleSelected;
  const hiddenSelectedCount = selectedIds.size - visibleSelectionCount;
  let disabledBulkActions: ReadonlySet<MailActionId> | undefined;
  if (hiddenSelectedCount > 0) disabledBulkActions = allTargetsVisibleActions;
  else if (selectedIds.size > 1) disabledBulkActions = singleMessageActions;

  const exitSelection = () => {
    onSelectionChange(new Set());
  };

  const toggleSelection = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onSelectionChange(next);
  };

  const toggleVisibleSelection = () => {
    const activeElement = document.activeElement;
    const region = activeElement?.closest(".mail-list-panel");
    const next = new Set(selectedIds);
    for (const { id } of visibleMessages) {
      if (allVisibleSelected) next.delete(id);
      else next.add(id);
    }
    onSelectionChange(next);
    if (next.size === 0) {
      requestAnimationFrame(() => {
        if (document.activeElement === document.body)
          region?.querySelector<HTMLInputElement>("input[type=search]")?.focus();
      });
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented || !selecting) return;
    event.preventDefault();
    event.stopPropagation();
    const region = event.currentTarget;
    exitSelection();
    requestAnimationFrame(() => {
      if (document.activeElement === document.body)
        region.querySelector<HTMLInputElement>("input[type=search]")?.focus();
    });
  };

  return {
    selecting,
    exitSelection,
    hiddenSelectedCount,
    move: hiddenSelectedCount > 0 ? undefined : move,
    disabledBulkActions,
    allVisibleSelected,
    someVisibleSelected,
    toggleSelection,
    toggleVisibleSelection,
    onKeyDown,
  };
}

interface MailListEmptyStateProps {
  hasMessages: boolean; // Existing messages may be hidden by the current filters.
  hasSearch: boolean;
  draftsView?: boolean;
  loading: boolean;
  error?: string;
  onRetry?: () => void;
}

/** Explain why there are no visible messages and offer retry when the first load failed. */
function MailListEmptyState({
  hasMessages,
  hasSearch,
  draftsView,
  loading,
  error,
  onRetry,
}: Readonly<MailListEmptyStateProps>) {
  const { t } = useTranslation();
  const waiting = loading && !hasMessages;
  const failure = !hasMessages && !waiting ? error : undefined;
  const emptyKey = draftsView ? "mail.list.noWorkspaceDrafts" : "mail.list.empty";
  let status = t(hasMessages || hasSearch ? "mail.list.noResults" : emptyKey);
  if (waiting) status = t("mail.list.loading");
  else if (failure != null) status = failure;

  return (
    <div className="grid min-h-52 content-center justify-items-center gap-3 p-4 text-center text-sm text-text-secondary">
      {waiting ? <Spinner size="md" /> : null}
      <p role={failure != null ? "alert" : "status"}>{status}</p>
      {failure != null && onRetry != null ? (
        <Button type="button" variant="neutral" size="sm" onClick={onRetry}>
          {t("mail.list.retry")}
        </Button>
      ) : null}
    </div>
  );
}

function MailListContinuation({
  gap,
  observeBoundary,
  loadingMore,
  error,
  onRetry,
  onLoadMore,
}: Pick<MailListProps, "loadingMore" | "error" | "onRetry" | "onLoadMore"> & {
  gap: boolean;
  observeBoundary: boolean;
}) {
  const { t } = useTranslation();
  const boundary = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const target = boundary.current;
    if (!observeBoundary || target == null || onLoadMore == null) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) onLoadMore();
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, [observeBoundary, onLoadMore]);

  if (!gap && !loadingMore && error == null && onLoadMore == null) return null;
  return (
    <div
      ref={boundary}
      className={`text-center text-sm text-text-secondary ${!gap && error == null && (observeBoundary || onLoadMore == null) ? "h-px" : ""}`}
    >
      {gap ? <p className="py-2">{t("mail.list.gap")}</p> : null}
      {error != null ? (
        <div className="flex items-center justify-center gap-2 p-2">
          <p role="alert">{error}</p>
          {onRetry != null ? (
            <Button type="button" variant="neutral" size="sm" onClick={onRetry}>
              {t("mail.list.retry")}
            </Button>
          ) : null}
        </div>
      ) : null}
      {!observeBoundary && onLoadMore != null ? (
        <Button type="button" variant="neutral" size="sm" onClick={onLoadMore}>
          {t("mail.list.loadMore")}
        </Button>
      ) : null}
    </div>
  );
}

interface MailListBodyProps extends MailMessageGroupsProps {
  hasMessages: boolean;
  hasSearch: boolean;
  draftsView?: boolean;
  visibleMessages: readonly MailListItem[];
  loading: boolean;
  loadingMore?: boolean;
  refreshing?: boolean;
  error?: string;
  onLoadMore?: () => void;
  onRetry?: () => void;
}

function MailListBody({
  hasMessages,
  hasSearch,
  draftsView,
  visibleMessages,
  loading,
  loadingMore,
  refreshing,
  error,
  onLoadMore,
  onRetry,
  gapBeforeId,
  ...groupProps
}: Readonly<MailListBodyProps>) {
  const { t } = useTranslation();
  const hasVisibleMessages = visibleMessages.length > 0;
  const hasVisibleGap = visibleMessages.some((message) => message.id === gapBeforeId);
  const continuation = (
    <MailListContinuation
      gap={gapBeforeId != null}
      observeBoundary={hasVisibleMessages}
      loadingMore={loadingMore}
      error={hasMessages ? error : undefined}
      onRetry={onRetry}
      onLoadMore={onLoadMore}
    />
  );

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <FloatingLoadingOverlay
        visible={hasVisibleMessages && (refreshing === true || loadingMore === true)}
        label={t(gapBeforeId != null ? "mail.list.gap" : "mail.list.loadingMore")}
        position="top-right"
      />
      <ScrollArea
        className="mail-list-scroll min-h-0 flex-1"
        aria-label={t("mail.list.messageList")}
        aria-busy={loading || loadingMore || refreshing}
      >
        {hasVisibleMessages ? (
          <MailMessageGroups
            {...groupProps}
            gapBeforeId={gapBeforeId}
            gap={hasVisibleGap ? continuation : undefined}
          />
        ) : (
          <MailListEmptyState
            hasMessages={hasMessages}
            hasSearch={hasSearch}
            draftsView={draftsView}
            loading={loading}
            error={error}
            onRetry={onRetry}
          />
        )}
        {hasVisibleGap ? null : continuation}
      </ScrollArea>
    </div>
  );
}

/** Render a responsive folder list over caller-supplied messages and selection. */
export function MailList({
  title,
  draftsView,
  messages,
  preserveOrder = false,
  selectedIds,
  onSelectionChange,
  onOpenMessage,
  onAction,
  enabledActions,
  actionLabels,
  move,
  pendingActionIds,
  batchPending,
  batchNotice,
  loading = false,
  loadingMore,
  refreshing,
  error,
  onRetry,
  gapBeforeId,
  onLoadMore,
  search,
  now = new Date(),
  className = "",
}: Readonly<MailListProps>) {
  const { t, locale } = useTranslation();
  const hasSelection = selectedIds.size > 0;
  const toggleRead =
    !draftsView && onAction != null && (enabledActions == null || enabledActions.has("toggleRead"))
      ? (id: string) => onAction("toggleRead", [id])
      : undefined;
  const toggleStar =
    onAction != null && (enabledActions == null || enabledActions.has("toggleStar"))
      ? (id: string) => onAction("toggleStar", [id])
      : undefined;
  const today = localDay(now);
  const timeFormat = useMemo(
    () => new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }),
    [locale],
  );

  const groupedMessages = useMemo(
    () => groupMessages(messages, today, preserveOrder),
    [messages, today, preserveOrder],
  );
  const selection = useMailListSelection(selectedIds, messages, onSelectionChange, move);

  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Escape cancels selection for the focused control in this region.
    <section
      aria-label={title}
      className={`mail-list-panel flex min-h-0 min-w-0 flex-1 flex-col gap-3 bg-bg p-5 ${className}`.trim()}
      onKeyDown={selection.onKeyDown}
    >
      <header className="flex min-w-0 items-center gap-3 text-sm leading-4">
        <h2 className="min-w-0 truncate font-semibold text-text-primary">{title}</h2>
        {hasSelection ? (
          <>
            <span className="shrink-0 font-semibold text-accent" role="status">
              {t("mail.list.selectedCount", { count: selectedIds.size })}
            </span>
            <Button
              type="button"
              variant="neutral"
              size="sm"
              onClick={(event) => {
                const region = event.currentTarget.closest(".mail-list-panel");
                selection.exitSelection();
                requestAnimationFrame(() => {
                  if (document.activeElement === document.body)
                    region?.querySelector<HTMLInputElement>("input[type=search]")?.focus();
                });
              }}
            >
              {t("mail.list.done")}
            </Button>
          </>
        ) : null}
      </header>
      <MailListToolbar
        draftsView={draftsView}
        filters={search.filters}
        onFiltersChange={search.onFiltersChange}
        selecting={selection.selecting}
        allVisibleSelected={selection.allVisibleSelected}
        someVisibleSelected={selection.someVisibleSelected}
        visibleCount={messages.length}
        toggleVisibleSelection={selection.toggleVisibleSelection}
      />
      {search.scopeLabel != null ? (
        <p className="text-sm text-text-secondary" role="status">
          {search.scopeLabel}
          {search.scannedCount != null
            ? ` · ${t("mail.list.searchScanned", { count: search.scannedCount })}`
            : null}
        </p>
      ) : null}
      {selection.hiddenSelectedCount > 0 ? (
        <p className="text-sm text-text-primary" role="status">
          {t("mail.list.hiddenSelection", { count: selection.hiddenSelectedCount })}
        </p>
      ) : null}
      {hasSelection ? (
        <MailActions
          hasUnread={messages.some((message) => message.unread && selectedIds.has(message.id))}
          selectedCount={selectedIds.size}
          enabledActions={enabledActions}
          disabledActions={selection.disabledBulkActions}
          actionLabels={actionLabels}
          move={selection.move}
          pending={
            batchPending === true || [...selectedIds].some((id) => pendingActionIds?.has(id))
          }
          onAction={
            onAction == null ? undefined : (action) => onAction(action, Array.from(selectedIds))
          }
        />
      ) : null}
      {batchNotice}
      <MailListBody
        hasMessages={search.hasUnfilteredMessages ?? messages.length > 0}
        hasSearch={search.scopeLabel != null}
        draftsView={draftsView}
        visibleMessages={messages}
        loading={loading}
        loadingMore={loadingMore}
        refreshing={refreshing}
        error={error}
        onLoadMore={onLoadMore}
        onRetry={onRetry}
        groups={groupedMessages}
        selectedIds={selectedIds}
        selectable={!draftsView}
        timeFormat={timeFormat}
        onActivateMessage={onOpenMessage}
        onToggleSelection={selection.toggleSelection}
        onToggleRead={toggleRead}
        onToggleStar={toggleStar}
        pendingActionIds={pendingActionIds}
        gapBeforeId={gapBeforeId}
      />
    </section>
  );
}
