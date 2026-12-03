import { useEffect, useLayoutEffect, useRef } from "react";
import { useTranslation } from "~/i18n/i18n";
import { TOAST_MAX_VISIBLE } from "~/shared/config/constants";
import { toast } from "~/shared/lib/toast/toast";
import type {
  MailOutgoingAttempt,
  createMailOutgoing,
} from "../../model/messages/mail-outgoing.model";

type Outgoing = Pick<
  ReturnType<typeof createMailOutgoing>,
  "getAttempts" | "getOutbox" | "subscribe"
>;
type NoticeAttempt = Pick<MailOutgoingAttempt, "mailboxUuid" | "serverUuid" | "status">;

function readAttempts(outgoing: Outgoing) {
  const attempts = new Map<string, NoticeAttempt>(outgoing.getAttempts());
  for (const attempt of outgoing.getOutbox()) attempts.set(attempt.serverUuid, attempt);
  return attempts;
}

export function useMailOutgoingNotifications({
  outgoing,
  mailboxes,
  onOpenOutbox,
  isCurrent,
  runtimeGeneration,
}: Readonly<{
  outgoing: Outgoing;
  mailboxes: { has: (uuid: string) => boolean } | undefined;
  onOpenOutbox: (mailboxUuid: string) => void;
  isCurrent: () => boolean;
  runtimeGeneration: number;
}>) {
  const { t } = useTranslation();
  const presentation = useRef({ mailboxes, onOpenOutbox, isCurrent, runtimeGeneration, t });
  useLayoutEffect(() => {
    presentation.current = { mailboxes, onOpenOutbox, isCurrent, runtimeGeneration, t };
  }, [mailboxes, onOpenOutbox, isCurrent, runtimeGeneration, t]);

  useEffect(() => {
    let active = true;
    let visibleToasts: { id: string; warningFor?: string }[] = [];
    const retriesWithVisibleWarnings = new Set<string>();
    let previous = readAttempts(outgoing);

    function clearStaleWarnings(current: ReturnType<typeof readAttempts>) {
      const { mailboxes } = presentation.current;
      for (const uuid of retriesWithVisibleWarnings) {
        if (!current.has(uuid)) retriesWithVisibleWarnings.delete(uuid);
      }
      visibleToasts = visibleToasts.filter(({ id, warningFor }) => {
        if (warningFor == null) return true;
        const attempt = current.get(warningFor);
        const previousStatus = previous.get(warningFor)?.status;
        if (
          attempt != null &&
          mailboxes?.has(attempt.mailboxUuid) &&
          previousStatus === attempt.status
        ) {
          return true;
        }
        const wasVisible = toast.dismiss(id);
        // A retry that starts while its warning is still visible can settle on the same status.
        if (wasVisible && previousStatus === "retryable" && attempt?.status === "checking") {
          retriesWithVisibleWarnings.add(warningFor);
        }
        return false;
      });
    }

    function showWarning(status: "failed" | "retryable", mailboxUuid: string) {
      const { t } = presentation.current;
      return toast.error(
        t(status === "failed" ? "mail.compose.deliveryFailed" : "mail.compose.retryReady"),
        {
          deduplicate: false,
          action: {
            label: t("mail.outbox.open"),
            onSelect: () => {
              const latest = presentation.current;
              if (
                active &&
                latest.runtimeGeneration === runtimeGeneration &&
                latest.mailboxes?.has(mailboxUuid) &&
                latest.isCurrent()
              ) {
                latest.onOpenOutbox(mailboxUuid);
              }
            },
          },
        },
      );
    }

    function showStatusChanges(current: ReturnType<typeof readAttempts>) {
      const { mailboxes, t } = presentation.current;
      for (const [uuid, { mailboxUuid, status }] of current) {
        const previousStatus = previous.get(uuid)?.status;
        if (previousStatus == null || previousStatus === status) continue;
        const hadVisibleWarning = status !== "checking" && retriesWithVisibleWarnings.delete(uuid);
        if (!mailboxes?.has(mailboxUuid) || (status === "retryable" && hadVisibleWarning)) continue;

        const warns = status === "failed" || status === "retryable";
        if (!warns && status !== "sent") continue;
        const id = warns
          ? showWarning(status, mailboxUuid)
          : toast.success(t("mail.compose.sendSent"));
        if (id != null) {
          visibleToasts = [...visibleToasts, { id, warningFor: warns ? uuid : undefined }].slice(
            -TOAST_MAX_VISIBLE,
          );
        }
      }
    }

    const unsubscribe = outgoing.subscribe(() => {
      const current = readAttempts(outgoing);
      const scope = presentation.current;
      if (scope.runtimeGeneration === runtimeGeneration && scope.isCurrent()) {
        clearStaleWarnings(current);
        showStatusChanges(current);
      }
      previous = current;
    });
    return () => {
      active = false;
      unsubscribe();
      for (const { id } of visibleToasts) toast.dismiss(id);
    };
  }, [outgoing, runtimeGeneration]);
}
