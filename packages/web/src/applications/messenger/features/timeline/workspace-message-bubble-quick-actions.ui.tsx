import React from "react";
import type { MessengerMessage } from "~/applications/messenger/model/messenger.types";
import { t } from "~/i18n/i18n";
import { Button } from "~/shared/ui/button";
import { Icon } from "~/shared/ui/icon";
import type { IconName } from "~/shared/ui/icon";
import { WorkspaceMessageBubbleReaction } from "./workspace-message-bubble-reaction.ui";
import { subscribeWorkspaceMessageQuickReactionUsage } from "./workspace-message-quick-reaction-history.lib";
import {
  getWorkspaceMessageQuickReactions,
  getWorkspaceMessageQuickReactionsServerSnapshot,
} from "./workspace-message-quick-reactions.lib";
import type { WorkspaceMessageListActions } from "./workspace-message-list.types";

interface ReactionPanelProps {
  readonly message: MessengerMessage;
  readonly onToggle: NonNullable<WorkspaceMessageListActions["onToggleMessageReaction"]>;
}

function ReactionPanel({ message, onToggle }: ReactionPanelProps) {
  const quickReactions = React.useSyncExternalStore(
    subscribeWorkspaceMessageQuickReactionUsage,
    getWorkspaceMessageQuickReactions,
    getWorkspaceMessageQuickReactionsServerSnapshot,
  );
  const reactions = quickReactions.map(({ emojiName, labelKey, glyph }) => {
    const pending = message.pendingOwnReactionsByEmojiName?.[glyph];
    return {
      key: emojiName,
      label: t(labelKey, { emoji: glyph }),
      glyph,
      pressed:
        pending?.operation === "add" ||
        (pending?.operation !== "remove" && message.ownReactionUuidsByEmojiName[glyph] != null),
      pending: pending != null,
      onSelect: () => {
        void onToggle(message.uuid, glyph);
      },
    };
  });
  const first = reactions[0];
  return first ? <WorkspaceMessageBubbleReaction action={{ ...first, reactions }} /> : null;
}

export type WorkspaceMessageBubbleQuickActionsVisibility = "disabled" | "hover" | "always";

export interface WorkspaceMessageBubbleQuickActionsConfig {
  readonly message?: WorkspaceMessageBubbleQuickActionsVisibility;
  readonly missingKey?: WorkspaceMessageBubbleQuickActionsVisibility;
}

export interface WorkspaceMessageBubbleQuickAction {
  readonly key: string;
  readonly label: string;
  readonly icon?: IconName;
  readonly glyph?: string;
  readonly onSelect: () => void;
  readonly disabled?: boolean;
  readonly pending?: boolean;
  readonly pressed?: boolean;
  readonly showLabel?: boolean;
  readonly placement?: "top" | "corner";
  readonly reactions?: readonly WorkspaceMessageBubbleQuickAction[];
}

export interface WorkspaceMessageBubbleQuickActionsProps {
  readonly reactionPanel?: ReactionPanelProps;
  readonly actions: readonly WorkspaceMessageBubbleQuickAction[];
  readonly visibility?: WorkspaceMessageBubbleQuickActionsVisibility;
  readonly condition?: boolean;
  readonly isOwn?: boolean;
  readonly hoverRetained?: boolean;
}

// Mouse focus must not pin hover controls after the pointer leaves the message.
const HOVER_VISIBILITY =
  "opacity-0 group-hover/workspace-message-bubble:opacity-100 group-focus-visible/workspace-message-bubble:opacity-100 group-has-[:focus-visible]/workspace-message-bubble:opacity-100 has-[:focus-visible]:opacity-100 [@media(hover:none)]:opacity-100";
const HOVER_INTERACTIVITY =
  "pointer-events-none group-hover/workspace-message-bubble:pointer-events-auto group-focus-visible/workspace-message-bubble:pointer-events-auto group-has-[:focus-visible]/workspace-message-bubble:pointer-events-auto has-[:focus-visible]:pointer-events-auto [@media(hover:none)]:pointer-events-auto";

