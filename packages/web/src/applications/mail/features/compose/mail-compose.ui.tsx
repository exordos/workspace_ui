import * as Dialog from "@radix-ui/react-dialog";
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "~/i18n/i18n";
import CollapseIcon from "~/shared/assets/icons/composer-collapse-content.svg?react";
import ExpandIcon from "~/shared/assets/icons/composer-expand-content.svg?react";
import MinimizeIcon from "~/shared/assets/icons/composer-minimize.svg?react";
import { sanitizeHtmlToFragment } from "~/shared/lib/html";
import { DialogCloseIconButton } from "~/shared/ui/app-dialog";
import { AttachmentCard, AttachmentCardList } from "~/shared/ui/attachment-card";
import { Button } from "~/shared/ui/button";
import { DropdownMenu } from "~/shared/ui/dropdown-menu";
import { Icon } from "~/shared/ui/icon";
import {
  MailComposeDiscardDialog,
  MailComposeLinkDialog,
  MailComposeScheduleDialog,
} from "./mail-compose-dialogs.ui";
import { useMailComposeDraft } from "./mail-compose-draft.hook";
import { useMailComposeEditor } from "./mail-compose-editor.hook";
import { MailComposeFields } from "./mail-compose-fields.ui";
import { MailFormatToolbar, MailInsertToolbar } from "./mail-compose-toolbar.ui";
import type {
  MailComposeProps,
  MailComposeRecipient,
  MailComposeSender,
} from "./mail-compose.types";
import type { FocusEvent } from "react";
import "./mail-compose.css";

const TITLES = {
  new: "mail.compose.newTitle",
  reply: "mail.compose.replyTitle",
  replyAll: "mail.compose.replyAllTitle",
  forward: "mail.compose.forwardTitle",
};
const NO_CONTACTS: readonly MailComposeRecipient[] = [];
const NO_SENDERS: readonly MailComposeSender[] = [];
type ComposePanel = "link" | "schedule" | "discard";

function preventMenuDismiss(event: KeyboardEvent) {
  // A recipient or sender listbox handles its own first Escape press.
  const element = event.target;
  if (element instanceof Element && element.matches('[role="combobox"][aria-expanded="true"]')) {
    event.preventDefault();
  }
}

function revealEditorFocus(event: FocusEvent<HTMLDivElement>) {
  const editor = event.currentTarget;
  const scrollport = editor.parentElement;
  // Native Tab scrolling may show only the caret. Keep the full outline visible when it fits.
  if (scrollport && editor.offsetHeight <= scrollport.clientHeight) {
    editor.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }
}

function resolveSendPhase(sendPending: boolean, recovery: MailComposeProps["sendRecovery"]) {
  if (recovery?.retry != null) return "retrySend";
  if (recovery != null) return "checkingSend";
  if (sendPending) return "preparingSend";
}

