import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CalendarSidebar } from "~/applications/calendar/features/navigation";
import { MailSidebar } from "~/applications/mail/features/mailbox/mail-sidebar.ui";
import { applyWorkspaceCallInvite } from "~/applications/messenger/model/calls/workspace-call-invites.model";
import {
  cancelPendingWorkspaceCall,
  closeWorkspaceCall,
  openWorkspaceCall,
  useWorkspaceCall,
} from "~/applications/messenger/model/calls/workspace-call.model";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { t } from "~/i18n/i18n";
import { getLogHistory } from "~/shared/lib/logger";
import { ToastHost } from "~/shared/ui/toast/toast-host.ui";
import { createSession, resetWorkspaceSessionScope } from "~/test/workspace-session.fixture";
import { WorkspaceCallInvitesHost } from "./workspace-call-incoming.ui";
import { WorkspaceCallHost, WorkspaceCallSidebar } from "./workspace-call.ui";

const meet = {
  uuid: "01000000-0000-4000-8000-000000000001",
  topic_uuid: "03000000-0000-4000-8000-000000000003",
  project_id: "04000000-0000-4000-8000-000000000004",
  created_at: "2026-01-01T10:00:00Z",
  updated_at: "2026-01-01T10:00:00Z",
};
const access = { rtc_url: "wss://rtc.example.invalid", access_token: "synthetic-access" };
const session = createSession("a", {
  projectId: meet.project_id,
  userUuid: "05000000-0000-4000-8000-000000000005",
});
const collection = "/api/workspace/v1/calls/meets/";
const byUuid = collection + meet.uuid;
const join = byUuid + "/actions/join/invoke";
const leave = byUuid + "/actions/leave/invoke";
const second = {
  ...meet,
  uuid: "02000000-0000-4000-8000-000000000002",
  topic_uuid: "06000000-0000-4000-8000-000000000006",
};
const secondJoin = collection + second.uuid + "/actions/join/invoke";
const secondLeave = collection + second.uuid + "/actions/leave/invoke";
const http = vi.fn<typeof fetch>();
const rtc = vi.hoisted(() => ({
  identity: "",
  callbacks: new Map<string, (publication?: { trackSid: string }) => void>(),
  connect: vi.fn(),
  dispose: vi.fn(),
  audio: vi.fn(),
  video: vi.fn(),
  display: vi.fn(),
  permissions: { canPublish: true, canPublishSources: ["microphone", "camera", "screen_share"] },
  resume: vi.fn(),
  publish: vi.fn(),
  unpublish: vi.fn(),
  remote: new Map<string, unknown>(),
  participantsForRoom: vi.fn<() => Map<string, unknown>>(),
  playback: true,
}));

vi.mock("livekit-client", () => ({
  LogLevel: { silent: 5 },
  setLogLevel: vi.fn(),
  RoomEvent: new Proxy({}, { get: (_, property) => String(property) }),
  Track: {
    Source: { Microphone: "microphone", Camera: "camera", ScreenShare: "screen_share" },
    sourceToProto: (source: string) => source,
  },
  createLocalAudioTrack: rtc.audio,
  createLocalVideoTrack: rtc.video,
  createLocalScreenTracks: rtc.display,
  LocalAudioTrack: class {
    mediaStreamTrack: MediaStreamTrack;
    constructor(track: MediaStreamTrack) {
      this.mediaStreamTrack = track;
    }
    stop() {
      this.mediaStreamTrack.stop();
    }
  },
  LocalVideoTrack: class {
    attach = vi.fn();
    detach = vi.fn();
    mediaStreamTrack: MediaStreamTrack;
    constructor(track: MediaStreamTrack) {
      this.mediaStreamTrack = track;
    }
    stop() {
      this.mediaStreamTrack.stop();
    }
  },
  Room: class {
    camera?: { source?: string };
    display?: { source?: string };
    localParticipant = {
      identity: rtc.identity,
      permissions: rtc.permissions,
      isCameraEnabled: false,
      isMicrophoneEnabled: false,
      getTrackPublication: (source: string) => {
        if (source === "screen_share" && this.display) return { track: this.display };
        if (source === "camera" && this.camera) return { track: this.camera };
      },
      publishTrack: (track: { source?: string }) => {
        if (track.source === "screen_share") this.display = track;
        else if (track.source === "camera") {
          this.localParticipant.isCameraEnabled = true;
          this.camera = track;
        } else this.localParticipant.isMicrophoneEnabled = true;
        return rtc.publish(track);
      },
      unpublishTrack: (track: { source?: string }) => {
        if (track.source === "screen_share") this.display = undefined;
        else if (track.source === "camera") {
          this.localParticipant.isCameraEnabled = false;
          this.camera = undefined;
        } else this.localParticipant.isMicrophoneEnabled = false;
        return rtc.unpublish(track);
      },
    };
    remoteParticipants = rtc.participantsForRoom();
    get canPlaybackAudio() {
      return rtc.playback;
    }
    connect = rtc.connect;
    dispose = rtc.dispose;
    startAudio = rtc.resume;
    on(event: string, handler: () => void) {
      rtc.callbacks.set(event, handler);
      return this;
    }
  },
}));

function renderCall(fromCard = true) {
  const view = render(<WorkspaceCallHost />);
  act(() => {
    openWorkspaceCall(session, {
      topicUuid: meet.topic_uuid,
      title: "Team",
      meetUuid: fromCard ? meet.uuid : undefined,
    });
  });
  return view;
}

function click(label: string) {
  fireEvent.click(screen.getByRole("button", { name: t(label) }));
}

function jsonBody(init: RequestInit | undefined) {
  if (typeof init?.body !== "string") throw new Error("Missing JSON body");
  return JSON.parse(init.body) as Record<string, string>;
}

function successfulJoin(url: RequestInfo | URL, init?: RequestInit) {
  if (url === join || url === secondJoin) {
    rtc.identity = [session.userUuid, jsonBody(init).device_uuid, crypto.randomUUID()].join(":");
    return Response.json(access, { headers: { ETag: `"${rtc.identity.split(":")[2]}"` } });
  }
  if (url === leave || url === secondLeave) return new Response(null, { status: 204 });
  if (url === byUuid) return Response.json(meet);
  if (url === collection + second.uuid) return Response.json(second);
  throw new Error("Unexpected request");
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  useWorkspaceAuthStore.setState({
    sessions: [session],
    currentAccountId: session.accountId,
    runtimeGeneration: 1,
  });
  rtc.playback = true;
  rtc.callbacks.clear();
  rtc.remote.clear();
  rtc.participantsForRoom.mockReturnValue(rtc.remote);
  rtc.dispose.mockResolvedValue(undefined);
  rtc.resume.mockResolvedValue(undefined);
  rtc.audio.mockResolvedValue({
    stop: vi.fn(),
    mediaStreamTrack: { clone: () => ({ stop: vi.fn() }) },
  });
  rtc.video.mockResolvedValue({ stop: vi.fn() });
  http.mockImplementation((url, init) => Promise.resolve(successfulJoin(url, init)));
  vi.stubGlobal("fetch", http);
});

