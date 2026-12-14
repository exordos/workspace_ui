import { useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "~/i18n/i18n";
import { formatDateJoined } from "~/shared/lib/datetime.lib";
import { AttachmentCard, AttachmentCardList } from "~/shared/ui/attachment-card";
import { Avatar } from "~/shared/ui/avatar";
import { Button } from "~/shared/ui/button";
import { Icon } from "~/shared/ui/icon";
import { ScrollArea } from "~/shared/ui/scroll-area";
import { prepareMailReaderHtml } from "./mail-reader-html.lib";
import { MailReaderHtml } from "./mail-reader-html.ui";
import { useMailReaderInlineImages } from "./mail-reader-inline-images.hook";
import "./mail-reader.css";
import type {
  MailReaderInvitation,
  MailReaderMessage,
  MailReaderProps,
  MailReaderResponseMode,
  MailReaderRsvp,
} from "./mail-reader.types";
import type { MailMessageLink } from "../../model/messages/mail-message-text.lib";
import type { ReactNode } from "react";

export type {
  MailReaderAddress,
  MailReaderAttachment,
  MailReaderInvitation,
  MailReaderMessage,
  MailReaderProps,
  MailReaderResponseMode,
  MailReaderRsvp,
  MailReaderThread,
} from "./mail-reader.types";

interface InvitationCardProps {
  invitation: MailReaderInvitation;
  onOpenCalendar?: () => void;
  onRsvp?: (response: MailReaderRsvp) => void;
}

// Shows the calendar summary and exposes the host's RSVP state.
function InvitationCard({ invitation, onOpenCalendar, onRsvp }: Readonly<InvitationCardProps>) {
  const { t } = useTranslation();
  const headingId = useId();
  const pending = invitation.pendingResponse != null;

  return (
    <section className="mail-reader-invitation" aria-labelledby={headingId}>
      <h3 id={headingId} className="mail-reader-invitation__heading">
        <Icon name="calendar" size={24} className="text-accent" />
        {invitation.title}
      </h3>
      <div className="mail-reader-invitation__details">
        <p>{invitation.dateLabel}</p>
        {invitation.location ? <p>{invitation.location}</p> : null}
        <Button
          type="button"
          appearance="ghost"
          className="mail-reader-invitation__calendar"
          disabled={!onOpenCalendar}
          onClick={onOpenCalendar}
        >
          {t("mail.reader.openCalendar")} <span aria-hidden="true">↗</span>
        </Button>
      </div>
      <div className="mail-reader-invitation__responses">
        <Button
          type="button"
          size="lg"
          variant={invitation.response === "accepted" ? "primary" : "neutral"}
          appearance="outline"
          aria-pressed={invitation.response === "accepted"}
          disabled={!onRsvp || pending}
          loading={invitation.pendingResponse === "accepted"}
          onClick={() => onRsvp?.("accepted")}
        >
          {t("mail.reader.accept")}
        </Button>
        <Button
          type="button"
          size="lg"
          variant={invitation.response === "declined" ? "danger" : "neutral"}
          appearance="outline"
          aria-pressed={invitation.response === "declined"}
          disabled={!onRsvp || pending}
          loading={invitation.pendingResponse === "declined"}
          onClick={() => onRsvp?.("declined")}
        >
          {t("mail.reader.decline")}
        </Button>
      </div>
      <span className="sr-only" role="status">
        {invitation.response ? t(`mail.reader.${invitation.response}`) : ""}
      </span>
    </section>
  );
}

interface MessageProps extends Pick<
  MailReaderProps,
  "onRespond" | "onOpenAttachment" | "onOpenCalendar" | "onRsvp"
> {
  message: MailReaderMessage;
  disclosure?: ReactNode; // Reveals the hidden messages after this article.
}

const RESPONSE_MODES: readonly MailReaderResponseMode[] = ["reply", "replyAll", "forward"];

function renderBodyParagraphs(text: string, links: readonly MailMessageLink[] = []) {
  let offset = 0;
  let linkIndex = 0;
  return text.split(/(\r?\n\r?\n)/).map((part, index) => {
    const paragraphStart = offset;
    offset += part.length;
    if (index % 2 !== 0) return null;

    const children: ReactNode[] = [];
    let cursor = paragraphStart;
    let link = links[linkIndex];
    while (link != null && link.start < offset) {
      const start = Math.max(cursor, link.start);
      const end = Math.min(link.end, offset);
      if (start < end) {
        children.push(
          text.slice(cursor, start),
          <a
            key={link.start}
            className="text-accent underline underline-offset-2"
            href={link.href}
            rel="noopener noreferrer"
            target="_blank"
          >
            {text.slice(start, end)}
          </a>,
        );
        cursor = end;
      }
      if (link.end > offset) break;
      linkIndex += 1;
      link = links[linkIndex];
    }
    return (
      <p key={paragraphStart}>
        {children}
        {text.slice(cursor, offset)}
      </p>
    );
  });
}

const NO_INLINE_IMAGES: readonly string[] = [];

function useReaderBody(
  bodyHtml: string | undefined,
  loadInlineImage: MailReaderMessage["loadInlineImage"],
  fallbackLabel: string,
) {
  const [plainText, setPlainText] = useState(false);
  const [unavailableHtml, setUnavailableHtml] = useState<string>();
  const [externalImagesFor, setExternalImagesFor] = useState<string>();
  const allowExternalImages = bodyHtml != null && externalImagesFor === bodyHtml;
  const includeInlineImages = loadInlineImage != null;
  const prepared = useMemo(
    () => prepareMailReaderHtml(bodyHtml ?? "", { fallbackLabel, includeInlineImages }),
    [bodyHtml, fallbackLabel, includeInlineImages],
  );
  const formatted = prepared && "document" in prepared ? prepared : undefined;
  const hasHtml = formatted != null && unavailableHtml !== bodyHtml;
  const showHtml = hasHtml && !plainText;
  const mailDocument = useMemo(
    () =>
      allowExternalImages && formatted?.documentWithExternalImages
        ? formatted.documentWithExternalImages()
        : formatted?.document,
    [formatted, allowExternalImages],
  );
  const inlineImageUrls = useMailReaderInlineImages(
    formatted?.inlineImageIds ?? NO_INLINE_IMAGES,
    loadInlineImage,
    showHtml,
  );
  const visibleHtml =
    showHtml && formatted != null && mailDocument != null
      ? { document: mailDocument, images: formatted.images }
      : undefined;
  const plainTextFallback = formatted?.images.length ? "mail.reader.noPlainText" : undefined;
  return {
    visibleHtml,
    imageFallback:
      prepared && "imagesOnly" in prepared ? "mail.reader.imagesOnly" : plainTextFallback,
    hasHtml,
    showHtml,
    canToggleExternalImages: showHtml && formatted?.documentWithExternalImages != null,
    inlineImageUrls,
    allowExternalImages,
    togglePlainText: () => setPlainText((current) => !current),
    toggleExternalImages: () => setExternalImagesFor(allowExternalImages ? undefined : bodyHtml),
    markHtmlUnavailable: () => setUnavailableHtml(bodyHtml),
  };
}

// Keeps author metadata, body, attachments, and response controls together.
function ReaderMessage({
  message,
  disclosure,
  onRespond,
  onOpenAttachment,
  onOpenCalendar,
  onRsvp,
}: Readonly<MessageProps>) {
  const { t, locale } = useTranslation();
  const authorId = useId();
  const bodyRef = useRef<HTMLDivElement>(null);
  const htmlFrameRef = useRef<HTMLIFrameElement>(null);
  const { sender, recipients, invitation, attachments, sentAt, createdAt, bodyHtml } = message;
  const {
    visibleHtml,
    imageFallback,
    hasHtml,
    showHtml,
    canToggleExternalImages,
    inlineImageUrls,
    allowExternalImages,
    togglePlainText,
    toggleExternalImages,
    markHtmlUnavailable,
  } = useReaderBody(bodyHtml, message.loadInlineImage, t("mail.reader.imagePlaceholder"));
  const senderName = sender.name || sender.email;
  const timestamp = sentAt ?? createdAt;
  const date = formatDateJoined(timestamp);
  const hasDate = date && timestamp != null && Number.isFinite(Date.parse(timestamp));
  const recipientNames = new Intl.ListFormat(locale).format(
    recipients.map((recipient) => recipient.name || recipient.email),
  );
  const canReplyAll = message.canReplyAll ?? recipients.length > 1;

  function selectedQuote(): string {
    const body = showHtml ? htmlFrameRef.current?.contentDocument?.body : bodyRef.current;
    const selection = body?.ownerDocument.getSelection();
    return body != null &&
      selection != null &&
      body.contains(selection.anchorNode) &&
      body.contains(selection.focusNode)
      ? selection.toString().trim()
      : "";
  }

  function respond(mode: MailReaderResponseMode) {
    const quote = selectedQuote();
    if (quote) onRespond?.(mode, message, quote);
    else onRespond?.(mode, message);
  }

  let content: ReactNode = null;
  if (visibleHtml != null) {
    content = (
      <MailReaderHtml
        document={visibleHtml.document}
        images={visibleHtml.images}
        inlineImageUrls={inlineImageUrls}
        allowExternalImages={allowExternalImages}
        title={t("mail.reader.htmlBody")}
        frameRef={htmlFrameRef}
        onUnavailable={markHtmlUnavailable}
      />
    );
  } else if (message.body) {
    content = (
      <div ref={bodyRef} className="mail-reader-message__body">
        {renderBodyParagraphs(message.body, message.bodyLinks)}
      </div>
    );
  } else if (imageFallback) {
    content = <p className="mail-reader-message__body">{t(imageFallback)}</p>;
  }

  return (
    <article className="mail-reader-message" aria-labelledby={authorId}>
      <div className="mail-reader-message__author">
        <span className="mail-reader-message__avatar" aria-hidden="true">
          <Avatar size="sm" src={sender.avatarUrl}>
            {Array.from(senderName)[0]?.toLocaleUpperCase(locale)}
          </Avatar>
        </span>
        <span className="mail-reader-message__name" id={authorId}>
          {senderName}
        </span>
        <div className="mail-reader-message__addresses">
          {sender.email && sender.email !== senderName ? <span>{sender.email}</span> : null}
          {recipientNames ? (
            <span title={recipients.map((recipient) => recipient.email).join(", ")}>
              {t("mail.reader.recipients", { names: recipientNames })}
            </span>
          ) : null}
        </div>
        {hasDate ? (
          <time className="mail-reader-message__date" dateTime={timestamp}>
            {sentAt == null ? t("mail.reader.recordedAt", { date }) : date}
          </time>
        ) : null}
      </div>
      <div className="mail-reader-message__content">
        {invitation ? (
          <InvitationCard
            invitation={invitation}
            onOpenCalendar={onOpenCalendar && (() => onOpenCalendar(invitation, message))}
            onRsvp={onRsvp && ((response) => onRsvp(response, invitation, message))}
          />
        ) : null}
        {hasHtml ? (
          <div className="mail-reader-message__body-actions">
            <Button
              type="button"
              size="sm"
              variant="neutral"
              appearance="outline"
              onClick={togglePlainText}
            >
              {t(showHtml ? "mail.reader.plainText" : "mail.reader.showHtml")}
            </Button>
            {canToggleExternalImages ? (
              <Button
                type="button"
                size="sm"
                variant="neutral"
                appearance="outline"
                onClick={toggleExternalImages}
              >
                {t(allowExternalImages ? "mail.reader.hideImages" : "mail.reader.showImages")}
              </Button>
            ) : null}
          </div>
        ) : null}
        {content}
        {attachments?.length ? (
          <details className="mail-reader-message__attachments">
            <summary className="mail-reader-message__attachments-trigger">
              <Icon name="attach" size={18} aria-hidden="true" />
              {t("mail.reader.attachments", { count: attachments.length })}
            </summary>
            <AttachmentCardList
              ariaLabel={t("mail.reader.attachments", {
                count: attachments.length,
              })}
              className="mail-reader-message__files"
            >
              {attachments.map((attachment) =>
                attachment.unavailable ? (
                  <AttachmentCard
                    key={attachment.id}
                    status="error"
                    fileName={attachment.fileName}
                    errorMessage={t("mail.reader.attachmentUnavailable")}
                  />
                ) : (
                  <AttachmentCard
                    key={attachment.id}
                    status="file"
                    fileName={attachment.fileName}
                    contentType={attachment.contentType}
                    sizeBytes={attachment.sizeBytes}
                    onOpen={onOpenAttachment && (() => onOpenAttachment(attachment, message))}
                  />
                ),
              )}
            </AttachmentCardList>
          </details>
        ) : null}
      </div>
      <div className="mail-reader-message__footer">
        {disclosure}
        <div className="mail-reader-message__responses">
          {RESPONSE_MODES.filter((mode) => mode !== "replyAll" || canReplyAll).map((mode) => {
            const label = t(`mail.reader.${mode}`);
            return (
              <Button
                key={mode}
                type="button"
                size="lg"
                variant="neutral"
                className="mail-reader-message__respond"
                aria-label={label}
                title={label}
                disabled={!onRespond}
                onClick={() => respond(mode)}
              >
                <span className="grid size-7 shrink-0 place-items-center">
                  <Icon name={mode === "forward" ? "forward" : "reply"} size={22} />
                </span>
                {label}
              </Button>
            );
          })}
        </div>
      </div>
    </article>
  );
}

// Composes the reader and resets disclosure when navigating to a different thread.
export function MailReader(props: Readonly<MailReaderProps>) {
  return <ReaderThread key={props.thread.id} {...props} />;
}

// Renders the focusable thread disclosure.
function ReaderThread({
  thread,
  actions,
  className = "",
  ...messageActions
}: Readonly<MailReaderProps>) {
  const { t } = useTranslation();
  const subjectId = useId();
  const hiddenMessagesId = useId();
  const [expanded, setExpanded] = useState(false);
  const messageCount = thread.messages.length;
  const hiddenCount = Math.min(
    Math.max(0, Math.trunc(thread.collapsedMessageCount ?? 0) || 0),
    Math.max(0, messageCount - 2),
  );
  const firstMessage = thread.messages[0];
  const remainingMessages = thread.messages.slice(1 + hiddenCount);
  const disclosureLabel = t(expanded ? "mail.reader.hideMessages" : "mail.reader.showMessages", {
    count: hiddenCount,
  });

  return (
    <section className={`mail-reader ${className}`.trim()} aria-labelledby={subjectId}>
      {actions ? <div className="mail-reader__actions">{actions}</div> : null}
      <ScrollArea className="mail-reader__scroll" tabIndex={0} aria-labelledby={subjectId}>
        <div className="mail-reader__subject-row">
          <h2 id={subjectId} className="mail-reader__subject">
            {thread.subject}
          </h2>
        </div>
        {firstMessage ? (
          <>
            <ReaderMessage
              key={firstMessage.id}
              message={firstMessage}
              disclosure={
                hiddenCount > 0 ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="neutral"
                    className="mail-reader__disclosure"
                    aria-controls={hiddenMessagesId}
                    aria-expanded={expanded}
                    aria-label={disclosureLabel}
                    title={disclosureLabel}
                    onClick={() => setExpanded((value) => !value)}
                  >
                    {hiddenCount}
                    <Icon
                      name={expanded ? "chevron-up" : "chevron-down"}
                      size={16}
                      aria-hidden="true"
                    />
                  </Button>
                ) : undefined
              }
              {...messageActions}
            />
            {hiddenCount > 0 ? (
              <div id={hiddenMessagesId} hidden={!expanded}>
                {expanded
                  ? thread.messages
                      .slice(1, 1 + hiddenCount)
                      .map((message) => (
                        <ReaderMessage key={message.id} message={message} {...messageActions} />
                      ))
                  : null}
              </div>
            ) : null}
            {remainingMessages.map((message) => (
              <ReaderMessage key={message.id} message={message} {...messageActions} />
            ))}
          </>
        ) : (
          <p className="mail-reader__empty">{t("mail.reader.empty")}</p>
        )}
      </ScrollArea>
    </section>
  );
}
