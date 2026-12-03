import { useId, useState } from "react";
import { useTranslation } from "~/i18n/i18n";
import { Select } from "~/shared/ui/select";
import { MailRecipientField } from "./mail-compose-recipient-field.ui";
import type { useMailComposeDraft } from "./mail-compose-draft.hook";
import type { MailComposeRecipient, MailComposeSender } from "./mail-compose.types";
import type { RecipientField } from "../../model/drafts/mail-draft-recipients.lib";
import type { RefObject } from "react";

interface MailComposeFieldsProps {
  model: ReturnType<typeof useMailComposeDraft>;
  toInput: RefObject<HTMLInputElement | null>;
  suggestions: readonly MailComposeRecipient[];
  senders: readonly MailComposeSender[];
}

const EXTRA_FIELDS = ["cc", "bcc"] as const;
const RECIPIENT_LABELS = {
  to: "mail.compose.to",
  cc: "mail.compose.cc",
  bcc: "mail.compose.bcc",
};

/** The envelope controls expose optional address rows without changing stored recipients. */
export function MailComposeFields({
  model,
  toInput,
  suggestions,
  senders,
}: Readonly<MailComposeFieldsProps>) {
  const { t } = useTranslation();
  const subjectId = useId();
  const [expanded, setExpanded] = useState({
    cc: model.draft.cc.length > 0 || !!model.queries.cc.trim(),
    bcc: model.draft.bcc.length > 0 || !!model.queries.bcc.trim(),
    from: false,
  });

  function recipientField(field: RecipientField) {
    return (
      <MailRecipientField
        key={field}
        label={t(RECIPIENT_LABELS[field])}
        inputRef={field === "to" ? toInput : undefined}
        recipients={model.draft[field]}
        query={model.queries[field]}
        onQueryChange={(query) => model.changeQuery(field, query)}
        suggestions={suggestions}
        usedAddresses={model.usedAddresses}
        onAdd={(recipients) => model.addRecipients(field, recipients)}
        onRemove={(email) => model.removeRecipient(field, email)}
      />
    );
  }

  function toggle(field: keyof typeof expanded) {
    if (field !== "from" && expanded[field] && model.queries[field].trim()) return;
    setExpanded((previous) => ({ ...previous, [field]: !previous[field] }));
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {recipientField("to")}
      {EXTRA_FIELDS.map((field) => expanded[field] && recipientField(field))}
      {expanded.from && (
        <Select
          aria-label={t("mail.compose.from")}
          value={model.draft.senderId ?? ""}
          onValueChange={model.setSender}
          options={senders.map((sender) => ({
            value: sender.id,
            label: sender.name ?? sender.email,
            description: sender.name ? sender.email : undefined,
          }))}
          className="mail-compose-faint"
        />
      )}
      <div className="mail-compose-subject-row">
        <label htmlFor={subjectId} className="text-text-muted">
          {t("mail.compose.subject")}
        </label>
        <input
          id={subjectId}
          value={model.draft.subject}
          placeholder={t("mail.compose.subjectPlaceholder")}
          onChange={(event) => model.setSubject(event.target.value)}
          className="min-w-20 flex-1 bg-transparent placeholder:text-text-secondary"
        />
        <div className="mail-compose-envelope-actions">
          <button type="button" aria-expanded={expanded.bcc} onClick={() => toggle("bcc")}>
            {t("mail.compose.bccShort")}
          </button>
          <button
            type="button"
            aria-expanded={expanded.from}
            disabled={!senders.length}
            onClick={() => toggle("from")}
          >
            {t("mail.compose.from")}
          </button>
          <button type="button" aria-expanded={expanded.cc} onClick={() => toggle("cc")}>
            {t("mail.compose.cc")}
          </button>
        </div>
      </div>
    </div>
  );
}
