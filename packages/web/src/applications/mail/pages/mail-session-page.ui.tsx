import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "~/i18n/i18n";
import { env } from "~/shared/lib/env";
import { localStore } from "~/shared/lib/local-store";
import { toast } from "~/shared/lib/toast/toast";
import { isWorkspaceUuid } from "~/shared/lib/workspace-reference-urn.lib";
import { Button } from "~/shared/ui/button";
import { Icon } from "~/shared/ui/icon";
import { useMailActionProps } from "../features/actions/mail-action-props.hook";
import { MailOutbox, useMailComposeProps } from "../features/compose";
import { useMailOutgoingNotifications } from "../features/compose/mail-outgoing-notifications.hook";
import { MailConnectDialog } from "../features/mailbox/mail-connect-dialog.ui";
import { parseMailPresets } from "../features/mailbox/mail-presets.lib";
import {
  useMailDraftListProps,
  useMailListProps,
  useMailSidebarProps,
} from "../features/mailbox/mailbox-props.hook";
import { useMailReaderProps } from "../features/reading/mail-reader-props.hook";
import { getMailDestinationKey } from "../model/mailboxes/mailboxes.model";
import { needsMailOutboxAttention } from "../model/messages/mail-outgoing.model";
import { MailWorkspace } from "./mail-workspace.ui";
import type { MailDestination } from "../model/mailboxes/mailboxes.model";
import type {
  MailMessageDetailSnapshot,
  MailMessageRecord,
} from "../model/messages/mail-messages.model";
import type { MailOutboxItem } from "../model/messages/mail-outgoing.model";
import type { getMailRuntime } from "../runtime/mail-runtime.lib";
import type { ReactNode } from "react";

const EMPTY_SELECTION: ReadonlySet<string> = new Set();
const MAIL_PRESETS = parseMailPresets(env.MAIL_PRESETS);
const SIDEBAR_CONNECT_BUTTON = {
  variant: "neutral",
  appearance: "ghost",
  fullWidth: true,
  size: "lg",
  leadingIcon: <Icon name="plus" size={20} className="p-[3px]" />,
  className: "h-[42px]! justify-start! text-text-secondary!",
} as const;

function readUuid(value: string | null): string | null {
  return isWorkspaceUuid(value) ? value.toLowerCase() : null;
}

function readDestination(params: URLSearchParams): MailDestination | null {
  const externalAccountUuid = readUuid(params.get("account"));
  if (externalAccountUuid == null) return null;
  const folderUuid = readUuid(params.get("folder"));
  const view = params.get("view");
  if (!params.has("view") && folderUuid != null) return { externalAccountUuid, folderUuid };
  if (!params.has("folder") && view === "starred") {
    return { externalAccountUuid, starred: true };
  }
  if (!params.has("folder") && view === "workspace-drafts")
    return { externalAccountUuid, workspaceDrafts: true };
  return null;
}

function mailSearch(
  search: string,
  destination: MailDestination | { externalAccountUuid: string; outbox: true } | null,
  messageUuid?: string,
): string {
  const params = new URLSearchParams(search);
  params.delete("account");
  params.delete("folder");
  params.delete("view");
  params.delete("message");
  if (destination != null) {
    params.set("account", destination.externalAccountUuid);
    if ("outbox" in destination) params.set("view", "outbox");
    else if (destination.folderUuid != null) params.set("folder", destination.folderUuid);
    else params.set("view", destination.workspaceDrafts ? "workspace-drafts" : "starred");
  }
  if (messageUuid != null) params.set("message", messageUuid);
  const query = params.toString();
  return query === "" ? "" : `?${query}`;
}

const lastDestination = localStore.define({
  key: "workspace-last-mail-destination",
  defaults: { search: "" },
  format: "text",
  parse: (value) => ({ search: typeof value === "string" ? value : "" }),
  serialize: ({ search }) => search,
});

