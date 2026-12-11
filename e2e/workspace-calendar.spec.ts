import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import {
  E2E_ACCOUNT_ID,
  E2E_ORGANIZATION_ID,
  E2E_PROJECT_ID,
} from "./mocks/workspace-default-responses";
import type {
  WorkspaceCalendarDto,
  WorkspaceCalendarEventDto,
} from "../packages/web/src/shared/api/calendar-resource.types";

const fixedTime = new Date("2026-12-04T06:00:00Z");
const catalogTitle = /manage calendars|управление календарями/i;
const createCalendar = /create calendar|создать календарь/i;
const createMeeting = /create meeting|создать встречу/i;
const newMeeting = /new meeting|новая встреча/i;
const calendarRoute = /\/calendar\/(?:calendars|events)(?:[/?]|$)/;
const calendarPagePath = `/org/${E2E_ORGANIZATION_ID}/calendar`;
const agendaPageDays = 30;

async function mockCalendar(page: Page) {
  const calendars = new Map<string, WorkspaceCalendarDto>();
  const events = new Map<string, WorkspaceCalendarEventDto>();
  const calls: {
    method: string;
    resource: string;
    id: string | undefined;
    marker: string | null;
    from: string | null;
    to: string | null;
  }[] = [];
  let rejectNextEvent = false;
  let loseNextEventResponse = false;
  let loseNextBeforeSave = false;
  let nextProviderTitle: string | undefined;
  let rejectNextEventDetail = false;
  const eventWrites: WorkspaceCalendarEventDto[] = [];
  let paginate = false;
  await page.route(calendarRoute, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const [resource, id, action, operation] =
      url.pathname.split("/calendar/")[1]?.split("/").filter(Boolean) ?? [];
    if (resource !== "calendars" && resource !== "events") return route.fallback();
    const method = request.method();
    const marker = url.searchParams.get("page_marker");
    const from = url.searchParams.get("ends_after");
    const to = url.searchParams.get("starts_before");
    calls.push({ method, resource, id, marker, from, to });
    const store = resource === "calendars" ? calendars : events;
    if (method === "GET") {
      if (id) {
        if (resource === "events" && rejectNextEventDetail) {
          rejectNextEventDetail = false;
          return route.fulfill({ status: 503 });
        }
        const record = store.get(id);
        return record
          ? route.fulfill({ json: record })
          : route.fulfill({ status: 404, json: { type: "RecordNotFound" } });
      }
      let items = [...store.values()];
      if (resource === "events") {
        const fromTime = Date.parse(from ?? "");
        const toTime = Date.parse(to ?? "");
        items = [...events.values()].filter(
          (item) =>
            Date.parse(item.payload.starts_at) < toTime &&
            Date.parse(item.payload.ends_at) > fromTime,
        );
      }
      if (!paginate || items.length < 2) return route.fulfill({ json: items });
      const next = `literal+${resource}/page=`;
      if (marker === next) return route.fulfill({ json: items.slice(1) });
      return route.fulfill({ json: items.slice(0, 1), headers: { "X-Pagination-Marker": next } });
    }
    if (method === "POST" && resource === "calendars" && !id) {
      const entry = request.postDataJSON() as Pick<WorkspaceCalendarDto, "name" | "uuid">;
      const record = { ...entry, primary: calendars.size === 0, read_only: false };
      calendars.set(record.uuid, record);
      return route.fulfill({ status: 201, json: record });
    }
    if (method === "PUT" && resource === "calendars" && id) {
      const current = calendars.get(id);
      if (!current) return route.fulfill({ status: 404 });
      const { name } = request.postDataJSON() as Pick<WorkspaceCalendarDto, "name">;
      const record = { ...current, name };
      calendars.set(id, record);
      return route.fulfill({ json: record });
    }
    if (method === "POST" && resource === "events" && !id) {
      const record = request.postDataJSON() as WorkspaceCalendarEventDto;
      eventWrites.push(record);
      if (rejectNextEvent) {
        rejectNextEvent = false;
        return route.fulfill({ status: 400 });
      }
      if (loseNextBeforeSave) {
        loseNextBeforeSave = false;
        return route.abort("connectionreset");
      }
      events.set(
        record.uuid,
        nextProviderTitle == null
          ? record
          : {
              ...record,
              payload: { ...record.payload, title: nextProviderTitle },
            },
      );
      nextProviderTitle = undefined;
      if (loseNextEventResponse) {
        loseNextEventResponse = false;
        return route.abort("connectionreset");
      }
      return route.fulfill({ status: 201, json: record });
    }
    if (method === "PUT" && resource === "events" && id) {
      const current = events.get(id);
      if (!current) return route.fulfill({ status: 404 });
      const { payload } = request.postDataJSON() as Pick<WorkspaceCalendarEventDto, "payload">;
      const record = { ...current, payload };
      events.set(id, record);
      return route.fulfill({ json: record });
    }
    if (
      method === "POST" &&
      resource === "events" &&
      id &&
      action === "actions" &&
      operation === "move"
    ) {
      const current = events.get(id);
      if (!current) return route.fulfill({ status: 404 });
      const { calendar_uuid } = request.postDataJSON() as Pick<
        WorkspaceCalendarEventDto,
        "calendar_uuid"
      >;
      const record = { ...current, calendar_uuid };
      events.set(id, record);
      return route.fulfill({ json: record });
    }
    if (method === "DELETE" && id) {
      if (
        resource === "calendars" &&
        [...events.values()].some((event) => event.calendar_uuid === id)
      ) {
        return route.fulfill({ status: 400 });
      }
      store.delete(id);
      return route.fulfill({ status: 204 });
    }
    throw new Error(`Unexpected calendar request method ${method}`);
  });
  return {
    calendars,
    events,
    eventWrites,
    calls,
    rejectNext: () => {
      rejectNextEvent = true;
    },
    loseNextResponse: () => {
      loseNextEventResponse = true;
      rejectNextEventDetail = true;
    },
    loseNextBeforeSave: () => {
      loseNextBeforeSave = true;
    },
    loseNextResponseAfterProviderEdit: (title: string) => {
      loseNextEventResponse = true;
      nextProviderTitle = title;
    },
    requirePaging: () => {
      paginate = true;
    },
  };
}

