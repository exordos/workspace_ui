import {
  isMailMessage,
  normalizeSentAt,
  type WorkspaceMailMessageDto,
} from "./mail-resource.types";
import { decodeMailResponse } from "./mail-response.lib";
import {
  paginationParams,
  parseDto,
  parsePaginationHeaders,
  parseStrictDtoList,
} from "./messenger-transport.internal";
import { workspaceGetJsonResult, workspaceWriteJsonResult } from "./workspace-client";
import type {
  WorkspaceClientOptions,
  WorkspaceCollectionPage,
  WorkspacePaginationQuery,
} from "./workspace-client";

const collectionPath = "/mail/drafts/";

export interface WorkspaceMailDraftContent {
  to_addresses: string[];
  cc_addresses: string[];
  bcc_addresses: string[];
  reply_to_uuid?: string | null;
  subject: string;
  payload: WorkspaceMailMessageDto["payload"];
  attachment_urns: string[];
}

export type WorkspaceMailDraftQuery =
  | { externalAccountUuid: string; folderUuid?: never }
  | { externalAccountUuid?: never; folderUuid: string };

function draftPath(uuid: string): string {
  return collectionPath + encodeURIComponent(uuid);
}

function isMailDraft(value: unknown): value is WorkspaceMailMessageDto {
  return isMailMessage(value) && value.draft && value.delivery_status === "draft";
}

function readDraft(data: unknown): WorkspaceMailMessageDto {
  return decodeMailResponse(() =>
    parseDto(normalizeSentAt(data), isMailDraft, "Mail draft response"),
  );
}

export async function listDrafts(
  options: WorkspaceClientOptions,
  query: WorkspaceMailDraftQuery,
  page: WorkspacePaginationQuery,
): Promise<WorkspaceCollectionPage<WorkspaceMailMessageDto>> {
  const { data, headers } = await workspaceGetJsonResult(collectionPath, options, {
    ...paginationParams(page),
    external_account_uuid: query.externalAccountUuid,
    folder_uuid: query.folderUuid,
  });
  return {
    items: decodeMailResponse(() =>
      parseStrictDtoList(
        Array.isArray(data) ? data.map(normalizeSentAt) : data,
        isMailDraft,
        "Mail draft list response",
      ),
    ),
    ...parsePaginationHeaders(headers),
  };
}

export async function getDraft(
  options: WorkspaceClientOptions,
  uuid: string,
): Promise<WorkspaceMailMessageDto> {
  const { data } = await workspaceGetJsonResult(draftPath(uuid), options);
  return readDraft(data);
}

export async function createDraft(
  options: WorkspaceClientOptions,
  body: WorkspaceMailDraftContent & { uuid: string; folder_uuid: string },
): Promise<WorkspaceMailMessageDto> {
  const { data } = await workspaceWriteJsonResult("POST", collectionPath, options, body);
  return readDraft(data);
}

export async function updateDraft(
  options: WorkspaceClientOptions,
  uuid: string,
  body: WorkspaceMailDraftContent,
): Promise<WorkspaceMailMessageDto> {
  const { data } = await workspaceWriteJsonResult("PUT", draftPath(uuid), options, body);
  return readDraft(data);
}

export async function deleteDraft(options: WorkspaceClientOptions, uuid: string): Promise<void> {
  await workspaceWriteJsonResult("DELETE", draftPath(uuid), options);
}

export async function sendDraft(
  options: WorkspaceClientOptions,
  uuid: string,
): Promise<WorkspaceMailMessageDto> {
  const { data } = await workspaceWriteJsonResult(
    "POST",
    `${draftPath(uuid)}/actions/send/invoke`,
    options,
    {},
  );
  return decodeMailResponse(() =>
    parseDto(normalizeSentAt(data), isQueuedMail, "Queued mail response"),
  );
}

function isQueuedMail(value: unknown): value is WorkspaceMailMessageDto {
  return isMailMessage(value) && !value.draft && value.delivery_status === "queued";
}
