import { useCallback, useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "~/i18n/i18n";
import type { MailListFilters } from "./mail-list-toolbar.ui";
import type { MailMessageDestination } from "../../model/mailboxes/mailboxes.model";
import type { createMailMessages } from "../../model/messages/mail-messages.model";
import type {
  MailSearchIntent,
  MailSearchQuery,
} from "../../model/messages/mail-search-intent.lib";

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
      filters: scopeChanged ? undefined : input?.filters,
      onFiltersChange: (filters: MailListFilters) => {
        const nextIntent = messages.setSearchQuery(toSearchQuery(destination, filters));
        setInput({ destination, runtimeGeneration, filters, intent: nextIntent });
      },
      scopeLabel: intent == null ? undefined : t(scopeKey),
      scannedCount: local?.status === "ready" ? local.coverage.scannedCount : undefined,
    },
  };
}
