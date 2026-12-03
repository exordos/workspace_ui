import { useId, useState } from "react";
import { useTranslation } from "~/i18n/i18n";
import { Button } from "~/shared/ui/button";
import { Icon } from "~/shared/ui/icon";
import { Spinner } from "~/shared/ui/loading";
import { ScrollArea } from "~/shared/ui/scroll-area";
import { needsMailOutboxAttention } from "../../model/messages/mail-outgoing.model";
import type { MailOutboxItem } from "../../model/messages/mail-outgoing.model";

const STATUS_LABELS = {
  prepared: "preparingSend",
  checking: "checkingSend",
  retryable: "retryReady",
  queued: "sendQueued",
  failed: "deliveryFailed",
} as const;

interface MailOutboxProps {
  attempts: readonly MailOutboxItem[];
  mailboxLabel?: string;
  loading?: boolean;
  error?: boolean;
  onRefresh?: () => void;
  onRetry: (serverUuid: string) => Promise<void>;
  onCopyFailed: (serverUuid: string) => Promise<void>;
}

function MailOutboxRow({
  item,
  onRetry,
  onCopyFailed,
}: Readonly<Pick<MailOutboxProps, "onRetry" | "onCopyFailed">> & {
  item: MailOutboxItem;
}) {
  const { t } = useTranslation();
  const [pending, setPending] = useState(false);
  const subjectId = useId();
  const warningId = useId();
  const { serverUuid, subject, status } = item;
  const failed = status === "failed";
  const needsAttention = needsMailOutboxAttention(item);
  let action: MailOutboxProps["onRetry"] | undefined;
  if (failed) action = onCopyFailed;
  if (status === "retryable") action = onRetry;
  const subjectText =
    subject == null
      ? t("mail.compose.outgoingReference", { id: serverUuid.slice(0, 8) })
      : subject || t("mail.list.noSubject");

  async function runAction() {
    if (action == null || pending) return;
    setPending(true);
    try {
      await action(serverUuid);
    } finally {
      setPending(false);
    }
  }

  return (
    <li className="@min-[46rem]:grid-cols-[minmax(0,1.4fr)_minmax(0,0.9fr)_12rem] grid min-h-14 items-center gap-x-4 gap-y-2 border-b border-border-subtle px-1 py-3 text-sm">
      <div className="min-w-0 space-y-0.5">
        <p id={subjectId} className="break-words font-semibold text-text-primary">
          {subjectText}
        </p>
        {failed ? (
          <p id={warningId} className="text-text-secondary">
            {t("mail.compose.duplicateWarning")}
          </p>
        ) : null}
      </div>
      <div className="flex min-w-0 items-center gap-1.5">
        {needsAttention ? (
          <span className="grid shrink-0 text-indicator-yellow" aria-hidden="true">
            <Icon name="warning" size={18} />
          </span>
        ) : null}
        <span className={needsAttention ? "text-text-primary" : "text-text-secondary"}>
          {t(`mail.compose.${STATUS_LABELS[status]}`)}
        </span>
      </div>
      {action == null ? null : (
        <Button
          type="button"
          size="sm"
          variant="neutral"
          appearance="outline"
          loading={pending}
          aria-describedby={failed ? `${subjectId} ${warningId}` : subjectId}
          className="@min-[46rem]:justify-self-end justify-self-start"
          onClick={() => void runAction()}
        >
          {t(failed ? "mail.compose.copyFailedDraft" : "mail.compose.retrySend")}
        </Button>
      )}
    </li>
  );
}

export function MailOutbox({
  attempts,
  mailboxLabel,
  loading = false,
  error = false,
  onRefresh,
  onRetry,
  onCopyFailed,
}: Readonly<MailOutboxProps>) {
  const { t } = useTranslation();
  const headingId = useId();
  const descriptionId = useId();
  const [attentionOnly, setAttentionOnly] = useState(false);
  const visible = attentionOnly ? attempts.filter(needsMailOutboxAttention) : attempts;
  const emptyLabel = attentionOnly ? "mail.outbox.emptyAttention" : "mail.outbox.empty";
  const showEmptyStatus = visible.length === 0 && (loading || !error);
  const filterClass =
    "min-w-0 rounded-lg px-2 py-2 text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent";
  const activeFilterClass = "bg-card-bg-active text-text-primary";
  const inactiveFilterClass = "hover:bg-card-bg-active/60 text-text-secondary";

  return (
    <section
      aria-labelledby={headingId}
      aria-describedby={descriptionId}
      className="@container flex min-h-0 min-w-0 flex-1 flex-col gap-3 bg-bg p-5"
    >
      <header className="space-y-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <h2 id={headingId} className="text-sm font-semibold text-text-primary">
            {t("mail.outbox.title")}
          </h2>
          {mailboxLabel == null ? null : (
            <p className="break-words text-xs text-text-secondary">{mailboxLabel}</p>
          )}
        </div>
        <p id={descriptionId} className="text-xs text-text-secondary">
          {t("mail.outbox.description")}
        </p>
      </header>
      <div
        role="group"
        aria-label={t("mail.outbox.filterLabel")}
        className="grid w-80 max-w-full grid-cols-2 overflow-hidden rounded-lg bg-card-bg"
      >
        <button
          type="button"
          aria-pressed={!attentionOnly}
          onClick={() => setAttentionOnly(false)}
          className={`${filterClass} ${attentionOnly ? inactiveFilterClass : activeFilterClass}`}
        >
          {t("mail.list.all")}
        </button>
        <button
          type="button"
          aria-pressed={attentionOnly}
          onClick={() => setAttentionOnly(true)}
          className={`${filterClass} ${attentionOnly ? activeFilterClass : inactiveFilterClass}`}
        >
          {t("mail.outbox.attention")}
        </button>
      </div>
      {error ? (
        <div className="flex flex-wrap items-center gap-2 text-sm text-text-secondary">
          <p role="alert">{t("mail.outbox.loadError")}</p>
          {onRefresh == null ? null : (
            <Button type="button" size="sm" variant="neutral" onClick={onRefresh}>
              {t("common.retry")}
            </Button>
          )}
        </div>
      ) : null}
      {visible.length > 0 ? (
        <ScrollArea>
          <ul aria-labelledby={headingId}>
            {visible.map((item) => (
              <MailOutboxRow
                key={item.serverUuid}
                item={item}
                onRetry={onRetry}
                onCopyFailed={onCopyFailed}
              />
            ))}
          </ul>
        </ScrollArea>
      ) : null}
      {showEmptyStatus ? (
        <p role="status" className="flex items-center gap-2 text-sm text-text-secondary">
          {loading ? <Spinner size="sm" /> : null}
          {t(loading ? "mail.outbox.loading" : emptyLabel)}
        </p>
      ) : null}
    </section>
  );
}
