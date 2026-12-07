import { isWorkspaceUuid } from "~/shared/lib/workspace-reference-urn.lib";
import {
  MessengerApiError,
  paginationParams,
  parseDto,
  parsePaginationHeaders,
  parseStrictDtoList,
} from "./messenger-transport.internal";
import {
  isWorkspaceRecordNotFound,
  workspaceGetJsonResult,
  workspaceWriteJsonResult,
} from "./workspace-client";
import type { MessengerJsonResult } from "./messenger-transport.internal";
import type { WorkspaceClientOptions, WorkspaceCollectionPage } from "./workspace-client";

const accountsPath = "/external_accounts/";

export interface WorkspaceCaldavAccountDto {
  uuid: string;
  provider: "caldav";
  settings: { url: string; username: string; label?: string };
  disabled: boolean;
  status: "new" | "syncing" | "active" | "error";
  capabilities: ("calendar" | "mail" | "messenger")[];
}

export interface CaldavAccountConnection {
  url: string;
  username: string;
  password: string;
}

interface CaldavAccountPageQuery {
  pageLimit?: number;
  pageMarker?: string;
}

export class WorkspaceCaldavResponseError extends TypeError {
  constructor() {
    super("Invalid Workspace CalDAV response");
    this.name = "WorkspaceCaldavResponseError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

function isCaldavAccount(value: unknown): value is WorkspaceCaldavAccountDto {
  return (
    isRecord(value) &&
    isWorkspaceUuid(value.uuid) &&
    value.provider === "caldav" &&
    isRecord(value.settings) &&
    typeof value.settings.url === "string" &&
    typeof value.settings.username === "string" &&
    value.settings.username.length > 0 &&
    (value.settings.label === undefined || typeof value.settings.label === "string") &&
    typeof value.disabled === "boolean" &&
    (value.status === "new" ||
      value.status === "syncing" ||
      value.status === "active" ||
      value.status === "error") &&
    Array.isArray(value.capabilities) &&
    value.capabilities.every(
      (capability: unknown) =>
        capability === "calendar" || capability === "mail" || capability === "messenger",
    )
  );
}

function publicEndpoint(value: string): string {
  const endpoint = new URL(value);
  if (endpoint.protocol !== "https:" || !endpoint.hostname)
    throw new WorkspaceCaldavResponseError();
  endpoint.username = "";
  endpoint.password = "";
  endpoint.search = "";
  endpoint.hash = "";
  return endpoint.href;
}

function toCaldavAccount({
  uuid,
  provider,
  settings,
  disabled,
  status,
  capabilities,
}: WorkspaceCaldavAccountDto): WorkspaceCaldavAccountDto {
  return {
    uuid,
    provider,
    settings: {
      url: publicEndpoint(settings.url),
      username: settings.username,
      label: settings.label,
    },
    disabled,
    status,
    capabilities,
  };
}

function accountPath(uuid: string): string {
  if (!isWorkspaceUuid(uuid)) throw new TypeError("Invalid CalDAV account UUID");
  return accountsPath + encodeURIComponent(uuid);
}

function readAccount(data: unknown, uuid: string): WorkspaceCaldavAccountDto {
  const account = parseDto(data, isCaldavAccount, "CalDAV account response");
  if (account.uuid.toLowerCase() !== uuid.toLowerCase()) {
    throw new WorkspaceCaldavResponseError();
  }
  return toCaldavAccount(account);
}

async function decode<T, Result extends MessengerJsonResult | null>(
  request: Promise<Result>,
  read: (result: Result) => T,
): Promise<T> {
  const response = await request.catch((error: unknown) => {
    // Error bodies and malformed JSON can echo write-only settings from the request.
    if (error instanceof MessengerApiError) {
      throw new MessengerApiError("Workspace CalDAV request failed", error.status, null);
    }
    if (error instanceof SyntaxError) throw new WorkspaceCaldavResponseError();
    throw error;
  });
  try {
    return read(response);
  } catch (error) {
    if (error instanceof TypeError) throw new WorkspaceCaldavResponseError();
    throw error;
  }
}

export async function listCaldavAccounts(
  options: WorkspaceClientOptions,
  page?: CaldavAccountPageQuery,
): Promise<WorkspaceCollectionPage<WorkspaceCaldavAccountDto>> {
  return decode(
    workspaceGetJsonResult(accountsPath, options, {
      ...paginationParams(page),
      provider: "caldav",
    }),
    ({ data, headers }) => ({
      items: parseStrictDtoList(data, isCaldavAccount, "CalDAV accounts response").map(
        toCaldavAccount,
      ),
      ...parsePaginationHeaders(headers),
    }),
  );
}

export async function createCaldavAccount(
  options: WorkspaceClientOptions,
  uuid: string,
  { url, username, password }: CaldavAccountConnection,
): Promise<WorkspaceCaldavAccountDto> {
  if (!isWorkspaceUuid(uuid)) throw new TypeError("Invalid CalDAV account UUID");
  return decode(
    workspaceWriteJsonResult("POST", accountsPath, options, {
      uuid,
      provider: "caldav",
      settings: { url, username, password },
    }),
    ({ data }) => readAccount(data, uuid),
  );
}

export async function getCaldavAccount(
  options: WorkspaceClientOptions,
  uuid: string,
): Promise<WorkspaceCaldavAccountDto | null> {
  const response = workspaceGetJsonResult(accountPath(uuid), options).catch((error: unknown) => {
    if (isWorkspaceRecordNotFound(error)) return null;
    throw error;
  });
  return decode(response, (result) => (result == null ? null : readAccount(result.data, uuid)));
}

function setCaldavAccountState(
  options: WorkspaceClientOptions,
  uuid: string,
  body: { disabled: true } | { disabled: false; settings: { password: string } },
): Promise<WorkspaceCaldavAccountDto> {
  return decode(workspaceWriteJsonResult("PUT", accountPath(uuid), options, body), ({ data }) => {
    const account = readAccount(data, uuid);
    if (account.disabled !== body.disabled) throw new WorkspaceCaldavResponseError();
    return account;
  });
}

export async function disableCaldavAccount(
  options: WorkspaceClientOptions,
  uuid: string,
): Promise<WorkspaceCaldavAccountDto> {
  return setCaldavAccountState(options, uuid, { disabled: true });
}

export async function reconnectCaldavAccount(
  options: WorkspaceClientOptions,
  uuid: string,
  password: string,
): Promise<WorkspaceCaldavAccountDto> {
  return setCaldavAccountState(options, uuid, { disabled: false, settings: { password } });
}
