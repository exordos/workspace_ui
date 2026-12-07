import { screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { setLocale } from "~/i18n/i18n";
import { renderWithProviders } from "~/test/render";
import { CalendarPage } from "./calendar-page.ui";

const owner = {
  accountId: "calendar-owner",
  instanceId: "calendar-instance",
  organizationId: "calendar.example.test",
  organizationOrigin: "https://calendar.example.test",
  projectId: "11111111-1111-4111-8111-111111111111",
  userUuid: "22222222-2222-4222-8222-222222222222",
};

const calendar = {
  uuid: "33333333-3333-4333-8333-333333333333",
  name: "My calendar",
  primary: true,
  read_only: false,
};

function installCalendarApi() {
  const fetchImpl = vi.fn<typeof fetch>((input) => {
    const url = new URL(input instanceof Request ? input.url : input, owner.organizationOrigin);
    if (url.pathname.endsWith("/calendar/calendars/"))
      return Promise.resolve(Response.json([calendar]));
    if (url.pathname.endsWith("/calendar/events/")) return Promise.resolve(Response.json([]));
    if (url.pathname.endsWith("/external_accounts/")) return Promise.resolve(Response.json([]));
    throw new Error(`Unexpected request path: ${url.pathname}`);
  });
  vi.stubGlobal("fetch", fetchImpl);
  return fetchImpl;
}

describe("CalendarPage", () => {
  beforeEach(() => {
    setLocale("en");
    window.localStorage.clear();
    useWorkspaceAuthStore.getState().setSession({
      ...owner,
      login: "calendar-owner@example.test",
      accessToken: "fixture-access-token",
      expiresAtMs: Date.now() + 3_600_000,
      profile: {
        uuid: owner.userUuid,
        username: "calendar-owner",
        firstName: null,
        lastName: null,
        email: null,
      },
    });
  });

  afterEach(() => {
    useWorkspaceAuthStore.getState().clear();
    vi.unstubAllGlobals();
  });

  it.each([
    "/calendar",
    "/org/calendar.example.test/calendar",
    "/webview/calendar",
    "/webview/org/calendar.example.test/calendar",
  ])("opens the native calendar under the selected account on %s", async (path) => {
    const fetchImpl = installCalendarApi();
    const { container } = renderWithProviders(<CalendarPage />, { route: path });
    expect(await screen.findByRole("checkbox", { name: "My calendar" })).toBeVisible();
    expect(screen.getByRole("region", { name: "Calendar" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Create meeting" })).toBeEnabled();
    expect(container.querySelector("iframe")).toBeNull();
    expect(fetchImpl).toHaveBeenCalled();
  });

  it("rejects an explicit route for a different organization before taking a request context", () => {
    const fetchImpl = installCalendarApi();
    renderWithProviders(<CalendarPage />, { route: "/org/other.example.test/calendar" });
    expect(screen.queryByRole("region", { name: "Calendar" })).not.toBeInTheDocument();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
