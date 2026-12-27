import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { WorkspaceCallSidebar } from "~/applications/messenger/features/calls/workspace-call.ui";
import {
  WorkspaceStreamNotificationModeIndicator,
  WorkspaceTopicNotificationModeIndicator,
} from "~/applications/messenger/features/chat-details/mute-chat/workspace-notification-mode-indicator.ui";
import { WorkspaceTopicContextMenu } from "~/applications/messenger/features/chat-details/topic-actions/workspace-topic-context-menu.ui";
import { WorkspaceAudioBar } from "~/applications/messenger/features/timeline/workspace-message-audio.ui";
import {
  isWorkspaceStreamFullyMuted,
  isWorkspaceTopicEffectivelyMuted,
  resolveWorkspaceDisplayedUnread,
} from "~/applications/messenger/model/chats/messenger-notification-mode.lib";
import type {
  MessengerFolder,
  MessengerSidebarStreamItem,
  MessengerTopicListItem,
} from "~/applications/messenger/model/messenger.types";
import { useSettingsStore } from "~/features/settings/settings.model";
import { WorkspaceAvatar } from "~/features/workspace-avatar/workspace-avatar.ui";
import { t, useTranslation } from "~/i18n/i18n";
import { useRightDrawer } from "~/shared/contexts/right-drawer";
import { resolveAvatarBackgroundColor } from "~/shared/lib/avatar-color.lib";
import { formatMessageTimeRelative } from "~/shared/lib/datetime.lib";
import { sidebarRowClass } from "~/shared/lib/format";
import { isTabVisible, onVisibilityChange } from "~/shared/lib/visibility";
import {
  parseWorkspaceMessengerRoute,
  workspaceMessengerStreamRoute,
  workspaceMessengerTopicRoute,
} from "~/shared/lib/workspace-messenger-route.lib";
import { Avatar } from "~/shared/ui/avatar";
import { Icon } from "~/shared/ui/icon";
import { Spinner } from "~/shared/ui/loading";
import { ScrollArea } from "~/shared/ui/scroll-area";
import { SectionLabel } from "~/shared/ui/section-label";
import { CreateChatDialog } from "./create-chat/create-chat-dialog.ui";
import {
  shouldCollapseSidebarChat,
  type MessengerSidebarActivityCounts,
} from "./messenger-sidebar.lib";
import {
  SIDEBAR_CARD_RADIUS_CLASS,
  SIDEBAR_STREAM_GROUP_CLASS,
  SIDEBAR_STREAM_PREVIEW_LINK_CLASS,
  SIDEBAR_TOPIC_BAR_CLASS,
  SIDEBAR_TOPIC_LIST_CLASS,
  SIDEBAR_TOPIC_TITLE_CLASS,
  formatSidebarTopicTitle,
  isWorkspaceSidebarStreamHighlighted,
  resolveSidebarTopicBarColor,
  sidebarChatRowBodyClass,
  sidebarChatRowLinkClass,
  sidebarTopicRowLinkClass,
  sidebarTopicShowMoreButtonClass,
} from "./sidebar-chat-row-layout.lib";
import { SidebarChatRowMeta } from "./sidebar-chat-row-meta.ui";
import { SidebarChatTitleWithStatus } from "./sidebar-chat-title-with-status.ui";
import { useSidebarConfigStore } from "./sidebar-config.model";
import { normalizeSidebarSearchQuery } from "./sidebar-filtering.lib";
import { SidebarSearchHeader } from "./sidebar-search-header.ui";
import { useSidebarTopicCollapse } from "./sidebar-topic-collapse.hook";
import { SidebarTopicShowMoreButton } from "./sidebar-topic-show-more.ui";
import { WorkspaceSidebarActivity } from "./sidebar-workspace-activity.ui";
import { WorkspaceStreamContextMenu } from "./sidebar-workspace-context-menu.ui";
import { WorkspaceSidebarMessagePreview } from "./sidebar-workspace-message-preview.ui";
import {
  moveWorkspaceSidebarSearchFocus,
  projectWorkspaceSidebarSearch,
  type WorkspaceSidebarSearchProjection,
} from "./sidebar-workspace-search.lib";
import type { SidebarTopicToggleAction } from "./sidebar-topic-collapse.lib";
import type { SidebarSearchHandle } from "./sidebar.types";
import "./sidebar-workspace.css";

const WORKSPACE_CREATE_CHAT_VISIBLE_TABS = ["dm", "channel", "topic", "archived"] as const;
const SidebarCalendarContext = React.createContext(0);

// Move this activation check to shared/lib if other features need it.
function isNonPointerActivation(event: React.MouseEvent<HTMLAnchorElement>): boolean {
  return (
    event.detail === 0 &&
    !event.defaultPrevented &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey
  );
}

