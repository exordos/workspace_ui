import { useLayoutEffect, useMemo, useState } from "react";
import { fn } from "storybook/test";
import { getSelectedWorkspaceMessageStore } from "~/applications/messenger/model/messages/message.model";
import type { MessengerMessage } from "~/applications/messenger/model/messenger.types";
import { useTranslation } from "~/i18n/i18n";
import { WorkspaceBookmarkLayoutContext } from "./workspace-message-bookmark-placement.hook";
import { WorkspaceMessageListWithPreparation } from "./workspace-message-list-with-preparation.ui";
import type { WorkspaceMessageListActions } from "./workspace-message-list.types";
import type { Meta, StoryObj } from "@storybook/react-vite";
import "./workspace-message-bookmark.stories.css";

const viewer = "11111111-1111-4111-8111-111111111111";
const peer = "22222222-2222-4222-8222-222222222222";
const designer = "33333333-3333-4333-8333-333333333333";
const streamUuid = "44444444-4444-4444-8444-444444444444";
const topicUuid = "55555555-5555-4555-8555-555555555555";
const conversationId = `topic:${streamUuid}:${topicUuid}` as const;
const names: Record<string, string> = {
  [viewer]: "Антон",
  [peer]: "Марина Орлова",
  [designer]: "Александра Константинопольская-Воскресенская",
};

function resolveAuthorLabel(uuid: string) {
  return names[uuid];
}

function message(
  index: number,
  authorUuid: string,
  content: string,
  starred = false,
): MessengerMessage {
  const createdAt = `2026-10-28T14:${String(index + 10).padStart(2, "0")}:00Z`;
  return {
    uuid: `66666666-6666-4666-8666-${String(index).padStart(12, "6")}`,
    conversationId,
    projectId: "77777777-7777-4777-8777-777777777777",
    streamUuid,
    topicUuid,
    authorUuid,
    userUuid: authorUuid,
    payload: { kind: "markdown", content },
    read: true,
    pinned: false,
    starred,
    isOwn: authorUuid === viewer,
    reactions: {},
    reactionUserUuidsByEmojiName: {},
    ownReactionUuidsByEmojiName: {},
    createdAt,
    updatedAt: createdAt,
  };
}

const shortSource = message(0, peer, "У меня пока без изменений");
const longSource = message(
  1,
  designer,
  "У меня пока без изменений, релогин сделала. Проверь, пожалуйста, открывается ли теперь переписка на телефоне и видны ли последние сообщения.",
);
const bookmarkQuoteSources = [shortSource, longSource];

function reply(source: MessengerMessage, text: string) {
  return `[${names[source.authorUuid]}](urn:quote:${source.uuid})\n\n${text}`;
}

const examples: MessengerMessage[] = [
  message(2, viewer, "Да", true),
  message(3, viewer, "Я скажу, когда проверять можно"),
  {
    ...message(4, viewer, reply(longSource, "Ты контрольный у меня."), true),
    reactions: { "❤️": 1 },
    reactionUserUuidsByEmojiName: { "❤️": [peer] },
  },
  message(5, viewer, reply(shortSource, "Проверяй"), true),
  {
    ...message(6, peer, "Заработало", true),
    reactions: { "👍": 1 },
    reactionUserUuidsByEmojiName: { "👍": [viewer] },
    ownReactionUuidsByEmojiName: { "👍": "88888888-8888-4888-8888-888888888888" },
  },
  message(7, peer, "Ок"),
];

const small = [
  message(8, viewer, "Да", true),
  message(9, viewer, "Да"),
  message(10, peer, "Ок"),
  message(11, peer, "Ок", true),
  {
    ...message(12, viewer, "+"),
    reactions: { "👍": 2, "❤️": 1, "🔥": 1 },
    reactionUserUuidsByEmojiName: { "👍": [peer, designer], "❤️": [peer], "🔥": [designer] },
  },
  message(13, viewer, reply(shortSource, "Да")),
  message(14, viewer, reply(longSource, "Ок"), true),
  message(15, peer, "Я проверю после обеда и сразу сообщу, всё ли работает на телефоне."),
  message(16, peer, "?"),
  message(17, viewer, "Нет", true),
];
const long = Array.from({ length: 100 }, (_, i) => {
  const sample = [...examples, ...small][i % 16] ?? examples[0];
  if (!sample) throw new Error("Missing message fixture");
  const createdAt = new Date(Date.UTC(2026, 9, 28, 15, i)).toISOString();
  return {
    ...sample,
    uuid: "99999999-9999-4999-8999-" + String(i).padStart(12, "0"),
    createdAt,
    updatedAt: createdAt,
    starred: i % 7 === 0,
  };
});
const sets = { small, examples, long };
function toggleReaction(item: MessengerMessage, glyph: string): MessengerMessage {
  const own = { ...item.ownReactionUuidsByEmojiName };
  const reactions = { ...item.reactions };
  const people = { ...item.reactionUserUuidsByEmojiName };
  const users = people[glyph] ?? [];
  if (own[glyph]) {
    delete own[glyph];
    people[glyph] = users.filter((id) => id !== viewer);
  } else {
    own[glyph] = crypto.randomUUID();
    people[glyph] = [...users, viewer];
  }
  const count = people[glyph]?.length ?? 0;
  if (count) reactions[glyph] = count;
  else {
    delete reactions[glyph];
    delete people[glyph];
  }
  return {
    ...item,
    reactions,
    reactionUserUuidsByEmojiName: people,
    ownReactionUuidsByEmojiName: own,
  };
}

