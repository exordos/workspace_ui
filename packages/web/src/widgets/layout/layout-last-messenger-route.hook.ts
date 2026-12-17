import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { isWorkspaceRuntimeRequestContextCurrent } from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceRuntimeContext } from "~/platform/sessions/workspace-runtime.types";
import { LAST_MESSENGER_ROUTE_PERSIST_DEBOUNCE_MS } from "~/shared/config/constants";
import {
  extractPersistableMessengerChatPath,
  saveLastMessengerRoute,
} from "~/shared/lib/last-messenger-route.lib";

/**
 * Persists the last opened stream/DM whenever the user navigates within messenger chats.
 *
 * Writes are debounced + deduped to avoid flooding localStorage when the user
 * scrolls through topics or rapidly switches between chats.
 */
export function useLayoutLastMessengerRoutePersistence(
  context: WorkspaceRuntimeContext | null,
): void {
  const location = useLocation();

  useEffect(() => {
    if (context == null) return;
    const path = extractPersistableMessengerChatPath(location.pathname);
    if (path == null) return;

    const timer = setTimeout(() => {
      if (
        !isWorkspaceRuntimeRequestContextCurrent(
          context,
          useWorkspaceAuthStore.getState().getCurrentRuntimeContext,
        )
      )
        return;
      saveLastMessengerRoute(context.instanceId, path);
    }, LAST_MESSENGER_ROUTE_PERSIST_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [context, location.pathname]);
}