afterEach(async () => {
  cleanup();
  closeWorkspaceCall();
  await Promise.resolve();
  resetWorkspaceSessionScope();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

describe("native topic calls", () => {
  const incoming = {
    uuid: "07000000-0000-4000-8000-000000000007",
    meetUuid: second.uuid,
    projectId: session.projectId,
    inviterUuid: "08000000-0000-4000-8000-000000000008",
    inviteeUuid: session.userUuid,
    status: "ringing",
    canJoin: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  } as const;

  it.each(["missed", "accepted"] as const)(
    "rejoins a %s invitation from the sidebar without opening a topic",
    async (status) => {
      const item = { ...incoming, status, ringUntil: new Date(Date.now() - 1000).toISOString() };
      http.mockImplementation((url, init) => {
        if (typeof url === "string" && url.startsWith("/api/workspace/v1/calls/invites/"))
          return Promise.resolve(Response.json([]));
        if (url === collection + second.uuid)
          return Promise.resolve(new Response(null, { status: 404 }));
        return Promise.resolve(successfulJoin(url, init));
      });
      applyWorkspaceCallInvite(session, item);
      render(
        <>
          <WorkspaceCallSidebar />
          <WorkspaceCallHost />
        </>,
      );
      const history = screen.getByRole("button", { name: t("workspaceCall.history") });
      expect(history.nextElementSibling).toBe(
        screen.getByRole("button", { name: t("workspaceCall.links") }),
      );
      click("workspaceCall.history");
      click(status === "missed" ? "workspaceCall.join" : "workspaceCall.rejoin");
      await waitFor(() => expect(rtc.connect).toHaveBeenCalledOnce());
      const init = http.mock.calls.find(([url]) => url === secondJoin)?.[1];
      expect(jsonBody(init).invite_uuid).toBe(item.uuid);
      expect(useWorkspaceCall.getState().call?.topicUuid).toBeNull();
      expect(screen.queryByRole("button", { name: t("workspaceCall.invitePeople") })).toBeNull();
    },
  );

  it("admits a guest by invitation without a topic, even if another device accepts while joining", async () => {
    const invitation = { ...incoming, ringUntil: new Date(Date.now() + 30000).toISOString() };
    const grant = Promise.withResolvers<Response>();
    const permission = collection + second.uuid;
    http.mockImplementation(async (url, init) => {
      if (typeof url === "string" && url.startsWith("/api/workspace/v1/calls/invites/"))
        return Response.json([]);
      if (url === permission) return new Response(null, { status: 404 });
      if (url === secondJoin) return grant.promise;
      return successfulJoin(url, init);
    });
    render(
      <>
        <WorkspaceCallInvitesHost />
        <WorkspaceCallHost />
      </>,
    );
    act(() => applyWorkspaceCallInvite(session, invitation));
    click("call.accept");
    await waitFor(() => expect(http.mock.calls.some(([url]) => url === secondJoin)).toBe(true));
    expect(http.mock.calls.some(([url]) => url === permission || url === collection)).toBe(false);
    const init = http.mock.calls.find(([url]) => url === secondJoin)?.[1];
    expect(jsonBody(init)).toEqual({
      device_uuid: expect.any(String),
      invite_uuid: invitation.uuid,
    });
    act(() => applyWorkspaceCallInvite(session, { ...invitation, status: "accepted" }));
    // Chat navigation may unmount an unrelated conversation while joining a guest call.
    act(cancelPendingWorkspaceCall);
    expect(useWorkspaceCall.getState().call?.inviteUuid).toBe(invitation.uuid);
    grant.resolve(successfulJoin(secondJoin, init));
    await waitFor(() => expect(rtc.publish).toHaveBeenCalledOnce());
    await waitFor(() => expect(http.mock.calls.some(([url]) => url === permission)).toBe(true));
    expect(useWorkspaceCall.getState().call).toMatchObject({
      meetUuid: second.uuid,
      topicUuid: null,
      canInvite: false,
    });
    expect(screen.queryByRole("button", { name: t("workspaceCall.invitePeople") })).toBeNull();
    expect(screen.queryByText(t("call.incomingCall"))).toBeNull();
    expect(rtc.dispose).not.toHaveBeenCalled();
  });

  it("accepts a new invitation to the same meeting after the previous join failed", async () => {
    const first = { ...incoming, ringUntil: new Date(Date.now() + 30000).toISOString() };
    const next = {
      ...first,
      uuid: crypto.randomUUID(),
      createdAt: new Date(Date.now() + 1).toISOString(),
    };
    const attempts: (string | undefined)[] = [];
    http.mockImplementation((url, init) => {
      if (url === secondJoin) {
        attempts.push(jsonBody(init).invite_uuid);
        if (attempts.length === 1) return Promise.resolve(new Response(null, { status: 503 }));
      }
      if (url === collection + second.uuid)
        return Promise.resolve(new Response(null, { status: 404 }));
      return Promise.resolve(successfulJoin(url, init));
    });
    renderCall();
    await waitFor(() => expect(rtc.publish).toHaveBeenCalledOnce());
    act(() => applyWorkspaceCallInvite(session, first));
    click("call.accept");
    await screen.findByText(t("workspaceCall.unavailable"));
    act(() => {
      applyWorkspaceCallInvite(session, { ...first, status: "cancelled", canJoin: false });
      applyWorkspaceCallInvite(session, next);
    });
    click("call.accept");
    await waitFor(() => expect(attempts).toEqual([first.uuid, next.uuid]));
    await waitFor(() => expect(rtc.connect).toHaveBeenCalledTimes(2));
    expect(useWorkspaceCall.getState().call?.inviteUuid).toBe(next.uuid);
    expect(useWorkspaceCall.getState().background[0]?.meetUuid).toBe(meet.uuid);
    expect(rtc.audio).toHaveBeenCalledOnce();
    expect(rtc.dispose).not.toHaveBeenCalled();
    expect(screen.queryByText(t("workspaceCall.unavailable"))).toBeNull();
  });

  it("recovers invite controls after a transient visibility failure without joining twice", async () => {
    let checks = 0;
    http.mockImplementation((url, init) => {
      if (url === collection + second.uuid && ++checks === 1)
        return Promise.resolve(new Response(null, { status: 503 }));
      return Promise.resolve(successfulJoin(url, init));
    });
    render(<WorkspaceCallHost />);
    act(() => {
      openWorkspaceCall(session, {
        topicUuid: null,
        meetUuid: second.uuid,
        inviteUuid: incoming.uuid,
      });
    });
    await waitFor(() => expect(checks).toBe(1));
    expect(screen.queryByRole("button", { name: t("workspaceCall.invitePeople") })).toBeNull();
    expect(
      await screen.findByRole(
        "button",
        { name: t("workspaceCall.invitePeople") },
        { timeout: 3000 },
      ),
    ).toBeVisible();
    expect(http.mock.calls.filter(([url]) => url === secondJoin)).toHaveLength(1);
    expect(rtc.dispose).not.toHaveBeenCalled();
  });

  it("keeps the first call live and its microphone private when answering a second call", async () => {
    renderCall();
    await waitFor(() => expect(rtc.publish).toHaveBeenCalledOnce());
    act(() =>
      applyWorkspaceCallInvite(session, {
        ...incoming,
        ringUntil: new Date(Date.now() + 30000).toISOString(),
      }),
    );
    expect(screen.getByText(t("call.incomingCall"))).toBeVisible();
    click("call.accept");
    await waitFor(() => expect(useWorkspaceCall.getState().call?.canInvite).toBe(true));
    expect(useWorkspaceCall.getState().call?.meetUuid).toBe(second.uuid);
    expect(useWorkspaceCall.getState().background[0]?.meetUuid).toBe(meet.uuid);
    expect(screen.getByRole("button", { name: t("workspaceCall.invitePeople") })).toBeVisible();
    expect(rtc.audio).toHaveBeenCalledOnce();
    expect(rtc.publish).toHaveBeenCalledOnce();
    expect(rtc.dispose).not.toHaveBeenCalled();
  });

  describe("screen sharing", () => {
    function displayTrack() {
      return {
        source: "screen_share",
        sid: "display",
        attach: vi.fn(),
        detach: vi.fn(),
        stop: vi.fn(),
        mediaStreamTrack: Object.assign(new EventTarget(), { readyState: "live", clone: vi.fn() }),
      };
    }

    beforeEach(() => {
      rtc.permissions.canPublishSources = ["microphone", "camera", "screen_share"];
      vi.stubGlobal("navigator", { mediaDevices: { getDisplayMedia: vi.fn() } });
    });

    it("hides the screen button until the room grants screen video", async () => {
      rtc.permissions.canPublishSources = ["microphone", "camera"];
      renderCall();
      await waitFor(() => expect(rtc.publish).toHaveBeenCalledOnce());
      expect(screen.queryByRole("button", { name: t("workspaceCall.shareScreen") })).toBeNull();
      rtc.permissions.canPublishSources.push("screen_share");
      act(() => rtc.callbacks.get("ParticipantPermissionsChanged")?.());
      expect(screen.getByRole("button", { name: t("workspaceCall.shareScreen") })).toBeEnabled();
    });

    it("publishes only the chosen screen video alongside the camera and stops it from the sidebar", async () => {
      const display = displayTrack();
      const camera = { ...displayTrack(), source: "camera", sid: "camera" };
      const mic = { stop: vi.fn() };
      rtc.audio.mockResolvedValueOnce(mic);
      rtc.video.mockResolvedValueOnce(camera);
      rtc.display.mockResolvedValueOnce([display]);
      renderCall();
      await waitFor(() => expect(rtc.publish).toHaveBeenCalledWith(mic));
      expect(rtc.display).not.toHaveBeenCalled();
      click("workspaceCall.enableCamera");
      await waitFor(() => expect(camera.attach).toHaveBeenCalledOnce());
      click("workspaceCall.shareScreen");
      expect(rtc.display).toHaveBeenCalledWith(expect.objectContaining({ audio: false }));
      await waitFor(() => expect(display.attach).toHaveBeenCalledOnce());
      expect(rtc.publish).toHaveBeenCalledWith(display);
      expect(document.querySelectorAll("video")).toHaveLength(2);
      expect(screen.getByText(t("workspaceCall.sharingScreen"))).toBeVisible();
      click("call.minimize");
      expect(display.stop).not.toHaveBeenCalled();
      click("workspaceCall.stopSharing");
      await waitFor(() => expect(rtc.unpublish).toHaveBeenCalledWith(display));
      expect(display.stop).toHaveBeenCalledOnce();
      expect(mic.stop).not.toHaveBeenCalled();
      expect(camera.stop).not.toHaveBeenCalled();
    });

    it("removes the local preview when the browser stops sharing and LiveKit unpublishes", async () => {
      const display = displayTrack();
      rtc.display.mockResolvedValueOnce([display]);
      renderCall();
      await waitFor(() => expect(rtc.publish).toHaveBeenCalledOnce());
      click("workspaceCall.shareScreen");
      await waitFor(() => expect(display.attach).toHaveBeenCalledOnce());
      act(() => {
        rtc.callbacks.get("LocalTrackUnpublished")?.({ trackSid: display.sid });
      });
      expect(display.detach).toHaveBeenCalledOnce();
      expect(screen.getByRole("button", { name: t("workspaceCall.shareScreen") })).toBeEnabled();
      expect(rtc.dispose).not.toHaveBeenCalled();
    });

    it("keeps the stop action during a reconnect and never restarts a held share", async () => {
      const display = displayTrack();
      rtc.display.mockResolvedValueOnce([display]);
      renderCall();
      await waitFor(() => expect(rtc.publish).toHaveBeenCalledOnce());
      click("workspaceCall.shareScreen");
      await waitFor(() => expect(display.attach).toHaveBeenCalledOnce());
      act(() => {
        rtc.callbacks.get("Reconnecting")?.();
        rtc.callbacks.get("LocalTrackUnpublished")?.({ trackSid: display.sid });
        rtc.callbacks.get("LocalTrackPublished")?.();
        rtc.callbacks.get("Reconnected")?.();
      });
      expect(screen.getByRole("button", { name: t("workspaceCall.stopSharing") })).toBeEnabled();
      click("workspaceCall.hold");
      expect(display.stop).toHaveBeenCalledOnce();
      click("workspaceCall.resume");
      await waitFor(() =>
        expect(screen.getByRole("button", { name: t("workspaceCall.shareScreen") })).toBeEnabled(),
      );
      expect(rtc.display).toHaveBeenCalledOnce();
    });

    it("stops capture immediately even when publication has not completed", async () => {
      const display = displayTrack();
      const publishing = Promise.withResolvers<void>();
      rtc.display.mockResolvedValueOnce([display]);
      renderCall();
      await waitFor(() => expect(rtc.publish).toHaveBeenCalledOnce());
      rtc.publish.mockReturnValueOnce(publishing.promise);
      click("workspaceCall.shareScreen");
      await waitFor(() => expect(rtc.publish).toHaveBeenCalledWith(display));
      click("workspaceCall.stopSharing");
      expect(display.stop).toHaveBeenCalledOnce();
      await act(async () => {
        publishing.resolve();
        await publishing.promise;
      });
      expect(rtc.unpublish).toHaveBeenCalledWith(display);
      expect(screen.queryByText(t("workspaceCall.sharingScreen"))).toBeNull();
    });

    it("switches between presenters and falls back when a screen is removed", async () => {
      const alex = displayTrack();
      const sam = displayTrack();
      for (const [name, track] of [
        ["Alex", alex],
        ["Sam", sam],
      ] as const) {
        rtc.remote.set(name, {
          identity: "guest:" + name,
          name,
          getTrackPublication: (source: string) =>
            source === "screen_share" ? { track } : undefined,
        });
      }
      renderCall();
      await waitFor(() => expect(alex.attach).toHaveBeenCalledOnce());
      fireEvent.click(
        screen.getByRole("button", { name: t("workspaceCall.sharedScreen", { name: "Sam" }) }),
      );
      expect(alex.detach).toHaveBeenCalledOnce();
      expect(sam.attach).toHaveBeenCalledOnce();
      rtc.remote.delete("Sam");
      act(() => rtc.callbacks.get("TrackUnsubscribed")?.());
      expect(sam.detach).toHaveBeenCalledOnce();
      expect(alex.attach).toHaveBeenCalledTimes(2);
      expect(rtc.display).not.toHaveBeenCalled();
    });

    it("does not bind a screen to another call", async () => {
      const display = displayTrack();
      const secondDisplay = displayTrack();
      rtc.display.mockResolvedValueOnce([display]).mockResolvedValueOnce([secondDisplay]);
      renderCall();
      await waitFor(() => expect(rtc.publish).toHaveBeenCalledOnce());
      click("workspaceCall.shareScreen");
      await waitFor(() => expect(display.attach).toHaveBeenCalledOnce());
      await addSecondCall();
      expect(display.stop).toHaveBeenCalledOnce();
      click("workspaceCall.shareScreen");
      await waitFor(() => expect(rtc.publish).toHaveBeenCalledWith(secondDisplay));
      expect(rtc.display).toHaveBeenCalledTimes(2);
      expect(display.mediaStreamTrack.clone).not.toHaveBeenCalled();
      click("workspaceCall.leave");
      expect(secondDisplay.stop).toHaveBeenCalledOnce();
    });

    it.each(["hold", "leave", "switch"])("stops a late picker result after %s", async (action) => {
      const display = displayTrack();
      const picker = Promise.withResolvers<unknown[]>();
      rtc.display.mockReturnValueOnce(picker.promise);
      renderCall();
      await waitFor(() => expect(rtc.publish).toHaveBeenCalledOnce());
      click("workspaceCall.shareScreen");
      expect(screen.getByRole("button", { name: t("workspaceCall.shareScreen") })).toBeDisabled();
      if (action === "switch") await addSecondCall();
      else click(action === "hold" ? "workspaceCall.hold" : "workspaceCall.leave");
      await act(async () => {
        picker.resolve([display]);
        await picker.promise;
      });
      expect(display.stop).toHaveBeenCalledOnce();
      expect(rtc.publish).not.toHaveBeenCalledWith(display);
    });

    it("releases the display on publish failure and retries after a dismissed picker", async () => {
      const display = displayTrack();
      rtc.display
        .mockRejectedValueOnce(new DOMException("Canceled", "AbortError"))
        .mockResolvedValueOnce([display]);
      renderCall();
      await waitFor(() => expect(rtc.publish).toHaveBeenCalledOnce());
      click("workspaceCall.shareScreen");
      await waitFor(() =>
        expect(screen.getByRole("button", { name: t("workspaceCall.shareScreen") })).toBeEnabled(),
      );
      expect(screen.queryByText(t("workspaceCall.screenUnavailable"))).toBeNull();
      rtc.publish.mockRejectedValueOnce(new Error("denied"));
      click("workspaceCall.shareScreen");
      expect(await screen.findByText(t("workspaceCall.screenUnavailable"))).toBeVisible();
      expect(display.stop).toHaveBeenCalledOnce();
      expect(rtc.dispose).not.toHaveBeenCalled();
    });

    it("receives an uncropped, unmirrored screen even without local capture support", async () => {
      vi.stubGlobal("navigator", { mediaDevices: {} });
      const display = displayTrack();
      rtc.remote.set("remote", {
        identity: "guest:123",
        name: "Alex",
        isScreenShareEnabled: true,
        getTrackPublication: (source: string) =>
          source === "screen_share" ? { track: display } : undefined,
      });
      renderCall();
      await waitFor(() => expect(display.attach).toHaveBeenCalledOnce());
      const element = document.querySelector("video");
      expect(element).toHaveClass("object-contain");
      expect(element).not.toHaveClass("-scale-x-100");
      expect(screen.getByText(t("workspaceCall.sharedScreen", { name: "Alex" }))).toBeVisible();
      expect(screen.queryByRole("button", { name: t("workspaceCall.shareScreen") })).toBeNull();
      rtc.remote.clear();
      act(() => rtc.callbacks.get("TrackUnsubscribed")?.());
      expect(display.detach).toHaveBeenCalledOnce();
    });
  });

  it("keeps the existing local tracks and remote audio through minimize, room updates and restore", async () => {
    const audio = { attach: vi.fn(), detach: vi.fn() };
    const camera = { stop: vi.fn() };
    const mic = { stop: vi.fn() };
    rtc.video.mockResolvedValue(camera);
    rtc.audio.mockResolvedValue(mic);
    rtc.remote.set("remote", {
      identity: meet.uuid + ":" + meet.topic_uuid,
      isMicrophoneEnabled: true,
      getTrackPublication: (media: string) =>
        media === "microphone" ? { track: audio } : undefined,
    });
    renderCall(true);
    await waitFor(() => expect(rtc.publish).toHaveBeenCalledWith(mic));
    click("workspaceCall.enableCamera");
    await waitFor(() => expect(rtc.publish).toHaveBeenCalledWith(camera));
    const start = useWorkspaceCall.getState().call?.connectedAt;
    const player = document.querySelector("audio");
    expect(player).toBeInTheDocument();
    click("call.minimize");
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => {
      rtc.callbacks.get("Reconnecting")?.();
      rtc.callbacks.get("Reconnected")?.();
    });
    expect(document.querySelector("audio")).toBe(player);
    expect(audio.detach).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: t("workspaceCall.restore", { title: "Team" }) }),
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(useWorkspaceCall.getState().call?.connectedAt).toBe(start);
    expect(audio.attach).toHaveBeenCalledOnce();
    expect(camera.stop).not.toHaveBeenCalled();
    expect(mic.stop).not.toHaveBeenCalled();
    expect(rtc.connect).toHaveBeenCalledOnce();
    expect(http.mock.calls.map(([url]) => url)).toEqual([byUuid, join]);
    click("workspaceCall.leave");
    expect(audio.detach).toHaveBeenCalledOnce();
    expect(mic.stop).toHaveBeenCalledOnce();
    expect(camera.stop).toHaveBeenCalledOnce();
  });

  it("restores a minimized call from the same topic and clears it on a replacement disconnect", async () => {
    renderCall();
    await waitFor(() => expect(rtc.audio).toHaveBeenCalledOnce());
    click("call.minimize");
    act(() => {
      openWorkspaceCall(session, { topicUuid: meet.topic_uuid, meetUuid: meet.uuid });
    });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    click("call.minimize");
    act(() => {
      rtc.callbacks.get("Disconnected")?.();
    });
    expect(await screen.findByText(t("workspaceCall.disconnected"))).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: t("call.minimize") })).toBeNull();
    expect(rtc.connect).toHaveBeenCalledOnce();
    expect(http.mock.calls.map(([url]) => url)).toEqual([byUuid, join]);
  });

  it("keeps a minimized call when the conversation changes and returns via the sidebar", async () => {
    const view = renderCall();
    await waitFor(() => expect(rtc.audio).toHaveBeenCalledOnce());
    click("call.minimize");
    act(cancelPendingWorkspaceCall);
    view.rerender(
      <>
        <WorkspaceCallHost />
        <WorkspaceCallSidebar />
      </>,
    );
    fireEvent.click(
      screen
        .getAllByRole("button", { name: t("workspaceCall.restore", { title: "Team" }) })
        .at(-1)!,
    );
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Team");
    expect(http.mock.calls.map(([url]) => url)).toEqual([byUuid, join]);
    expect(rtc.dispose).not.toHaveBeenCalled();
    click("call.minimize");
    act(resetWorkspaceSessionScope);
    expect(useWorkspaceCall.getState()).toMatchObject({ call: null, minimized: false });
    expect(rtc.dispose).toHaveBeenCalledOnce();
    expect(screen.queryByText("Team")).toBeNull();
  });

  it.each(["same", "different"])(
    "keeps both solo calls started in %s topics in the chat sidebar",
    async (topics) => {
      render(
        <>
          <WorkspaceCallHost />
          <aside>
            <WorkspaceCallSidebar />
          </aside>
        </>,
      );
      const sidebar = within(screen.getByRole("complementary"));
      const other = topics === "same" ? { ...second, topic_uuid: meet.topic_uuid } : second;
      for (const [index, call] of [meet, other].entries()) {
        vi.spyOn(crypto, "randomUUID").mockReturnValueOnce(
          call.uuid as ReturnType<typeof crypto.randomUUID>,
        );
        http.mockResolvedValueOnce(
          Response.json({ ...call, created_at: `2026-01-01T10:0${index}:00Z` }, { status: 201 }),
        );
        act(() => {
          openWorkspaceCall(session, {
            topicUuid: call.topic_uuid,
            title: call.topic_uuid === meet.topic_uuid ? "Team" : "Design",
          });
        });
        await waitFor(() => expect(rtc.connect).toHaveBeenCalledTimes(index + 1));
        expect(useWorkspaceCall.getState().call?.room?.participants).toHaveLength(1);
        click("call.minimize");
        expect(sidebar.getAllByRole("group")).toHaveLength(index + 1);
        expect(screen.getByRole("complementary").lastElementChild).toBe(
          sidebar.getByRole("button", { name: t("workspaceCall.links") }),
        );
      }
      const [first, last] = sidebar.getAllByRole("group");
      expect(first!.getAttribute("aria-label")).not.toBe(last!.getAttribute("aria-label"));
      fireEvent.click(within(last!).getByRole("button", { name: t("workspaceCall.hold") }));
      expect(within(first!).getByRole("button", { name: t("workspaceCall.hold") })).toHaveAttribute(
        "aria-pressed",
        "false",
      );
      fireEvent.click(
        within(first!).getByRole("button", {
          name: t("workspaceCall.restore", { title: first!.getAttribute("aria-label")! }),
        }),
      );
      expect(useWorkspaceCall.getState().call?.meetUuid).toBe(meet.uuid);
      click("workspaceCall.leave");
      expect(sidebar.getAllByRole("group")).toHaveLength(1);
      expect(sidebar.getByRole("button", { name: t("workspaceCall.resume") })).toBeEnabled();
      expect(rtc.connect).toHaveBeenCalledTimes(2);
    },
  );

  it.each([true, false])(
    "leaves only the chosen minimized call (background=%s)",
    async (background) => {
      renderCall();
      await waitFor(() => expect(rtc.connect).toHaveBeenCalledOnce());
      await addSecondCall();
      click("call.minimize");
      const title = background ? "Team" : "Design";
      const card = within(screen.getByRole("group", { name: title }));
      fireEvent.click(card.getByRole("button", { name: t("workspaceCall.hold") }));
      fireEvent.click(card.getByRole("button", { name: t("workspaceCall.leaveNamed", { title }) }));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(screen.queryByRole("group", { name: title })).not.toBeInTheDocument();
      expect(screen.getByRole("group", { name: background ? "Design" : "Team" })).toBeVisible();
      expect(rtc.dispose).toHaveBeenCalledOnce();
      await waitFor(() =>
        expect(http.mock.calls.at(-1)?.[0]).toBe(background ? leave : secondLeave),
      );
      expect(http.mock.calls.map(([url]) => url)).not.toContain(background ? secondLeave : leave);
    },
  );

  async function addSecondCall() {
    click("call.minimize");
    act(() => {
      expect(
        openWorkspaceCall(session, {
          topicUuid: second.topic_uuid,
          meetUuid: second.uuid,
          title: "Design",
        }),
      ).toBeUndefined();
    });
    await waitFor(() => expect(rtc.connect).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Design");
  }

  function microphoneState() {
    const { background, call } = useWorkspaceCall.getState();
    return [...background, call].map(
      (item) => item?.room?.participants.find((person) => person.local)?.microphone,
    );
  }

  it.each([false, true])(
    "moves the mic on click and toggles only one sender on Ctrl+click (minimized=%s)",
    async (minimized) => {
      const mic = { stop: vi.fn(), mediaStreamTrack: { clone: () => ({ stop: vi.fn() }) } };
      const camera = { stop: vi.fn() };
      rtc.audio.mockResolvedValueOnce(mic);
      rtc.video.mockResolvedValueOnce(camera);
      renderCall();
      await waitFor(() => expect(rtc.publish).toHaveBeenCalledWith(mic));
      click("workspaceCall.enableCamera");
      await waitFor(() => expect(rtc.publish).toHaveBeenCalledWith(camera));
      await addSecondCall();
      if (minimized) click("call.minimize");
      async function toggle(label: string, ctrlKey: boolean, expected: boolean[]) {
        const area = minimized ? within(screen.getByRole("group", { name: "Design" })) : screen;
        const button = area.getByRole("button", { name: t("workspaceCall." + label) });
        expect(button).toBeEnabled();
        fireEvent.click(button, { ctrlKey });
        expect(screen.queryAllByRole("dialog")).toHaveLength(minimized ? 0 : 1);
        await waitFor(() => expect(microphoneState()).toEqual(expected));
        expect(camera.stop).not.toHaveBeenCalled();
        expect(useWorkspaceCall.getState().minimized).toBe(minimized);
      }
      await toggle("unmute", true, [true, true]);
      await toggle("onlyMic", true, [true, false]);
      await toggle("unmute", true, [true, true]);
      await toggle("onlyMic", false, [false, true]);
      expect(mic.stop).toHaveBeenCalledOnce();
      await toggle("mute", false, [false, false]);
    },
  );

  it("moves an active microphone to another call without a prompt or recapture", async () => {
    const mic = { stop: vi.fn(), mediaStreamTrack: { clone: vi.fn(() => ({ stop: vi.fn() })) } };
    rtc.audio.mockResolvedValueOnce(mic);
    renderCall();
    await waitFor(() => expect(rtc.publish).toHaveBeenCalledWith(mic));
    await addSecondCall();
    click("workspaceCall.unmute");
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Design");
    await waitFor(() => expect(microphoneState()).toEqual([false, true]));
    expect(mic.stop).toHaveBeenCalledOnce();
    expect(mic.mediaStreamTrack.clone).toHaveBeenCalledOnce();
    expect(rtc.audio).toHaveBeenCalledOnce();
    expect(rtc.dispose).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "moves the camera exclusively on click, even with Ctrl (minimized=%s)",
    async (minimized) => {
      const clone = { stop: vi.fn() };
      const camera = {
        source: "camera",
        attach: vi.fn(),
        detach: vi.fn(),
        stop: vi.fn(),
        mediaStreamTrack: { clone: vi.fn(() => clone) },
      };
      rtc.video.mockResolvedValueOnce(camera);
      renderCall();
      await waitFor(() => expect(rtc.publish).toHaveBeenCalledOnce());
      click("workspaceCall.enableCamera");
      await waitFor(() => expect(rtc.publish).toHaveBeenCalledWith(camera));
      await addSecondCall();
      if (minimized) click("call.minimize");
      const target = minimized ? within(screen.getByRole("group", { name: "Design" })) : screen;
      fireEvent.click(target.getByRole("button", { name: t("workspaceCall.enableCamera") }), {
        ctrlKey: minimized,
      });
      expect(screen.queryAllByRole("dialog")).toHaveLength(minimized ? 0 : 1);
      await waitFor(() => expect(rtc.publish).toHaveBeenCalledTimes(3));
      expect(rtc.publish).toHaveBeenLastCalledWith(
        expect.objectContaining({ mediaStreamTrack: clone }),
      );
      expect(camera.stop).toHaveBeenCalledOnce();
      expect(rtc.unpublish).toHaveBeenCalledWith(camera);
      expect(rtc.video).toHaveBeenCalledOnce();
      expect(microphoneState()).toEqual([true, false]);
      fireEvent.click(target.getByRole("button", { name: t("workspaceCall.disableCamera") }));
      await waitFor(() => expect(clone.stop).toHaveBeenCalledOnce());
      expect(microphoneState()).toEqual([true, false]);
      expect(rtc.dispose).not.toHaveBeenCalled();
    },
  );

  it("discards a late camera permission after moving to another room", async () => {
    const permission = Promise.withResolvers<{ stop: ReturnType<typeof vi.fn> }>();
    const stale = { stop: vi.fn() };
    const selected = { source: "camera", attach: vi.fn(), detach: vi.fn(), stop: vi.fn() };
    rtc.video.mockReturnValueOnce(permission.promise).mockResolvedValueOnce(selected);
    renderCall();
    await waitFor(() => expect(rtc.publish).toHaveBeenCalledOnce());
    click("workspaceCall.enableCamera");
    await addSecondCall();
    click("workspaceCall.enableCamera");
    await act(async () => {
      permission.resolve(stale);
      await permission.promise;
    });
    expect(stale.stop).toHaveBeenCalledOnce();
    expect(rtc.publish).not.toHaveBeenCalledWith(stale);
    expect(rtc.publish).toHaveBeenCalledWith(selected);
    expect(selected.stop).not.toHaveBeenCalled();
    expect(microphoneState()).toEqual([true, false]);
  });

  it("creates a fresh room in the same topic and restores the exact card without rejoining", async () => {
    renderCall();
    await waitFor(() => expect(rtc.publish).toHaveBeenCalledOnce());
    click("call.minimize");
    vi.spyOn(crypto, "randomUUID").mockReturnValueOnce(
      second.uuid as ReturnType<typeof crypto.randomUUID>,
    );
    http.mockResolvedValueOnce(Response.json({ ...meet, uuid: second.uuid }, { status: 201 }));
    act(() => {
      openWorkspaceCall(session, { topicUuid: meet.topic_uuid });
    });
    await waitFor(() => expect(rtc.connect).toHaveBeenCalledTimes(2));
    expect(useWorkspaceCall.getState().call?.meetUuid).toBe(second.uuid);
    expect(rtc.audio).toHaveBeenCalledOnce();
    click("call.minimize");
    act(() => {
      openWorkspaceCall(session, { topicUuid: meet.topic_uuid, meetUuid: meet.uuid });
    });
    expect(useWorkspaceCall.getState().call?.meetUuid).toBe(meet.uuid);
    expect(http.mock.calls.map(([url]) => url)).toEqual([byUuid, join, collection, secondJoin]);
    click("workspaceCall.leave");
    await waitFor(() => expect(http.mock.calls.at(-1)?.[0]).toBe(leave));
    expect(useWorkspaceCall.getState().call?.meetUuid).toBe(second.uuid);
  });

  it("keeps both calls in the Calendar and Mail sidebars without reconnecting", async () => {
    const view = renderCall();
    await waitFor(() => expect(rtc.connect).toHaveBeenCalledOnce());
    await addSecondCall();
    click("call.minimize");
    view.rerender(
      <>
        <WorkspaceCallHost />
        <CalendarSidebar
          date={new Date(2026, 11, 21)}
          view="week"
          groups={[]}
          enabledCalendarIds={new Set()}
          onDateChange={vi.fn()}
          onToggleCalendar={vi.fn()}
          onCreate={vi.fn()}
        />
      </>,
    );
    const stack = () =>
      within(
        within(screen.getByRole("complementary")).getByRole("region", {
          name: t("workspaceCall.stack"),
        }),
      );
    expect(stack().getAllByRole("group")).toHaveLength(2);
    const team = within(stack().getByRole("group", { name: "Team" }));
    fireEvent.click(team.getByRole("button", { name: t("workspaceCall.hold") }));
    view.rerender(
      <>
        <WorkspaceCallHost />
        <MailSidebar accounts={[]} onSelectFolder={vi.fn()} />
      </>,
    );
    expect(stack().getAllByRole("group")).toHaveLength(2);
    expect(stack().getByRole("button", { name: t("workspaceCall.resume") })).toBeEnabled();
    fireEvent.click(
      stack().getByRole("button", { name: t("workspaceCall.restore", { title: "Design" }) }),
    );
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Design");
    expect(rtc.connect).toHaveBeenCalledTimes(2);
    expect(rtc.dispose).not.toHaveBeenCalled();
  });

  it("keeps the compact controls at the bottom left without a desktop chat sidebar", async () => {
    renderCall();
    await waitFor(() => expect(rtc.connect).toHaveBeenCalledOnce());
    click("call.minimize");
    const calls = () => screen.getByRole("region", { name: t("workspaceCall.stack") });
    expect(calls()).toHaveClass("order-last", "self-start");
    expect(within(calls()).getAllByRole("group")).toHaveLength(1);
    fireEvent.click(
      screen.getByRole("button", { name: t("workspaceCall.restore", { title: "Team" }) }),
    );
    await addSecondCall();
    click("call.minimize");
    expect(calls()).toHaveClass("order-last", "self-start");
    expect(within(calls()).getAllByRole("group")).toHaveLength(2);
  });

  it("keeps both remote players and the stack order and pauses only the selected room", async () => {
    const firstAudio = { attach: vi.fn(), detach: vi.fn() };
    const nextAudio = { attach: vi.fn(), detach: vi.fn() };
    const remote = (track: typeof firstAudio) => ({
      identity: meet.uuid + ":" + meet.topic_uuid,
      isMicrophoneEnabled: true,
      getTrackPublication: (media: string) => (media === "microphone" ? { track } : undefined),
    });
    rtc.remote.set("remote", remote(firstAudio));
    const view = renderCall();
    await waitFor(() => expect(firstAudio.attach).toHaveBeenCalledOnce());
    rtc.participantsForRoom.mockReturnValueOnce(new Map([["remote", remote(nextAudio)]]));
    await addSecondCall();
    expect(firstAudio.detach).not.toHaveBeenCalled();
    expect(nextAudio.attach).toHaveBeenCalledOnce();
    click("call.minimize");
    const stack = within(screen.getByRole("region", { name: t("workspaceCall.stack") }));
    const cards = stack.getAllByRole("group");
    expect(cards.map((card) => card.getAttribute("aria-label"))).toEqual(["Team", "Design"]);
    const first = within(cards[0]!);
    expect(document.querySelectorAll("audio")).toHaveLength(2);
    fireEvent.click(first.getByRole("button", { name: t("workspaceCall.hold") }));
    expect(firstAudio.detach).toHaveBeenCalledOnce();
    expect(nextAudio.detach).not.toHaveBeenCalled();
    expect(document.querySelectorAll("audio")).toHaveLength(1);
    expect(first.getByRole("button", { name: t("workspaceCall.unmute") })).toBeDisabled();
    fireEvent.click(first.getByRole("button", { name: t("workspaceCall.resume") }));
    await waitFor(() => expect(firstAudio.attach).toHaveBeenCalledTimes(2));
    expect(stack.getAllByRole("group")).toEqual(cards);
    expect(document.querySelectorAll("audio")).toHaveLength(2);
    expect(rtc.audio).toHaveBeenCalledOnce();
    view.unmount();
    expect(rtc.dispose).toHaveBeenCalledTimes(2);
  });

  it("discards a late permission grant in a held room and releases all rooms on logout", async () => {
    const permission = Promise.withResolvers<{ stop: ReturnType<typeof vi.fn> }>();
    rtc.audio.mockReturnValueOnce(permission.promise);
    renderCall();
    await waitFor(() => expect(rtc.audio).toHaveBeenCalledOnce());
    click("workspaceCall.hold");
    await addSecondCall();
    click("workspaceCall.unmute");
    await waitFor(() => expect(rtc.audio).toHaveBeenCalledTimes(2));
    const stop = vi.fn();
    await act(async () => {
      permission.resolve({ stop });
      await permission.promise;
    });
    expect(stop).toHaveBeenCalledOnce();
    expect(rtc.publish).toHaveBeenCalledOnce();
    expect(microphoneState()).toEqual([false, true]);
    act(resetWorkspaceSessionScope);
    expect(rtc.dispose).toHaveBeenCalledTimes(2);
    expect(useWorkspaceCall.getState()).toMatchObject({
      call: null,
      minimized: false,
      background: [],
    });
    await waitFor(() => expect(http).toHaveBeenCalledTimes(6));
    expect(http.mock.calls.map(([url]) => url).slice(-2)).toEqual(
      expect.arrayContaining([leave, secondLeave]),
    );
  });

  it("does not revive an earlier mic permission after the user selects a different call", async () => {
    const permission = Promise.withResolvers<{ stop: ReturnType<typeof vi.fn> }>();
    rtc.audio.mockReturnValueOnce(permission.promise);
    renderCall();
    await waitFor(() => expect(rtc.audio).toHaveBeenCalledOnce());
    await addSecondCall();
    click("workspaceCall.unmute");
    const stop = vi.fn();
    await act(async () => {
      permission.resolve({ stop });
      await permission.promise;
    });
    expect(stop).toHaveBeenCalledOnce();
    expect(rtc.publish).toHaveBeenCalledOnce();
    expect(microphoneState()).toEqual([false, true]);
  });

  it("switches away from an in-flight publish without canceling a pending camera", async () => {
    const pending = Promise.withResolvers<void>();
    const video = Promise.withResolvers<{ stop: ReturnType<typeof vi.fn> }>();
    const mic = { stop: vi.fn(), mediaStreamTrack: { clone: () => ({ stop: vi.fn() }) } };
    const camera = { stop: vi.fn() };
    rtc.audio.mockResolvedValueOnce(mic);
    rtc.video.mockReturnValueOnce(video.promise);
    rtc.publish.mockReturnValueOnce(pending.promise);
    renderCall();
    await waitFor(() => expect(rtc.publish).toHaveBeenCalledWith(mic));
    click("workspaceCall.enableCamera");
    await addSecondCall();
    click("workspaceCall.unmute");
    expect(mic.stop).toHaveBeenCalledOnce();
    await act(async () => {
      pending.resolve();
      video.resolve(camera);
      await Promise.all([pending.promise, video.promise]);
    });
    expect(rtc.unpublish).toHaveBeenCalledWith(mic);
    expect(rtc.publish).toHaveBeenCalledWith(camera);
    expect(camera.stop).not.toHaveBeenCalled();
    expect(microphoneState()).toEqual([false, true]);
  });

  it("stops a publishing track immediately and keeps background disconnects out of the selected room", async () => {
    const pending = Promise.withResolvers<void>();
    const mic = { stop: vi.fn() };
    rtc.audio.mockResolvedValueOnce(mic);
    rtc.publish.mockReturnValueOnce(pending.promise);
    renderCall();
    await waitFor(() => expect(rtc.publish).toHaveBeenCalledWith(mic));
    const disconnectFirst = rtc.callbacks.get("Disconnected");
    const reconnectFirst = rtc.callbacks.get("Reconnecting");
    click("workspaceCall.hold");
    await addSecondCall();
    expect(mic.stop).toHaveBeenCalledOnce();
    await act(async () => {
      pending.resolve();
      await pending.promise;
    });
    expect(rtc.unpublish).toHaveBeenCalledWith(mic);
    act(() => reconnectFirst?.());
    expect(useWorkspaceCall.getState().background[0]?.room?.reconnecting).toBe(true);
    expect(useWorkspaceCall.getState().call?.room?.reconnecting).toBe(false);
    act(() => disconnectFirst?.());
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Design");
    expect(useWorkspaceCall.getState().background).toEqual([]);
    expect(rtc.dispose).toHaveBeenCalledOnce();
    click("workspaceCall.leave");
    await waitFor(() => expect(http.mock.calls.at(-1)?.[0]).toBe(secondLeave));
    expect(http.mock.calls.map(([url]) => url)).not.toContain(leave);
  });

  it("returns to the first live room after canceling a pending second join", async () => {
    const pending = Promise.withResolvers<Response>();
    renderCall();
    await waitFor(() => expect(rtc.publish).toHaveBeenCalledOnce());
    click("call.minimize");
    http.mockResolvedValueOnce(Response.json(second)).mockReturnValueOnce(pending.promise);
    act(() => {
      openWorkspaceCall(session, { topicUuid: second.topic_uuid, meetUuid: second.uuid });
    });
    await waitFor(() => expect(http.mock.calls.at(-1)?.[0]).toBe(secondJoin));
    act(cancelPendingWorkspaceCall);
    await act(async () => {
      pending.resolve(Response.json(access));
      await pending.promise;
    });
    expect(useWorkspaceCall.getState()).toMatchObject({
      call: { topicUuid: meet.topic_uuid },
      minimized: true,
      background: [],
    });
    expect(rtc.connect).toHaveBeenCalledOnce();
    expect(rtc.audio).toHaveBeenCalledOnce();
    expect(rtc.dispose).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: t("workspaceCall.mute") })).toBeEnabled();
  });

  it("keeps a minimized call through token refresh and releases the same grant on leave", async () => {
    renderCall();
    await waitFor(() => expect(rtc.publish).toHaveBeenCalledOnce());
    fireEvent.keyDown(document, { key: "Escape" });
    expect(useWorkspaceCall.getState().minimized).toBe(true);
    act(() => {
      expect(
        useWorkspaceAuthStore
          .getState()
          .updateTokens(session.accountId, { accessToken: "renewed" }),
      ).toBe(true);
      rtc.callbacks.get("Reconnecting")?.();
    });
    expect(useWorkspaceCall.getState().call?.room?.reconnecting).toBe(true);
    expect(useWorkspaceCall.getState().minimized).toBe(true);
    expect(rtc.connect).toHaveBeenCalledOnce();
    expect(rtc.dispose).not.toHaveBeenCalled();
    expect(http).toHaveBeenCalledTimes(2);
    act(closeWorkspaceCall);
    await waitFor(() => expect(http.mock.calls[2]?.[0]).toBe(leave));
    const headers = new Headers(http.mock.calls[2]?.[1]?.headers);
    expect(headers.get("Authorization")).toBe("Bearer renewed");
    expect(headers.get("If-Match")).toBe(`"${rtc.identity.split(":")[2]}"`);
    expect(rtc.dispose).toHaveBeenCalledOnce();
  });

  it("continues a pending join after refresh but closes on a new login to the same account", async () => {
    const lookup = Promise.withResolvers<Response>();
    http.mockReturnValueOnce(lookup.promise);
    renderCall();
    await waitFor(() => expect(http).toHaveBeenCalledOnce());
    act(() => {
      expect(
        useWorkspaceAuthStore
          .getState()
          .updateTokens(session.accountId, { accessToken: "renewed" }),
      ).toBe(true);
      lookup.resolve(Response.json(meet));
    });
    await waitFor(() => expect(rtc.publish).toHaveBeenCalledOnce());
    expect(new Headers(http.mock.calls[1]?.[1]?.headers).get("Authorization")).toBe(
      "Bearer renewed",
    );
    act(() => {
      useWorkspaceAuthStore.setState({
        sessions: [{ ...session, loginId: "replacement", accessToken: "other" }],
      });
    });
    expect(useWorkspaceCall.getState().call).toBeNull();
    expect(rtc.dispose).toHaveBeenCalledOnce();
    const lastCallLog = getLogHistory().findLast((entry) => entry.scope === "workspace-call");
    expect(lastCallLog?.data).toEqual({ reason: "session", linked: false });
    await waitFor(() => expect(http.mock.calls[2]?.[0]).toBe(leave));
    expect(new Headers(http.mock.calls[2]?.[1]?.headers).get("Authorization")).toBe(
      "Bearer renewed",
    );
  });

  it.each(["leave", "close", "pagehide", "logout"])(
    "checks a card, uses one stable device and releases all local tracks on %s",
    async (action) => {
      const mic = { stop: vi.fn() };
      const camera = { stop: vi.fn() };
      rtc.audio.mockResolvedValue(mic);
      rtc.video.mockResolvedValue(camera);
      renderCall(true);
      await waitFor(() => expect(rtc.publish).toHaveBeenCalledWith(mic));
      expect(rtc.video).not.toHaveBeenCalled();
      expect(rtc.connect).toHaveBeenCalledWith(access.rtc_url, access.access_token);
      expect(JSON.stringify(useWorkspaceCall.getState())).not.toContain(access.access_token);
      click("workspaceCall.enableCamera");
      await waitFor(() => expect(rtc.publish).toHaveBeenCalledWith(camera));
      if (action === "leave") click("workspaceCall.leave");
      if (action === "close") click("call.closeCall");
      if (action === "pagehide")
        act(() => {
          window.dispatchEvent(new Event("pagehide"));
        });
      if (action === "logout") act(resetWorkspaceSessionScope);
      await waitFor(() => expect(http).toHaveBeenCalledTimes(3));
      expect(http.mock.calls.map(([url]) => url)).toEqual([byUuid, join, leave]);
      const device = jsonBody(http.mock.calls[1]?.[1]);
      expect(device).toEqual({ device_uuid: expect.stringMatching(/^[\da-f-]{14}4[\da-f-]{21}$/) });
      expect(jsonBody(http.mock.calls[2]?.[1])).toEqual(device);
      expect(new Headers(http.mock.calls[2]?.[1]?.headers).get("If-Match")).toBe(
        `"${rtc.identity.split(":")[2]}"`,
      );
      expect(http.mock.calls[2]?.[1]).toMatchObject({ keepalive: true, method: "POST" });
      expect(mic.stop).toHaveBeenCalledOnce();
      expect(camera.stop).toHaveBeenCalledOnce();
      expect(rtc.dispose).toHaveBeenCalledOnce();
      expect(screen.queryByRole("dialog")).toBeNull();
    },
  );

  it("recovers a lost POST using only the same UUID after a 409", async () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValueOnce(
      meet.uuid as ReturnType<typeof crypto.randomUUID>,
    );
    http
      .mockRejectedValueOnce(new Error("lost reply"))
      .mockResolvedValueOnce(Response.json({}, { status: 409 }));
    renderCall(false);
    await screen.findByText(t("workspaceCall.failed"));
    click("app.retry");
    await waitFor(() => expect(rtc.connect).toHaveBeenCalledOnce());
    expect(http.mock.calls.map(([url]) => url)).toEqual([collection, collection, byUuid, join]);
    const created = http.mock.calls[0]?.[1];
    expect(created?.method).toBe("POST");
    expect(jsonBody(created)).toEqual({ uuid: meet.uuid, topic_uuid: meet.topic_uuid });
    expect(created?.body).toBe(http.mock.calls[1]?.[1]?.body);
  });

  it("never substitutes another call for a disappeared UUID on conflict", async () => {
    http
      .mockResolvedValueOnce(Response.json({}, { status: 409 }))
      .mockResolvedValueOnce(Response.json({}, { status: 404 }));
    renderCall(false);
    await screen.findByText(t("workspaceCall.ended"));
    expect(http).toHaveBeenCalledTimes(2);
    expect(rtc.connect).not.toHaveBeenCalled();
  });

  it("never creates from a stale or misdirected card", async () => {
    http.mockResolvedValueOnce(Response.json({ ...meet, topic_uuid: session.userUuid }));
    renderCall(true);
    await screen.findByText(t("workspaceCall.ended"));
    expect(http).toHaveBeenCalledOnce();
    expect(rtc.connect).not.toHaveBeenCalled();
  });

  it("retries a 503 against the existing room without posting a second invite", async () => {
    http
      .mockResolvedValueOnce(Response.json(meet))
      .mockResolvedValueOnce(Response.json({}, { status: 503 }));
    renderCall();
    await screen.findByText(t("workspaceCall.unavailable"));
    expect(rtc.connect).not.toHaveBeenCalled();
    click("app.retry");
    await waitFor(() => expect(rtc.connect).toHaveBeenCalledOnce());
    expect(http.mock.calls.map(([url]) => url)).toEqual([byUuid, join, byUuid, join]);
    expect(jsonBody(http.mock.calls[1]?.[1])).toEqual(jsonBody(http.mock.calls[3]?.[1]));
  });

  it("finishes a dispatched join after closing and releases its ETag without connecting", async () => {
    const response = Promise.withResolvers<Response>();
    http.mockResolvedValueOnce(Response.json(meet)).mockImplementationOnce((_, init) => {
      init?.signal?.addEventListener("abort", () =>
        response.reject(new DOMException("Aborted", "AbortError")),
      );
      return response.promise;
    });
    renderCall();
    await waitFor(() => expect(http).toHaveBeenCalledTimes(2));
    click("workspaceCall.leave");
    expect(http.mock.calls[1]?.[1]?.signal?.aborted).toBe(false);
    await act(async () => {
      response.resolve(successfulJoin(join, http.mock.calls[1]?.[1]));
      await response.promise;
    });
    await waitFor(() => expect(http.mock.calls.map(([url]) => url)).toEqual([byUuid, join, leave]));
    expect(rtc.connect).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("waits for the canceled join and its cleanup before the next admission", async () => {
    const response = Promise.withResolvers<Response>();
    const cleanupResponse = Promise.withResolvers<Response>();
    http.mockResolvedValueOnce(Response.json(meet)).mockReturnValueOnce(response.promise);
    renderCall();
    await waitFor(() => expect(http).toHaveBeenCalledTimes(2));
    const original = successfulJoin(join, http.mock.calls[1]?.[1]);
    click("workspaceCall.leave");
    act(() => {
      openWorkspaceCall(session, { topicUuid: meet.topic_uuid, meetUuid: meet.uuid });
    });
    await waitFor(() => expect(http).toHaveBeenCalledTimes(3));
    http.mockReturnValueOnce(cleanupResponse.promise);
    response.resolve(original);
    await waitFor(() => expect(http).toHaveBeenCalledTimes(4));
    expect(http.mock.calls.map(([url]) => url)).toEqual([byUuid, join, byUuid, leave]);
    expect(new Headers(http.mock.calls[3]?.[1]?.headers).get("If-Match")).toBe(
      original.headers.get("ETag"),
    );
    expect(rtc.connect).not.toHaveBeenCalled();
    cleanupResponse.resolve(new Response(null, { status: 204 }));
    await waitFor(() => expect(rtc.connect).toHaveBeenCalledOnce());
    expect(http.mock.calls.map(([url]) => url)).toEqual([byUuid, join, byUuid, leave, join]);
  });

  it("waits for the preceding leave before rejoining the same device", async () => {
    const pending = Promise.withResolvers<Response>();
    renderCall(true);
    await waitFor(() => expect(rtc.audio).toHaveBeenCalledOnce());
    http.mockReturnValueOnce(pending.promise);
    click("workspaceCall.leave");
    await waitFor(() => expect(http).toHaveBeenCalledTimes(3));
    act(() => {
      openWorkspaceCall(session, { topicUuid: meet.topic_uuid, meetUuid: meet.uuid });
    });
    await waitFor(() => expect(http).toHaveBeenCalledTimes(4));
    expect(http.mock.calls.map(([url]) => url)).toEqual([byUuid, join, leave, byUuid]);
    pending.resolve(new Response(null, { status: 204 }));
    await waitFor(() => expect(rtc.audio).toHaveBeenCalledTimes(2));
    expect(http.mock.calls.map(([url]) => url)).toEqual([byUuid, join, leave, byUuid, join]);
    expect(jsonBody(http.mock.calls[2]?.[1])).toEqual(jsonBody(http.mock.calls[4]?.[1]));
  });

  it("reports 503 from creation without attempting media or exposing the response body", async () => {
    http.mockResolvedValueOnce(Response.json({ message: "opaque server detail" }, { status: 503 }));
    renderCall(false);
    await screen.findByText(t("workspaceCall.unavailable"));
    expect(screen.queryByText("opaque server detail")).toBeNull();
    expect(rtc.connect).not.toHaveBeenCalled();
    expect(http.mock.calls.map(([url]) => url)).toEqual([collection]);
  });

  it("keeps local media alive while the SDK reconnects without a new token request", async () => {
    renderCall();
    await waitFor(() => expect(rtc.audio).toHaveBeenCalledOnce());
    act(() => {
      rtc.callbacks.get("Reconnecting")?.();
    });
    expect(screen.getByText(t("workspaceCall.reconnecting"))).toBeInTheDocument();
    act(() => {
      rtc.callbacks.get("Reconnected")?.();
    });
    expect(screen.queryByText(t("workspaceCall.reconnecting"))).toBeNull();
    expect(rtc.dispose).not.toHaveBeenCalled();
    expect(http).toHaveBeenCalledTimes(2);
  });

  it("stops a late permission grant without publishing after leaving", async () => {
    const permission = Promise.withResolvers<{ stop: ReturnType<typeof vi.fn> }>();
    rtc.audio.mockReturnValueOnce(permission.promise);
    renderCall();
    await waitFor(() => expect(rtc.audio).toHaveBeenCalledOnce());
    click("workspaceCall.leave");
    const stop = vi.fn();
    permission.resolve({ stop });
    await waitFor(() => expect(stop).toHaveBeenCalledOnce());
    expect(rtc.publish).not.toHaveBeenCalled();
  });

  it("dismisses the microphone hint on Unmute even while the device is pending", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(100, 300, 72, 52),
    );
    const user = userEvent.setup();
    const permission = Promise.withResolvers<{ stop: () => void }>();
    rtc.audio.mockRejectedValueOnce(new Error("denied")).mockReturnValueOnce(permission.promise);
    renderCall();
    await screen.findByText(t("workspaceCall.microphoneUnavailable"));
    const mic = screen.getByRole("button", { name: t("workspaceCall.unmute") });
    await user.hover(mic);
    expect(screen.getByRole("tooltip")).toHaveTextContent(
      t("workspaceCall.micShortcut", { action: t("workspaceCall.unmute") }),
    );

    await user.click(mic);
    expect(mic).toBeDisabled();
    expect(screen.queryByRole("tooltip", { hidden: true })).not.toBeInTheDocument();
    permission.resolve({ stop: vi.fn() });
    await waitFor(() => expect(mic).toHaveAccessibleName(t("workspaceCall.mute")));
    await user.click(screen.getByRole("dialog"));
    expect(screen.queryByRole("tooltip", { hidden: true })).not.toBeInTheDocument();
    await user.hover(mic);
    expect(screen.getByRole("tooltip")).toHaveTextContent(
      t("workspaceCall.micShortcut", { action: t("workspaceCall.mute") }),
    );
  });

  it("allows listening if the microphone is denied, and can retry or release it", async () => {
    const mic = { stop: vi.fn() };
    rtc.audio.mockRejectedValueOnce(new Error("denied")).mockResolvedValueOnce(mic);
    renderCall();
    await screen.findByText(t("workspaceCall.microphoneUnavailable"));
    click("workspaceCall.unmute");
    await waitFor(() => expect(rtc.publish).toHaveBeenCalledWith(mic));
    click("workspaceCall.mute");
    await waitFor(() => expect(rtc.unpublish).toHaveBeenCalledWith(mic));
    expect(mic.stop).toHaveBeenCalledOnce();
    expect(rtc.dispose).not.toHaveBeenCalled();
  });

  it("releases a failed media admission once using the original device and ETag", async () => {
    rtc.connect.mockRejectedValueOnce(new Error("RTC unreachable"));
    renderCall();
    await screen.findByText(t("workspaceCall.failed"));
    await waitFor(() => expect(http).toHaveBeenCalledTimes(3));
    const cleanupRequest = http.mock.calls[2]?.[1];
    expect(jsonBody(cleanupRequest)).toEqual(jsonBody(http.mock.calls[1]?.[1]));
    expect(new Headers(cleanupRequest?.headers).get("If-Match")).toBe(
      `"${rtc.identity.split(":")[2]}"`,
    );
    click("call.closeCall");
    expect(http.mock.calls.map(([url]) => url)).toEqual([byUuid, join, leave]);
    expect(rtc.dispose).toHaveBeenCalledOnce();
    expect(rtc.audio).not.toHaveBeenCalled();
  });

  it("rejects a different device before starting the microphone", async () => {
    http.mockImplementation((url, init) => {
      const response = successfulJoin(url, init);
      if (url === join)
        rtc.identity = [session.userUuid, crypto.randomUUID(), crypto.randomUUID()].join(":");
      return Promise.resolve(response);
    });
    renderCall();
    expect(await screen.findByText(t("workspaceCall.failed"))).toBeInTheDocument();
    expect(rtc.audio).not.toHaveBeenCalled();
  });

  it("does not send a stale leave when another client replaces this identity", async () => {
    renderCall();
    await waitFor(() => expect(rtc.audio).toHaveBeenCalledOnce());
    act(() => {
      rtc.callbacks.get("Disconnected")?.();
    });
    await screen.findByText(t("workspaceCall.disconnected"));
    click("call.closeCall");
    expect(rtc.dispose).toHaveBeenCalledOnce();
    expect(http.mock.calls.map(([url]) => url)).toEqual([byUuid, join]);
  });

  it("attaches remote audio and video, handles autoplay and detaches on removal", async () => {
    const audio = { attach: vi.fn(), detach: vi.fn() };
    const video = { attach: vi.fn(), detach: vi.fn() };
    rtc.playback = false;
    rtc.remote.set("remote", {
      identity: meet.uuid + ":" + meet.topic_uuid,
      isMicrophoneEnabled: true,
      isCameraEnabled: true,
      getTrackPublication: (media: string) =>
        media === "screen_share" ? undefined : { track: media === "camera" ? video : audio },
    });
    renderCall();
    await waitFor(() => expect(audio.attach).toHaveBeenCalledWith(expect.any(HTMLAudioElement)));
    expect(video.attach).toHaveBeenCalledWith(expect.any(HTMLVideoElement));
    click("workspaceCall.playAudio");
    expect(rtc.resume).toHaveBeenCalledOnce();
    rtc.remote.clear();
    act(() => {
      rtc.callbacks.get("ParticipantDisconnected")?.();
    });
    expect(audio.detach).toHaveBeenCalledOnce();
    expect(video.detach).toHaveBeenCalledOnce();
  });
});