async function addPersonalCalendar(page: Page, name: string) {
  await page.getByRole("button", { name: catalogTitle }).click();
  const dialog = page.getByRole("dialog", { name: catalogTitle });
  await dialog.getByRole("button", { name: createCalendar }).click();
  await dialog.getByRole("textbox", { name: /calendar name|название календаря/i }).fill(name);
  await dialog.getByRole("button", { name: createCalendar }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name })).toBeVisible();
}

async function localMidnight(page: Page, offsetDays: number) {
  return page.evaluate((offset) => {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() + offset);
    return date.toISOString();
  }, offsetDays);
}

async function swipeCalendarWeek(page: Page, direction: -1 | 1) {
  const viewport = await page.locator(".calendar-week").boundingBox();
  if (!viewport) throw new Error("Calendar week viewport is missing");
  const touch = await page.context().newCDPSession(page);
  try {
    await touch.send("Emulation.setTouchEmulationEnabled", {
      enabled: true,
      maxTouchPoints: 1,
    });
    const y = Math.round(viewport.y + 100);
    const near = viewport.x + 82;
    const far = viewport.x + viewport.width - 12;
    const from = direction > 0 ? far : near;
    const to = direction > 0 ? near : far;
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: Math.round(from), y }],
    });
    for (let step = 1; step <= 12; step++) {
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: Math.round(from + ((to - from) * step) / 12), y }],
      });
    }
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  } finally {
    await touch.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    await touch.detach();
  }
}

test("calendar swipes across New Year and keeps at most five weeks mounted", async ({
  authenticatedPage: page,
  isMobile,
  browserName,
}) => {
  test.skip(
    isMobile || browserName !== "chromium",
    "Uses a desktop wheel and Chromium touch emulation.",
  );
  test.slow();
  await mockCalendar(page);
  await page.setViewportSize({ width: 1680, height: 780 });
  await page.clock.setFixedTime(new Date("2026-12-30T06:00:00Z"));
  await page.goto(calendarPagePath);

  const week = page.locator(".calendar-week");
  const toolbar = page.getByRole("group", {
    name: /calendar navigation|навигация по календарю/i,
  });
  const miniCalendar = page.locator(".calendar-workspace__left").getByRole("grid");
  await expect(week).toHaveAttribute("data-active-week", "2026-11-28");
  const viewport = await week.boundingBox();
  if (!viewport) throw new Error("Calendar week viewport is missing");
  await page.mouse.move(viewport.x + viewport.width / 2, viewport.y + 100);
  await page.mouse.wheel(viewport.width, 0);
  await expect(week).toHaveAttribute("data-active-week", "2027-0-4");
  await expect(miniCalendar.getByRole("gridcell", { selected: true })).toHaveCount(7);
  await expect(miniCalendar.getByRole("gridcell", { selected: true }).first()).toHaveText("4");

  await swipeCalendarWeek(page, -1);
  await expect(week).toHaveAttribute("data-active-week", /^2026-11-(21|28)$/);
  const touchedWeek = await week.getAttribute("data-active-week");
  await expect(miniCalendar.getByRole("gridcell", { selected: true }).first()).toHaveText(
    touchedWeek?.slice(-2) ?? "",
  );
  await toolbar.getByRole("button", { name: /^(today|сегодня)$/i }).click();
  await expect(week).toHaveAttribute("data-active-week", "2026-11-28");

  await page.mouse.move(viewport.x + viewport.width / 2, viewport.y + 100);
  await page.mouse.wheel(viewport.width * 2.1, 0);
  await expect(week).toHaveAttribute("data-active-week", "2027-0-11");
  await expect(miniCalendar.getByRole("gridcell", { selected: true }).first()).toHaveText("11");
  await page.mouse.wheel(-viewport.width * 2.1, 0);
  await expect(week).toHaveAttribute("data-active-week", "2026-11-28");

  await miniCalendar.locator('button[data-day="2026-11-8"]').click();
  await expect(week).toHaveAttribute("data-active-week", "2026-11-7");
  await toolbar.getByRole("button", { name: /^(today|сегодня)$/i }).click();
  await expect(week).toHaveAttribute("data-active-week", "2026-11-28");

  const start = Date.UTC(2026, 11, 28);
  const weekMs = 7 * 86_400_000;
  const columns = week.locator(".calendar-week__column");
  const next = toolbar.getByRole("button", {
    name: /next period|следующий период/i,
  });
  const previous = toolbar.getByRole("button", {
    name: /previous period|предыдущий период/i,
  });
  for (let index = 1; index <= 100; index++) {
    const goingForward = index <= 50;
    await (goingForward ? next : previous).click();
    const offset = goingForward ? index : 100 - index;
    const monday = new Date(start + offset * weekMs);
    const weekKey = `${monday.getUTCFullYear()}-${monday.getUTCMonth()}-${monday.getUTCDate()}`;
    await expect(week).toHaveAttribute("data-active-week", weekKey);
    expect(await columns.count()).toBeLessThanOrEqual(35);
  }
  await expect(week.locator('[data-week-start="2027-11-13"]')).toHaveCount(0);
});

test("calendar keeps the last day reachable before changing weeks on a narrow grid", async ({
  authenticatedPage: page,
  isMobile,
}) => {
  test.skip(isMobile, "Uses a desktop wheel and a narrow calendar grid.");
  await mockCalendar(page);
  await page.setViewportSize({ width: 1000, height: 760 });
  await page.clock.setFixedTime(fixedTime);
  await page.goto(calendarPagePath);
  const week = page.locator(".calendar-week");
  await expect(week).toHaveAttribute("data-active-week", "2026-10-30");
  const viewport = await week.boundingBox();
  const sunday = week.getByRole("button", {
    name: /(?:December 6, 2026|(?<!\d)6 декабря 2026)/i,
  });
  const sundayStart = await sunday.boundingBox();
  if (!viewport || !sundayStart) throw new Error("Calendar viewport or Sunday is missing");
  const edge = viewport.x + viewport.width;
  expect(sundayStart.x + sundayStart.width).toBeGreaterThan(edge);

  await page.mouse.move(viewport.x + viewport.width / 2, viewport.y + 100);
  await page.mouse.wheel(sundayStart.x + sundayStart.width - edge + 8, 0);
  await expect
    .poll(async () => {
      const remainingDay = await sunday.boundingBox();
      return remainingDay ? remainingDay.x + remainingDay.width - edge : Number.POSITIVE_INFINITY;
    })
    .toBeLessThanOrEqual(1);
  await expect(week).toHaveAttribute("data-active-week", "2026-10-30");
  const weekGroup = await week
    .locator(".calendar-week__body .calendar-week__days")
    .first()
    .boundingBox();
  if (!weekGroup) throw new Error("Calendar week group is missing");
  await page.mouse.wheel(weekGroup.width, 0);
  await expect(week).toHaveAttribute("data-active-week", "2026-11-7");
});

