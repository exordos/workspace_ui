import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { useTranslation } from "~/i18n/i18n";
import { sanitizeHtmlToFragment } from "~/shared/lib/html";
import { getMailDestinationKey } from "../../model/mailboxes/mailboxes.model";
import { useMailListSearch } from "./mail-list-search.hook";
import type { MailListItem, MailListProps } from "./mail-list.ui";
import type { MailSidebarAccount, MailSidebarProps } from "./mail-sidebar.ui";
import type { createMailDrafts } from "../../model/drafts/mail-drafts.model";
import type {
  createMailboxes,
  MailDestination,
  MailFolderCommandResult,
  MailMessageDestination,
} from "../../model/mailboxes/mailboxes.model";
import type {
  createMailMessages,
  MailMessageRecord,
} from "../../model/messages/mail-messages.model";

const previews = new WeakMap<MailMessageRecord["message"]["payload"], string>();
const MAILBOX_CONNECTION_REFRESH_MS = 3_000;
const CONNECTION_STATUS = {
  new: "connecting",
  syncing: "connecting",
  active: undefined,
  error: "error",
} as const;

function getPreview(payload: MailMessageRecord["message"]["payload"]): string {
  const cached = previews.get(payload);
  if (cached != null) return cached;
  const text = payload.parts.find((part) => part.kind === "text" && part.content.trim() !== "");
  const html = payload.parts.find((part) => part.kind === "html");
  const content =
    text?.content ??
    (html == null ? "" : (sanitizeHtmlToFragment(html.content)?.textContent ?? ""));
  const preview = content.replace(/\s+/g, " ").trim().slice(0, 160);
  previews.set(payload, preview);
  return preview;
}

function toListItem({ message }: MailMessageRecord): MailListItem {
  const createdAt = new Date(message.created_at);
  return {
    id: message.uuid,
    senderName: message.from_address,
    subject: message.subject,
    preview: getPreview(message.payload),
    createdAt,
    sentAt: message.sent_at == null ? createdAt : new Date(message.sent_at),
    unread: !message.read,
    starred: message.starred,
    hasAttachments: message.attachment_urns.length > 0,
  };
}