/** Interactive mail compose shell and draft view with caller-owned delivery intents. */
export function MailCompose({
  open,
  onOpenChange,
  minimized: controlledMinimized,
  onMinimizedChange,
  container,
  mode = "new",
  initialDraft,
  workingCopy,
  recipientSuggestions = NO_CONTACTS,
  senders = NO_SENDERS,
  sendPending = false,
  sendRecovery,
  onSend,
  onSchedule,
  onSave,
  onDiscard,
}: Readonly<MailComposeProps>) {
  const { t } = useTranslation();
  const phase = resolveSendPhase(sendPending, sendRecovery);
  const sendBlocked = phase != null;
  const model = useMailComposeDraft(initialDraft, senders, workingCopy);
  const {
    activeCommands,
    attachEditor,
    clear: clearEditor,
    focus: focusEditor,
    getHtml,
    insertLink,
    onKeyDown: onEditorKeyDown,
    onPaste: onEditorPaste,
    rememberSelection,
    runCommand,
    syncContent,
  } = useMailComposeEditor(
    model.draft.bodyHtml,
    workingCopy && ((bodyHtml) => workingCopy.edit({ bodyHtml })),
  );
  const [localMinimized, setLocalMinimized] = useState(false);
  const minimized = controlledMinimized ?? localMinimized;
  const [large, setLarge] = useState(false);
  const [sendMenuOpen, setSendMenuOpen] = useState(false);
  const [panel, setPanel] = useState<ComposePanel | null>(null);
  const [minimumSchedule, setMinimumSchedule] = useState<Date | null>(null);
  const launcher = useRef<HTMLElement | null>(null);
  const nestedLauncher = useRef<HTMLElement | null>(null);
  const sendOptions = useRef<HTMLButtonElement>(null);
  const pendingLink = useRef<string | null>(null);
  const dock = useRef<HTMLButtonElement>(null);
  const toInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const replacementId = useRef<string>(undefined);

  const title = t(TITLES[mode]);
  const sendLabel = t(
    mode === "replyAll" || model.draft.to.length > 1 ? "mail.compose.sendAll" : "mail.compose.send",
  );
  const dialogOpen = open && !minimized;
  const { conflict } = model;
  const scheduleAllowed = !!onSchedule && !!model.readyDraft && conflict == null;
  const canSave =
    conflict == null &&
    (workingCopy == null || model.draft.attachments.every(({ urn }) => urn != null));

  function chooseFile(replaceId?: string) {
    replacementId.current = replaceId;
    fileInput.current?.click();
  }

  function changeMinimized(next: boolean) {
    if (controlledMinimized === undefined) setLocalMinimized(next);
    if (minimized !== next) onMinimizedChange?.(next);
  }

  function close() {
    changeMinimized(false);
    setLarge(false);
    setPanel(null);
    setSendMenuOpen(false);
    onOpenChange(false);
  }

  function onOpenFocus(event: Event) {
    const target = (container?.ownerDocument ?? document).activeElement;
    if (!launcher.current?.isConnected && target instanceof HTMLElement) {
      launcher.current = target;
    }
    event.preventDefault();
    if (mode === "new" || mode === "forward") toInput.current?.focus();
    else focusEditor();
  }

  function onCloseFocus(event: Event) {
    event.preventDefault();
    if (dock.current) {
      dock.current.focus();
      return;
    }
    if (launcher.current?.isConnected) launcher.current.focus();
    launcher.current = null;
  }

  function showPanel(next: ComposePanel, trigger?: HTMLButtonElement | null) {
    const target = trigger ?? (container?.ownerDocument ?? document).activeElement;
    nestedLauncher.current = target instanceof HTMLElement ? target : null;
    if (next === "schedule")
      setMinimumSchedule(new Date(Math.floor(Date.now() / 60_000) * 60_000 + 60_000));
    setPanel(next);
  }

  function onNestedCloseFocus(event: Event) {
    event.preventDefault();
    const link = pendingLink.current;
    pendingLink.current = null;
    if (link) insertLink(link);
    else if (nestedLauncher.current?.isConnected) nestedLauncher.current.focus();
    nestedLauncher.current = null;
  }

  function submit(scheduleAt?: Date) {
    const draft = model.readyDraft;
    if (!draft || sendBlocked) return;
    const snapshot = { ...draft, bodyHtml: getHtml() };
    if (scheduleAt) onSchedule?.(snapshot, scheduleAt);
    else onSend?.(snapshot);
    model.clear();
    if (workingCopy != null) return;
    clearEditor();
    close();
  }

  function discard() {
    const result = onDiscard?.();
    function finish(removed?: boolean) {
      if (removed === false) return;
      if (workingCopy == null) model.clear();
      clearEditor();
      close();
    }
    if (result instanceof Promise) void result.then(finish);
    else finish(result ?? undefined);
  }

  return (
    <>
      {open &&
        minimized &&
        typeof document !== "undefined" &&
        createPortal(
          <Button
            ref={dock}
            type="button"
            variant="neutral"
            className="mail-compose-dock"
            aria-label={t("mail.compose.restoreDraft")}
            onClick={() => changeMinimized(false)}
          >
            <Icon name="drafts" size={18} />
            <span className="truncate">{model.draft.subject || title}</span>
            <Icon name="chevron-up" size={16} />
          </Button>,
          container ?? document.body,
        )}
      <Dialog.Root
        open={dialogOpen}
        onOpenChange={(next) => {
          if (!next) close();
        }}
      >
        <Dialog.Portal container={container}>
          <Dialog.Overlay className="mail-compose-scrim" data-anchored={!!container} />
          <Dialog.Content
            className="mail-compose-dialog"
            data-anchored={!!container}
            data-large={large}
            aria-describedby={undefined}
            onOpenAutoFocus={onOpenFocus}
            onCloseAutoFocus={onCloseFocus}
            onEscapeKeyDown={preventMenuDismiss}
            onPointerDownOutside={(event) => event.preventDefault()}
          >
            <header className="flex shrink-0 items-center justify-between gap-2">
              <Dialog.Title className="min-w-0 truncate text-base font-semibold leading-7">
                {title}
              </Dialog.Title>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  className="mail-compose-icon size-7"
                  title={t("mail.compose.minimize")}
                  aria-label={t("mail.compose.minimize")}
                  onClick={() => changeMinimized(true)}
                >
                  <MinimizeIcon aria-hidden />
                </button>
                <button
                  type="button"
                  className="mail-compose-icon size-7"
                  title={t(large ? "mail.compose.restore" : "mail.compose.maximize")}
                  aria-label={t(large ? "mail.compose.restore" : "mail.compose.maximize")}
                  onClick={() => setLarge((current) => !current)}
                >
                  {large ? (
                    <CollapseIcon width={18} height={18} aria-hidden />
                  ) : (
                    <ExpandIcon width={18} height={18} aria-hidden />
                  )}
                </button>
                <DialogCloseIconButton className="mail-compose-icon mail-compose-dismiss size-7" />
              </div>
            </header>
            <div
              className="mail-compose-main"
              role="group"
              aria-label={t("mail.compose.body")}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                if (event.dataTransfer.files.length) model.addFiles(event.dataTransfer.files);
                else {
                  const text = event.dataTransfer.getData("text/plain");
                  if (text) runCommand("insertText", text);
                }
              }}
            >
              <MailComposeFields
                model={model}
                toInput={toInput}
                suggestions={recipientSuggestions}
                senders={senders}
              />
              <div className="flex shrink-0 flex-col gap-3 border-b border-border-subtle pb-3">
                <input
                  ref={fileInput}
                  hidden
                  type="file"
                  multiple
                  onChange={(event) => {
                    if (event.target.files)
                      model.addFiles(event.target.files, replacementId.current);
                    replacementId.current = undefined;
                    event.target.value = "";
                  }}
                />
                <input
                  ref={imageInput}
                  hidden
                  type="file"
                  multiple
                  accept="image/*"
                  onChange={(event) => {
                    if (event.target.files) model.addFiles(event.target.files);
                    event.target.value = "";
                  }}
                />
                <MailInsertToolbar
                  contacts={recipientSuggestions}
                  attach={() => chooseFile()}
                  attachImages={() => imageInput.current?.click()}
                  showLinkEditor={(trigger) => showPanel("link", trigger)}
                  enterText={(text) => runCommand("insertText", text)}
                  openSchedule={
                    scheduleAllowed ? (trigger) => showPanel("schedule", trigger) : undefined
                  }
                />
                {model.draft.attachments.length > 0 && (
                  <AttachmentCardList
                    className="mail-compose-attachments"
                    ariaLabel={t("mail.compose.attachments")}
                  >
                    {model.draft.attachments.map((attachment) => {
                      const { id, name, size, type, urn, file, isUploading } = attachment;
                      const card = {
                        fileName: name,
                        className: "mail-compose-attachment",
                        onRemove: () => model.removeAttachment(id),
                      };
                      if (workingCopy == null || urn != null) {
                        return (
                          <AttachmentCard
                            key={id}
                            {...card}
                            status="file"
                            sizeBytes={size}
                            contentType={type}
                          />
                        );
                      }
                      if (isUploading?.()) {
                        return (
                          <AttachmentCard
                            key={id}
                            {...card}
                            status="queued"
                            detailText={t("mail.compose.attachmentUploading")}
                          />
                        );
                      }
                      return (
                        <AttachmentCard
                          key={id}
                          {...card}
                          status="error"
                          errorMessage={
                            file == null ? t("mail.compose.reselectAttachment") : undefined
                          }
                          onRetry={
                            file == null
                              ? () => chooseFile(id)
                              : () => workingCopy.retryAttachment(id)
                          }
                        />
                      );
                    })}
                  </AttachmentCardList>
                )}
              </div>
              <MailFormatToolbar activeCommands={activeCommands} onCommand={runCommand} />
              <div
                ref={attachEditor}
                role="textbox"
                aria-label={t("mail.compose.body")}
                aria-multiline="true"
                tabIndex={0}
                data-placeholder={t("mail.compose.bodyPlaceholder")}
                className="mail-compose-editor"
                contentEditable
                suppressContentEditableWarning
                onFocus={revealEditorFocus}
                onInput={syncContent}
                onPaste={onEditorPaste}
                onPointerUp={rememberSelection}
                onKeyUp={rememberSelection}
                onBlur={rememberSelection}
                onKeyDown={onEditorKeyDown}
              />
            </div>
            {conflict != null && (
              <div className="shrink-0 space-y-2 text-sm">
                <p role="status">{t("mail.compose.draftConflict")}</p>
                <details>
                  <summary>{t("mail.compose.serverDraft")}</summary>
                  <p>{conflict.subject}</p>
                  <p className="line-clamp-3">
                    {conflict.payload.parts
                      .map(({ kind, content }) =>
                        kind === "html" ? sanitizeHtmlToFragment(content)?.textContent : content,
                      )
                      .join(" ")}
                  </p>
                </details>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="neutral"
                    disabled={sendBlocked}
                    onClick={() => workingCopy?.resolveConflict("local")}
                  >
                    {t("mail.compose.keepLocalDraft")}
                  </Button>
                  <Button
                    type="button"
                    variant="neutral"
                    disabled={sendBlocked}
                    onClick={() => workingCopy?.resolveConflict("server")}
                  >
                    {t("mail.compose.useServerDraft")}
                  </Button>
                </div>
              </div>
            )}
            <footer className="mail-compose-footer">
              <div className="flex min-w-0">
                <Button
                  type="button"
                  disabled={
                    sendBlocked
                      ? phase !== "retrySend"
                      : !onSend || !model.readyDraft || conflict != null
                  }
                  className="mail-compose-send"
                  leadingIcon={<Icon name="send_outline" size={28} />}
                  onClick={sendRecovery?.retry ?? (() => submit())}
                >
                  {phase == null ? sendLabel : t(`mail.compose.${phase}`)}
                </Button>
                <DropdownMenu
                  open={sendMenuOpen}
                  onOpenChange={setSendMenuOpen}
                  modal={false}
                  contentClassName="mail-compose-menu"
                  triggerContentProps={{
                    onCloseAutoFocus: (event) => {
                      if (sendOptions.current && nestedLauncher.current === sendOptions.current) {
                        event.preventDefault();
                      }
                    },
                  }}
                  items={[
                    {
                      type: "action",
                      label: t("mail.compose.schedule"),
                      icon: "schedule",
                      onSelect: () => showPanel("schedule", sendOptions.current),
                    },
                  ]}
                  trigger={
                    <Button
                      ref={sendOptions}
                      type="button"
                      className="mail-compose-send-menu"
                      disabled={!scheduleAllowed}
                      aria-label={t("mail.compose.sendOptions")}
                    >
                      <Icon name="chevron-down" size={15} />
                    </Button>
                  }
                />
              </div>
              <div className="flex items-center gap-2">
                {model.hasUnsavedChanges && conflict == null && (
                  <span role="status" className="text-sm">
                    {t("mail.compose.unsavedDraft")}
                  </span>
                )}
                {onSave != null ? (
                  <Button
                    type="button"
                    variant="neutral"
                    disabled={!canSave || sendBlocked}
                    onClick={onSave}
                  >
                    {t("mail.compose.saveDraft")}
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="neutral"
                  disabled={sendBlocked}
                  className="mail-compose-delete"
                  aria-label={t("mail.compose.discard")}
                  leadingIcon={<Icon name="delete" size={20} />}
                  onClick={(event) => showPanel("discard", event.currentTarget)}
                >
                  {t("common.delete")}
                </Button>
              </div>
            </footer>
            {panel === "link" && (
              <MailComposeLinkDialog
                onClose={() => setPanel(null)}
                onCloseAutoFocus={onNestedCloseFocus}
                onInsert={(url) => {
                  pendingLink.current = url;
                }}
              />
            )}
            {panel === "schedule" && minimumSchedule && (
              <MailComposeScheduleDialog
                min={minimumSchedule}
                onClose={() => setPanel(null)}
                onCloseAutoFocus={onNestedCloseFocus}
                onSchedule={submit}
              />
            )}
            {panel === "discard" && (
              <MailComposeDiscardDialog
                onClose={() => setPanel(null)}
                onCloseAutoFocus={onNestedCloseFocus}
                onDiscard={discard}
              />
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
