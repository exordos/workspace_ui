import { fn } from "storybook/test";
import { MailOutbox } from "./mail-outbox.ui";
import type { MailOutboxItem } from "../../model/messages/mail-outgoing.model";
import type { Meta, StoryObj } from "@storybook/react-vite";

const attempts = [
  {
    serverUuid: "edba8a2c-f167-4d23-a346-34fbda27aa2d",
    mailboxUuid: "studio",
    status: "failed",
    subject: "Design review",
  },
  {
    serverUuid: "bc9ee6aa-9908-4932-b864-dd08697a5840",
    mailboxUuid: "studio",
    status: "retryable",
    subject: "Project update",
  },
  {
    serverUuid: "54efc12c-215b-47bd-8909-1c3974154adb",
    mailboxUuid: "studio",
    status: "queued",
    subject: "Weekly report",
  },
] satisfies readonly MailOutboxItem[];

const meta = {
  title: "Mail/Outbox",
  component: MailOutbox,
  parameters: { layout: "fullscreen" },
  args: {
    attempts,
    mailboxLabel: "studio@example.test",
    onRetry: fn(async () => {}),
    onCopyFailed: fn(async () => {}),
    onRefresh: fn(),
  },
  decorators: [
    (Story) => (
      <main className="flex min-h-dvh min-w-0 bg-bg">
        <Story />
      </main>
    ),
  ],
} satisfies Meta<typeof MailOutbox>;

export default meta;

type Story = StoryObj<typeof meta>;

export const DeliveryStates: Story = {};
export const Empty: Story = { args: { attempts: [] } };
export const RefreshFailedWithCachedMessages: Story = { args: { error: true } };
