import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "~/i18n/i18n";
import type { MailListFilters } from "./mail-list-toolbar.ui";
import type { MailListItem } from "./mail-list.ui";
import type { MailMessageDestination } from "../../model/mailboxes/mailboxes.model";
import type { createMailMessages } from "../../model/messages/mail-messages.model";
import type {
  MailSearchIntent,
  MailSearchQuery,
} from "../../model/messages/mail-search-intent.lib";

const EMPTY_FILTERS: MailListFilters = {
  query: "",
  unreadOnly: false,
  starredOnly: false,
  attachmentsOnly: false,
};

/** Search loaded rows when there is no folder search model, such as in Drafts. */
export function useLoadedMailListSearch(messages: readonly MailListItem[], scope?: string) {
  const { locale } = useTranslation();
  const [input, setInput] = useState({ scope, filters: EMPTY_FILTERS });
  const scopeChanged = input.scope !== scope;
  if (scopeChanged) setInput({ scope, filters: EMPTY_FILTERS });
  const filters = scopeChanged ? EMPTY_FILTERS : input.filters;
  const visibleMessages = useMemo(() => {
    const term = filters.query.trim().toLocaleLowerCase(locale);
    if (term === "" && !filters.unreadOnly && !filters.starredOnly && !filters.attachmentsOnly)
      return messages;
    return messages.filter((message) => {
      if (filters.unreadOnly && !message.unread) return false;
      if (filters.starredOnly && !message.starred) return false;
      if (filters.attachmentsOnly && !message.hasAttachments) return false;
      return (
        term === "" ||
        [message.senderName, message.senderAddress, message.subject, message.preview].some(
          (field) => field?.toLocaleLowerCase(locale).includes(term),
        )
      );
    });
  }, [filters, locale, messages]);
  return {
    messages: visibleMessages,
    search: {
      filters,
      onFiltersChange: (filters: MailListFilters) => setInput({ scope, filters }),
      hasUnfilteredMessages: messages.length > 0,
    },
  };
}

function toSearchQuery(
  destination: MailMessageDestination | null,
  filters: MailListFilters,
): MailSearchQuery | null {
  if (destination == null) return null;
  const text = filters.query.trim();
  const scope = {
    externalAccountUuid: destination.externalAccountUuid,
    folderUuid: destination.folderUuid,
    read: filters.unreadOnly ? false : undefined,
    starred: filters.starredOnly ? true : destination.starred,
  };
  if (text !== "" || filters.attachmentsOnly) {
    return { ...scope, mode: "local", text, hasAttachments: filters.attachmentsOnly || undefined };
  }
  if (filters.unreadOnly || filters.starredOnly) return { ...scope, mode: "server" };
  return null;
}

export function useMailListSearch(
  messages: ReturnType<typeof createMailMessages>,
  destination: MailMessageDestination | null,
  runtimeGeneration: number,
) {
  const { t } = useTranslation();
  const [input, setInput] = useState<{
    destination: MailMessageDestination | null;
    runtimeGeneration: number;
    filters: MailListFilters;
    intent: MailSearchIntent | null;
  }>();
  const scopeChanged =
    input != null &&
    (input.destination !== destination || input.runtimeGeneration !== runtimeGeneration);
  if (scopeChanged) setInput(undefined);
  const intent = scopeChanged ? null : (input?.intent ?? null);
  const source = intent?.query.mode === "local" ? messages.localSearch : messages.serverSearch;
  const snapshot = useSyncExternalStore(
    useCallback(
      (listener: () => void) => (intent == null ? () => {} : source.subscribe(intent, listener)),
      [intent, source],
    ),
    useCallback(() => (intent == null ? null : source.getSnapshot(intent)), [intent, source]),
  );
  useLayoutEffect(() => {
    return () => {
      messages.setSearchQuery(null);
    };
  }, [messages, destination, runtimeGeneration]);
  useEffect(() => {
    if (intent == null) return;
    const timer = setTimeout(() => source.open(intent), 200);
    return () => clearTimeout(timer);
  }, [intent, source]);

  const local = snapshot != null && "coverage" in snapshot ? snapshot : null;
  const folder = destination?.folderUuid != null;
  const localScope = folder
    ? "mail.list.searchDownloadedFolder"
    : "mail.list.searchDownloadedMailbox";
  const serverScope = folder ? "mail.list.searchFolder" : "mail.list.searchMailbox";
  const scopeKey = local == null ? serverScope : localScope;

  return {
    intent,
    snapshot,
    controls: {
      filters: scopeChanged ? EMPTY_FILTERS : (input?.filters ?? EMPTY_FILTERS),
      onFiltersChange: (filters: MailListFilters) => {
        const nextIntent = messages.setSearchQuery(toSearchQuery(destination, filters));
        setInput({ destination, runtimeGeneration, filters, intent: nextIntent });
      },
      scopeLabel: intent == null ? undefined : t(scopeKey),
      scannedCount: local?.status === "ready" ? local.coverage.scannedCount : undefined,
    },
  };
}
