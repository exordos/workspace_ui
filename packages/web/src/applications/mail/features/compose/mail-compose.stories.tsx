import { useState } from "react";
import { fn } from "storybook/test";
import { useTranslation } from "~/i18n/i18n";
import { Button } from "~/shared/ui/button";
import { MailCompose } from "./mail-compose.ui";
import type {
  MailComposeDraft,
  MailComposeProps,
  MailComposeRecipient,
} from "./mail-compose.types";
import type { Meta, StoryObj } from "@storybook/react-vite";

const CONTACTS: readonly MailComposeRecipient[] = [
  { email: "alex@example.test", name: "Alex Example", avatarColor: "blue" },
  { email: "taylor@example.test", name: "Taylor Example", avatarColor: "purple" },
  { email: "jordan@example.test", name: "Jordan Example", avatarColor: "green" },
];
const ATTACHMENTS = [
  { id: "design", name: "workspace.pdf", size: 1_468_007, type: "application/pdf" },
  { id: "notes", name: "workspace.pdf", size: 1_468_007, type: "application/pdf" },
];

interface ComposeStoryProps {
  seeded: boolean;
  initiallyOpen: boolean;
  bodyHtml?: string;
  sendPending?: boolean;
  onSend: NonNullable<MailComposeProps["onSend"]>;
  onSchedule: NonNullable<MailComposeProps["onSchedule"]>;
}

function ComposeStory({
  seeded,
  initiallyOpen,
  bodyHtml,
  sendPending,
  onSend,
  onSchedule,
}: Readonly<ComposeStoryProps>) {
  const { t, locale } = useTranslation();
  const [open, setOpen] = useState(initiallyOpen);
  const draft: Partial<MailComposeDraft> | undefined = seeded
    ? {
        to: CONTACTS.map((contact) =>
          locale === "ru" ? { ...contact, name: "Имя Фамилия" } : contact,
        ),
        attachments: ATTACHMENTS,
        bodyHtml,
      }
    : undefined;

  return (
    <div className="min-h-dvh bg-bg p-6">
      <Button onClick={() => setOpen(true)}>{t("mail.compose.newTitle")}</Button>
      <MailCompose
        open={open}
        onOpenChange={setOpen}
        initialDraft={draft}
        recipientSuggestions={CONTACTS}
        senders={[
          { id: "work", email: "work@example.test" },
          { id: "secondary", email: "secondary@example.test" },
        ]}
        sendPending={sendPending}
        onSend={onSend}
        onSchedule={onSchedule}
      />
    </div>
  );
}

const meta = {
  title: "Mail/Compose",
  component: ComposeStory,
  parameters: { layout: "fullscreen" },
  args: { seeded: false, initiallyOpen: true, onSend: fn(), onSchedule: fn() },
} satisfies Meta<typeof ComposeStory>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Empty: Story = {};
export const WithRecipientsAndAttachments: Story = { args: { seeded: true } };
export const Sending: Story = { args: { seeded: true, sendPending: true } };
export const RestoredFormattedDraft: Story = {
  args: {
    seeded: true,
    bodyHtml:
      '<div style="text-align: center"><u><font size="5" color="#15803d">Release notes</font></u></div><p><strike>Previous draft</strike></p>',
  },
};
export const FromLauncher: Story = { args: { initiallyOpen: false } };