function useSidebarCalendarDay(): number {
  const [day, setDay] = useState(0);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      if (!isTabVisible()) return;
      const now = new Date();
      const midnight = new Date(now);
      midnight.setHours(24, 0, 0, 0);
      timer = setTimeout(refresh, midnight.getTime() - now.getTime());
    };
    const refresh = () => {
      if (isTabVisible()) setDay((previous) => previous + 1);
      schedule();
    };
    // One clock for the entire sidebar, including memoized stream and topic rows.
    schedule();
    const unsubscribeVisibility = onVisibilityChange(refresh);
    return () => {
      clearTimeout(timer);
      unsubscribeVisibility();
    };
  }, []);
  return day;
}

export interface WorkspaceSidebarProps {
  searchRef?: React.Ref<SidebarSearchHandle>;
  streams: MessengerSidebarStreamItem[];
  allStreams?: MessengerSidebarStreamItem[];
  loading: boolean;
  error: string | null;
  activityCounts: MessengerSidebarActivityCounts;
  workspaceStreamCount: number;
  selectedFolderSystemType?: MessengerFolder["systemType"];
  activityPanelBottomSlot?: React.ReactNode;
  onOpenCreateChat?: () => void;
}

function formatWorkspaceMessageTime(createdAt: string | null): string | undefined {
  if (createdAt == null) return undefined;
  const timestamp = Date.parse(createdAt);
  if (Number.isNaN(timestamp)) return undefined;
  return formatMessageTimeRelative(Math.floor(timestamp / 1000));
}

function toggleWorkspaceStreamFromLink(input: {
  searchMode: boolean;
  expanded: boolean;
  streamUuid: string;
  onToggleStream: (streamUuid: string) => void;
}): void {
  if (input.searchMode || input.expanded) return;
  input.onToggleStream(input.streamUuid);
}

function resolveWorkspaceStreamExpandChevron(input: {
  searchMode: boolean;
  hasTopics: boolean;
  expanded: boolean;
  streamUuid: string;
  onToggleStream: (streamUuid: string) => void;
}): React.ComponentProps<typeof SidebarChatRowMeta>["expandChevron"] {
  if (input.searchMode || !input.hasTopics) return undefined;
  return {
    expanded: input.expanded,
    onToggle: () => input.onToggleStream(input.streamUuid),
    ariaLabel: input.expanded ? t("a11y.collapseTopics") : t("a11y.expandTopics"),
  };
}

function resolveWorkspaceSidebarEmptyState(input: {
  normalizedQuery: string;
  workspaceStreamCount: number;
  selectedFolderSystemType?: MessengerFolder["systemType"];
}): { title: string; hint: string } {
  if (input.normalizedQuery.length > 0) {
    return {
      title: t("sidebar.emptySearch"),
      hint: t("sidebar.emptySearchHint"),
    };
  }

  if (input.workspaceStreamCount === 0) {
    return {
      title: t("sidebar.emptyWorkspace"),
      hint: t("sidebar.emptyWorkspaceHint"),
    };
  }

  if (input.selectedFolderSystemType === "personal") {
    return {
      title: t("sidebar.emptyPersonalChats"),
      hint: t("sidebar.emptyPersonalChatsHint"),
    };
  }

  if (input.selectedFolderSystemType === "channels") {
    return {
      title: t("sidebar.emptyChannelList"),
      hint: t("sidebar.emptyChannelListHint"),
    };
  }

  return {
    title: t("sidebar.emptySelectedFolder"),
    hint: t("sidebar.emptySelectedFolderHint"),
  };
}

