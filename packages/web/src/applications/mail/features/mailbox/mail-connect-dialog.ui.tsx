import { useId, useState } from "react";
import { useTranslation } from "~/i18n/i18n";
import type { MailAccountConnection } from "~/shared/api/mail-catalog.api";
import { AppDialog } from "~/shared/ui/app-dialog";
import { Button } from "~/shared/ui/button";
import { FormField } from "~/shared/ui/form-field";
import { Select } from "~/shared/ui/select";
import type { MailAccountConnectResult } from "../../model/mailboxes/mailboxes.model";
import type { SubmitEvent } from "react";

const INPUT_CLASS =
  "w-full rounded-lg border border-border-subtle bg-bg-elevated px-3 py-2.5 text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-accent disabled:opacity-60";

const MAIN_FIELDS = [
  { name: "email", type: "email", autoComplete: "username" },
  { name: "password", type: "password", autoComplete: "current-password" },
] as const;
const CUSTOM_FIELDS = [
  { name: "imapHost", type: "text", autoComplete: "off" },
  { name: "smtpHost", type: "text", autoComplete: "off" },
] as const;
const DEFAULT_PORTS = { imap: 993, smtp: 465 } as const;
const CUSTOM = "custom";

export interface MailPreset {
  id: string;
  name: string;
  serverHost?: string;
  imap: Omit<MailAccountConnection["imap"], "host"> & { host?: string };
  smtp: Omit<MailAccountConnection["smtp"], "host"> & { host?: string };
}

