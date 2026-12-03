import { isWorkspaceUuid } from "~/shared/lib/workspace-reference-urn.lib";
import {
  isMailFolder,
  isMailMessage,
  normalizeSentAt,
  type WorkspaceMailFolderDto,
  type WorkspaceMailMessageDto,
} from "./mail-resource.types";
import type { WorkspaceMessengerRawEventDto } from "./messenger.types";

type MailRealtimeChange =
  | {
      kind: "mail.folder.created" | "mail.folder.updated";
      snapshot: WorkspaceMailFolderDto;
    }
  | {
      kind:
        | "mail.message.created"
        | "mail.message.updated"
        | "mail.draft.created"
        | "mail.draft.updated";
      snapshot: WorkspaceMailMessageDto;
    }
  | {
      kind: "mail.folder.deleted" | "mail.message.deleted" | "mail.draft.deleted";
      snapshot: { uuid: string; folder_uuid?: string | null };
    };

export type WorkspaceMailRealtimeEvent = {
  type: "mail";
  project_id: string;
  user_uuid: string;
  epoch_version: number;
} & MailRealtimeChange;

export function decodeMailRealtimeChange(
  kind: unknown,
  snapshot: unknown,
  projectId: string,
): MailRealtimeChange | null {
  if (
    snapshot == null ||
    typeof snapshot !== "object" ||
    Array.isArray(snapshot) ||
    ("project_id" in snapshot && snapshot.project_id !== projectId)
  ) {
    return null;
  }

  switch (kind) {
    case "mail.folder.created":
    case "mail.folder.updated":
      return isMailFolder(snapshot) ? { kind, snapshot } : null;
    case "mail.message.created":
    case "mail.message.updated":
    case "mail.draft.created":
    case "mail.draft.updated":
      return isMailMessage(snapshot) && snapshot.draft === kind.startsWith("mail.draft.")
        ? { kind, snapshot }
        : null;
    case "mail.folder.deleted":
    case "mail.message.deleted":
    case "mail.draft.deleted": {
      const { uuid, folder_uuid } = snapshot as Record<string, unknown>;
      return isWorkspaceUuid(uuid) && (folder_uuid == null || isWorkspaceUuid(folder_uuid))
        ? { kind, snapshot: folder_uuid === undefined ? { uuid } : { uuid, folder_uuid } }
        : null;
    }
    default:
      return null;
  }
}

export function normalizeWorkspaceMailEvent(
  event: WorkspaceMessengerRawEventDto,
): WorkspaceMailRealtimeEvent | null {
  const { action, object_type, payload, project_id, user_uuid, epoch_version } = event;
  if (
    event.schema_version !== 1 ||
    !object_type.startsWith("mail_") ||
    payload.kind !== `mail.${object_type.slice(5)}.${action}`
  ) {
    return null;
  }
  const change = decodeMailRealtimeChange(
    payload.kind,
    normalizeSentAt(payload.snapshot),
    project_id,
  );
  return change != null && change.snapshot.uuid === payload.uuid
    ? { type: "mail", project_id, user_uuid, epoch_version, ...change }
    : null;
}
