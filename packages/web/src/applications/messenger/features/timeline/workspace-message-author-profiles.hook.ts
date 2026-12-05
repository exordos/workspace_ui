import { useEffect, useRef, useState } from "react";
import type { UsersById } from "~/modules/users/users-types";
import type { MessageAuthorProfile } from "~/shared/api/messenger-messages.api";
import type { WorkspaceMessageListProps } from "./workspace-message-list.types";

type Profiles = ReadonlyMap<string, MessageAuthorProfile>;
const EMPTY_PROFILES: Profiles = new Map();

interface ConversationProfiles {
  conversationId: WorkspaceMessageListProps["conversationId"];
  load: WorkspaceMessageListProps["loadAuthorProfile"];
  profiles: Profiles;
}

export function useMessageAuthorProfiles(
  conversationId: WorkspaceMessageListProps["conversationId"],
  messages: WorkspaceMessageListProps["messages"],
  directory: Readonly<UsersById>,
  load: WorkspaceMessageListProps["loadAuthorProfile"],
): Profiles {
  const [snapshot, setSnapshot] = useState<ConversationProfiles>();
  const cache = useRef<ConversationProfiles>(undefined);

  useEffect(() => {
    const fetchAuthor = load;
    if (fetchAuthor == null) return;
    const previous = cache.current;
    const profiles = new Map(
      previous?.conversationId === conversationId && previous.load === load
        ? previous.profiles
        : EMPTY_PROFILES,
    );
    const missingAuthors = new Map<string, string>();
    for (const message of messages) {
      if (directory[message.authorUuid] == null && !profiles.has(message.authorUuid)) {
        missingAuthors.set(message.authorUuid, message.uuid);
      }
    }

    const controller = new AbortController();
    const loadMissingAuthors = async () => {
      for (const [authorUuid, messageUuid] of missingAuthors) {
        if (controller.signal.aborted) return;
        const profile = await fetchAuthor(messageUuid, controller.signal).catch(() => undefined);
        if (controller.signal.aborted) return;
        if (profile?.uuid !== authorUuid) continue;
        profiles.set(authorUuid, profile);
        const next = { conversationId, load, profiles: new Map(profiles) };
        cache.current = next;
        setSnapshot(next);
      }
    };
    void loadMissingAuthors();
    return () => controller.abort();
  }, [conversationId, directory, load, messages]);

  return snapshot?.conversationId === conversationId && snapshot.load === load
    ? snapshot.profiles
    : EMPTY_PROFILES;
}