const WorkspaceSidebarTopicRow = React.memo(function WorkspaceSidebarTopicRow({
  topic,
  streamNotificationMode,
  streamTitle,
  isDirectPrivate,
  activeTopicUuid,
  compact,
  barColor,
}: Readonly<{
  topic: MessengerTopicListItem;
  streamNotificationMode: MessengerSidebarStreamItem["notificationMode"];
  streamTitle: string;
  isDirectPrivate: boolean;
  activeTopicUuid: string | null;
  compact: boolean;
  barColor: string;
}>): React.ReactElement {
  useTranslation();
  React.useContext(SidebarCalendarContext);
  const navigate = useNavigate();
  const isActive = activeTopicUuid === topic.topicUuid;
  const isMuted = isWorkspaceTopicEffectivelyMuted(topic.notificationMode, streamNotificationMode);
  const displayedUnread = resolveWorkspaceDisplayedUnread(topic);
  const title = formatSidebarTopicTitle(topic.title);

  return (
    <WorkspaceTopicContextMenu
      topic={topic}
      streamTitle={streamTitle}
      streamNotificationMode={streamNotificationMode}
      isDirectPrivate={isDirectPrivate}
    >
      <Link
        to={topic.route}
        data-sidebar-topic-uuid={topic.topicUuid}
        data-sidebar-conversation-row
        data-sidebar-search-item
        onKeyDown={moveWorkspaceSidebarSearchFocus}
        onClick={(event) => {
          if (!isNonPointerActivation(event)) return;
          event.preventDefault();
          navigate(topic.route, { state: { focusComposer: true } });
        }}
        className={`${sidebarTopicRowLinkClass(compact)} ${sidebarRowClass(isActive)} ${
          isMuted ? "opacity-70" : ""
        }`}
      >
        <span
          aria-hidden
          className={SIDEBAR_TOPIC_BAR_CLASS}
          style={{ backgroundColor: barColor }}
          data-testid="sidebar-topic-bar"
        />
        <div className="min-w-0 flex-1">
          <div
            className={`${SIDEBAR_TOPIC_TITLE_CLASS} ${
              topic.isDone ? "line-through opacity-70" : ""
            }`}
          >
            {title}
          </div>
          {!compact && <WorkspaceSidebarMessagePreview preview={topic.preview} />}
        </div>
        <SidebarChatRowMeta
          compact={compact}
          isPinned={false}
          unreadCount={displayedUnread?.count ?? 0}
          unreadBadgeVariant={displayedUnread?.passive === true ? "muted" : "unread"}
          hasMention={topic.hasUnreadPersonalMention}
          time={formatWorkspaceMessageTime(topic.lastMessageCreatedAt)}
          notificationIndicator={
            <WorkspaceTopicNotificationModeIndicator
              mode={topic.notificationMode}
              isDirectPrivate={isDirectPrivate}
            />
          }
        />
      </Link>
    </WorkspaceTopicContextMenu>
  );
});

function WorkspaceSidebarTopicRows({
  stream,
  topics,
  activeTopicUuid,
  compact,
  toggleAction,
  expanded,
  hiddenCount,
  onToggle,
  dividerBeforeIndex,
}: Readonly<{
  stream: MessengerSidebarStreamItem;
  topics: MessengerTopicListItem[];
  activeTopicUuid: string | null;
  compact: boolean;
  toggleAction: SidebarTopicToggleAction | null;
  expanded: boolean;
  hiddenCount: number;
  onToggle: () => void;
  dividerBeforeIndex?: number;
}>): React.ReactElement {
  const topicListRef = useRef<HTMLDivElement>(null);
  const previouslyVisibleTopicsRef = useRef<Set<string> | null>(null);

  useLayoutEffect(() => {
    const previouslyVisible = previouslyVisibleTopicsRef.current;
    if (previouslyVisible == null) return;
    previouslyVisibleTopicsRef.current = null;

    const links = topicListRef.current?.querySelectorAll<HTMLAnchorElement>(
      "[data-sidebar-topic-uuid]",
    );
    if (links == null) return;
    Array.from(links)
      .find((link) => !previouslyVisible.has(link.dataset.sidebarTopicUuid ?? ""))
      ?.focus();
  }, [topics]);

  const handleToggle = () => {
    if (toggleAction !== "collapse") {
      previouslyVisibleTopicsRef.current = new Set(topics.map((topic) => topic.topicUuid));
    }
    onToggle();
  };

  return (
    <>
      {topics.length > 0 && (
        <div ref={topicListRef} className={SIDEBAR_TOPIC_LIST_CLASS}>
          {topics.map((topic, index) => {
            const barColor = resolveSidebarTopicBarColor({ color: topic.color });
            return (
              <React.Fragment key={topic.id}>
                {index === dividerBeforeIndex && (
                  <div
                    className="flex items-center gap-2 px-2 py-1.5"
                    role="separator"
                    aria-label={t("sidebar.otherTopics")}
                  >
                    <SectionLabel tone="muted" as="span">
                      {t("sidebar.otherTopics")}
                    </SectionLabel>
                    <div className="bg-border-subtle/70 h-px flex-1" />
                  </div>
                )}
                <WorkspaceSidebarTopicRow
                  topic={topic}
                  streamNotificationMode={stream.notificationMode}
                  streamTitle={stream.title}
                  isDirectPrivate={stream.uiKind === "directPrivate"}
                  activeTopicUuid={activeTopicUuid}
                  compact={compact}
                  barColor={barColor}
                />
              </React.Fragment>
            );
          })}
        </div>
      )}
      {toggleAction != null && (
        <SidebarTopicShowMoreButton
          action={toggleAction}
          expanded={expanded}
          hiddenCount={hiddenCount}
          onToggle={handleToggle}
          compact={compact}
        />
      )}
    </>
  );
}