it("offers the requested link again after a pending call is closed", async () => {
  const id = "12000000-0000-4000-8000-000000000002";
  const path = "/api/workspace/v1/public/calls/links/" + id + "/actions/join/invoke";
  http.mockImplementation(async (url) => {
    if (url === path.replace("/join/", "/preview/"))
      return Response.json({ allow_guests: false, project_id: session.projectId });
    if (url === path) return new Response(null, { status: 404 });
    return new Promise<Response>(() => {});
  });
  const href = session.organizationOrigin + "/public/calls/links/" + id;
  render(
    <>
      <WorkspaceCallHost />
      <ToastHost />
      <a href={href}>Next call</a>
    </>,
  );
  act(() => {
    openWorkspaceCall(session, { topicUuid: meet.topic_uuid, meetUuid: meet.uuid });
  });
  expect(fireEvent.click(screen.getByText("Next call"))).toBe(false);
  expect(screen.getByText(t("workspaceCall.incomingBusy"))).toBeVisible();
  expect(http.mock.calls.some(([url]) => url === path)).toBe(false);
  act(closeWorkspaceCall);
  fireEvent.click(
    within(screen.getByTestId("toast-host")).getByRole("button", { name: t("app.retry") }),
  );
  await waitFor(() => expect(http.mock.calls.filter(([url]) => url === path)).toHaveLength(1));
});

