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
  type MessengerQueryParams,
} from "./messenger-transport.internal";
import { workspaceGetJsonResult, workspaceWriteJsonResult } from "./workspace-client";
import type {
  WorkspaceClientOptions,
  WorkspaceCollectionPage,
  WorkspacePaginationQuery,
} from "./workspace-client";

export type { WorkspaceMailMessageDto } from "./mail-resource.types";
export type WorkspaceMailMessageFlag = "read" | "starred";
export type WorkspaceMailFolderAction =
  | { type: "move"; folderUuid: string }
  | { type: "trash" | "restore" };

const messagePath = (uuid: string) => `/mail/messages/${encodeURIComponent(uuid)}`;

function parseMessage(data: unknown): WorkspaceMailMessageDto {
  return decodeMailResponse(() =>
    parseDto(normalizeSentAt(data), isMailMessage, "Mail message response"),
  );
}

export interface WorkspaceMailMessageQuery {
  folderUuid?: string;
  externalAccountUuid?: string;
  read?: boolean;
  starred?: boolean;
  subject?: string;
  fromAddress?: string;
}

export function listMessages(
  options: WorkspaceClientOptions,
  query: WorkspaceMailMessageQuery,
  page: WorkspacePaginationQuery,
): Promise<WorkspaceCollectionPage<WorkspaceMailMessageDto>> {
  return listMessageCollection(options, page, {
    folder_uuid: query.folderUuid,
    external_account_uuid: query.externalAccountUuid,
    read: query.read === undefined ? undefined : String(query.read),
    starred: query.starred === undefined ? undefined : String(query.starred),
    subject: query.subject,
    from_address: query.fromAddress,
  });
}

export function listOutgoingMessages(
  options: WorkspaceClientOptions,
  page: WorkspacePaginationQuery,
): Promise<WorkspaceCollectionPage<WorkspaceMailMessageDto>> {
  return listMessageCollection(options, page, {
    q: 'delivery_status = "queued" OR delivery_status = "failed"',
  });
}

async function listMessageCollection(
  options: WorkspaceClientOptions,
  page: WorkspacePaginationQuery,
  filters: MessengerQueryParams,
): Promise<WorkspaceCollectionPage<WorkspaceMailMessageDto>> {
  const { data, headers } = await workspaceGetJsonResult("/mail/messages/", options, {
    ...paginationParams(page),
    ...filters,
  });
  return decodeMailResponse(() => {
    const pagination = parsePaginationHeaders(headers);
    if ((page.pageLimit ?? 0) > 0 && (pagination.pageLimit ?? 0) === 0) {
      throw new TypeError("Expected positive X-Pagination-Limit in Mail message list response");
    }
    return {
      items: parseStrictDtoList(
        Array.isArray(data) ? data.map(normalizeSentAt) : data,
        isMailMessage,
        "Mail message list response",
      ),
      ...pagination,
    };
  });
}

export async function getMessage(
  options: WorkspaceClientOptions,
  uuid: string,
): Promise<WorkspaceMailMessageDto> {
  const { data } = await workspaceGetJsonResult(messagePath(uuid), options);
  return parseMessage(data);
}

export async function setMessageFlag(
  options: WorkspaceClientOptions,
  uuid: string,
  flag: WorkspaceMailMessageFlag,
  value: boolean,
): Promise<WorkspaceMailMessageDto> {
  const actions =
    flag === "read" ? { set: "read", clear: "unread" } : { set: "star", clear: "unstar" };
  return invokeMessageAction(options, uuid, value ? actions.set : actions.clear);
}

export function changeMessageFolder(
  options: WorkspaceClientOptions,
  uuid: string,
  action: WorkspaceMailFolderAction,
): Promise<WorkspaceMailMessageDto> {
  const body = action.type === "move" ? { folder_uuid: action.folderUuid } : undefined;
  return invokeMessageAction(options, uuid, action.type, body);
}

export async function deleteMessage(options: WorkspaceClientOptions, uuid: string): Promise<void> {
  await workspaceWriteJsonResult("DELETE", messagePath(uuid), options);
}

async function invokeMessageAction(
  options: WorkspaceClientOptions,
  uuid: string,
  action: string,
  body?: { folder_uuid: string },
): Promise<WorkspaceMailMessageDto> {
  const { data } = await workspaceWriteJsonResult(
    "POST",
    `${messagePath(uuid)}/actions/${action}/invoke`,
    options,
    body,
  );
  return parseMessage(data);
}
