import { expect, test } from "./fixtures";
import { E2E_ORGANIZATION_ID, E2E_PROJECT_ID } from "./mocks/workspace-default-responses";
import type { Page } from "@playwright/test";

const account = "33333333-3333-4333-8333-333333333333";
const inbox = "44444444-4444-4444-8444-444444444444";
const messageSelector = "[data-mail-message-id]";

function letter(index: number) {
  const timestamp = new Date(Date.UTC(2026, 11, 1, 10, 0, 0, 99 - index)).toISOString();
  return {
    uuid: `55555555-5555-4555-8555-${String(index).padStart(12, "0")}`,
    project_id: E2E_PROJECT_ID,
    folder_uuid: inbox,
    external_account_uuid: account,
    created_at: timestamp,
    updated_at: timestamp,
    from_address: "sender@example.test",
    to_addresses: [],
    cc_addresses: [],
    bcc_addresses: [],
    subject: `Mail fixture ${index}`,
    payload: { kind: "multipart", parts: [{ kind: "text", content: `Body ${index}` }] },
    attachment_urns: [],
    read: true,
    starred: true,
    draft: false,
    delivery_status: "received",
  };
}

async function stubCatalog(page: Page) {
  await page.route(/\/api\/workspace\/v1\/external_accounts\//, (route) =>
    route.fulfill({
      json: [
        {
          uuid: account,
          provider: "imap_smtp",
          settings: { email: "inbox@example.test" },
          disabled: false,
          status: "active",
          capabilities: ["mail"],
        },
      ],
    }),
  );
  await page.route(/\/api\/workspace\/v1\/mail\/folders\//, (route) =>
    route.fulfill({
      json: [
        {
          uuid: inbox,
          external_account_uuid: account,
          name: "Inbox",
          kind: "inbox",
          unread_count: 0,
        },
      ],
    }),
  );
}

test.use({ viewport: { width: 1080, height: 600 } });

