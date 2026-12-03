import { createStore } from "zustand/vanilla";
import type { WorkspaceRuntimeContextGetter } from "~/platform/sessions/workspace-runtime.lib";
import {
  changeMessageFolder,
  deleteMessage,
  getMessage,
  setMessageFlag,
} from "~/shared/api/mail-messages.api";
import type {
  WorkspaceMailFolderAction,
  WorkspaceMailMessageDto,
  WorkspaceMailMessageFlag,
} from "~/shared/api/mail-messages.api";
import { MessengerApiError } from "~/shared/api/messenger-client";
import { captureMailRequestContext } from "../mail-request-context.lib";
import type { MailConfirmedChange } from "./mail-message-change.lib";
import type { createMailMessages } from "./mail-messages.model";
import type { createMailboxes } from "../mailboxes/mailboxes.model";

type FolderCommand = WorkspaceMailFolderAction | { type: "delete" };
type MessageCommand =
  | FolderCommand
  | { type: "flag"; flag: WorkspaceMailMessageFlag; value: boolean };
type MailRequest = NonNullable<ReturnType<typeof captureMailRequestContext>>;
interface MailBatchResult {
  outcomes: ReadonlyMap<string, boolean>;
  retry?: () => Promise<MailBatchResult | undefined>;
}

const batchConcurrency = 2;

function isSameMessage(message: WorkspaceMailMessageDto, source: WorkspaceMailMessageDto) {
  return (
    message.uuid === source.uuid &&
    message.project_id === source.project_id &&
    message.external_account_uuid === source.external_account_uuid &&
    !message.draft
  );
}