it("offers to restore an existing linked call while another call is connecting", async () => {
  const linkId = "12000000-0000-4000-8000-000000000001";
  const admission = "/api/workspace/v1/public/calls/links/" + linkId + "/actions/join/invoke";
  const generation = crypto.randomUUID();
  const pending = Promise.withResolvers<Response>();
  rtc.identity = "member:" + generation;
  http.mockImplementation(async (url, init) => {
    if (url === admission.replace("/join/", "/preview/"))
      return Response.json({ allow_guests: false, project_id: session.projectId });
    if (url === admission)
      return Response.json(
        { ...access, meet_uuid: meet.uuid, identity: rtc.identity, can_end: true },
        { headers: { ETag: '"' + generation + '"' } },
      );
    if (url === collection + second.uuid) return pending.promise;
    if (url === secondJoin) return successfulJoin(url, init);
    return new Response(null, { status: 204 });
  });
  render(
    <>
      <WorkspaceCallHost />
      <ToastHost />
      <a href={session.organizationOrigin + "/public/calls/links/" + linkId}>First call</a>
    </>,
  );
  const link = screen.getByText("First call");
  fireEvent.click(link);
  await waitFor(() => expect(useWorkspaceCall.getState().call?.room).toBeDefined());
  const firstRoom = useWorkspaceCall.getState().call?.room;
  act(() => {
    openWorkspaceCall(session, { topicUuid: second.topic_uuid, meetUuid: second.uuid });
  });
  expect(fireEvent.click(link)).toBe(false);
  expect(screen.getByText(t("workspaceCall.incomingBusy"))).toBeVisible();
  expect(useWorkspaceCall.getState().call?.meetUuid).toBe(second.uuid);
  pending.resolve(Response.json(second));
  await waitFor(() => expect(useWorkspaceCall.getState().call?.room).toBeDefined());
  fireEvent.click(
    within(screen.getByTestId("toast-host")).getByRole("button", { name: t("app.retry") }),
  );
  expect(useWorkspaceCall.getState().call?.room).toBe(firstRoom);
  expect(useWorkspaceCall.getState().background[0]?.meetUuid).toBe(second.uuid);
  expect(http.mock.calls.filter(([url]) => url === admission)).toHaveLength(1);
});

