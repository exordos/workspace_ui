import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useWorkspaceAuthStore } from "~/entities/workspace-auth/workspace-auth.model";
import { setLocale } from "~/i18n/i18n";
import { useUsersStore } from "~/modules/users/user.model";
import { workspaceRuntimeOwnerKey } from "~/platform/sessions/workspace-runtime.lib";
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
  primary: false,
  read_only: false,
};

const personal = {
  ...calendar,
  uuid: "44444444-4444-4444-8444-444444444444",
  name: "Личный календарь",
  owner_user_uuid: owner.userUuid,
  primary: true,
};

function installCalendarApi(
  readEvents?: (url: URL, init?: RequestInit) => Promise<Response> | undefined,
  calendars: readonly (typeof calendar)[] = [calendar],
) {
  const fetchImpl = vi.fn<typeof fetch>((input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, owner.organizationOrigin);
    if (url.pathname.endsWith("/calendar/calendars/"))
      return Promise.resolve(Response.json(calendars));
    if (url.pathname.endsWith("/calendar/participants/"))
      return readEvents?.(url, init) ?? Promise.resolve(Response.json([]));
    if (url.pathname.includes("/calendar/events/") || url.pathname.endsWith("/calls/links/")) {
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
    useUsersStore.getState().clear();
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

  it("defaults to the personal calendar and protects it", async () => {
    installCalendarApi(undefined, [calendar, personal]);
    renderWithProviders(<CalendarPage />, { route: "/calendar" });
    expect(await screen.findByRole("checkbox", { name: personal.name })).toBeChecked();
    expect(screen.queryByText("Project calendars")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Manage calendars" }));
    const manage = within(screen.getByRole("dialog"));
    expect(manage.getByRole("button", { name: "Rename My calendar" })).toBeVisible();
    expect(manage.queryByText(personal.name)).toBeNull();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Create meeting" }));
    expect(await screen.findByRole("combobox", { name: "Calendar" })).toHaveTextContent(
      personal.name,
    );
  });

  it.each([
    { author: owner.userUuid, editable: true },
    { author: "55555555-5555-4555-8555-555555555555", editable: false },
  ])(
    "restricts editing personal meetings to the author (editable=$editable)",
    async ({ author, editable }) => {
      const event = {
        uuid: "66666666-6666-4666-8666-666666666666",
        owner_user_uuid: author,
        participant_uuids: author === owner.userUuid ? [] : [owner.userUuid],
        calendar_uuid: personal.uuid,
        payload: {
          kind: "event",
          title: "Sprint review",
          starts_at: "2026-03-10T09:00:00Z",
          ends_at: "2026-03-10T10:00:00Z",
        },
      };
      installCalendarApi(
        (url) =>
          url.pathname.endsWith(event.uuid) ? Promise.resolve(Response.json(event)) : undefined,
        [calendar, personal],
      );
      renderWithProviders(<CalendarPage />, {
        route: `/org/${owner.organizationId}/calendar?project=${owner.projectId}&event=${event.uuid}`,
      });
      expect(await screen.findByText(event.payload.title)).toBeVisible();
      for (const name of ["Edit meeting", "Move event"]) {
        const action = screen.queryByRole("button", { name });
        if (editable) expect(action).toBeVisible();
        else expect(action).toBeNull();
      }
    },
  );

  const peer = "55555555-5555-4555-8555-555555555555";
  const linkId = "66666666-6666-4666-8666-666666666666";
  const href = owner.organizationOrigin + "/public/calls/links/" + linkId;

  it("creates a member link without calling and stores selected participants", async () => {
    const runtime = useWorkspaceAuthStore.getState().getCurrentRuntimeContext();
    if (!runtime) throw new Error("Missing session");
    useUsersStore.getState().startOwnerSync(workspaceRuntimeOwnerKey(runtime));
    const directoryEntry = {
      uuid: peer,
      username: "alex",
      firstName: "Alex",
      lastName: "Smith",
      displayName: "Alex Smith",
      avatarUrl: null,
      email: null,
      status: "offline",
      statusEmoji: null,
      statusText: null,
      lastPingAt: "",
      createdAt: "",
      updatedAt: "",
    } as const;
    useUsersStore.getState().replaceUsers([
      directoryEntry,
      {
        ...directoryEntry,
        uuid: linkId,
        username: "alex2",
        displayName: "Alex Other",
        lastName: "Other",
      },
    ]);
    let saved: unknown;
    installCalendarApi(
      (url, init) => {
        if (url.pathname.endsWith("/calendar/participants/")) {
          return Promise.resolve(
            url.searchParams.has("page_marker")
              ? Response.json([{ uuid: peer }])
              : Response.json([{ uuid: owner.userUuid }], {
                  headers: { "X-Pagination-Marker": owner.userUuid },
                }),
          );
        }
        if (init?.method !== "POST") return undefined;
        if (typeof init.body !== "string") throw new Error("Missing JSON body");
        const body = JSON.parse(init.body);
        if (url.pathname.endsWith("/calls/links/")) {
          expect(body).toEqual({ allow_guests: false });
          return Promise.resolve(
            Response.json({
              uuid: linkId,
              allow_guests: false,
              project_id: owner.projectId,
              owner_user_uuid: owner.userUuid,
              created_at: "2026-03-10T09:00:00Z",
            }),
          );
        }
        saved = body;
        return Promise.resolve(Response.json({ ...body, owner_user_uuid: owner.userUuid }));
      },
      [personal],
    );
    renderWithProviders(<CalendarPage />, { route: "/calendar" });
    await screen.findByRole("checkbox", { name: personal.name });
    fireEvent.click(screen.getByRole("button", { name: "Create meeting" }));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Title"), { target: { value: "Project sync" } });
    const search = dialog.getByLabelText("Participants");
    fireEvent.change(search, { target: { value: "alex" } });
    const selected = await dialog.findByRole("option", { name: /Alex Smith/ });
    expect(dialog.getAllByRole("option")).toHaveLength(1);
    fireEvent.click(selected);
    fireEvent.click(dialog.getByLabelText("Remove Alex Smith"));
    fireEvent.change(search, { target: { value: "smith" } });
    fireEvent.keyDown(search, { key: "Enter" });
    const permission = dialog.getByRole("checkbox", { name: /allow participants/i });
    expect(permission).not.toBeChecked();
    fireEvent.click(permission);
    fireEvent.click(dialog.getByRole("button", { name: "Create link" }));
    expect(await dialog.findByDisplayValue(href)).toBeVisible();
    expect(dialog.getByRole("button", { name: "Create link" })).toBeDisabled();
    fireEvent.click(dialog.getByRole("button", { name: "Create meeting" }));
    await waitFor(() =>
      expect(saved).toMatchObject({
        calendar_uuid: personal.uuid,
        participant_uuids: [peer],
        participants_can_edit: true,
        payload: { title: "Project sync", location: href },
      }),
    );
  });

  it("shows a personal invitation and exposes its call anchor read-only", async () => {
    const event = {
      uuid: "77777777-7777-4777-8777-777777777777",
      calendar_uuid: personal.uuid,
      owner_user_uuid: peer,
      participant_uuids: [owner.userUuid],
      payload: {
        kind: "event",
        title: "Invited",
        starts_at: "2026-03-10T09:00:00Z",
        ends_at: "2026-03-10T10:00:00Z",
        location: href,
      },
    };
    installCalendarApi(
      (url) =>
        url.pathname.endsWith(event.uuid) ? Promise.resolve(Response.json(event)) : undefined,
      [personal],
    );
    renderWithProviders(<CalendarPage />, {
      route: `/org/${owner.organizationId}/calendar?project=${owner.projectId}&event=${event.uuid}`,
    });
    expect(await screen.findByRole("link", { name: "Join" })).toHaveAttribute("href", href);
    expect(screen.getByRole("checkbox", { name: personal.name })).toBeChecked();
    expect(screen.queryByRole("button", { name: "Edit meeting" })).toBeNull();
  });

  it("lets a participant edit the meeting, without changing its audience or moving it", async () => {
    const event = {
      uuid: "77777777-7777-4777-8777-777777777777",
      calendar_uuid: personal.uuid,
      owner_user_uuid: peer,
      participant_uuids: [owner.userUuid],
      participants_can_edit: true,
      payload: {
        kind: "event",
        title: "Invited",
        starts_at: "2026-03-10T09:00:00Z",
        ends_at: "2026-03-10T10:00:00Z",
        location: href,
      },
    };
    let saved: Record<string, unknown> | undefined;
    installCalendarApi(
      (url, init) => {
        if (!url.pathname.endsWith(event.uuid)) return undefined;
        if (init?.method === "PUT" && typeof init.body === "string") saved = JSON.parse(init.body);
        return Promise.resolve(Response.json({ ...event, ...saved }));
      },
      [personal, calendar],
    );
    renderWithProviders(<CalendarPage />, {
      route: `/org/${owner.organizationId}/calendar?project=${owner.projectId}&event=${event.uuid}`,
    });
    const edit = await screen.findByRole("button", { name: "Edit meeting" });
    expect(screen.queryByRole("button", { name: "Move event" })).toBeNull();
    fireEvent.click(edit);
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.queryByRole("checkbox", { name: /allow participants/i })).toBeNull();
    expect(dialog.queryByRole("combobox", { name: "Participants" })).toBeNull();
    expect(dialog.getByRole("button", { name: "Delete" })).toBeEnabled();
    fireEvent.change(dialog.getByLabelText("Title"), { target: { value: "Edited" } });
    fireEvent.click(dialog.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(saved).toEqual({
        payload: expect.objectContaining({ title: "Edited", location: href }),
      }),
    );
  });

  it("rejects an explicit route for a different organization before taking a request context", () => {
    const fetchImpl = installCalendarApi();
    renderWithProviders(<CalendarPage />, { route: "/org/other.example.test/calendar" });
    expect(screen.queryByRole("region", { name: "Calendar" })).not.toBeInTheDocument();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
