import { describe, expect, it, vi } from "vitest";
import {
  normalizeWorkspaceRestEvent,
  normalizeWorkspaceWebSocketFrame,
  parseWorkspaceWebSocketFrame,
} from "./messenger-realtime.api";
import { isWorkspaceRealtimeEvent, type WorkspaceMessengerRawEventDto } from "./messenger.types";
import { getEventsPage } from "./workspace-client";

const projectId = "9834bf43-8eb6-448b-a768-fa9c41d02e00";
const folder = {
  uuid: "10eb7ebd-5382-5990-8add-97b2b5bc7a8a",
  project_id: projectId,
  name: "Inbox",
  kind: "inbox",
  unread_count: 1,
};
const message = {
  uuid: "109d57de-f43d-56b7-af58-4d58cea95b6b",
  project_id: projectId,
  folder_uuid: folder.uuid,
  external_account_uuid: "6c37ba44-7e09-473b-89eb-ce83b020643d",
  created_at: "2026-12-02T05:09:59.656192Z",
  updated_at: "2026-12-02T05:09:59.656197Z",
  sent_at: "2026-12-02T04:02:13Z",
  from_address: "mail-fixture@workspace.test",
  to_addresses: ["mail-peer@workspace.test"],
  cc_addresses: [],
  bcc_addresses: [],
  reply_to_uuid: null,
  subject: "Synthetic fixture message",
  payload: { kind: "multipart", parts: [{ kind: "text", content: "Synthetic message\r\n" }] },
  attachment_urns: [],
  read: false,
  starred: false,
  draft: false,
  delivery_status: "received",
};
const draft = { ...message, draft: true, delivery_status: "draft", sent_at: null };

function mailEvent(
  resource: "folder" | "message" | "draft",
  action: "created" | "updated" | "deleted",
  snapshot: { uuid: string; folder_uuid?: string | null },
): WorkspaceMessengerRawEventDto {
  return {
    uuid: "fd2d74d6-1998-4c74-b000-e8e954cd8633",
    project_id: projectId,
    user_uuid: "8c71bb67-fa32-468c-94bf-11f47e6c08c0",
    created_at: "2026-12-02T05:09:59.657033Z",
    updated_at: "2026-12-02T05:09:59.657036Z",
    schema_version: 1,
    epoch_version: 107,
    object_type: `mail_${resource}`,
    action,
    payload: { kind: `mail.${resource}.${action}`, uuid: snapshot.uuid, snapshot },
  };
}

describe("Workspace Mail realtime journal", () => {
  it("normalizes the nine Mail changes identically from REST and WebSocket", async () => {
    const updated = { ...message, payload: { ...message.payload, inline_images: [null] } };
    const events = [
      mailEvent("folder", "created", folder),
      mailEvent("folder", "updated", folder),
      mailEvent("folder", "deleted", { uuid: folder.uuid }),
      mailEvent("message", "created", message),
      mailEvent("message", "updated", updated),
      mailEvent("message", "deleted", { uuid: message.uuid, folder_uuid: folder.uuid }),
      mailEvent("draft", "created", draft),
      mailEvent("draft", "updated", draft),
      mailEvent("draft", "deleted", { uuid: draft.uuid, folder_uuid: null }),
    ];
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json(events));
    const { items } = await getEventsPage({ accessToken: "token", fetchImpl, projectId });
    expect(items).toEqual(events);

    for (const event of items) {
      const expected = {
        type: "mail",
        kind: event.payload.kind,
        snapshot: "snapshot" in event.payload ? event.payload.snapshot : undefined,
        project_id: event.project_id,
        user_uuid: event.user_uuid,
        epoch_version: event.epoch_version,
      };
      expect(normalizeWorkspaceRestEvent(event)).toEqual(expected);
      expect(
        normalizeWorkspaceWebSocketFrame(parseWorkspaceWebSocketFrame(JSON.stringify(event))),
      ).toEqual(expected);
      expect(isWorkspaceRealtimeEvent(expected)).toBe(true);
    }
  });

  it("rejects incomplete or mismatched snapshots and envelope metadata", () => {
    const wrongProject = { ...message, project_id: folder.uuid };
    const wrongUuid = mailEvent("message", "updated", message);
    wrongUuid.payload.uuid = folder.uuid;
    const wrongAction = { ...mailEvent("message", "updated", message), action: "deleted" };
    const events = [
      mailEvent("message", "created", { uuid: message.uuid }),
      mailEvent("message", "updated", wrongProject),
      wrongUuid,
      wrongAction,
    ];

    for (const event of events) {
      expect(normalizeWorkspaceRestEvent(event)).toBeNull();
      expect(normalizeWorkspaceWebSocketFrame(parseWorkspaceWebSocketFrame(event))).toBeNull();
    }
  });
});
