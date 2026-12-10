import { useTranslation } from "~/i18n/i18n";
import { Avatar } from "~/shared/ui/avatar";
import { Badge } from "~/shared/ui/badge";
import { Button } from "~/shared/ui/button";
import { Checkbox } from "~/shared/ui/checkbox";
import { Icon } from "~/shared/ui/icon";
import { Spinner } from "~/shared/ui/loading";
import type { MailListItem } from "./mail-list.ui";

interface MailMessageRowProps {
  message: MailListItem;
  selectable: boolean;
  selected: boolean;
  onActivate: () => void;
  onToggleSelected: () => void;
  onToggleRead?: () => void;
  onToggleStar?: () => void;
  actionPending?: boolean;
  time: string; // Time already formatted in the application locale.
}

/** Render independent message, star, and selection controls with aligned desktop columns. */
export function MailMessageRow({
  message,
  selectable,
  selected,
  onActivate,
  onToggleSelected,
  onToggleRead,
  onToggleStar,
  actionPending,
  time,
}: Readonly<MailMessageRowProps>) {
  const { t, locale } = useTranslation();
  const sender =
    message.senderName.trim() || (message.senderAddress ?? t("mail.list.unknownSender"));
  const subject = message.subject.trim() || t("mail.list.noSubject");
  const initials = sender
    .trim()
    .split(/\s+/, 2)
    .map((part) => Array.from(part)[0] ?? "")
    .join("")
    .toLocaleUpperCase(locale);
  const starLabel = t(message.starred ? "mail.list.unstar" : "mail.list.star", { subject });
  const threadCount = message.threadCount ?? 0;
  const readLabel = t(message.unread ? "mail.actions.markRead" : "mail.actions.markUnread");

  const showReadOnlyStar = onToggleStar == null && message.starred;
  const starColor = message.starred ? "text-accent!" : "";
  const starVisibility =
    selected || message.starred || actionPending
      ? ""
      : "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100";

  return (
    <li
      data-mail-message-id={message.id}
      className={`mail-message-row after:bg-border-subtle/60 group relative flex min-h-12 min-w-0 items-center gap-3 border-b border-transparent px-3 after:pointer-events-none after:absolute after:inset-x-2 after:-bottom-px after:h-px last:border-b-0 last:after:hidden ${selected ? "rounded-lg bg-card-bg after:hidden" : "hover:rounded-lg hover:bg-card-bg hover:after:hidden"}`}
      data-selected={selected || undefined}
      data-selectable={selectable || undefined}
    >
      <div className="mail-message-controls relative min-w-0 flex-1">
        <button
          type="button"
          onClick={onActivate}
          aria-label={t(message.unread ? "mail.list.openUnreadMessage" : "mail.list.openMessage", {
            sender,
            subject,
          })}
          className="mail-message-open grid w-full min-w-0 items-center rounded-lg text-left text-sm text-text-primary"
        >
          <span
            aria-hidden="true"
            className={`mail-message-dot size-2 rounded-full ${message.unread ? "bg-sidebar-unread" : "invisible"}`}
          />
          <Avatar size="sm" src={message.senderAvatarUrl} className="mail-message-avatar">
            {initials}
          </Avatar>
          <span className="mail-message-sender flex min-w-0 items-center justify-between gap-2">
            <span className={`truncate ${message.unread ? "font-semibold" : ""}`} title={sender}>
              {sender}
            </span>
            <span className="mail-message-flags flex h-7 shrink-0 items-center justify-end">
              {threadCount > 1 ? (
                <Badge
                  count={threadCount}
                  variant="muted"
                  className="h-6! min-w-6! bg-card-bg-active! px-2! text-xs! text-text-primary!"
                />
              ) : null}
            </span>
          </span>
          <span className="mail-message-body">
            <span
              className={`mail-message-subject truncate ${message.unread ? "font-semibold" : ""}`}
              title={subject}
            >
              {subject}
            </span>
            <span className="mail-message-preview truncate text-text-secondary">
              {message.preview}
            </span>
          </span>
          <span className="mail-message-time justify-self-end whitespace-nowrap text-sm text-text-muted">
            {time}
          </span>
        </button>
        {onToggleRead != null ? (
          <button
            type="button"
            className="mail-message-read"
            aria-label={`${readLabel}: ${subject}`}
            title={readLabel}
            aria-busy={actionPending}
            disabled={actionPending}
            onClick={onToggleRead}
          >
            <span
              aria-hidden="true"
              className={`size-2 rounded-full ${message.unread ? "bg-sidebar-unread" : "border border-text-muted"}`}
            />
          </button>
        ) : null}
        {selectable ? (
          <label className="mail-message-select">
            <Checkbox
              checked={selected}
              shape="square"
              onChange={onToggleSelected}
              aria-label={t("mail.list.selectMessage", { subject })}
            />
          </label>
        ) : null}
        {onToggleStar != null ? (
          <Button
            type="button"
            variant="neutral"
            appearance="ghost"
            size="sm"
            className={`mail-message-star p-0! size-7 ${starColor} ${starVisibility}`.trim()}
            aria-pressed={message.starred ?? false}
            aria-label={starLabel}
            title={starLabel}
            aria-busy={actionPending}
            disabled={actionPending}
            onClick={onToggleStar}
          >
            {actionPending ? (
              <Spinner size="sm" />
            ) : (
              <Icon name={message.starred ? "star" : "star_outline"} size={24} />
            )}
          </Button>
        ) : null}
        {showReadOnlyStar ? (
          <span
            className="mail-message-star flex size-7 items-center justify-center text-accent"
            role="img"
            aria-label={t("mail.list.starred")}
          >
            <Icon name="star" size={24} />
          </span>
        ) : null}
      </div>
    </li>
  );
}
