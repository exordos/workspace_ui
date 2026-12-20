import { waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { connectCallLink } from "./call-link.model";

const media = vi.hoisted(() => ({
  connect: vi.fn(),
  close: vi.fn(),
  toggle: vi.fn(),
  disconnect: () => {},
}));
vi.mock("./workspace-call-room.lib", () => ({
  createWorkspaceCallRoom: (_: unknown, disconnect: () => void) => {
    media.disconnect = disconnect;
    return media;
  },
}));
const linkId = "04000000-0000-4000-8000-000000000004";
const meetId = "05000000-0000-4000-8000-000000000005";
const generation = "06000000-0000-4000-8000-000000000006";
const tag = '"' + generation + '"';
const guestToken = "wsg_" + "a".repeat(43);
function enter(waitForReply?: Promise<void>, token = guestToken) {
  const http = vi
    .fn<typeof fetch>()
    .mockImplementationOnce(async (_url, init) => {
      await waitForReply;
      init?.signal?.throwIfAborted();
      return Response.json(
        {
          rtc_url: "wss://rtc.example.invalid",
          access_token: "fixture",
          guest_token: token,
          identity: "guest:" + generation,
          can_end: false,
          meet_uuid: meetId,
        },
        { headers: { ETag: tag } },
      );
    })
    .mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", http);
  const done = vi.fn();
  const controller = connectCallLink(
    linkId,
    null,
    { name: "Alex", microphone: false, camera: false },
    vi.fn(),
    done,
  );
  return { done, controller, http };
}

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("Linked call lifetime", () => {
  it("releases a guest grant when the call closes after dispatch but before the reply", async () => {
    let reply!: () => void;
    const pending = new Promise<void>((resolve) => {
      reply = resolve;
    });
    const { controller, http } = enter(pending);
    await waitFor(() => expect(http).toHaveBeenCalledOnce());
    controller.close("left");
    reply();
    await waitFor(() => expect(http).toHaveBeenCalledTimes(2));
    expect(http.mock.calls[1]?.[0]).toBe(
      "/api/workspace/v1/public/calls/meets/" + meetId + "/actions/leave/invoke",
    );
    expect(new Headers(http.mock.calls[1]?.[1]?.headers).get("If-Match")).toBe(tag);
    expect(new Headers(http.mock.calls[1]?.[1]?.headers).get("Authorization")).toBe(
      "Bearer " + guestToken,
    );
    expect(media.connect).not.toHaveBeenCalled();
  });

  it("keeps a later guest tab independent of an existing guest in the same browser", async () => {
    const first = enter();
    await waitFor(() => expect(media.connect).toHaveBeenCalledTimes(1));
    const other = "wsg_" + "b".repeat(43);
    const second = enter(undefined, other);
    await waitFor(() => expect(media.connect).toHaveBeenCalledTimes(2));
    const device = (call: ReturnType<typeof enter>) => {
      const body = call.http.mock.calls[0]?.[1]?.body;
      if (typeof body !== "string") throw new Error("Missing guest join request");
      return (JSON.parse(body) as { device_uuid: string }).device_uuid;
    };
    expect(device(first)).toBeTruthy();
    expect(device(second)).not.toBe(device(first));
    first.controller.close();
    second.controller.close();
    await waitFor(() => expect(second.http).toHaveBeenCalledTimes(3));
    const tokens = second.http.mock.calls
      .slice(1)
      .map(([, init]) => new Headers(init?.headers).get("Authorization"));
    expect(tokens).toEqual(["Bearer " + guestToken, "Bearer " + other]);
  });

  it("does not post a redundant leave when the media server disconnects a guest", async () => {
    const { controller, http, done } = enter();
    await waitFor(() => expect(media.connect).toHaveBeenCalledTimes(1));
    media.disconnect();
    controller.close();
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(http).toHaveBeenCalledTimes(1);
    expect(done).toHaveBeenCalledWith("closed");
    expect(media.close).toHaveBeenCalledTimes(1);
  });
  it("sends a single conditional leave on local exit", async () => {
    const { controller, http } = enter();
    await waitFor(() => expect(media.connect).toHaveBeenCalledTimes(1));
    expect(http.mock.calls[0]?.[1]?.credentials).toBe("omit");
    expect(new Headers(http.mock.calls[0]?.[1]?.headers).has("Authorization")).toBe(false);
    expect(media.connect).toHaveBeenCalledWith(
      expect.anything(),
      "fixture",
      "guest:" + generation,
      false,
    );
    controller.close("left");
    controller.close();
    await waitFor(() => expect(http).toHaveBeenCalledTimes(2));
    expect(http).toHaveBeenLastCalledWith(
      "/api/workspace/v1/public/calls/meets/" + meetId + "/actions/leave/invoke",
      expect.objectContaining({ method: "POST", keepalive: true, credentials: "omit" }),
    );
    expect(new Headers(http.mock.calls[1]?.[1]?.headers).get("If-Match")).toBe(tag);
  });
});
