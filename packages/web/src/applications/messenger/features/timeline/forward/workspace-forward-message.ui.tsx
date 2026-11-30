import * as Dialog from "@radix-ui/react-dialog";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { chatCommands } from "~/applications/messenger/model/chats/chat-commands";
import { readActiveChats, useChatsCatalog } from "~/applications/messenger/model/chats/chats";
import { subscribeRealChatKeyChanges } from "~/applications/messenger/model/crypto/chat-crypto-resources.lib";
import { decryptRealChatMessage } from "~/applications/messenger/model/crypto/chat-crypto-runtime.lib";
import { acquireChatCryptoSession } from "~/applications/messenger/model/crypto/chat-crypto-session.lib";
import {
  loadKnownMessages,
  messageCommands,
} from "~/applications/messenger/model/messages/message-commands";
import {
  readActiveMessageIndex,
  useMessageIndex,
} from "~/applications/messenger/model/messages/messages-consumers";
import { getMessengerMessageContentKey } from "~/applications/messenger/model/messages/messenger-message-content.lib";
import type {
  MessengerStream,
  MessengerTopic,
  MessengerUuid,
} from "~/applications/messenger/model/messenger.types";
import {
  selectCurrentWorkspaceRuntimeContext,
  useWorkspaceAuthStore,
} from "~/entities/workspace-auth/workspace-auth.model";
import { t } from "~/i18n/i18n";
import { readActiveUser, useUserIds, useUsersById } from "~/modules/users/users";
import {
  selectSelectableWorkspaceUsers,
  selectUserDisplayName,
} from "~/modules/users/users-selectors";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceRuntimeContext } from "~/platform/sessions/workspace-runtime.types";
import { createLogger } from "~/shared/lib/logger";
import { resolveTopicDisplayInfo } from "~/shared/lib/topic-display.lib";
import { isWorkspaceMessageWithinLimit } from "~/shared/lib/workspace-message-limits.lib";
import {
  AppDialogShell,
  APP_DIALOG_CONTENT_BASE_CLASS,
  DialogPrimaryButton,
} from "~/shared/ui/app-dialog";
import { Icon } from "~/shared/ui/icon";
import { Select } from "~/shared/ui/select";
import {
  buildWorkspaceForwardMarkdown,
  buildWorkspaceForwardStreamOptions,
  buildWorkspaceForwardTopicOptions,
  resolveWorkspaceForwardMessages,
  resolveWorkspaceForwardTarget,
} from "./workspace-forward-message.lib";
import { useWorkspaceForwardMessageStore } from "./workspace-forward-message.model";
import type { WorkspaceForwardTarget } from "./workspace-forward-message.types";

// Channel tab stays hug-content (two selects). DM tab fills most of the viewport
// so long user lists show many rows at once instead of a 12rem clip.
const FORWARD_DIALOG_BASE_CLASS = `${APP_DIALOG_CONTENT_BASE_CLASS} top-1/2 flex max-h-[80vh] max-w-md -translate-y-1/2 flex-col overflow-hidden p-0`;
const FORWARD_DIALOG_CHANNEL_CLASS = FORWARD_DIALOG_BASE_CLASS;
const FORWARD_DIALOG_DIRECT_CLASS = `${FORWARD_DIALOG_BASE_CLASS} h-[80vh]`;
const log = createLogger("workspace-forward-message");
type ForwardTab = "channel" | "direct";

function isStream(value: MessengerStream | undefined): value is MessengerStream {
  return value != null;
}

function isTopic(value: MessengerTopic | undefined): value is MessengerTopic {
  return value != null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : t("app.error");
}

function currentRuntimeContext(): WorkspaceRuntimeContext | null {
  return useWorkspaceAuthStore.getState().getCurrentRuntimeContext();
}

function isRuntimeStillCurrent(ownerKey: string, runtimeGeneration: number): boolean {
  const runtimeContext = currentRuntimeContext();
  return (
    runtimeContext != null &&
    workspaceRuntimeOwnerKey(runtimeContext) === ownerKey &&
    runtimeContext.runtimeGeneration === runtimeGeneration
  );
}

