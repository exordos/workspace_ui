import { describe, expect, it, vi } from "vitest";
import {
  createCallLink,
  listCallLinks,
  revokeCallLink,
  previewCallLink,
  joinCallLink,
  endLinkedMeet,
  createMeet,
  listTopicMeets,
  getMeet,
  joinMeet,
  leaveMeet,
} from "./workspace-calls.api";

const meet = {
  uuid: "01000000-0000-4000-8000-000000000001",
  topic_uuid: "03000000-0000-4000-8000-000000000003",
  project_id: "04000000-0000-4000-8000-000000000004",
  created_at: "2026-01-01T10:00:00Z",
  updated_at: "2026-01-01T10:00:00Z",
};
const device = "06000000-0000-4000-8000-000000000006";
const collection = "/api/workspace/v1/calls/meets/";

function client(body: unknown, status = 200) {
  return {
    projectId: meet.project_id,
    accessToken: "fixture",
    fetchImpl: vi.fn<typeof fetch>().mockResolvedValue(Response.json(body, { status })),
  };
}

describe("Calls HTTP contract", () => {
  it("uses the Workspace base and sends only the selected topic and requested UUID", async () => {
    const options = client(meet, 201);
    await expect(createMeet(options, meet.topic_uuid, meet.uuid)).resolves.toEqual({
      uuid: meet.uuid,
      topicUuid: meet.topic_uuid,
      projectId: meet.project_id,
      createdAt: meet.created_at,
      updatedAt: meet.updated_at,
    });
    expect(options.fetchImpl).toHaveBeenCalledWith(
      collection,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ uuid: meet.uuid, topic_uuid: meet.topic_uuid }),
        headers: expect.objectContaining({ Authorization: "Bearer fixture" }),
      }),
    );
  });

  it("handles empty or closed meets without disguising access failures", async () => {
    await expect(listTopicMeets(client([]), meet.topic_uuid)).resolves.toEqual([]);
    await expect(
      listTopicMeets(client([meet, { ...meet, uuid: device }]), meet.topic_uuid),
    ).resolves.toMatchObject([{ uuid: meet.uuid }, { uuid: device }]);
    await expect(getMeet(client({}, 404), meet.uuid)).resolves.toBeNull();
    await expect(getMeet(client({}, 403), meet.uuid)).rejects.toMatchObject({ status: 403 });
  });

  it("rejects cross-project, mismatched and ambiguous results", async () => {
    await expect(getMeet(client({ ...meet, project_id: device }), meet.uuid)).rejects.toThrow(
      TypeError,
    );
    await expect(getMeet(client({ ...meet, uuid: device }), meet.uuid)).rejects.toThrow(TypeError);
    await expect(listTopicMeets(client([meet]), device)).rejects.toThrow(TypeError);
    await expect(listTopicMeets(client([meet, meet]), meet.topic_uuid)).rejects.toThrow(TypeError);
    await expect(createMeet(client(meet), meet.topic_uuid, device)).rejects.toThrow(TypeError);
  });

  it.each([
    "ws://rtc.example.invalid",
    "wss://rtc.example.invalid/?token=test",
    "https://rtc.example.invalid",
  ])("rejects unsafe signaling URLs before handing access to the SDK (%s)", async (url) => {
    await expect(
      joinMeet(client({ rtc_url: url, access_token: "fixture" }), meet.uuid, device),
    ).rejects.toThrow(TypeError);
  });

  it("does not refresh or replay a delayed leave after an auth error", async () => {
    const options = { ...client({}, 401), getAccessToken: vi.fn() };
    await expect(leaveMeet(options, meet.uuid, device, `"${meet.uuid}"`)).rejects.toThrow();
    expect(options.getAccessToken).not.toHaveBeenCalled();
    expect(options.fetchImpl).toHaveBeenCalledExactlyOnceWith(
      collection + meet.uuid + "/actions/leave/invoke",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ device_uuid: device }),
        keepalive: true,
      }),
    );
  });
});