test("calendar keeps the visible hour when a prefetched week arrives late", async ({
  authenticatedPage: page,
  isMobile,
}) => {
  test.skip(isMobile, "Uses a desktop wheel and viewport.");
  const api = await mockCalendar(page);
  await page.setViewportSize({ width: 1680, height: 620 });
  await page.clock.setFixedTime(fixedTime);
  const calendarId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  api.calendars.set(calendarId, {
    uuid: calendarId,
    name: "Project team",
    primary: true,
    read_only: false,
  });
  for (const [uuid, title, starts_at, ends_at] of [
    [
      "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      "Current week meeting",
      "2026-12-04T09:00:00Z",
      "2026-12-04T10:00:00Z",
    ],
    [
      "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      "Early next week",
      "2026-12-09T04:30:00Z",
      "2026-12-09T05:30:00Z",
    ],
    [
      "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      "Late next week",
      "2026-12-09T19:00:00Z",
      "2026-12-09T19:15:00Z",
    ],
  ] as const) {
    api.events.set(uuid, {
      uuid,
      calendar_uuid: calendarId,
      payload: { kind: "event", title, starts_at, ends_at },
    });
  }

  const from = "2026-12-06T21:00:00.000Z";
  const to = "2026-12-13T21:00:00.000Z";
  const deferredRange = Promise.withResolvers<void>();
  let requested = 0;
  await page.route(calendarRoute, async (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (query.get("ends_after") === from && query.get("starts_before") === to) {
      requested++;
      await deferredRange.promise;
    }
    await route.fallback();
  });

  try {
    await page.goto(calendarPagePath);
    const week = page.locator(".calendar-week");
    await expect(week).toHaveAttribute("data-active-week", "2026-10-30");
    await expect(week.getByRole("button", { name: /^Current week meeting/ })).toBeVisible();
    const gridLoading = page.locator(".calendar-workspace__center [role='status']");
    await expect(gridLoading).toHaveCount(0);
    await expect.poll(() => requested).toBe(1);

    const hours = week.locator(".calendar-week__hour");
    const noon = hours.filter({ hasText: /^12:00$/ });
    await expect(hours.first()).toHaveText(/^(09|9):00$/);
    await week.evaluate((element) => {
      element.scrollTop = 90;
    });
    const noonBefore = await noon.boundingBox();
    const viewport = await week.boundingBox();
    if (!viewport || !noonBefore) throw new Error("Calendar viewport or noon hour is missing");
    await page.mouse.move(viewport.x + viewport.width / 2, viewport.y + 100);
    await page.mouse.wheel(viewport.width, 0);
    await expect(week).toHaveAttribute("data-active-week", "2026-11-7");
    await expect(gridLoading).toHaveCount(1);
    expect((await week.boundingBox())?.y).toBe(viewport.y);
    deferredRange.resolve();
    await expect(gridLoading).toHaveCount(0);
    expect((await week.boundingBox())?.y).toBe(viewport.y);
    await expect(hours.first()).toHaveText(/^(07|7):00$/);
    await expect(hours.last()).toHaveText("22:00");
    await expect(week.getByRole("button", { name: /^Early next week/ })).toHaveCount(1);
    await expect(week.getByRole("button", { name: /^Late next week/ })).toHaveCount(1);
    expect(requested).toBe(1);
    await expect
      .poll(async () => {
        const box = await noon.boundingBox();
        return box ? Math.abs(box.y - noonBefore.y) : Number.POSITIVE_INFINITY;
      })
      .toBeLessThanOrEqual(2);

    await page.mouse.wheel(-viewport.width, 0);
    await expect(week).toHaveAttribute("data-active-week", "2026-10-30");
    await expect(hours.first()).toHaveText(/^(09|9):00$/);
    await expect(hours.last()).toHaveText("20:00");
    await expect
      .poll(async () => {
        const box = await noon.boundingBox();
        return box ? Math.abs(box.y - noonBefore.y) : Number.POSITIVE_INFINITY;
      })
      .toBeLessThanOrEqual(2);
  } finally {
    deferredRange.resolve();
  }
});