function useWorkspaceForwardRuntime(): WorkspaceRuntimeContext | null {
  const sessions = useWorkspaceAuthStore((state) => state.sessions);
  const currentAccountId = useWorkspaceAuthStore((state) => state.currentAccountId);
  return useMemo(
    () => selectCurrentWorkspaceRuntimeContext({ sessions, currentAccountId }),
    [currentAccountId, sessions],
  );
}

interface WorkspaceForwardTargetPickerProps {
  currentUserUuid: MessengerUuid;
  isSubmitting: boolean;
  error: string | null;
  streams: readonly MessengerStream[];
  topics: readonly MessengerTopic[];
  tab: ForwardTab;
  onTabChange: (tab: ForwardTab) => void;
  onForward: (target: WorkspaceForwardTarget) => void;
  onClose: () => void;
}

const WorkspaceForwardTargetPicker = React.memo<WorkspaceForwardTargetPickerProps>(
  function WorkspaceForwardTargetPicker({
    currentUserUuid,
    isSubmitting,
    error,
    streams,
    topics,
    tab,
    onTabChange,
    onForward,
    onClose,
  }) {
    const [selectedStream, setSelectedStream] = useState("");
    const [selectedTopic, setSelectedTopic] = useState("");
    const [selectedUserUuid, setSelectedUserUuid] = useState("");
    const [directSearch, setDirectSearch] = useState("");
    const usersById = useUsersById();
    const userIds = useUserIds();

    const streamOptions = useMemo(() => buildWorkspaceForwardStreamOptions(streams), [streams]);
    const topicOptions = useMemo(
      () => buildWorkspaceForwardTopicOptions({ streamUuid: selectedStream, topics }),
      [selectedStream, topics],
    );
    const userOptions = useMemo(() => {
      const normalizedSearch = directSearch.trim().toLowerCase();
      return selectSelectableWorkspaceUsers(usersById, userIds)
        .filter((user) => user.uuid !== currentUserUuid)
        .map((user) => ({
          userUuid: user.uuid,
          displayName: selectUserDisplayName(user, user.uuid),
          username: user.username,
          email: user.email ?? "",
        }))
        .filter((user) => {
          if (normalizedSearch.length === 0) return true;
          return [user.displayName, user.username, user.email].some((value) =>
            value.toLowerCase().includes(normalizedSearch),
          );
        });
    }, [currentUserUuid, directSearch, userIds, usersById]);
    const showFavoritesOption =
      directSearch.trim().length === 0 ||
      t("activity.favorites").toLowerCase().includes(directSearch.trim().toLowerCase());

    const submitDisabled =
      tab === "channel"
        ? selectedStream.length === 0 || selectedTopic.length === 0
        : selectedUserUuid.length === 0;

    return (
      <>
        <div className="flex shrink-0 border-b border-border-subtle">
          <button
            type="button"
            className={`flex-1 px-4 py-2 text-sm font-medium transition-colors ${
              tab === "channel"
                ? "border-b-2 border-accent text-accent"
                : "text-text-muted hover:text-text-primary"
            }`}
            disabled={isSubmitting}
            onClick={() => onTabChange("channel")}
          >
            {t("message.channel")}
          </button>
          <button
            type="button"
            className={`flex-1 px-4 py-2 text-sm font-medium transition-colors ${
              tab === "direct"
                ? "border-b-2 border-accent text-accent"
                : "text-text-muted hover:text-text-primary"
            }`}
            disabled={isSubmitting}
            onClick={() => onTabChange("direct")}
          >
            {t("message.directMessage")}
          </button>
        </div>
        <div
          className={
            tab === "direct"
              ? "flex min-h-0 flex-1 flex-col gap-3 overflow-hidden p-4"
              : "flex flex-col gap-3 overflow-hidden p-4"
          }
        >
          {tab === "channel" ? (
            <>
              <label className="text-sm text-text-muted">{t("channel.name")}</label>
              <Select
                value={selectedStream}
                onValueChange={(value) => {
                  setSelectedStream(value);
                  setSelectedTopic("");
                }}
                aria-label={t("channel.name")}
                disabled={isSubmitting}
                options={[
                  { value: "", label: t("channel.selectChannel") },
                  ...streamOptions.map((streamOption) => ({
                    value: streamOption.streamUuid,
                    label: streamOption.label,
                  })),
                ]}
              />
              <label className="text-sm text-text-muted">{t("channel.topicName")}</label>
              <Select
                value={selectedTopic}
                onValueChange={setSelectedTopic}
                aria-label={t("channel.topicName")}
                disabled={selectedStream.length === 0 || isSubmitting}
                options={[
                  { value: "", label: t("chat.selectTopic") },
                  ...topicOptions.map((topicOption) => ({
                    value: topicOption.topicUuid,
                    label: resolveTopicDisplayInfo(topicOption.label).label,
                  })),
                ]}
              />
            </>
          ) : (
            <>
              <input
                type="text"
                value={directSearch}
                onChange={(event) => setDirectSearch(event.target.value)}
                className="w-full shrink-0 rounded-lg border border-border-subtle bg-bg px-3 py-2 text-sm text-text-primary outline-none placeholder:text-text-muted"
                placeholder={t("message.searchUsers")}
                disabled={isSubmitting}
              />
              <div
                data-testid="workspace-forward-user-list"
                className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-border-subtle"
              >
                {showFavoritesOption ? (
                  <button
                    type="button"
                    aria-label={t("activity.favorites")}
                    disabled={isSubmitting}
                    className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors ${
                      selectedUserUuid === currentUserUuid
                        ? "bg-accent/20 text-text-primary"
                        : "text-text-primary hover:bg-bg-elevated"
                    }`}
                    onClick={() => setSelectedUserUuid(currentUserUuid)}
                  >
                    <Icon name="star_outline" size={18} className="shrink-0 text-accent" />
                    <span className="min-w-0 flex-1 truncate font-medium">
                      {t("activity.favorites")}
                    </span>
                    {selectedUserUuid === currentUserUuid ? (
                      <Icon name="check" size={14} className="ml-auto text-accent" />
                    ) : null}
                  </button>
                ) : null}
                {userOptions.length === 0 && !showFavoritesOption ? (
                  <p className="px-3 py-4 text-center text-sm text-text-muted">
                    {t("search.noResults")}
                  </p>
                ) : null}
                {userOptions.map((user) => (
                  <button
                    type="button"
                    key={user.userUuid}
                    aria-label={user.displayName}
                    disabled={isSubmitting}
                    className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors ${
                      selectedUserUuid === user.userUuid
                        ? "bg-accent/20 text-text-primary"
                        : "text-text-primary hover:bg-bg-elevated"
                    }`}
                    onClick={() => setSelectedUserUuid(user.userUuid)}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{user.displayName}</span>
                      {user.email.length > 0 ? (
                        <span className="block truncate text-[11px] text-text-secondary">
                          {user.email}
                        </span>
                      ) : null}
                    </span>
                    {selectedUserUuid === user.userUuid ? (
                      <Icon name="check" size={14} className="ml-auto text-accent" />
                    ) : null}
                  </button>
                ))}
              </div>
            </>
          )}
          {error != null ? (
            <p role="alert" className="bg-danger/10 rounded-lg px-3 py-2 text-sm text-danger">
              {error}
            </p>
          ) : null}
          <div className="mt-auto flex shrink-0 justify-end gap-2 pt-2">
            <Dialog.Close asChild>
              <button
                type="button"
                onClick={onClose}
                disabled={isSubmitting}
                className="hover:bg-bg/50 rounded-lg px-3 py-1.5 text-sm text-text-muted"
              >
                {t("common.cancel")}
              </button>
            </Dialog.Close>
            <DialogPrimaryButton
              disabled={submitDisabled}
              isSubmitting={isSubmitting}
              onClick={() => {
                if (isSubmitting) return;
                if (tab === "direct") {
                  onForward({ kind: "direct", userUuid: selectedUserUuid });
                  return;
                }
                onForward({ kind: "topic", streamUuid: selectedStream, topicUuid: selectedTopic });
              }}
              className="px-3 py-1.5"
            >
              {t("message.forwardTo")}
            </DialogPrimaryButton>
          </div>
        </div>
      </>
    );
  },
);

