import { isWorkspaceUuid } from "~/shared/lib/workspace-reference-urn.lib";
import type { WorkspaceMessengerRawEventDto } from "./messenger.types";

type InviteStatus = "ringing" | "accepted" | "declined" | "cancelled" | "missed";

interface WorkspaceCallInviteDto {
  uuid: string;
  project_id: string;
  meet_uuid: string;
  inviter_uuid: string;
  invitee_uuid: string;
  status: InviteStatus;
  ring_until: string;
  can_join: boolean;
  created_at: string;
  updated_at: string;
}

export interface WorkspaceCallInvite {
  readonly uuid: string;
  readonly projectId: string;
  readonly meetUuid: string;
  readonly inviterUuid: string;
  readonly inviteeUuid: string;
  readonly status: InviteStatus;
  readonly ringUntil: string;
  readonly canJoin: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

// Workspace timestamps without a zone are UTC. Preserve server precision for ordering.
function withTimeZone(value: string) {
  return /(?:Z|[+-]\d\d:\d\d)$/.test(value) ? value : value + "Z";
}

function isTimestamp(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(value) &&
    Number.isFinite(Date.parse(withTimeZone(value)))
  );
}

export function isWorkspaceCallInviteDto(value: unknown): value is WorkspaceCallInviteDto {
  const dto = value as Record<string, unknown> | null;
  return (
    isWorkspaceUuid(dto?.uuid) &&
    isWorkspaceUuid(dto.project_id) &&
    isWorkspaceUuid(dto.meet_uuid) &&
    isWorkspaceUuid(dto.inviter_uuid) &&
    isWorkspaceUuid(dto.invitee_uuid) &&
    (dto.status === "ringing" ||
      dto.status === "accepted" ||
      dto.status === "declined" ||
      dto.status === "cancelled" ||
      dto.status === "missed") &&
    typeof dto.can_join === "boolean" &&
    isTimestamp(dto.ring_until) &&
    isTimestamp(dto.created_at) &&
    isTimestamp(dto.updated_at)
  );
}

export function adaptWorkspaceCallInvite(dto: WorkspaceCallInviteDto): WorkspaceCallInvite {
  return {
    uuid: dto.uuid,
    projectId: dto.project_id,
    meetUuid: dto.meet_uuid,
    inviterUuid: dto.inviter_uuid,
    inviteeUuid: dto.invitee_uuid,
    status: dto.status,
    ringUntil: withTimeZone(dto.ring_until),
    canJoin: dto.can_join,
    createdAt: withTimeZone(dto.created_at),
    updatedAt: withTimeZone(dto.updated_at),
  };
}

export interface WorkspaceCallInviteRealtimeEvent {
  type: "call_invite";
  kind: "call_invite.created" | "call_invite.updated";
  project_id: string;
  user_uuid: string;
  epoch_version: number;
  invite: WorkspaceCallInviteDto;
}

export function isCallInviteChange(
  value: Record<string, unknown>,
): value is Record<string, unknown> & WorkspaceCallInviteRealtimeEvent {
  return (
    value.type === "call_invite" &&
    typeof value.epoch_version === "number" &&
    Number.isInteger(value.epoch_version) &&
    value.epoch_version >= 0 &&
    (value.kind === "call_invite.created" || value.kind === "call_invite.updated") &&
    isWorkspaceCallInviteDto(value.invite) &&
    value.project_id === value.invite.project_id &&
    (value.user_uuid === value.invite.inviter_uuid || value.user_uuid === value.invite.invitee_uuid)
  );
}

export function normalizeWorkspaceCallInviteEvent(
  event: WorkspaceMessengerRawEventDto,
): WorkspaceCallInviteRealtimeEvent | null {
  const { action, object_type, payload, project_id, user_uuid, epoch_version } = event;
  if (
    event.schema_version !== 1 ||
    object_type !== "call_invite" ||
    payload.kind !== "call_invite." + action
  ) {
    return null;
  }
  const { kind, ...invite } = payload;
  const change = { type: object_type, kind, project_id, user_uuid, epoch_version, invite };
  return isCallInviteChange(change) ? change : null;
}