test("calendar creates the first personal calendar, preserves a rejected event and supports edit, move and delete", async ({
  authenticatedPage: page,
}) => {
  const api = await mockCalendar(page);
  await page.clock.setFixedTime(fixedTime);
  await page.goto(calendarPagePath);
  await expect(page.getByRole("region", { name: /^(Calendar|Календарь)$/i })).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0);
  await expect(page.getByRole("button", { name: createMeeting })).toBeDisabled();
  await addPersonalCalendar(page, "Project team");
  await addPersonalCalendar(page, "Personal destination");

  await page.getByRole("button", { name: createMeeting }).click();
  const editor = page.getByRole("dialog", { name: newMeeting });
  await expect(editor.getByRole("combobox", { name: /^(Calendar|Календарь)$/i })).toHaveText(
    "Personal destination",
  );
  await expect(editor.getByRole("checkbox", { name: /all day|весь день/i })).toHaveCount(0);
  await expect(editor.getByRole("textbox", { name: /participants|участники/i })).toHaveCount(0);
  await editor.getByRole("textbox", { name: /^(Title|Название)$/i }).fill("Calendar acceptance");
  await editor
    .getByRole("textbox", { name: /description|описание/i })
    .fill("These details survive a rejected write.");
  await editor.getByRole("textbox", { name: /^(Location|Место)$/i }).fill("Room 12");
  api.rejectNext();
  await editor.getByRole("button", { name: createMeeting }).click();
  await expect(editor.getByRole("alert")).toContainText(/could not save|не удалось сохранить/i);
  await expect(editor.getByRole("textbox", { name: /description|описание/i })).toHaveValue(
    "These details survive a rejected write.",
  );

  api.loseNextResponse();
  await editor.getByRole("button", { name: createMeeting }).click();
  await expect(editor.getByRole("alert")).toContainText(/response was lost|ответ сервера потерян/i);
  await editor.getByRole("button", { name: /^(Close|Закрыть)$/i }).click();
  await expect(editor).toHaveCount(0);
  await page
    .getByRole("button", { name: /resume pending calendar change|продолжить проверку изменения/i })
    .click();
  await expect(editor.getByRole("textbox", { name: /^(Title|Название)$/i })).toHaveValue(
    "Calendar acceptance",
  );
  await expect(editor.getByRole("button", { name: createMeeting })).toBeDisabled();
  await editor.getByRole("button", { name: /check result|проверить результат/i }).click();
  await expect(editor).toHaveCount(0);
  await expect.poll(() => api.events.size).toBe(1);
  expect(
    api.calls.filter(({ method, resource }) => method === "POST" && resource === "events"),
  ).toHaveLength(2);
  const details = page.getByRole("complementary", { name: "Calendar acceptance", exact: true });
  await expect(details.getByText("Room 12")).toBeVisible();
  await expect(details.getByText("These details survive a rejected write.")).toBeVisible();

  await details.getByRole("button", { name: /edit meeting|редактировать встречу/i }).click();
  const edit = page.getByRole("dialog", { name: /edit meeting|редактировать встречу/i });
  await expect(edit.getByRole("combobox", { name: /^(Calendar|Календарь)$/i })).toHaveCount(0);
  await edit.getByRole("textbox", { name: /^(Title|Название)$/i }).fill("Updated appointment");
  await edit.getByRole("button", { name: /^(Time|Время):/i }).click();
  await edit.getByRole("button", { name: /^(Ends|Окончание)$/i }).click();
  await edit.getByRole("spinbutton", { name: /^(Minutes|Минуты)$/i }).press("ArrowUp");
  await page.keyboard.press("Escape");
  await edit.getByRole("button", { name: /save changes|сохранить изменения/i }).click();
  const updated = page.getByRole("complementary", { name: "Updated appointment", exact: true });
  await expect(updated).toBeVisible();
  expect(api.events.values().next().value?.payload.ends_at).toBe("2026-12-04T07:01:00.000Z");

  await updated.getByRole("button", { name: /move event|перенести событие/i }).click();
  const move = page.getByRole("dialog", { name: /move event|перенести событие/i });
  await move.getByRole("combobox", { name: /destination calendar|календарь назначения/i }).click();
  await move.getByRole("option", { name: "Project team" }).click();
  await move.getByRole("button", { name: /^(Move|Перенести)$/i }).click();
  await expect(updated.getByText("Project team")).toBeVisible();

  await updated.getByRole("button", { name: /edit meeting|редактировать встречу/i }).click();
  await edit.getByRole("button", { name: /^(Delete|Удалить)$/i }).click();
  await expect(edit.getByText(/delete this event|удалить это событие/i)).toBeVisible();
  await edit.getByRole("button", { name: /delete event|удалить событие/i }).click();
  await expect(updated).toHaveCount(0);
  await expect.poll(() => api.events.size).toBe(0);
  await page.getByRole("button", { name: catalogTitle }).click();
  const manager = page.getByRole("dialog", { name: catalogTitle });
  await manager
    .getByRole("button", { name: /^(Rename|Переименовать).*Personal destination/i })
    .click();
  await manager
    .getByRole("textbox", { name: /calendar name|название календаря/i })
    .fill("Renamed destination");
  await manager.getByRole("button", { name: /save changes|сохранить изменения/i }).click();
  await expect(page.getByRole("checkbox", { name: "Renamed destination" })).toBeVisible();
  await page.getByRole("button", { name: catalogTitle }).click();
  await manager.getByRole("button", { name: /^(Delete|Удалить).*Renamed destination/i }).click();
  await manager.getByRole("button", { name: /^(Delete calendar|Удалить календарь)$/i }).click();
  await expect(manager).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "Renamed destination" })).toHaveCount(0);
  for (const view of [/^(Day|День)$/i, /^(Week|Неделя)$/i, /^(Month|Месяц)$/i]) {
    await page.getByRole("button", { name: view }).click();
    await expect(page.getByRole("button", { name: view })).toHaveAttribute("aria-pressed", "true");
  }
});

test("calendar time picker stays inside the viewport without moving the meeting form", async ({
  authenticatedPage: page,
}) => {
  await mockCalendar(page);
  await page.clock.setFixedTime(fixedTime);
  await page.goto(calendarPagePath);
  await addPersonalCalendar(page, "Project team");
  await page.getByRole("button", { name: createMeeting }).click();

  const editor = page.getByRole("dialog", { name: newMeeting });
  const time = editor.getByRole("button", { name: /^(Time|Время):/i });
  const location = editor.getByRole("textbox", { name: /^(Location|Место)$/i });
  const locationBefore = await location.boundingBox();
  const editorBefore = await editor.boundingBox();
  expect(locationBefore).not.toBeNull();
  expect(editorBefore).not.toBeNull();
  await time.click();

  const picker = page.getByRole("dialog", { name: /^(Time|Время)$/i });
  await expect(picker).toBeVisible();
  const start = picker.getByRole("button", { name: /^(Starts|Начало)$/i });
  const end = picker.getByRole("button", { name: /^(Ends|Окончание)$/i });
  await expect(start).toBeFocused();
  expect(await location.boundingBox()).toEqual(locationBefore);
  expect(await editor.boundingBox()).toEqual(editorBefore);
  const bounds = await picker.boundingBox();
  const viewport = page.viewportSize();
  if (!bounds || !viewport) throw new Error("Missing picker or viewport dimensions");
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.y).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height);

  await end.click();
  await expect(end).toHaveAttribute("aria-pressed", "true");
  const dateBefore = await time.textContent();
  await picker.getByRole("button", { name: /(?<!\d)5 декабря|December 5(?!\d)/i }).click();
  await expect(time).not.toHaveText(dateBefore ?? "");
  const rangeBefore = await time.textContent();
  const hours = picker.getByRole("spinbutton", { name: /^(Hours|Часы)$/i });
  await hours.press("ArrowUp");
  await expect(time).not.toHaveText(rangeBefore ?? "");
  await expect(time).toHaveAttribute("aria-expanded", "true");

  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(editor).toBeVisible();
  await expect(time).toBeFocused();
  await expect(time).toHaveAttribute("aria-expanded", "false");

  await time.click();
  await editor.click({ position: { x: 4, y: 16 } });
  await expect(picker).toHaveCount(0);
  await expect(editor).toBeVisible();

  await time.click();
  await page
    .locator(".calendar-meeting-dialog__overlay")
    .click({ position: { x: 4, y: Math.round(viewport.height / 2) } });
  await expect(picker).toHaveCount(0);
  await expect(editor).toBeVisible();

  await time.click();
  await picker.getByRole("button", { name: /^(Close|Закрыть)$/i }).click();
  await expect(picker).toHaveCount(0);
  await expect(time).toBeFocused();
});

