import { decodeMessengerE2eePayload } from "~/applications/messenger/model/crypto/chat-e2ee-payload-adapters.lib";
import { summarizeMessengerPoll } from "~/applications/messenger/model/messages/polls/messenger-poll-text.lib";
import type { MessengerUuid } from "~/applications/messenger/model/messenger.types";
import { buildWorkspaceForwardReference } from "~/shared/lib/workspace-message-quote.lib";
import { parseWorkspaceMessageBody } from "~/shared/lib/workspace-message-render/workspace-message-parse.lib";
import { hasWorkspaceMessageSecretContent } from "~/shared/lib/workspace-message-render/workspace-message-render.lib";
import { buildWorkspaceSecretUrn } from "~/shared/lib/workspace-reference-urn.lib";
import type {
  CreateWorkspaceDirectForwardStream,
  WorkspaceForwardDirectStreamAppliedResult,
  WorkspaceForwardSourceMessage,
  WorkspaceForwardStreamCandidate,
  WorkspaceForwardStreamOption,
  WorkspaceForwardTarget,
  WorkspaceForwardTopicCandidate,
  WorkspaceForwardTopicOption,
  WorkspaceResolvedForwardTarget,
} from "./workspace-forward-message.types";

export function normalizeSelectedForwardText(value: string | undefined): string | undefined {
  return value != null && value.trim().length > 0 ? value : undefined;
}

