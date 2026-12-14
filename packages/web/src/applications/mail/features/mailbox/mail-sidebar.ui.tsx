import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { useTranslation } from "~/i18n/i18n";
import { AppDialog, AppDialogFormFooter } from "~/shared/ui/app-dialog";
import { Avatar } from "~/shared/ui/avatar";
import { Badge } from "~/shared/ui/badge";
import { Button } from "~/shared/ui/button";
import { CompactTextField, CompactTextFieldInput } from "~/shared/ui/compact-text-field";
import { DropdownMenu } from "~/shared/ui/dropdown-menu";
import { Icon } from "~/shared/ui/icon";
import type { IconName } from "~/shared/ui/icon";
import { Spinner } from "~/shared/ui/loading";
import { ScrollArea } from "~/shared/ui/scroll-area";
import { Sidebar } from "~/shared/ui/sidebar";
import { MailAccountActions } from "./mail-account-actions.ui";
import type { MailAccountRemoval } from "../../model/mailboxes/mailboxes.model";
import type { ReactNode, SubmitEvent } from "react";
import "./mail-sidebar.css";

export type MailFolderKind =
  "inbox" | "starred" | "sent" | "drafts" | "archive" | "spam" | "trash" | "custom";

/** Folder data shown in the navigation. The sender supplies custom folder names. */
export interface MailSidebarFolder {
  id: string; // Unique within its account.
  kind: MailFolderKind;
  name?: string; // Omit to use the localized standard folder name.
  count?: number; // Count displayed on the row, when greater than zero.
}

/** A visible mail account and its currently available folders. */
export interface MailSidebarAccount {
  id: string;
  address: string;
  avatarUrl?: string;
  avatarTone?: "purple" | "blue" | "orange" | "green";
  count?: number; // Count displayed on a collapsed or expanded account.
  folders: readonly MailSidebarFolder[];
  defaultExpanded?: boolean; // Initial disclosure state.
  connectionStatus?: "connecting" | "error";
  connectionError?: string;
  removeAction?: MailAccountRemoval;
  outbox?: {
    selected: boolean;
    attentionCount: number;
    onSelect: () => void;
  };
}

export interface MailSidebarVisibleFolder {
  accountId: string;
  folderId: string;
}

type FolderCommand = Promise<string | undefined> | void;

/** Caller-owned mailbox navigation and optional folder management intents. */
export interface MailSidebarProps {
  accounts: readonly MailSidebarAccount[];
  activeAccountId?: string;
  activeFolderId?: string;
  onSelectFolder: (accountId: string, folderId: string) => void;
  onVisibleFoldersChange?: (folders: readonly MailSidebarVisibleFolder[]) => void;
  onCompose?: () => void;
  connectAction?: ReactNode;
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
  onRemoveAccount?: (accountId: string, action: MailAccountRemoval) => Promise<string | undefined>;
  onCreateFolder?: (accountId: string, name: string) => FolderCommand;
  folderActions?: {
    rename: (accountId: string, folderId: string, name: string) => FolderCommand;
    delete: (accountId: string, folderId: string) => FolderCommand;
  };
  className?: string;
}

const folderIcons: Record<MailFolderKind, IconName> = {
  inbox: "mail_activity",
  starred: "star_outline",
  sent: "send_outline",
  drafts: "drafts",
  archive: "archive",
  spam: "report",
  trash: "delete",
  custom: "folder",
};

// These assets have less padding than the corresponding 28px Figma slots.
const folderIconSizes: Partial<Record<MailFolderKind, number>> = { starred: 24, trash: 18 };

const avatarToneStyles: Record<NonNullable<MailSidebarAccount["avatarTone"]>, string> = {
  purple: "bg-indicator-purple! text-on-accent!",
  blue: "bg-indicator-blue! text-on-accent!",
  orange: "bg-indicator-orange! text-on-accent!",
  green: "bg-indicator-green! text-on-accent!",
};

interface AccountGroupProps extends Pick<
  MailSidebarProps,
  | "activeAccountId"
  | "activeFolderId"
  | "onSelectFolder"
  | "onCreateFolder"
  | "onRemoveAccount"
  | "folderActions"
> {
  account: MailSidebarAccount;
  expandedInitially: boolean;
}