function updateExample(uuid: string, update: (item: MessengerMessage) => MessengerMessage) {
  return (items: MessengerMessage[]) =>
    items.map((item) => (item.uuid === uuid ? update(item) : item));
}

function BookmarkExamples({ list }: Readonly<{ list: keyof typeof sets }>) {
  useLayoutEffect(() => {
    const store = getSelectedWorkspaceMessageStore();
    const previous = store.getState().messagesById;
    store.setState({
      messagesById: {
        ...previous,
        ...Object.fromEntries(bookmarkQuoteSources.map((source) => [source.uuid, source])),
      },
    });
    return () => store.setState({ messagesById: previous });
  }, []);
  const [messages, setMessages] = useState(sets[list]);
  const actions = useMemo<WorkspaceMessageListActions>(
    () => ({
      onReplyMessage: fn(),
      onSetMessageStarred: (uuid, starred) =>
        setMessages(updateExample(uuid, (item) => ({ ...item, starred }))),
      onToggleMessageReaction: (uuid, glyph) =>
        setMessages(updateExample(uuid, (item) => toggleReaction(item, glyph))),
    }),
    [],
  );
  return (
    <div className="flex h-full min-w-0 flex-col bg-bg">
      <WorkspaceMessageListWithPreparation
        messages={messages}
        currentUserUuid={viewer}
        conversationId={conversationId}
        resolveAuthorLabel={resolveAuthorLabel}
        actions={actions}
      />
    </div>
  );
}

const modes = [
  "smooth",
  "adaptive",
  "fixed",
  "current",
  "edge",
  "overlay",
  "outside",
  "header",
] as const;

function Comparison() {
  const { t } = useTranslation();
  const [mode, setMode] = useState<(typeof modes)[number]>("smooth");
  const [list, setList] = useState<keyof typeof sets>("small");
  const [compact, setCompact] = useState(false);
  return (
    <main className="flex h-dvh flex-col bg-bg text-text-primary">
      <div className="border-text-muted/20 flex flex-wrap justify-center gap-1 border-b p-3 text-sm">
        {modes.map((value) => (
          <button
            key={value}
            type="button"
            className="rounded-lg px-3 py-2 hover:bg-card-bg-active aria-pressed:bg-card-bg-active aria-pressed:text-accent"
            aria-pressed={mode === value}
            onClick={() => setMode(value)}
          >
            {t(`message.bookmarkComparison.mode.${value}`)}
          </button>
        ))}
        <div className="flex w-full justify-center gap-1">
          {(["small", "examples", "long"] as const).map((value) => (
            <button
              type="button"
              key={value}
              aria-pressed={list === value}
              className="rounded-lg px-3 py-2 hover:bg-card-bg-active aria-pressed:bg-card-bg-active aria-pressed:text-accent"
              onClick={() => setList(value)}
            >
              {t(`message.bookmarkComparison.list.${value}`)}
            </button>
          ))}
          <button
            type="button"
            className="border-text-muted/40 ml-2 rounded-lg border px-3 py-2 aria-pressed:text-accent"
            aria-pressed={compact}
            onClick={() => setCompact(!compact)}
          >
            {t("message.bookmarkComparison.narrow")}
          </button>
        </div>
      </div>
      <section
        data-bookmarks={mode}
        className="border-text-muted/10 mx-auto min-h-0 w-full flex-1 border-x"
        style={{ maxWidth: compact ? 360 : 680 }}
      >
        <WorkspaceBookmarkLayoutContext.Provider value={mode === "smooth" ? "smooth" : "classic"}>
          <BookmarkExamples key={list} list={list} />
        </WorkspaceBookmarkLayoutContext.Provider>
      </section>
    </main>
  );
}

export default {
  title: "Widgets/WorkspaceMessageList/Bookmarks",
  parameters: { layout: "fullscreen" },
  tags: ["!autodocs"],
  render: () => <Comparison />,
} satisfies Meta;

export const Compare: StoryObj = {};