export function uniqueForwardMessageUuids(messageUuids: readonly MessengerUuid[]): MessengerUuid[] {
  const seen = new Set<MessengerUuid>();
  const result: MessengerUuid[] = [];
  for (const messageUuid of messageUuids) {
    const normalized = messageUuid.trim();
    if (normalized.length === 0 || seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
  }
  return result;
}

function messageFromLookup<Message extends WorkspaceForwardSourceMessage>(
  messages:
    | readonly Message[]
    | ReadonlyMap<MessengerUuid, Message>
    | Readonly<Record<MessengerUuid, Message | undefined>>,
  messageUuid: MessengerUuid,
): Message | undefined {
  if (Array.isArray(messages)) {
    return messages.find((message) => message.uuid === messageUuid);
  }
  if (messages instanceof Map) {
    return messages.get(messageUuid);
  }
  const messagesById = messages as Readonly<Record<MessengerUuid, Message | undefined>>;
  return messagesById[messageUuid];
}

export function resolveWorkspaceForwardMessages<
  Message extends WorkspaceForwardSourceMessage,
>(options: {
  messageUuids: readonly MessengerUuid[];
  messages:
    | readonly Message[]
    | ReadonlyMap<MessengerUuid, Message>
    | Readonly<Record<MessengerUuid, Message | undefined>>;
}): Message[] {
  return uniqueForwardMessageUuids(options.messageUuids).flatMap((messageUuid) => {
    const message = messageFromLookup(options.messages, messageUuid);
    return message == null ? [] : [message];
  });
}

function protectedForwardSnapshot(message: WorkspaceForwardSourceMessage): string | null {
  if (message.payload.kind !== "e2ee") return null;
  const decoded = decodeMessengerE2eePayload(message.payload);
  if (!decoded.ok || decoded.value.kind !== "e2ee") return null;
  const urn = buildWorkspaceSecretUrn(
    message.streamUuid,
    decoded.value.keyUuid,
    decoded.value.content,
  );
  return urn == null ? null : `[Encrypted message](${urn})`;
}

export function buildWorkspaceForwardMarkdown(options: {
  messages: readonly WorkspaceForwardSourceMessage[];
  selectedText?: string;
  decryptedSnapshots?: ReadonlyMap<MessengerUuid, string>;
  resolveAuthorLabel?: (
    authorUuid: MessengerUuid,
    message: WorkspaceForwardSourceMessage,
  ) => string;
  resolveSourceLabel: (message: WorkspaceForwardSourceMessage) => string;
  resolveSourceKind?: (message: WorkspaceForwardSourceMessage) => "direct" | "channel";
  wroteLabel?: string;
}): string | null {
  if (
    options.messages.some(
      (message) =>
        message.payload.kind !== "markdown" &&
        message.payload.kind !== "poll" &&
        message.payload.kind !== "e2ee",
    )
  )
    return null;
  const selectedText = normalizeSelectedForwardText(options.selectedText);
  const hasSecrets = options.messages.some(
    (message) =>
      message.payload.kind === "markdown" &&
      hasWorkspaceMessageSecretContent(parseWorkspaceMessageBody(message.payload.content)),
  );
  // Selected DOM text may include a decrypted fragment; forward the encrypted source instead.
  const shouldUseSelectedText =
    options.messages.length === 1 &&
    options.messages[0]?.payload.kind === "markdown" &&
    selectedText != null &&
    !hasSecrets;

  const references = options.messages.map((message) => {
    const senderName =
      options.resolveAuthorLabel?.(message.authorUuid, message) ?? message.authorUuid;
    const sourceLabel = options.resolveSourceLabel(message).trim() || message.streamUuid;
    const poll = message.payload.kind === "poll" ? message.payload : null;
    const markdown =
      message.payload.kind === "markdown"
        ? message.payload.content
        : message.payload.kind === "e2ee"
          ? options.decryptedSnapshots == null
            ? protectedForwardSnapshot(message)
            : options.decryptedSnapshots.get(message.uuid)
          : poll == null
            ? ""
            : summarizeMessengerPoll(poll, message.pollState);
    if (markdown == null) return null;
    const forwardReference = buildWorkspaceForwardReference({
      senderName,
      messageUuid: message.uuid,
      snapshotMarkdown: shouldUseSelectedText ? selectedText : markdown,
      ...(shouldUseSelectedText || poll != null ? { snapshotFormat: "plain" as const } : {}),
      sourceLabel,
      ...(options.resolveSourceKind?.(message) === "direct"
        ? { sourceKind: "direct" as const }
        : {}),
      sourceCreatedAt: message.createdAt,
    });
    return forwardReference;
  });

  if (references.some((reference) => reference == null)) {
    return null;
  }
  return references.join("\n\n").trimEnd();
}

export function buildWorkspaceForwardStreamOptions(
  streams: readonly WorkspaceForwardStreamCandidate[],
): WorkspaceForwardStreamOption[] {
  return streams
    .filter((stream) => stream.isArchived !== true)
    .filter((stream) => {
      // Direct в Workspace хранится как private stream, но в выборе цели это отдельный user target.
      return !(stream.isPrivate && stream.directUserUuid != null);
    })
    .map((stream) => ({
      streamUuid: stream.uuid,
      label: stream.name,
      audience: stream.audience,
      isPrivate: stream.isPrivate,
    }))
    .sort((left, right) => left.label.localeCompare(right.label));
}

export function buildWorkspaceForwardTopicOptions(options: {
  streamUuid: MessengerUuid;
  topics: readonly WorkspaceForwardTopicCandidate[];
}): WorkspaceForwardTopicOption[] {
  return options.topics
    .filter((topic) => topic.streamUuid === options.streamUuid)
    .map((topic) => ({
      topicUuid: topic.uuid,
      streamUuid: topic.streamUuid,
      label: topic.name,
      isDefault: topic.isDefault,
      isDone: topic.isDone === true,
    }))
    .sort((left, right) => {
      if (left.isDefault !== right.isDefault) return left.isDefault ? -1 : 1;
      return left.label.localeCompare(right.label);
    });
}

export function findWorkspaceDirectForwardTarget(options: {
  userUuid: MessengerUuid;
  streams: readonly WorkspaceForwardStreamCandidate[];
  topics: readonly WorkspaceForwardTopicCandidate[];
}): WorkspaceResolvedForwardTarget | null {
  const stream = options.streams.find(
    (candidate) =>
      candidate.isPrivate &&
      candidate.directUserUuid === options.userUuid &&
      candidate.isArchived !== true,
  );
  if (stream == null) return null;

  const topic = options.topics.find(
    (candidate) => candidate.streamUuid === stream.uuid && candidate.isDefault,
  );
  if (topic == null) return null;

  return { kind: "topic", streamUuid: stream.uuid, topicUuid: topic.uuid };
}

function isAppliedDirectStreamResult(
  result: Awaited<ReturnType<CreateWorkspaceDirectForwardStream>>,
): result is WorkspaceForwardDirectStreamAppliedResult {
  return "stream" in result && "defaultTopic" in result;
}

export async function resolveWorkspaceForwardTarget(options: {
  target: WorkspaceForwardTarget;
  runtimeContext: Parameters<CreateWorkspaceDirectForwardStream>[0]["runtimeContext"];
  streams: readonly WorkspaceForwardStreamCandidate[];
  topics: readonly WorkspaceForwardTopicCandidate[];
  createWorkspaceDirectStream: CreateWorkspaceDirectForwardStream;
}): Promise<WorkspaceResolvedForwardTarget> {
  if (options.target.kind === "topic") return options.target;

  const existingTarget = findWorkspaceDirectForwardTarget({
    userUuid: options.target.userUuid,
    streams: options.streams,
    topics: options.topics,
  });
  if (existingTarget != null) return existingTarget;

  // Direct отправка создается как private stream с default topic: отдельного numeric-DM пути здесь нет.
  const created = await options.createWorkspaceDirectStream({
    runtimeContext: options.runtimeContext,
    directUserUuid: options.target.userUuid,
  });
  if (!isAppliedDirectStreamResult(created)) {
    throw new Error(`Cannot resolve direct forward target: ${created.reason}`);
  }

  return {
    kind: "topic",
    streamUuid: created.stream.uuid,
    topicUuid: created.defaultTopic.uuid,
  };
}