export function useMailSidebarProps(
  mailboxes: ReturnType<typeof createMailboxes>,
  destination: MailDestination | null,
  options: {
    runtimeGeneration: number;
    onSelectDestination: (destination: MailDestination) => void;
    onVisibleDestinationsChange: (destinations: readonly MailMessageDestination[]) => void;
    onCompose?: () => void;
    onAccountRemoved?: (accountId: string) => void;
  },
): MailSidebarProps {
  const { t } = useTranslation();
  const { runtimeGeneration } = options;
  const { tree, isLoading, error } = useSyncExternalStore(
    mailboxes.subscribe,
    mailboxes.getSnapshot,
  );
  useEffect(() => {
    mailboxes.load();
  }, [mailboxes, runtimeGeneration]);

  const isConnecting = Array.from(tree?.mailboxes.values() ?? []).some(
    ({ status }) => status === "new" || status === "syncing",
  );
  useEffect(() => {
    if (!isConnecting) return;
    // Account status can change before the server creates any folders.
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && navigator.onLine) void mailboxes.refresh();
    }, MAILBOX_CONNECTION_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [isConnecting, mailboxes]);

  const accounts = useMemo<readonly MailSidebarAccount[]>(
    () =>
      Array.from(tree?.mailboxes.values() ?? [], (mailbox) => ({
        id: mailbox.uuid,
        address: mailbox.email,
        count: mailbox.unreadCount,
        connectionStatus: CONNECTION_STATUS[mailbox.status],
        connectionError: mailbox.errorDescription ?? undefined,
        removeAction: mailbox.folders.length === 0 ? "delete" : "disable",
        folders: [
          { id: getMailDestinationKey(mailbox.starred), kind: "starred" },
          ...mailbox.folders.map((folder) => ({
            id: folder.uuid,
            kind: folder.kind,
            name: folder.kind === "custom" ? folder.name : undefined,
            count: folder.unread_count,
            canClear: false,
          })),
          {
            id: getMailDestinationKey({ externalAccountUuid: mailbox.uuid, workspaceDrafts: true }),
            kind: "drafts",
            name: t("mail.sidebar.folders.workspaceDrafts"),
          },
        ],
      })),
    [t, tree],
  );

  function destinationForFolder(
    externalAccountUuid: string,
    folderUuid: string,
  ): MailDestination | undefined {
    const mailbox = mailboxes.getMailbox(externalAccountUuid);
    if (mailbox == null) return;
    const workspaceDrafts = { externalAccountUuid, workspaceDrafts: true } as const;
    if (folderUuid === getMailDestinationKey(workspaceDrafts)) return workspaceDrafts;
    return folderUuid === getMailDestinationKey(mailbox.starred)
      ? mailbox.starred
      : { externalAccountUuid, folderUuid };
  }

  function showFolderResult(result: MailFolderCommandResult): string | undefined {
    if (result === "saved") return;
    return t(
      result === "notEmpty" ? "mail.sidebar.folderNotEmpty" : "mail.sidebar.folderChangeError",
    );
  }

  return {
    accounts,
    activeAccountId: destination?.externalAccountUuid,
    activeFolderId: destination == null ? undefined : getMailDestinationKey(destination),
    loading: isLoading || (tree == null && error == null),
    error: error == null ? undefined : t("mail.sidebar.loadError"),
    onCompose: options.onCompose,
    onRemoveAccount: async (accountId, action) => {
      const result = await mailboxes.removeAccount(accountId, action);
      if (result === "removed") {
        options.onAccountRemoved?.(accountId);
        return;
      }
      if (result === "forbidden") return t("mail.account.forbidden");
      return t(action === "delete" ? "mail.account.deleteFailed" : "mail.account.disableFailed");
    },
    onCreateFolder: (accountId, name) =>
      mailboxes.createFolder(accountId, name).then(showFolderResult),
    folderActions: {
      rename: (accountId, folderId, name) =>
        mailboxes.renameFolder(accountId, folderId, name).then(showFolderResult),
      delete: (accountId, folderId) =>
        mailboxes.deleteFolder(accountId, folderId).then(showFolderResult),
    },
    onRetry: () => void mailboxes.refresh(),
    onSelectFolder: (externalAccountUuid, folderUuid) => {
      const target = destinationForFolder(externalAccountUuid, folderUuid);
      if (target != null) options.onSelectDestination(target);
    },
    onVisibleFoldersChange: (folders) => {
      options.onVisibleDestinationsChange(
        folders.flatMap(({ accountId, folderId }) => {
          const target = destinationForFolder(accountId, folderId);
          return target == null || target.workspaceDrafts ? [] : [target];
        }),
      );
    },
  };
}

