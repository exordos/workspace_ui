import { useRef, useState } from "react";
import { useTranslation } from "~/i18n/i18n";
import { AppDialog, AppDialogFormFooter } from "~/shared/ui/app-dialog";
import { AppTooltip } from "~/shared/ui/app-tooltip";
import { Button } from "~/shared/ui/button";
import { DropdownMenu } from "~/shared/ui/dropdown-menu";
import { Icon } from "~/shared/ui/icon";
import type { IconName } from "~/shared/ui/icon";

/** Actions shared by selected messages and the open conversation. */
export type MailActionId =
  | "archive"
  | "toggleRead"
  | "reportSpam"
  | "delete"
  | "restore"
  | "deleteForever"
  | "toggleStar"
  | "reply"
  | "react"
  | "forward";

/** Action availability and dispatch for the current message or group. */
export interface MailActionsProps {
  onBack?: () => void;
  onAction?: (action: MailActionId) => void; // Dispatches UI intent for the current message or selection.
  enabledActions?: ReadonlySet<MailActionId>; // Omit when every action is available.
  disabledActions?: ReadonlySet<MailActionId>; // Contextual restrictions take precedence over availability.
  hasUnread?: boolean; // Shows an unread marker when any target is unread.
  selectedCount?: number;
  pending?: boolean;
  actionLabels?: Partial<Record<MailActionId, string>>; // Overrides labels for toggles with known state.
  move?: {
    folders: readonly { id: string; label: string }[];
    onSelect: (folderUuid: string) => void;
  };
  title?: string; // Accessible name for the action group.
  className?: string;
}

const leadingActions: readonly MailActionId[] = ["archive", "toggleRead", "reportSpam"];
const trailingActions: readonly MailActionId[] = ["toggleStar", "reply", "react", "forward"];

// Cropped assets use the drawn glyph size, while padded assets use the Figma icon frame size.
const actionIcons: Record<MailActionId, { name: IconName; size: number }> = {
  archive: { name: "archive", size: 28 },
  toggleRead: { name: "mail_activity", size: 28 },
  reportSpam: { name: "report", size: 28 },
  delete: { name: "delete", size: 18 },
  restore: { name: "repeat", size: 22 },
  deleteForever: { name: "delete", size: 18 },
  toggleStar: { name: "star_outline", size: 24 },
  reply: { name: "reply", size: 22 },
  react: { name: "sentiment_satisfied", size: 21 },
  forward: { name: "forward", size: 22 },
};

/** Present the archive and conversation action groups, wrapping at narrow desktop widths. */
export function MailActions({
  onBack,
  onAction,
  enabledActions,
  disabledActions,
  hasUnread,
  selectedCount = 1,
  pending,
  actionLabels,
  move,
  title,
  className = "",
}: Readonly<MailActionsProps>) {
  const { t } = useTranslation();
  const [moveOpen, setMoveOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const labelFor = (action: MailActionId) => actionLabels?.[action] ?? t(`mail.actions.${action}`);
  const isDisabled = (action: MailActionId) =>
    onAction == null ||
    pending === true ||
    disabledActions?.has(action) === true ||
    (enabledActions != null && !enabledActions.has(action));
  const renderAction = (action: MailActionId) => {
    const label = labelFor(action);
    const icon = <Icon {...actionIcons[action]} />;
    const destructive = action === "delete" || action === "deleteForever";
    return (
      <AppTooltip key={action} content={label} align="center" size="compact">
        <Button
          ref={action === "deleteForever" ? deleteButton : undefined}
          type="button"
          size="lg"
          variant="neutral"
          appearance="ghost"
          aria-label={label}
          disabled={isDisabled(action)}
          onClick={() => (action === "deleteForever" ? setConfirmDelete(true) : onAction?.(action))}
          className={`px-0! bg-bg-elevated! hover:bg-card-bg-active! size-10 shrink-0 ${destructive ? "text-danger! hover:text-danger!" : "text-text-primary!"}`}
        >
          {action === "toggleRead" && hasUnread ? (
            <span className="relative flex" aria-hidden="true">
              {icon}
              <span className="absolute right-px top-[3px] size-2 rounded-full bg-sidebar-unread" />
            </span>
          ) : (
            icon
          )}
        </Button>
      </AppTooltip>
    );
  };

  return (
    <div
      role="group"
      aria-label={title ?? t("mail.actions.label")}
      className={`flex min-w-0 items-center justify-between gap-2 ${className}`.trim()}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {onBack ? (
          <AppTooltip content={t("mail.reader.back")} align="center" size="compact">
            <Button
              type="button"
              size="lg"
              variant="neutral"
              appearance="ghost"
              aria-label={t("mail.reader.back")}
              onClick={onBack}
              className="px-0! bg-bg-elevated! hover:bg-card-bg-active! size-10 shrink-0"
            >
              {/* The source SVG draws only in the right half of its viewBox. */}
              <Icon
                name="chevron-right"
                size={20}
                className="relative left-[3px] rotate-180"
                aria-hidden="true"
              />
            </Button>
          </AppTooltip>
        ) : null}
        {leadingActions.map(renderAction)}
        {enabledActions?.has("restore") === true ? renderAction("restore") : null}
        {renderAction(enabledActions?.has("deleteForever") === true ? "deleteForever" : "delete")}
        {move == null || move.folders.length === 0 ? null : (
          <DropdownMenu
            open={moveOpen}
            onOpenChange={setMoveOpen}
            items={move.folders.map(({ id, label }) => ({
              type: "action",
              key: id,
              label,
              onSelect: () => move.onSelect(id),
            }))}
            trigger={
              <Button
                type="button"
                size="lg"
                variant="neutral"
                appearance="ghost"
                disabled={pending}
                aria-label={t("mail.actions.move")}
                className="px-0! bg-bg-elevated! hover:bg-card-bg-active! size-10 shrink-0"
              >
                <Icon name="folder_open" size={24} />
              </Button>
            }
          />
        )}
      </div>
      {pending ? (
        <span className="text-sm text-text-secondary" role="status">
          {t("mail.actions.pending")}
        </span>
      ) : null}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {trailingActions.map(renderAction)}
      </div>
      {confirmDelete ? (
        <AppDialog
          open
          onOpenChange={setConfirmDelete}
          title={t("mail.actions.deleteForever")}
          description={t(
            selectedCount > 1 ? "mail.actions.deleteSelectedConfirm" : "mail.actions.deleteConfirm",
            { count: selectedCount },
          )}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            deleteButton.current?.focus();
          }}
          footer={
            <AppDialogFormFooter
              cancelLabel={t("common.cancel")}
              submitLabel={t("mail.actions.deleteForever")}
              onCancel={() => setConfirmDelete(false)}
              onSubmit={() => {
                setConfirmDelete(false);
                onAction?.("deleteForever");
              }}
            />
          }
        >
          {null}
        </AppDialog>
      ) : null}
    </div>
  );
}