test("shows mail compose field outlines only during tab navigation", async ({
  authenticatedPage: page,
}) => {
  await stubCatalog(page);
  await page.route(/\/api\/workspace\/v1\/mail\/messages\/(\?|$)/, (route) =>
    route.fulfill({ json: [] }),
  );
  await page.goto(`/org/${E2E_ORGANIZATION_ID}/mail?account=${account}&folder=${inbox}`);
  await page.getByRole("button", { name: /^(new message|написать письмо)$/i }).click();

  const compose = page.getByRole("dialog", { name: /^(new message|новое письмо)$/i });
  const recipient = compose.getByRole("combobox", { name: /^(to|кому)$/i });
  const subject = compose.getByRole("textbox", { name: /^(subject|тема)$/i });
  const body = compose.getByRole("textbox", { name: /^(message|письмо)$/i });

  await expect(recipient).toBeFocused();
  await expect(recipient).toHaveCSS("outline-style", "none");
  await page.keyboard.press("Tab");
  await expect(subject).toBeFocused();
  await expect(subject).toHaveCSS("outline-style", "solid");

  await body.click();
  await page.keyboard.type("Draft");
  await expect(body).toBeFocused();
  await expect(body).toHaveCSS("outline-style", "none");
  await page.keyboard.press("Shift+Tab");
  await expect(compose.getByRole("button", { name: /^(code block|блок кода)$/i })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(body).toBeFocused();
  await expect(body).toHaveCSS("outline-style", "solid");
  await body.click();
  await expect(body).toHaveCSS("outline-style", "none");
});

for (const webview of [false, true]) {
  test(`returns to the same ${webview ? "Starred position in WebView" : "Inbox position in Workspace"}`, async ({
    authenticatedPage: page,
  }) => {
    await stubCatalog(page);
    const snapshot = Array.from({ length: 20 }, (_, index) => letter(index + 1));
    const selected = letter(17);
    const insertion = letter(0);
    const continuation = Promise.withResolvers<void>();
    const readerOpened = Promise.withResolvers<void>();
    let updated = false;
    await page.route(/\/api\/workspace\/v1\/mail\/messages\/(\?|$)/, async (route) => {
      const { searchParams } = new URL(route.request().url());
      const headers = { "X-Pagination-Limit": "20" };
      if (searchParams.get(webview ? "starred" : "folder_uuid") !== (webview ? "true" : inbox)) {
        await route.fulfill({ json: [], headers });
        return;
      }
      if (searchParams.has("page_marker")) {
        continuation.resolve();
        await readerOpened.promise;
        updated = true;
        await route.fulfill({ status: 404, json: { type: "RecordNotFound" } });
        return;
      }
      await route.fulfill(
        updated
          ? {
              json: [
                insertion,
                ...snapshot.filter(
                  ({ uuid }) => uuid !== (webview ? selected.uuid : letter(20).uuid),
                ),
              ],
              headers,
            }
          : {
              json: snapshot,
              headers: { ...headers, "X-Pagination-Marker": letter(20).uuid },
            },
      );
    });
    const path = `${webview ? "/webview" : ""}/org/${E2E_ORGANIZATION_ID}/mail`;
    const query = webview
      ? `webview=1&account=${account}&view=starred`
      : `account=${account}&folder=${inbox}`;
    await page.goto(`${path}?${query}#reading`);

    const scroller = page.locator(".mail-list-scroll");
    const selectedRow = scroller.locator(`[data-mail-message-id="${selected.uuid}"]`);
    const selectedButton = selectedRow.getByRole("button", { name: /^mail fixture 17\b/i });
    await selectedButton.focus();
    await scroller.evaluate((node) => {
      node.scrollTop = node.scrollHeight - node.clientHeight;
    });
    await continuation.promise;
    await scroller.evaluate((node) => {
      node.scrollTop -= 100;
    });
    const anchor = await scroller.evaluate((node) => {
      const top = node.getBoundingClientRect().top;
      const first = [...node.querySelectorAll<HTMLElement>("[data-mail-message-id]")].find(
        (row) => row.getBoundingClientRect().bottom > top,
      );
      if (first == null) throw new Error("Expected a visible mail row");
      return { id: first.dataset.mailMessageId, offset: first.getBoundingClientRect().top - top };
    });

    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: selected.subject })).toBeVisible();
    readerOpened.resolve();
    await expect(scroller.locator(`[data-mail-message-id="${insertion.uuid}"]`)).toHaveCount(1);
    await page
      .getByRole("button", { name: /back to messages|к списку писем/i })
      .last()
      .press("Enter");

    await expect(page).toHaveURL(new RegExp(`/mail\\?${query}#reading$`));
    await expect
      .poll(async () => {
        const restored = await scroller
          .locator(`[data-mail-message-id="${anchor.id}"]`)
          .evaluate(
            (row) =>
              row.getBoundingClientRect().top -
              row.closest(".mail-list-scroll")!.getBoundingClientRect().top,
          );
        return Math.abs(restored - anchor.offset);
      })
      .toBeLessThan(1.1);
    if (webview) {
      await expect(selectedRow).toHaveCount(0);
      await expect(page.locator(".mail-workspace__pane:visible")).toBeFocused();
    } else {
      await expect(selectedButton).toBeFocused();
    }
  });
}

test("returns a cold WebView link to the parent folder and preserves shell parameters", async ({
  authenticatedPage: page,
}) => {
  await stubCatalog(page);
  const detail = letter(1);
  await page.route(`**/mail/messages/${detail.uuid}`, (route) => route.fulfill({ json: detail }));
  await page.route(/\/api\/workspace\/v1\/mail\/messages\/(\?|$)/, (route) =>
    route.fulfill({ json: [detail], headers: { "X-Pagination-Limit": "20" } }),
  );
  await page.goto(
    `/webview/org/${E2E_ORGANIZATION_ID}/mail?webview=1&message=${detail.uuid}#reading`,
  );
  await expect(page.getByRole("heading", { name: detail.subject })).toBeVisible();
  await page
    .getByRole("button", { name: /back to messages|к списку писем/i })
    .last()
    .press("Enter");
  await expect(page).toHaveURL(
    new RegExp(`/mail\\?webview=1&account=${account}&folder=${inbox}#reading$`),
  );
  await expect(page.locator(messageSelector)).toBeVisible();

  await page.evaluate(() => window.postMessage({ type: "logout" }, window.location.origin));
  await expect(page).toHaveURL(/\/login\?webview=1/);
  expect(new URL(page.url()).searchParams.get("redirectTo")).toBe(
    `/webview/org/${E2E_ORGANIZATION_ID}/mail?webview=1&account=${account}&folder=${inbox}#reading`,
  );
  await expect(page.locator(messageSelector)).toHaveCount(0);
});

