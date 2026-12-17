import { useMemo, useSyncExternalStore } from "react";
import {
  selectCurrentWorkspaceRuntimeContext,
  useWorkspaceAuthStore,
} from "~/entities/workspace-auth/workspace-auth.model";
import {
  captureWorkspaceRuntimeRequestContext,
  isWorkspaceRuntimeRequestInvalidated,
  workspaceRuntimeOwnerKey,
} from "~/platform/sessions/workspace-runtime.lib";
import { localStore } from "~/shared/lib/local-store";
import {
  CHAT_BACKGROUND_KEY,
  BackgroundImageError,
  parseChatBackgroundPreferences,
} from "./chat-background.lib";
import type { ChatBackgroundValue } from "./chat-background.lib";

const getRuntime = () => useWorkspaceAuthStore.getState().getCurrentRuntimeContext();
// React needs a stable snapshot. Parse the bounded image data only when its text changes.
const backgrounds = localStore.define({
  key: CHAT_BACKGROUND_KEY,
  defaults: { raw: "" },
  format: "text",
  parse: (value) => ({ raw: typeof value === "string" ? value : "" }),
  serialize: ({ raw }) => {
    if (raw.length > 4_000_000) throw new BackgroundImageError("storage");
    return raw;
  },
});

function getSnapshot() {
  return backgrounds.get().raw;
}

/** Appearance is local to one account, organization, project and user. */
export function useChatBackground(conversationId: string | null = null) {
  const owner = useWorkspaceAuthStore((state) => {
    const runtime = selectCurrentWorkspaceRuntimeContext(state);
    return runtime == null ? null : workspaceRuntimeOwnerKey(runtime);
  });
  // Refresh callbacks even when a new live runtime has the same durable owner.
  const runtimeGeneration = useWorkspaceAuthStore((state) => state.runtimeGeneration);
  const request = captureWorkspaceRuntimeRequestContext(getRuntime);
  const raw = useSyncExternalStore(backgrounds.subscribe, getSnapshot, () => "");
  const preferences = useMemo(() => parseChatBackgroundPreferences(raw), [raw]);
  const background =
    conversationId != null && Object.hasOwn(preferences.chats, conversationId)
      ? (preferences.chats[conversationId] ?? null)
      : preferences.global;
  const isCurrent = () =>
    request != null &&
    workspaceRuntimeOwnerKey(request) === owner &&
    !isWorkspaceRuntimeRequestInvalidated(request, getRuntime);
  const apply = (value: ChatBackgroundValue, scope: "all" | "chat"): boolean => {
    if (!isCurrent()) return false;
    if (scope === "all") {
      if (!backgrounds.set({ raw: JSON.stringify({ global: value, chats: {} }) })) {
        throw new BackgroundImageError("storage");
      }
      return true;
    }
    if (conversationId == null) return false;
    const saved = backgrounds.patch(({ raw }) => {
      const current = parseChatBackgroundPreferences(raw);
      current.chats[conversationId] = value;
      return { raw: JSON.stringify(current) };
    });
    if (!saved) throw new BackgroundImageError("storage");
    return true;
  };
  return { key: owner, runtimeGeneration, background, apply, available: owner != null, isCurrent };
}
