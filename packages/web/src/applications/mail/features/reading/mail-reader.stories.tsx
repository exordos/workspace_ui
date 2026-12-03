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
        actions={<MailActions onAction={messageAction} />}
        onBack={goBack}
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
