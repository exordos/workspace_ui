import { useId, useRef, useState } from "react";
import { useTranslation } from "~/i18n/i18n";
import type { CaldavAccountConnection } from "~/shared/api/calendar-caldav.api";
import { AppDialog } from "~/shared/ui/app-dialog";
import { Button } from "~/shared/ui/button";
import { CompactTextField, CompactTextFieldInput } from "~/shared/ui/compact-text-field";
import { FormField } from "~/shared/ui/form-field";
import { PanelMenuList, PanelMenuListItem } from "~/shared/ui/panel-menu-row";
import type { CalendarCaldavAccount } from "../../model/accounts/calendar-accounts.model";
import type { CalendarWriteResult } from "../../model/calendar-write.types";

type AccountAction = { kind: "connect" } | { kind: "disconnect" | "reconnect"; id: string };
type CredentialsSubmission =
  | { kind: "connect"; connection: CaldavAccountConnection }
  | { kind: "reconnect"; password: string };

interface CalendarCaldavDialogProps {
  accounts: readonly CalendarCaldavAccount[];
  status: "idle" | "loading" | "ready" | "error";
  onLoad: () => void;
  onConnect: (
    connection: CaldavAccountConnection,
  ) => Promise<CalendarWriteResult<CalendarCaldavAccount>>;
  onDisconnect: (id: string) => Promise<CalendarWriteResult<CalendarCaldavAccount>>;
  onReconnect: (
    id: string,
    password: string,
  ) => Promise<CalendarWriteResult<CalendarCaldavAccount>>;
  onClose: () => void;
  onCloseAutoFocus: (event: Event) => void;
}

function connectionEndpoint(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

function CalendarCaldavCredentials({
  action,
  pending,
  onSubmit,
  onCancel,
}: Readonly<{
  action: "connect" | "reconnect";
  pending: boolean;
  onSubmit: (submission: CredentialsSubmission) => void;
  onCancel: () => void;
}>) {
  const { t } = useTranslation();
  const [invalidUrl, setInvalidUrl] = useState(false);
  const url = useRef<HTMLInputElement>(null);
  const username = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const prefix = useId();

  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (pending || password.current == null || password.current.value === "") return;
        const value = password.current.value;
        if (action === "reconnect") {
          password.current.value = "";
          onSubmit({ kind: "reconnect", password: value });
          return;
        }
        const endpoint = connectionEndpoint(url.current?.value.trim() ?? "");
        if (endpoint == null) {
          setInvalidUrl(true);
          url.current?.focus();
          return;
        }
        const login = username.current?.value.trim() ?? "";
        if (login === "") return;
        password.current.value = "";
        onSubmit({
          kind: "connect",
          connection: { url: endpoint, username: login, password: value },
        });
      }}
    >
      {action === "connect" ? (
        <>
          <FormField
            label={t("calendarUi.caldav.url")}
            htmlFor={`${prefix}-url`}
            error={invalidUrl ? t("calendarUi.caldav.invalidUrl") : undefined}
          >
            <CompactTextField>
              <CompactTextFieldInput
                id={`${prefix}-url`}
                ref={url}
                type="url"
                disabled={pending}
                required
                aria-invalid={invalidUrl || undefined}
                onChange={() => setInvalidUrl(false)}
              />
            </CompactTextField>
          </FormField>
          <FormField label={t("calendarUi.caldav.username")} htmlFor={`${prefix}-username`}>
            <CompactTextField>
              <CompactTextFieldInput
                id={`${prefix}-username`}
                ref={username}
                required
                disabled={pending}
              />
            </CompactTextField>
          </FormField>
        </>
      ) : null}
      <FormField label={t("calendarUi.caldav.password")} htmlFor={`${prefix}-password`}>
        <CompactTextField>
          <CompactTextFieldInput
            id={`${prefix}-password`}
            type="password"
            ref={password}
            autoComplete="new-password"
            required
            disabled={pending}
          />
        </CompactTextField>
      </FormField>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={pending}>
          {t(`calendarUi.caldav.${action}`)}
        </Button>
        <Button type="button" variant="neutral" onClick={onCancel} disabled={pending}>
          {t("common.cancel")}
        </Button>
      </div>
    </form>
  );
}