// Each account keeps its own disclosure and inline folder form state.
function AccountGroup({
  account,
  expandedInitially,
  activeAccountId,
  activeFolderId,
  onSelectFolder,
  onCreateFolder,
  onRemoveAccount,
  folderActions,
}: Readonly<AccountGroupProps>) {
  const { t, locale } = useTranslation();
  const [expanded, setExpanded] = useState(expandedInitially);
  const [editingFolder, setEditingFolder] = useState<"new" | { id: string }>();
  const [folderName, setFolderName] = useState("");
  const [folderMenu, setFolderMenu] = useState<string>();
  const [removingFolder, setRemovingFolder] = useState<{
    id: string;
    name: string;
  }>();
  const [folderPending, setFolderPending] = useState(false);
  const [folderError, setFolderError] = useState<string>();
  const folderNameInput = useRef<HTMLInputElement>(null);
  const newFolderButton = useRef<HTMLButtonElement>(null);
  const folderActionButton = useRef<HTMLButtonElement>(null);
  const foldersId = useId();
  const initial = Array.from(account.address.trim())[0]?.toLocaleUpperCase(locale) ?? "";
  const accountTone = account.avatarTone ? avatarToneStyles[account.avatarTone] : "";
  const accountSelected = account.id === activeAccountId;
  const { outbox, removeAction } = account;
  const lastDraft = account.folders.findLastIndex(({ kind }) => kind === "drafts");
  const outboxRow =
    outbox == null ? null : (
      <MailboxNavigationRow
        key="outbox"
        name={t("mail.outbox.title")}
        selected={outbox.selected}
        onSelect={outbox.onSelect}
        icon="send_outline"
        count={outbox.attentionCount}
        countDescription={
          outbox.attentionCount > 0
            ? t("mail.outbox.attentionCount", { count: outbox.attentionCount })
            : undefined
        }
      />
    );
  const visibleOutboxRow = expanded ? outboxRow : null;

  const openFolderForm = (folder?: { id: string; name: string }) => {
    setEditingFolder(folder ?? "new");
    setFolderName(folder?.name ?? "");
    setFolderError(undefined);
    requestAnimationFrame(() => folderNameInput.current?.focus());
  };

  const closeFolderForm = () => {
    setEditingFolder(undefined);
    setFolderError(undefined);
    requestAnimationFrame(() => {
      (editingFolder === "new" ? newFolderButton : folderActionButton).current?.focus();
    });
  };

  const runFolderCommand = async (command: () => FolderCommand) => {
    setFolderPending(true);
    setFolderError(undefined);
    try {
      const error = await command();
      if (typeof error === "string") setFolderError(error);
      return error == null;
    } finally {
      setFolderPending(false);
    }
  };

  const submitFolderName = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = folderName.trim();
    if (name.length === 0 || editingFolder == null || folderPending) return;
    const saved = await runFolderCommand(() =>
      editingFolder === "new"
        ? onCreateFolder?.(account.id, name)
        : folderActions?.rename(account.id, editingFolder.id, name),
    );
    if (saved) closeFolderForm();
  };

  const submitRemoval = async () => {
    if (removingFolder == null || folderPending) return;
    if (await runFolderCommand(() => folderActions?.delete(account.id, removingFolder.id))) {
      setRemovingFolder(undefined);
    }
  };

  const closeRemoval = () => {
    if (folderPending) return;
    setRemovingFolder(undefined);
    setFolderError(undefined);
  };

  return (
    <li className="min-w-0">
      <div className="mail-account-header hover:bg-sidebar-item-hover flex min-w-0 rounded-lg">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={foldersId}
          onClick={() => setExpanded(!expanded)}
          title={account.address}
          className="flex min-h-7 min-w-0 flex-1 items-center gap-2 rounded-lg px-3 text-sm text-text-primary"
        >
          <Icon
            name={expanded ? "chevron-up" : "chevron-down"}
            size={20}
            className="shrink-0 text-icon-base"
          />
          <span aria-hidden="true" className="shrink-0">
            <Avatar
              size="sm"
              src={account.avatarUrl}
              className={`size-7! border-none ${accountTone}`}
            >
              {initial}
            </Avatar>
          </span>
          <span className="min-w-0 flex-1 truncate text-left">{account.address}</span>
          {account.count != null && account.count > 0 ? (
            <Badge count={account.count} size="sm" className="shrink-0" />
          ) : null}
        </button>
        {removeAction != null && onRemoveAccount != null ? (
          <MailAccountActions
            address={account.address}
            action={removeAction}
            onRemove={(action) => onRemoveAccount(account.id, action)}
          />
        ) : null}
      </div>
      {account.connectionStatus == null ? null : (
        <p
          role={account.connectionStatus === "error" ? "alert" : "status"}
          title={account.connectionError}
          className={`px-3 pt-1 text-xs ${account.connectionStatus === "error" ? "text-notice-base" : "text-text-secondary"}`}
        >
          {t(`mail.connect.${account.connectionStatus}`)}
        </p>
      )}
      <ul id={foldersId} aria-label={account.address} hidden={!expanded} className="mt-2">
        {account.folders.flatMap((folder, index) => {
          const name = folder.name ?? t(`mail.sidebar.folders.${folder.kind}`);
          const selected = accountSelected && activeFolderId === folder.id;
          return [
            <MailboxNavigationRow
              key={folder.id}
              name={name}
              selected={selected}
              onSelect={() => onSelectFolder(account.id, folder.id)}
              icon={folderIcons[folder.kind]}
              iconSize={folderIconSizes[folder.kind]}
              dangerIcon={folder.kind === "trash"}
              count={folder.count}
              accountId={account.id}
              folderId={folder.id}
            >
              {folder.kind === "custom" && folderActions != null ? (
                <DropdownMenu
                  open={folderMenu === folder.id}
                  onOpenChange={(open) => setFolderMenu(open ? folder.id : undefined)}
                  items={[
                    {
                      type: "action",
                      label: t("common.rename"),
                      onSelect: () => openFolderForm({ id: folder.id, name }),
                    },
                    {
                      type: "action",
                      label: t("common.delete"),
                      danger: true,
                      onSelect: () => {
                        setFolderError(undefined);
                        setRemovingFolder({ id: folder.id, name });
                      },
                    },
                  ]}
                  trigger={
                    <Button
                      type="button"
                      size="sm"
                      variant="neutral"
                      appearance="ghost"
                      disabled={folderPending}
                      aria-label={t("mail.sidebar.folderActions", { name })}
                      onFocus={(event) => {
                        folderActionButton.current = event.currentTarget;
                      }}
                      className="h-auto! px-3! text-icon-base! shrink-0"
                    >
                      <Icon name="moreVert" size={18} />
                    </Button>
                  }
                />
              ) : null}
            </MailboxNavigationRow>,
            index === lastDraft ? visibleOutboxRow : null,
          ];
        })}
        {lastDraft < 0 ? visibleOutboxRow : null}
        <li>
          {editingFolder != null ? (
            <form
              className="flex items-center gap-2 p-2"
              onSubmit={(event) => void submitFolderName(event)}
            >
              <CompactTextField className="keyboard-focus-fields keyboard-focus-field-ring min-w-0 flex-1">
                <CompactTextFieldInput
                  name="folderName"
                  ref={folderNameInput}
                  value={folderName}
                  readOnly={folderPending}
                  aria-label={t("mail.sidebar.folderName")}
                  placeholder={t("mail.sidebar.folderName")}
                  onChange={(event) => setFolderName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape" && !folderPending) {
                      event.stopPropagation();
                      closeFolderForm();
                    }
                  }}
                  maxLength={255}
                />
              </CompactTextField>
              <Button
                type="submit"
                size="sm"
                disabled={folderPending || folderName.trim().length === 0}
                aria-label={t(
                  editingFolder === "new" ? "mail.sidebar.createFolder" : "common.save",
                )}
                className="size-8 px-0"
              >
                <Icon name="check" size={18} />
              </Button>
              <Button
                type="button"
                size="sm"
                variant="neutral"
                appearance="ghost"
                aria-label={t("common.cancel")}
                onClick={closeFolderForm}
                disabled={folderPending}
                className="size-8 px-0"
              >
                <Icon name="close" size={18} />
              </Button>
            </form>
          ) : (
            <Button
              ref={newFolderButton}
              type="button"
              variant="neutral"
              appearance="ghost"
              size="lg"
              fullWidth
              disabled={folderPending || onCreateFolder == null}
              leadingIcon={<Icon name="plus" size={20} className="p-[3px]" />}
              onClick={() => openFolderForm()}
              className="h-[42px]! text-text-secondary!"
            >
              {t("mail.sidebar.newFolder")}
            </Button>
          )}
        </li>
      </ul>
      {!expanded && outboxRow != null ? (
        <ul aria-label={account.address} className="mt-2">
          {outboxRow}
        </ul>
      ) : null}
      {folderPending ? (
        <p role="status" className="px-3 py-1 text-sm text-text-secondary">
          {t("mail.actions.pending")}
        </p>
      ) : null}
      {folderError != null && removingFolder == null ? (
        <p role="alert" className="px-3 py-1 text-sm text-danger">
          {folderError}
        </p>
      ) : null}
      <AppDialog
        open={removingFolder != null}
        onOpenChange={(open) => {
          if (!open) closeRemoval();
        }}
        showCloseButton={!folderPending}
        title={t("mail.sidebar.deleteNamed", { name: removingFolder?.name ?? "" })}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          (folderActionButton.current?.isConnected
            ? folderActionButton.current
            : newFolderButton.current
          )?.focus();
        }}
        footer={
          <AppDialogFormFooter
            cancelLabel={t("common.cancel")}
            submitLabel={t("common.delete")}
            isSubmitting={folderPending}
            onCancel={closeRemoval}
            onSubmit={() => void submitRemoval()}
          />
        }
      >
        <p className="text-sm text-text-secondary">{t("mail.sidebar.deleteConfirm")}</p>
        {folderError != null ? (
          <p role="alert" className="mt-2 text-sm text-danger">
            {folderError}
          </p>
        ) : null}
      </AppDialog>
    </li>
  );
}

