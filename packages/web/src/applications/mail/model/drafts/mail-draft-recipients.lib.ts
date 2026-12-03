import type { MailDraftRecipient } from "./mail-drafts.model";

const EMAIL_PATTERN = /^[^\s@<>,;"()]+@[^\s@<>,;"().]+(?:\.[^\s@<>,;"().]+)+$/;
const NAMED_ADDRESS_PATTERN = /^(.*?)\s*<([^<>]+)>$/;
const ADDRESS_SEPARATOR = /[;,\r\n]+(?=(?:[^"]*"[^"]*")*[^"]*$)/;

export type RecipientField = "to" | "cc" | "bcc";

export const RECIPIENT_FIELDS: readonly RecipientField[] = ["to", "cc", "bcc"];

/** Compare addresses without making changes to the value displayed or delivered. */
export function mailAddressKey(email: string): string {
  return email.toLowerCase();
}

/** Parse a single address or a pasted 'Display Name <address>' value. */
export function parseMailRecipient(value: string): MailDraftRecipient | null {
  const trimmed = value.trim();
  const named = NAMED_ADDRESS_PATTERN.exec(trimmed);
  const email = (named?.[2] ?? trimmed).trim();
  if (!EMAIL_PATTERN.test(email)) return null;
  const name = named?.[1]?.trim().replace(/^"(.*)"$/, "$1");
  return name ? { email, name } : { email };
}

/** Split pasted addresses while preserving commas inside quoted display names. */
export function splitMailRecipients(value: string): string[] {
  return value
    .split(ADDRESS_SEPARATOR)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/** Keep display order while collapsing duplicates across all recipient fields. */
export function appendMailRecipients<T extends MailDraftRecipient>(
  existing: readonly T[],
  added: readonly T[],
  excluded: ReadonlySet<string>,
): readonly T[] {
  const used = new Set(excluded);
  const result = [...existing];
  for (const recipient of added) {
    const key = mailAddressKey(recipient.email);
    if (used.has(key)) continue;
    used.add(key);
    result.push(recipient);
  }
  return result;
}