export function CalendarCaldavDialog({
  accounts,
  status,
  onLoad,
  onConnect,
  onDisconnect,
  onReconnect,
  onClose,
  onCloseAutoFocus,
}: Readonly<CalendarCaldavDialogProps>) {
  const { t } = useTranslation();
  const [action, setAction] = useState<AccountAction | null>(null);
  const [pending, setPending] = useState(false);
  const [issue, setIssue] = useState<"failed" | "unknown" | "stale">();
  const active = useRef(false);
  const loading = status === "idle" || status === "loading";
  const target =
    action != null && "id" in action ? accounts.find(({ id }) => id === action.id) : undefined;

  function chooseAction(next: AccountAction | null) {
    setIssue(undefined);
    setAction(next);
  }

  function completeWrite(status: CalendarWriteResult<CalendarCaldavAccount>["status"]) {
    active.current = false;
    setPending(false);
    if (status === "confirmed") chooseAction(null);
    else {
      if (status === "unknown" || status === "stale") setAction(null);
      setIssue(status);
    }
  }

  function submit(operation: () => Promise<CalendarWriteResult<CalendarCaldavAccount>>) {
    if (active.current) return;
    active.current = true;
    setPending(true);
    void operation().then(
      (result) => completeWrite(result.status),
      () => completeWrite("unknown"),
    );
  }

  function submitCredentials(submission: CredentialsSubmission) {
    if (submission.kind === "connect") submit(() => onConnect(submission.connection));
    else if (target != null) submit(() => onReconnect(target.id, submission.password));
  }

  return (
    <AppDialog
      open
      onOpenChange={(open) => {
        if (!open && !active.current) onClose();
      }}
      title={t("calendarUi.caldav.title")}
      positionClassName="top-1/2 -translate-y-1/2"
      maxWidthClassName="max-w-lg"
      showCloseButton={!pending}
      onCloseAutoFocus={onCloseAutoFocus}
    >
      <div className="grid gap-3">
        {loading ? <p role="status">{t("calendarUi.caldav.loading")}</p> : null}
        {status === "error" ? <p role="alert">{t("calendarUi.caldav.loadError")}</p> : null}
        {status === "ready" && accounts.length === 0 ? <p>{t("calendarUi.caldav.empty")}</p> : null}
        {pending ? <p role="status">{t("calendarUi.operation.pending")}</p> : null}
        {issue != null ? (
          <p role="alert" className="text-indicator-red">
            {t(`calendarUi.caldav.issue.${issue}`)}
          </p>
        ) : null}
        {accounts.length > 0 ? (
          <PanelMenuList as="ul" inset="none">
            {accounts.map((account) => (
              <PanelMenuListItem as="li" key={account.id}>
                <div className="grid gap-2 py-2">
                  <p className="break-all font-medium">{account.name}</p>
                  <p role="status" className="text-sm text-text-secondary">
                    {t(
                      `calendarUi.caldav.status.${account.disabled ? "disabled" : account.status}`,
                    )}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {account.disabled || account.status === "error" ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="neutral"
                        disabled={action != null}
                        onClick={() => chooseAction({ kind: "reconnect", id: account.id })}
                      >
                        {t("calendarUi.caldav.reconnect")}
                      </Button>
                    ) : null}
                    {!account.disabled ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="neutral"
                        disabled={action != null}
                        onClick={() => chooseAction({ kind: "disconnect", id: account.id })}
                      >
                        {t("calendarUi.caldav.disconnect")}
                      </Button>
                    ) : null}
                  </div>
                </div>
              </PanelMenuListItem>
            ))}
          </PanelMenuList>
        ) : null}
        {action == null ? (
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => chooseAction({ kind: "connect" })}>
              {t("calendarUi.caldav.connect")}
            </Button>
            <Button type="button" variant="neutral" onClick={onLoad} disabled={loading}>
              {t("calendarUi.caldav.refresh")}
            </Button>
          </div>
        ) : null}
        {action?.kind === "connect" || (action?.kind === "reconnect" && target != null) ? (
          <CalendarCaldavCredentials
            key={action.kind === "connect" ? "connect" : action.id}
            action={action.kind}
            pending={pending}
            onSubmit={submitCredentials}
            onCancel={() => chooseAction(null)}
          />
        ) : null}
        {action?.kind === "disconnect" && target != null ? (
          <div className="grid gap-2">
            <p>
              {t("calendarUi.caldav.confirmDisconnect", {
                account: target.name,
              })}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="danger"
                disabled={pending}
                onClick={() => submit(() => onDisconnect(target.id))}
              >
                {t("calendarUi.caldav.disconnectConfirm")}
              </Button>
              <Button
                type="button"
                variant="neutral"
                disabled={pending}
                onClick={() => chooseAction(null)}
              >
                {t("common.cancel")}
              </Button>
            </div>
          </div>
        ) : null}
        {action != null && "id" in action && target == null ? (
          <div className="grid gap-2">
            <p role="status">{t("calendarUi.caldav.unavailable")}</p>
            <Button
              className="justify-self-start"
              type="button"
              variant="neutral"
              onClick={() => chooseAction(null)}
            >
              {t("common.cancel")}
            </Button>
          </div>
        ) : null}
      </div>
    </AppDialog>
  );
}
