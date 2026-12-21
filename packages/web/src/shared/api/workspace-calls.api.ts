import { isWorkspaceUuid } from "~/shared/lib/workspace-reference-urn.lib";
import {
  adaptWorkspaceCallInvite,
  isWorkspaceCallInviteDto,
  type WorkspaceCallInvite,
} from "./call-invite.lib";
import { MessengerApiError } from "./messenger-client";
import { paginationParams, parsePaginationHeaders } from "./messenger-transport.internal";
import { workspaceGetJsonResult, workspaceWriteJsonResult } from "./workspace-client";
import type { WorkspaceClientOptions } from "./workspace-client";

export type { WorkspaceCallInvite } from "./call-invite.lib";

const MEETS = "/calls/meets/";
const INVITES = "/calls/invites/";

export interface WorkspaceMeet {
  readonly uuid: string;
  readonly topicUuid: string;
  readonly projectId: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

function parseMeet(
  value: unknown,
  options: WorkspaceClientOptions,
  expected: { topicUuid?: string; uuid?: string },
): WorkspaceMeet {
  const dto = value as Record<string, unknown> | null;
  if (
    !isWorkspaceUuid(dto?.uuid) ||
    !isWorkspaceUuid(dto.topic_uuid) ||
    !isWorkspaceUuid(dto.project_id) ||
    dto.project_id !== options.projectId ||
    (expected.uuid != null && expected.uuid !== dto.uuid) ||
    (expected.topicUuid != null && expected.topicUuid !== dto.topic_uuid) ||
    typeof dto.created_at !== "string" ||
    typeof dto.updated_at !== "string"
  ) {
    throw new TypeError("Invalid call response");
  }
  return {
    uuid: dto.uuid,
    topicUuid: dto.topic_uuid,
    projectId: dto.project_id,
    createdAt: dto.created_at,
    updatedAt: dto.updated_at,
  };
}

export async function listTopicMeets(options: WorkspaceClientOptions, topicUuid: string) {
  const { data } = await workspaceGetJsonResult(MEETS, options, { topic_uuid: topicUuid });
  if (!Array.isArray(data)) throw new TypeError("Invalid call list");
  const meets = data.map((item) => parseMeet(item, options, { topicUuid }));
  if (new Set(meets.map((item) => item.uuid)).size !== meets.length)
    throw new TypeError("Duplicate call");
  return meets;
}

export async function getMeet(options: WorkspaceClientOptions, uuid: string) {
  if (!isWorkspaceUuid(uuid)) throw new TypeError("Invalid call reference");
  try {
    const { data } = await workspaceGetJsonResult(MEETS + uuid, options);
    return parseMeet(data, options, { uuid });
  } catch (error) {
    if (error instanceof MessengerApiError && error.status === 404) return null;
    throw error;
  }
}

export async function createMeet(options: WorkspaceClientOptions, topicUuid: string, uuid: string) {
  const { data } = await workspaceWriteJsonResult("POST", MEETS, options, {
    uuid,
    topic_uuid: topicUuid,
  });
  return parseMeet(data, options, { uuid, topicUuid });
}

interface InviteFilter {
  meetUuid?: string;
  inviteeUuid?: string;
  status?: WorkspaceCallInvite["status"];
}

function parseInvite(
  value: unknown,
  options: WorkspaceClientOptions,
  expected: InviteFilter & { uuid?: string },
): WorkspaceCallInvite {
  if (
    !isWorkspaceCallInviteDto(value) ||
    value.project_id !== options.projectId ||
    (expected.uuid != null && expected.uuid !== value.uuid) ||
    (expected.meetUuid != null && expected.meetUuid !== value.meet_uuid) ||
    (expected.inviteeUuid != null && expected.inviteeUuid !== value.invitee_uuid) ||
    (expected.status != null && expected.status !== value.status)
  ) {
    throw new TypeError("Invalid call invitation");
  }
  return adaptWorkspaceCallInvite(value);
}

export async function listCallInvites(options: WorkspaceClientOptions, query: InviteFilter = {}) {
  const invites: WorkspaceCallInvite[] = [];
  const markers = new Set<string>();
  let pageMarker: string | undefined;
  do {
    const { data, headers } = await workspaceGetJsonResult(INVITES, options, {
      meet_uuid: query.meetUuid,
      invitee_uuid: query.inviteeUuid,
      status: query.status,
      ...paginationParams({ pageMarker, pageLimit: 100 }),
    });
    if (!Array.isArray(data)) throw new TypeError("Invalid call invitation list");
    for (const item of data) invites.push(parseInvite(item, options, query));
    pageMarker = parsePaginationHeaders(headers).nextPageMarker ?? undefined;
    if (pageMarker && markers.has(pageMarker)) throw new TypeError("Repeated invitation cursor");
    if (pageMarker) markers.add(pageMarker);
  } while (pageMarker);
  return invites;
}

export async function getCallInvite(options: WorkspaceClientOptions, uuid: string) {
  if (!isWorkspaceUuid(uuid)) throw new TypeError("Invalid call invitation reference");
  try {
    const { data } = await workspaceGetJsonResult(INVITES + uuid, options);
    return parseInvite(data, options, { uuid });
  } catch (error) {
    if (error instanceof MessengerApiError && error.status === 404) return null;
    throw error;
  }
}

export async function createCallInvite(
  options: WorkspaceClientOptions,
  request: Pick<WorkspaceCallInvite, "uuid" | "meetUuid" | "inviteeUuid">,
) {
  const { data } = await workspaceWriteJsonResult("POST", INVITES, options, {
    uuid: request.uuid,
    meet_uuid: request.meetUuid,
    invitee_uuid: request.inviteeUuid,
  });
  return parseInvite(data, options, request);
}

async function updateInvite(
  options: WorkspaceClientOptions,
  uuid: string,
  action: "decline" | "cancel",
) {
  if (!isWorkspaceUuid(uuid)) throw new TypeError("Invalid call invitation reference");
  await workspaceWriteJsonResult(
    "POST",
    INVITES + uuid + "/actions/" + action + "/invoke",
    options,
    {},
  );
}

export function declineCallInvite(options: WorkspaceClientOptions, uuid: string) {
  return updateInvite(options, uuid, "decline");
}

export function cancelCallInvite(options: WorkspaceClientOptions, uuid: string) {
  return updateInvite(options, uuid, "cancel");
}

export async function joinMeet(
  options: WorkspaceClientOptions,
  uuid: string,
  deviceUuid: string,
  inviteUuid?: string,
) {
  if (!isWorkspaceUuid(uuid) || (inviteUuid !== undefined && !isWorkspaceUuid(inviteUuid))) {
    throw new TypeError("Invalid call reference");
  }
  const { data, headers } = await workspaceWriteJsonResult(
    "POST",
    MEETS + uuid + "/actions/join/invoke",
    options,
    {
      device_uuid: deviceUuid,
      invite_uuid: inviteUuid,
    },
  );
  return parseGrant(data, headers);
}

function parseGrant(data: unknown, headers: Headers) {
  const result = data as Record<string, unknown> | null;
  if (
    typeof result?.rtc_url !== "string" ||
    typeof result.access_token !== "string" ||
    !result.access_token.trim()
  ) {
    throw new TypeError("Invalid call access");
  }
  const url = new URL(result.rtc_url);
  if (url.protocol !== "wss:" || url.username || url.password || url.search || url.hash) {
    throw new TypeError("Invalid call server");
  }
  const etag = headers.get("ETag");
  if (!etag || !/^"[\da-f-]{36}"$/i.test(etag) || !isWorkspaceUuid(etag.slice(1, -1))) {
    throw new TypeError("Invalid call grant");
  }
  return { url: result.rtc_url, token: result.access_token, etag };
}

export async function leaveMeet(
  options: WorkspaceClientOptions,
  uuid: string,
  deviceUuid: string,
  etag: string,
  source: "topic" | "link" = "topic",
) {
  // A delayed auth retry could disconnect a subsequent join on this device.
  const send = options.fetchImpl ?? fetch;
  let dispatched = false;
  await workspaceWriteJsonResult(
    "POST",
    (source === "link" ? "/public" : "") + MEETS + uuid + "/actions/leave/invoke",
    {
      ...options,
      getAccessToken: undefined,
      fetchImpl: (url, init) => {
        if (dispatched) throw new Error("Call leave already sent");
        dispatched = true;
        const headers = new Headers(init?.headers);
        headers.set("If-Match", etag);
        return send(url, { ...init, headers, keepalive: true });
      },
    },
    { device_uuid: deviceUuid },
  );
}

const LINKS = "/calls/links/";

export interface CallLink {
  uuid: string;
  allowGuests: boolean;
  createdAt: string;
}

function linkPath(id: string) {
  if (!isWorkspaceUuid(id)) throw new TypeError("Invalid call link");
  return LINKS + id;
}

function parseLink(value: unknown, options: WorkspaceClientOptions): CallLink {
  const link = value as Record<string, unknown> | null;
  if (
    !isWorkspaceUuid(link?.uuid) ||
    link.project_id !== options.projectId ||
    !isWorkspaceUuid(link.owner_user_uuid) ||
    typeof link.allow_guests !== "boolean" ||
    typeof link.created_at !== "string" ||
    !Number.isFinite(Date.parse(link.created_at))
  ) {
    throw new TypeError("Invalid call link");
  }
  return { uuid: link.uuid, allowGuests: link.allow_guests, createdAt: link.created_at };
}

export async function listCallLinks(options: WorkspaceClientOptions) {
  const items: CallLink[] = [];
  const seen = new Set<string>();
  let pageMarker: string | undefined;
  do {
    const { data, headers } = await workspaceGetJsonResult(
      LINKS,
      options,
      paginationParams({ pageMarker, pageLimit: 100 }),
    );
    if (!Array.isArray(data)) throw new TypeError("Invalid call links");
    for (const link of data) items.push(parseLink(link, options));
    pageMarker = parsePaginationHeaders(headers).nextPageMarker ?? undefined;
    if (pageMarker && seen.has(pageMarker)) throw new TypeError("Repeated link cursor");
    if (pageMarker) seen.add(pageMarker);
  } while (pageMarker);
  return items.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export async function createCallLink(options: WorkspaceClientOptions, allowGuests: boolean) {
  const { data } = await workspaceWriteJsonResult("POST", LINKS, options, {
    allow_guests: allowGuests,
  });
  return parseLink(data, options);
}

export async function revokeCallLink(options: WorkspaceClientOptions, id: string) {
  await workspaceWriteJsonResult("DELETE", linkPath(id), options);
}

export function anonymousCallOptions(
  signal?: AbortSignal,
  guestToken?: string,
): WorkspaceClientOptions {
  return {
    accessToken: guestToken ?? null,
    signal,
    fetchImpl: (url, init) =>
      fetch(url, {
        ...init,
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
      }),
  };
}

export async function previewCallLink(id: string, options: WorkspaceClientOptions) {
  const { data } = await workspaceGetJsonResult(
    "/public" + linkPath(id) + "/actions/preview/invoke",
    options,
  );
  const result = data as Record<string, unknown> | null;
  if (
    typeof result?.allow_guests !== "boolean" ||
    (result.project_id !== undefined && !isWorkspaceUuid(result.project_id))
  )
    throw new TypeError("Invalid link preview");
  return { allowGuests: result.allow_guests, projectId: result.project_id };
}

export async function joinCallLink(
  options: WorkspaceClientOptions,
  id: string,
  deviceUuid: string,
  entry: { order: number } | { name: string },
) {
  const guest = "name" in entry;
  const body = guest
    ? { device_uuid: deviceUuid, name: entry.name.trim() }
    : { device_uuid: deviceUuid, join_order: entry.order };
  const { data, headers } = await workspaceWriteJsonResult(
    "POST",
    "/public" + linkPath(id) + "/actions/join/invoke",
    options,
    body,
  );
  const grant = parseGrant(data, headers);
  const result = data as Record<string, unknown>;
  const guestToken = result?.guest_token;
  if (
    !isWorkspaceUuid(result.meet_uuid) ||
    typeof result.can_end !== "boolean" ||
    (guest && result.can_end) ||
    (guest
      ? typeof guestToken !== "string" || !/^wsg_[A-Za-z0-9_-]{43}$/.test(guestToken)
      : guestToken !== undefined) ||
    result.identity !== (guest ? "guest:" : "member:") + grant.etag.slice(1, -1)
  ) {
    throw new TypeError("Invalid link admission");
  }
  return {
    ...grant,
    guestToken: typeof guestToken === "string" ? guestToken : undefined,
    meetUuid: result.meet_uuid,
    identity: String(result.identity),
    canEnd: result.can_end,
  };
}

export async function endLinkedMeet(options: WorkspaceClientOptions, meetUuid: string) {
  if (!isWorkspaceUuid(meetUuid)) throw new TypeError("Invalid meeting");
  await workspaceWriteJsonResult("POST", MEETS + meetUuid + "/actions/end/invoke", options, {});
}