const WorkspaceSidebarSearchTopics = React.memo(function WorkspaceSidebarSearchTopics({
  stream,
  matchingTopics,
  activeTopicUuid,
  compact,
}: {
  stream: MessengerSidebarStreamItem;
  matchingTopics: MessengerTopicListItem[];
  activeTopicUuid: string | null;
  compact: boolean;
}): React.ReactElement {
  const [expanded, setExpanded] = useState(false);
  const hiddenCount = stream.topics.length - matchingTopics.length;
  const visibleTopics = useMemo(() => {
    if (!expanded || hiddenCount === 0) return matchingTopics;
    const matchingIds = new Set(matchingTopics.map((topic) => topic.topicUuid));
    return [
      ...matchingTopics,
      ...stream.topics.filter((topic) => !matchingIds.has(topic.topicUuid)),
    ];
  }, [expanded, hiddenCount, matchingTopics, stream.topics]);
  const toggleAction = expanded ? "collapse" : "showMore";

  return (
    <WorkspaceSidebarTopicRows
      stream={stream}
      topics={visibleTopics}
      activeTopicUuid={activeTopicUuid}
      compact={compact}
      toggleAction={hiddenCount > 0 ? toggleAction : null}
      expanded={expanded}
      hiddenCount={expanded ? 0 : hiddenCount}
      onToggle={() => setExpanded((current) => !current)}
      dividerBeforeIndex={expanded && matchingTopics.length > 0 ? matchingTopics.length : undefined}
    />
  );
});

const WorkspaceSidebarTopics = React.memo(function WorkspaceSidebarTopics({
  stream,
  activeTopicUuid,
  normalizedQuery,
  searchMode,
  compact,
}: {
  stream: MessengerSidebarStreamItem;
  activeTopicUuid: string | null;
  normalizedQuery: string;
  searchMode: boolean;
  compact: boolean;
}): React.ReactElement | null {
  const matchingTopics = useMemo(
    () =>
      searchMode
        ? stream.topics.filter((topic) => topic.title.toLowerCase().includes(normalizedQuery))
        : stream.topics,
    [normalizedQuery, searchMode, stream.topics],
  );
  const hours = useSettingsStore((s) => s.topicActivityHours);
  const minimum = useSettingsStore((s) => s.minimumVisibleTopics);

  if (searchMode) {
    return (
      <WorkspaceSidebarSearchTopics
        key={normalizedQuery}
        stream={stream}
        matchingTopics={matchingTopics}
        activeTopicUuid={activeTopicUuid}
        compact={compact}
      />
    );
  }

  return (
    <WorkspaceSidebarRecentTopics
      key={`${hours}:${minimum}`}
      stream={stream}
      activeTopicUuid={activeTopicUuid}
      compact={compact}
      hours={hours}
      minimum={minimum}
    />
  );
});

function WorkspaceSidebarRecentTopics({
  stream,
  activeTopicUuid,
  compact,
  hours,
  minimum,
}: Readonly<{
  stream: MessengerSidebarStreamItem;
  activeTopicUuid: string | null;
  compact: boolean;
  hours: number;
  minimum: number;
}>) {
  const { expanded, hiddenCount, toggleAction, visibleTopics, toggleTopics } =
    useSidebarTopicCollapse(stream.topics, hours, minimum);

  return (
    <WorkspaceSidebarTopicRows
      stream={stream}
      topics={visibleTopics}
      activeTopicUuid={activeTopicUuid}
      compact={compact}
      toggleAction={toggleAction}
      expanded={expanded}
      hiddenCount={hiddenCount}
      onToggle={toggleTopics}
    />
  );
}

