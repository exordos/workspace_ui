import { useId, useRef, useState } from "react";
import { useTranslation } from "~/i18n/i18n";
import { AppDialog, DialogCancelButton } from "~/shared/ui/app-dialog";
import { Button } from "~/shared/ui/button";
import { DropdownMenu } from "~/shared/ui/dropdown-menu";
import { FormField } from "~/shared/ui/form-field";
import { Icon } from "~/shared/ui/icon";
import type { MailAccountRemoval } from "../../model/mailboxes/mailboxes.model";
import type { SubmitEvent } from "react";

export function MailAccountActions({
  address,
  action,
  onRemove,
}: Readonly<{
  address: string;
  action: MailAccountRemoval;
  onRemove: (action: MailAccountRemoval) => Promise<string | undefined>;
}>) {
  const { t } = useTranslation();
  const formId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const addressInput = useRef<HTMLInputElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmationAction, setConfirmationAction] = useState<MailAccountRemoval>();
  const [confirmation, setConfirmation] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string>();
  const deleting = confirmationAction === "delete";
  const valid = !deleting || confirmation.trim() === address;
  const label = t(deleting ? "mail.account.delete" : "mail.account.disable");

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (confirmationAction == null || !valid || submitting) return;
    setSubmitting(true);
    setError(undefined);
    const failure = await onRemove(confirmationAction);
    setSubmitting(false);
    setError(failure);
    if (failure == null) setConfirmationAction(undefined);
  }

  return (
    <>
      <DropdownMenu
        open={menuOpen}
        onOpenChange={setMenuOpen}
        contentProps={{
          onCloseAutoFocus: (event) => {
            if (confirmationAction != null) event.preventDefault();
          },
        }}
        items={[
          {
            type: "action",
            label: t(action === "delete" ? "mail.account.delete" : "mail.account.disable"),
            danger: action === "delete",
            onSelect: () => {
              setConfirmation("");
              setError(undefined);
              setConfirmationAction(action);
            },
          },
        ]}
        trigger={
          <Button
            ref={trigger}
            type="button"
            variant="neutral"
            appearance="ghost"
            aria-label={t("mail.account.actions", { address })}
            className="mail-account-actions h-auto! px-2! text-icon-base! shrink-0"
          >
            <Icon name="moreVert" size={18} />
          </Button>
        }
      />
      {confirmationAction != null ? (
        <AppDialog
          open
          onOpenChange={(open) => {
            if (!open && !submitting) setConfirmationAction(undefined);
          }}
          title={label}
          description={t(deleting ? "mail.account.deleteConfirm" : "mail.account.disableConfirm", {
            address,
          })}
          showCloseButton={!submitting}
          onOpenAutoFocus={(event) => {
            if (addressInput.current == null) return;
            event.preventDefault();
            addressInput.current.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            trigger.current?.focus();
          }}
          footer={
            <>
              <DialogCancelButton
                disabled={submitting}
                useDialogClose={false}
                onClick={() => setConfirmationAction(undefined)}
              >
                {t("common.cancel")}
              </DialogCancelButton>
              <Button
                type="submit"
                form={formId}
                variant={deleting ? "danger" : "primary"}
                disabled={!valid}
                loading={submitting}
              >
                {label}
              </Button>
            </>
          }
        >
          <form className="keyboard-focus-fields" id={formId} onSubmit={submit}>
            {deleting ? (
              <FormField label={t("mail.account.confirmAddress")} htmlFor={`${formId}-address`}>
                <input
                  ref={addressInput}
                  id={`${formId}-address`}
                  type="text"
                  inputMode="email"
                  autoComplete="off"
                  spellCheck={false}
                  value={confirmation}
                  disabled={submitting}
                  onChange={(event) => setConfirmation(event.target.value)}
                  className="w-full rounded-lg border border-border-subtle bg-bg-elevated px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-accent"
                />
              </FormField>
            ) : null}
            {error == null ? null : (
              <p role="alert" className="mt-2 text-sm text-danger">
                {error}
              </p>
            )}
          </form>
        </AppDialog>
      ) : null}
    </>
  );
}
