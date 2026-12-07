import { Title } from "@radix-ui/react-dialog";
import { useId, useRef, useState } from "react";
import { useTranslation } from "~/i18n/i18n";
import CollapseIcon from "~/shared/assets/icons/composer-collapse-content.svg?react";
import ExpandIcon from "~/shared/assets/icons/composer-expand-content.svg?react";
import MinimizeIcon from "~/shared/assets/icons/composer-minimize.svg?react";
import { AppDialogShell, DialogCloseIconButton } from "~/shared/ui/app-dialog";
import { Button } from "~/shared/ui/button";
import { CompactTextField, CompactTextFieldInput } from "~/shared/ui/compact-text-field";
import { Icon } from "~/shared/ui/icon";
import { CalendarEventWriteNotice } from "./calendar-event-write-notice.ui";
import { CalendarEventFields } from "./calendar-meeting-fields.ui";
import type { CalendarMeetingSchedulePicker } from "./calendar-meeting-schedule.ui";
import type { CalendarEventDialogProps } from "./calendar-meeting.types";
import "../../model/calendar-colors.css";
import "./calendar-meeting.css";

export function CalendarMeetingDialog(props: Readonly<CalendarEventDialogProps>) {
  return props.open ? <OpenCalendarMeetingDialog {...props} /> : null;
}

