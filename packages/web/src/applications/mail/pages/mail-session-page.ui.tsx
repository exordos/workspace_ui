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
import { isWorkspaceUuid } from "~/shared/lib/workspace-reference-urn.lib";
import { Button } from "~/shared/ui/button";
import { Icon } from "~/shared/ui/icon";
import { useMailActionProps } from "../features/actions/mail-action-props.hook";
import { MailOutgoingStatus, useMailComposeProps } from "../features/compose";
import { MailConnectDialog } from "../features/mailbox/mail-connect-dialog.ui";
import {
  useMailDraftListProps,
  useMailListProps,
  useMailSidebarProps,
} from "../features/mailbox/mailbox-props.hook";
import { useMailReaderProps } from "../features/reading/mail-reader-props.hook";
import { getMailDestinationKey } from "../model/mailboxes/mailboxes.model";
import { MailWorkspace } from "./mail-workspace.ui";
import type { MailDestination } from "../model/mailboxes/mailboxes.model";
import type {
  MailMessageDetailSnapshot,
  MailMessageRecord,
} from "../model/messages/mail-messages.model";
import type { getMailRuntime } from "../runtime/mail-runtime.lib";
import type { ReactNode } from "react";

const EMPTY_SELECTION: ReadonlySet<string> = new Set();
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
  destination: MailDestination | null,
  messageUuid?: string,
): string {
  const params = new URLSearchParams(search);
  params.delete("account");
  params.delete("folder");
  params.delete("view");
  params.delete("message");
  if (destination != null) {
    params.set("account", destination.externalAccountUuid);
    if (destination.folderUuid != null) params.set("folder", destination.folderUuid);
    else params.set("view", destination.workspaceDrafts ? "workspace-drafts" : "starred");
  }
  if (messageUuid != null) params.set("message", messageUuid);
  const query = params.toString();
  return query === "" ? "" : `?${query}`;
}

function readLastDestination(storageKey: string): MailDestination | null {
  try {
    return readDestination(new URLSearchParams(window.localStorage.getItem(storageKey) ?? ""));
  } catch {
    return null;
  }
}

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
  const { mailboxes, messages, getRuntimeContext, ownerKey, setActiveCacheScope, storageLimited } =
    runtime;
  const isStorageLimited = useSyncExternalStore(storageLimited.subscribe, storageLimited.getState);
  const storageKey = `workspace-last-mail-destination:${ownerKey}`;
  const [selection, setSelection] = useState<{ key: string; ids: ReadonlySet<string> }>();
  const [connectOpen, setConnectOpen] = useState(false);
  const connectTrigger = useRef<HTMLButtonElement>(null);
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const explicit = readDestination(params);
  const hasDestination = params.has("account") || params.has("folder") || params.has("view");
  const hasMessage = params.has("message");
  const messageUuid = readUuid(params.get("message"));
  const {
    tree,
    isLoading: catalogLoading,
    error: catalogError,
  } = useSyncExternalStore(mailboxes.subscribe, mailboxes.getSnapshot);
  const detail = useMailDetail(messages, messageUuid, runtimeGeneration);
  function resolvePreferredDestination() {
    const preferred = mailboxes.resolveDestination(null, readLastDestination(storageKey));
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

  const refreshOpenMail = useEffectEvent(() => {
    if (document.visibilityState !== "visible" || !navigator.onLine || getRuntimeContext() == null)
      return;
    void mailboxes.refresh();
    if (draftSender != null) void runtime.drafts.loadList(draftSender);
    if (messageDestination != null) void messages.refreshFolder(messageDestination);
    if (messageUuid != null) void messages.refreshMessage(messageUuid);
    void messages.outgoing.reconcile();
  });
  useEffect(() => {
    const controller = new AbortController();
    const resume = () => refreshOpenMail();
    const options = { signal: controller.signal };
    window.addEventListener("focus", resume, options);
    window.addEventListener("online", resume, options);
    document.addEventListener("visibilitychange", resume, options);
    return () => controller.abort();
  }, []);
  useEffect(() => {
    void messages.outgoing.reconcile();
  }, [messages, runtimeGeneration]);

  const canonicalSearch =
    destination != null && (!hasMessage || record != null)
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
    try {
      window.localStorage.setItem(storageKey, preferredFolder);
    } catch {
      // Reading mail does not depend on saving the preferred folder.
    }
  }, [canonicalSearch, preferredFolder, search, storageKey]);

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

  const { compose, onCompose, openSavedDraft, openFailedDraft, openResponse } = useMailComposeProps(
    runtime.drafts,
    messages,
    tree?.mailboxes,
    destination?.externalAccountUuid,
  );
  const sidebar = useMailSidebarProps(mailboxes, destination, {
    runtimeGeneration,
    onSelectDestination: selectDestination,
    onVisibleDestinationsChange: messages.warmVisible,
    onCompose,
    onAccountRemoved: (uuid) => {
      if (uuid === (explicit?.externalAccountUuid ?? destination?.externalAccountUuid)) {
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
  const draftList = useMailDraftListProps(
    runtime.drafts,
    draftSender,
    runtimeGeneration,
    openSavedDraft,
  );
  const { listActions, readerActions } = useMailActionProps(
    messages,
    runtime.messageActions,
    list.selectedIds,
    record,
    runtimeGeneration,
  );
  const reader = useMailReaderProps(record, {
    actions: readerActions,
    onBack: closeReader,
    onRespond: openResponse,
    senderEmail: tree?.mailboxes.get(record?.message.external_account_uuid ?? "")?.email,
    getRuntimeContext,
    isAvailable: (uuid) =>
      uuid === messageUuid &&
      getRuntimeContext() != null &&
      messages.getMessageDetail(uuid).record != null,
  });

  const folderUnavailable =
    explicitResolution?.status === "unavailable" ||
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

  return (
    <>
      <MailWorkspace
        sidebar={{ ...sidebar, connectAction: hasMailboxes ? connectAction : undefined }}
        list={draftSender == null ? { ...list, ...listActions } : draftList}
        listState={destination == null ? (folderNotice ?? connectNotice) : undefined}
        storageNotice={isStorageLimited ? t("mail.route.storageLimited") : undefined}
        outgoingStatus={
          <MailOutgoingStatus
            outgoing={messages.outgoing}
            mailboxes={tree?.mailboxes}
            onCopyFailed={openFailedDraft}
          />
        }
        reader={reader}
        readerState={readerState}
        compose={compose}
      />
      {connectOpen ? (
        <MailConnectDialog
          onConnect={mailboxes.connectAccount}
          onClose={() => setConnectOpen(false)}
          onRestoreFocus={() => connectTrigger.current?.focus({ preventScroll: true })}
        />
      ) : null}
    </>
  );
}
