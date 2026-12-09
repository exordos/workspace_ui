import { fn } from "storybook/test";
import type { MessengerTopicListItem } from "~/applications/messenger/model/messenger.types";
import { RightPanelTopicList } from "./right-panel-topic-list.ui";
import type { Meta, StoryObj } from "@storybook/react-vite";

const streamUuid = "11111111-1111-4111-8111-111111111111";
function makeTopic(topicUuid: string, title: string): MessengerTopicListItem {
  return {
    id: `topic:${streamUuid}:${topicUuid}`,
    streamUuid,
    topicUuid,
    title,
    unreadCount: 0,
    activeUnreadCount: 0,
    passiveUnreadCount: 0,
    hasUnreadPersonalMention: false,
    isDefault: false,
    isDone: false,
    notificationMode: "default",
    color: null,
    route: `/messenger/stream/${streamUuid}/topic/${topicUuid}`,
    preview: null,
    lastMessageCreatedAt: null,
    updatedAt: "2026-08-22T00:00:00Z",
  };
}
const meta = {
  title: "Messenger/ChatDetails/TopicList",
  component: RightPanelTopicList,
  args: {
    topics: [
      makeTopic("22222222-2222-4222-8222-222222222222", "Release planning"),
      makeTopic("33333333-3333-4333-8333-333333333333", "Design review"),
      makeTopic("44444444-4444-4444-8444-444444444444", "Team updates"),
    ],
    streamTitle: "general",
    streamNotificationMode: "all_messages",
    onOpenTopic: fn(),
  },
  decorators: [
    (Story) => (
      <div className="w-80 bg-bg-elevated p-3">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof RightPanelTopicList>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = {};
