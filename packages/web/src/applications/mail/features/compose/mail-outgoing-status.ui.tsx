import { useState, useSyncExternalStore } from "react";
import { useTranslation } from "~/i18n/i18n";
import { formatMessageTimeWithDate } from "~/shared/lib/datetime.lib";
import { toast } from "~/shared/lib/toast/toast";
import { Button } from "~/shared/ui/button";
import type { Mailbox } from "../../model/mailboxes/mailboxes.model";
import type { createMailOutgoing } from "../../model/messages/mail-outgoing.model";

type MailOutgoing = ReturnType<typeof createMailOutgoing>;

const STATUS_LABELS = {
  prepared: "preparingSend",
  checking: "checkingSend",
  retryable: "retryReady",
  queued: "sendQueued",
  sent: "sendSent",
  failed: "deliveryFailed",
} as const;

export function MailOutgoingStatus({
  outgoing,
  mailboxes,
  onCopyFailed,
}: Readonly<{
  outgoing: Pick<MailOutgoing, "getAttempts" | "subscribe" | "retrySend">;
  mailboxes: ReadonlyMap<string, Mailbox> | undefined;
  onCopyFailed: (serverUuid: string) => Promise<void>;
}>) {
  const { t } = useTranslation();
  const [copying, setCopying] = useState<string>();
  const attempts = useSyncExternalStore(outgoing.subscribe, outgoing.getAttempts);
  const visible = [...attempts.values()].filter(({ mailboxUuid }) => mailboxes?.has(mailboxUuid));
  if (visible.length === 0) return null;

  return (
    <ul className="max-h-40 shrink-0 overflow-auto" aria-label={t("mail.compose.outgoingStatus")}>
      {visible.toReversed().map(({ serverUuid, status, subject, sentAt }) => (
        <li key={serverUuid} className="flex flex-wrap items-center gap-2 px-4 py-2 text-sm">
          <strong className="min-w-0 truncate">
            {subject == null
              ? t("mail.compose.outgoingReference", { id: serverUuid.slice(0, 8) })
              : subject || t("mail.list.noSubject")}
          </strong>
          <span role="status">{t(`mail.compose.${STATUS_LABELS[status]}`)}</span>
          {status === "sent" && sentAt != null ? (
            <time dateTime={sentAt}>{formatMessageTimeWithDate(Date.parse(sentAt) / 1000)}</time>
          ) : null}
          {status === "retryable" ? (
            <Button
              type="button"
              size="sm"
              onClick={() =>
                void outgoing
                  .retrySend(serverUuid)
                  .catch(() => toast.error(t("mail.compose.sendError")))
              }
            >
              {t("mail.compose.retrySend")}
            </Button>
          ) : null}
          {status === "failed" ? (
            <>
              <span className="text-text-muted">{t("mail.compose.duplicateWarning")}</span>
              <Button
                type="button"
                size="sm"
                variant="neutral"
                appearance="outline"
                loading={copying === serverUuid}
                disabled={copying != null}
                onClick={() => {
                  setCopying(serverUuid);
                  void onCopyFailed(serverUuid).finally(() => setCopying(undefined));
                }}
              >
                {t("mail.compose.copyFailedDraft")}
              </Button>
            </>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
