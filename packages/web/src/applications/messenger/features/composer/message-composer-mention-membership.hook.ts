import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  getWorkspaceStreamMemberAddRestriction,
  selectWorkspaceStreamConversationUiKind,
  selectWorkspaceStreamMemberUuids,
  useChatsCatalog,
} from "~/applications/messenger/model/chats/chats";
import {
  selectCurrentWorkspaceRuntimeContext,
  useWorkspaceAuthStore,
} from "~/entities/workspace-auth/workspace-auth.model";
import { useUsersById, useUsersOwnerKey } from "~/modules/users/users";
import { isSelectableWorkspaceUser, selectUserDisplayName } from "~/modules/users/users-selectors";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";

export interface ComposerMentionedUser {
  readonly userUuid: string;
  readonly displayName: string;
}

export interface ComposerMissingMention extends ComposerMentionedUser {
  readonly canBeAdded: boolean;
}

export interface MembershipScope {
  readonly streamUuid: string;
  readonly ownerKey: string;
  readonly runtimeGeneration: number;
  readonly users: readonly ComposerMissingMention[];
  readonly canAdd: boolean;
}

export function useComposerMentionMembership(
  streamUuid: string | null,
  mentionedUsers: readonly ComposerMentionedUser[],
): MembershipScope | null {
  const runtime = useWorkspaceAuthStore(selectCurrentWorkspaceRuntimeContext);
  const ownerKey = runtime != null ? workspaceRuntimeOwnerKey(runtime) : null;
  const usersById = useUsersById();
  const directoryOwnerKey = useUsersOwnerKey();
  const catalog = useChatsCatalog(
    useShallow((state) => {
      const stream = streamUuid == null ? undefined : state.streamsById[streamUuid];
      if (
        ownerKey == null ||
        state.ownerKey !== ownerKey ||
        stream == null ||
        selectWorkspaceStreamConversationUiKind(stream) !== "channel"
      ) {
        return null;
      }
      return {
        streamBindingsById: state.streamBindingsById,
        streamBindingIdsByStreamId: state.streamBindingIdsByStreamId,
        streamBindingsLoadedByStreamId: state.streamBindingsLoadedByStreamId,
        canAdd:
          getWorkspaceStreamMemberAddRestriction(state, streamUuid, ownerKey, runtime?.userUuid) ==
          null,
      };
    }),
  );
  const hasMentions = mentionedUsers.length > 0;
  const members = useMemo(() => {
    if (catalog == null || !hasMentions) return null;
    const snapshot = selectWorkspaceStreamMemberUuids(catalog, streamUuid);
    return snapshot == null ? null : new Set(Array.from(snapshot, (uuid) => uuid.toLowerCase()));
  }, [catalog, hasMentions, streamUuid]);

  if (streamUuid == null || ownerKey == null || runtime == null || catalog == null) return null;
  return {
    streamUuid,
    ownerKey,
    runtimeGeneration: runtime.runtimeGeneration,
    users:
      members == null
        ? []
        : mentionedUsers.flatMap((mention) => {
            if (members.has(mention.userUuid)) return [];
            const user = directoryOwnerKey === ownerKey ? usersById[mention.userUuid] : undefined;
            const canBeAdded = isSelectableWorkspaceUser(user);
            return [
              {
                ...mention,
                canBeAdded,
                displayName: canBeAdded
                  ? selectUserDisplayName(user, mention.displayName)
                  : mention.displayName,
              },
            ];
          }),
    canAdd: catalog.canAdd,
  };
}
