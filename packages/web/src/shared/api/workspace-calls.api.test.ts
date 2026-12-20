import { describe, expect, it, vi } from "vitest";
import { createMeet, listTopicMeets, getMeet, joinMeet, leaveMeet } from "./workspace-calls.api";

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
