/**
 * E2E tests for the sidebar — chat list, folders, activity section.
 */
import type { Locator } from "@playwright/test";
import { test, expect } from "./fixtures";
import { e2eOrgBasePath } from "./helpers/navigate-messenger";
import { realtimeCursorStorageKey } from "./helpers/seed-auth";
import { installWorkspaceReadyRealtime } from "./helpers/workspace-ready-realtime";
import {
  E2E_STREAM_UUID,
  E2E_TOPIC_UUID,
  foldersSuccess,
  messageSuccess,
  streamsSuccess,
  topicsSuccess,
  usersSuccess,
} from "./mocks/workspace-default-responses";

async function expectConversationFocusStyle(item: Locator) {
  const style = await item.evaluate((element) => {
    const row = element.closest("[data-sidebar-conversation-row]")!;
    const rowStyle = getComputedStyle(row);
    const theme = document.createElement("span");
    theme.style.color = "var(--color-accent)";
    theme.style.backgroundColor = "var(--color-sidebar-item-hover)";
    row.append(theme);
    const themeStyle = getComputedStyle(theme);
    const result = {
      keyboardFocus: element.matches(":focus-visible"),
      hoverFill: rowStyle.backgroundColor === themeStyle.backgroundColor,
      accentOutline: rowStyle.outlineColor === themeStyle.color,
      outline: rowStyle.outlineStyle,
      outlineOffset: rowStyle.outlineOffset,
      outlineWidth: rowStyle.outlineWidth,
      transitions: row.getAnimations().length,
    };
    theme.remove();
    return result;
  });
  expect(style).toEqual({
    keyboardFocus: true,
    hoverFill: true,
    accentOutline: true,
    outline: "solid",
    outlineOffset: "-2px",
    outlineWidth: "2px",
    transitions: 0,
  });
}

test.describe("Stream topic settings on touch screens", () => {
  test.use({ hasTouch: true, locale: "ru-RU" });

  test("keeps the activity label inline and remembers both values @mock", async ({
    authenticated: page,
  }) => {
    const openSettings = async () => {
      await page.getByRole("button", { name: /^(профиль|profile)$/i }).press("Enter");
      await page.getByTestId("user-menu-settings-row").click();
      await page.getByTestId("right-panel-settings-topics-trigger").click();
    };
    await openSettings();
    const options = page.getByTestId("right-panel-settings-topics-options");
    const hours = options.getByRole("spinbutton", { name: "Период активности, ч" });
    const minimum = options.getByRole("spinbutton", { name: "Минимум топиков" });
    await hours.fill("168");
    const fits = await options.getByText("Период активности, ч").evaluate(async (label) => {
      await document.fonts.ready;
      return label.clientHeight <= Number.parseFloat(getComputedStyle(label).lineHeight);
    });
    expect(fits).toBe(true);
    await minimum.fill("1");
    await expect(options.getByRole("button", { name: "Уменьшить минимум топиков" })).toBeDisabled();

    await page.reload();
    await openSettings();
    await expect(hours).toHaveValue("168");
    await expect(minimum).toHaveValue("1");
  });
});

