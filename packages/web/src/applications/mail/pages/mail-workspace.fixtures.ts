import type { MailComposeAttachment, MailComposeRecipient } from "../features/compose";
import type { MailListItem } from "../features/mailbox/mail-list.ui";
import type { MailSidebarAccount, MailSidebarFolder } from "../features/mailbox/mail-sidebar.ui";
import type { MailReaderMessage, MailReaderThread } from "../features/reading/mail-reader.ui";

export const previewNow = new Date(2026, 7, 25, 12);
export const previewFirstMessageId = "review-1";
export const previewInitialAccount = "design-team";

const previewGroupDays = [25, 24, 23];

const baseFolders: readonly MailSidebarFolder[] = [
  { id: "inbox", kind: "inbox" },
  { id: "starred", kind: "starred" },
  { id: "sent", kind: "sent" },
  { id: "drafts", kind: "drafts" },
  { id: "archive", kind: "archive" },
  { id: "spam", kind: "spam" },
  { id: "trash", kind: "trash" },
];

export const previewAccounts: readonly MailSidebarAccount[] = [
  {
    id: previewInitialAccount,
    address: "design.team@example.test",
    avatarTone: "purple",
    folders: baseFolders,
    defaultExpanded: true,
  },
  {
    id: "design",
    address: "design@example.test",
    avatarTone: "blue",
    folders: baseFolders,
    defaultExpanded: true,
  },
  {
    id: "notes",
    address: "notes@example.test",
    avatarTone: "orange",
    folders: baseFolders,
    defaultExpanded: false,
  },
  {
    id: "lab",
    address: "lab@example.test",
    avatarTone: "green",
    folders: baseFolders,
    defaultExpanded: false,
  },
];

export const previewAttachments: readonly MailComposeAttachment[] = [
  { id: "agenda", name: "agenda.pdf", size: 1468006, type: "application/pdf" },
  { id: "notes", name: "notes.pdf", size: 1468006, type: "application/pdf" },
];

// Each preview mail supplies both list presentation and the thread it opens.
export interface PreviewMessage extends MailListItem {
  accountId: string;
  folderId: string;
  thread: MailReaderThread;
}

// Localized synthetic contacts remain independent of the signed-in user.
export function previewContacts(russian: boolean): readonly MailComposeRecipient[] {
  return [
    {
      name: russian ? "Анна Белова" : "Anna Bell",
      email: "anna@example.test",
      avatarColor: "blue",
    },
    {
      name: russian ? "Миша Орлов" : "Miles Owens",
      email: "miles@example.test",
      avatarColor: "purple",
    },
    {
      name: russian ? "Саша Корнеева" : "Sasha Kern",
      email: "sasha@example.test",
      avatarColor: "green",
    },
  ];
}

// Use fixture dates relative to the fixed preview clock so the visible groups stay stable.
export function previewMessages(russian: boolean): readonly PreviewMessage[] {
  const subject = russian ? "Дизайн-ревью Workspace" : "Workspace design review";
  const contacts = previewContacts(russian).map((contact) => ({
    ...contact,
    name: contact.name ?? contact.email,
  }));
  const workspaceSender = contacts[0] ?? { email: "anna@example.test", name: "Anna Bell" };
  const body = russian
    ? "Миша, привет!\n\nСобрала повестку на завтрашнее дизайн-ревью. Посмотрим календарь и почту, обсудим основные сценарии и мобильную версию.\n\nПовестка во вложении. До встречи!"
    : "Hi Miles!\n\nI put together the agenda for tomorrow’s design review. We’ll look at the calendar and mail, then discuss the main scenarios and the mobile version.\n\nThe agenda is attached. See you tomorrow!";
  const preview = russian
    ? "Миша, привет! Собрала повестку на завтрашнее дизайн-ревью"
    : "Hi Miles! I put together the agenda for tomorrow’s design review";

  return Array.from({ length: 15 }, (_, index) => {
    const id = `review-${index + 1}`;
    const sender = index % 3 === 0 ? workspaceSender : (contacts[2] ?? workspaceSender);
    const day = previewGroupDays[Math.floor(index / 4)] ?? 23;
    const sentAt = new Date(2026, 7, day, 10, 24);
    const first: MailReaderMessage = {
      id: `${id}-first`,
      sender,
      recipients: [{ name: russian ? "Миша Орлов" : "Miles Owens", email: "miles@example.test" }],
      body,
      sentAt: new Date(2026, 7, 13, 10, 24).toISOString(),
      canReplyAll: index === 0,
      invitation:
        index === 0
          ? {
              id: "design-review",
              title: subject,
              dateLabel: russian
                ? "Вторник, 13 октября · 11:00–12:30 · Москва"
                : "Tuesday, October 13 · 11:00–12:30 · Moscow",
              location: russian ? "Переговорная «Орбита»" : "Orbit meeting room",
            }
          : undefined,
    };
    const messages =
      index === 0
        ? [
            first,
            ...["hidden-1", "hidden-2", "hidden-3", "hidden-4", "reply-1", "reply-2"].map(
              (messageId, messageIndex) => ({
                ...first,
                id: `${id}-${messageId}`,
                invitation: undefined,
                canReplyAll: messageId !== "reply-2",
                attachments:
                  messageIndex === 0
                    ? [
                        {
                          id: "agenda",
                          fileName: "agenda.pdf",
                          sizeBytes: 1468006,
                          contentType: "application/pdf",
                        },
                      ]
                    : undefined,
              }),
            ),
          ]
        : [first];
    const remainingFolder = index < 13 ? "inbox" : "trash";
    const folderId = index < 10 ? "archive" : remainingFolder;
    const accountId = index === 12 || index === 14 ? "design" : previewInitialAccount;

    return {
      id,
      accountId,
      folderId,
      senderName: sender.name,
      senderAddress: sender.email,
      subject,
      preview,
      sentAt,
      unread: [0, 6, 7, 9, 10, 11, 12].includes(index),
      starred: index === 4 || index === 10,
      hasAttachments: index === 0,
      threadCount: [7, 1, 1, 15, 1, 3, 6][index] ?? 1,
      thread: { id, subject, messages, collapsedMessageCount: index === 0 ? 4 : undefined },
    };
  });
}
