import { fn } from "storybook/test";
import type { MessengerMessage } from "~/applications/messenger/model/messenger.types";
import { useTranslation } from "~/i18n/i18n";
import { WorkspaceMessageBubblePresentation } from "./workspace-message-bubble-presentation.ui";
import { WorkspaceMessageCallCard } from "./workspace-message-call-card.ui";
import { createWorkspaceMessageListServerItem } from "./workspace-message-list-grouping.lib";
import type { Meta, StoryObj } from "@storybook/react-vite";

const card: MessengerMessage = {
  uuid: "10000000-0000-4000-8000-000000000010",
  conversationId: "topic:preview-stream:preview-topic",
  projectId: "preview-project",
  streamUuid: "preview-stream",
  topicUuid: "preview-topic",
  authorUuid: "preview-author",
  userUuid: "preview-reader",
  payload: { kind: "call", meetUuid: "01000000-0000-4000-8000-000000000001" },
  read: true,
  pinned: false,
  starred: false,
  isOwn: false,
  reactions: {},
  reactionUserUuidsByEmojiName: {},
  ownReactionUuidsByEmojiName: {},
  createdAt: "2026-12-20T10:00:00Z",
  updatedAt: "2026-12-20T10:00:00Z",
};

const meta = {
  title: "Widgets/WorkspaceMessageList/CallCard",
  component: WorkspaceMessageCallCard,
  parameters: { layout: "padded" },
  args: { state: "active", onJoin: fn(), onRetry: fn() },
  render: function Render(args) {
    const { locale } = useTranslation();
    return (
      <div className="flex min-w-0 max-w-lg items-start bg-bg p-2">
        <WorkspaceMessageBubblePresentation
          message={createWorkspaceMessageListServerItem(card)}
          currentUserUuid={card.userUuid}
          usersById={{}}
          isFirstInGroup
          isLastInGroup
          resolveAuthorLabel={() => (locale === "ru" ? "Анна Смирнова" : "Anna Smith")}
          topicLabel={locale === "ru" ? "Обсуждение" : "Discussion"}
          bodyOverride={<WorkspaceMessageCallCard {...args} />}
        />
      </div>
    );
  },
} satisfies Meta<typeof WorkspaceMessageCallCard>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Active: Story = {};
export const Ended: Story = { args: { state: "ended" } };
export const Checking: Story = { args: { state: "checking" } };
export const Retry: Story = { args: { state: "error" } };