test("calendar places event tooltips inside the viewport without overlapping tall events", async ({
  authenticatedPage: page,
  isMobile,
}, testInfo) => {
  test.skip(isMobile, "Uses a desktop pointer and viewport.");
  const api = await mockCalendar(page);
  await page.setViewportSize({ width: 1280, height: 640 });
  await page.clock.setFixedTime(fixedTime);
  const calendarId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  api.calendars.set(calendarId, {
    uuid: calendarId,
    name: "Imported fixture",
    primary: false,
    read_only: true,
    external_account_uuid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  });
  const longTitle = `Imported full day ${"UnbrokenTitle".repeat(37)}`;
  for (const [uuid, title, starts_at, ends_at] of [
    [
      "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      longTitle,
      "2026-12-03T21:00:00Z",
      "2026-12-04T21:00:00Z",
    ],
    [
      "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      "Imported edge event",
      "2026-12-05T21:00:00Z",
      "2026-12-06T21:00:00Z",
    ],
  ] as const) {
    api.events.set(uuid, {
      uuid,
      calendar_uuid: calendarId,
      payload: { kind: "event", title, starts_at, ends_at },
    });
  }

  await page.goto(calendarPagePath);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const week = page.locator(".calendar-week");
  const tall = week.getByRole("button", { name: /^Imported full day/ });
  const edge = week.getByRole("button", { name: /^Imported edge event/ });

  async function hoverVisiblePart(event: typeof tall) {
    const box = await event.boundingBox();
    const clip = await week.boundingBox();
    if (!box || !clip) throw new Error("Calendar grid or event is missing");
    const top = Math.max(box.y, clip.y + 40);
    const bottom = Math.min(box.y + box.height, clip.y + clip.height);
    expect(bottom).toBeGreaterThan(top);
    await page.mouse.move(box.x + box.width / 2, (top + bottom) / 2);
  }

  async function expectPlacement(event: typeof tall, title: RegExp) {
    const tooltip = page.getByRole("tooltip").filter({ hasText: title });
    await expect(tooltip).toBeVisible();
    const measure = async () => ({
      card: await event.boundingBox(),
      panel: await tooltip.boundingBox(),
      viewport: page.viewportSize(),
    });
    await expect
      .poll(async () => {
        const { card, panel, viewport } = await measure();
        if (!card || !panel || !viewport) return false;
        return (
          panel.x >= 12 &&
          panel.y >= 12 &&
          panel.x + panel.width <= viewport.width - 11.5 &&
          panel.y + panel.height <= viewport.height - 11.5 &&
          (panel.x + panel.width <= card.x ||
            panel.x >= card.x + card.width ||
            panel.y + panel.height <= card.y ||
            panel.y >= card.y + card.height)
        );
      })
      .toBe(true);
    return measure();
  }

  await expect(tall).toBeVisible();
  await hoverVisiblePart(tall);
  const beforeScroll = await expectPlacement(tall, /^Imported full day/);
  if (!beforeScroll.panel) throw new Error("Event tooltip is missing");
  const topBeforeScroll = beforeScroll.panel.y;
  const tallTooltip = page.getByRole("tooltip").filter({ hasText: /^Imported full day/ });
  expect(await tallTooltip.evaluate((panel) => panel.scrollWidth)).toBeLessThanOrEqual(
    await tallTooltip.evaluate((panel) => panel.clientWidth),
  );
  await tall.evaluate((button) => button.focus({ preventScroll: true }));
  await week.evaluate((element) => {
    element.scrollTop = 320;
  });
  await expect.poll(async () => (await tall.boundingBox())?.y).toBeLessThan(0);
  await expect.poll(async () => (await tallTooltip.boundingBox())?.y).toBeLessThan(topBeforeScroll);
  const afterScroll = await expectPlacement(tall, /^Imported full day/);
  await testInfo.attach("tooltip after scroll", {
    body: await page.screenshot(),
    contentType: "image/png",
  });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await expect(tall).toBeFocused();

  await page.getByRole("button", { name: /close events|закрыть события/i }).click();
  await page.setViewportSize({ width: 1180, height: 540 });
  await hoverVisiblePart(edge);
  await expect(week).toHaveAttribute("data-active-week", "2026-10-30");
  const nearEdge = await expectPlacement(edge, /^Imported edge event/);
  await testInfo.attach("tooltip at right edge", {
    body: await page.screenshot(),
    contentType: "image/png",
  });
  await testInfo.attach("tooltip bounds", {
    body: JSON.stringify({ beforeScroll, afterScroll, nearEdge }),
    contentType: "application/json",
  });
});

