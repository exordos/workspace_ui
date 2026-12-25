import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyWorkspaceCallInvite,
  refreshWorkspaceCallInvites,
  useWorkspaceCallInvites,
} from "~/applications/messenger/model/calls/workspace-call-invites.model";
import {
  useWorkspaceCall,
  type WorkspaceCallView,
} from "~/applications/messenger/model/calls/workspace-call.model";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { useSettingsStore } from "~/features/settings/settings.model";
import { t } from "~/i18n/i18n";
import type * as Users from "~/modules/users/users";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
import type { WorkspaceCallInvite } from "~/shared/api/workspace-calls.api";
import { playNotificationSound } from "~/shared/lib/notification-sound";
import { createSession, resetWorkspaceSessionScope } from "~/test/workspace-session.fixture";
import { WorkspaceCallHistory, WorkspaceCallInvitesHost } from "./workspace-call-incoming.ui";
import { WorkspaceCallDialog, WorkspaceCallHost } from "./workspace-call.ui";

const session = createSession("invites", {
  projectId: "10000000-0000-4000-8000-000000000001",
  userUuid: "10000000-0000-4000-8000-000000000002",
});
const ownerKey = workspaceRuntimeOwnerKey(session);
const caller = "10000000-0000-4000-8000-000000000003";
const teammate = "10000000-0000-4000-8000-000000000004";
const other = "10000000-0000-4000-8000-000000000005";
const meet = "10000000-0000-4000-8000-000000000006";
const inviteId = "10000000-0000-4000-8000-000000000007";
const api = "/api/workspace/v1/calls/invites/";
const http = vi.fn<typeof fetch>();
const people = Object.fromEntries(
  [
    [session.userUuid, "Me"],
    [caller, "Alex"],
    [teammate, "Kim"],
    [other, "Ben"],
  ].map(([uuid, name]) => [uuid, { uuid, displayName: name, username: name, status: "active" }]),
);

vi.mock("~/shared/lib/notification-sound", () => ({ playNotificationSound: vi.fn() }));
vi.mock("~/modules/users/users", async (original) => ({
  ...(await original<typeof Users>()),
  useUsersOwnerKey: () => ownerKey,
  useUsersById: () => people,
  useUserById: (id: string, owner: string) => (owner === ownerKey ? people[id] : undefined),
}));

function invitation(input: Partial<WorkspaceCallInvite> = {}): WorkspaceCallInvite {
  return {
    uuid: inviteId,
    projectId: session.projectId,
    meetUuid: meet,
    inviterUuid: caller,
    inviteeUuid: session.userUuid,
    status: "ringing",
    canJoin: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ringUntil: new Date(Date.now() + 30000).toISOString(),
    ...input,
  };
}

function dto(item: WorkspaceCallInvite) {
  return {
    uuid: item.uuid,
    project_id: item.projectId,
    meet_uuid: item.meetUuid,
    inviter_uuid: item.inviterUuid,
    invitee_uuid: item.inviteeUuid,
    status: item.status,
    can_join: item.canJoin,
    created_at: item.createdAt,
    updated_at: item.updatedAt,
    ring_until: item.ringUntil,
  };
}

function connected() {
  const view: WorkspaceCallView = {
    topicUuid: "topic",
    meetUuid: meet,
    canInvite: true,
    ownerKey,
    title: "Team",
    connectedAt: Date.now(),
    room: {
      participants: [session.userUuid, caller].map((id, index) => ({
        identity: id,
        userUuid: id,
        local: index === 0,
        speaking: false,
        microphone: true,
      })),
      audioBlocked: false,
      canShareScreen: true,
      pending: [],
      unavailable: [],
      reconnecting: false,
    },
  };
  useWorkspaceCall.setState({ call: view });
  return view;
}

beforeEach(() => {
  useWorkspaceAuthStore.setState({
    sessions: [session],
    currentAccountId: session.accountId,
    runtimeGeneration: 1,
  });
  http.mockImplementation(() => Promise.resolve(Response.json([])));
  vi.stubGlobal("fetch", http);
});

