import { describe, expect, it, vi } from "vitest";
import {
  normalizeWorkspaceRestEvent,
  normalizeWorkspaceWebSocketFrame,
  parseWorkspaceWebSocketFrame,
} from "./messenger-realtime.api";
import { isWorkspaceRealtimeEvent } from "./messenger.types";
import {
  cancelCallInvite,
  createCallInvite,
  declineCallInvite,
  getCallInvite,
  joinMeet,
  listCallInvites,
} from "./workspace-calls.api";
import { getEventsPage } from "./workspace-client";

const collection = "/api/workspace/v1/calls/invites/";
const device = "06000000-0000-4000-8000-000000000006";
const dto = {
  uuid: "01000000-0000-4000-8000-000000000001",
  meet_uuid: "02000000-0000-4000-8000-000000000002",
  inviter_uuid: "03000000-0000-4000-8000-000000000003",
  project_id: "04000000-0000-4000-8000-000000000004",
  invitee_uuid: "05000000-0000-4000-8000-000000000005",
  status: "ringing",
  ring_until: "2026-01-01T10:00:30.123456",
  can_join: true,
  created_at: "2026-01-01T10:00:00Z",
  updated_at: "2026-01-01T10:00:00Z",
};
const request = { uuid: dto.uuid, meetUuid: dto.meet_uuid, inviteeUuid: dto.invitee_uuid };
const invite = {
  ...request,
  inviterUuid: dto.inviter_uuid,
  projectId: dto.project_id,
  status: dto.status,
  ringUntil: dto.ring_until + "Z",
  canJoin: true,
  createdAt: dto.created_at,
  updatedAt: dto.updated_at,
};

function client(response: Response) {
  return {
    projectId: dto.project_id,
    accessToken: "fixture",
    fetchImpl: vi.fn<typeof fetch>().mockResolvedValue(response),
  };
}

describe("Call invitations", () => {
  it("creates and reads a scoped invitation without chat or room details", async () => {
    const options = client(Response.json({ ...dto, extra: "ignore" }, { status: 201 }));
    await expect(createCallInvite(options, request)).resolves.toEqual(invite);
    expect(options.fetchImpl).toHaveBeenCalledExactlyOnceWith(
      collection,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          uuid: dto.uuid,
          meet_uuid: dto.meet_uuid,
          invitee_uuid: dto.invitee_uuid,
        }),
      }),
    );
    const read = client(Response.json(dto));
    await expect(getCallInvite(read, dto.uuid)).resolves.toEqual(invite);
    expect(read.fetchImpl).toHaveBeenCalledExactlyOnceWith(
      collection + dto.uuid,
      expect.objectContaining({ method: "GET" }),
    );
    await expect(
      getCallInvite(client(new Response(null, { status: 404 })), dto.uuid),
    ).resolves.toBeNull();
    await expect(
      getCallInvite(client(new Response(null, { status: 403 })), dto.uuid),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("preserves filters through server pagination and rejects looping cursors", async () => {
    const page = () => Response.json([dto], { headers: { "X-Pagination-Marker": "second+page" } });
    const options = client(Response.json([{ ...dto, uuid: device }]));
    options.fetchImpl.mockResolvedValueOnce(page());
    const query = {
      meetUuid: dto.meet_uuid,
      inviteeUuid: dto.invitee_uuid,
      status: "ringing",
    } as const;
    await expect(listCallInvites(options, query)).resolves.toEqual([
      invite,
      { ...invite, uuid: device },
    ]);
    const filter =
      collection +
      "?meet_uuid=" +
      dto.meet_uuid +
      "&invitee_uuid=" +
      dto.invitee_uuid +
      "&status=ringing&page_limit=100";
    expect(options.fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      filter,
      filter + "&page_marker=second%2Bpage",
    ]);
    const loop = client(page());
    loop.fetchImpl.mockResolvedValueOnce(page());
    await expect(listCallInvites(loop)).rejects.toThrow("Repeated invitation cursor");
  });

  it("rejects foreign, mismatched and malformed results", async () => {
    for (const patch of [
      { uuid: device },
      { project_id: device },
      { meet_uuid: device },
      { invitee_uuid: device },
      { can_join: 1 },
      { ring_until: "invalid" },
      { status: "other" },
    ]) {
      await expect(
        createCallInvite(client(Response.json({ ...dto, ...patch })), request),
      ).rejects.toThrow(TypeError);
    }
    await expect(
      listCallInvites(client(Response.json([dto])), { status: "declined" }),
    ).rejects.toThrow(TypeError);
  });

  it.each([
    ["cancel", cancelCallInvite],
    ["decline", declineCallInvite],
  ] as const)("posts an empty body to %s and accepts 204", async (action, send) => {
    const options = client(new Response(null, { status: 204 }));
    await expect(send(options, dto.uuid)).resolves.toBeUndefined();
    expect(options.fetchImpl).toHaveBeenCalledExactlyOnceWith(
      collection + dto.uuid + "/actions/" + action + "/invoke",
      expect.objectContaining({ method: "POST", body: "{}" }),
    );
  });

  it.each([undefined, dto.uuid])(
    "joins directly and keeps the device grant with invite %s",
    async (inviteUuid) => {
      const etag = '"' + device + '"';
      const options = client(
        Response.json(
          { rtc_url: "wss://rtc.example.invalid", access_token: "fixture" },
          { headers: { ETag: etag } },
        ),
      );
      await expect(joinMeet(options, dto.meet_uuid, device, inviteUuid)).resolves.toMatchObject({
        etag,
      });
      expect(options.fetchImpl).toHaveBeenCalledExactlyOnceWith(
        "/api/workspace/v1/calls/meets/" + dto.meet_uuid + "/actions/join/invoke",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify(
            inviteUuid ? { device_uuid: device, invite_uuid: inviteUuid } : { device_uuid: device },
          ),
        }),
      );
    },
  );
});

