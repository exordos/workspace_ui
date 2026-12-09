import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "~/i18n/i18n";
import type { WorkspaceMailMessageFlag } from "~/shared/api/mail-messages.api";
import { toast } from "~/shared/lib/toast/toast";
import { Button } from "~/shared/ui/button";
import { MailActions } from "./mail-actions.ui";
import type { MailActionId } from "./mail-actions.ui";
import type { createMailMessageActions } from "../../model/messages/mail-message-actions.model";
import type {
  createMailMessages,
  MailMessageRecord,
} from "../../model/messages/mail-messages.model";

const flagActions: readonly MailActionId[] = ["toggleRead", "toggleStar"];
type FolderCommand = Parameters<ReturnType<typeof createMailMessageActions>["changeFolder"]>[1];
type RunBatch = ReturnType<typeof createMailMessageActions>["runBatch"];
type BatchResult = NonNullable<Awaited<ReturnType<RunBatch>>>;

interface BatchStatus {
  runtimeGeneration: number;
  subjects: ReadonlyMap<string, string>;
  result?: BatchResult;
}

export function useMailActionProps(
  messages: Pick<ReturnType<typeof createMailMessages>, "getMessage">,
  actions: ReturnType<typeof createMailMessageActions>,
  selectedIds: ReadonlySet<string>,
  record: MailMessageRecord | null,
  activeMessageUuid: string | null,
  runtimeGeneration: number,
  onBack?: () => void,
) {
  const { t } = useTranslation();
  const [batchStatus, setBatchStatus] = useState<BatchStatus>();
  const pendingActionIds = useSyncExternalStore(actions.subscribe, actions.getPending);
  const batch = batchStatus?.runtimeGeneration === runtimeGeneration ? batchStatus : undefined;
  const batchPending = batch != null && batch.result == null;
  const readerId = record?.message.uuid;
  const readableMessageUuid = record?.message.draft === false ? record.message.uuid : null;
  const unread = record?.message.read === false;
  const handledReaderMessage = useRef<string | null>(null);

  useEffect(() => {
    if (handledReaderMessage.current !== activeMessageUuid) handledReaderMessage.current = null;
    if (
      activeMessageUuid == null ||
      activeMessageUuid !== readableMessageUuid ||
      handledReaderMessage.current != null
    )
      return;
    // A later manual unread action must survive until the reader is opened again.
    handledReaderMessage.current = activeMessageUuid;
    if (unread) void actions.setFlag(activeMessageUuid, "read", true);
  }, [actions, activeMessageUuid, readableMessageUuid, unread]);

  function nextValue(ids: readonly string[], flag: WorkspaceMailMessageFlag) {
    return ids.some((id) => messages.getMessage(id)?.message[flag] === false);
  }

  function actionLabels(ids: readonly string[]) {
    return {
      toggleRead: t(nextValue(ids, "read") ? "mail.actions.markRead" : "mail.actions.markUnread"),
      toggleStar: t(nextValue(ids, "starred") ? "mail.actions.star" : "mail.actions.unstar"),
      reportSpam: t("mail.actions.moveToSpam"),
      delete: t("mail.actions.trash"),
    };
  }

  function showBatch(run: () => ReturnType<RunBatch>, subjects: BatchStatus["subjects"]) {
    const pending = { runtimeGeneration, subjects };
    setBatchStatus(pending);
    void run().then((result) => {
      setBatchStatus((current) => {
        if (current !== pending) return current;
        return result == null ? undefined : { ...pending, result };
      });
    });
  }

  function applyCommand(ids: readonly string[], command: Parameters<RunBatch>[1]) {
    const first = ids[0];
    if (first == null) return;
    if (ids.length > 1) {
      if (batchPending) return;
      const subjects = new Map(
        ids.map((uuid) => {
          const subject = messages.getMessage(uuid)?.message.subject;
          return [uuid, subject == null || subject === "" ? t("mail.list.noSubject") : subject];
        }),
      );
      showBatch(() => actions.runBatch(ids, command), subjects);
      return;
    }
    const operation =
      command.type === "flag"
        ? actions.setFlag(first, command.flag, command.value)
        : actions.changeFolder(first, command);
    void operation.then((success) => {
      if (success === false) {
        toast.error(
          t(
            command.type === "flag" ? "mail.actions.flagFailed" : "mail.actions.changeFolderFailed",
          ),
        );
      }
    });
  }

  function getFolderControls(ids: readonly string[]) {
    const commands = new Map<MailActionId, FolderCommand>();
    const [available, ...others] = ids.map(actions.getFolderActions);
    if (available == null || others.some((target) => target == null)) return { commands };
    const otherDestinationIds = others.map((target) =>
      target?.destinations.map(({ uuid }) => uuid),
    );
    const destinations = available.destinations.filter(({ uuid }) =>
      otherDestinationIds.every((ids) => ids?.includes(uuid)),
    );

    if (available.canTrash && others.every((target) => target?.canTrash))
      commands.set("delete", { type: "trash" });
    if (available.inTrash && others.every((target) => target?.inTrash))
      commands.set("restore", { type: "restore" });
    if (available.canDelete && others.every((target) => target?.canDelete))
      commands.set("deleteForever", { type: "delete" });
    const archive = destinations.find(({ kind }) => kind === "archive");
    const spam = destinations.find(({ kind }) => kind === "spam");
    if (archive != null) commands.set("archive", { type: "move", folderUuid: archive.uuid });
    if (spam != null) commands.set("reportSpam", { type: "move", folderUuid: spam.uuid });
    return {
      commands,
      move: {
        folders: destinations
          .filter(({ kind }) => kind !== "trash")
          .map(({ uuid: id, name, kind }) => ({
            id,
            label: kind === "custom" ? name : t(`mail.sidebar.folders.${kind}`),
          })),
        onSelect: (folderUuid: string) => applyCommand(ids, { type: "move", folderUuid }),
      },
    };
  }

  function onAction(action: MailActionId, ids: readonly string[]) {
    if (action !== "toggleRead" && action !== "toggleStar") {
      const folderCommand = getFolderControls(ids).commands.get(action);
      if (folderCommand != null) applyCommand(ids, folderCommand);
      return;
    }
    const flag = action === "toggleRead" ? "read" : "starred";
    applyCommand(ids, { type: "flag", flag, value: nextValue(ids, flag) });
  }

  const listIds = [...selectedIds];
  const list = getFolderControls(listIds);
  const reader = getFolderControls(readerId == null ? [] : [readerId]);
  const result = batch?.result;
  const failed = result == null ? [] : [...result.outcomes].filter(([, success]) => !success);
  const retry = result?.retry;
  const pendingNotice =
    batchPending && listIds.length === 0 ? (
      <p className="text-sm text-text-secondary" role="status">
        {t("mail.actions.pending")}
      </p>
    ) : undefined;
  return {
    listActions: {
      onAction,
      enabledActions: new Set([...flagActions, ...list.commands.keys()]),
      pendingActionIds,
      batchPending,
      batchNotice:
        batch == null || result == null ? (
          pendingNotice
        ) : (
          <div className="flex items-center gap-2 text-sm text-text-secondary">
            <p role="status">
              {t("mail.actions.batchResult", {
                completed: result.outcomes.size - failed.length,
                failed: failed.length,
              })}
              {failed.length === 0
                ? null
                : ` ${failed.map(([uuid]) => batch.subjects.get(uuid)).join(", ")}`}
            </p>
            {retry == null ? null : (
              <Button
                type="button"
                size="sm"
                variant="neutral"
                appearance="outline"
                onClick={() => showBatch(retry, batch.subjects)}
              >
                {t("mail.actions.retryFailed")}
              </Button>
            )}
          </div>
        ),
      actionLabels: actionLabels(listIds),
      move: list.move,
    },
    readerActions:
      record == null || readerId == null ? undefined : (
        <MailActions
          key={readerId}
          onBack={onBack}
          onAction={(action) => onAction(action, [readerId])}
          enabledActions={new Set([...flagActions, ...reader.commands.keys()])}
          actionLabels={actionLabels([readerId])}
          move={reader.move}
          hasUnread={!record.message.read}
          pending={pendingActionIds.has(readerId)}
        />
      ),
  };
}