export function useMailListProps(
  messages: ReturnType<typeof createMailMessages>,
  destination: MailDestination | null,
  {
    runtimeGeneration,
    ...options
  }: Pick<MailListProps, "title" | "selectedIds" | "onSelectionChange" | "onOpenMessage"> & {
    runtimeGeneration: number;
  },
): MailListProps {
  const { t } = useTranslation();
  const externalAccountUuid = destination?.workspaceDrafts
    ? undefined
    : destination?.externalAccountUuid;
  const folderUuid = destination?.folderUuid;
  const query = useMemo<MailMessageDestination | null>(() => {
    if (externalAccountUuid == null) return null;
    return folderUuid == null
      ? { externalAccountUuid, starred: true }
      : { externalAccountUuid, folderUuid };
  }, [externalAccountUuid, folderUuid]);
  const getSnapshot = useCallback(
    () => (query == null ? null : messages.getWindowSnapshot(query)),
    [messages, query],
  );
  const subscribe = useCallback(
    (listener: () => void) =>
      query == null ? () => {} : messages.subscribeWindow(query, listener),
    [messages, query],
  );
  const folderSnapshot = useSyncExternalStore(subscribe, getSnapshot);
  useEffect(() => {
    if (query != null) messages.openFolder(query);
  }, [messages, query, runtimeGeneration]);

  const {
    intent,
    snapshot: search,
    controls,
  } = useMailListSearch(messages, query, runtimeGeneration);
  const localSearch = search != null && "coverage" in search ? search : null;
  const serverSearch = search != null && "page" in search ? search : null;
  const snapshot = intent == null ? folderSnapshot : serverSearch;
  const page = snapshot?.page;
  const items = useMemo(() => {
    const uuids =
      localSearch?.uuids ?? (page == null ? [] : [...page.confirmedUuids, ...page.tailUuids]);
    return uuids.flatMap((uuid) => {
      const record = messages.getMessage(uuid);
      return record == null ? [] : [toListItem(record)];
    });
  }, [messages, page, localSearch?.uuids]);
  const loadMore = useCallback(() => {
    if (intent != null) {
      const current = messages.serverSearch.getSnapshot(intent);
      if (current.pending == null && current.error == null)
        void messages.serverSearch.loadMore(intent);
      return;
    }
    if (query == null) return;
    const current = messages.getWindowSnapshot(query);
    if (current.pending == null && current.error == null) void messages.loadMore(query);
  }, [messages, query, intent]);

  const error = snapshot?.error;
  const errorKey = error?.operation === "more" ? "mail.list.loadMoreError" : "mail.list.loadError";
  const retry = () => {
    if (intent?.query.mode === "server") void messages.serverSearch.retry(intent);
    else if (intent == null && query != null) void messages.retry(query);
  };
  return {
    ...options,
    messages: items,
    preserveOrder: true,
    search: query == null ? undefined : controls,
    loading:
      localSearch == null
        ? query != null && page == null && error == null
        : localSearch.status !== "ready",
    loadingMore: snapshot?.pending === "more",
    error: error == null ? undefined : t(errorKey),
    onRetry: error == null ? undefined : retry,
    gapBeforeId: page?.gapBeforeUuid,
    onLoadMore:
      page?.nextPageMarker != null && snapshot?.pending == null && error == null
        ? loadMore
        : undefined,
  };
}

export function useMailDraftListProps(
  drafts: ReturnType<typeof createMailDrafts>,
  senderId: string | undefined,
  runtimeGeneration: number,
  onOpenDraft: (senderId: string, uuid: string) => void,
): MailListProps {
  const { t } = useTranslation();
  const getSnapshot = useCallback(
    () => (senderId == null ? undefined : drafts.getList(senderId)),
    [drafts, senderId],
  );
  const snapshot = useSyncExternalStore(drafts.subscribeList, getSnapshot);
  useEffect(() => {
    if (senderId != null) void drafts.loadList(senderId);
  }, [drafts, senderId, runtimeGeneration]);

  const messages = useMemo(
    () =>
      (snapshot?.page?.items ?? []).map((message) => ({
        id: message.uuid,
        senderName: message.from_address,
        subject: message.subject,
        preview: getPreview(message.payload),
        sentAt: new Date(message.updated_at),
        unread: false,
        hasAttachments: message.attachment_urns.length > 0,
      })),
    [snapshot?.page],
  );
  const error = snapshot?.error;
  return {
    title: t("mail.sidebar.folders.workspaceDrafts"),
    draftsView: true,
    messages,
    preserveOrder: true,
    loading: snapshot?.page == null && error == null,
    loadingMore: snapshot?.pending === "more",
    error:
      error == null
        ? undefined
        : t(error === "more" ? "mail.list.loadMoreError" : "mail.list.loadError"),
    selectedIds: EMPTY_DRAFT_SELECTION,
    onSelectionChange: () => {},
    onOpenMessage: (uuid) => {
      if (senderId != null) onOpenDraft(senderId, uuid);
    },
    onRetry: () => {
      if (senderId != null) void drafts.loadList(senderId, error === "more");
    },
    onLoadMore:
      senderId != null &&
      snapshot?.page?.nextPageMarker != null &&
      snapshot.pending == null &&
      error == null
        ? () => void drafts.loadList(senderId, true)
        : undefined,
  };
}

const EMPTY_DRAFT_SELECTION: ReadonlySet<string> = new Set();