afterEach(() => {
  cleanup();
  useWorkspaceCall.setState({ call: null, background: [], minimized: false });
  useSettingsStore.setState({ notificationSound: "default" });
  resetWorkspaceSessionScope();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("call invitations", () => {
  it("keeps simultaneous callers individually visible while playing only one ringtone", () => {
    const first = invitation();
    const second = invitation({
      uuid: crypto.randomUUID(),
      meetUuid: crypto.randomUUID(),
      inviterUuid: teammate,
    });
    applyWorkspaceCallInvite(session, first);
    applyWorkspaceCallInvite(session, second);
    render(<WorkspaceCallInvitesHost />);
    expect(screen.getAllByRole("button", { name: t("call.accept") })).toHaveLength(2);
    expect(screen.getByText("Alex")).toBeVisible();
    expect(screen.getByText("Kim")).toBeVisible();
    expect(playNotificationSound).toHaveBeenCalledOnce();
    act(() => applyWorkspaceCallInvite(session, { ...first, status: "cancelled", canJoin: false }));
    expect(screen.queryByText("Alex")).toBeNull();
    expect(screen.getByText("Kim")).toBeVisible();
    expect(playNotificationSound).toHaveBeenCalledOnce();
  });

  it("does not revive a cancelled invitation from an earlier in-flight list response", async () => {
    const old = invitation();
    const pending = Promise.withResolvers<Response>();
    http.mockReturnValueOnce(pending.promise);
    const loading = refreshWorkspaceCallInvites(session);
    await waitFor(() => expect(http).toHaveBeenCalled());
    applyWorkspaceCallInvite(session, { ...old, status: "cancelled", canJoin: false });
    pending.resolve(Response.json([dto(old)]));
    await loading;
    expect(useWorkspaceCallInvites.getState().items).toMatchObject([
      { uuid: old.uuid, status: "cancelled", canJoin: false },
    ]);
  });

  it("does not show a retry for an older history failure after a successful reload", async () => {
    const slow = Promise.withResolvers<Response>();
    http.mockReturnValueOnce(slow.promise);
    const initial = refreshWorkspaceCallInvites(session);
    await waitFor(() => expect(http).toHaveBeenCalledOnce());
    await refreshWorkspaceCallInvites(session);
    slow.resolve(new Response(null, { status: 503 }));
    await initial;
    render(<WorkspaceCallHistory />);
    expect(screen.queryByRole("button", { name: t("workspaceCall.history") })).toBeNull();
  });

  it("orders same-millisecond attempts with the precision of Workspace timestamps", () => {
    const old = invitation({ status: "missed", createdAt: "2026-01-01T10:00:00.123101Z" });
    const latest = invitation({
      uuid: crypto.randomUUID(),
      createdAt: "2026-01-01T10:00:00.123987Z",
    });
    applyWorkspaceCallInvite(session, old);
    applyWorkspaceCallInvite(session, latest);
    render(<WorkspaceCallInvitesHost />);
    expect(screen.getByText(t("call.incomingCall"))).toBeVisible();
  });

  it("observes a teammate's new ringing tile and removes it when their invite is cancelled", async () => {
    vi.useFakeTimers();
    connected();
    const ringing = invitation({ inviteeUuid: teammate });
    let active = false;
    http.mockImplementation((url) =>
      Promise.resolve(
        Response.json(
          active && typeof url === "string" && url.includes("status=ringing") ? [dto(ringing)] : [],
        ),
      ),
    );
    await act(async () => {
      render(
        <>
          <WorkspaceCallInvitesHost />
          <WorkspaceCallHost />
        </>,
      );
      await Promise.resolve();
    });
    expect(screen.queryByText(t("workspaceCall.ringing"))).toBeNull();
    active = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5100);
    });
    expect(screen.getByText(t("workspaceCall.ringing"))).toBeVisible();
    expect(playNotificationSound).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("button", { name: t("workspaceCall.cancelInvite", { name: "Kim" }) }),
    ).toBeNull();
    active = false;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5100);
    });
    expect(screen.queryByText(t("workspaceCall.ringing"))).toBeNull();
  });

  it("keeps a teammate available to reinvite when a stale ringing poll arrives last", async () => {
    vi.useFakeTimers();
    connected();
    const ringing = invitation({ inviteeUuid: teammate });
    const slow = Promise.withResolvers<Response>();
    let polls = 0;
    http.mockImplementation(async (url) => {
      if (typeof url !== "string" || !url.includes("status=ringing")) return Response.json([]);
      polls++;
      if (polls === 1) return Response.json([dto(ringing)]);
      if (polls === 2) return slow.promise;
      return Response.json([]);
    });
    await act(async () => {
      render(
        <>
          <WorkspaceCallInvitesHost />
          <WorkspaceCallHost />
        </>,
      );
      await Promise.resolve();
    });
    expect(screen.getByText(t("workspaceCall.ringing"))).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(polls).toBe(2);
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });
    expect(polls).toBe(3);
    expect(screen.queryByText(t("workspaceCall.ringing"))).toBeNull();
    await act(async () => {
      slow.resolve(Response.json([dto(ringing)]));
      await slow.promise;
    });
    expect(screen.queryByText(t("workspaceCall.ringing"))).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: t("workspaceCall.invitePeople") }));
    expect(screen.getByRole("checkbox", { name: /Kim/ })).toBeEnabled();
  });

  it("recovers incoming calls on startup and declines exactly the selected invitation", async () => {
    const item = invitation();
    http.mockImplementation((url, init) => {
      if (init?.method === "POST") return Promise.resolve(new Response(null, { status: 204 }));
      expect(url).toContain("invitee_uuid=" + session.userUuid);
      return Promise.resolve(Response.json([dto(item)]));
    });
    render(<WorkspaceCallInvitesHost />);
    expect(await screen.findByText("Alex")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: t("call.decline") }));
    await waitFor(() => expect(screen.queryByText(t("call.incomingCall"))).toBeNull());
    expect(
      http.mock.calls.filter(([, init]) => init?.method === "POST").map(([url]) => url),
    ).toEqual([api + item.uuid + "/actions/decline/invoke"]);
    expect(playNotificationSound).toHaveBeenCalledOnce();
  });

  it("does not re-ring for duplicates or delayed ringing after acceptance on another device", async () => {
    vi.useFakeTimers();
    const item = invitation();
    await act(async () => {
      render(<WorkspaceCallInvitesHost />);
      await Promise.resolve();
    });
    act(() => applyWorkspaceCallInvite(session, item));
    act(() => applyWorkspaceCallInvite(session, { ...item }));
    expect(playNotificationSound).toHaveBeenCalledOnce();
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(playNotificationSound).toHaveBeenCalledTimes(2);
    act(() => applyWorkspaceCallInvite(session, { ...item, status: "accepted" }));
    act(() => applyWorkspaceCallInvite(session, item));
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(playNotificationSound).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(t("call.incomingCall"))).toBeNull();
  });

  it("lets the current user retry a failed initial history load and join a missed call", async () => {
    http.mockRejectedValue(new Error("offline"));
    render(
      <>
        <WorkspaceCallInvitesHost />
        <WorkspaceCallHistory />
      </>,
    );
    fireEvent.click(await screen.findByRole("button", { name: t("workspaceCall.history") }));
    const retry = await screen.findByRole("button", { name: t("app.retry") });
    expect(screen.queryByText(t("workspaceCall.noInvites"))).toBeNull();
    http.mockResolvedValueOnce(Response.json([dto(invitation({ status: "missed" }))]));
    fireEvent.click(retry);
    expect(await screen.findByRole("button", { name: t("workspaceCall.join") })).toBeEnabled();
    expect(screen.queryByRole("button", { name: t("app.retry") })).toBeNull();
  });

  it("expires offline without declining, honors muted settings and keeps missed calls available", async () => {
    vi.useFakeTimers();
    useSettingsStore.setState({ notificationSound: "none" });
    http.mockRejectedValue(new Error("offline"));
    const item = invitation();
    await act(async () => {
      render(
        <>
          <WorkspaceCallInvitesHost />
          <WorkspaceCallHistory />
        </>,
      );
      await Promise.resolve();
    });
    act(() => applyWorkspaceCallInvite(session, item));
    expect(screen.getByText("Alex")).toBeVisible();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30001);
    });
    expect(screen.queryByText(t("call.incomingCall"))).toBeNull();
    expect(playNotificationSound).not.toHaveBeenCalled();
    expect(http.mock.calls.every(([, init]) => init?.method !== "POST")).toBe(true);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: t("workspaceCall.history") }));
      await Promise.resolve();
    });
    expect(screen.getByText(t("workspaceCall.missed"))).toBeVisible();
    expect(screen.getByRole("button", { name: t("workspaceCall.join") })).toBeEnabled();
  });

  it("keeps earlier joinable attempts after a new invitation and disables closed meetings", () => {
    const older = invitation({
      status: "missed",
      createdAt: new Date(Date.now() - 60000).toISOString(),
    });
    const next = invitation({ uuid: crypto.randomUUID(), status: "accepted" });
    applyWorkspaceCallInvite(session, older);
    applyWorkspaceCallInvite(session, next);
    render(<WorkspaceCallHistory />);
    fireEvent.click(screen.getByRole("button", { name: t("workspaceCall.history") }));
    expect(screen.getByRole("button", { name: t("workspaceCall.join") })).toBeVisible();
    expect(screen.getByRole("button", { name: t("workspaceCall.rejoin") })).toBeVisible();
    act(() => applyWorkspaceCallInvite(session, { ...older, canJoin: false }));
    expect(screen.queryByRole("button", { name: t("workspaceCall.join") })).toBeNull();
    expect(screen.getByText(t("workspaceCall.unavailableInvite"))).toBeVisible();
  });

  it("drops stale loads on logout and ignores other projects and unrelated users", async () => {
    applyWorkspaceCallInvite(session, invitation({ projectId: crypto.randomUUID() }));
    applyWorkspaceCallInvite(session, invitation({ inviteeUuid: other }));
    expect(useWorkspaceCallInvites.getState().items).toHaveLength(0);
    const response = Promise.withResolvers<Response>();
    http.mockReturnValueOnce(response.promise);
    const refreshing = refreshWorkspaceCallInvites(session);
    await waitFor(() => expect(http).toHaveBeenCalled());
    resetWorkspaceSessionScope();
    response.resolve(Response.json([dto(invitation())]));
    await refreshing;
    expect(useWorkspaceCallInvites.getState().items).toHaveLength(0);
  });

  it.each(["enableCamera", "mute", "shareScreen", "hold", "invitePeople", "leave"])(
    "dismisses the %s hint on activation without waiting for pointer exit",
    (action) => {
      vi.stubGlobal("navigator", { mediaDevices: { getDisplayMedia: vi.fn() } });
      render(
        <WorkspaceCallDialog
          call={connected()}
          title="Team"
          onLeave={vi.fn()}
          onToggle={vi.fn()}
          onHold={vi.fn()}
          onMinimize={vi.fn()}
          onRetry={vi.fn()}
          onResumeAudio={vi.fn()}
        />,
      );
      const button = screen.getByRole("button", { name: t("workspaceCall." + action) });
      fireEvent.pointerEnter(button);
      expect(button).toHaveAttribute("aria-describedby");
      fireEvent.click(button);
      expect(screen.queryByRole("tooltip", { hidden: true })).not.toBeInTheDocument();
    },
  );

  it("closes only the picker when Escape arrives as the invite dialog takes focus", async () => {
    const leave = vi.fn();
    const minimize = vi.fn();
    render(
      <WorkspaceCallDialog
        call={connected()}
        title="Team"
        onLeave={leave}
        onToggle={vi.fn()}
        onHold={vi.fn()}
        onMinimize={minimize}
        onRetry={vi.fn()}
        onResumeAudio={vi.fn()}
      />,
    );
    const invite = screen.getByRole("button", { name: t("workspaceCall.invitePeople") });
    const escape = vi.fn(() => fireEvent.keyDown(document, { key: "Escape" }));
    document.addEventListener("focusin", escape, { once: true });
    try {
      fireEvent.click(invite);
      expect(escape).toHaveBeenCalledOnce();
      expect(leave).not.toHaveBeenCalled();
      await waitFor(() => expect(screen.queryByRole("checkbox", { name: /Kim/ })).toBeNull());
      expect(minimize).not.toHaveBeenCalled();
      fireEvent.keyDown(document, { key: "Escape" });
      expect(minimize).toHaveBeenCalledOnce();
      expect(leave).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener("focusin", escape);
    }
  });

  it("invites multiple project users outside the room and cancels one pending tile only", async () => {
    connected();
    const created: WorkspaceCallInvite[] = [];
    http.mockImplementation((url, init) => {
      if (url === api && init?.method === "POST" && typeof init.body === "string") {
        const body = JSON.parse(init.body) as Record<string, string>;
        const item = invitation({
          uuid: body.uuid,
          inviterUuid: session.userUuid,
          inviteeUuid: body.invitee_uuid,
          meetUuid: body.meet_uuid,
        });
        created.push(item);
        return Promise.resolve(Response.json(dto(item)));
      }
      return Promise.resolve(new Response(null, { status: 204 }));
    });
    render(<WorkspaceCallHost />);
    fireEvent.click(screen.getByRole("button", { name: t("workspaceCall.invitePeople") }));
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);
    fireEvent.click(screen.getByRole("checkbox", { name: /Kim/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Ben/ }));
    fireEvent.click(screen.getByRole("button", { name: t("workspaceCall.invite") + " (2)" }));
    await waitFor(() => expect(screen.getAllByText(t("workspaceCall.ringing"))).toHaveLength(2));
    expect(new Set(created.map((item) => item.inviteeUuid))).toEqual(new Set([teammate, other]));
    expect(created.every((item) => item.meetUuid === meet)).toBe(true);
    const label = t("workspaceCall.cancelInvite", { name: "Kim" });
    fireEvent.click(screen.getByRole("button", { name: label }));
    await waitFor(() => expect(screen.queryByRole("button", { name: label })).toBeNull());
    expect(
      screen.getByRole("button", { name: t("workspaceCall.cancelInvite", { name: "Ben" }) }),
    ).toBeVisible();
    expect(http.mock.calls.at(-1)?.[0]).toBe(
      api + created.find((item) => item.inviteeUuid === teammate)?.uuid + "/actions/cancel/invoke",
    );
  });
});