function retainLiftedReplyHitArea(event: React.PointerEvent<HTMLButtonElement>) {
  const button = event.currentTarget;
  const row = button.parentElement;
  const overlay = row?.parentElement;
  if (
    event.pointerType === "touch" ||
    !row ||
    overlay?.parentElement?.dataset.bookmarkSlot !== "inline"
  ) {
    return;
  }

  const restingTop = overlay.getBoundingClientRect().top + row.offsetTop + button.offsetTop;
  // With reduced motion the lift can already be gone when pointerenter fires.
  const enteredAboveRestingTop = event.clientY + 0.5 < restingTop;
  const isStillLifted = button.getBoundingClientRect().top + 0.5 < restingTop;
  button.toggleAttribute("data-lifted-reply-hit-area", enteredAboveRestingTop || isStillLifted);
}

export function WorkspaceMessageBubbleQuickActions({
  actions,
  reactionPanel,
  visibility = "hover",
  condition = true,
  isOwn = false,
  hoverRetained = false,
}: Readonly<WorkspaceMessageBubbleQuickActionsProps>): React.ReactElement | null {
  if (visibility === "disabled" || !condition || (actions.length === 0 && reactionPanel == null))
    return null;
  const waitingForHover = visibility === "hover" && !hoverRetained;

  const renderAction = (action: WorkspaceMessageBubbleQuickAction) => {
    return (
      <Button
        key={action.key}
        type="button"
        size="sm"
        variant="neutral"
        className={`min-w-0 !rounded-full shadow-md aria-pressed:bg-accent-soft aria-pressed:text-accent ${action.placement === "corner" ? "!h-6 !w-6 shrink-0 -translate-x-1/2 !px-0" : "!h-6 !px-2.5"}`}
        aria-label={action.label}
        aria-pressed={action.pressed}
        data-workspace-message-quick-action={action.key}
        title={action.label}
        disabled={action.disabled}
        loading={action.pending}
        leadingIcon={action.icon == null ? undefined : <Icon name={action.icon} size={16} />}
        onPointerEnter={action.key === "reply" ? retainLiftedReplyHitArea : undefined}
        onPointerLeave={
          action.key === "reply"
            ? (event) => event.currentTarget.removeAttribute("data-lifted-reply-hit-area")
            : undefined
        }
        onClick={(event) => {
          event.stopPropagation();
          action.onSelect();
        }}
      >
        {action.glyph == null || action.pending ? null : (
          <span aria-hidden="true" className="text-base leading-none">
            {action.glyph}
          </span>
        )}
        {(action.showLabel ?? action.glyph == null) ? (
          <span className="truncate whitespace-nowrap">{action.label}</span>
        ) : null}
      </Button>
    );
  };

  return (
    <div
      className={`pointer-events-none absolute inset-0 z-10 transition-opacity motion-reduce:transition-none ${waitingForHover ? HOVER_VISIBILITY : ""}`}
      data-workspace-message-quick-actions="true"
      data-visibility={visibility}
    >
      <div
        className={`absolute -top-3 flex w-max max-w-[calc(100vw-3rem)] items-center gap-1 ${isOwn ? "left-3" : "right-3"} ${waitingForHover ? HOVER_INTERACTIVITY : "pointer-events-auto"}`}
      >
        {actions.filter((action) => action.placement !== "corner").map(renderAction)}
      </div>
      <div
        className={`absolute -bottom-1 h-0 w-0 ${isOwn ? "left-0" : "right-0"} ${waitingForHover ? HOVER_INTERACTIVITY : "pointer-events-auto"}`}
      >
        {actions.filter((action) => action.placement === "corner").map(renderAction)}
        {reactionPanel && <ReactionPanel {...reactionPanel} />}
      </div>
    </div>
  );
}
