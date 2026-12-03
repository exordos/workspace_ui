import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useTranslation } from "~/i18n/i18n";
import type { WorkspaceMailMessageDto } from "~/shared/api/mail-resource.types";
import { toast } from "~/shared/lib/toast/toast";
import type { MailComposeDraft, MailComposeProps } from "./mail-compose.types";
import type { MailDraftResponseMode } from "../../model/drafts/mail-draft-response.lib";
import type { createMailDrafts } from "../../model/drafts/mail-drafts.model";
import type { Mailbox } from "../../model/mailboxes/mailboxes.model";
import type { createMailOutgoing } from "../../model/messages/mail-outgoing.model";

type MailOutgoing = ReturnType<typeof createMailOutgoing>;

export function useMailComposeProps(
  drafts: ReturnType<typeof createMailDrafts>,
  {
    sendDraft,
    outgoing,
  }: {
    sendDraft: MailOutgoing["sendDraft"];
    outgoing: Pick<
      MailOutgoing,
      | "isPreparing"
      | "getPendingAttempt"
      | "retrySend"
      | "subscribe"
      | "getAttempts"
      | "copyFailedMessage"
    >;
  },
  mailboxes: ReadonlyMap<string, Mailbox> | undefined,
  preferredSender: string | undefined,
) {
  const { t } = useTranslation();
  const [active, setActive] = useState<{
    uuid: string;
    editorUuid?: string;
    mode?: MailDraftResponseMode;
  }>();
  const [editorVersion, setEditorVersion] = useState(0);
  const draft = active == null ? undefined : drafts.snapshot(active.uuid);
  const sendPending = useSyncExternalStore(
    outgoing.subscribe,
    () => active != null && outgoing.isPreparing(active.uuid),
  );
  const pendingAttempt = useSyncExternalStore(outgoing.subscribe, () =>
    active != null ? outgoing.getPendingAttempt(active.uuid) : undefined,
  );
  useEffect(
    () =>
      drafts.subscribeSent((uuid, replacementUuid, serverUuid) => {
        setActive((current) => {
          if (current?.uuid !== uuid) return current;
          if (replacementUuid == null) return;
          return { ...current, uuid: replacementUuid, editorUuid: current.editorUuid ?? uuid };
        });
        if (outgoing.getAttempts().get(serverUuid)?.status === "queued") {
          toast.success(t("mail.compose.sendQueued"));
        }
      }),
    [drafts, outgoing, t],
  );
  const senders = useMemo(
    () =>
      [...(mailboxes?.values() ?? [])].map(({ uuid: id, email, label }) => ({
        id,
        email,
        name: label,
      })),
    [mailboxes],
  );
  const sender = senders.find(({ id }) => id === preferredSender) ?? senders[0];

  function isAvailable(id: string | null | undefined): boolean {
    return id != null && mailboxes?.has(id) === true;
  }

  function openCompose() {
    if (sender == null) return;
    const latest = drafts.latest();
    const next =
      latest != null && isAvailable(latest.fields.senderId) ? latest : drafts.create(sender.id);
    if (next != null) setActive({ uuid: next.uuid });
  }

  function openSavedDraft(senderId: string, serverUuid: string) {
    const saved = drafts.openSaved(senderId, serverUuid);
    if (saved != null) setActive({ uuid: saved.uuid });
  }

  async function openFailedDraft(serverUuid: string) {
    try {
      const copy = await outgoing.copyFailedMessage(serverUuid);
      if (copy != null) setActive({ uuid: copy.uuid });
    } catch {
      toast.error(t("mail.compose.copyFailedError"));
    }
  }

  function openResponse(
    mode: MailDraftResponseMode,
    source: WorkspaceMailMessageDto,
    quote: string,
  ) {
    const mailbox =
      source.external_account_uuid == null
        ? undefined
        : mailboxes?.get(source.external_account_uuid);
    if (mailbox == null) return;
    const response = drafts.createResponse(source, mailbox.email, mode, quote, (index) =>
      t("mail.reader.attachmentName", { number: index + 1 }),
    );
    if (response != null) setActive({ uuid: response.uuid, mode });
  }

  function submitDraft(uuid: string, editor: MailComposeDraft) {
    if (outgoing.isPreparing(uuid)) return;
    let current = drafts.snapshot(uuid);
    if (current == null) return;
    const { to, cc, bcc, bodyHtml } = editor;
    const { fields } = current;
    if (
      to !== fields.to ||
      cc !== fields.cc ||
      bcc !== fields.bcc ||
      bodyHtml !== fields.bodyHtml
    ) {
      current = drafts.edit(uuid, { to, cc, bcc, bodyHtml });
    }
    if (current == null) return;
    const reportError = () => {
      if (drafts.snapshot(uuid) != null) toast.error(t("mail.compose.sendError"));
    };
    void sendDraft(uuid, current.revision).then((attempt) => {
      if (attempt == null) reportError();
    }, reportError);
  }

  const compose: (Omit<MailComposeProps, "container"> & { draftKey: string }) | undefined =
    draft == null || !isAvailable(draft.fields.senderId)
      ? undefined
      : {
          draftKey: `${active?.editorUuid ?? draft.uuid}:${editorVersion}`,
          open: true,
          mode: active?.mode ?? (draft.fields.replyToUuid == null ? "new" : "reply"),
          // A reply is valid only in the source mailbox.
          senders:
            draft.fields.replyToUuid == null
              ? senders
              : senders.filter(({ id }) => id === draft.fields.senderId),
          workingCopy: {
            getSnapshot: () => drafts.snapshot(draft.uuid),
            subscribe: drafts.subscribe,
            edit: (edit) => drafts.edit(draft.uuid, edit),
            addAttachments: (files, replaceId) =>
              void drafts.addAttachments(draft.uuid, files, replaceId),
            retryAttachment: (id) => void drafts.retryAttachment(draft.uuid, id),
            resolveConflict: (choice) => {
              if (drafts.resolveConflict(draft.uuid, choice) && choice === "server") {
                setEditorVersion((current) => current + 1);
              }
            },
          },
          onOpenChange: (open) => {
            if (!open) setActive((current) => (current?.uuid === draft.uuid ? undefined : current));
          },
          sendPending,
          sendRecovery:
            pendingAttempt == null || pendingAttempt.status === "prepared"
              ? undefined
              : {
                  retry:
                    pendingAttempt.status !== "retryable"
                      ? undefined
                      : () => {
                          void outgoing.retrySend(pendingAttempt.serverUuid).catch(() => {
                            if (drafts.snapshot(draft.uuid) != null)
                              toast.error(t("mail.compose.sendError"));
                          });
                        },
                },
          onSend: (editor) => submitDraft(draft.uuid, editor),
          onSave: () => {
            const current = drafts.snapshot(draft.uuid);
            if (current == null) return;
            void drafts
              .save(current.uuid, current.revision)
              .then((saved) => {
                if (saved != null && drafts.snapshot(current.uuid)?.revision === current.revision) {
                  toast.success(t("mail.compose.draftSaved"));
                }
              })
              .catch(() => toast.error(t("mail.compose.draftSaveError")));
          },
          onDiscard: async () => {
            try {
              return await drafts.discard(draft.uuid);
            } catch {
              toast.error(t("mail.compose.draftDiscardError"));
              return false;
            }
          },
        };

  return {
    compose,
    openSavedDraft,
    openFailedDraft,
    openResponse,
    onCompose: sender == null ? undefined : openCompose,
  };
}