const WorkspaceSidebarStreamRow = React.memo(function WorkspaceSidebarStreamRow({
  stream,
  expanded,
  activeStreamUuid,
  activeTopicUuid,
  normalizedQuery,
  searchMode,
  folderScope,
  notificationTopics,
  compact,
  onToggleStream,
  onTopicCreated,
}: Readonly<{
  stream: MessengerSidebarStreamItem;
  expanded: boolean;
  activeStreamUuid: string | null;
  activeTopicUuid: string | null;
  normalizedQuery: string;
  searchMode: boolean;
  folderScope: "selected" | "all";
  notificationTopics: MessengerTopicListItem[];
  compact: boolean;
  onToggleStream: (streamUuid: string) => void;
  onTopicCreated: (streamUuid: string, topicUuid: string) => void;
}>): React.ReactElement {
  useTranslation();
  React.useContext(SidebarCalendarContext);
  const navigate = useNavigate();
  const chatClickAction = useSettingsStore((s) => s.chatClickAction);
  const opensLatestTopic = chatClickAction === "latestTopic";
  // Highlight follows the visible active location (collapsed topic → stream card).
  const isActive = isWorkspaceSidebarStreamHighlighted({
    streamUuid: stream.streamUuid,
    expanded,
    activeStreamUuid,
    activeTopicUuid,
  });
  const rowClass = sidebarChatRowLinkClass(compact, "stream");
  const avatarSize = compact ? "sm" : "md";
  // Highlight only the active route — never “expanded”.
  const rowSurfaceClass = sidebarRowClass(isActive);
  const isDirectPrivate = stream.uiKind === "directPrivate";
  const avatarLabel = stream.title.slice(0, 1);
  const avatarContent = stream.encryption ? (
    <span role="img" aria-label={t("e2ee.protectedChat")}>
      <Icon name="chatLock" size={24} className="text-text-primary" />
    </span>
  ) : (
    avatarLabel
  );
  const title = stream.title;
  const statusEmoji = isDirectPrivate ? (stream.statusEmoji ?? null) : null;
  const statusText =
    isDirectPrivate && stream.statusText != null && stream.statusText.trim().length > 0
      ? stream.statusText.trim()
      : null;
  const isMuted = isWorkspaceStreamFullyMuted(
    stream.notificationMode,
    notificationTopics.map((topic) => topic.notificationMode),
  );
  const displayedUnread = resolveWorkspaceDisplayedUnread(stream);
  const handleStreamLinkClick = () =>
    toggleWorkspaceStreamFromLink({
      searchMode,
      expanded,
      streamUuid: stream.streamUuid,
      onToggleStream,
    });
  const config = {
    general: {
      to: stream.route,
      onClick: handleStreamLinkClick,
      avatarAriaLabel: undefined,
      showAvatar: !compact,
      linkClass: "",
    },
    latestTopic: {
      to: stream.preview?.route ?? stream.route,
      onClick: undefined,
      avatarAriaLabel: `${t("chat.generalChat")}: ${title}`,
      showAvatar: true,
      linkClass: "after:absolute after:inset-0 after:rounded-[inherit]",
    },
  }[chatClickAction];
  const expandChevron = resolveWorkspaceStreamExpandChevron({
    searchMode,
    hasTopics: stream.topics.length > 0,
    expanded,
    streamUuid: stream.streamUuid,
    onToggleStream,
  });

  return (
    <div
      className={SIDEBAR_STREAM_GROUP_CLASS}
      data-sidebar-pinned-card={stream.pinnedAt != null ? "" : undefined}
    >
      <WorkspaceStreamContextMenu
        stream={stream}
        folderScope={folderScope}
        onTopicCreated={onTopicCreated}
        below={
          expanded
            ? () => (
                <WorkspaceSidebarTopics
                  stream={stream}
                  activeTopicUuid={activeTopicUuid}
                  normalizedQuery={normalizedQuery}
                  searchMode={searchMode}
                  compact={compact}
                />
              )
            : undefined
        }
      >
        <div
          data-sidebar-conversation-row
          className={`relative isolate ${rowClass} w-full ${rowSurfaceClass} ${isMuted ? "opacity-70" : ""}`}
        >
          {config.showAvatar && (
            <Link
              to={stream.route}
              aria-label={config.avatarAriaLabel}
              title={`${t("chat.generalChat")}: ${title}`}
              className="group/avatar relative z-10 shrink-0 self-start rounded-full focus-visible:outline-none"
              onClick={handleStreamLinkClick}
            >
              {isDirectPrivate ? (
                <WorkspaceAvatar
                  size={avatarSize}
                  interactive
                  avatarUrn={stream.avatarUrl}
                  presence={stream.presence ?? null}
                >
                  {avatarContent}
                </WorkspaceAvatar>
              ) : (
                <Avatar
                  size={avatarSize}
                  interactive
                  style={{ backgroundColor: resolveAvatarBackgroundColor(stream.color) }}
                >
                  {avatarContent}
                </Avatar>
              )}
            </Link>
          )}
          <div className={sidebarChatRowBodyClass(compact)}>
            {/* Stretch the topic link across the card; avatar and chevron stay above it. */}
            <Link
              to={config.to}
              data-sidebar-search-item
              onKeyDown={moveWorkspaceSidebarSearchFocus}
              onClick={(event) => {
                config.onClick?.();
                if (!isNonPointerActivation(event)) return;
                event.preventDefault();
                const defaultTopic = notificationTopics.find((topic) => topic.isDefault);
                const target =
                  !stream.encryption && config.to === stream.route
                    ? (defaultTopic?.route ?? config.to)
                    : config.to;
                navigate(target, { state: { focusComposer: true } });
              }}
              className={`block min-w-0 rounded-md ${config.linkClass}`}
            >
              <SidebarChatTitleWithStatus
                title={title}
                statusEmoji={statusEmoji}
                statusText={statusText}
              />
            </Link>
            {!compact &&
              stream.preview?.route != null &&
              (opensLatestTopic ? (
                <div className={SIDEBAR_STREAM_PREVIEW_LINK_CLASS}>
                  <WorkspaceSidebarMessagePreview preview={stream.preview} />
                </div>
              ) : (
                <Link to={stream.preview.route} className={SIDEBAR_STREAM_PREVIEW_LINK_CLASS}>
                  <WorkspaceSidebarMessagePreview preview={stream.preview} />
                </Link>
              ))}
          </div>
          <SidebarChatRowMeta
            compact={compact}
            isPinned={stream.pinnedAt != null}
            unreadCount={displayedUnread?.count ?? 0}
            unreadBadgeVariant={displayedUnread?.passive === true ? "muted" : "unread"}
            hasMention={stream.hasUnreadPersonalMention}
            time={formatWorkspaceMessageTime(stream.lastMessageCreatedAt)}
            notificationIndicator={
              stream.notificationMode == null ? null : (
                <WorkspaceStreamNotificationModeIndicator mode={stream.notificationMode} />
              )
            }
            expandChevron={expandChevron}
          />
        </div>
      </WorkspaceStreamContextMenu>
    </div>
  );
});

