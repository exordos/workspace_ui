import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "~/i18n/i18n";
import { MailCompose } from "../features/compose";
import { MailList } from "../features/mailbox/mail-list.ui";
import { MailSidebar } from "../features/mailbox/mail-sidebar.ui";
import { MailReader } from "../features/reading/mail-reader.ui";
import "./mail-workspace.css";
import type { MailComposeProps } from "../features/compose";
import type { MailListProps } from "../features/mailbox/mail-list.ui";
import type { MailSidebarProps } from "../features/mailbox/mail-sidebar.ui";
import type { MailReaderProps } from "../features/reading/mail-reader.ui";
import type { ReactNode } from "react";

// Supplies the visible mail components and lets the host own mailbox and draft data.
export interface MailWorkspaceProps {
  sidebar: Omit<MailSidebarProps, "className">;
  list: MailListProps;
  listState?: ReactNode;
  storageNotice?: string;
  reader?: MailReaderProps;
  readerState?: { messageId: string; content: ReactNode };
  compose?: Omit<MailComposeProps, "container"> & {
    draftKey: string | number; // Change when opening a different draft.
  };
  className?: string;
}

// Resolve the current focus to a control we can restore after a view transition.
function activeControl() {
  const active = document.activeElement;
  return active instanceof HTMLElement && active !== document.body ? active : null;
}

// Restore focus to the invoking control, falling back to the currently visible pane.
function restoreFocus(control: HTMLElement | null, fallback: HTMLElement | null) {
  if (control?.isConnected && !control.closest("[hidden], [inert], :disabled")) {
    control.focus({ preventScroll: true });
    if (document.activeElement === control) return;
  }
  fallback?.focus({ preventScroll: true });
}

function captureListPosition(list: HTMLElement | null, folderKey: string) {
  const scroller = list?.querySelector<HTMLElement>(".mail-list-scroll");
  if (scroller == null) return null;
  const viewport = scroller.getBoundingClientRect();
  const rows = [...scroller.querySelectorAll<HTMLElement>("[data-mail-message-id]")];
  const anchor = rows.find((row) => {
    const bounds = row.getBoundingClientRect();
    return bounds.bottom > viewport.top && bounds.top < viewport.bottom;
  });
  return {
    folderKey,
    trigger: activeControl(),
    anchorId: anchor?.dataset.mailMessageId,
    offset: anchor == null ? 0 : anchor.getBoundingClientRect().top - viewport.top,
    scrollTop: scroller.scrollTop,
  };
}

function restoreListPosition(
  list: HTMLElement | null,
  position: ReturnType<typeof captureListPosition>,
) {
  const scroller = list?.querySelector<HTMLElement>(".mail-list-scroll");
  if (scroller != null && position != null) {
    const row = Array.from(scroller.querySelectorAll<HTMLElement>("[data-mail-message-id]")).find(
      (candidate) => candidate.dataset.mailMessageId === position.anchorId,
    );
    // Measure after the list is visible, including rows that arrived while reading.
    scroller.scrollTop =
      row == null
        ? position.scrollTop
        : scroller.scrollTop +
          row.getBoundingClientRect().top -
          scroller.getBoundingClientRect().top -
          position.offset;
  }
  restoreFocus(position?.trigger ?? null, list);
}

