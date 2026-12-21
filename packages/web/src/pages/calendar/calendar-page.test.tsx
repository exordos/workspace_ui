import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { setLocale } from "~/i18n/i18n";
import { moveLocalDay, startOfLocalWeek } from "~/shared/lib/local-calendar-date.lib";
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

function installCalendarApi(
  readEvents?: (url: URL, init?: RequestInit) => Promise<Response> | undefined,
) {
  const fetchImpl = vi.fn<typeof fetch>((input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, owner.organizationOrigin);
    if (url.pathname.endsWith("/calendar/calendars/"))
      return Promise.resolve(Response.json([calendar]));
    if (url.pathname.endsWith("/calendar/events/")) {
      return readEvents?.(url, init) ?? Promise.resolve(Response.json([]));
    }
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

  it.each(["/calendar", "/org/calendar.example.test/calendar"])(
    "opens the native calendar under the selected account on %s",
    async (path) => {
      const fetchImpl = installCalendarApi();
      const { container } = renderWithProviders(<CalendarPage />, { route: path });
      expect(await screen.findByRole("checkbox", { name: "My calendar" })).toBeVisible();
      expect(screen.getByRole("region", { name: "Calendar" })).toBeVisible();
      expect(screen.getByRole("button", { name: "Create meeting" })).toBeEnabled();
      expect(container.querySelector("iframe")).toBeNull();
      expect(fetchImpl).toHaveBeenCalled();
    },
  );

  it("uses chat width limits for the left panel and keeps the agenda independent", async () => {
    vi.stubGlobal("innerWidth", 2100);
    installCalendarApi();
    renderWithProviders(<CalendarPage />, { route: "/calendar" });
    const slider = await screen.findByRole("slider", { name: "Resize calendars panel" });
    expect(slider).toHaveAttribute("aria-valuenow", "252");
    expect(slider).toHaveAttribute("aria-valuemin", "252");
    expect(slider).toHaveAttribute("aria-valuemax", "720");
    fireEvent.keyDown(slider, { key: "End" });
    expect(localStorage.getItem("workspace-calendar-sidebar-left-width")).toBe("720");
    const right = screen.getByRole("slider", { name: "Resize events panel", hidden: true });
    expect(right).toHaveAttribute("aria-valuemin", "208");
    expect(right).toHaveAttribute("aria-valuemax", "600");
  });

  it("releases only the week that leaves the data window when navigating", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const activeWeek = startOfLocalWeek(new Date());
    function holdWeek(offset: number) {
      const start = moveLocalDay(activeWeek, offset);
      const signals: AbortSignal[] = [];
      return {
        from: start.toISOString(),
        to: moveLocalDay(start, 7).toISOString(),
        response: Promise.withResolvers<Response>(),
        signals,
      };
    }
    const evicted = holdWeek(-14);
    const retained = holdWeek(14);
    const weeks = [evicted, retained];
    installCalendarApi((url, init) => {
      const week = weeks.find(
        ({ from, to }) =>
          url.searchParams.get("ends_after") === from &&
          url.searchParams.get("starts_before") === to,
      );
      if (week && init?.signal) week.signals.push(init.signal);
      return week?.response.promise;
    });

    try {
      renderWithProviders(<CalendarPage />, { route: "/calendar" });
      await waitFor(() => {
        expect(evicted.signals).toHaveLength(1);
        expect(retained.signals).toHaveLength(1);
      });
      expect(evicted.signals[0]?.aborted).toBe(false);
      expect(retained.signals[0]?.aborted).toBe(false);

      fireEvent.click(screen.getByRole("button", { name: "Next period" }));

      await waitFor(() => expect(evicted.signals[0]?.aborted).toBe(true));
      expect(retained.signals).toHaveLength(1);
      expect(retained.signals[0]?.aborted).toBe(false);
    } finally {
      await act(async () => {
        for (const week of weeks) week.response.resolve(Response.json([]));
        await Promise.all(weeks.map(({ response }) => response.promise));
      });
      vi.useRealTimers();
    }
  });

  it("resizes calendar sidebars independently and restores their widths", async () => {
    installCalendarApi();
    const { unmount } = renderWithProviders(<CalendarPage />, { route: "/calendar" });
    await screen.findByRole("checkbox", { name: "My calendar" });
    const left = screen.getByRole("slider", { name: "Resize calendars panel" });
    const right = screen.getByRole("slider", { name: "Resize events panel" });
    expect(left).toHaveAttribute("aria-valuenow", "240");
    expect(right).toHaveAttribute("aria-valuenow", "315");
    const initialLeft = Number(left.getAttribute("aria-valuenow"));
    const initialRight = Number(right.getAttribute("aria-valuenow"));
    fireEvent(left, new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 300 }));
    fireEvent(window, new MouseEvent("pointermove", { clientX: 330 }));
    fireEvent(window, new MouseEvent("pointerup"));
    expect(left).toHaveAttribute("aria-valuenow", String(initialLeft + 30));
    fireEvent(right, new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 700 }));
    fireEvent(window, new MouseEvent("pointermove", { clientX: 670 }));
    fireEvent(window, new MouseEvent("pointerup"));
    expect(right).toHaveAttribute("aria-valuenow", String(initialRight + 30));
    fireEvent.keyDown(left, { key: "End" });
    fireEvent.keyDown(right, { key: "Home" });
    expect(left).toHaveAttribute("aria-valuenow", left.getAttribute("aria-valuemax"));
    expect(right).toHaveAttribute("aria-valuenow", "208");
    const savedLeft = left.getAttribute("aria-valuenow");
    unmount();
    renderWithProviders(<CalendarPage />, { route: "/calendar" });
    expect(screen.getByRole("slider", { name: "Resize calendars panel" })).toHaveAttribute(
      "aria-valuenow",
      savedLeft,
    );
    expect(screen.getByRole("slider", { name: "Resize events panel" })).toHaveAttribute(
      "aria-valuenow",
      "208",
    );
  });

  it("rejects an explicit route for a different organization before taking a request context", () => {
    const fetchImpl = installCalendarApi();
    renderWithProviders(<CalendarPage />, { route: "/org/other.example.test/calendar" });
    expect(screen.queryByRole("region", { name: "Calendar" })).not.toBeInTheDocument();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