it("refuses a link when the target project only has another user's session", async () => {
  const other = createSession("other", {
    organizationId: session.organizationId,
    organizationOrigin: session.organizationOrigin,
    projectId: second.uuid,
  });
  useWorkspaceAuthStore.setState({ sessions: [session, other] });
  http.mockImplementation(() =>
    Promise.resolve(Response.json({ allow_guests: true, project_id: other.projectId })),
  );
  render(
    <>
      <WorkspaceCallHost />
      <a href={session.organizationOrigin + "/public/calls/links/" + meet.uuid}>Call</a>
    </>,
  );
  fireEvent.click(screen.getByText("Call"));
  await waitFor(() => expect(useWorkspaceCall.getState().call?.error).toBe("access"));
  expect(http).toHaveBeenCalledOnce();
  expect(http.mock.calls[0]?.[0]).toContain("/actions/preview/invoke");
  expect(rtc.connect).not.toHaveBeenCalled();
});

it("uses the matching project for a linked call without switching the active project", async () => {
  const target = createSession("b", {
    userUuid: session.userUuid,
    organizationId: session.organizationId,
    organizationOrigin: session.organizationOrigin,
    projectId: second.uuid,
  });
  useWorkspaceAuthStore.setState({ sessions: [session, target] });
  const linkId = "12000000-0000-4000-8000-000000000001";
  const href = session.organizationOrigin + "/public/calls/links/" + linkId;
  const admission = "/api/workspace/v1/public/calls/links/" + linkId + "/actions/join/invoke";
  const release = "/api/workspace/v1/public/calls/meets/" + meet.uuid + "/actions/leave/invoke";
  const generation = crypto.randomUUID();
  rtc.identity = "member:" + generation;
  http.mockImplementation((url) => {
    if (url === admission.replace("/join/", "/preview/"))
      return Promise.resolve(Response.json({ allow_guests: true, project_id: target.projectId }));
    if (url === admission)
      return Promise.resolve(
        Response.json(
          { ...access, meet_uuid: meet.uuid, identity: rtc.identity, can_end: true },
          { headers: { ETag: '"' + generation + '"' } },
        ),
      );
    if (url === release) return Promise.resolve(new Response(null, { status: 204 }));
    throw new Error("Unexpected request");
  });
  render(
    <>
      <WorkspaceCallHost />
      <a href={href} target="_blank" rel="noreferrer">
        Call in chat
      </a>
    </>,
  );
  const link = screen.getByText("Call in chat");
  expect(fireEvent.click(link)).toBe(false);
  await waitFor(() => expect(useWorkspaceCall.getState().call?.room).toBeDefined());
  expect(useWorkspaceCall.getState().call?.meetUuid).toBe(meet.uuid);
  const auth = (index: number) =>
    new Headers(http.mock.calls[index]?.[1]?.headers).get("Authorization");
  expect(auth(0)).toBe("Bearer " + session.accessToken);
  expect(http.mock.calls[1]?.[0]).toBe(admission);
  expect(auth(1)).toBe("Bearer " + target.accessToken);
  expect(jsonBody(http.mock.calls[1]?.[1]).join_order).toBeGreaterThan(0);
  expect(useWorkspaceAuthStore.getState().currentAccountId).toBe(session.accountId);
  act(() => {
    const { updateTokens } = useWorkspaceAuthStore.getState();
    expect(updateTokens(session.accountId, { accessToken: "selected" })).toBe(true);
    expect(updateTokens(target.accountId, { accessToken: "target" })).toBe(true);
  });
  expect(rtc.dispose).not.toHaveBeenCalled();
  expect(screen.getByText(t("workspaceCall.end"))).toBeVisible();
  expect(fireEvent.click(link)).toBe(false);
  expect(http).toHaveBeenCalledTimes(2);
  act(() => closeWorkspaceCall());
  await waitFor(() => expect(http.mock.calls[2]?.[0]).toBe(release));
  expect(auth(2)).toBe("Bearer target");
  expect(new Headers(http.mock.calls[2]?.[1]?.headers).get("If-Match")).toBe(
    '"' + generation + '"',
  );
});
