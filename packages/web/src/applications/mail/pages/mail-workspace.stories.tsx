import { useMemo, useRef, useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { getLocale, t, useTranslation } from "~/i18n/i18n";
import { AppDialog } from "~/shared/ui/app-dialog";
import { Avatar } from "~/shared/ui/avatar";
import { Badge } from "~/shared/ui/badge";
import { Button } from "~/shared/ui/button";
import { Icon } from "~/shared/ui/icon";
import { MailActions } from "../features/actions/mail-actions.ui";
import { MailOutbox } from "../features/compose";
import { useLoadedMailListSearch } from "../features/mailbox/mail-list-search.hook";
import { needsMailOutboxAttention } from "../model/messages/mail-outgoing.model";
import {
  previewAccounts,
  previewAttachments,
  previewContacts,
  previewFirstMessageId,
  previewInitialAccount,
  previewMessages,
  previewNow,
} from "./mail-workspace.fixtures";
import { MailWorkspace } from "./mail-workspace.ui";
import type { PreviewMessage } from "./mail-workspace.fixtures";
import type { MailActionId } from "../features/actions/mail-actions.ui";
import type { MailComposeDraft, MailComposeMode } from "../features/compose";
import type { MailSidebarFolder } from "../features/mailbox/mail-sidebar.ui";
import type {
  MailReaderInvitation,
  MailReaderMessage,
  MailReaderRsvp,
} from "../features/reading/mail-reader.ui";
import type { MailOutboxItem } from "../model/messages/mail-outgoing.model";
import type { Meta, StoryObj } from "@storybook/react-vite";

type InitialState = "inbox" | "selected" | "reader" | "compose";

interface PreviewComposeState {
  id: number;
  open: boolean;
  minimized: boolean;
  mode: MailComposeMode;
  initialDraft?: Partial<MailComposeDraft>;
}

type PreviewChange = Partial<Pick<PreviewMessage, "folderId" | "unread" | "starred">>;

// Passive application chrome for comparison with the desktop Figma frames.
function PreviewFrameHeader() {
  const { t, locale } = useTranslation();
  return (
    <header
      className="relative h-[121px] shrink-0 rounded-b-xl bg-bg-elevated pt-1 text-center"
      aria-hidden="true"
    >
      <div className="absolute left-[15px] top-[12px] flex gap-2">
        <span className="size-[19px] rounded-full bg-indicator-red" />
        <span className="size-[19px] rounded-full bg-indicator-yellow" />
        <span className="size-[19px] rounded-full bg-indicator-green" />
      </div>
      <span className="text-lg font-semibold text-text-primary">{t("nav.mail")}</span>
      <div className="absolute inset-x-[15px] top-[49px] flex h-16 items-center justify-between">
        <div className="flex items-center gap-4">
          {previewAccounts.map(({ id, address }, index) => (
            <span key={id} className="relative hidden sm:inline-flex">
              <Avatar
                size="md"
                className={index === 1 ? "rounded-lg! border-accent!" : "rounded-lg!"}
              >
                {address[0]?.toLocaleUpperCase(locale)}
              </Avatar>
              {index < 2 ? (
                <Badge count={index === 0 ? 1 : 23} size="sm" className="absolute -right-2 top-0" />
              ) : null}
            </span>
          ))}
          <Icon name="add" size={40} className="text-icon-base" />
        </div>
        <div className="absolute left-1/2 flex -translate-x-1/2 items-center gap-4 md:gap-5">
          <Icon name="chatBubble" size={40} className="text-icon-base" />
          <Icon name="calendar" size={40} className="text-icon-base" />
          <span className="grid size-16 place-items-center rounded-xl bg-card-bg">
            <Icon name="mail_activity" size={40} />
          </span>
        </div>
        <div className="hidden items-center gap-2 text-left sm:flex">
          <Avatar size="md">{locale === "ru" ? "СК" : "SK"}</Avatar>
          <span>
            <span className="block text-sm">
              {locale === "ru" ? "Саша Корнеева" : "Sasha Kern"}
            </span>
            <span className="block text-sm text-text-secondary">{t("roles.admin")}</span>
          </span>
          <Icon name="chevron-down" size={20} className="text-icon-base" />
        </div>
      </div>
    </header>
  );
}

// Builds the draft fields for their UI demonstration without sending mail.
function responseDraft(
  mode: Exclude<MailComposeMode, "new">,
  message: MailReaderMessage,
  subject: string,
  senderId: string,
): Partial<MailComposeDraft> {
  const ownAddress = previewAccounts.find(({ id }) => id === senderId)?.address;
  const recipients =
    mode === "replyAll" ? [message.sender, ...message.recipients] : [message.sender];
  const to =
    mode === "forward"
      ? []
      : [...new Map(recipients.map((entry) => [entry.email, entry])).values()].filter(
          ({ email }) => email !== ownAddress,
        );
  const prefix = mode === "forward" ? "Fwd:" : "Re:";
  const text = message.body
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

  return {
    to,
    senderId,
    subject: subject.startsWith(prefix) ? subject : `${prefix} ${subject}`,
    bodyHtml: mode === "forward" ? `<blockquote>${text.replaceAll("\n", "<br>")}</blockquote>` : "",
    attachments:
      mode === "forward"
        ? message.attachments?.map((file) => ({
            id: file.id,
            name: file.fileName,
            size: file.sizeBytes,
            type: file.contentType,
          }))
        : undefined,
  };
}

// This Storybook host applies actions to synthetic state and shows the result of each intent.
function MailPreview({ initialState = "inbox" }: Readonly<{ initialState?: InitialState }>) {
  const { t, locale } = useTranslation();
  const russian = locale === "ru";
  const baseMessages = useMemo(() => previewMessages(russian), [russian]);
  const contacts = useMemo(() => previewContacts(russian), [russian]);
  const [folder, setFolder] = useState({ accountId: previewInitialAccount, id: "archive" });
  const [selection, setSelection] = useState<ReadonlySet<string>>(
    () => new Set(initialState === "selected" ? [previewFirstMessageId] : []),
  );
  const [readerId, setReaderId] = useState(() =>
    initialState === "reader" || initialState === "compose" ? previewFirstMessageId : undefined,
  );
  const [compose, setCompose] = useState<PreviewComposeState | undefined>(() =>
    initialState === "compose"
      ? {
          id: 0,
          open: true,
          minimized: false,
          mode: "new",
          initialDraft: {
            to: contacts,
            senderId: previewInitialAccount,
            attachments: previewAttachments,
          },
        }
      : undefined,
  );
  const [changes, setChanges] = useState<Record<string, PreviewChange>>({});
  const [customFolders, setCustomFolders] = useState<Record<string, readonly MailSidebarFolder[]>>(
    {},
  );
  const [responses, setResponses] = useState<Record<string, MailReaderRsvp>>({});
  const [announcement, setAnnouncement] = useState("");
  const [calendar, setCalendar] = useState<MailReaderInvitation>();
  const [reactionOpen, setReactionOpen] = useState(false);
  const previewDialogTrigger = useRef<HTMLElement | null>(null);
  const draftSequence = useRef(1);
  const folderSequence = useRef(1);
  const messages = useMemo(
    () => baseMessages.map((mail) => ({ ...mail, ...changes[mail.id] })),
    [baseMessages, changes],
  );
  const visibleMessages = useMemo(
    () =>
      messages.filter(
        (mail) =>
          mail.accountId === folder.accountId &&
          (folder.id === "starred"
            ? mail.starred && mail.folderId !== "trash"
            : mail.folderId === folder.id),
      ),
    [folder, messages],
  );
  const opened = messages.find(({ id }) => id === readerId);
  const activeFolderName =
    customFolders[folder.accountId]?.find(({ id }) => id === folder.id)?.name ??
    t(`mail.sidebar.folders.${folder.id}`);
  const accounts = previewAccounts.map((account) => {
    const accountMail = messages.filter(({ accountId }) => accountId === account.id);
    return {
      ...account,
      count: accountMail.filter((mail) => mail.unread && mail.folderId !== "trash").length,
      folders: [...account.folders, ...(customFolders[account.id] ?? [])].map((item) => ({
        ...item,
        count:
          item.kind === "starred"
            ? accountMail.filter((mail) => mail.starred && mail.folderId !== "trash").length
            : accountMail.filter((mail) => mail.folderId === item.id && mail.unread).length,
      })),
    };
  });

  // Apply a UI action only to messages currently represented by the preview.
  const update = (
    items: readonly PreviewMessage[],
    change: (mail: PreviewMessage) => PreviewChange,
  ) => {
    setChanges((previous) => ({
      ...previous,
      ...Object.fromEntries(
        items.map((mail) => [mail.id, { ...previous[mail.id], ...change(mail) }]),
      ),
    }));
  };

  const startCompose = (mode: MailComposeMode, initialDraft?: Partial<MailComposeDraft>) => {
    if (compose && mode !== "new") {
      setAnnouncement(t("mail.preview.finishDraftFirst"));
      return;
    }
    setAnnouncement("");
    if (compose) {
      // Keep the existing editor mounted so its local body, recipients and files survive.
      setCompose({ ...compose, open: true, minimized: false });
      return;
    }
    const id = draftSequence.current++;
    setCompose({
      id,
      mode,
      open: true,
      minimized: false,
      initialDraft: { senderId: folder.accountId, ...initialDraft },
    });
  };

  const rememberPreviewDialogTrigger = () => {
    const trigger = document.activeElement;
    previewDialogTrigger.current = trigger instanceof HTMLElement ? trigger : null;
  };

  const restorePreviewDialogFocus = (event: Event) => {
    const trigger = previewDialogTrigger.current;
    previewDialogTrigger.current = null;
    if (trigger?.isConnected) {
      event.preventDefault();
      trigger.focus({ preventScroll: true });
    }
  };

  const actionFor = (action: MailActionId, ids: readonly string[]) => {
    const targets = messages.filter(({ id }) => ids.includes(id));
    const first = targets[0];
    if (!first) return;
    if (action === "reply" || action === "forward") {
      if (ids.length !== 1) return;
      const message = first.thread.messages[0];
      if (message)
        startCompose(action, responseDraft(action, message, first.subject, first.accountId));
      return;
    }
    if (action === "react") {
      rememberPreviewDialogTrigger();
      setReactionOpen(true);
      return;
    }
    if (action === "toggleRead") update(targets, (mail) => ({ unread: !mail.unread }));
    if (action === "toggleStar") update(targets, (mail) => ({ starred: !mail.starred }));
    if (action === "archive") update(targets, () => ({ folderId: "archive" }));
    if (action === "reportSpam") update(targets, () => ({ folderId: "spam" }));
    if (action === "delete") update(targets, () => ({ folderId: "trash", unread: false }));
    if (action === "archive" || action === "reportSpam" || action === "delete") {
      setSelection(new Set());
      if (readerId != null && ids.includes(readerId)) setReaderId(undefined);
    }
    setAnnouncement(
      t("mail.preview.action", { name: t(`mail.actions.${action}`), count: targets.length }),
    );
  };

  const list = useLoadedMailListSearch(
    visibleMessages,
    JSON.stringify([folder.accountId, folder.id]),
  );
  const announcementPosition = compose?.open && compose.minimized ? "bottom-16" : "bottom-3";
  return (
    <div className="relative flex h-dvh min-h-0 flex-col overflow-hidden bg-bg">
      <PreviewFrameHeader />
      <MailWorkspace
        sidebar={{
          accounts,
          activeAccountId: folder.accountId,
          activeFolderId: folder.id,
          onSelectFolder: (accountId, id) => {
            setFolder({ accountId, id });
            setReaderId(undefined);
            setSelection(new Set());
            setAnnouncement("");
          },
          onCompose: () => startCompose("new"),
          onCreateFolder: (accountId, name) => {
            const id = `custom-${folderSequence.current++}`;
            setCustomFolders((previous) => ({
              ...previous,
              [accountId]: [...(previous[accountId] ?? []), { id, kind: "custom", name }],
            }));
          },
        }}
        list={{
          title: activeFolderName,
          ...list,
          selectedIds: selection,
          onSelectionChange: setSelection,
          onOpenMessage: (id) => {
            const entry = messages.find((mail) => mail.id === id);
            if (entry?.unread) update([entry], () => ({ unread: false }));
            setReaderId(id);
          },
          onAction: actionFor,
          now: previewNow,
        }}
        reader={
          opened
            ? {
                thread: {
                  ...opened.thread,
                  messages: opened.thread.messages.map((message) =>
                    message.invitation
                      ? {
                          ...message,
                          invitation: {
                            ...message.invitation,
                            response: responses[message.invitation.id],
                          },
                        }
                      : message,
                  ),
                },
                actions: (
                  <MailActions
                    hasUnread={opened.unread}
                    onAction={(action) => actionFor(action, [opened.id])}
                  />
                ),
                onRespond: (mode, message) =>
                  startCompose(
                    mode,
                    responseDraft(mode, message, opened.subject, opened.accountId),
                  ),
                onOpenAttachment: (file) =>
                  setAnnouncement(t("mail.preview.attachment", { name: file.fileName })),
                onOpenCalendar: (event) => {
                  rememberPreviewDialogTrigger();
                  setCalendar(event);
                },
                onRsvp: (response, event) =>
                  setResponses((previous) => ({ ...previous, [event.id]: response })),
              }
            : undefined
        }
        compose={
          compose
            ? {
                draftKey: compose.id,
                mode: compose.mode,
                open: compose.open,
                minimized: compose.minimized,
                initialDraft: compose.initialDraft,
                recipientSuggestions: contacts,
                senders: accounts.map(({ id, address }) => ({ id, email: address })),
                onOpenChange: (open) => setCompose((previous) => previous && { ...previous, open }),
                onMinimizedChange: (minimized) =>
                  setCompose((previous) => previous && { ...previous, minimized }),
                onSend: () => {
                  setCompose(undefined);
                  setAnnouncement(t("mail.preview.sent"));
                },
                onSchedule: (_draft, scheduledAt) => {
                  setCompose(undefined);
                  setAnnouncement(
                    t("mail.preview.scheduled", {
                      time: new Intl.DateTimeFormat(locale, {
                        dateStyle: "medium",
                        timeStyle: "short",
                      }).format(scheduledAt),
                    }),
                  );
                },
                onDiscard: () => {
                  setCompose(undefined);
                  setAnnouncement(t("mail.preview.discarded"));
                },
              }
            : undefined
        }
      />
      <output
        className={
          announcement
            ? `absolute right-4 z-10 max-w-[calc(100%-2rem)] rounded-lg border border-border-subtle bg-bg-elevated px-4 py-2 text-sm text-text-primary shadow-lg ${announcementPosition}`
            : "sr-only"
        }
      >
        {announcement}
      </output>
      <AppDialog
        open={calendar != null}
        onOpenChange={(open) => {
          if (!open) setCalendar(undefined);
        }}
        onCloseAutoFocus={restorePreviewDialogFocus}
        title={t("mail.preview.calendar", { name: calendar?.title ?? "" })}
      >
        <p className="text-sm text-text-primary">{calendar?.dateLabel}</p>
        {calendar?.location ? (
          <p className="mt-1 text-sm text-text-secondary">{calendar.location}</p>
        ) : null}
      </AppDialog>
      <AppDialog
        open={reactionOpen}
        onOpenChange={setReactionOpen}
        onCloseAutoFocus={restorePreviewDialogFocus}
        title={t("mail.actions.react")}
      >
        <div className="flex gap-2">
          {["👍", "❤️", "🎉"].map((emoji) => (
            <Button
              key={emoji}
              type="button"
              variant="neutral"
              onClick={() => {
                setReactionOpen(false);
                setAnnouncement(`${emoji} ${t("mail.preview.reacted")}`);
              }}
            >
              {emoji}
            </Button>
          ))}
        </div>
      </AppDialog>
    </div>
  );
}

const meta = {
  title: "Mail/Workspace",
  component: MailPreview,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof MailPreview>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Inbox: Story = { args: { initialState: "inbox" } };
export const Selected: Story = { args: { initialState: "selected" } };
export const Reader: Story = { args: { initialState: "reader" } };
export const Compose: Story = { args: { initialState: "compose" } };

const previewOutboxReply = fn(async () => {});

function OutgoingDeliveryPreview() {
  const { t, locale } = useTranslation();
  const list = useLoadedMailListSearch([]);
  const [selectedAccount, setSelectedAccount] = useState(previewInitialAccount);
  const russian = locale === "ru";
  const attempts = [
    {
      serverUuid: "edba8a2c-f167-4d23-a346-34fbda27aa2d",
      mailboxUuid: previewInitialAccount,
      status: "failed",
      subject: russian ? "Материалы для встречи" : "Meeting materials",
    },
    {
      serverUuid: "bc9ee6aa-9908-4932-b864-dd08697a5840",
      mailboxUuid: "design",
      status: "retryable",
      subject: russian ? "Обновление макета" : "Design update",
    },
    {
      serverUuid: "54efc12c-215b-47bd-8909-1c3974154adb",
      mailboxUuid: previewInitialAccount,
      status: "queued",
      subject: russian ? "Отчёт за неделю" : "Weekly report",
    },
  ] satisfies readonly MailOutboxItem[];
  const selectedMailbox = previewAccounts.find(({ id }) => id === selectedAccount);

  return (
    <div className="relative flex h-dvh min-h-0 flex-col overflow-hidden bg-bg">
      <PreviewFrameHeader />
      <MailWorkspace
        sidebar={{
          accounts: previewAccounts.map((account) => {
            const mailboxAttempts = attempts.filter(
              ({ mailboxUuid }) => mailboxUuid === account.id,
            );
            if (mailboxAttempts.length === 0) return account;
            return {
              ...account,
              outbox: {
                selected: account.id === selectedAccount,
                attentionCount: mailboxAttempts.filter(needsMailOutboxAttention).length,
                onSelect: () => setSelectedAccount(account.id),
              },
            };
          }),
          activeAccountId: selectedAccount,
          onSelectFolder: () => {},
          onCompose: () => {},
        }}
        list={{
          title: t("mail.outbox.title"),
          ...list,
          selectedIds: new Set(),
          onSelectionChange: () => {},
          onOpenMessage: () => {},
        }}
        listState={
          <MailOutbox
            key={selectedAccount}
            attempts={attempts.filter(({ mailboxUuid }) => mailboxUuid === selectedAccount)}
            mailboxLabel={selectedMailbox?.address}
            onRetry={previewOutboxReply}
            onCopyFailed={previewOutboxReply}
          />
        }
      />
    </div>
  );
}

export const OutgoingDelivery: Story = { render: () => <OutgoingDeliveryPreview /> };

export const DraftRecovery: Story = {
  args: { initialState: "compose" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const page = within(canvasElement.ownerDocument.body);
    const composeTitle = t("mail.compose.newTitle");
    const initialDialog = await page.findByRole("dialog", { name: composeTitle });
    const initialDraft = within(initialDialog);
    const subject = "Follow-up notes";
    const body = "Keep these notes for the next review.";
    await userEvent.type(
      initialDraft.getByRole("textbox", { name: t("mail.compose.subject") }),
      subject,
    );
    await userEvent.type(initialDraft.getByRole("textbox", { name: t("mail.compose.body") }), body);
    await userEvent.click(initialDraft.getByRole("button", { name: t("mail.compose.minimize") }));

    const dock = await canvas.findByRole("button", { name: t("mail.compose.restoreDraft") });
    await waitFor(() => expect(dock).toHaveFocus());
    const activeFolder = canvasElement.querySelector<HTMLButtonElement>(
      'li[data-mail-folder-id="archive"] button[aria-current="page"]',
    );
    if (!activeFolder) throw new Error("Missing the active archive folder");
    activeFolder.focus();
    await userEvent.keyboard("{Enter}");

    const first = previewMessages(getLocale() === "ru").find(
      ({ id }) => id === previewFirstMessageId,
    );
    if (!first) throw new Error("Missing the seeded archive letter");
    const [row] = canvas.getAllByRole("button", {
      name: t("mail.list.openUnreadMessage", { sender: first.senderName, subject: first.subject }),
    });
    if (!row) throw new Error("Missing the unread archive letter");
    row.focus();
    await userEvent.keyboard("{Enter}");
    const reader = canvas
      .getByRole("heading", { name: first.subject, level: 2 })
      .closest("section");
    if (!reader) throw new Error("Missing the reader section");
    await expect(reader.closest(".mail-workspace__pane")).toHaveFocus();

    const calendar = within(reader).getByRole("button", { name: t("mail.reader.openCalendar") });
    calendar.focus();
    await userEvent.keyboard("{Enter}");
    await expect(await page.findByRole("dialog")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(calendar).toHaveFocus());

    const [message] = within(reader).getAllByRole("article");
    if (!message) throw new Error("Missing the opened message");
    await userEvent.click(within(message).getByRole("button", { name: t("mail.reader.reply") }));
    await expect(await canvas.findByText(t("mail.preview.finishDraftFirst"))).toBeVisible();
    await expect(dock).toBeVisible();
    await expect(page.queryByRole("dialog")).not.toBeInTheDocument();

    activeFolder.focus();
    await userEvent.keyboard("{Enter}");
    await expect(row).toHaveFocus();

    const reopen = canvas.getByRole("button", { name: t("mail.sidebar.compose") });
    await userEvent.click(reopen);
    const reopened = within(await page.findByRole("dialog", { name: composeTitle }));
    await expect(reopened.getByRole("textbox", { name: t("mail.compose.subject") })).toHaveValue(
      subject,
    );
    await expect(reopened.getByRole("textbox", { name: t("mail.compose.body") })).toHaveTextContent(
      body,
    );
    await expect(reopened.getByText("agenda.pdf")).toBeVisible();
    const [recipient] = previewContacts(getLocale() === "ru");
    if (!recipient) throw new Error("Missing the seeded recipient");
    await expect(
      reopened.getByRole("button", {
        name: t("mail.compose.removeRecipient", { name: recipient.name ?? recipient.email }),
      }),
    ).toBeVisible();

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(reopen).toHaveFocus());
    await userEvent.click(reopen);
    await expect(
      within(await page.findByRole("dialog", { name: composeTitle })).getByRole("textbox", {
        name: t("mail.compose.subject"),
      }),
    ).toHaveValue(subject);
  },
};