export function MailConnectDialog({
  presets,
  onConnect,
  onClose,
  onRestoreFocus,
}: Readonly<{
  presets: readonly MailPreset[];
  onConnect: (settings: MailAccountConnection) => Promise<MailAccountConnectResult>;
  onClose: () => void;
  onRestoreFocus: () => void;
}>) {
  const { t } = useTranslation();
  const id = useId();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<"failed" | "forbidden">();
  const [selected, setSelected] = useState(() =>
    presets[0] == null ? "" : `preset:${presets[0].id}`,
  );
  const [tls, setTls] = useState({ imap: "implicit", smtp: "implicit" });
  const isCustom = presets.length === 0 || selected === CUSTOM;
  const preset = presets.find((item) => `preset:${item.id}` === selected);
  const needsServerHost =
    preset != null && (!preset.imap.host || !preset.smtp.host) && !preset.serverHost?.trim();
  const presetOptions = [
    ...presets.map((item) => ({ value: `preset:${item.id}`, label: item.name })),
    { value: CUSTOM, label: t("mail.connect.custom") },
  ];
  const encryption = [
    { value: "implicit", label: "TLS" },
    { value: "starttls", label: "STARTTLS" },
  ];

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const form = new FormData(event.currentTarget);
    const value = (name: string) => {
      const field = form.get(name);
      return typeof field === "string" ? field : "";
    };
    const endpoint = (protocol: keyof typeof tls): MailAccountConnection["imap"] => ({
      host: value(`${protocol}Host`).trim(),
      port: Number(value(`${protocol}Port`)),
      tls: tls[protocol] === "starttls" ? "starttls" : "implicit",
    });
    const serverHost = preset?.serverHost?.trim() || value("serverHost").trim();
    const servers = isCustom
      ? { imap: endpoint("imap"), smtp: endpoint("smtp") }
      : preset == null
        ? undefined
        : {
            imap: { ...preset.imap, host: preset.imap.host || serverHost },
            smtp: { ...preset.smtp, host: preset.smtp.host || serverHost },
          };
    if (servers == null) return;

    setSubmitting(true);
    setError(undefined);
    const result = await onConnect({
      email: value("email").trim(),
      password: value("password"),
      username: isCustom ? value("username").trim() || undefined : undefined,
      imap: servers.imap,
      smtp: servers.smtp,
    });
    if (result === "created") onClose();
    else {
      setError(result);
      setSubmitting(false);
    }
  }

  return (
    <AppDialog
      open
      title={t("mail.connect.title")}
      description={t("mail.connect.description")}
      positionClassName="top-1/2 -translate-y-1/2"
      scrollBody
      showCloseButton={!submitting}
      onOpenChange={(open) => {
        if (!open && !submitting) onClose();
      }}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        onRestoreFocus();
      }}
    >
      <form className="keyboard-focus-fields" onSubmit={submit}>
        <fieldset className="space-y-2" disabled={submitting}>
          {presets.length > 0 ? (
            <FormField label={t("mail.connect.provider")} htmlFor={`${id}-provider`}>
              <Select
                id={`${id}-provider`}
                value={selected}
                options={presetOptions}
                placeholder={t("mail.connect.providerPlaceholder")}
                required
                disabled={submitting}
                onValueChange={setSelected}
              />
            </FormField>
          ) : null}
          {MAIN_FIELDS.map(({ name, type, autoComplete }) => (
            <FormField key={name} label={t(`mail.connect.${name}`)} htmlFor={`${id}-${name}`}>
              <input
                id={`${id}-${name}`}
                name={name}
                type={type}
                autoComplete={autoComplete}
                required
                className={INPUT_CLASS}
              />
            </FormField>
          ))}
          {needsServerHost ? (
            <FormField label={t("mail.connect.serverHost")} htmlFor={`${id}-serverHost`}>
              <input
                id={`${id}-serverHost`}
                name="serverHost"
                type="text"
                autoComplete="off"
                placeholder="mail.example.com"
                pattern={"\\S+"}
                required
                className={INPUT_CLASS}
              />
            </FormField>
          ) : null}
          <fieldset className="space-y-2" hidden={!isCustom} disabled={!isCustom}>
            {CUSTOM_FIELDS.map(({ name, type, autoComplete }) => (
              <FormField key={name} label={t(`mail.connect.${name}`)} htmlFor={`${id}-${name}`}>
                <input
                  id={`${id}-${name}`}
                  name={name}
                  type={type}
                  autoComplete={autoComplete}
                  required
                  className={INPUT_CLASS}
                />
              </FormField>
            ))}
            <details onInvalid={(event) => (event.currentTarget.open = true)}>
              <summary className="cursor-pointer rounded py-2 text-sm text-text-secondary">
                {t("mail.connect.advanced")}
              </summary>
              <FormField label={t("mail.connect.username")} htmlFor={`${id}-username`}>
                <input
                  id={`${id}-username`}
                  name="username"
                  placeholder={t("mail.connect.usernameDefault")}
                  className={INPUT_CLASS}
                />
              </FormField>
              {(["imap", "smtp"] as const).map((protocol) => (
                <div key={protocol} className="grid grid-cols-2 gap-3">
                  <FormField
                    label={t(`mail.connect.${protocol}Port`)}
                    htmlFor={`${id}-${protocol}Port`}
                  >
                    <input
                      id={`${id}-${protocol}Port`}
                      name={`${protocol}Port`}
                      type="number"
                      min={1}
                      max={65535}
                      defaultValue={DEFAULT_PORTS[protocol]}
                      required
                      className={INPUT_CLASS}
                    />
                  </FormField>
                  <FormField
                    label={t(`mail.connect.${protocol}Tls`)}
                    htmlFor={`${id}-${protocol}Tls`}
                  >
                    <Select
                      id={`${id}-${protocol}Tls`}
                      value={tls[protocol]}
                      options={encryption}
                      disabled={submitting}
                      onValueChange={(selected) =>
                        setTls((current) => ({ ...current, [protocol]: selected }))
                      }
                    />
                  </FormField>
                </div>
              ))}
            </details>
          </fieldset>
        </fieldset>
        {error == null ? null : (
          <p role="alert" className="mt-3 text-sm text-notice-base">
            {t(`mail.connect.${error}`)}
          </p>
        )}
        <Button type="submit" disabled={submitting} className="mt-3 w-full">
          {t(submitting ? "mail.connect.connecting" : "mail.connect.submit")}
        </Button>
      </form>
    </AppDialog>
  );
}
