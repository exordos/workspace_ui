import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { t } from "~/i18n/i18n";
import {
  resetWorkspaceSessionScope,
  setWorkspaceSessionScope,
} from "~/test/workspace-session.fixture";
import { CallLinks } from "./call-links.ui";

afterEach(() => {
  resetWorkspaceSessionScope();
  vi.unstubAllGlobals();
});

it("waits for a retried list before allowing another create or revoke", async () => {
  const { sessionA } = setWorkspaceSessionScope();
  const link = {
    uuid: "10000000-0000-4000-8000-000000000001",
    owner_user_uuid: "10000000-0000-4000-8000-000000000002",
    project_id: sessionA.projectId,
    created_at: "2026-01-01T10:00:00Z",
    allow_guests: true,
  };
  let refresh!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    refresh = resolve;
  });
  const http = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json([link]))
    .mockResolvedValueOnce(Response.json({}, { status: 400 }))
    .mockReturnValueOnce(pending);
  vi.stubGlobal("fetch", http);
  render(<CallLinks />);
  const create = screen.getByText(t("workspaceCall.createLink")).closest("button");
  const revoke = await screen.findByText(t("workspaceCall.revoke"));
  fireEvent.click(create!);
  fireEvent.click(await screen.findByText(t("app.retry")));
  expect(create).toBeDisabled();
  expect(revoke.closest("button")).toBeDisabled();
  await act(async () => {
    refresh(Response.json([link]));
    await pending;
  });
  expect(create).toBeEnabled();
  expect(screen.getByText(t("workspaceCall.revoke")).closest("button")).toBeEnabled();
});