function useVisibleFolders(
  accounts: readonly MailSidebarAccount[],
  onChange: MailSidebarProps["onVisibleFoldersChange"],
) {
  const accountList = useRef<HTMLUListElement>(null);
  const visible = useRef(new Map<Element, MailSidebarVisibleFolder>());
  const publish = useEffectEvent((folders: readonly MailSidebarVisibleFolder[]) =>
    onChange?.(folders),
  );
  const enabled = onChange != null;

  useEffect(() => {
    const list = accountList.current;
    const root = list?.parentElement;
    if (!enabled || list == null || root == null || typeof IntersectionObserver !== "function")
      return;

    const folders = visible.current;
    let removed = false;
    for (const row of folders.keys()) {
      if (!list.contains(row)) removed = folders.delete(row) || removed;
    }
    if (removed) publish([...folders.values()]);

    // A positive threshold reports when a row touching the viewport edge becomes visible.
    const observer = new IntersectionObserver(
      (entries) => {
        let changed = false;
        for (const { target, isIntersecting, intersectionRatio } of entries) {
          if (!isIntersecting || intersectionRatio <= 0 || target.closest("[hidden]") != null) {
            changed = folders.delete(target) || changed;
          } else if (!folders.has(target)) {
            const accountId = target.getAttribute("data-mail-account-id");
            const folderId = target.getAttribute("data-mail-folder-id");
            if (accountId == null || folderId == null) continue;
            folders.set(target, { accountId, folderId });
            changed = true;
          }
        }
        if (changed) publish([...folders.values()]);
      },
      { root, threshold: Number.EPSILON },
    );

    for (const row of list.querySelectorAll("[data-mail-folder-id]")) observer.observe(row);
    return () => {
      observer.disconnect();
      observer.takeRecords();
    };
  }, [accounts, enabled]);

  useEffect(() => {
    if (!enabled) return;
    const folders = visible.current;
    return () => {
      folders.clear();
      publish([]);
    };
  }, [enabled]);

  return accountList;
}

