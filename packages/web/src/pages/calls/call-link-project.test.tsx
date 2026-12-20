import "fake-indexeddb/auto";
import { webcrypto } from "node:crypto";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { t } from "~/i18n/i18n";
import { createSession, resetWorkspaceSessionScope } from "~/test/workspace-session.fixture";
import { CallLinkPage } from "./call-link-page.ui";

const mocks = vi.hoisted(() => ({
  connect: vi.fn(),
  close: vi.fn(),
  device: vi.fn(() => Promise.resolve({ deviceId: "06000000-0000-4000-8000-000000000006" })),
}));
vi.mock("~/applications/messenger/model/crypto/chat-crypto-resources.lib", () => ({
  ensureChatDeviceIdentity: mocks.device,
}));
vi.mock("~/applications/messenger/model/calls/workspace-call-room.lib", () => ({
  createWorkspaceCallRoom: (update: (state: { participants: [] }) => void) => {
    update({ participants: [] });
    return mocks;
  },
}));
vi.mock("~/applications/messenger/features/calls/workspace-call.ui", () => ({
  WorkspaceCallDialog: ({ onLeave, onEnd }: { onLeave: () => void; onEnd?: () => void }) => (
    <>
      <button onClick={onLeave}>leave</button>
      {onEnd && <button onClick={onEnd}>end</button>}
    </>
  ),
  RemoteAudio: () => null,
}));

const a = createSession("a", {
  organizationOrigin: window.location.origin,
  projectId: "01000000-0000-4000-8000-000000000001",
});
const b = createSession("b", {
  organizationId: a.organizationId,
  organizationOrigin: a.organizationOrigin,
  userUuid: a.userUuid,
  projectId: "02000000-0000-4000-8000-000000000002",
});
const link = "03000000-0000-4000-8000-000000000003";
const meet = "04000000-0000-4000-8000-000000000004";
const generation = "05000000-0000-4000-8000-000000000005";

function open(sessions = [a, b], delay?: { join: Promise<void>; leave: Promise<void> }) {
  vi.stubGlobal("crypto", webcrypto);
  useWorkspaceAuthStore.setState({ sessions, currentAccountId: a.accountId });
  const requests: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (url, init) => {
      const auth = new Headers(init?.headers).get("Authorization");
      const action = (url instanceof Request ? url.url : url.toString())
        .split("/actions/")[1]
        ?.split("/")[0];
      requests.push(action + " " + auth);
      if (action === "preview")
        return Response.json({ allow_guests: true, project_id: b.projectId });
      if (auth !== "Bearer " + b.accessToken) return new Response(null, { status: 404 });
      if (action === "join" && requests.length === 2) await delay?.join;
      if (action === "leave") await delay?.leave;
      if (action === "join")
        return Response.json(
          {
            rtc_url: "wss://rtc.example.invalid",
            access_token: "fixture",
            identity: "member:" + generation,
            can_end: true,
            meet_uuid: meet,
          },
          { headers: { ETag: '"' + generation + '"' } },
        );
      return new Response(null, { status: 204 });
    }),
  );
  render(
    <StrictMode>
      <MemoryRouter initialEntries={["/public/calls/links/" + link]}>
        <Routes>
          <Route path="/public/calls/links/:linkUuid" element={<CallLinkPage />} />
        </Routes>
      </MemoryRouter>
    </StrictMode>,
  );
  return requests;
}

afterEach(() => {
  cleanup();
  resetWorkspaceSessionScope();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  window.history.replaceState({}, "", "/");
});

describe("Call link project selection", () => {
  it.each(["leave", "end"])(
    "uses B for the device, join and %s while keeping A selected",
    async (action) => {
      const requests = open();
      await waitFor(() => expect(mocks.connect).toHaveBeenCalledTimes(1));
      expect(mocks.device).toHaveBeenCalledWith(
        expect.objectContaining({ accountId: b.accountId }),
        expect.any(Function),
      );
      expect(screen.queryByRole("textbox")).toBeNull();
      fireEvent.click(screen.getByText(action));
      if (action === "end")
        fireEvent.click(await screen.findByRole("button", { name: t("workspaceCall.end") }));
      await waitFor(() =>
        expect(requests).toEqual([
          "preview Bearer " + a.accessToken,
          "join Bearer " + b.accessToken,
          action + " Bearer " + b.accessToken,
        ]),
      );
      expect(useWorkspaceAuthStore.getState().currentAccountId).toBe(a.accountId);
    },
  );
  it("orders re-entry before a cancelled response and leaves only the stale grant", async () => {
    let reply!: () => void;
    let left!: () => void;
    const join = new Promise<void>((resolve) => {
      reply = resolve;
    });
    const leave = new Promise<void>((resolve) => {
      left = resolve;
    });
    const requests = open([a, b], { join, leave });
    const actions = () => requests.map((r) => r.split(" ")[0]);
    try {
      await waitFor(() => expect(actions()).toEqual(["preview", "join"]));
      fireEvent.click(screen.getByText("leave"));
      fireEvent.click(await screen.findByText(t("workspaceCall.linkStart")));
      await waitFor(() => expect(mocks.connect).toHaveBeenCalledTimes(1));
      expect(actions()).toEqual(["preview", "join", "join"]);
      const bodies = vi
        .mocked(fetch)
        .mock.calls.slice(1)
        .map(([, init]) => JSON.parse(init?.body as string));
      expect(bodies[1].device_uuid).toBe(bodies[0].device_uuid);
      expect(bodies[1].join_order).toBeGreaterThan(bodies[0].join_order);
      await act(async () => {
        reply();
        await join;
      });
      await waitFor(() => expect(actions()).toContain("leave"));
      expect(actions()).toEqual(["preview", "join", "join", "leave"]);
      await act(async () => {
        left();
        await leave;
      });
      await waitFor(() => expect(mocks.connect).toHaveBeenCalledTimes(1));
      expect(actions()).toEqual(["preview", "join", "join", "leave"]);
    } finally {
      reply();
      left();
    }
  });
  it("keeps the call on credential refresh and closes when the target login ends", async () => {
    const requests = open();
    await waitFor(() => expect(mocks.connect).toHaveBeenCalledTimes(1));
    act(() => {
      useWorkspaceAuthStore.setState({
        sessions: [
          { ...a, profile: { ...a.profile, firstName: "Changed" } },
          { ...b, accessToken: "refreshed", incarnationGeneration: 1, runtimeGeneration: 2 },
        ],
      });
    });
    expect(mocks.close).not.toHaveBeenCalled();
    act(() => {
      useWorkspaceAuthStore.setState({ sessions: [a] });
    });
    await screen.findByText(t("workspaceCall.loginRequired"));
    expect(mocks.close).toHaveBeenCalledTimes(1);
    expect(requests).toEqual(["preview Bearer " + a.accessToken, "join Bearer " + b.accessToken]);
    expect(useWorkspaceAuthStore.getState().currentAccountId).toBe(a.accountId);
  });
  it("does not borrow a different user's session or send the link to another server", async () => {
    const requests = open([
      a,
      { ...b, userUuid: "someone-else" },
      { ...b, accountId: "foreign", organizationOrigin: "https://other.invalid" },
    ]);
    await screen.findByText(t("workspaceCall.loginRequired"));
    expect(requests).toEqual(["preview Bearer " + a.accessToken]);
    expect(mocks.device).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});
