import { encryptedMessageLabel } from "~/applications/messenger/features/decrypted-message/encrypted-chat-message/encrypted-message-label.lib";
import type { MessengerMessagePayload } from "~/applications/messenger/model/messenger.types";
import { t } from "~/i18n/i18n";
import { summarizeWorkspaceMessageMarkdown } from "~/shared/lib/workspace-message-render/workspace-message-summary.lib";

/** Feed and Activity show text only. Never resolve a room or expose its reference in a preview. */
export function summarizeMessengerListMessage(payload: MessengerMessagePayload): string {
  switch (payload.kind) {
    case "call":
      return t("workspaceMessenger.callCard.title");
    case "poll":
      return payload.questions.map((q) => q.text).join(" · ");
    case "markdown":
      return summarizeWorkspaceMessageMarkdown(payload.content, {
        maxLength: 80,
        includeMediaLabel: true,
        includeAttachmentLabel: true,
        includeQuotePrefix: true,
      }).text;
    default:
      return encryptedMessageLabel(payload);
  }
}
