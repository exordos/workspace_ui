import type { WorkspaceMailMessageDto } from "~/shared/api/mail-messages.api";
import { sanitizeHtmlToFragment } from "~/shared/lib/html";

export function readMailMessageText(parts: WorkspaceMailMessageDto["payload"]["parts"]): string {
  const plain = parts.find((part) => part.kind === "text" && part.content.trim() !== "");
  if (plain != null) return plain.content;

  const html = parts.find((part) => part.kind === "html" && part.content.trim() !== "");
  const fragment = html == null ? null : sanitizeHtmlToFragment(html.content);
  if (fragment == null) return "";

  // Keep the sanitized fragment detached and read only its text.
  for (const br of fragment.querySelectorAll("br")) br.replaceWith("\n");
  for (const block of fragment.querySelectorAll("p, div, li, blockquote, h1, h2, h3, tr")) {
    block.append("\n");
  }
  return fragment.textContent?.trim() ?? "";
}