// Places the persistent folder navigation next to the current mail view and its compose overlay.
export function MailWorkspace({
  sidebar,
  list,
  listState,
  storageNotice,
  reader,
  readerState,
  compose,
  className = "",
}: Readonly<MailWorkspaceProps>) {
  const { t } = useTranslation();
  const [composeContainer, setComposeContainer] = useState<HTMLDivElement | null>(null);
  const [minimizedDraftKey, setMinimizedDraftKey] = useState<string | number>();
  const listPane = useRef<HTMLDivElement>(null);
  const readerPane = useRef<HTMLDivElement>(null);
  const listPosition = useRef<ReturnType<typeof captureListPosition>>(null);
  const composeTrigger = useRef<HTMLElement | null>(null);
  const lastWorkspaceControl = useRef<HTMLElement | null>(null);
  const readerId = reader?.thread.id ?? readerState?.messageId;
  const composeOpen = compose?.open === true;
  const composeMinimized =
    compose?.minimized ?? (compose != null && minimizedDraftKey === compose.draftKey);
  const composeModalOpen = composeOpen && !composeMinimized;
  const selectedOutboxAccount = sidebar.accounts.find(({ outbox }) => outbox?.selected)?.id;
  const previousReaderId = useRef(readerId);
  const previousOutboxAccount = useRef(selectedOutboxAccount);
  const previousComposeOpen = useRef(composeOpen);
  // A new folder resets list controls, while opening a letter preserves them.
  const folderKey = JSON.stringify([sidebar.activeAccountId, sidebar.activeFolderId]);

  useLayoutEffect(() => {
    const previous = previousReaderId.current;
    previousReaderId.current = readerId;
    if (previous === readerId || composeModalOpen) return;
    if (readerId == null) {
      const position = listPosition.current;
      restoreListPosition(listPane.current, position?.folderKey === folderKey ? position : null);
      listPosition.current = null;
    } else {
      readerPane.current?.focus({ preventScroll: true });
    }
  }, [readerId, composeModalOpen, folderKey]);

  useLayoutEffect(() => {
    const enteredOutbox =
      selectedOutboxAccount != null && previousOutboxAccount.current !== selectedOutboxAccount;
    previousOutboxAccount.current = selectedOutboxAccount;
    if (enteredOutbox && !composeModalOpen) listPane.current?.focus({ preventScroll: true });
  }, [selectedOutboxAccount, composeModalOpen]);

  useLayoutEffect(() => {
    const wasOpen = previousComposeOpen.current;
    previousComposeOpen.current = composeOpen;
    if (!wasOpen || composeOpen) return;

    // The compose dialog removes its focus trap as it closes.
    const frame = requestAnimationFrame(() => {
      restoreFocus(
        composeTrigger.current ?? lastWorkspaceControl.current,
        readerPane.current ?? listPane.current,
      );
      composeTrigger.current = null;
    });
    return () => cancelAnimationFrame(frame);
  }, [composeOpen]);

  const readerRespond = reader?.onRespond;
  const listOpen = list.onOpenMessage;
  const { draftKey, ...composeProps } = compose ?? {};

  return (
    <div
      className={`mail-workspace ${className}`.trim()}
      role="region"
      aria-label={t("nav.mail")}
      onFocusCapture={(event) => {
        if (
          !composeModalOpen &&
          event.target instanceof HTMLElement &&
          !event.target.closest('[role="dialog"]')
        ) {
          lastWorkspaceControl.current = event.target;
        }
      }}
    >
      <MailSidebar
        {...sidebar}
        className="mail-workspace__sidebar"
        onCompose={
          sidebar.onCompose &&
          (() => {
            composeTrigger.current = activeControl();
            sidebar.onCompose?.();
          })
        }
      />
      <div className="mail-workspace__content flex-col" ref={setComposeContainer}>
        {storageNotice != null ? (
          <p role="status" className="shrink-0 px-4 py-2 text-sm text-text-muted">
            {storageNotice}
          </p>
        ) : null}
        <div
          className="mail-workspace__pane"
          ref={listPane}
          tabIndex={-1}
          hidden={readerId != null}
        >
          {listState === undefined ? (
            <MailList
              key={folderKey}
              {...list}
              onOpenMessage={(message) => {
                listPosition.current = captureListPosition(listPane.current, folderKey);
                listOpen(message);
              }}
            />
          ) : (
            listState
          )}
        </div>
        {readerId != null ? (
          <div className="mail-workspace__pane" ref={readerPane} tabIndex={-1}>
            {reader == null ? (
              readerState?.content
            ) : (
              <MailReader
                {...reader}
                onRespond={
                  readerRespond &&
                  ((...args) => {
                    composeTrigger.current = activeControl();
                    readerRespond(...args);
                  })
                }
              />
            )}
          </div>
        ) : null}
        {compose && composeContainer ? (
          <MailCompose
            key={draftKey}
            {...composeProps}
            open={compose.open}
            minimized={composeMinimized}
            onMinimizedChange={(minimized) => {
              if (compose.minimized == null) {
                setMinimizedDraftKey(minimized ? compose.draftKey : undefined);
              }
              compose.onMinimizedChange?.(minimized);
            }}
            onOpenChange={compose.onOpenChange}
            container={composeContainer}
          />
        ) : null}
      </div>
    </div>
  );
}