type WorkspaceSidebarRenderStreams = (
  items: MessengerSidebarStreamItem[],
  forceSearchExpansion: boolean,
  folderScope: "selected" | "all",
) => React.ReactNode;

function renderWorkspaceSidebarStreamLists(input: {
  searchMode: boolean;
  mutedChatsLast: boolean;
  loading: boolean;
  streams: MessengerSidebarStreamItem[];
  activeStreamUuid: string | null;
  displayedStreamCount: number;
  selectedFolderIsAll: boolean;
  compact: boolean;
  searchProjection: WorkspaceSidebarSearchProjection;
  renderStreams: WorkspaceSidebarRenderStreams;
}): React.ReactNode {
  if (!input.searchMode) {
    if (input.streams.length === 0) return null;
    const now = Date.now();
    const visible: MessengerSidebarStreamItem[] = [];
    const collapsed: MessengerSidebarStreamItem[] = [];
    for (const stream of input.streams) {
      if (
        stream.streamUuid !== input.activeStreamUuid &&
        shouldCollapseSidebarChat(stream, now, input.mutedChatsLast)
      ) {
        collapsed.push(stream);
      } else {
        visible.push(stream);
      }
    }

    return (
      <div className="space-y-0.5 px-2">
        {input.renderStreams(visible, false, "selected")}
        {collapsed.length > 0 && (
          <details className="group space-y-0.5">
            <summary
              className={`${sidebarTopicShowMoreButtonClass(input.compact)} ${SIDEBAR_CARD_RADIUS_CLASS} list-none [&::-webkit-details-marker]:hidden`}
            >
              <span className="flex-1 text-left">
                {input.mutedChatsLast
                  ? t("sidebar.inactiveAndMutedChats")
                  : t("sidebar.inactiveChats")}
              </span>
              <Icon name="chevron-down" size={16} className="shrink-0 group-open:rotate-180" />
            </summary>
            {input.renderStreams(collapsed, false, "selected")}
          </details>
        )}
      </div>
    );
  }
  if (input.displayedStreamCount === 0) return null;

  return (
    <div className="space-y-0.5 px-2" data-sidebar-search-results>
      {input.searchProjection.localStreams.length > 0
        ? input.renderStreams(input.searchProjection.localStreams, true, "selected")
        : null}
      {!input.loading &&
      !input.selectedFolderIsAll &&
      input.searchProjection.localStreams.length === 0 &&
      input.searchProjection.globalStreams.length > 0 ? (
        <p className="px-2 py-2 text-xs text-text-muted" role="status">
          {t("sidebar.noMatchesInFolder")}
        </p>
      ) : null}
      {!input.selectedFolderIsAll &&
      input.searchProjection.localStreams.length > 0 &&
      input.searchProjection.globalStreams.length > 0 ? (
        <div
          className="flex items-center gap-2 px-2 pb-1 pt-3"
          role="separator"
          aria-label={t("sidebar.allFoldersResults")}
        >
          <div className="bg-border-subtle/70 h-px flex-1" />
          <SectionLabel tone="muted" as="span">
            {t("sidebar.allFoldersResults")}
          </SectionLabel>
          <div className="bg-border-subtle/70 h-px flex-1" />
        </div>
      ) : null}
      {input.searchProjection.globalStreams.length > 0
        ? input.renderStreams(input.searchProjection.globalStreams, true, "all")
        : null}
    </div>
  );
}