const event = {
  uuid: device,
  project_id: dto.project_id,
  user_uuid: dto.invitee_uuid,
  created_at: dto.created_at,
  updated_at: dto.updated_at,
  schema_version: 1,
  epoch_version: 10,
  object_type: "call_invite",
  action: "created",
  payload: { ...dto, kind: "call_invite.created" },
};

describe("Invitation journal", () => {
  it("normalizes the same incoming and outgoing events over REST and WebSocket", async () => {
    const update = {
      ...event,
      epoch_version: 11,
      user_uuid: dto.inviter_uuid,
      action: "updated",
      payload: { ...dto, status: "accepted", kind: "call_invite.updated" },
    };
    const { items } = await getEventsPage(client(Response.json([event, update])));
    expect(items).toHaveLength(2);
    for (const entry of items) {
      const change = normalizeWorkspaceRestEvent(entry);
      expect(change).toEqual(
        normalizeWorkspaceWebSocketFrame(parseWorkspaceWebSocketFrame(JSON.stringify(entry))),
      );
      expect(isWorkspaceRealtimeEvent(change)).toBe(true);
      expect(change).toMatchObject({
        type: "call_invite",
        kind: entry.payload.kind,
        user_uuid: entry.user_uuid,
        epoch_version: entry.epoch_version,
        invite: { uuid: dto.uuid, status: entry.action === "created" ? "ringing" : "accepted" },
      });
    }
  });

  it("skips invalid or mismatched changes while keeping later epochs readable", async () => {
    const invalid = [
      { schema_version: 2 },
      { user_uuid: device },
      { project_id: device },
      { action: "updated" },
      { object_type: "message" },
      { payload: { ...event.payload, status: "unknown" } },
    ].map((patch) => ({ ...event, ...patch }));
    const { items } = await getEventsPage(client(Response.json([...invalid, event])));
    expect(items.map(normalizeWorkspaceRestEvent)).toEqual([
      ...invalid.map(() => null),
      expect.objectContaining({ type: "call_invite" }),
    ]);
    for (const entry of invalid)
      expect(normalizeWorkspaceWebSocketFrame(parseWorkspaceWebSocketFrame(entry))).toBeNull();
  });
});
