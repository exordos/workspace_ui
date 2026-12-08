import { useState } from "react";
import type { MessengerMessage } from "~/applications/messenger/model/messenger.types";
import { WorkspaceMessageListWithPreparation as WorkspaceMessageList } from "./workspace-message-list-with-preparation.ui";
import type { Meta, StoryObj } from "@storybook/react-vite";

const message: MessengerMessage = {
  uuid: "starred-example",
  conversationId: "topic:preview-stream:preview-topic",
  projectId: "preview-project",
  streamUuid: "preview-stream",
  topicUuid: "preview-topic",
  authorUuid: "preview-author",
  userUuid: "preview-author",
  payload: { kind: "markdown", content: "Сообщение с отметкой избранного" },
  read: true,
  pinned: false,
  starred: false,
  isOwn: false,
  reactions: {},
  reactionUserUuidsByEmojiName: {},
  ownReactionUuidsByEmojiName: {},
  createdAt: "2026-10-28T10:00:00Z",
  updatedAt: "2026-10-28T10:00:00Z",
};

function StarredExample({ initialStarred }: Readonly<{ initialStarred: boolean }>) {
  const [starred, setStarred] = useState(initialStarred);
  return (
    <div className="flex h-96 w-full max-w-2xl flex-col bg-bg">
      <WorkspaceMessageList
        messages={[{ ...message, starred }]}
        currentUserUuid="preview-viewer"
        conversationId={message.conversationId}
        actions={{
          onSetMessageStarred: (_uuid, value) => setStarred(value),
          onReplyMessage: () => {},
        }}
      />
    </div>
  );
}

const meta = {
  title: "Widgets/WorkspaceMessageList/Starred",
  component: StarredExample,
  args: { initialStarred: false },
  render: (args) => <StarredExample key={String(args.initialStarred)} {...args} />,
} satisfies Meta<typeof StarredExample>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Unmarked: Story = {};
export const Marked: Story = { args: { initialStarred: true } };