function MailboxNavigationRow({
  name,
  selected,
  onSelect,
  icon,
  iconSize = 28,
  dangerIcon = false,
  count = 0,
  countDescription,
  accountId,
  folderId,
  children,
}: Readonly<{
  name: string;
  selected: boolean;
  onSelect: () => void;
  icon: IconName;
  iconSize?: number;
  dangerIcon?: boolean;
  count?: number;
  countDescription?: string;
  accountId?: string;
  folderId?: string;
  children?: ReactNode;
}>) {
  const countId = useId();
  let iconTone = selected ? "text-text-primary" : "text-icon-base group-hover:text-text-secondary";
  if (dangerIcon) iconTone = "text-danger";
  const badge =
    countDescription != null ? (
      <span aria-hidden="true">
        <Badge count={count} size="sm" className="bg-indicator-yellow! text-on-accent!" />
      </span>
    ) : (
      <Badge count={count} size="sm" className="shrink-0" />
    );
  return (
    <li
      data-mail-account-id={accountId}
      data-mail-folder-id={folderId}
      className={`border-border-subtle/80 group relative flex min-h-[42px] min-w-0 items-stretch border-b ${selected ? "rounded-lg border-b-transparent bg-card-bg-active" : "hover:bg-sidebar-item-hover"}`}
    >
      <button
        type="button"
        aria-current={selected ? "page" : undefined}
        aria-describedby={countDescription != null ? countId : undefined}
        title={folderId == null ? undefined : name}
        onClick={onSelect}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-3 text-left text-sm text-text-primary"
      >
        <span className={`grid size-7 shrink-0 place-items-center ${iconTone}`}>
          <Icon name={icon} size={iconSize} />
        </span>
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {count > 0 ? badge : null}
      </button>
      {children}
      {countDescription != null ? (
        <span id={countId} className="sr-only">
          {countDescription}
        </span>
      ) : null}
    </li>
  );
}

