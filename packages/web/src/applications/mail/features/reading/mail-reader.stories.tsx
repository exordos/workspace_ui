import { useState } from "react";
import { fn } from "storybook/test";
import { useTranslation } from "~/i18n/i18n";
import { MailActions } from "../actions/mail-actions.ui";
import { MailReader } from "./mail-reader.ui";
import type { MailReaderMessage, MailReaderRsvp, MailReaderThread } from "./mail-reader.types";
import type { Meta, StoryObj } from "@storybook/react-vite";

const openCalendar = fn();
const openAttachment = fn();
const goBack = fn();
const respond = fn();
const messageAction = fn();

// Keeps the RSVP selection local to the preview and records the other UI intents.
function ReaderExample() {
  const { locale } = useTranslation();
  const [response, setResponse] = useState<MailReaderRsvp>();
  const russian = locale === "ru";
  const subject = russian ? "Дизайн-ревью Workspace" : "Workspace design review";
  const first: MailReaderMessage = {
    id: "review-1",
    sender: { name: russian ? "Анна Белова" : "Anna Bell", email: "anna@example.test" },
    recipients: [{ name: russian ? "Миша Орлов" : "Miles Owens", email: "miles@example.test" }],
    sentAt: "2026-08-13T10:24:00Z",
    body: russian
      ? "Миша, привет!\n\nСобрала повестку на завтрашнее дизайн-ревью. Посмотрим календарь и почту, обсудим основные сценарии и мобильную версию.\n\nПовестка во вложении. До встречи!"
      : "Hi Miles!\n\nI put together the agenda for tomorrow’s design review. We’ll look at the calendar and mail, then discuss the main scenarios and the mobile version.\n\nThe agenda is attached. See you tomorrow!",
    canReplyAll: true,
    invitation: {
      id: "review-invitation",
      title: subject,
      dateLabel: russian
        ? "Вторник, 13 октября · 11:00–12:30 · Москва"
        : "Tuesday, October 13 · 11:00–12:30 · Moscow",
      location: russian ? "Переговорная «Орбита»" : "Orbit meeting room",
      response,
    },
  };
  const next: MailReaderMessage = {
    ...first,
    id: "review-2",
    invitation: undefined,
  };
  const thread: MailReaderThread = {
    id: "review",
    subject,
    messages: [
      first,
      {
        ...next,
        id: "agenda",
        body: russian ? "Прикладываю повестку встречи." : "Here is the meeting agenda.",
        attachments: [
          {
            id: "agenda-pdf",
            fileName: "agenda.pdf",
            sizeBytes: 20480,
            contentType: "application/pdf",
          },
        ],
      },
      ...["review-3", "review-4", "review-5"].map((id) => ({ ...next, id })),
      next,
      { ...next, id: "review-6", canReplyAll: false },
    ],
    collapsedMessageCount: 4,
  };

  return (
    <div className="flex h-dvh min-h-0">
      <MailReader
        thread={thread}
        actions={<MailActions onBack={goBack} onAction={messageAction} />}
        onRespond={respond}
        onOpenCalendar={openCalendar}
        onOpenAttachment={openAttachment}
        onRsvp={setResponse}
      />
    </div>
  );
}

const meta: Meta<typeof ReaderExample> = {
  title: "Mail/Reader",
  component: ReaderExample,
  parameters: { layout: "fullscreen" },
};

export default meta;
type Story = StoryObj<typeof meta>;

export const DesktopThread: Story = {
  globals: { locale: "ru", mode: "dark", palette: "orange-warm" },
  render: () => <ReaderExample />,
};

function NewsletterExample() {
  const { locale } = useTranslation();
  const russian = locale === "ru";
  const subject = russian ? "Новости команды за неделю" : "Weekly team update";
  const introduction = russian
    ? "Коротко о том, что изменилось."
    : "A quick recap of what changed.";
  const highlight = russian ? "Новый экран почты" : "New mail screen";
  const secondHighlight = russian ? "Календарь команды" : "Team calendar";
  const description = russian ? "Обновили недельный вид." : "The weekly view has been updated.";
  const previewAlt = russian ? "Предпросмотр календаря" : "Calendar preview";
  const linkLabel = russian ? "Подробности" : "Read the details";
  const letter: MailReaderMessage = {
    id: "newsletter",
    sender: { name: "Workspace", email: "news@example.test" },
    recipients: [{ name: russian ? "Миша Орлов" : "Miles Owens", email: "miles@example.test" }],
    body: `${subject}\n\n${introduction}\n\n${highlight} · ${linkLabel}\n${secondHighlight} · ${description}`,
    bodyHtml: `
      <style>
        .newsletter-heading { color: #172e4f; }
        .newsletter-table { width: 540px; border: 1px solid #ccc; background-color: #edf4ff; }
        .newsletter-column { width: 50%; vertical-align: top; }
        @media (max-width: 460px) {
          .newsletter-heading { font-size: 18px; }
          .newsletter-table { width: 100%; }
          .newsletter-column { display: block; box-sizing: border-box; width: 100%; }
        }
      </style>
      <h2 class="newsletter-heading">${subject}</h2><p>${introduction}</p>
      <table class="newsletter-table" cellpadding="10">
        <tr>
          <td class="newsletter-column">
            <strong>${highlight}</strong><br>
            <a href="https://example.test/team-update">${linkLabel}</a>
          </td>
          <td class="newsletter-column">
            <strong>${secondHighlight}</strong><br>${description}<br>
            <img src="https://newsletter-assets.example.test/calendar.png" width="180" height="100" alt="${previewAlt}">
          </td>
        </tr>
      </table>
    `,
  };
  return (
    <div className="flex h-dvh min-h-0">
      <MailReader
        thread={{ id: letter.id, subject, messages: [letter] }}
        actions={<MailActions onBack={goBack} onAction={messageAction} />}
        onRespond={respond}
      />
    </div>
  );
}

export const FormattedNewsletter: Story = {
  globals: { locale: "ru", mode: "dark", palette: "orange-warm" },
  render: () => <NewsletterExample />,
};
