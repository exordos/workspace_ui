import { cleanupMessengerSession } from "~/applications/messenger/model/messenger-runtime-mutation.lib";
import { registerWorkspaceSessionCleanup } from "~/entities/workspace-auth/workspace-auth.lib";
import { cleanupUsersSession } from "~/modules/users/users-runtime";
import { createLogger } from "~/shared/lib/logger";
import { deleteWorkspaceExternalAccountOwnerCache } from "~/shared/lib/workspace-external-account-cache-db";

const logger = createLogger("app:workspace-session-cleanup");

// Bind application cache cleanup for both the regular shell and WebView.
export function installWorkspaceSessionCleanup(): () => void {
  return registerWorkspaceSessionCleanup(async (ownerKey, isWriteCurrent, loginId) => {
    const results = await Promise.allSettled([
      cleanupMessengerSession(ownerKey, isWriteCurrent),
      cleanupUsersSession(ownerKey, isWriteCurrent),
      deleteWorkspaceExternalAccountOwnerCache(ownerKey, isWriteCurrent),
      loginId == null
        ? undefined
        : import("~/applications/mail/model/cache/mail-cache-access.lib").then(
            ({ cleanupMailCacheLogin }) => cleanupMailCacheLogin(ownerKey, loginId),
          ),
      loginId == null
        ? undefined
        : import("~/applications/mail/model/drafts/mail-drafts.model").then(
            ({ cleanupMailDraftsLogin }) => cleanupMailDraftsLogin(ownerKey, loginId),
          ),
      loginId == null
        ? undefined
        : import("~/applications/mail/model/messages/mail-outgoing.model").then(
            ({ cleanupMailOutgoingLogin }) => cleanupMailOutgoingLogin(ownerKey, loginId),
          ),
    ]);
    for (const result of results) {
      if (result.status === "rejected") {
        logger.warn("Workspace owner cleanup failed", {
          errorName: result.reason instanceof Error ? result.reason.name : typeof result.reason,
        });
      }
    }
  });
}