function OpenCalendarMeetingDialog(props: Readonly<CalendarEventDialogProps>) {
  const { mode, draft, calendarOptions, onOpenChange, resumeRequest = 0, getFallbackFocus } = props;
  const { t } = useTranslation();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const hasOpened = useRef(false);
  const resumeRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const [expanded, setExpanded] = useState(false);
  const [minimizedForRequest, setMinimizedForRequest] = useState<number | null>(null);
  const [dateEndpoint, setDateEndpoint] = useState<CalendarMeetingSchedulePicker["endpoint"]>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const minimized = minimizedForRequest === resumeRequest;
  const editing = mode === "edit";
  const heading = t(editing ? "calendarUi.meeting.edit" : "calendarUi.meeting.create");
  const { startsAt, endsAt } = draft;
  const wrongOrder =
    startsAt >= endsAt ||
    !Number.isFinite(startsAt.getTime()) ||
    !Number.isFinite(endsAt.getTime());
  const mutationBlocked = props.pending === true || props.issue === "unknown";
  const fieldsDisabled =
    mutationBlocked ||
    props.accessDenied === true ||
    props.readOnly === true ||
    props.retryOriginal === true ||
    props.createConflict === true;
  const hasCalendar =
    editing ||
    calendarOptions.some((option) => option.value === draft.calendarId && !option.disabled);
  const canSubmit = draft.title.trim() !== "" && !wrongOrder && hasCalendar && !fieldsDisabled;
  const calendarUnavailable = !hasCalendar && draft.calendarId !== "";
  const schedulePicker: CalendarMeetingSchedulePicker = {
    endpoint: dateEndpoint,
    onEndpointChange: setDateEndpoint,
  };

  function restoreTrigger() {
    const target = resumeRef.current ?? openerRef.current;
    if (target?.isConnected) target.focus({ preventScroll: true });
    if (document.activeElement !== target) getFallbackFocus?.()?.focus({ preventScroll: true });
  }

  function changeOpen(nextOpen: boolean) {
    if (!props.pending) onOpenChange(nextOpen);
  }

  return (
    <>
      {minimized ? (
        <Button
          className="calendar-meeting-dialog__minimized z-dropdown"
          ref={resumeRef}
          type="button"
          variant="neutral"
          onClick={() => setMinimizedForRequest(null)}
        >
          {props.accessDenied ? heading : draft.title.trim() || heading}
        </Button>
      ) : null}
      {!minimized ? <div className="calendar-meeting-dialog__scrim" aria-hidden="true" /> : null}
      <AppDialogShell
        open={!minimized}
        onOpenChange={changeOpen}
        contentClassName={`calendar-meeting-dialog z-modal shadow-xl ${expanded ? "calendar-meeting-dialog--expanded" : ""}`}
        overlayClassName="calendar-meeting-dialog__overlay z-overlay"
        onOpenAutoFocus={(event) => {
          const current = document.activeElement;
          if (!hasOpened.current && current instanceof HTMLElement && current !== document.body) {
            openerRef.current = current;
          }
          hasOpened.current = true;
          event.preventDefault();
          if (props.accessDenied) headingRef.current?.focus();
          else if (dateEndpoint == null || fieldsDisabled) titleRef.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreTrigger();
        }}
        onEscapeKeyDown={(event) => {
          if (event.isComposing) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (dateEndpoint != null && !fieldsDisabled) event.preventDefault();
        }}
      >
        <form
          className="calendar-meeting-dialog__body"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (!canSubmit || confirmDelete) return;
            props.onSubmit();
          }}
        >
          <div className="calendar-meeting-dialog__header">
            <Title ref={headingRef} tabIndex={-1} className="calendar-meeting-dialog__heading">
              {heading}
            </Title>
            <Button
              type="button"
              size="sm"
              appearance="ghost"
              variant="neutral"
              className="calendar-meeting__icon-button"
              aria-label={t("calendarUi.meeting.minimize")}
              data-calendar-meeting-minimize
              disabled={props.pending}
              onClick={() => setMinimizedForRequest(resumeRequest)}
            >
              <MinimizeIcon width={20} height={20} aria-hidden="true" />
            </Button>
            <Button
              type="button"
              size="sm"
              appearance="ghost"
              variant="neutral"
              className="calendar-meeting__icon-button"
              aria-label={t(expanded ? "calendarUi.meeting.collapse" : "calendarUi.meeting.expand")}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? (
                <CollapseIcon width={20} height={20} aria-hidden="true" />
              ) : (
                <ExpandIcon width={20} height={20} aria-hidden="true" />
              )}
            </Button>
            <DialogCloseIconButton disabled={props.pending} />
          </div>
          {props.accessDenied ? (
            <p role="status">{t("calendarUi.meeting.detailsStatus.missing")}</p>
          ) : (
            <>
              <div>
                <label htmlFor={titleId} className="calendar-meeting__label">
                  {t("calendarUi.meeting.title")}
                </label>
                <CompactTextField className="calendar-meeting__text-field">
                  <CompactTextFieldInput
                    id={titleId}
                    ref={titleRef}
                    className="calendar-meeting__input"
                    value={draft.title}
                    placeholder={t("calendarUi.meeting.titlePlaceholder")}
                    required
                    disabled={fieldsDisabled}
                    onChange={(event) => {
                      const title = event.target.value;
                      props.onDraftChange({ ...draft, title });
                    }}
                  />
                </CompactTextField>
              </div>
              <CalendarEventFields
                {...props}
                invalidRange={wrongOrder}
                schedulePicker={schedulePicker}
                disabled={fieldsDisabled}
              />
            </>
          )}
          {!props.accessDenied && (props.readOnly || props.changedRemotely) ? (
            <p role="status" className="text-sm text-text-secondary">
              {t(
                props.readOnly
                  ? "calendarUi.meeting.unavailable"
                  : "calendarUi.meeting.changedRemotely",
              )}
            </p>
          ) : null}
          {confirmDelete ? <p>{t("calendarUi.meeting.confirmDelete")}</p> : null}
          <CalendarEventWriteNotice {...props} />
          {calendarUnavailable ? (
            <p role="status">{t("calendarUi.meeting.calendarUnavailable")}</p>
          ) : null}
          {props.retryOriginal && !props.pending ? (
            <div className="space-y-2">
              <p role="status">{t("calendarUi.operation.originalAbsent")}</p>
              <Button
                type="button"
                size="sm"
                variant="neutral"
                disabled={!hasCalendar}
                onClick={props.onRetryOriginal}
              >
                {t("calendarUi.operation.retryOriginal")}
              </Button>
            </div>
          ) : null}
          {props.createConflict ? (
            <div className="space-y-2">
              <p role="alert">{t("calendarUi.operation.createConflict")}</p>
              <Button type="button" size="sm" variant="neutral" onClick={props.onOpenFoundEvent}>
                {t("calendarUi.operation.openFoundEvent")}
              </Button>
            </div>
          ) : null}
          <div className="calendar-meeting-dialog__actions">
            {confirmDelete ? (
              <>
                <Button
                  type="button"
                  size="lg"
                  variant="danger"
                  disabled={fieldsDisabled}
                  onClick={props.onDelete}
                >
                  {t("calendarUi.meeting.deleteEvent")}
                </Button>
                <Button
                  type="button"
                  size="lg"
                  variant="neutral"
                  disabled={props.pending}
                  onClick={() => setConfirmDelete(false)}
                >
                  {t("common.cancel")}
                </Button>
              </>
            ) : (
              <>
                <Button type="submit" size="lg" disabled={!canSubmit}>
                  {t(
                    editing ? "calendarUi.meeting.saveChanges" : "calendarUi.meeting.createAction",
                  )}
                </Button>
                <Button
                  type="button"
                  size="lg"
                  variant="neutral"
                  disabled={mutationBlocked}
                  onClick={() => changeOpen(false)}
                >
                  {t("common.cancel")}
                </Button>
              </>
            )}
            {editing && props.onDelete && !confirmDelete ? (
              <Button
                type="button"
                size="lg"
                variant="neutral"
                className="calendar-meeting-dialog__delete"
                leadingIcon={<Icon name="delete" size={20} />}
                disabled={fieldsDisabled}
                onClick={() => setConfirmDelete(true)}
              >
                {t("common.delete")}
              </Button>
            ) : null}
          </div>
        </form>
      </AppDialogShell>
    </>
  );
}
