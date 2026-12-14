import type { WorkspaceMailMessageDto } from "~/shared/api/mail-messages.api";
import { sanitizeHtmlToFragment } from "~/shared/lib/html";

type MailMessageParts = WorkspaceMailMessageDto["payload"]["parts"];

export interface MailMessageLink {
  start: number;
  end: number;
  href: string;
}

function readPlainText(parts: MailMessageParts): string | undefined {
  return parts.find((part) => part.kind === "text" && part.content.trim() !== "")?.content;
}

export function readMailMessageHtml(parts: MailMessageParts): string | undefined {
  return parts.find((part) => part.kind === "html" && part.content.trim() !== "")?.content;
}

function readHtmlFragment(parts: MailMessageParts): DocumentFragment | null {
  const html = readMailMessageHtml(parts);
  const fragment = html == null ? null : sanitizeHtmlToFragment(html);
  if (fragment == null) return null;

  for (const br of fragment.querySelectorAll("br")) br.replaceWith("\n");
  for (const block of fragment.querySelectorAll("p, div, li, blockquote, h1, h2, h3, tr")) {
    block.append("\n");
  }
  return fragment;
}

export function readMailMessageText(parts: MailMessageParts): string {
  return readPlainText(parts) ?? readHtmlFragment(parts)?.textContent?.trim() ?? "";
}

export function readMailExternalHref(href: string | null): string | undefined {
  if (href == null || href.includes("\\")) return;
  try {
    // Mail has no trusted base URL. Resolve only standalone URLs.
    const url = new URL(href);
    if (url.protocol === "https:" || url.protocol === "http:" || url.protocol === "mailto:") {
      return url.href;
    }
  } catch {
    return;
  }
}

export function readMailMessageBody(parts: MailMessageParts): {
  text: string;
  links?: readonly MailMessageLink[];
} {
  const plain = readPlainText(parts);
  if (plain != null) return { text: plain };

  const fragment = readHtmlFragment(parts);
  const content = fragment?.textContent ?? "";
  const text = content.trim();
  if (fragment == null || text === "" || fragment.querySelector("a[href]") == null) return { text };

  // Read offsets from the detached fragment and adjust for the leading trim.
  const links: MailMessageLink[] = [];
  const walker = fragment.ownerDocument.createTreeWalker(fragment, NodeFilter.SHOW_TEXT);
  let offset = content.trimStart().length - content.length;
  let previousAnchor: Element | null = null;
  let pending: MailMessageLink | undefined;
  for (let node = walker.nextNode(); node != null; node = walker.nextNode()) {
    const anchor = node.parentElement?.closest("a[href]") ?? null;
    const nextOffset = offset + (node.textContent?.length ?? 0);
    const end = Math.min(text.length, nextOffset);
    if (anchor !== previousAnchor) {
      if (pending != null && pending.start < pending.end) links.push(pending);
      const href = readMailExternalHref(anchor?.getAttribute("href") ?? null);
      pending = href == null ? undefined : { start: Math.max(0, offset), end, href };
      previousAnchor = anchor;
    } else if (pending != null) {
      pending.end = end;
    }
    offset = nextOffset;
  }
  if (pending != null && pending.start < pending.end) links.push(pending);
  return { text, links };
}