function getReaderDestination(
  record: MailMessageRecord | null,
  selected: MailDestination | null,
): MailDestination | null {
  const message = record?.message;
  if (message?.external_account_uuid == null) return selected;
  if (
    selected?.starred === true &&
    selected.externalAccountUuid === message.external_account_uuid
  ) {
    return selected;
  }
  return { externalAccountUuid: message.external_account_uuid, folderUuid: message.folder_uuid };
}

function useMailDetail(
  messages: ReturnType<typeof getMailRuntime>["messages"],
  messageUuid: string | null,
  runtimeGeneration: number,
) {
  const getDetail = useCallback(
    () => (messageUuid == null ? null : messages.getMessageDetail(messageUuid)),
    [messageUuid, messages],
  );
  const subscribeDetail = useCallback(
    (listener: () => void) =>
      messageUuid == null ? () => {} : messages.subscribeMessage(messageUuid, listener),
    [messageUuid, messages],
  );
  const detail = useSyncExternalStore(subscribeDetail, getDetail);
  useEffect(() => {
    if (messageUuid != null) void messages.openMessage(messageUuid);
  }, [messageUuid, messages, runtimeGeneration]);
  return detail;
}

function MailRouteNotice({
  label,
  alert,
  children,
}: Readonly<{ label: string; alert?: boolean; children: ReactNode }>) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-4 text-text-muted">
      <p role={alert ? "alert" : "status"}>{label}</p>
      <div className="flex gap-2">{children}</div>
    </div>
  );
}

function MailDetailNotice({
  isMalformed,
  detail,
  catalogFailed,
  onBack,
  onRetry,
}: Readonly<{
  isMalformed: boolean;
  detail: MailMessageDetailSnapshot | null;
  catalogFailed: boolean;
  onBack: () => void;
  onRetry: () => void;
}>) {
  const { t } = useTranslation();
  const unavailable = isMalformed || detail?.unavailable === true;
  const failed = detail?.error != null || (detail?.pending === true && catalogFailed);
  let label = t("mail.route.loadingMessage");
  if (unavailable) label = t("mail.route.messageUnavailable");
  else if (failed) label = t("mail.route.loadMessageError");

  return (
    <MailRouteNotice label={label} alert={unavailable || failed}>
      <Button type="button" onClick={onBack}>
        {t("mail.reader.back")}
      </Button>
      {failed && !unavailable ? (
        <Button type="button" onClick={onRetry}>
          {t("mail.list.retry")}
        </Button>
      ) : null}
    </MailRouteNotice>
  );
}

