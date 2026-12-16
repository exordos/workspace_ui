import { fn } from "storybook/test";
import { MessageComposerMentionMembershipNotice } from "./message-composer-mention-membership.ui";
import { MessageComposer } from "./message-composer.ui";
import type { ComposerMissingMention } from "./message-composer-mention-membership.hook";
import type { Meta, StoryObj } from "@storybook/react-vite";

const users = [
  { userUuid: "11111111-1111-4111-8111-111111111111", displayName: "Robin Lee", canBeAdded: true },
  {
    userUuid: "22222222-2222-4222-8222-222222222222",
    displayName: "Александра Константинопольская",
    canBeAdded: true,
  },
] as const satisfies readonly ComposerMissingMention[];

const meta = {
  title: "Widgets/MessageComposer/ChannelMembershipNotice",
  component: MessageComposerMentionMembershipNotice,
  parameters: { layout: "padded" },
  args: { users, canAdd: true, onAdd: fn() },
  render: (args) => (
    <div className="mx-auto w-full max-w-[36rem]">
      <MessageComposerMentionMembershipNotice {...args} />
      <MessageComposer
        initialValue={args.users.map(({ displayName }) => `@${displayName}`).join(", ")}
        onSend={fn()}
        joinedTop={args.users.length > 0}
      />
    </div>
  ),
} satisfies Meta<typeof MessageComposerMentionMembershipNotice>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Owner: Story = {};
export const Member: Story = { args: { canAdd: false, users: users.slice(0, 1) } };
export const NarrowWithRetry: Story = {
  args: {
    statuses: new Map([
      [users[0].userUuid, "pending"],
      [users[1].userUuid, "failed"],
    ]),
  },
  decorators: [
    (Story) => (
      <div className="mx-auto max-w-[18rem]">
        <Story />
      </div>
    ),
  ],
};
