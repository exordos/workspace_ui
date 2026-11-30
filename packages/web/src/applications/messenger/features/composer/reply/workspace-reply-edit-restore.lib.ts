import {
  readActiveMessageIndex,
  selectKnownMessage,
} from "~/applications/messenger/model/messages/messages-consumers";
import {
  loadMessengerQuoteMessage,
  type LoadMessengerQuoteMessageOptions,
  type MessengerQuoteMessageLoadResult,
} from "~/applications/messenger/model/messages/messenger-quote-loader.lib";
import type {
  MessengerMessage,
  MessengerUuid,
} from "~/applications/messenger/model/messenger.types";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { readActiveUser } from "~/modules/users/users";
import { selectUserDisplayName } from "~/modules/users/users-selectors";
import {
  captureWorkspaceRuntimeRequestContext,
  isWorkspaceRuntimeRequestInvalidated,
} from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceRuntimeContextGetter } from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceRuntimeContext } from "~/platform/sessions/workspace-runtime.types";
import { parseWorkspaceMessageBody } from "~/shared/lib/workspace-message-render/workspace-message-parse.lib";
import {
  restoreWorkspaceReplySessionFromMarkdown,
  type RestoredWorkspaceReplySession,
} from "./workspace-reply-restore.lib";
import type { WorkspaceReplyTabIdentity } from "./workspace-reply.types";

interface WorkspaceReplyEditRestoreAuthor {
  senderUuid: string;
  senderName: string;
}

export interface WorkspaceReplyEditRestoreDependencies {
  getMessage: (messageUuid: MessengerUuid) => MessengerMessage | null;
  loadMessage: (
    options: LoadMessengerQuoteMessageOptions,
  ) => Promise<MessengerQuoteMessageLoadResult>;
  resolveAuthor: (message: MessengerMessage) => WorkspaceReplyEditRestoreAuthor | null;
  getRuntimeContext: WorkspaceRuntimeContextGetter;
}

export interface WorkspaceReplyEditRestoreOptions {
  markdown: string;
  runtimeContext: WorkspaceRuntimeContext | null;
  createIdentity: (index: number) => WorkspaceReplyTabIdentity;
  resolveEncryptedQuoteContent?: (message: MessengerMessage) => Promise<string | null>;
}

export type WorkspaceReplyEditRestoreResult =
  | {
      status: "ready";
      restored: RestoredWorkspaceReplySession | null;
    }
  | {
      status: "stale";
    };

export interface WorkspaceReplyEditRestoreController {
  restore: (options: WorkspaceReplyEditRestoreOptions) => Promise<WorkspaceReplyEditRestoreResult>;
  cancel: () => void;
}

function collectStructuralQuoteMessageUuids(markdown: string): MessengerUuid[] {
  return [
    ...new Set(
      parseWorkspaceMessageBody(markdown).blocks.flatMap((block) =>
        block.kind === "quote-reference" ? [block.reference.messageUuid] : [],
      ),
    ),
  ];
}

function defaultDependencies(): WorkspaceReplyEditRestoreDependencies {
  return {
    getMessage: (messageUuid) => selectKnownMessage(readActiveMessageIndex(), messageUuid) ?? null,
    loadMessage: loadMessengerQuoteMessage,
    resolveAuthor: (message) => {
      const author = readActiveUser(message.authorUuid);
      if (author == null) return null;
      const senderName = selectUserDisplayName(author, "").trim();
      return senderName.length === 0
        ? null
        : {
            senderUuid: message.authorUuid,
            senderName,
          };
    },
    getRuntimeContext: () => useWorkspaceAuthStore.getState().getCurrentRuntimeContext(),
  };
}

export function createWorkspaceReplyEditRestoreController(
  dependencies: WorkspaceReplyEditRestoreDependencies = defaultDependencies(),
): WorkspaceReplyEditRestoreController {
  let activeController: AbortController | null = null;
  let activeSequence = 0;

  const cancel = () => {
    activeSequence += 1;
    activeController?.abort();
    activeController = null;
  };

  const restore = async ({
    markdown,
    runtimeContext,
    createIdentity,
    resolveEncryptedQuoteContent,
  }: WorkspaceReplyEditRestoreOptions): Promise<WorkspaceReplyEditRestoreResult> => {
    cancel();
    const sequence = activeSequence;
    const controller = new AbortController();
    activeController = controller;
    const requestContext =
      runtimeContext == null ? null : captureWorkspaceRuntimeRequestContext(() => runtimeContext);
    const isStale = () =>
      sequence !== activeSequence ||
      controller.signal.aborted ||
      (runtimeContext != null &&
        isWorkspaceRuntimeRequestInvalidated(
          requestContext,
          dependencies.getRuntimeContext,
          controller.signal,
        ));

    try {
      const quoteMessageUuids = collectStructuralQuoteMessageUuids(markdown);
      if (quoteMessageUuids.length === 0) {
        return {
          status: "ready",
          restored: restoreWorkspaceReplySessionFromMarkdown(markdown, createIdentity),
        };
      }
      if (runtimeContext == null) {
        return { status: "ready", restored: null };
      }

      const resolvedQuotesByUuid = new Map<
        MessengerUuid,
        WorkspaceReplyEditRestoreAuthor & { quotedContent: string }
      >();
      for (const messageUuid of quoteMessageUuids) {
        let message = dependencies.getMessage(messageUuid);
        if (message == null) {
          const result = await dependencies.loadMessage({
            runtimeContext,
            getRuntimeContext: dependencies.getRuntimeContext,
            messageUuid,
            signal: controller.signal,
          });
          if (isStale() || result.status === "stale") return { status: "stale" };
          if (result.status === "unavailable") return { status: "ready", restored: null };
          message = result.message;
        }
        const author = dependencies.resolveAuthor(message);
        const quotedContent =
          message.payload.kind === "markdown"
            ? message.payload.content
            : message.payload.kind === "e2ee" && resolveEncryptedQuoteContent != null
              ? await resolveEncryptedQuoteContent(message)
              : null;
        if (isStale()) return { status: "stale" };
        if (author == null || quotedContent == null) return { status: "ready", restored: null };
        resolvedQuotesByUuid.set(messageUuid, { ...author, quotedContent });
      }

      if (isStale()) {
        return { status: "stale" };
      }
      const restored = restoreWorkspaceReplySessionFromMarkdown(
        markdown,
        createIdentity,
        (messageUuid) => resolvedQuotesByUuid.get(messageUuid) ?? null,
      );
      return isStale() ? { status: "stale" } : { status: "ready", restored };
    } catch {
      return isStale() ? { status: "stale" } : { status: "ready", restored: null };
    } finally {
      if (sequence === activeSequence) {
        activeController = null;
      }
    }
  };

  return { restore, cancel };
}