test("agenda shows newly finished meetings and carries loaded windows into the next day", async ({
  authenticatedPage: page,
}) => {
  const api = await mockCalendar(page);
  const calendarId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const eventId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const title = "Finished after opening the agenda";
  api.calendars.set(calendarId, {
    uuid: calendarId,
    name: "Agenda fixture",
    primary: true,
    read_only: false,
  });
  api.events.set(eventId, {
    uuid: eventId,
    calendar_uuid: calendarId,
    payload: {
      kind: "event",
      title,
      starts_at: "2026-12-04T06:05:00Z",
      ends_at: "2026-12-04T06:10:00Z",
    },
  });
  await page.clock.install({ time: fixedTime });
  await page.goto(calendarPagePath);
  const agenda = page.getByRole("region", { name: /^(Events|События)$/i });
  await expect(agenda.getByRole("button", { name: new RegExp(title, "i") })).toBeVisible();
  await agenda.getByRole("button", { name: /^(Past|Прошедшие)$/i }).click();
  await expect(agenda.getByText(/no past events|нет прошедших событий/i)).toBeVisible();
  const reads = api.calls.length;

  await page.clock.fastForward(11 * 60_000);

  await expect(agenda.getByRole("button", { name: new RegExp(title, "i") })).toBeVisible();
  expect(api.calls).toHaveLength(reads);

  await agenda.getByRole("button", { name: /^(Upcoming|Предстоящие)$/i }).click();
  const loadMore = agenda.getByRole("button", { name: /load more events|загрузить ещё события/i });
  await loadMore.click();
  await expect(loadMore).toBeEnabled();
  const rollingStart = await localMidnight(page, 1);
  const rollingFirstEnd = await localMidnight(page, 1 + agendaPageDays);
  const rollingSecondEnd = await localMidnight(page, 1 + 2 * agendaPageDays);
  const untilMidnight = await page.evaluate(
    (start) => Date.parse(start) - Date.now(),
    rollingStart,
  );
  const beforeMidnight = api.calls.length;

  await page.clock.fastForward(untilMidnight + 60_000);

  await expect
    .poll(() => api.calls.slice(beforeMidnight))
    .toEqual(
      expect.arrayContaining([
        expect.objectContaining({ resource: "events", from: rollingStart, to: rollingFirstEnd }),
        expect.objectContaining({
          resource: "events",
          from: rollingFirstEnd,
          to: rollingSecondEnd,
        }),
      ]),
    );
});

test("calendar reads both pages and preserves a foreign organization route without calendar requests", async ({
  authenticatedPage: page,
}) => {
  const api = await mockCalendar(page);
  await page.clock.setFixedTime(fixedTime);
  const ownerId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const importedId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  api.calendars.set(ownerId, {
    uuid: ownerId,
    name: "Primary fixture",
    primary: true,
    read_only: false,
  });
  api.calendars.set(importedId, {
    uuid: importedId,
    name: "Imported fixture",
    primary: false,
    read_only: false,
    external_account_uuid: ownerId,
  });
  for (const [uuid, calendar_uuid, title] of [
    ["cccccccc-cccc-4ccc-8ccc-cccccccccccc", ownerId, "First fixture meeting"],
    ["dddddddd-dddd-4ddd-8ddd-dddddddddddd", importedId, "Second fixture meeting"],
  ] as const) {
    api.events.set(uuid, {
      uuid,
      calendar_uuid,
      payload: {
        kind: "event",
        title,
        starts_at: "2026-12-04T09:00:00Z",
        ends_at: "2026-12-04T10:00:00Z",
      },
    });
  }
  api.requirePaging();
  await page.goto(calendarPagePath);
  await expect(page.getByRole("checkbox", { name: "Imported fixture" })).toBeVisible();
  await expect(page.getByRole("button", { name: /second fixture meeting/i }).first()).toBeVisible();
  expect(
    api.calls.some(
      ({ resource, marker }) => resource === "calendars" && marker === "literal+calendars/page=",
    ),
  ).toBe(true);
  expect(
    api.calls.some(
      ({ resource, marker }) => resource === "events" && marker === "literal+events/page=",
    ),
  ).toBe(true);
  await page
    .getByRole("button", { name: /second fixture meeting/i })
    .first()
    .click();
  const imported = page.getByRole("complementary", { name: "Second fixture meeting" });
  await expect(
    imported.getByRole("button", { name: /edit meeting|редактировать встречу/i }),
  ).toHaveCount(0);
  await imported.getByRole("button", { name: /^(Close|Закрыть)$/i }).click();
  await page.getByRole("button", { name: /load more events|загрузить ещё события/i }).click();
  const nextFrom = await localMidnight(page, agendaPageDays);
  const nextTo = await localMidnight(page, 2 * agendaPageDays);
  await expect
    .poll(() =>
      api.calls.some(
        ({ resource, from, to }) => resource === "events" && from === nextFrom && to === nextTo,
      ),
    )
    .toBe(true);
  const requestCount = api.calls.length;
  const foreign = "/org/unknown.example.test/calendar";
  await page.goto(foreign);
  await expect(page.getByLabel(/server url|адрес сервера/i)).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(foreign);
  expect(api.calls).toHaveLength(requestCount);
});

