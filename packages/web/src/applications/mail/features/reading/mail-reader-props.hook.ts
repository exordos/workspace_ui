import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  useWorkspaceAuthStore,
  workspaceAuthLoginId,
} from "~/entities/workspace-auth/workspace-auth.model";
import {
  deriveWorkspaceDownloadFileName,
  triggerWorkspaceBrowserDownload,
} from "~/features/workspace-file-download/workspace-file-download.lib";
import { useTranslation } from "~/i18n/i18n";
import {
  workspaceRuntimeOwnerKey,
  type WorkspaceRuntimeContextGetter,
} from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceMailMessageDto } from "~/shared/api/mail-resource.types";
import { MessengerApiError } from "~/shared/api/messenger-client";
import { downloadWorkspaceFile, getWorkspaceFileMetadata } from "~/shared/api/messenger-files.api";
import { toast } from "~/shared/lib/toast/toast";
import { createWorkspaceFileResourceCache } from "~/shared/lib/workspace-file-loader.lib";
import { parseWorkspaceMessageFileHref } from "~/shared/lib/workspace-message-render/workspace-message-file-reference.lib";
import { mailReplyRecipients } from "../../model/drafts/mail-draft-response.lib";
import { captureMailRequestContext } from "../../model/mail-request-context.lib";
import {
  readMailMessageBody,
  readMailMessageHtml,
} from "../../model/messages/mail-message-text.lib";
import { getMailInlineImageFiles } from "./mail-reader-inline-images.lib";
import type { MailReaderProps, MailReaderThread } from "./mail-reader.types";
import type { MailDraftResponseMode } from "../../model/drafts/mail-draft-response.lib";
import type { MailMessageRecord } from "../../model/messages/mail-messages.model";

interface MailReaderOptions {
  actions?: MailReaderProps["actions"];
  onRespond?: (
    mode: MailDraftResponseMode,
    message: WorkspaceMailMessageDto,
    quote: string,
  ) => void;
  senderEmail?: string;
  getRuntimeContext: WorkspaceRuntimeContextGetter;
  isAvailable: (messageUuid: string) => boolean;
}

function captureReaderFileRequest(
  getRuntimeContext: WorkspaceRuntimeContextGetter,
  signal: AbortSignal,
  isAvailable: () => boolean,
) {
  const runtime = getRuntimeContext();
  if (runtime == null) return;
  const { sessionSelectionGeneration } = useWorkspaceAuthStore.getState();
  // The shared loader replaces the consumer signal with its own for token refresh and download.
  const request = captureMailRequestContext(getRuntimeContext);
  if (request == null) return;

  // Token rotation keeps the selection generation of the active login.
  const isCurrent = () => {
    const auth = useWorkspaceAuthStore.getState();
    const session = auth.getRuntimeContextForOwner(runtime);
    return (
      !signal.aborted &&
      auth.sessionSelectionGeneration === sessionSelectionGeneration &&
      auth.currentAccountId === runtime.accountId &&
      session != null &&
      workspaceAuthLoginId(session) === request.loginId &&
      isAvailable()
    );
  };
  if (isCurrent())
    return {
      messengerOptions: { ...request.messengerOptions, signal },
      isCurrent,
      ownerKey: workspaceRuntimeOwnerKey(runtime),
      runtimeGeneration: runtime.runtimeGeneration,
    };
}

export function useMailReaderProps(
  record: MailMessageRecord | null,
  { actions, onRespond, senderEmail, getRuntimeContext, isAvailable }: MailReaderOptions,
): MailReaderProps | undefined {
  const { t } = useTranslation();
  const message = record?.message;
  const messageUuid = message?.uuid;
  const parts = message?.payload.parts;
  const attachmentUrns = message?.attachment_urns;
  const inlineImages = message?.payload.inline_images;
  const { text: body, links: bodyLinks } = useMemo(
    () => (parts == null ? { text: "" } : readMailMessageBody(parts)),
    [parts],
  );
  const pending = useRef(new Map<string, AbortController>());
  const latestAvailability = useRef(isAvailable);
  const [unavailable, setUnavailable] = useState<{
    messageUuid: string;
    fileUuids: ReadonlySet<string>;
  }>();

  useLayoutEffect(() => {
    latestAvailability.current = isAvailable;
  }, [isAvailable]);

  // Refreshes can replace the DTO while keeping the same CID-to-file mapping.
  const stabilizeFiles = useShallow((files: ReturnType<typeof getMailInlineImageFiles>) => files);
  const files = stabilizeFiles(
    useMemo(
      () => getMailInlineImageFiles(inlineImages, attachmentUrns ?? []),
      [inlineImages, attachmentUrns],
    ),
  );
  const imageCache = useMemo(
    () => createWorkspaceFileResourceCache({ maxEntries: 64, maxBytes: 16 * 1024 * 1024 }),
    [],
  );
  useEffect(() => () => imageCache.clear(), [imageCache]);
  const loadInlineImage = useMemo(() => {
    if (messageUuid == null || files.size === 0) return;

    return async (contentId: string, signal: AbortSignal) => {
      const fileUuid = files.get(contentId);
      if (fileUuid == null) return;
      const request = captureReaderFileRequest(getRuntimeContext, signal, () =>
        latestAvailability.current(messageUuid),
      );
      if (request == null) return;

      try {
        const { blob } = await imageCache.load({
          ownerKey: request.ownerKey,
          runtimeGeneration: request.runtimeGeneration,
          fileUuid,
          requestOptions: { ...request.messengerOptions, binaryCache: "no-store" },
          signal,
        });
        if (request.isCurrent()) return blob;
      } catch {
        // A missing or unreadable inline attachment keeps its alternative text.
      }
    };
  }, [files, getRuntimeContext, imageCache, messageUuid]);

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
        bodyHtml: parts == null ? undefined : readMailMessageHtml(parts),
        loadInlineImage,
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
    onRespond:
      onRespond != null && senderEmail != null
        ? (mode, { id }, quote) => {
            if (isAvailable(id)) onRespond(mode, message, quote ?? body);
          }
        : undefined,
    onOpenAttachment: (attachment, { id }) => {
      const downloads = pending.current;
      if (downloads.has(attachment.id)) return;
      const controller = new AbortController();
      const request = captureReaderFileRequest(getRuntimeContext, controller.signal, () =>
        isAvailable(id),
      );
      if (request == null) return;

      const { isCurrent } = request;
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
