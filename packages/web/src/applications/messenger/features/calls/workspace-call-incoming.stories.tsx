import { fn } from "storybook/test";
import { t } from "~/i18n/i18n";
import { IncomingCallCard } from "./workspace-call-incoming.ui";
import type { Meta, StoryObj } from "@storybook/react-vite";

const meta = {
  title: "Messenger/Calls/Incoming",
  component: IncomingCallCard,
  parameters: { layout: "centered" },
  args: { name: "Alex Chen", onAccept: fn(), onDecline: fn() },
  render: (args) => (
    <div className="w-[min(366px,calc(100vw-24px))] rounded-xl shadow-xl">
      <IncomingCallCard {...args} />
    </div>
  ),
} satisfies Meta<typeof IncomingCallCard>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Incoming: Story = {};
export const Declining: Story = { args: { pending: true } };
export const ActionError: Story = { args: { error: t("workspaceCall.inviteActionFailed") } };