/** Present folder navigation within a desktop workspace shell. */
export function MailSidebar({
  accounts,
  activeAccountId,
  activeFolderId,
  onSelectFolder,
  onVisibleFoldersChange,
  onCompose,
  connectAction,
  loading = false,
  error,
  onRetry,
  onRemoveAccount,
  onCreateFolder,
  folderActions,
  className = "",
}: Readonly<MailSidebarProps>) {
  const { t } = useTranslation();
  const accountList = useVisibleFolders(accounts, onVisibleFoldersChange);
  const status = error ?? t(loading ? "mail.sidebar.loading" : "mail.sidebar.empty");
  return (
    <Sidebar
      as="aside"
      aria-label={t("mail.sidebar.label")}
      resize={{
        name: "workspace-mail-sidebar-width",
        handleClassName: "z-sticky",
        label: t("mail.sidebar.resize"),
        defaultWidth: Math.max(180, Math.min(317, Math.round(window.innerWidth * 0.2))),
        getBounds: () => ({
          min: 180,
          max: Math.max(180, Math.min(600, Math.round(window.innerWidth * 0.4))),
        }),
      }}
      className={`flex min-h-0 min-w-0 shrink-0 flex-col rounded-lg bg-sidebar-bg px-2 pt-5 ${className}`.trim()}
    >
      {onCompose != null ? (
        <Button
          type="button"
          size="lg"
          fullWidth
          onClick={onCompose}
          leadingIcon={<Icon name="plus" size={20} className="p-[3px]" />}
          className="mb-5 shrink-0"
        >
          {t("mail.sidebar.compose")}
        </Button>
      ) : null}
      <ScrollArea
        as="nav"
        className="mail-sidebar-scroll min-h-0 flex-1"
        aria-label={t("mail.sidebar.label")}
        aria-busy={loading}
      >
        {error != null || accounts.length === 0 ? (
          <div className="grid justify-items-center gap-2 p-3 text-center text-sm text-text-secondary">
            {loading && error == null ? <Spinner size="md" /> : null}
            <p role={error == null ? "status" : "alert"}>{status}</p>
            {error != null && onRetry != null ? (
              <Button type="button" variant="neutral" size="sm" onClick={onRetry}>
                {t("common.retry")}
              </Button>
            ) : null}
          </div>
        ) : null}
        <ul ref={accountList} className="flex flex-col gap-5 pb-4">
          {accounts.map((account, index) => (
            <AccountGroup
              key={account.id}
              account={account}
              expandedInitially={
                account.defaultExpanded ??
                (activeAccountId === undefined ? index === 0 : account.id === activeAccountId)
              }
              activeAccountId={activeAccountId}
              activeFolderId={activeFolderId}
              onSelectFolder={onSelectFolder}
              onCreateFolder={onCreateFolder}
              onRemoveAccount={onRemoveAccount}
              folderActions={folderActions}
            />
          ))}
          {connectAction == null ? null : <li>{connectAction}</li>}
        </ul>
      </ScrollArea>
    </Sidebar>
  );
}
