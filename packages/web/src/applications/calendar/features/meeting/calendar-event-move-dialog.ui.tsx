import { useId, useState } from "react";
import { useTranslation } from "~/i18n/i18n";
import { AppDialog, AppDialogFormFooter } from "~/shared/ui/app-dialog";
import { FormField } from "~/shared/ui/form-field";
import { Select } from "~/shared/ui/select";
import type { SelectOption } from "~/shared/ui/select";
import { CalendarEventWriteNotice } from "./calendar-event-write-notice.ui";
import type { CalendarEventMutationFeedback } from "./calendar-meeting.types";

export interface CalendarEventMoveDialogProps extends CalendarEventMutationFeedback {
  open: boolean;
  options: readonly SelectOption[];
  readOnly?: boolean;
  onMove: (calendarId: string) => void;
  onClose: () => void;
  onCloseAutoFocus?: (event: Event) => void;
}

export function CalendarEventMoveDialog({
  open,
  options,
  readOnly,
  pending,
  issue,
  onReconcile,
  onMove,
  onClose,
  onCloseAutoFocus,
}: Readonly<CalendarEventMoveDialogProps>) {
  const { t } = useTranslation();
  const selectId = useId();
  const [calendarId, setCalendarId] = useState("");
  const blocked = pending === true || issue === "unknown";
  const canMove =
    !blocked &&
    !readOnly &&
    options.some((option) => option.value === calendarId && !option.disabled);

  function close() {
    if (!pending) onClose();
  }

  return (
    <AppDialog
      open={open}
      onOpenChange={close}
      onCloseAutoFocus={onCloseAutoFocus}
      showCloseButton={!pending}
      title={t("calendarUi.meeting.move")}
      footer={
        <AppDialogFormFooter
          cancelLabel={t("common.cancel")}
          submitLabel={t("calendarUi.meeting.moveAction")}
          onCancel={close}
          onSubmit={() => {
            if (canMove) onMove(calendarId);
          }}
          submitDisabled={!canMove}
          isSubmitting={pending}
        />
      }
    >
      <div className="grid gap-3">
        <FormField label={t("calendarUi.meeting.destinationCalendar")} htmlFor={selectId}>
          <Select
            id={selectId}
            value={calendarId}
            options={options}
            disabled={blocked || readOnly}
            placeholder={t("calendarUi.meeting.chooseCalendar")}
            onValueChange={setCalendarId}
          />
        </FormField>
        {readOnly ? <p role="status">{t("calendarUi.meeting.unavailable")}</p> : null}
        <CalendarEventWriteNotice pending={pending} issue={issue} onReconcile={onReconcile} />
      </div>
    </AppDialog>
  );
}
