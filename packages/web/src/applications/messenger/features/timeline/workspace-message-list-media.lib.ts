import type { MessagePresentation } from "~/applications/messenger/features/decrypted-message/message-presentation.hook";
import {
  getImmediateMessengerMessageContent,
  getMessengerMessageContentKey,
} from "~/applications/messenger/model/messages/messenger-message-content.lib";
import type { MessengerMessage } from "~/applications/messenger/model/messenger.types";
import type {
  WorkspaceMessageFileReference,
  WorkspaceMessageMentionResolver,
} from "~/shared/lib/workspace-message-render/workspace-message-document.types";
import { parseWorkspaceMessageBody } from "~/shared/lib/workspace-message-render/workspace-message-parse.lib";
import { collectWorkspaceMessageFileReferences } from "./messenger-workspace-message-body-files.lib";
import type { WorkspaceMessageMediaGalleryItem } from "./workspace-message-list.types";

export interface WorkspaceMessageMediaGallery {
  items: readonly WorkspaceMessageMediaGalleryItem[];
  indexByFileUuid: ReadonlyMap<string, number>;
}

const EMPTY_WORKSPACE_MESSAGE_MEDIA_GALLERY: WorkspaceMessageMediaGallery = {
  items: [],
  indexByFileUuid: new Map<string, number>(),
};

function isWorkspaceMediaFileReference(
  reference: WorkspaceMessageFileReference,
): reference is WorkspaceMessageFileReference & {
  kind: "media";
  mediaKind: "image" | "video";
} {
  return (
    reference.kind === "media" &&
    (reference.mediaKind === "image" || reference.mediaKind === "video") &&
    reference.fileUuid.trim().length > 0
  );
}

export function collectWorkspaceMessageMediaGallery(
  messages: readonly MessengerMessage[],
  options: {
    resolveMention?: WorkspaceMessageMentionResolver;
    presentations?: ReadonlyMap<string, MessagePresentation> | null;
  } = {},
): WorkspaceMessageMediaGallery {
  if (messages.length === 0) {
    return EMPTY_WORKSPACE_MESSAGE_MEDIA_GALLERY;
  }

  const items: WorkspaceMessageMediaGalleryItem[] = [];
  const indexByFileUuid = new Map<string, number>();

  for (const message of messages) {
    const payload = message.payload;
    const encrypted = payload.kind === "e2ee";
    const content = encrypted
      ? options.presentations?.get(getMessengerMessageContentKey(message))
      : getImmediateMessengerMessageContent(message);
    if (content?.status !== "ready" || content.kind !== "markdown") continue;
    const document = parseWorkspaceMessageBody(content.markdown, {
      resolveMention: options.resolveMention,
    });
    const fileReferences = collectWorkspaceMessageFileReferences(document);

    for (const file of fileReferences) {
      if (!isWorkspaceMediaFileReference(file)) {
        continue;
      }

      const fileUuid = file.fileUuid.trim();
      if (indexByFileUuid.has(fileUuid)) {
        continue;
      }

      indexByFileUuid.set(fileUuid, items.length);
      items.push({
        messageUuid: message.uuid,
        file,
        ...(encrypted
          ? { encryptedSource: { streamUuid: message.streamUuid, keyUuid: payload.keyUuid } }
          : {}),
      });
    }
  }

  if (items.length === 0) {
    return EMPTY_WORKSPACE_MESSAGE_MEDIA_GALLERY;
  }

  return {
    items,
    indexByFileUuid,
  };
}
