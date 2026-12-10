import { useState } from "react";
import { useTranslation } from "~/i18n/i18n";
import { useLoadedMailListSearch } from "./mail-list-search.hook";
import { MailList } from "./mail-list.ui";
import type { MailListItem } from "./mail-list.ui";
import type { MailActionId } from "../actions/mail-actions.ui";
import type { Meta, StoryObj } from "@storybook/react-vite";

const screenDate = new Date(2026, 7, 25, 11, 30);
const interactiveActions: ReadonlySet<MailActionId> = new Set([
  "archive",
  "toggleRead",
  "delete",
  "toggleStar",
]);

/** Run the list against synthetic messages and controlled selection without app session state. */
function FolderExample({
  initialIds,
  empty = false,
  refreshing = false,
  gap = false,
}: Readonly<{
  initialIds?: readonly string[];
  empty?: boolean;
  refreshing?: boolean;
  gap?: boolean;
}>) {
  const { locale, t } = useTranslation();
  const ru = locale === "ru";
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set(initialIds));
  const [archived, setArchived] = useState<ReadonlySet<string>>(() => new Set());
  const [readOverrides, setReadOverrides] = useState<ReadonlySet<string>>(() => new Set());
  const [starOverrides, setStarOverrides] = useState<ReadonlySet<string>>(() => new Set());
  const messages: readonly MailListItem[] = [
    {
      id: "design",
      sentAt: new Date(2026, 7, 25, 10, 24),
      senderName: ru ? "Алексей Морозов" : "Alex Morgan",
      senderAddress: "design@example.test",
      subject: ru ? "Дизайн-ревью Workspace" : "Workspace design review",
      preview: ru
        ? "Собрал повестку на завтрашнее дизайн-ревью"
        : "I put together an agenda for tomorrow.",
      unread: true,
      threadCount: 2,
      hasAttachments: true,
    },
    {
      id: "research",
      sentAt: new Date(2026, 7, 24, 8, 10),
      senderName: ru ? "Марина Волкова" : "Morgan Lee",
      senderAddress: "research@example.test",
      subject: ru ? "Результаты исследования" : "Research results",
      preview: ru
        ? "Наблюдения команды за эту неделю"
        : "Here are some observations from the team.",
      unread: false,
      starred: true,
    },
    {
      id: "checklist",
      sentAt: new Date(2026, 7, 22, 12, 45),
      senderName: ru ? "Саша Лебедева" : "Avery Reed",
      subject: ru ? "Чеклист для релиза" : "Release checklist",
      preview: ru ? "Проверь версии на стенде" : "Check the versions on staging.",
      unread: true,
      threadCount: 4,
    },
  ];
  const visibleMessages = empty
    ? []
    : messages
        .filter((message) => !archived.has(message.id))
        .map((message) => ({
          ...message,
          unread: readOverrides.has(message.id) ? !message.unread : message.unread,
          starred: starOverrides.has(message.id) ? !message.starred : message.starred,
        }));
  const toggleOverrides = (current: ReadonlySet<string>, ids: readonly string[]) => {
    const next = new Set(current);
    for (const id of ids) {
      if (next.has(id)) next.delete(id);
      else next.add(id);
    }
    return next;
  };
  const list = useLoadedMailListSearch(visibleMessages);

  return (
    <div className="flex h-screen min-h-0">
      <MailList
        title={t("mail.sidebar.folders.archive")}
        now={screenDate}
        {...list}
        refreshing={refreshing}
        gapBeforeId={refreshing || gap ? "research" : undefined}
        selectedIds={selectedIds}
        onSelectionChange={setSelectedIds}
        onOpenMessage={(id) => {
          const message = visibleMessages.find((item) => item.id === id);
          if (message?.unread) setReadOverrides((current) => toggleOverrides(current, [id]));
        }}
        enabledActions={interactiveActions}
        onAction={(action, ids) => {
          if (action === "toggleRead") setReadOverrides((current) => toggleOverrides(current, ids));
          if (action === "toggleStar") setStarOverrides((current) => toggleOverrides(current, ids));
          if (action === "archive" || action === "delete") {
            setArchived((current) => new Set([...current, ...ids]));
            setSelectedIds(new Set());
          }
        }}
      />
    </div>
  );
}

const meta = {
  title: "Mail/Folder list",
  parameters: { layout: "fullscreen" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Folder: Story = {
  render: () => <FolderExample />,
  parameters: {
    docs: {
      description: {
        story: "Use the filled or empty circle to toggle a message's read status.",
      },
    },
  },
};
export const Selection: Story = {
  render: () => <FolderExample initialIds={["design"]} />,
  parameters: {
    docs: {
      description: {
        story:
          "A selected message keeps its checkbox visible. Hover or focus another row to select it; touch devices show the checkboxes without hover.",
      },
    },
  },
};
export const Empty: Story = { render: () => <FolderExample empty /> };
export const BackgroundLoading: Story = { render: () => <FolderExample refreshing /> };
export const MissingMessages: Story = { render: () => <FolderExample gap /> };