export const WorkspaceForwardMessageDialog: React.FC = () => {
  const isOpen = useWorkspaceForwardMessageStore((state) => state.isOpen);
  const messageUuids = useWorkspaceForwardMessageStore((state) => state.messageUuids);
  const selectedText = useWorkspaceForwardMessageStore((state) => state.selectedText);
  const isSubmitting = useWorkspaceForwardMessageStore((state) => state.isSubmitting);
  const error = useWorkspaceForwardMessageStore((state) => state.error);
  const [tab, setTab] = useState<ForwardTab>("channel");
  const runtimeContext = useWorkspaceForwardRuntime();
  const messagesById = useMessageIndex((state) => state.messagesById);
  const streamsById = useChatsCatalog((state) => state.streamsById);
  const streamIds = useChatsCatalog((state) => state.streamIds);
  const topicsById = useChatsCatalog((state) => state.topicsById);
  const topicIds = useChatsCatalog((state) => state.topicIds);
  const submitAbortControllerRef = useRef<AbortController | null>(null);

  const streams = useMemo(
    () => streamIds.map((streamUuid) => streamsById[streamUuid]).filter(isStream),
    [streamIds, streamsById],
  );
  const topics = useMemo(
    () => topicIds.map((topicUuid) => topicsById[topicUuid]).filter(isTopic),
    [topicIds, topicsById],
  );
  useEffect(() => {
    if (!isOpen || runtimeContext == null) return;

    const missingMessageUuids = messageUuids.filter(
      (messageUuid) => messagesById[messageUuid] == null,
    );
    if (missingMessageUuids.length === 0) return;

    const loadRuntimeContext = runtimeContext;
    const abortController = new AbortController();
    const ownerKey = workspaceRuntimeOwnerKey(loadRuntimeContext);
    const runtimeGeneration = loadRuntimeContext.runtimeGeneration;

    async function loadMissingMessages() {
      try {
        useWorkspaceForwardMessageStore.getState().setError(null);
        await loadKnownMessages(loadRuntimeContext, missingMessageUuids, abortController.signal);
      } catch (loadError) {
        if (abortController.signal.aborted || !isRuntimeStillCurrent(ownerKey, runtimeGeneration)) {
          return;
        }
        useWorkspaceForwardMessageStore.getState().setError(errorMessage(loadError));
      }
    }

    void loadMissingMessages();

    return () => abortController.abort();
  }, [isOpen, messageUuids, messagesById, runtimeContext]);

  useEffect(() => {
    if (!isOpen) {
      setTab("channel");
    }
  }, [isOpen]);

  const handleClose = useCallback(() => {
    if (useWorkspaceForwardMessageStore.getState().isSubmitting) return;
    useWorkspaceForwardMessageStore.getState().close();
  }, []);

  const handleOpenChange = useCallback(
    (open: boolean) => {
      if (!open) handleClose();
    },
    [handleClose],
  );

  const handleForward = useCallback(
    (target: WorkspaceForwardTarget) => {
      if (runtimeContext == null || isSubmitting) return;

      const submitRuntimeContext = runtimeContext;
      const ownerKey = workspaceRuntimeOwnerKey(submitRuntimeContext);
      const runtimeGeneration = submitRuntimeContext.runtimeGeneration;
      const abortController = new AbortController();
      submitAbortControllerRef.current?.abort();
      submitAbortControllerRef.current = abortController;

      async function submitForward() {
        let unsubscribeKeys: (() => void) | undefined;
        let keysCurrent = true;
        const { signal } = abortController;
        const isCurrent = () =>
          !signal.aborted && isRuntimeStillCurrent(ownerKey, runtimeGeneration);
        try {
          useWorkspaceForwardMessageStore.getState().setSubmitting(true);
          useWorkspaceForwardMessageStore.getState().setError(null);
          const messages = resolveWorkspaceForwardMessages({
            messageUuids,
            messages: readActiveMessageIndex().messagesById,
          });
          if (messages.length === 0 || messages.length !== messageUuids.length) {
            throw new Error(t("message.forwardError"));
          }
          const messengerState = readActiveChats();
          function buildMarkdown(decryptedSnapshots?: ReadonlyMap<MessengerUuid, string>) {
            const markdown = buildWorkspaceForwardMarkdown({
              messages,
              selectedText,
              decryptedSnapshots,
              wroteLabel: t("message.replyQuoteWrote"),
              resolveAuthorLabel: (authorUuid) => {
                const user = readActiveUser(authorUuid);
                return user == null ? authorUuid : selectUserDisplayName(user, authorUuid);
              },
              resolveSourceLabel: (message) => {
                const stream = messengerState.streamsById[message.streamUuid];
                const topic = messengerState.topicsById[message.topicUuid];
                const streamLabel = stream?.name.trim() || message.streamUuid;
                if (stream?.isPrivate && stream.directUserUuid != null) {
                  const directUser = readActiveUser(stream.directUserUuid);
                  return selectUserDisplayName(directUser, streamLabel);
                }
                const topicLabel = topic == null ? "" : resolveTopicDisplayInfo(topic.name).label;
                return topicLabel.length === 0 || topic?.isDefault === true
                  ? streamLabel
                  : `${streamLabel} · ${topicLabel}`;
              },
              resolveSourceKind: (message) => {
                const stream = messengerState.streamsById[message.streamUuid];
                return stream?.isPrivate && stream.directUserUuid != null ? "direct" : "channel";
              },
            });
            if (markdown == null) {
              throw new Error(t("message.forwardError"));
            }
            if (!isWorkspaceMessageWithinLimit(markdown)) {
              throw new Error(t("composer.messageTooLong"));
            }
            return markdown;
          }
          const encryptedSources = messages.filter((message) => message.payload.kind === "e2ee");
          // Validate an ordinary forward before creating a new direct chat.
          const ordinaryMarkdown = encryptedSources.length === 0 ? buildMarkdown() : undefined;
          const { streamUuid, topicUuid } = await resolveWorkspaceForwardTarget({
            target,
            runtimeContext: submitRuntimeContext,
            streams: messengerState.streamIds
              .map((uuid) => messengerState.streamsById[uuid])
              .filter(isStream),
            topics: messengerState.topicIds
              .map((uuid) => messengerState.topicsById[uuid])
              .filter(isTopic),
            createWorkspaceDirectStream: (options) =>
              chatCommands.openDirectForRuntime({ ...options, signal }),
          });
          if (!isCurrent()) return;

          const sourceKeys = encryptedSources.map(
            (source) => [source.uuid, getMessengerMessageContentKey(source)] as const,
          );
          const sourcesCurrent = () => {
            const index = readActiveMessageIndex();
            return (
              isCurrent() &&
              keysCurrent &&
              index.ownerKey === ownerKey &&
              sourceKeys.every(([uuid, key]) => {
                const latest = index.messagesById[uuid];
                return latest != null && getMessengerMessageContentKey(latest) === key;
              })
            );
          };
          const assertSourcesCurrent = () => {
            if (!sourcesCurrent()) throw new Error(t("e2ee.cryptoUnavailable"));
          };

          if (readActiveChats().streamsById[streamUuid]?.encryption === true) {
            if (encryptedSources.length > 0) {
              unsubscribeKeys = subscribeRealChatKeyChanges((change) => {
                if (
                  change == null ||
                  (change.ownerKey === ownerKey &&
                    encryptedSources.some(
                      ({ payload, streamUuid }) =>
                        payload.kind === "e2ee" &&
                        streamUuid === change.streamUuid &&
                        payload.keyUuid === change.keyUuid,
                    ))
                )
                  keysCurrent = false;
              });
            }
            const snapshots = await Promise.all(
              encryptedSources.map(async (source) => {
                const plaintext = await decryptRealChatMessage(
                  submitRuntimeContext,
                  source,
                  sourcesCurrent,
                );
                if (plaintext == null) throw new Error(t("e2ee.cryptoUnavailable"));
                return [source.uuid, plaintext] as const;
              }),
            );
            assertSourcesCurrent();
            const text = ordinaryMarkdown ?? buildMarkdown(new Map(snapshots));
            const lease = acquireChatCryptoSession(submitRuntimeContext, streamUuid);
            signal.addEventListener("abort", lease.release, { once: true });
            try {
              const session = await lease.promise;
              assertSourcesCurrent();
              const keyUuid = session.getState().sendKeyUuid;
              if (keyUuid == null) throw new Error(t("e2ee.cryptoUnavailable"));
              await session.send({
                text,
                topicUuid,
                includeStreamConversation: false,
                expectedKeyUuid: keyUuid,
                onEncryptedPayload: assertSourcesCurrent,
              });
            } finally {
              signal.removeEventListener("abort", lease.release);
              lease.release();
            }
          } else {
            if (sourceKeys.length > 0) assertSourcesCurrent();
            await messageCommands.send({
              runtimeContext: submitRuntimeContext,
              signal,
              streamUuid,
              topicUuid,
              markdown: ordinaryMarkdown ?? buildMarkdown(),
              includeStreamConversation: false,
            });
          }
          if (!isCurrent()) return;
          const successCallback = useWorkspaceForwardMessageStore.getState().onSuccess;
          useWorkspaceForwardMessageStore.getState().reset();
          try {
            successCallback?.();
          } catch (callbackError) {
            log.warn("Workspace forward success callback failed", {
              error: String(callbackError),
            });
          }
        } catch (submitError) {
          if (!isCurrent()) return;
          useWorkspaceForwardMessageStore.getState().setError(errorMessage(submitError));
        } finally {
          unsubscribeKeys?.();
          if (submitAbortControllerRef.current === abortController) {
            useWorkspaceForwardMessageStore.getState().setSubmitting(false);
            submitAbortControllerRef.current = null;
          }
        }
      }

      void submitForward();
    },
    [isSubmitting, messageUuids, runtimeContext, selectedText],
  );

  useEffect(() => {
    return () => submitAbortControllerRef.current?.abort();
  }, []);

  return (
    <AppDialogShell
      open={isOpen}
      onOpenChange={handleOpenChange}
      contentClassName={
        tab === "direct" ? FORWARD_DIALOG_DIRECT_CLASS : FORWARD_DIALOG_CHANNEL_CLASS
      }
    >
      <div className="flex shrink-0 items-center justify-between border-b border-border-subtle px-4 py-3">
        <Dialog.Title className="text-sm font-semibold text-text-primary">
          {t("message.forwardToChannel")}
        </Dialog.Title>
        <Dialog.Description className="sr-only">{t("message.forwardTo")}</Dialog.Description>
        <Dialog.Close asChild>
          <button
            type="button"
            onClick={handleClose}
            disabled={isSubmitting}
            className="hover:bg-bg/50 rounded p-1 text-text-muted"
            aria-label={t("common.close")}
          >
            <Icon name="close" size={18} />
          </button>
        </Dialog.Close>
      </div>
      {runtimeContext == null ? (
        <div className="p-4">
          <p role="alert" className="bg-danger/10 rounded-lg px-3 py-2 text-sm text-danger">
            {t("app.noInstance")}
          </p>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <WorkspaceForwardTargetPicker
            currentUserUuid={runtimeContext.userUuid}
            isSubmitting={isSubmitting}
            error={error}
            streams={streams}
            topics={topics}
            tab={tab}
            onTabChange={setTab}
            onForward={handleForward}
            onClose={handleClose}
          />
        </div>
      )}
    </AppDialogShell>
  );
};