export function MailSessionPage({
  runtime,
  runtimeGeneration,
}: Readonly<{ runtime: ReturnType<typeof getMailRuntime>; runtimeGeneration: number }>) {
  const { t } = useTranslation();
  const { pathname, search, hash, state: locationState } = useLocation();
  const entryState: unknown = locationState;
  const navigate = useNavigate();
  const { mailboxes, messages, getRuntimeContext, setActiveCacheScope, storageLimited } = runtime;
  const { outgoing } = messages;
  const isStorageLimited = useSyncExternalStore(storageLimited.subscribe, storageLimited.getState);
  const [selection, setSelection] = useState<{ key: string; ids: ReadonlySet<string> }>();
  const [connectOpen, setConnectOpen] = useState(false);
  const connectTrigger = useRef<HTMLButtonElement>(null);
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const isOutbox = params.get("view") === "outbox";
  const requestedOutboxAccount = isOutbox ? readUuid(params.get("account")) : null;
  const explicit = isOutbox ? null : readDestination(params);
  const hasDestination = params.has("account") || params.has("folder") || params.has("view");
  const hasMessage = !isOutbox && params.has("message");
  const messageUuid = hasMessage ? readUuid(params.get("message")) : null;
  const {
    tree,
    isLoading: catalogLoading,
    error: catalogError,
  } = useSyncExternalStore(mailboxes.subscribe, mailboxes.getSnapshot);
  const outboxItems = useSyncExternalStore(outgoing.subscribe, outgoing.getOutbox);
  const outboxLoadState = useSyncExternalStore(outgoing.subscribe, outgoing.getOutboxLoadState);
  const outboxes = useMemo(() => {
    const byMailbox = new Map<string, MailOutboxItem[]>();
    for (const item of outboxItems) {
      if (!tree?.mailboxes.has(item.mailboxUuid)) continue;
      const attempts = byMailbox.get(item.mailboxUuid);
      if (attempts == null) byMailbox.set(item.mailboxUuid, [item]);
      else attempts.push(item);
    }
    return byMailbox;
  }, [outboxItems, tree?.mailboxes]);
  const outboxMailbox = isOutbox
    ? params.has("account")
      ? tree?.mailboxes.get(requestedOutboxAccount ?? "")
      : tree?.mailboxes.values().next().value
    : undefined;
  const outboxAccountId = outboxMailbox?.uuid;
  const openOutbox = useCallback(
    (mailboxUuid: string) => {
      const targetSearch = mailSearch(search, { externalAccountUuid: mailboxUuid, outbox: true });
      if (targetSearch !== search) {
        void navigate({ pathname, search: targetSearch, hash });
      }
    },
    [hash, navigate, pathname, search],
  );
  useMailOutgoingNotifications({
    outgoing,
    mailboxes: tree?.mailboxes,
    onOpenOutbox: openOutbox,
    isCurrent: () => getRuntimeContext()?.runtimeGeneration === runtimeGeneration,
    runtimeGeneration,
  });
  const detail = useMailDetail(messages, messageUuid, runtimeGeneration);
  function resolvePreferredDestination() {
    const preferred = mailboxes.resolveDestination(
      null,
      readDestination(new URLSearchParams(lastDestination.get().search)),
    );
    return preferred.status === "available" ? preferred.destination : null;
  }
  const explicitResolution = explicit == null ? null : mailboxes.resolveDestination(explicit);
  const selected =
    explicitResolution?.status === "available" ? explicitResolution.destination : null;
  const record = detail?.record ?? null;
  const listDestination = hasMessage || hasDestination ? selected : resolvePreferredDestination();
  const destination = getReaderDestination(record, listDestination);
  const destinationKey = destination == null ? "" : getMailDestinationKey(destination);
  const draftSender = destination?.workspaceDrafts ? destination.externalAccountUuid : undefined;
  const messageDestination = destination?.workspaceDrafts ? null : destination;
  const cacheWindowKey =
    messageDestination == null ? undefined : messages.getWindowKey(messageDestination);
  useLayoutEffect(
    () => setActiveCacheScope({ windowKey: cacheWindowKey, messageUuid: messageUuid ?? undefined }),
    [cacheWindowKey, messageUuid, setActiveCacheScope],
  );

  const refreshOpenMail = useEffectEvent((reconnected: boolean) => {
    if (document.visibilityState !== "visible" || !navigator.onLine || getRuntimeContext() == null)
      return;
    void mailboxes.refresh();
    if (draftSender != null) void runtime.drafts.loadList(draftSender);
    if (messageDestination != null) void messages.refreshFolder(messageDestination);
    if (messageUuid != null) void messages.refreshMessage(messageUuid);
    void outgoing.reconcileAttempts();
    void (reconnected ? outgoing.refreshOutbox() : outgoing.refreshOutboxIfStale());
  });
  useEffect(() => {
    const controller = new AbortController();
    const resume = () => refreshOpenMail(false);
    const options = { signal: controller.signal };
    window.addEventListener("focus", resume, options);
    window.addEventListener("online", () => refreshOpenMail(true), options);
    document.addEventListener("visibilitychange", resume, options);
    return () => controller.abort();
  }, []);
  useEffect(() => {
    void outgoing.reconcileAttempts();
    void outgoing.refreshOutboxIfStale();
  }, [outgoing, runtimeGeneration]);

  const canonicalSearch = isOutbox
    ? outboxAccountId == null
      ? null
      : mailSearch(search, { externalAccountUuid: outboxAccountId, outbox: true })
    : destination != null && (!hasMessage || record != null)
      ? mailSearch(search, destination, messageUuid ?? undefined)
      : null;
  const preferredFolder = destination == null ? null : mailSearch("", destination);

  useEffect(() => {
    if (canonicalSearch == null || canonicalSearch === search) return;
    void navigate(
      { pathname, search: canonicalSearch, hash },
      { replace: true, state: entryState },
    );
  }, [canonicalSearch, pathname, search, hash, entryState, navigate]);

  useEffect(() => {
    if (preferredFolder == null || canonicalSearch !== search) return;
    if (getRuntimeContext()?.runtimeGeneration !== runtimeGeneration) return;
    lastDestination.set({ search: preferredFolder });
  }, [canonicalSearch, preferredFolder, search, getRuntimeContext, runtimeGeneration]);

  function selectDestination(target: MailDestination) {
    const targetSearch = mailSearch(search, target);
    if (targetSearch !== search) void navigate({ pathname, search: targetSearch, hash });
  }

  function goToFolders(target: MailDestination | null) {
    void navigate({ pathname, search: mailSearch(search, target), hash }, { replace: true });
  }

  function closeReader() {
    if (
      entryState != null &&
      typeof entryState === "object" &&
      "mailReaderFromList" in entryState &&
      entryState.mailReaderFromList === true
    ) {
      void navigate(-1);
      return;
    }
    goToFolders(destination ?? resolvePreferredDestination());
  }

  const { compose, onCompose, openSavedDraft, openLocalDraft, openFailedDraft, openResponse } =
    useMailComposeProps(
      runtime.drafts,
      messages,
      tree?.mailboxes,
      outboxAccountId ?? destination?.externalAccountUuid,
    );
  const sidebar = useMailSidebarProps(mailboxes, destination, {
    runtimeGeneration,
    onSelectDestination: selectDestination,
    onVisibleDestinationsChange: messages.warmVisible,
    onCompose,
    onAccountRemoved: (uuid) => {
      if (
        uuid ===
        (requestedOutboxAccount ??
          outboxAccountId ??
          explicit?.externalAccountUuid ??
          destination?.externalAccountUuid)
      ) {
        goToFolders(resolvePreferredDestination());
      }
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) {
          connectTrigger.current?.focus({ preventScroll: true });
        }
      });
    },
  });
  const folder =
    destination?.folderUuid == null ? undefined : mailboxes.getFolder(destination.folderUuid);
  const folderLabel =
    folder?.kind === "custom"
      ? folder.name
      : t(`mail.sidebar.folders.${folder?.kind ?? "starred"}`);
  const list = useMailListProps(messages, messageDestination, {
    runtimeGeneration,
    title: destination == null ? t("nav.mail") : folderLabel,
    selectedIds: selection?.key === destinationKey ? selection.ids : EMPTY_SELECTION,
    onSelectionChange: (ids) => setSelection({ key: destinationKey, ids }),
    onOpenMessage: (uuid) => {
      if (destination == null) return;
      void navigate(
        { pathname, search: mailSearch(search, destination, uuid), hash },
        { state: { mailReaderFromList: true } },
      );
    },
  });
  const draftList = useMailDraftListProps(runtime.drafts, draftSender, {
    senderEmail: draftSender == null ? undefined : tree?.mailboxes.get(draftSender)?.email,
    runtimeGeneration,
    onOpenSavedDraft: openSavedDraft,
    onOpenLocalDraft: openLocalDraft,
  });
  const { listActions, readerActions } = useMailActionProps(
    messages,
    runtime.messageActions,
    list.selectedIds,
    record,
    messageUuid,
    runtimeGeneration,
    closeReader,
  );
  const reader = useMailReaderProps(record, {
    actions: readerActions,
    onRespond: openResponse,
    senderEmail: tree?.mailboxes.get(record?.message.external_account_uuid ?? "")?.email,
    getRuntimeContext,
    isAvailable: (uuid) =>
      uuid === messageUuid &&
      getRuntimeContext() != null &&
      messages.getMessageDetail(uuid).record != null,
  });

  const folderUnavailable = isOutbox
    ? params.has("account") &&
      (requestedOutboxAccount == null || (tree != null && outboxMailbox == null))
    : explicitResolution?.status === "unavailable" ||
      (hasDestination && explicit == null && tree != null);
  const folderNotice = folderUnavailable ? (
    <MailRouteNotice label={t("mail.route.folderUnavailable")} alert>
      <Button type="button" onClick={() => goToFolders(resolvePreferredDestination())}>
        {t("mail.route.backToFolders")}
      </Button>
    </MailRouteNotice>
  ) : null;
  const readerState =
    hasMessage && reader == null
      ? {
          messageId: messageUuid ?? "invalid",
          content: (
            <MailDetailNotice
              isMalformed={messageUuid == null}
              detail={detail}
              catalogFailed={tree == null && catalogError != null}
              onBack={closeReader}
              onRetry={() => {
                if (catalogError != null) void mailboxes.refresh();
                if (messageUuid != null) void messages.refreshMessage(messageUuid);
              }}
            />
          ),
        }
      : undefined;

  const hasMailboxes = (tree?.mailboxes.size ?? 0) > 0;
  const showWelcome = tree?.mailboxes.size === 0 && !catalogLoading && catalogError == null;
  const connectAction = (
    <Button
      ref={connectTrigger}
      type="button"
      {...(hasMailboxes ? SIDEBAR_CONNECT_BUTTON : undefined)}
      onClick={() => setConnectOpen(true)}
    >
      {t("mail.connect.action")}
    </Button>
  );
  const connectNotice = showWelcome ? (
    <MailRouteNotice label={t("mail.connect.welcome")}>{connectAction}</MailRouteNotice>
  ) : undefined;
  const sidebarAccounts = useMemo(
    () =>
      sidebar.accounts.map((account) => {
        const attempts = outboxes.get(account.id);
        const selected = account.id === outboxAccountId;
        if (attempts == null && !selected) return account;
        return {
          ...account,
          outbox: {
            selected,
            attentionCount: attempts?.filter(needsMailOutboxAttention).length ?? 0,
            onSelect: () => openOutbox(account.id),
          },
        };
      }),
    [sidebar.accounts, outboxes, outboxAccountId, openOutbox],
  );
  const outboxView =
    isOutbox && !folderUnavailable && (outboxMailbox != null || !showWelcome) ? (
      <MailOutbox
        key={outboxAccountId}
        attempts={outboxAccountId == null ? [] : (outboxes.get(outboxAccountId) ?? [])}
        mailboxLabel={outboxMailbox?.email}
        loading={catalogLoading || outboxLoadState === "idle" || outboxLoadState === "loading"}
        error={catalogError != null || outboxLoadState === "error"}
        onRefresh={() => {
          if (catalogError != null) void mailboxes.refresh();
          void outgoing.refreshOutbox();
        }}
        onCopyFailed={openFailedDraft}
        onRetry={async (serverUuid) => {
          try {
            await outgoing.retrySend(serverUuid);
          } catch {
            if (getRuntimeContext()?.runtimeGeneration === runtimeGeneration) {
              toast.error(t("mail.compose.sendError"));
            }
          }
        }}
      />
    ) : undefined;

  return (
    <>
      <MailWorkspace
        sidebar={{
          ...sidebar,
          accounts: sidebarAccounts,
          activeAccountId: outboxAccountId ?? sidebar.activeAccountId,
          connectAction: hasMailboxes ? connectAction : undefined,
        }}
        list={draftSender == null ? { ...list, ...listActions } : draftList}
        listState={
          outboxView ?? (destination == null ? (folderNotice ?? connectNotice) : undefined)
        }
        storageNotice={isStorageLimited ? t("mail.route.storageLimited") : undefined}
        reader={reader}
        readerState={readerState}
        compose={compose}
      />
      {connectOpen ? (
        <MailConnectDialog
          presets={MAIL_PRESETS}
          onConnect={mailboxes.connectAccount}
          onClose={() => setConnectOpen(false)}
          onRestoreFocus={() => connectTrigger.current?.focus({ preventScroll: true })}
        />
      ) : null}
    </>
  );
}
