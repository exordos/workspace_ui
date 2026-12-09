import { useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "~/i18n/i18n";
import { AppDialog } from "~/shared/ui/app-dialog";
import { Button } from "~/shared/ui/button";
import { CompactTextField, CompactTextFieldInput } from "~/shared/ui/compact-text-field";
import { FormField } from "~/shared/ui/form-field";
import { PanelMenuList, PanelMenuListItem } from "~/shared/ui/panel-menu-row";

export type CalendarCatalogAction =
  | { kind: "create"; name: string }
  | { kind: "rename"; id: string; name: string }
  | { kind: "remove"; id: string; name: string };

interface CalendarCatalogDialogProps {
  open: boolean;
  calendars: readonly { id: string; name: string }[];
  pending: boolean;
  issue?: "failed" | "unknown" | "stale";
  onClearIssue: () => void;
  onReconcile: () => void;
  onSubmit: (action: CalendarCatalogAction) => void;
  onClose: () => void;
  onCloseAutoFocus?: (event: Event) => void;
}

export function CalendarCatalogDialog({
  open,
  calendars,
  pending,
  issue,
  onClearIssue,
  onReconcile,
  onSubmit,
  onClose,
  onCloseAutoFocus,
}: Readonly<CalendarCatalogDialogProps>) {
  const { t } = useTranslation();
  const nameId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [action, setAction] = useState<CalendarCatalogAction | null>(null);
  const actionKind = action?.kind;
  const blocked = pending || issue === "unknown";
  const targetAvailable =
    action?.kind === "create" ||
    (action != null && calendars.some((calendar) => calendar.id === action.id));
  const canSubmit = !blocked && targetAvailable && action != null && action.name.trim() !== "";

  useLayoutEffect(() => {
    if (actionKind === "remove") cancelRef.current?.focus();
    else if (actionKind != null) inputRef.current?.focus();
  }, [actionKind]);

  function chooseAction(nextAction: CalendarCatalogAction | null) {
    onClearIssue();
    setAction(nextAction);
  }

  return (
    <AppDialog
      open={open}
      onOpenChange={() => {
        if (!pending) onClose();
      }}
      onCloseAutoFocus={onCloseAutoFocus}
      title={t("calendarUi.catalog.manage")}
      showCloseButton={!pending}
    >
      <div className="grid gap-3">
        {calendars.length > 0 ? (
          <PanelMenuList as="ul" inset="none">
            {calendars.map((calendar) => (
              <PanelMenuListItem as="li" key={calendar.id}>
                <div className="flex flex-wrap items-center gap-2 py-2">
                  <span className="min-w-24 flex-1 break-all">{calendar.name}</span>
                  <Button
                    type="button"
                    variant="neutral"
                    size="sm"
                    aria-label={t("calendarUi.catalog.renameNamed", { name: calendar.name })}
                    disabled={action != null || blocked}
                    onClick={() => chooseAction({ kind: "rename", ...calendar })}
                  >
                    {t("calendarUi.catalog.rename")}
                  </Button>
                  <Button
                    type="button"
                    appearance="ghost"
                    variant="danger"
                    size="sm"
                    aria-label={t("calendarUi.catalog.deleteNamed", { name: calendar.name })}
                    disabled={action != null || blocked}
                    onClick={() => chooseAction({ kind: "remove", ...calendar })}
                  >
                    {t("common.delete")}
                  </Button>
                </div>
              </PanelMenuListItem>
            ))}
          </PanelMenuList>
        ) : null}
        {action == null ? (
          <Button
            type="button"
            className="justify-self-start"
            onClick={() => chooseAction({ kind: "create", name: "" })}
          >
            {t("calendarUi.catalog.create")}
          </Button>
        ) : (
          <form
            className="grid gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (canSubmit) onSubmit({ ...action, name: action.name.trim() });
            }}
          >
            {action.kind === "remove" ? (
              <p>{t("calendarUi.catalog.confirmDelete", { name: action.name })}</p>
            ) : (
              <FormField label={t("calendarUi.catalog.name")} htmlFor={nameId}>
                <CompactTextField>
                  <CompactTextFieldInput
                    id={nameId}
                    ref={inputRef}
                    value={action.name}
                    disabled={blocked}
                    onChange={(event) => setAction({ ...action, name: event.target.value })}
                  />
                </CompactTextField>
              </FormField>
            )}
            {!targetAvailable ? <p role="status">{t("calendarUi.catalog.unavailable")}</p> : null}
            {pending ? <p role="status">{t("calendarUi.operation.pending")}</p> : null}
            {issue != null && !pending ? (
              <p role="alert" className="text-indicator-red">
                {t(
                  issue === "failed" && action.kind === "remove"
                    ? "calendarUi.catalog.deleteFailed"
                    : `calendarUi.operation.${issue}`,
                )}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button
                type="submit"
                disabled={!canSubmit}
                variant={action.kind === "remove" ? "danger" : "primary"}
              >
                {t(
                  action.kind === "remove"
                    ? "calendarUi.catalog.deleteAction"
                    : action.kind === "rename"
                      ? "calendarUi.meeting.saveChanges"
                      : "calendarUi.catalog.create",
                )}
              </Button>
              <Button
                type="button"
                ref={cancelRef}
                variant="neutral"
                disabled={blocked}
                onClick={() => chooseAction(null)}
              >
                {t("common.cancel")}
              </Button>
              {issue === "unknown" && !pending ? (
                <Button type="button" variant="neutral" onClick={onReconcile}>
                  {t("calendarUi.operation.checkResult")}
                </Button>
              ) : null}
            </div>
          </form>
        )}
      </div>
    </AppDialog>
  );
}
