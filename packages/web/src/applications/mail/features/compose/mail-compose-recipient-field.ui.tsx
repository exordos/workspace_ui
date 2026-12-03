import { useId, useRef, useState } from "react";
import { useTranslation } from "~/i18n/i18n";
import { Icon } from "~/shared/ui/icon";
import {
  mailAddressKey,
  parseMailRecipient,
  splitMailRecipients,
} from "../../model/drafts/mail-draft-recipients.lib";
import type { MailComposeRecipient } from "./mail-compose.types";
import type { ClipboardEvent, KeyboardEvent } from "react";

interface MailRecipientFieldProps {
  label: string;
  recipients: readonly MailComposeRecipient[];
  query: string;
  onQueryChange: (query: string) => void;
  suggestions: readonly MailComposeRecipient[];
  usedAddresses: ReadonlySet<string>;
  onAdd: (recipients: readonly MailComposeRecipient[]) => void;
  onRemove: (email: string) => void;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}

const AVATAR_COLORS = {
  blue: "bg-indicator-blue",
  purple: "bg-indicator-purple",
  green: "bg-indicator-green",
};

/** Form chips remain separate focus targets while suggestions use combobox navigation. */
export function MailRecipientField({
  label,
  recipients,
  query,
  onQueryChange,
  suggestions,
  usedAddresses,
  onAdd,
  onRemove,
  inputRef: givenInputRef,
}: Readonly<MailRecipientFieldProps>) {
  const { t } = useTranslation();
  const id = useId();
  const ownInputRef = useRef<HTMLInputElement>(null);
  const inputRef = givenInputRef ?? ownInputRef;
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [invalid, setInvalid] = useState(false);
  const normalizedQuery = query.trim().toLowerCase();
  const matches =
    showSuggestions && normalizedQuery
      ? suggestions
          .filter(
            (contact) =>
              !usedAddresses.has(mailAddressKey(contact.email)) &&
              [contact.email, contact.name].some((value) =>
                value?.toLowerCase().includes(normalizedQuery),
              ),
          )
          .slice(0, 6)
      : [];
  const highlighted = matches[activeIndex];

  function select(recipient: MailComposeRecipient) {
    onAdd([recipient]);
    onQueryChange("");
    setActiveIndex(-1);
    setInvalid(false);
    inputRef.current?.focus();
  }

  function commitAddress() {
    if (!query.trim()) return;
    const recipient = parseMailRecipient(query);
    if (recipient) select(recipient);
    else setInvalid(true);
  }

  function moveHighlight(event: KeyboardEvent<HTMLInputElement>, direction: 1 | -1) {
    if (!matches.length) return;
    event.preventDefault();
    const entryIndex = direction === 1 ? 0 : matches.length - 1;
    const next =
      activeIndex === -1 ? entryIndex : (activeIndex + direction + matches.length) % matches.length;
    setActiveIndex(next);
    event.currentTarget.ownerDocument.getElementById(`${id}-option-${next}`)?.scrollIntoView?.({
      block: "nearest",
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    switch (event.key) {
      case "ArrowDown":
        moveHighlight(event, 1);
        break;
      case "ArrowUp":
        moveHighlight(event, -1);
        break;
      case "Enter":
      case ",":
      case ";":
        if (event.key === "Enter" || query.trim()) event.preventDefault();
        if (event.key === "Enter" && highlighted) select(highlighted);
        else commitAddress();
        break;
      case "Tab":
        if (parseMailRecipient(query)) commitAddress();
        break;
      case "Escape":
        if (matches.length === 0) return;
        event.preventDefault();
        event.stopPropagation();
        setShowSuggestions(false);
        setActiveIndex(-1);
        break;
      case "Backspace": {
        const last = recipients.at(-1);
        if (!query && last) onRemove(last.email);
        break;
      }
    }
  }

  function onPaste(event: ClipboardEvent<HTMLInputElement>) {
    const content = event.clipboardData.getData("text/plain");
    const entries = splitMailRecipients(content);
    if (!entries.length || (entries.length === 1 && entries[0] === content.trim())) return;
    event.preventDefault();
    const valid: MailComposeRecipient[] = [];
    const unresolved: string[] = [];
    const pending = query.trim();
    for (const entry of pending ? [pending, ...entries] : entries) {
      const recipient = parseMailRecipient(entry);
      if (recipient) valid.push(recipient);
      else unresolved.push(entry);
    }
    onAdd(valid);
    onQueryChange(unresolved.join("; "));
    setInvalid(unresolved.length > 0);
    setActiveIndex(-1);
  }

  return (
    <div className="relative flex min-w-0 flex-col gap-1 border-b border-border-subtle pb-3">
      <label htmlFor={id} className="text-xs leading-4 text-text-muted">
        {label}
      </label>
      <input
        ref={inputRef}
        id={id}
        className="mail-compose-faint h-10 min-w-0 rounded-lg px-2 text-sm text-text-primary placeholder:text-text-secondary"
        value={query}
        placeholder={t("mail.compose.recipientPlaceholder")}
        type="text"
        inputMode="email"
        autoComplete="off"
        spellCheck={false}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={matches.length > 0}
        aria-controls={matches.length > 0 ? `${id}-suggestions` : undefined}
        aria-activedescendant={highlighted ? `${id}-option-${activeIndex}` : undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? `${id}-error` : undefined}
        onFocus={() => setShowSuggestions(true)}
        onBlur={() => {
          setShowSuggestions(false);
          setActiveIndex(-1);
          if (!query.trim()) return;
          const pending = parseMailRecipient(query);
          if (pending) {
            onAdd([pending]);
            onQueryChange("");
          } else setInvalid(true);
        }}
        onChange={(event) => {
          onQueryChange(event.target.value);
          setShowSuggestions(true);
          setActiveIndex(-1);
          setInvalid(false);
        }}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
      />
      {matches.length > 0 && (
        <ul
          id={`${id}-suggestions`}
          role="listbox"
          aria-label={label}
          className="absolute inset-x-0 top-16 z-10 max-h-44 overflow-y-auto rounded-lg border border-border-subtle bg-bg-elevated p-1 shadow-lg"
        >
          {matches.map((contact, index) => (
            <li key={contact.email} role="presentation">
              <button
                type="button"
                id={`${id}-option-${index}`}
                role="option"
                aria-selected={activeIndex === index}
                tabIndex={-1}
                className="flex w-full min-w-0 flex-col rounded-md px-2 py-1.5 text-left text-sm hover:bg-card-bg-active aria-selected:bg-card-bg-active"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => select(contact)}
              >
                {contact.name && <span className="max-w-full truncate">{contact.name}</span>}
                <span className="max-w-full truncate text-xs text-text-secondary">
                  {contact.email}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {invalid && (
        <p id={`${id}-error`} className="mt-1 text-xs text-danger">
          {t("mail.compose.invalidRecipient")}
        </p>
      )}
      {recipients.length > 0 && (
        <ul aria-label={label} className="mt-2 flex min-w-0 flex-wrap gap-2">
          {recipients.map((recipient) => {
            const name = recipient.name ?? recipient.email;
            return (
              <li
                key={recipient.email}
                className="mail-compose-faint flex h-8 min-w-0 max-w-full items-center gap-2 rounded-full py-1 pl-1 pr-2"
              >
                <span
                  className={`flex size-6 shrink-0 items-center justify-center rounded-full text-sm text-on-accent ${AVATAR_COLORS[recipient.avatarColor ?? "blue"]}`}
                  aria-hidden
                >
                  {[...name][0]?.toLocaleUpperCase()}
                </span>
                <span className="truncate text-xs" title={recipient.email}>
                  {name}
                </span>
                <button
                  type="button"
                  className="mail-compose-icon size-6"
                  aria-label={t("mail.compose.removeRecipient", { name })}
                  onClick={() => {
                    onRemove(recipient.email);
                    inputRef.current?.focus();
                  }}
                >
                  <Icon name="close" size={12} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
