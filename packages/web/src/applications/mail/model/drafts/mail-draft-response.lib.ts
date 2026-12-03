import type { WorkspaceMailMessageDto } from "~/shared/api/mail-resource.types";
import { appendMailRecipients, mailAddressKey } from "./mail-draft-recipients.lib";

export type MailDraftResponseMode = "reply" | "replyAll" | "forward";

function addresses(values: readonly string[]) {
  return values.flatMap((value) => {
    const email = value.trim();
    return email === "" ? [] : [{ email }];
  });
}

export function mailReplyRecipients(
  source: WorkspaceMailMessageDto,
  senderEmail: string,
  all: boolean,
) {
  const author = addresses([source.from_address]);
  if (!all) return { to: author, cc: [] };

  const used = new Set([mailAddressKey(senderEmail.trim())]);
  const to = appendMailRecipients([], [...author, ...addresses(source.to_addresses)], used);
  for (const { email } of to) used.add(mailAddressKey(email));
  const cc = appendMailRecipients([], addresses(source.cc_addresses), used);
  return { to, cc };
}

export function mailResponseSubject(mode: MailDraftResponseMode, subject: string): string {
  const prefix = mode === "forward" ? "Fwd:" : "Re:";
  return subject.toLowerCase().startsWith(prefix.toLowerCase())
    ? subject
    : `${prefix} ${subject}`.trimEnd();
}

export function mailQuoteHtml(text: string): string {
  if (text.trim() === "") return "";
  const quote = document.createElement("blockquote");
  quote.textContent = text;
  return `<p><br></p>${quote.outerHTML.replace(/\r?\n/g, "<br>")}`;
}
