import { useState, useSyncExternalStore } from "react";
import {
  appendMailRecipients,
  mailAddressKey,
  parseMailRecipient,
  RECIPIENT_FIELDS,
} from "../../model/drafts/mail-draft-recipients.lib";
import type {
  MailComposeDraft,
  MailComposeRecipient,
  MailComposeSender,
  MailComposeProps,
} from "./mail-compose.types";
import type { RecipientField } from "../../model/drafts/mail-draft-recipients.lib";

const EMPTY_QUERIES: Readonly<Record<RecipientField, string>> = { to: "", cc: "", bcc: "" };
const subscribeToNothing = () => () => {};
const getNoDraft = () => undefined;

function makeDraft(
  seed: Partial<MailComposeDraft> | undefined,
  defaultSender: string | null,
): MailComposeDraft {
  return {
    to: seed?.to ?? [],
    cc: seed?.cc ?? [],
    bcc: seed?.bcc ?? [],
    senderId: seed?.senderId ?? defaultSender,
    bodyHtml: seed?.bodyHtml ?? "",
    subject: seed?.subject ?? "",
    attachments: seed?.attachments ?? [],
  };
}

function readAddresses(draft: MailComposeDraft): ReadonlySet<string> {
  return new Set(
    RECIPIENT_FIELDS.flatMap((field) => draft[field].map(({ email }) => mailAddressKey(email))),
  );
}

function applyPendingRecipients(
  draft: MailComposeDraft,
  queries: Readonly<Record<RecipientField, string>>,
): MailComposeDraft | null {
  const resolved = { ...draft };
  for (const field of RECIPIENT_FIELDS) {
    const query = queries[field].trim();
    if (!query) continue;
    const recipient = parseMailRecipient(query);
    if (!recipient) return null;
    resolved[field] = appendMailRecipients(draft[field], [recipient], readAddresses(resolved));
  }
  return readAddresses(resolved).size ? resolved : null;
}

export function useMailComposeDraft(
  seed: Partial<MailComposeDraft> | undefined,
  senders: readonly MailComposeSender[],
  workingCopy: MailComposeProps["workingCopy"],
) {
  const defaultSender = senders[0]?.id ?? null;
  const [localDraft, setDraft] = useState(() => makeDraft(seed, defaultSender));
  const savedCopy = useSyncExternalStore(
    workingCopy?.subscribe ?? subscribeToNothing,
    workingCopy?.getSnapshot ?? getNoDraft,
  );
  const draft: MailComposeDraft = savedCopy?.fields ?? localDraft;
  const [queries, setQueries] = useState(EMPTY_QUERIES);

  function edit(update: (previous: MailComposeDraft) => Partial<MailComposeDraft>) {
    if (workingCopy) workingCopy.edit(update);
    else setDraft((previous) => ({ ...previous, ...update(previous) }));
  }

  function changeQuery(field: RecipientField, query: string) {
    setQueries((previous) => ({ ...previous, [field]: query }));
  }

  function addRecipients(field: RecipientField, recipients: readonly MailComposeRecipient[]) {
    edit((previous) => ({
      [field]: appendMailRecipients(previous[field], recipients, readAddresses(previous)),
    }));
  }

  function removeRecipient(field: RecipientField, email: string) {
    edit((previous) => ({
      [field]: previous[field].filter((recipient) => recipient.email !== email),
    }));
  }

  function addFiles(files: FileList | readonly File[], replaceId?: string) {
    const entries = Array.from(files, (file) => ({
      id: crypto.randomUUID(),
      name: file.name,
      size: file.size,
      type: file.type,
      file,
    }));
    if (workingCopy != null) workingCopy.addAttachments(entries, replaceId);
    else edit((previous) => ({ attachments: [...previous.attachments, ...entries] }));
  }

  return {
    draft,
    conflict: savedCopy?.conflict,
    hasUnsavedChanges:
      savedCopy != null &&
      savedCopy.revision > 0 &&
      savedCopy.revision !== savedCopy.confirmedRevision,
    queries,
    usedAddresses: readAddresses(draft),
    readyDraft: applyPendingRecipients(draft, queries),
    changeQuery,
    addRecipients,
    removeRecipient,
    addFiles,
    setSubject: (subject: string) => edit(() => ({ subject })),
    setSender: (senderId: string) => edit(() => ({ senderId })),
    removeAttachment: (id: string) =>
      edit((previous) => ({
        attachments: previous.attachments.filter((attachment) => attachment.id !== id),
      })),
    clear: () => {
      if (!workingCopy) setDraft(makeDraft(undefined, defaultSender));
      setQueries(EMPTY_QUERIES);
    },
  };
}
