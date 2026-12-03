import { useId, useRef, useState } from "react";
import { useTranslation } from "~/i18n/i18n";
import { AppDialog, AppDialogFormFooter } from "~/shared/ui/app-dialog";
import { Button } from "~/shared/ui/button";
import { DateTimePicker } from "~/shared/ui/date-time-picker";

interface ComposeChildDialogProps {
  onClose: () => void;
  onCloseAutoFocus: (event: Event) => void;
}

function safeLink(value: string): string | null {
  try {
    const url = new URL(value.trim());
    if (!["http:", "https:", "mailto:"].includes(url.protocol)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** Link input validates before handing its value back to the editor's saved range. */
export function MailComposeLinkDialog({
  onClose,
  onCloseAutoFocus,
  onInsert,
}: Readonly<ComposeChildDialogProps & { onInsert: (url: string) => void }>) {
  const { t } = useTranslation();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState("");
  const [invalid, setInvalid] = useState(false);

  function submit() {
    const url = safeLink(value);
    if (!url) {
      setInvalid(true);
      input.current?.focus();
      return;
    }
    onInsert(url);
    onClose();
  }

  return (
    <AppDialog
      open
      onOpenChange={onClose}
      onCloseAutoFocus={onCloseAutoFocus}
      title={t("mail.compose.insertLink")}
      maxWidthClassName="max-w-md"
      positionClassName="top-1/2 -translate-y-1/2"
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        input.current?.focus();
      }}
      footer={
        <AppDialogFormFooter
          cancelLabel={t("common.cancel")}
          submitLabel={t("composer.insertTimeConfirm")}
          submitDisabled={!value.trim()}
          onCancel={onClose}
          onSubmit={submit}
        />
      }
    >
      <div className="keyboard-focus-fields">
        <label htmlFor={id} className="mb-2 block text-sm text-text-secondary">
          {t("mail.compose.linkAddress")}
        </label>
        <input
          ref={input}
          id={id}
          value={value}
          inputMode="url"
          autoComplete="off"
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? `${id}-error` : undefined}
          className="h-10 w-full rounded-lg bg-text-field-bg px-3 text-sm"
          onChange={(event) => {
            setValue(event.target.value);
            setInvalid(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) submit();
          }}
        />
        {invalid && (
          <p id={`${id}-error`} className="mt-2 text-xs text-danger">
            {t("mail.compose.invalidLink")}
          </p>
        )}
      </div>
    </AppDialog>
  );
}

/** Schedule selection is a local calendar interaction; the caller owns the delivery intent. */
export function MailComposeScheduleDialog({
  onClose,
  onCloseAutoFocus,
  onSchedule,
  min,
}: Readonly<ComposeChildDialogProps & { min: Date; onSchedule: (date: Date) => void }>) {
  const { t } = useTranslation();
  const [date, setDate] = useState<Date | null>(null);
  return (
    <AppDialog
      open
      onOpenChange={onClose}
      onCloseAutoFocus={onCloseAutoFocus}
      title={t("mail.compose.schedule")}
      description={t("mail.compose.scheduleDescription")}
      positionClassName="top-1/2 -translate-y-1/2"
      maxWidthClassName="max-w-sm"
      scrollBody
      footer={
        <AppDialogFormFooter
          cancelLabel={t("common.cancel")}
          submitLabel={t("mail.compose.schedule")}
          submitDisabled={date == null}
          onCancel={onClose}
          onSubmit={() => {
            if (date != null && date.getTime() > Date.now()) onSchedule(date);
          }}
        />
      }
    >
      <DateTimePicker
        className="keyboard-focus-fields"
        value={date}
        onValueChange={setDate}
        min={min}
      />
    </AppDialog>
  );
}

/** Discard confirmation keeps an accidental click from losing the in-memory draft. */
export function MailComposeDiscardDialog({
  onClose,
  onCloseAutoFocus,
  onDiscard,
}: Readonly<ComposeChildDialogProps & { onDiscard: () => void }>) {
  const { t } = useTranslation();
  return (
    <AppDialog
      open
      onOpenChange={onClose}
      onCloseAutoFocus={onCloseAutoFocus}
      title={t("mail.compose.discard")}
      description={t("mail.compose.discardDescription")}
      positionClassName="top-1/2 -translate-y-1/2"
      maxWidthClassName="max-w-sm"
      footer={
        <>
          <Button type="button" variant="neutral" appearance="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="button" variant="danger" onClick={onDiscard}>
            {t("common.delete")}
          </Button>
        </>
      }
    >
      {null}
    </AppDialog>
  );
}