describe("Reusable call links", () => {
  const links = "/api/workspace/v1/calls/links/";
  const path = links + meet.uuid;
  const entryPath = "/api/workspace/v1/public/calls/links/" + meet.uuid;
  const link = { ...meet, owner_user_uuid: device, allow_guests: true };
  const guestToken = "wsg_" + "a".repeat(43);
  const admission = {
    meet_uuid: meet.uuid,
    rtc_url: "wss://rtc.example.invalid",
    access_token: "fixture",
    can_end: false,
    identity: "guest:" + meet.uuid,
  };
  const headers = { ETag: '"' + meet.uuid + '"' };
  it("creates an independent link with explicit guest policy and reads only this project", async () => {
    const options = client(link, 201);
    await expect(createCallLink(options, true)).resolves.toMatchObject({
      uuid: link.uuid,
      allowGuests: true,
    });
    expect(options.fetchImpl).toHaveBeenCalledWith(
      links,
      expect.objectContaining({ method: "POST", body: '{"allow_guests":true}' }),
    );
    await expect(listCallLinks(client([link]))).resolves.toMatchObject([{ uuid: link.uuid }]);
    await expect(listCallLinks(client([{ ...link, project_id: device }]))).rejects.toThrow(
      TypeError,
    );
    const remove = client({});
    await revokeCallLink(remove, link.uuid);
    expect(remove.fetchImpl).toHaveBeenCalledWith(
      path,
      expect.objectContaining({ method: "DELETE" }),
    );
  });
  it("only accepts a valid optional target in link preview", async () => {
    await expect(previewCallLink(link.uuid, client({ allow_guests: true }))).resolves.toEqual({
      allowGuests: true,
    });
    await expect(
      previewCallLink(link.uuid, client({ allow_guests: false, project_id: device })),
    ).resolves.toEqual({ allowGuests: false, projectId: device });
    await expect(
      previewCallLink(link.uuid, client({ allow_guests: true, project_id: "invalid" })),
    ).rejects.toThrow(TypeError);
  });
  it("sends a name only for guests and rejects a guest grant with owner privileges", async () => {
    const options = {
      accessToken: null,
      fetchImpl: vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          Response.json({ ...admission, guest_token: guestToken }, { headers }),
        )
        .mockResolvedValueOnce(
          Response.json({ ...admission, guest_token: guestToken, can_end: true }, { headers }),
        ),
    };
    await expect(
      joinCallLink(options, meet.uuid, device, { name: " Alex " }),
    ).resolves.toMatchObject({
      guestToken,
      canEnd: false,
      meetUuid: meet.uuid,
    });
    expect(options.fetchImpl).toHaveBeenCalledWith(
      entryPath + "/actions/join/invoke",
      expect.objectContaining({ body: JSON.stringify({ device_uuid: device, name: "Alex" }) }),
    );
    expect(new Headers(options.fetchImpl.mock.calls[0]?.[1]?.headers).has("authorization")).toBe(
      false,
    );
    await expect(joinCallLink(options, meet.uuid, device, { name: "Alex" })).rejects.toThrow(
      TypeError,
    );
  });
  it.each([undefined, "", "fixture", "wsg_invalid"])(
    "rejects a guest grant with invalid leave credentials (%s)",
    async (guest_token) => {
      const options = {
        accessToken: null,
        fetchImpl: vi
          .fn<typeof fetch>()
          .mockResolvedValueOnce(Response.json({ ...admission, guest_token }, { headers })),
      };
      await expect(joinCallLink(options, meet.uuid, device, { name: "Alex" })).rejects.toThrow(
        TypeError,
      );
    },
  );
  it("joins directly with a bearer and ends only the selected meeting", async () => {
    const options = client({});
    options.fetchImpl.mockResolvedValueOnce(
      Response.json(
        { ...admission, meet_uuid: device, can_end: true, identity: "member:" + meet.uuid },
        { headers },
      ),
    );
    const entry = await joinCallLink(options, meet.uuid, device, { order: 2 });
    expect(options.fetchImpl).toHaveBeenCalledWith(
      entryPath + "/actions/join/invoke",
      expect.objectContaining({
        body: JSON.stringify({ device_uuid: device, join_order: 2 }),
        headers: expect.objectContaining({ Authorization: "Bearer fixture" }),
      }),
    );
    await endLinkedMeet(options, entry.meetUuid);
    expect(options.fetchImpl).toHaveBeenLastCalledWith(
      collection + device + "/actions/end/invoke",
      expect.objectContaining({ body: "{}" }),
    );
  });
});