test("CalDAV connections remain independent and imported calendars stay readable when their catalog is denied", async ({
  authenticatedPage: page,
}) => {
  const api = await mockCalendar(page);
  const connectionTitle = /calendar connections|подключения календаря/i;
  const connectLabel = /connect caldav|подключить caldav/i;
  const passwordInput = /app password|пароль приложения/i;
  const unavailableAccount = "11111111-1111-4111-8111-111111111101";
  const local = "11111111-1111-4111-8111-111111111103";
  const imported = "11111111-1111-4111-8111-111111111104";
  const orphan = "11111111-1111-4111-8111-111111111105";
  const accounts = new Map<
    string,
    {
      uuid: string;
      provider: "caldav";
      settings: { url: string; username: string; password?: string };
      disabled: boolean;
      status: "new" | "syncing" | "active" | "error";
      capabilities: string[];
    }
  >();
  let denied = false;
  const verifiedIds: string[] = [];
  const methods: string[] = [];
  await page.route(/\/external_accounts(?:\/|\?)/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const id = url.pathname.split("/").at(-1);
    if (method === "GET" && url.searchParams.get("provider") === "caldav") {
      return denied
        ? route.fulfill({ status: 403 })
        : route.fulfill({ json: [...accounts.values()] });
    }
    if (method === "GET" && id && accounts.has(id)) {
      verifiedIds.push(id);
      return verifiedIds.length === 1
        ? route.fulfill({ status: 503 })
        : route.fulfill({ json: accounts.get(id) });
    }
    if (method === "POST") {
      const body = request.postDataJSON() as {
        uuid: string;
        provider: string;
        settings: { url: string; username: string; password: string };
      };
      if (body.provider !== "caldav") return route.fallback();
      methods.push(method);
      const { uuid, settings } = body;
      const firstConnection = accounts.size === 0;
      const record = {
        uuid,
        provider: "caldav" as const,
        settings,
        disabled: false,
        status: firstConnection ? ("new" as const) : ("error" as const),
        capabilities: ["calendar"],
      };
      const importedCalendarId = settings.username === "first-user" ? imported : orphan;
      const calendar = api.calendars.get(importedCalendarId);
      if (!calendar) throw new Error("Missing CalDAV calendar fixture");
      api.calendars.set(importedCalendarId, { ...calendar, external_account_uuid: uuid });
      accounts.set(uuid, record);
      return firstConnection ? route.abort("failed") : route.fulfill({ status: 201, json: record });
    }
    if (method === "PUT") {
      const record = id == null ? undefined : accounts.get(id);
      if (record == null) return route.fallback();
      methods.push(method);
      const { disabled, settings } = request.postDataJSON() as {
        disabled: boolean;
        settings?: { password: string };
      };
      const next = {
        ...record,
        disabled,
        status: disabled ? ("active" as const) : ("syncing" as const),
      };
      if (settings) next.settings = { ...next.settings, ...settings };
      accounts.set(record.uuid, next);
      return route.fulfill({ json: next });
    }
    return route.fallback();
  });
  api.calendars.set(local, { uuid: local, name: "Local fixture", primary: true, read_only: false });
  api.calendars.set(imported, {
    uuid: imported,
    name: "Team import",
    primary: false,
    read_only: false,
    external_account_uuid: unavailableAccount,
  });
  api.calendars.set(orphan, {
    uuid: orphan,
    name: "Unlisted import",
    primary: false,
    read_only: true,
    external_account_uuid: unavailableAccount,
  });

  await page.goto(calendarPagePath);
  await expect(page.getByRole("checkbox", { name: /unlisted import/i })).toBeVisible();
  await page.getByRole("button", { name: connectionTitle }).click();
  const manager = page.getByRole("dialog", { name: connectionTitle });
  async function submitConnection(server: string, login: string) {
    await manager.getByRole("button", { name: connectLabel }).click();
    await manager
      .getByRole("textbox", { name: /caldav server url|адрес сервера caldav/i })
      .fill(`https://${server}/dav/?fixture=query-secret`);
    await manager.getByRole("textbox", { name: /^(Username|Логин)$/i }).fill(login);
    await manager.getByLabel(passwordInput).fill("fixture-app-password");
    await manager.getByRole("button", { name: connectLabel }).click();
  }
  await submitConnection("one.example.test", "first-user");
  await expect(manager.getByRole("alert")).toContainText(
    /could not confirm|не удалось подтвердить/i,
  );
  await submitConnection("one.example.test", "first-user");
  await expect(manager.getByLabel(passwordInput)).toHaveCount(0);
  await submitConnection("two.example.test", "second-user");
  for (const [server, login] of [
    ["one.example.test", "first-user"],
    ["two.example.test", "second-user"],
  ] as const) {
    await expect(manager.getByText(`${server} · ${login}`, { exact: true })).toBeVisible();
    await expect(manager.getByLabel(passwordInput)).toHaveCount(0);
    await expect(manager.getByText(/query-secret|fixture-app-password/i)).toHaveCount(0);
  }
  const firstRow = manager.getByRole("listitem").filter({ hasText: "first-user" });
  const secondRow = manager.getByRole("listitem").filter({ hasText: "second-user" });
  await expect(firstRow.getByRole("status")).toHaveText(/waiting to sync|ожидает синхронизации/i);
  await expect(secondRow.getByRole("status")).toHaveText(/connection error|ошибка подключения/i);
  await firstRow.getByRole("button", { name: /^(Disconnect|Отключить)$/i }).click();
  await manager.getByRole("button", { name: /disconnect account|отключить аккаунт/i }).click();
  await expect(firstRow.getByRole("status")).toHaveText(/^(Disconnected|Отключён)$/i);
  await firstRow.getByRole("button", { name: /^(Reconnect|Подключить заново)$/i }).click();
  await manager.getByLabel(passwordInput).fill("replacement-fixture-secret");
  await manager
    .getByRole("button", { name: /^(Reconnect|Подключить заново)$/i })
    .filter({ visible: true })
    .last()
    .click();
  await expect(firstRow.getByRole("status")).toHaveText(/^(Syncing|Синхронизация)$/i);
  await expect(secondRow.getByRole("status")).toHaveText(/connection error|ошибка подключения/i);
  expect(methods).toEqual(["POST", "POST", "PUT", "PUT"]);
  const first = [...accounts.values()].find(
    ({ settings }) => settings.username === "first-user",
  )?.uuid;
  if (!first) throw new Error("Missing connected CalDAV account");
  expect(verifiedIds).toEqual([first, first]);
  await manager.getByRole("button", { name: /^(Close|Закрыть)$/i }).click();
  // Reload the catalog after the fixture provider links its calendars to the new account IDs.
  await page.reload();
  await expect(page.getByRole("button", { name: /one\.example\.test.*first-user/i })).toBeVisible();
  await expect(
    page.getByRole("button", { name: /two\.example\.test.*second-user/i }),
  ).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: /team import.*(?:read-only|только чтение)/i }),
  ).toBeVisible();

  const connected = accounts.get(first);
  if (!connected) throw new Error("Missing connected CalDAV account");
  accounts.set(first, { ...connected, status: "active" });
  await page.getByRole("button", { name: connectionTitle }).click();
  await manager.getByRole("button", { name: /refresh connections|обновить подключения/i }).click();
  await expect(firstRow.getByRole("status")).toHaveText(/^(Connected|Подключён)$/i);
  await manager.getByRole("button", { name: /^(Close|Закрыть)$/i }).click();
  await expect(
    page.getByRole("checkbox", { name: /team import.*(?:new events only|только новые события)/i }),
  ).toBeVisible();
  await page.getByRole("button", { name: createMeeting }).click();
  const editor = page.getByRole("dialog", { name: newMeeting });
  await editor.getByRole("combobox", { name: /^(Calendar|Календарь)$/i }).click();
  await expect(editor.getByRole("option", { name: "Unlisted import" })).toHaveCount(0);
  await editor.getByRole("option", { name: "Team import" }).click();
  await editor.getByRole("textbox", { name: /^(Title|Название)$/i }).fill("Imported event draft");
  api.loseNextBeforeSave();
  await editor.getByRole("button", { name: createMeeting }).click();
  const retryOriginal = editor.getByRole("button", {
    name: /retry original save|повторить исходное сохранение/i,
  });
  await expect(retryOriginal).toBeEnabled();
  await expect(editor.getByRole("textbox", { name: /^(Title|Название)$/i })).toBeDisabled();
  await retryOriginal.click();
  const readOnlyEvent = page.getByRole("complementary", { name: "Imported event draft" });
  await expect(readOnlyEvent).toBeVisible();
  expect(api.eventWrites).toHaveLength(2);
  expect(api.eventWrites[1]).toEqual(api.eventWrites[0]);
  expect(api.eventWrites[1]?.calendar_uuid).toBe(imported);
  await expect(
    readOnlyEvent.getByRole("button", { name: /edit meeting|редактировать встречу/i }),
  ).toHaveCount(0);
  await expect(
    readOnlyEvent.getByRole("button", { name: /move event|перенести событие/i }),
  ).toHaveCount(0);
  await readOnlyEvent.getByRole("button", { name: /^(Close|Закрыть)$/i }).click();

  await page.getByRole("button", { name: createMeeting }).click();
  await editor.getByRole("combobox", { name: /^(Calendar|Календарь)$/i }).click();
  await editor.getByRole("option", { name: "Team import" }).click();
  const draftTitle = editor.getByRole("textbox", { name: /^(Title|Название)$/i });
  const draftDescription = editor.getByRole("textbox", { name: /description|описание/i });
  await draftTitle.fill("Calendar draft title");
  await draftDescription.fill("Keep this text until I decide.");
  api.loseNextResponseAfterProviderEdit("Provider event title");
  await editor.getByRole("button", { name: createMeeting }).click();
  await expect(editor.getByRole("alert")).toContainText(
    /event with this ID already exists|событие с этим идентификатором уже существует/i,
  );
  await expect(draftTitle).toHaveValue("Calendar draft title");
  await expect(draftDescription).toHaveValue("Keep this text until I decide.");
  await expect(editor.getByRole("button", { name: createMeeting })).toBeDisabled();
  await expect(retryOriginal).toHaveCount(0);
  expect(api.eventWrites).toHaveLength(3);
  await editor
    .getByRole("button", { name: /open existing event|открыть найденное событие/i })
    .click();
  const found = page.getByRole("complementary", { name: "Provider event title" });
  await expect(found).toBeVisible();
  await expect(editor).toHaveCount(0);
  expect(api.eventWrites).toHaveLength(3);
  await found.getByRole("button", { name: /^(Close|Закрыть)$/i }).click();

  denied = true;
  await page.getByRole("button", { name: connectionTitle }).click();
  await manager.getByRole("button", { name: /refresh connections|обновить подключения/i }).click();
  await expect(manager.getByRole("alert")).toContainText(/could not load|не удалось загрузить/i);
  await manager.getByRole("button", { name: /^(Close|Закрыть)$/i }).click();
  await expect(page.getByRole("checkbox", { name: /team import/i })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: /unlisted import/i })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Local fixture" })).toBeVisible();
  await expect(page.getByRole("button", { name: createMeeting })).toBeEnabled();
});

