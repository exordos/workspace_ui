import type { MessengerStream, MessengerStreamBinding, MessengerUuid } from "../messenger.types";

interface StreamMemberBindings {
  readonly streamBindingsById: Readonly<Record<MessengerUuid, MessengerStreamBinding>>;
  readonly streamBindingIdsByStreamId: Readonly<Record<MessengerUuid, readonly MessengerUuid[]>>;
  readonly streamBindingsLoadedByStreamId: Readonly<Record<MessengerUuid, true>>;
}

interface StreamMemberCatalog {
  readonly ownerKey: string | null;
  readonly streamsById: Readonly<Record<MessengerUuid, MessengerStream>>;
}

export type WorkspaceStreamMemberAddRestriction = "not-stream-owner" | "private-stream";

// Derive the set from a snapshot. A partial member list cannot establish absence.
export function selectWorkspaceStreamMemberUuids(
  catalog: StreamMemberBindings,
  streamUuid: MessengerUuid | null | undefined,
): ReadonlySet<MessengerUuid> | null {
  if (streamUuid == null || streamUuid.length === 0) return null;
  if (catalog.streamBindingsLoadedByStreamId[streamUuid] !== true) return null;

  const memberUuids = new Set<MessengerUuid>();
  for (const bindingUuid of catalog.streamBindingIdsByStreamId[streamUuid] ?? []) {
    const userUuid = catalog.streamBindingsById[bindingUuid]?.userUuid;
    if (userUuid != null && userUuid.length > 0) memberUuids.add(userUuid);
  }
  return memberUuids;
}

export function getWorkspaceStreamMemberAddRestriction(
  catalog: StreamMemberCatalog,
  streamUuid: MessengerUuid | null,
  ownerKey: string | null,
  currentUserUuid: MessengerUuid | undefined,
): WorkspaceStreamMemberAddRestriction | null {
  const stream = streamUuid == null ? undefined : catalog.streamsById[streamUuid];
  if (
    ownerKey == null ||
    currentUserUuid == null ||
    catalog.ownerKey !== ownerKey ||
    stream?.ownerUuid !== currentUserUuid
  ) {
    return "not-stream-owner";
  }
  return stream.isPrivate ? "private-stream" : null;
}
