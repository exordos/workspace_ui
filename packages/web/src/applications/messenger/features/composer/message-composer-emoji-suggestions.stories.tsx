import { fn } from "storybook/test";
import { MessageComposer } from "./message-composer.ui";
import type { Meta, StoryObj } from "@storybook/react-vite";

const meta = {
  title: "Widgets/MessageComposer/EmojiSuggestions",
  component: MessageComposer,
  parameters: { layout: "padded" },
  args: { onSend: fn() },
  render: (args) => (
    <div className="mx-auto flex min-h-80 max-w-3xl flex-col justify-end bg-bg p-4">
      <MessageComposer {...args} />
    </div>
  ),
} satisfies Meta<typeof MessageComposer>;

export default meta;
type Story = StoryObj<typeof meta>;
export const Playground: Story = {};