test("calendar links verify the active IAM project and preserve unrelated URL parameters on close", async ({
  authenticatedPage: page,
}) => {
  const api = await mockCalendar(page);
  const otherProject = "ffffffff-ffff-4fff-8fff-ffffffffffff";
  const ownEvent = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const foreignEvent = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const calendarId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const unavailable = /calendar link is unavailable|ссылка на календарь недоступна/i;
  await page.evaluate((projectId) => {
    const key = "workspace-auth-sessions";
    const current = JSON.parse(localStorage.getItem(key) ?? "[]") as Record<string, unknown>[];
    const session = current[0];
    if (!session) throw new Error("Missing selected test session");
    localStorage.setItem(
      key,
      JSON.stringify([...current, { ...session, accountId: "e2e-other-project", projectId }]),
    );
  }, otherProject);
  api.calendars.set(calendarId, {
    uuid: calendarId,
    name: "My calendar",
    primary: true,
    read_only: false,
  });
  api.events.set(ownEvent, {
    uuid: ownEvent,
    calendar_uuid: calendarId,
    payload: {
      kind: "event",
      title: "Linked calendar appointment",
      starts_at: "2027-04-04T10:00:00Z",
      ends_at: "2027-04-04T11:00:00Z",
    },
  });
  await page.clock.setFixedTime(fixedTime);
  const correctLink = `${calendarPagePath}?project=${E2E_PROJECT_ID}&event=${ownEvent}&drawer=calendar#today`;
  const cleanLink = `${calendarPagePath}?drawer=calendar#today`;
  function detailsReadCount() {
    return api.calls.filter(
      ({ method, resource, id }) => method === "GET" && resource === "events" && id != null,
    ).length;
  }
  await page.goto(correctLink);
  const details = page.getByRole("complementary", { name: "Linked calendar appointment" });
  await expect(details).toBeVisible();
  expect(api.calls.some(({ resource, id }) => resource === "events" && id === ownEvent)).toBe(true);
  await details.getByRole("button", { name: /^(Close|Закрыть)$/i }).click();
  await expect(page).toHaveURL(new URL(cleanLink, page.url()).toString());
  await expect(details).toHaveCount(0);

  const beforeRejected = detailsReadCount();
  for (const link of [
    `${calendarPagePath}?project=${otherProject}&event=${ownEvent}`,
    `${calendarPagePath}?project=${E2E_PROJECT_ID}&event=${ownEvent}&event=${foreignEvent}`,
    `/org/unrelated.example.test/calendar?project=${E2E_PROJECT_ID}&event=${ownEvent}`,
  ]) {
    await page.goto(link);
    await expect(page.getByText(unavailable)).toBeVisible();
    expect(detailsReadCount()).toBe(beforeRejected);
    expect(await page.evaluate(() => localStorage.getItem("workspace-auth-current-account"))).toBe(
      E2E_ACCOUNT_ID,
    );
  }

  await page.goto(`${calendarPagePath}?project=${E2E_PROJECT_ID}&event=${foreignEvent}`);
  await expect(
    page.getByText(/event is no longer available|событие больше недоступно/i),
  ).toBeVisible();
  expect(api.calls.some(({ resource, id }) => resource === "events" && id === foreignEvent)).toBe(
    true,
  );
});