test("keeps the downloaded search and its row position after reading offline", async ({
  authenticatedPage: page,
}) => {
  await stubCatalog(page);
  const searchTerm = "search marker";
  const snapshot = Array.from({ length: 20 }, (_, index) => {
    const message = letter(index + 1);
    return {
      ...message,
      read: index !== 0,
      payload: {
        ...message.payload,
        parts: [
          { kind: "text", content: index === 0 ? "Other text" : "x".repeat(165) + searchTerm },
        ],
      },
    };
  });
  let unreadScope: string | null = null;
  await page.route(/\/api\/workspace\/v1\/mail\/messages\/(\?|$)/, (route) => {
    const params = new URL(route.request().url()).searchParams;
    const headers = { "X-Pagination-Limit": "20" };
    if (params.get("folder_uuid") !== inbox) return route.fulfill({ json: [], headers });
    if (params.get("read") !== "false") return route.fulfill({ json: snapshot, headers });
    unreadScope = params.get("external_account_uuid");
    return route.fulfill({ json: snapshot.filter((message) => !message.read), headers });
  });
  const folderUrl = `/org/${E2E_ORGANIZATION_ID}/mail?account=${account}&folder=${inbox}`;
  await page.goto(folderUrl);
  const scroller = page.locator(".mail-list-scroll");
  const rows = scroller.locator(messageSelector);
  await expect(rows).toHaveCount(20);
  await page.getByRole("button", { name: /^(unread|непрочитанные)$/i }).click();
  await expect(rows).toHaveCount(1);
  expect(unreadScope).toBe(account);
  await expect(
    page.getByText(/server filters in this folder|серверные фильтры в этой папке/i),
  ).toBeVisible();
  await page.getByRole("button", { name: /^(all|все)$/i }).click();
  await expect(rows).toHaveCount(20);

  await page.context().setOffline(true);
  const search = page.getByLabel(/^(search mail|найти)$/i);
  const scope = page.getByText(
    /in downloaded mail from this folder|в скачанных письмах этой папки/i,
  );
  await search.fill("other text");
  await search.fill(searchTerm);
  await expect(scope).toHaveText(/20/);
  await expect(rows).toHaveCount(19);

  const selected = letter(17);
  const row = scroller.getByRole("button", { name: /^mail fixture 17\b/i });
  await row.focus();
  const position = await scroller.evaluate((node) => {
    node.scrollTop = node.scrollHeight - node.clientHeight;
    return node.scrollTop;
  });
  expect(position).toBeGreaterThan(0);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: selected.subject })).toBeVisible();
  await page
    .getByRole("button", { name: /back to messages|к списку писем/i })
    .last()
    .press("Enter");

  await expect(page).toHaveURL(new RegExp(`${folderUrl.replace("?", "\\?")}$`));
  await expect(search).toHaveValue(searchTerm);
  await expect(scope).toHaveText(/20/);
  await expect(rows).toHaveCount(19);
  await expect(row).toBeFocused();
  expect(await scroller.evaluate((node) => node.scrollTop)).toBeCloseTo(position);

  await search.fill("no matches here");
  await expect(page.getByText(/no matching messages|письма не найдены/i)).toBeVisible();
  await expect(scope).toHaveText(/20/);
  await expect(rows).toHaveCount(0);
});
