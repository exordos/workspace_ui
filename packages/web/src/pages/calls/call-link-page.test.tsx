import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { connectCallLink } from "~/applications/messenger/model/calls/call-link.model";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { t } from "~/i18n/i18n";
import { createSession, resetWorkspaceSessionScope } from "~/test/workspace-session.fixture";
import { CallLinkPage } from "./call-link-page.ui";

vi.mock("~/applications/messenger/model/calls/call-link.model", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  linkOptions: () => ({ accessToken: "fixture" }),
  connectCallLink: vi.fn(() => ({ close: vi.fn() })),
}));
const id = "04000000-0000-4000-8000-000000000004";
const session = createSession("member", {
  organizationOrigin: window.location.origin,
  projectId: "07000000-0000-4000-8000-000000000007",
});
function open() {
  return render(
    <StrictMode>
      <MemoryRouter initialEntries={["/public/calls/links/" + id]}>
        <Routes>
          <Route path="/public/calls/links/:linkUuid" element={<CallLinkPage />} />
        </Routes>
      </MemoryRouter>
    </StrictMode>,
  );
}
afterEach(() => {
  cleanup();
  resetWorkspaceSessionScope();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  window.history.replaceState({}, "", "/");
});
describe("Call link entry", () => {
  it("joins once without a form for a signed-in member and cannot auto-start again on reload", async () => {
    useWorkspaceAuthStore.setState({ sessions: [session], currentAccountId: session.accountId });
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(Response.json({ allow_guests: false, project_id: session.projectId })),
      ),
    );
    const first = open();
    await waitFor(() => expect(connectCallLink).toHaveBeenCalledTimes(1));
    expect(connectCallLink).toHaveBeenCalledWith(
      id,
      expect.objectContaining({ accountId: session.accountId }),
      undefined,
      expect.any(Function),
      expect.any(Function),
    );
    expect(screen.queryByRole("textbox")).toBeNull();
    first.unmount();
    open();
    await screen.findByText(t("workspaceCall.left"));
    expect(connectCallLink).toHaveBeenCalledTimes(1);
  });
  it("offers sign-in alone on a restricted link", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(Response.json({ allow_guests: false }))),
    );
    open();
    await screen.findByText(t("workspaceCall.loginRequired"));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(connectCallLink).not.toHaveBeenCalled();
  });
  it("checks guest policy without starting a call until a name is submitted", async () => {
    const request = vi.fn(() => Promise.resolve(Response.json({ allow_guests: true })));
    vi.stubGlobal("fetch", request);
    open();
    const field = await screen.findByRole("textbox");
    expect(request).toHaveBeenCalledWith(
      "/api/workspace/v1/public/calls/links/" + id + "/actions/preview/invoke",
      expect.objectContaining({ method: "GET" }),
    );
    const join = screen.getByRole("button", { name: t("workspaceCall.asGuest") });
    expect(join).toBeDisabled();
    expect(connectCallLink).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: "Alex" } });
    fireEvent.click(screen.getByRole("button", { name: t("workspaceCall.enableCamera") }));
    fireEvent.click(join);
    expect(connectCallLink).toHaveBeenCalledWith(
      id,
      null,
      { name: "Alex", camera: true, microphone: false },
      expect.any(Function),
      expect.any(Function),
    );
  });
  it("does not submit a link to a different organization", async () => {
    useWorkspaceAuthStore.setState({
      sessions: [{ ...session, organizationOrigin: "https://other.invalid" }],
      currentAccountId: session.accountId,
    });
    open();
    await screen.findByText(t("workspaceCall.loginRequired"));
    expect(connectCallLink).not.toHaveBeenCalled();
  });
});
