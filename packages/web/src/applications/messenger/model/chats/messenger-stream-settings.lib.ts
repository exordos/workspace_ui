import { isLaterMessageTimestamp } from "~/shared/lib/workspace-messenger-message-time";
import type { MessengerStream } from "../messenger.types";

export function editableStreamKeySharing(
  stream: MessengerStream | undefined,
  userUuid: string | undefined,
): boolean | undefined {
  return stream?.encryption === true && stream.ownerUuid === userUuid
    ? stream.allowKeySharingByHolders
    : undefined;
}

export function canEditStreamAvatar(
  stream: MessengerStream,
  runtime: { projectId: string; userUuid: string },
): boolean {
  return (
    stream.avatarUrn !== undefined &&
    stream.userUuid === runtime.userUuid &&
    stream.projectId === runtime.projectId &&
    (stream.role === "owner" || stream.role === "administrator") &&
    !stream.isArchived &&
    !stream.isPrivate &&
    stream.directUserUuid == null &&
    !stream.providerIdentity?.startsWith("dm:")
  );
}

export function isNewerStreamSetting(
  confirmedAt: string | undefined,
  incomingUpdatedAt: string,
): boolean {
  // Message activity can advance stream.updatedAt independently of stream metadata.
  return confirmedAt !== undefined && isLaterMessageTimestamp(confirmedAt, incomingUpdatedAt);
}

export function preserveConfirmedStreamSettings(
  snapshot: MessengerStream,
  current: MessengerStream | undefined,
): MessengerStream {
  if (current == null) return snapshot;
  let result = snapshot;
  if (
    current.allowKeySharingByHolders !== undefined &&
    (snapshot.allowKeySharingByHolders === undefined ||
      isNewerStreamSetting(current.keySharingUpdatedAt, snapshot.updatedAt))
  ) {
    result = {
      ...result,
      allowKeySharingByHolders: current.allowKeySharingByHolders,
      keySharingUpdatedAt: current.keySharingUpdatedAt,
    };
  }
  if (
    current.avatarUrn !== undefined &&
    (snapshot.avatarUrn === undefined ||
      isNewerStreamSetting(current.avatarUpdatedAt, snapshot.updatedAt))
  ) {
    result = { ...result, avatarUrn: current.avatarUrn, avatarUpdatedAt: current.avatarUpdatedAt };
  }
  return result;
}