export const WorkspaceSidebar: React.FC<WorkspaceSidebarProps> = ({
  searchRef,
  streams,
  allStreams = streams,
  loading,
  error,
  activityCounts,
  workspaceStreamCount,
  selectedFolderSystemType = null,
  activityPanelBottomSlot,
  onOpenCreateChat,
}) => {
  const calendarDay = useSidebarCalendarDay();
  const location = useLocation();
  const navigate = useNavigate();
  const rightDrawer = useRightDrawer();
  const showAllChatsTemporarily = useSidebarConfigStore((s) => s.showAllChatsTemporarily);
  const activityOpen = useSidebarConfigStore((s) => s.activityOpen);
  const setActivityOpen = useSidebarConfigStore((s) => s.setActivityOpen);
  const createChatOpen = useSidebarConfigStore((s) => s.createChatOpen);
  const setCreateChatOpen = useSidebarConfigStore((s) => s.setCreateChatOpen);
  const expandedStreamUuids = useSidebarConfigStore((s) => s.expandedStreamUuids);
  const toggleExpandedStreamUuid = useSidebarConfigStore((s) => s.toggleExpandedStreamUuid);
  const searchQuery = useSidebarConfigStore((s) => s.searchQuery);
  const setSearchQuery = useSidebarConfigStore((s) => s.setSearchQuery);
  const compact = useSettingsStore((s) => s.chatListDensity === "compact");
  const mutedChatsLast = useSettingsStore((s) => s.mutedChatsLast);
  const routeMatch = useMemo(
    () => parseWorkspaceMessengerRoute(location.pathname),
    [location.pathname],
  );
  // Active rows are matched by Workspace UUIDs from the URL, not old Zulip slugs or ids.
  const activeStreamUuid =
    routeMatch?.kind === "stream" || routeMatch?.kind === "topic" ? routeMatch.streamUuid : null;
  const activeTopicUuid = routeMatch?.kind === "topic" ? routeMatch.topicUuid : null;
  const normalizedQuery = useMemo(() => normalizeSidebarSearchQuery(searchQuery), [searchQuery]);
  const searchMode = normalizedQuery.length > 0;
  const selectedFolderIsAll = selectedFolderSystemType === "all";
  const searchProjection = useMemo(
    () =>
      projectWorkspaceSidebarSearch({
        localStreams: streams,
        allStreams,
        normalizedQuery,
        selectedFolderSystemType,
      }),
    [allStreams, normalizedQuery, selectedFolderSystemType, streams],
  );
  const displayedStreamCount = searchMode
    ? searchProjection.localStreams.length + searchProjection.globalStreams.length
    : streams.length;
  const localStreamsByUuid = useMemo(
    () => new Map(streams.map((stream) => [stream.streamUuid, stream])),
    [streams],
  );
  const allStreamsByUuid = useMemo(
    () => new Map(allStreams.map((stream) => [stream.streamUuid, stream])),
    [allStreams],
  );
  const emptyState = useMemo(
    () =>
      resolveWorkspaceSidebarEmptyState({
        normalizedQuery,
        workspaceStreamCount,
        selectedFolderSystemType,
      }),
    [normalizedQuery, selectedFolderSystemType, workspaceStreamCount],
  );
  const hasSpecificEmptyContext = normalizedQuery.length > 0 || workspaceStreamCount > 0;
  const showNonBlockingError =
    error != null && (displayedStreamCount > 0 || hasSpecificEmptyContext);
  const showBlockingError = error != null && displayedStreamCount === 0 && !hasSpecificEmptyContext;
  const showEmptyState =
    !loading && displayedStreamCount === 0 && (error == null || hasSpecificEmptyContext);
  const handleToggleActivity = useCallback(
    () => setActivityOpen(!activityOpen),
    [activityOpen, setActivityOpen],
  );
  const handleOpenCreateChat = useCallback(() => {
    setCreateChatOpen(true);
  }, [setCreateChatOpen]);
  const handleWorkspaceStreamCreated = useCallback(
    (streamUuid: string, encryption?: boolean) => {
      if (routeMatch == null) return;
      setCreateChatOpen(false);
      if (encryption === true) {
        showAllChatsTemporarily();
        setSearchQuery("");
        setActivityOpen(false);
      }
      void navigate(
        workspaceMessengerStreamRoute({
          orgId: routeMatch.orgId,
          projectId: routeMatch.projectId,
          streamUuid,
        }),
      );
      if (encryption === true) {
        if (rightDrawer?.openInfo != null) rightDrawer.openInfo();
        else rightDrawer?.setOpen(true);
      }
    },
    [
      navigate,
      routeMatch,
      setCreateChatOpen,
      showAllChatsTemporarily,
      setSearchQuery,
      setActivityOpen,
      rightDrawer,
    ],
  );
  const handleWorkspaceTopicCreated = useCallback(
    (streamUuid: string, topicUuid: string) => {
      if (routeMatch == null) return;
      setCreateChatOpen(false);
      void navigate(
        workspaceMessengerTopicRoute({
          orgId: routeMatch.orgId,
          projectId: routeMatch.projectId,
          streamUuid,
          topicUuid,
        }),
      );
    },
    [navigate, routeMatch, setCreateChatOpen],
  );
  const renderStreams = useCallback(
    (
      items: MessengerSidebarStreamItem[],
      forceSearchExpansion: boolean,
      folderScope: "selected" | "all",
    ) =>
      items.map((stream, index) => {
        const sourceStream =
          (folderScope === "all" ? allStreamsByUuid : localStreamsByUuid).get(stream.streamUuid) ??
          stream;
        return (
          <React.Fragment key={stream.id}>
            {!forceSearchExpansion &&
              stream.pinnedAt == null &&
              items[index - 1]?.pinnedAt != null && (
                <div role="separator" className="px-2 py-1">
                  <div className="bg-border-subtle/70 h-px" />
                </div>
              )}
            <WorkspaceSidebarStreamRow
              stream={stream}
              expanded={
                forceSearchExpansion
                  ? stream.topics.length > 0
                  : expandedStreamUuids.includes(stream.streamUuid)
              }
              activeStreamUuid={activeStreamUuid}
              activeTopicUuid={activeTopicUuid}
              normalizedQuery={normalizedQuery}
              searchMode={forceSearchExpansion}
              folderScope={folderScope}
              notificationTopics={sourceStream.topics}
              compact={compact}
              onToggleStream={toggleExpandedStreamUuid}
              onTopicCreated={handleWorkspaceTopicCreated}
            />
          </React.Fragment>
        );
      }),
    [
      activeStreamUuid,
      activeTopicUuid,
      allStreamsByUuid,
      compact,
      expandedStreamUuids,
      handleWorkspaceTopicCreated,
      localStreamsByUuid,
      normalizedQuery,
      toggleExpandedStreamUuid,
    ],
  );

  return (
    <SidebarCalendarContext.Provider value={calendarDay}>
      <aside
        className="flex min-h-0 w-full min-w-0 flex-shrink-0 overflow-hidden rounded-lg bg-bg-elevated"
        data-focus-zone="sidebar"
        role="navigation"
        aria-label="Chat list"
      >
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <SidebarSearchHeader
            searchRef={searchRef}
            searchQuery={searchQuery}
            onSearchQueryChange={setSearchQuery}
            onOpenCreateChat={onOpenCreateChat ?? handleOpenCreateChat}
          />
          <ScrollArea className="flex-1" data-sidebar-scroll>
            {!searchMode && (
              <WorkspaceSidebarActivity
                open={activityOpen}
                onToggle={handleToggleActivity}
                counts={activityCounts}
              />
            )}
            {activityPanelBottomSlot != null && (
              <>
                {activityPanelBottomSlot}
                <div className="my-2">
                  <div className="bg-border-subtle/70 h-px" />
                </div>
              </>
            )}
            {loading && displayedStreamCount === 0 ? (
              <div className="px-3 py-4">
                <div
                  className="bg-bg-elevated/40 flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border-subtle px-3 py-6 text-center"
                  role="status"
                  aria-live="polite"
                  aria-busy="true"
                >
                  <Spinner size="lg" className="shrink-0" />
                  <p className="text-sm text-text-muted">{t("app.loading")}</p>
                </div>
              </div>
            ) : null}
            {showBlockingError ? (
              <div className="px-3 py-4">
                <div className="bg-bg-elevated/40 flex flex-col items-center gap-2 rounded-lg border border-dashed border-border-subtle px-3 py-5 text-center">
                  <Icon name="info" size={18} className="text-notice-base" />
                  <p className="text-sm font-medium text-text-primary">{t("app.error")}</p>
                  <p className="max-w-[220px] text-xs text-text-muted">{error}</p>
                </div>
              </div>
            ) : null}
            {showNonBlockingError ? (
              <div className="px-3 pb-2">
                <div className="bg-bg-elevated/60 flex items-start gap-2 rounded-lg border border-border-subtle px-3 py-2">
                  <Icon name="info" size={16} className="mt-0.5 shrink-0 text-notice-base" />
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-text-primary">
                      {t("sidebar.partialLoadError")}
                    </p>
                    <p className="truncate text-xs text-text-muted">{error}</p>
                  </div>
                </div>
              </div>
            ) : null}
            {showEmptyState ? (
              <div className="px-3 py-4">
                <div className="bg-bg-elevated/40 flex flex-col items-center gap-2 rounded-lg border border-dashed border-border-subtle px-3 py-5 text-center">
                  <Icon name="chatBubble" size={18} className="text-text-muted" />
                  <p className="text-sm font-medium text-text-primary">{emptyState.title}</p>
                  <p className="max-w-[220px] text-xs text-text-muted">{emptyState.hint}</p>
                </div>
              </div>
            ) : null}
            {renderWorkspaceSidebarStreamLists({
              searchMode,
              mutedChatsLast,
              loading,
              streams,
              activeStreamUuid,
              displayedStreamCount,
              selectedFolderIsAll,
              compact,
              searchProjection,
              renderStreams,
            })}
          </ScrollArea>
          <WorkspaceAudioBar sidebar />
          <WorkspaceCallSidebar />
          <CreateChatDialog
            open={createChatOpen}
            onOpenChange={setCreateChatOpen}
            visibleTabs={WORKSPACE_CREATE_CHAT_VISIBLE_TABS}
            onNavigateWorkspaceStream={handleWorkspaceStreamCreated}
            onNavigateWorkspaceTopic={handleWorkspaceTopicCreated}
            onChannelCreated={() => setCreateChatOpen(false)}
          />
        </div>
      </aside>
    </SidebarCalendarContext.Provider>
  );
};