test.describe("Sidebar", () => {
  test("fits the muted chat switch label on one line @mock", async ({ authenticated: page }) => {
    await page.getByRole("button", { name: /профиль|profile/i }).click();
    await page.getByTestId("user-menu-appearance-row").click();
    const label = page
      .getByTestId("right-panel-appearance")
      .getByRole("switch")
      .getByText(/чаты без звука|muted chats/i);
    await expect(label).toBeVisible();
    const fits = await label.evaluate(async (element) => {
      await document.fonts.ready;
      return (
        element.clientHeight <= Number.parseFloat(getComputedStyle(element).lineHeight) &&
        element.scrollWidth <= element.clientWidth
      );
    });
    expect(fits).toBe(true);
  });

  test("refreshes a previous release's chat list even with a resumable cursor @mock", async ({
    authenticatedPage: page,
  }) => {
    await installWorkspaceReadyRealtime(page);
    const sidebar = page.getByRole("navigation", { name: "Chat list" });
    await page.goto(`${e2eOrgBasePath()}/messenger`);
    await expect(sidebar.getByRole("link", { name: "General", exact: true })).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(
          (key) => JSON.parse(localStorage.getItem(key) ?? "null")?.epochVersion,
          realtimeCursorStorageKey(),
        ),
      )
      .toBe(1);

    // The cursor can advance before the full catalog reaches IndexedDB.
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const { openWorkspaceMessengerCacheDb } =
            await import("/src/shared/lib/workspace-messenger-cache-db.ts");
          const db = await openWorkspaceMessengerCacheDb();
          return new Promise<boolean>((resolve, reject) => {
            const tx = db.transaction("ownerMeta", "readwrite");
            const request = tx.objectStore("ownerMeta").openCursor();
            let updated = false;
            request.onsuccess = () => {
              const cursor = request.result;
              if (!cursor?.value.hasCompleteCatalog) return;
              cursor.update({ ...cursor.value, catalogAppVersion: "previous-release" });
              updated = true;
            };
            tx.oncomplete = () => resolve(updated);
            tx.onabort = () => reject(tx.error);
          });
        }),
      )
      .toBe(true);

    await page.route(/\/messenger\/streams\/?(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: [
          ...streamsSuccess(),
          {
            ...streamsSuccess()[0]!,
            uuid: "77777777-7777-4777-8777-777777777777",
            name: "Project news",
            last_message_uuid: null,
          },
        ],
      }),
    );
    await page.reload();
    await expect(sidebar.getByRole("link", { name: "Project news", exact: true })).toBeVisible();
    await expect(sidebar.getByRole("link", { name: "General", exact: true })).toBeVisible();
  });

  test("remembers a custom folder and an explicit return to All chats after reload @mock", async ({
    authenticatedPage: page,
  }) => {
    const [all, custom] = foldersSuccess();
    await page.route(/\/messenger\/folders\/?(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: [
          { ...all, uuid: "00000000-0000-0000-0000-000000000000", title: "All chats" },
          { ...custom, uuid: "443a91a9-a55b-430e-a463-f2a20ab7f98f", title: "Release team" },
        ],
      }),
    );
    await page.goto(`${e2eOrgBasePath()}/messenger`);
    for (const title of ["Release team", "All chats"]) {
      const folder = page.locator(`button[title="${title}"]`);
      await folder.click();
      await expect(folder).toHaveAttribute("aria-pressed", "true");
      await page.reload();
      await expect(folder).toHaveAttribute("aria-pressed", "true");
    }
  });

  test("switches chat-card navigation to the latest topic and keeps avatar navigation @mock", async ({
    authenticatedPage: page,
  }, testInfo) => {
    const latestTopicUuid = "66666666-6666-4666-8666-666666666666";
    const latestMessageUuid = "77777777-7777-4777-8777-777777777777";
    const streamPath = `${e2eOrgBasePath()}/stream/${E2E_STREAM_UUID}`;
    const latestPath = `${streamPath}/topic/${latestTopicUuid}`;
    const defaultTopic = topicsSuccess()[0]!;
    const latestTopic = {
      ...topicsSuccess()[0]!,
      uuid: latestTopicUuid,
      name: "Release",
      is_default: false,
      last_message_uuid: latestMessageUuid,
    };
    await page.route(/\/messenger\/streams\/?(?:\?.*)?$/, (route) =>
      route.fulfill({ json: [{ ...streamsSuccess()[0]!, last_message_uuid: latestMessageUuid }] }),
    );
    await page.route(/\/messenger\/stream_topics\/?(?:[^?]*)?(?:\?.*)?$/, (route) => {
      const path = new URL(route.request().url()).pathname.replace(/\/$/, "");
      return route.fulfill({
        json: path.endsWith("/stream_topics")
          ? [defaultTopic, latestTopic]
          : path.endsWith(latestTopicUuid)
            ? latestTopic
            : defaultTopic,
      });
    });
    await page.route(
      /\/api\/workspace\/v1\/messenger\/messages(?:\/[0-9a-f-]{36})?\/?(?:\?.*)?$/i,
      (route) => {
        if (route.request().method() !== "GET") return route.fallback();
        const messages = [
          messageSuccess("General message"),
          {
            ...messageSuccess("Latest release message", latestMessageUuid),
            topic_uuid: latestTopicUuid,
          },
        ];
        const url = new URL(route.request().url());
        const path = url.pathname.replace(/\/$/, "");
        const topicUuid = url.searchParams.get("topic_uuid");
        return route.fulfill({
          json: path.endsWith("/messages")
            ? messages.filter((message) => topicUuid == null || message.topic_uuid === topicUuid)
            : (messages.find((message) => path.endsWith(message.uuid)) ?? messages[1]),
        });
      },
    );
    await page.goto(`${e2eOrgBasePath()}/messenger`);

    const sidebar = page.getByRole("navigation", { name: "Chat list" });
    const title = sidebar.getByRole("link", { name: "General", exact: true });
    await expect(title).toHaveAttribute("href", streamPath);
    await sidebar.getByTitle(/^(General Chat|Общий чат): General$/i).hover();
    await page.screenshot({
      animations: "disabled",
      path: testInfo.outputPath("chat-avatar-hover.png"),
    });
    await title.click();
    await expect(page).toHaveURL(new RegExp(`${streamPath}$`));
    await expect(sidebar.getByRole("link", { name: /#Release/ })).toBeVisible();
    await sidebar.getByTestId("sidebar-stream-expand-chevron").click();
    await sidebar.getByRole("link", { name: /Latest release message/ }).click();
    await expect(page).toHaveURL(new RegExp(`${latestPath}$`));
    await expect(sidebar.getByRole("link", { name: /#Release/ })).toHaveCount(0);

    await page.getByRole("button", { name: /профиль|profile/i }).click();
    await page.getByTestId("user-menu-settings-row").click();
    await page.getByTestId("right-panel-settings-chat-click-trigger").click();
    await page.getByRole("button", { name: /Последний топик|Latest topic/ }).click();
    await page.screenshot({ path: testInfo.outputPath("chat-click-settings.png") });
    await page.reload();
    await expect(title).toHaveAttribute("href", latestPath);

    // The avatar opens the general chat and expands topics; the card does neither.
    const avatar = sidebar.getByRole("link", { name: /^(General Chat|Общий чат): General$/i });
    await page.keyboard.press("Tab");
    await avatar.focus();
    await page.screenshot({
      animations: "disabled",
      path: testInfo.outputPath("chat-avatar-focus.png"),
    });
    await avatar.click();
    await expect(page).toHaveURL(new RegExp(`${streamPath}$`));
    await expect(sidebar.getByRole("link", { name: /#Release/ })).toBeVisible();
    await sidebar.getByTestId("sidebar-stream-expand-chevron").click();
    const card = title.locator("../..");
    await card.click({ position: { x: 2, y: 2 } });
    await expect(page).toHaveURL(new RegExp(`${latestPath}$`));
    await expect(sidebar.getByRole("link", { name: /#Release/ })).toHaveCount(0);

    await page.getByRole("button", { name: /профиль|profile/i }).click();
    await page.getByTestId("user-menu-appearance-row").click();
    await page.getByTestId("right-panel-appearance-density-trigger").click();
    await page.getByRole("button", { name: /^(Компактная|Compact)$/i }).click();
    await page.reload();
    await expect(sidebar.getByText("Latest release message")).toHaveCount(0);
    await expect(avatar).toBeVisible();
    await avatar.click();
    await expect(page).toHaveURL(new RegExp(`${streamPath}$`));
    await sidebar.getByTestId("sidebar-stream-expand-chevron").click();
    await title.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`${latestPath}$`));
    await expect(sidebar.getByRole("link", { name: /#Release/ })).toHaveCount(0);
    await expect(page.getByTestId("chat-page").locator("header").first()).toContainText("Release");
    await avatar.hover();
    await page.screenshot({
      animations: "disabled",
      path: testInfo.outputPath("chat-click-compact.png"),
    });
  });

  test("toggles chat search from the composer with a hidden sidebar @mock", async ({
    authenticated: page,
  }) => {
    const topicPath = `${e2eOrgBasePath()}/stream/${E2E_STREAM_UUID}/topic/${E2E_TOPIC_UUID}`;
    await page.goto(topicPath);
    const sidebar = page.getByRole("navigation", { name: "Chat list" });
    const chat = sidebar.getByRole("link", { name: "General", exact: true });
    await expect(chat).toBeVisible();

    await chat.focus();
    await page.keyboard.press("ControlOrMeta+Backslash");
    await expect(sidebar).toHaveCount(0);
    const composer = page.locator('[data-focus-zone="composer"] textarea').first();
    await composer.fill("Draft message");
    await page.keyboard.press("ControlOrMeta+K");

    const search = sidebar.getByRole("searchbox");
    await expect(search).toBeFocused();
    await page.keyboard.type("missing-chat");
    await expect(search).toHaveValue("missing-chat");
    await expect(chat).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+K");
    await expect(search).toHaveValue("");
    await expect(chat).toBeVisible();
    await expect(composer).toBeFocused();
    await expect(composer).toHaveValue("Draft message");

    await page.keyboard.press("ControlOrMeta+K");
    await expect(search).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(composer).toBeFocused();

    await page.keyboard.press("ControlOrMeta+K");
    await expect(search).toBeFocused();
    await search.fill("missing-chat");
    const newChat = sidebar.getByRole("button", { name: /новый чат|new chat/i });
    await newChat.focus();
    await page.keyboard.press("Escape");
    await expect(search).toHaveValue("");
    await expect(chat).toBeVisible();
    await expect(newChat).toBeFocused();
    await expect(page).toHaveURL((url) => url.pathname === topicPath);
  });

  test("opens a chat or visible topic from search results with the keyboard @mock", async ({
    authenticatedPage: page,
  }) => {
    const streamPath = `${e2eOrgBasePath()}/stream/${E2E_STREAM_UUID}`;
    const topicPath = `${streamPath}/topic/${E2E_TOPIC_UUID}`;
    const [general] = streamsSuccess();
    const [defaultTopic] = topicsSuccess();
    await page.route(/\/messenger\/streams\/?(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: [
          general,
          {
            ...general,
            uuid: "66666666-6666-4666-8666-666666666666",
            name: "General Support",
            last_message_uuid: null,
          },
        ],
      }),
    );
    await page.route(/\/messenger\/stream_topics\/?(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: [
          defaultTopic,
          {
            ...defaultTopic,
            uuid: "77777777-7777-4777-8777-777777777777",
            name: "Archive",
            is_default: false,
            last_message_uuid: null,
            updated_at: "2026-11-01T12:00:00Z",
          },
          {
            ...defaultTopic,
            uuid: "88888888-8888-4888-8888-888888888888",
            name: "General Notes",
            is_default: false,
            last_message_uuid: null,
            updated_at: "2025-01-01T12:00:00Z",
          },
        ],
      }),
    );
    await page.goto(`${e2eOrgBasePath()}/messenger`);

    const sidebar = page.getByRole("navigation", { name: "Chat list" });
    const search = sidebar.getByRole("searchbox");
    const composer = page.locator('[data-focus-zone="composer"] textarea').first();
    const results = sidebar.locator("[data-sidebar-search-results]");
    const chat = results.getByRole("link", { name: "General", exact: true });
    const topic = results.getByRole("link", { name: /^#General(?! Notes)/ });
    const extraTopic = results.getByRole("link", { name: /^#Archive/ });
    const matchingNotes = results.getByRole("link", { name: /^#General Notes/ });
    const otherTopics = results.getByRole("separator", { name: "Остальные темы" });
    const showMore = results.getByRole("button", { name: /show more topics|показать ещё темы/i });
    const hideExtra = results.getByRole("button", {
      name: /hide extra topics|скрыть лишние темы/i,
    });
    const nextChat = results.getByRole("link", { name: "General Support", exact: true });
    await search.fill("General");
    await expect(chat).toBeVisible();
    await expect(matchingNotes).toBeVisible();
    await expect(extraTopic).toHaveCount(0);
    await expect(otherTopics).toHaveCount(0);
    // Hydrating the latest message can move General ahead of General Support.
    await expect(results.locator("[data-sidebar-search-item]").first()).toHaveAccessibleName(
      "General",
    );
    await search.press("ArrowDown");
    await expect(chat).toBeFocused();
    await expectConversationFocusStyle(chat);
    await page.keyboard.press("ArrowDown");
    await expect(topic).toBeFocused();
    await expectConversationFocusStyle(topic);
    await page.keyboard.press("ArrowDown");
    await expect(matchingNotes).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(showMore).toBeFocused();
    await expectConversationFocusStyle(showMore);
    await page.keyboard.press("Enter");
    await expect(extraTopic).toBeVisible();
    await expect(extraTopic).toBeFocused();
    await expect(extraTopic).toBeInViewport();
    await expect(otherTopics).toBeVisible();
    await expect(
      results.locator("[data-sidebar-topic-uuid], [aria-label='Остальные темы']"),
    ).toHaveText([/^#General(?! Notes)/, /^#General Notes/, "Остальные темы", /^#Archive/]);
    await page.keyboard.press("ArrowUp");
    await expect(matchingNotes).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(extraTopic).toBeFocused();
    await expect(hideExtra).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("ArrowDown");
    await expect(hideExtra).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(extraTopic).toHaveCount(0);
    await expect(otherTopics).toHaveCount(0);
    await expect(showMore).toBeFocused();
    await expect(search).toHaveValue("General");
    await page.keyboard.press("ArrowDown");
    await expect(nextChat).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(showMore).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(matchingNotes).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(topic).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL((url) => url.pathname === topicPath);
    await expect(composer).toBeFocused();
    await expect(search).toHaveValue("General");
    await expect(topic).toBeVisible();

    await search.press("ArrowDown");
    await expect(chat).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL((url) => url.pathname === topicPath);
    await expect(composer).toBeFocused();
    await expect(search).toHaveValue("General");
    await expect(nextChat).toBeVisible();

    await page.evaluate(() => window.__dev__?.theme.toggle());
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await search.press("ArrowUp");
    await expect(nextChat).toBeFocused();
    await expectConversationFocusStyle(nextChat);
    await page.keyboard.press("ArrowUp");
    await expect(showMore).toBeFocused();
    await expectConversationFocusStyle(showMore);
    await page.keyboard.press("Escape");
    await expect(search).toHaveValue("");
    await expect(page).toHaveURL((url) => url.pathname === topicPath);
  });

  test("shows sidebar navigation when authenticated", async ({ authenticated }) => {
    await expect(
      authenticated
        .locator("[data-focus-zone='sidebar']")
        .or(authenticated.locator("aside"))
        .first(),
    ).toBeVisible({ timeout: 10_000 });
  });

  test("has search input", async ({ authenticated }) => {
    await expect(authenticated.getByRole("searchbox", { name: /поиск|search/i })).toBeVisible({
      timeout: 10_000,
    });
  });

  test("finds direct streams by name, username and email while preserving group and topic search", async ({
    authenticatedPage: page,
  }) => {
    const userUuid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const directUuid = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    await page.route(/\/users\/?(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: [
          ...usersSuccess(),
          {
            ...usersSuccess()[0]!,
            uuid: userUuid,
            username: "hidden-login",
            first_name: "Alice",
            last_name: "Adams",
            email: "alice@example.test",
          },
        ],
      }),
    );
    await page.route(/\/streams\/?(?:\?.*)?$/, (route) =>
      route.fulfill({
        json: [
          ...streamsSuccess(),
          {
            ...streamsSuccess()[0]!,
            uuid: directUuid,
            name: "Personal stream",
            private: true,
            direct_user_uuid: userUuid,
            last_message_uuid: null,
          },
        ],
      }),
    );
    await page.goto(`${e2eOrgBasePath()}/stream/${E2E_STREAM_UUID}/topic/${E2E_TOPIC_UUID}`);

    const sidebar = page.getByRole("navigation", { name: "Chat list" });
    const search = sidebar.getByRole("searchbox");
    const direct = sidebar.getByRole("link", { name: /Alice Adams/ });
    const group = sidebar.getByRole("link", { name: "General", exact: true });
    await expect(direct).toBeVisible();
    for (const query of ["Adams", " HIDDEN-LOGIN ", "alice@example.test"]) {
      await search.fill(query);
      await expect(direct).toBeVisible();
      await expect(group).toHaveCount(0);
    }
    await expect(sidebar.getByText("hidden-login", { exact: true })).toHaveCount(0);
    await search.fill("General");
    await expect(group.first()).toBeVisible();
    await expect(direct).toHaveCount(0);
    await search.fill("");
    await expect(direct).toBeVisible();
  });

  test("shows activity section with links", async ({ authenticated }) => {
    await expect(
      authenticated.getByRole("link", { name: /входящие|inbox|избранное|starred/i }).first(),
    ).toBeVisible({ timeout: 10_000 });
  });

  test("folder rail is visible when folders UI is enabled", async ({ authenticated }) => {
    const folderBtn = authenticated
      .locator("button")
      .filter({ hasText: /folder|папк/i })
      .first();
    const folderRail = authenticated.locator('[class*="folder"], [class*="rail"]').first();
    const anyFolder = folderBtn.or(folderRail);
    const visible = await anyFolder.isVisible().catch(() => false);
    test.skip(!visible, "Folder rail is not rendered in this build");
    await expect(anyFolder).toBeVisible();
  });
});
