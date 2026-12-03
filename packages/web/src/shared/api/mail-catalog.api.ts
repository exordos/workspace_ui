import { isMailFolder, type WorkspaceMailFolderDto } from "./mail-resource.types";
import { decodeMailResponse } from "./mail-response.lib";
import {
  paginationParams,
  parseDto,
  parsePaginationHeaders,
  parseStrictDtoList,
} from "./messenger-transport.internal";
import { isUuid } from "./messenger.types";
import { workspaceGetJsonResult, workspaceWriteJsonResult } from "./workspace-client";
import type {
  WorkspaceClientOptions,
  WorkspaceCollectionPage,
  WorkspacePaginationQuery,
} from "./workspace-client";

export type { WorkspaceMailFolderDto } from "./mail-resource.types";

const foldersPath = "/mail/folders/";
const accountsPath = "/external_accounts/";

function folderPath(uuid: string): string {
  return foldersPath + encodeURIComponent(uuid);
}

export interface WorkspaceMailAccountDto {
  uuid: string;
  provider: "imap_smtp";
  settings: { email: string; label?: string };
  disabled: boolean;
  status: "new" | "syncing" | "active" | "error";
  error_description?: string | null;
  capabilities: ("mail" | "calendar" | "messenger")[];
}

export interface MailAccountConnection {
  email: string;
  password: string;
  username?: string;
  imap: MailServerConnection;
  smtp: MailServerConnection;
}

interface MailServerConnection {
  host: string;
  port: number;
  tls: "implicit" | "starttls";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

function isMailAccount(value: unknown): value is WorkspaceMailAccountDto {
  return (
    isRecord(value) &&
    isUuid(value.uuid) &&
    value.provider === "imap_smtp" &&
    isRecord(value.settings) &&
    typeof value.settings.email === "string" &&
    value.settings.email.trim().length > 0 &&
    (value.settings.label === undefined || typeof value.settings.label === "string") &&
    typeof value.disabled === "boolean" &&
    (value.status === "new" ||
      value.status === "syncing" ||
      value.status === "active" ||
      value.status === "error") &&
    (value.error_description == null || typeof value.error_description === "string") &&
    Array.isArray(value.capabilities) &&
    value.capabilities.every(
      (capability: unknown) =>
        capability === "mail" || capability === "calendar" || capability === "messenger",
    )
  );
}

function toMailAccount({
  uuid,
  provider,
  settings,
  disabled,
  status,
  error_description,
  capabilities,
}: WorkspaceMailAccountDto): WorkspaceMailAccountDto {
  return {
    uuid,
    provider,
    settings: { email: settings.email, label: settings.label },
    disabled,
    status,
    error_description,
    capabilities,
  };
}

export async function listMailAccounts(
  options: WorkspaceClientOptions,
  page?: WorkspacePaginationQuery,
): Promise<WorkspaceCollectionPage<WorkspaceMailAccountDto>> {
  const { data, headers } = await workspaceGetJsonResult(accountsPath, options, {
    ...paginationParams(page),
    provider: "imap_smtp",
  });
  const rows = decodeMailResponse(() =>
    parseStrictDtoList(data, isMailAccount, "mail accounts response"),
  );
  return { items: rows.map(toMailAccount), ...parsePaginationHeaders(headers) };
}

export async function createMailAccount(
  options: WorkspaceClientOptions,
  settings: MailAccountConnection,
): Promise<WorkspaceMailAccountDto> {
  const { data } = await workspaceWriteJsonResult("POST", accountsPath, options, {
    provider: "imap_smtp",
    settings,
  });
  return toMailAccount(
    decodeMailResponse(() => parseDto(data, isMailAccount, "mail account response")),
  );
}

export async function removeMailAccount(
  options: WorkspaceClientOptions,
  uuid: string,
  action: "delete" | "disable",
): Promise<void> {
  const path = accountsPath + encodeURIComponent(uuid);
  if (action === "delete") await workspaceWriteJsonResult("DELETE", path, options);
  else await workspaceWriteJsonResult("PUT", path, options, { disabled: true });
}

export async function listFolders(
  options: WorkspaceClientOptions,
  page?: WorkspacePaginationQuery,
): Promise<WorkspaceCollectionPage<WorkspaceMailFolderDto>> {
  const { data, headers } = await workspaceGetJsonResult(
    foldersPath,
    options,
    paginationParams(page),
  );
  const rows = decodeMailResponse(() =>
    parseStrictDtoList(data, isMailFolder, "mail folders response"),
  );
  const items = rows.map(
    ({ uuid, external_account_uuid, name, kind, unread_count, created_at }) => ({
      uuid,
      external_account_uuid,
      name,
      kind,
      unread_count,
      created_at,
    }),
  );
  return { items, ...parsePaginationHeaders(headers) };
}

export async function getFolder(
  options: WorkspaceClientOptions,
  uuid: string,
): Promise<WorkspaceMailFolderDto> {
  const { data } = await workspaceGetJsonResult(folderPath(uuid), options);
  return decodeMailResponse(() => parseDto(data, isMailFolder, "mail folder response"));
}

export async function createFolder(
  options: WorkspaceClientOptions,
  externalAccountUuid: string,
  name: string,
): Promise<void> {
  await workspaceWriteJsonResult("POST", foldersPath, options, {
    external_account_uuid: externalAccountUuid,
    name,
    kind: "custom",
  });
}

export async function renameFolder(
  options: WorkspaceClientOptions,
  uuid: string,
  name: string,
): Promise<void> {
  await workspaceWriteJsonResult("PUT", folderPath(uuid), options, { name });
}

export async function deleteFolder(options: WorkspaceClientOptions, uuid: string): Promise<void> {
  await workspaceWriteJsonResult("DELETE", folderPath(uuid), options);
}
