import { useEffect, useMemo, useRef, useState } from "react";
import {
  useWorkspaceAuthStore,
  workspaceAuthLoginId,
} from "~/entities/workspace-auth/workspace-auth.model";
import {
  deriveWorkspaceDownloadFileName,
  triggerWorkspaceBrowserDownload,
} from "~/features/workspace-file-download/workspace-file-download.lib";
import { useTranslation } from "~/i18n/i18n";
import type { WorkspaceRuntimeContextGetter } from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceMailMessageDto } from "~/shared/api/mail-resource.types";
import { MessengerApiError } from "~/shared/api/messenger-client";
import { downloadWorkspaceFile, getWorkspaceFileMetadata } from "~/shared/api/messenger-files.api";
import { toast } from "~/shared/lib/toast/toast";
import { parseWorkspaceMessageFileHref } from "~/shared/lib/workspace-message-render/workspace-message-file-reference.lib";
import { mailReplyRecipients } from "../../model/drafts/mail-draft-response.lib";
import { captureMailRequestContext } from "../../model/mail-request-context.lib";
import { readMailMessageBody } from "../../model/messages/mail-message-text.lib";
import type { MailReaderProps, MailReaderThread } from "./mail-reader.types";
import type { MailDraftResponseMode } from "../../model/drafts/mail-draft-response.lib";
import type { MailMessageRecord } from "../../model/messages/mail-messages.model";

interface MailReaderOptions {
  actions?: MailReaderProps["actions"];
  onBack: () => void;
  onRespond?: (
    mode: MailDraftResponseMode,
    message: WorkspaceMailMessageDto,
    quote: string,
  ) => void;
  senderEmail?: string;
  getRuntimeContext: WorkspaceRuntimeContextGetter;
  isAvailable: (messageUuid: string) => boolean;
}

export function useMailReaderProps(
  record: MailMessageRecord | null,
  { actions, onBack, onRespond, senderEmail, getRuntimeContext, isAvailable }: MailReaderOptions,
): MailReaderProps | undefined {
  const { t } = useTranslation();
  const message = record?.message;
  const messageUuid = message?.uuid;
  const parts = message?.payload.parts;
  const { text: body, links: bodyLinks } = useMemo(
    () => (parts == null ? { text: "" } : readMailMessageBody(parts)),
    [parts],
  );
  const pending = useRef(new Map<string, AbortController>());
  const [unavailable, setUnavailable] = useState<{
    messageUuid: string;
    fileUuids: ReadonlySet<string>;
  }>();

  useEffect(() => {
    const downloads = pending.current;
    return () => {
      for (const controller of downloads.values()) controller.abort();
      downloads.clear();
    };
  }, [messageUuid]);

  if (message == null) return undefined;

  const replyAll =
    senderEmail == null ? undefined : mailReplyRecipients(message, senderEmail, true);
  const thread: MailReaderThread = {
    id: message.uuid,
    subject: message.subject || t("mail.list.noSubject"),
    messages: [
      {
        id: message.uuid,
        sender: {
          name: message.from_address ? "" : t("mail.list.unknownSender"),
          email: message.from_address,
        },
        recipients: message.to_addresses.map((email) => ({ name: "", email })),
        canReplyAll: replyAll != null && (replyAll.cc.length > 0 || replyAll.to.length > 1),
        sentAt: message.sent_at ?? undefined,
        createdAt: message.created_at,
        body,
        bodyLinks,
        attachments: message.attachment_urns.flatMap((urn, index) => {
          const file = parseWorkspaceMessageFileHref(urn, "");
          if (file == null) return [];
          return [
            {
              id: file.fileUuid,
              fileName: file.name ?? t("mail.reader.attachmentName", { number: index + 1 }),
              contentType: file.contentType,
              sizeBytes: file.sizeBytes,
              unavailable:
                unavailable?.messageUuid === message.uuid &&
                unavailable.fileUuids.has(file.fileUuid),
            },
          ];
        }),
      },
    ],
  };

  return {
    thread,
    actions,
    onBack,
    onRespond:
      onRespond != null && senderEmail != null
        ? (mode, { id }, quote) => {
            if (isAvailable(id)) onRespond(mode, message, quote ?? body);
          }
        : undefined,
    onOpenAttachment: (attachment, { id }) => {
      const downloads = pending.current;
      const runtime = getRuntimeContext();
      if (runtime == null || downloads.has(attachment.id)) return;
      const { sessionSelectionGeneration } = useWorkspaceAuthStore.getState();
      const controller = new AbortController();
      const request = captureMailRequestContext(getRuntimeContext, controller.signal);
      if (request == null) return;

      // Token rotation keeps the selection generation of the active login.
      const isCurrent = () => {
        const auth = useWorkspaceAuthStore.getState();
        const session = auth.getRuntimeContextForOwner(runtime);
        return (
          !controller.signal.aborted &&
          auth.sessionSelectionGeneration === sessionSelectionGeneration &&
          auth.currentAccountId === runtime.accountId &&
          session != null &&
          workspaceAuthLoginId(session) === request.loginId &&
          isAvailable(id)
        );
      };
      if (!isCurrent()) return;
      downloads.set(attachment.id, controller);
      void (async () => {
        try {
          const file = await getWorkspaceFileMetadata(request.messengerOptions, attachment.id);
          if (!isCurrent()) return;
          const { blob, headers } = await downloadWorkspaceFile(
            request.messengerOptions,
            attachment.id,
          );
          if (!isCurrent()) return;
          triggerWorkspaceBrowserDownload(
            blob,
            deriveWorkspaceDownloadFileName({
              fileUuid: attachment.id,
              fileNameHint: file.name,
              contentDisposition: headers.get("content-disposition"),
            }),
          );
        } catch (error) {
          if (!isCurrent()) return;
          if (
            error instanceof MessengerApiError &&
            (error.status === 403 || error.status === 404)
          ) {
            setUnavailable((previous) => ({
              messageUuid: id,
              fileUuids: new Set([
                ...(previous?.messageUuid === id ? previous.fileUuids : []),
                attachment.id,
              ]),
            }));
            toast.error(t("mail.reader.attachmentUnavailable"));
          } else {
            toast.error(t("mail.reader.attachmentDownloadFailed"));
          }
        } finally {
          if (downloads.get(attachment.id) === controller) downloads.delete(attachment.id);
        }
      })();
    },
  };
}
