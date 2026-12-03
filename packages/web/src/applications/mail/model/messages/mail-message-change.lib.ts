import type {
  WorkspaceMailMessageDto,
  WorkspaceMailMessageQuery,
} from "~/shared/api/mail-messages.api";
import type { MailMessageRecord } from "./mail-messages.model";

export type MailWindowScope = WorkspaceMailMessageQuery & { externalAccountUuid: string };
export type MailConfirmedChange =
  | { message: WorkspaceMailMessageDto; created?: true }
  | { uuid: string; folderUuid?: string; mailboxUuid?: string };

export interface MailMessageProjection {
  previous?: MailMessageRecord;
  record?: MailMessageRecord;
  needsRecheck: boolean;
}

export interface MailEventPosition {
  epochGeneration: string;
  epochVersion: number;
}

export function isReplayedMailEvent(
  previous: MailEventPosition | undefined,
  position: MailEventPosition,
): boolean {
  return (
    previous?.epochGeneration === position.epochGeneration &&
    previous.epochVersion >= position.epochVersion
  );
}

export function utcMailTimestamp(timestamp: string): string {
  // Date would truncate the last three fractional digits.
  return `${timestamp.slice(0, 19)}.${timestamp.slice(20, -1).padEnd(6, "0")}Z`;
}

export function isNewerMailRecord(
  incoming: MailMessageRecord | undefined,
  previous: MailMessageRecord | undefined,
): boolean {
  return (
    incoming != null &&
    previous != null &&
    utcMailTimestamp(incoming.message.updated_at) > utcMailTimestamp(previous.message.updated_at)
  );
}

export function compareMailMessageRecords(
  left: Pick<MailMessageRecord, "createdAtKey"> & { message: { uuid: string } },
  right: Pick<MailMessageRecord, "createdAtKey"> & { message: { uuid: string } },
): number {
  if (left.createdAtKey !== right.createdAtKey) {
    return left.createdAtKey > right.createdAtKey ? -1 : 1;
  }
  if (left.message.uuid === right.message.uuid) return 0;
  return left.message.uuid < right.message.uuid ? -1 : 1;
}

export function matchesMailWindow(message: WorkspaceMailMessageDto, query: MailWindowScope) {
  return (
    query.externalAccountUuid === message.external_account_uuid &&
    (query.folderUuid == null || query.folderUuid === message.folder_uuid) &&
    (query.read == null || query.read === message.read) &&
    (query.starred == null || query.starred === message.starred) &&
    (query.subject == null || query.subject === message.subject) &&
    (query.fromAddress == null || query.fromAddress === message.from_address)
  );
}

export function projectMailMessage(
  previous: MailMessageRecord | undefined,
  incoming: MailMessageRecord | undefined,
  previousFromEvent: boolean,
  event: MailEventPosition | undefined,
): MailMessageProjection {
  // An independent GET and the journal have no shared version. Keep the GET if the
  // event cannot establish a newer value and let a fresh detail GET resolve the conflict.
  if (
    event != null &&
    !previousFromEvent &&
    previous != null &&
    incoming != null &&
    utcMailTimestamp(incoming.message.updated_at) <=
      utcMailTimestamp(previous.message.updated_at) &&
    JSON.stringify(incoming.message) !== JSON.stringify(previous.message)
  ) {
    return { previous, record: previous, needsRecheck: true };
  }
  return { previous, record: incoming, needsRecheck: false };
}

export function mailMembershipChange({
  uuid,
  existing,
  previous,
  next,
  query,
  coverage,
  needsRecheck,
}: {
  uuid: string;
  existing: 0 | 1 | undefined;
  previous: MailMessageRecord | undefined;
  next: MailMessageRecord | undefined;
  query: MailWindowScope;
  coverage: {
    confirmedThrough: { uuid: string; createdAtKey: string } | null;
    nextPageMarker: string | null;
    gapBeforeUuid: string | null;
  } | null;
  needsRecheck: boolean;
}): { segment: 0 | 1 | undefined; invalidate: boolean } {
  const before = previous != null && matchesMailWindow(previous.message, query);
  const after = next != null && matchesMailWindow(next.message, query);
  if (!before && !after && existing == null) return { segment: undefined, invalidate: false };
  if (needsRecheck) return { segment: existing, invalidate: true };

  const boundary = coverage?.confirmedThrough;
  if (after) {
    if (existing != null && previous?.createdAtKey === next.createdAtKey)
      return { segment: existing, invalidate: false };
    if (
      coverage != null &&
      (coverage.nextPageMarker == null ||
        (boundary != null &&
          compareMailMessageRecords(next, { ...boundary, message: boundary }) <= 0))
    )
      return { segment: 0, invalidate: false };
    return { segment: existing, invalidate: true };
  }
  return {
    segment: undefined,
    invalidate:
      (coverage?.nextPageMarker != null && boundary?.uuid === uuid) ||
      (coverage?.gapBeforeUuid != null && coverage.gapBeforeUuid === uuid),
  };
}