export function createMailMessageActions(
  messages: Pick<ReturnType<typeof createMailMessages>, "captureConfirmedMutation" | "getMessage">,
  mailboxes: Pick<ReturnType<typeof createMailboxes>, "getMailbox">,
  getRuntimeContext: WorkspaceRuntimeContextGetter,
  signal?: AbortSignal,
) {
  const pending = createStore<ReadonlySet<string>>(() => new Set());

  async function execute(
    source: WorkspaceMailMessageDto,
    run: (request: MailRequest) => Promise<MailConfirmedChange | null>,
  ) {
    const uuid = source.uuid;
    if (pending.getState().has(uuid)) return;
    const request = captureMailRequestContext(getRuntimeContext, signal);
    if (request == null || request.isInvalidated()) return;
    const apply = messages.captureConfirmedMutation();
    if (apply == null) return;

    pending.setState((current) => new Set(current).add(uuid), true);
    try {
      const change = await run(request);
      if (request.isInvalidated()) return;
      if (change == null) return false;
      await apply(change);
      return request.isInvalidated() ? undefined : true;
    } catch {
      return request.isInvalidated() ? undefined : false;
    } finally {
      pending.setState((current) => {
        const next = new Set(current);
        next.delete(uuid);
        return next;
      }, true);
    }
  }

  function getMessageFolderActions(message: WorkspaceMailMessageDto | undefined) {
    if (message == null || message.draft || message.external_account_uuid == null) return;
    const folders = mailboxes.getMailbox(message.external_account_uuid)?.folders;
    const current = folders?.find((folder) => folder.uuid === message.folder_uuid);
    if (current == null || folders == null) return;

    const queued = message.delivery_status === "queued";
    const inTrash = current.kind === "trash";
    return {
      inTrash,
      canTrash: !queued && !inTrash && folders.some(({ kind }) => kind === "trash"),
      canDelete: !queued && inTrash,
      destinations: folders.filter(
        ({ uuid: folderUuid, kind }) =>
          folderUuid !== current.uuid && (!queued || kind !== "trash"),
      ),
    };
  }

  function getFolderActions(uuid: string) {
    return getMessageFolderActions(messages.getMessage(uuid)?.message);
  }

  function isAllowed(message: WorkspaceMailMessageDto, action: MessageCommand) {
    if (action.type === "flag") return true;
    const available = getMessageFolderActions(message);
    if (available == null) return;
    switch (action.type) {
      case "move":
        return available.destinations.some(({ uuid }) => uuid === action.folderUuid);
      case "trash":
        return available.canTrash;
      case "restore":
        return available.inTrash;
      case "delete":
        return available.canDelete;
    }
  }

  function runCommand(
    source: WorkspaceMailMessageDto | undefined,
    action: MessageCommand,
    retry = false,
  ) {
    if (source == null) return Promise.resolve(undefined);
    const { uuid, external_account_uuid: mailboxUuid, folder_uuid: folderUuid } = source;
    const allowed = retry ? true : isAllowed(source, action);
    if (allowed !== true) return Promise.resolve(allowed);
    const deletion = { uuid, folderUuid, mailboxUuid: mailboxUuid ?? undefined };

    const confirmed = (message: WorkspaceMailMessageDto): MailConfirmedChange | null => {
      if (!isSameMessage(message, source)) return null;
      switch (action.type) {
        case "flag":
          return message[action.flag] === action.value ? { message } : null;
        case "move":
          return message.folder_uuid === action.folderUuid ? { message } : null;
        case "trash":
          return getMessageFolderActions(message)?.inTrash === true ? { message } : null;
        case "restore":
          return message.folder_uuid !== folderUuid ? { message } : null;
        case "delete":
          return null;
      }
    };

    const readCurrent = (workspaceOptions: MailRequest["workspaceOptions"]) =>
      getMessage(workspaceOptions, uuid).catch((error: unknown) => {
        if (action.type === "delete" && error instanceof MessengerApiError && error.status === 404)
          return null;
        throw error;
      });

    return execute(source, async ({ workspaceOptions, isInvalidated }) => {
      if (retry) {
        const current = await readCurrent(workspaceOptions);
        if (isInvalidated()) return null;
        if (current == null) return deletion;
        const change = confirmed(current);
        if (change != null) return change;
        if (!isSameMessage(current, source) || !isAllowed(current, action)) return null;
      }

      try {
        if (action.type === "delete") {
          await deleteMessage(workspaceOptions, uuid);
          return deletion;
        }
        const message =
          action.type === "flag"
            ? await setMessageFlag(workspaceOptions, uuid, action.flag, action.value)
            : await changeMessageFolder(workspaceOptions, uuid, action);
        return confirmed(message);
      } catch (error) {
        if (isInvalidated() || (error instanceof MessengerApiError && error.status < 500))
          throw error;
        // A lost response may follow a committed change.
        const current = await readCurrent(workspaceOptions);
        return current == null ? deletion : confirmed(current);
      }
    });
  }

  function setFlag(uuid: string, flag: WorkspaceMailMessageFlag, value: boolean) {
    return runCommand(messages.getMessage(uuid)?.message, { type: "flag", flag, value });
  }

  function changeFolder(uuid: string, action: FolderCommand) {
    return runCommand(messages.getMessage(uuid)?.message, action);
  }

  async function runBatch(uuids: readonly string[], action: MessageCommand) {
    const request = captureMailRequestContext(getRuntimeContext, signal);
    if (request == null) return;
    const command = { ...action };
    const targets = [...new Set(uuids)].map((uuid) => ({
      uuid,
      source: messages.getMessage(uuid)?.message,
    }));

    const run = async (
      remaining: typeof targets,
      previous?: ReadonlyMap<string, boolean>,
    ): Promise<MailBatchResult | undefined> => {
      const outcomes = new Map(previous);
      for (let offset = 0; offset < remaining.length; offset += batchConcurrency) {
        if (request.isInvalidated()) return;
        await Promise.all(
          remaining.slice(offset, offset + batchConcurrency).map(async ({ uuid, source }) => {
            const result = await runCommand(
              source ?? messages.getMessage(uuid)?.message,
              command,
              previous != null,
            );
            outcomes.set(uuid, result === true);
          }),
        );
      }
      if (request.isInvalidated()) return;
      const failed = remaining.filter(({ uuid }) => outcomes.get(uuid) !== true);
      return { outcomes, retry: failed.length === 0 ? undefined : () => run(failed, outcomes) };
    };

    return run(targets);
  }

  return {
    setFlag,
    changeFolder,
    runBatch,
    getFolderActions,
    subscribe: pending.subscribe,
    getPending: pending.getState,
  };
}
