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
    payload: {
      kind: "multipart",
      parts: [{ kind: "text", content: `Body ${index}` }],
    },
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

test("renders HTML mail and loads external images by default without an image toggle", async ({
  authenticatedPage: page,
}) => {
  await stubCatalog(page);
  await page.setViewportSize({ width: 420, height: 700 });
  const remoteOrigin = "https://mail-preview.example.test";
  const destination = "https://workspace-links.example.test/details";
  const inlineImageFile = "88888888-8888-4888-8888-888888888888";
  const inlineImageUrn = `urn:file:${inlineImageFile}`;
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0foAAAAASUVORK5CYII=",
    "base64",
  );
  const remoteRequests: string[] = [];
  const remoteHeaders: Record<string, string>[] = [];
  const fileRequests: string[] = [];
  await page.route(`${remoteOrigin}/**`, (route) => {
    const url = route.request().url();
    remoteRequests.push(url);
    remoteHeaders.push(route.request().headers());
    return [`${remoteOrigin}/logo.png`, `${remoteOrigin}/image-only.png`].includes(url)
      ? route.fulfill({ contentType: "image/png", body: png })
      : route.abort();
  });
  await page.route(`**/messenger/files/${inlineImageFile}/actions/download`, (route) => {
    fileRequests.push(route.request().url());
    return route.fulfill({ contentType: "image/png", body: png });
  });
  await page.context().route(destination, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<h1>External destination</h1>",
    }),
  );
  const html = `
    <!doctype html><html><head>
      <link rel="stylesheet" href="${remoteOrigin}/styles.css">
      <style>
        @import "${remoteOrigin}/import.css";
        @font-face { font-family: Fixture; src: url("${remoteOrigin}/font.woff2"); }
        .newsletter-title { color: white; font-family: Fixture, sans-serif; }
        .newsletter-title { background-image: url("${remoteOrigin}/heading.png"); }
        @media only screen and (max-width: 500px) {
          h3.newsletter-title { font-size: 16px !important; }
          .responsive-column { display: block; width: 100%; box-sizing: border-box; }
          .desktop-copy { display: none; }
          .mobile-copy { display: block !important; }
        }
        @media (max-height: 10000px) { .newsletter-title { font-size: 8px !important; } }
        #mail-content { padding: 300px; }
      </style>
    </head><body class="newsletter-theme" style="width: 800px; height: 24px; color: white; background-color: navy">
      <style>
        body.newsletter-theme .newsletter-title { color: gold; }
        .newsletter-theme { display: none; }
      </style>
      <style media="print">.newsletter-title { color: red !important; }</style>
      <h3 class="newsletter-title" style="font-size: 24px">Formatted newsletter</h3>
      <p class="desktop-copy">Desktop copy</p>
      <p class="mobile-copy" style="display: none">Mobile copy</p>
      <table style="width: 720px">
        <tr><td style="white-space: nowrap; background-image: url(${remoteOrigin}/background.png)">
          ${"Wide newsletter column ".repeat(6)}
        </td></tr>
      </table>
      <table width="100%"><tr>
        <td class="responsive-column" width="50%">First column</td>
        <td class="responsive-column" width="50%">Second column</td>
      </tr></table>
      <p><a href="${destination}">Read details</a></p>
      <img alt="Logo text" width="120" height="36" src="${remoteOrigin}/logo.png" srcset="${remoteOrigin}/large.png 2x">
      <img alt="Inline logo" src="cid:logo%40example.test">
      <iframe src="${remoteOrigin}/embed"></iframe>
    </body></html>
  `;
  const newsletter = {
    ...letter(1),
    subject: "Newsletter fixture",
    attachment_urns: [inlineImageUrn],
    payload: {
      kind: "multipart",
      inline_images: { "logo@example.test": inlineImageUrn },
      parts: [
        { kind: "text", content: "Newsletter text alternative" },
        { kind: "html", content: html },
      ],
    },
  };
  const htmlOnly = {
    ...letter(2),
    subject: "HTML-only fixture",
    payload: {
      kind: "multipart",
      parts: [
        {
          kind: "html",
          content: `<p><strong>Selected quote</strong></p><p>Unselected paragraph</p><img src="${remoteOrigin}/only.png"><p><img src="cid:missing@example.test" alt="Unavailable logo"></p>`,
        },
      ],
    },
  };
  const imageOnly = {
    ...letter(3),
    subject: "Image-only fixture",
    payload: {
      kind: "multipart",
      parts: [
        {
          kind: "html",
          content: `
            <table width="100%" style="max-width: 480px"><tr><td bgcolor="#ffffff">
              <div style="background-color: black; border-radius: 12px">
                <img src="${remoteOrigin}/image-only.png">
              </div>
            </td></tr></table>
            <div><img src="${remoteOrigin}/image-only.png"></div>
          `,
        },
      ],
    },
  };
  const letters = [newsletter, htmlOnly, imageOnly];
  await page.route(/\/api\/workspace\/v1\/mail\/messages\/(\?|$)/, (route) => {
    const { searchParams } = new URL(route.request().url());
    return route.fulfill({
      json: searchParams.get("folder_uuid") === inbox ? letters : [],
      headers: { "X-Pagination-Limit": "20" },
    });
  });
  for (const message of letters) {
    await page.route(`**/mail/messages/${message.uuid}`, (route) =>
      route.fulfill({ json: message }),
    );
  }

  const viewer = page.getByTitle(/formatted email|форматированное письмо/i);
  const frame = viewer.contentFrame();
  const plainText = page.getByRole("button", {
    name: /^(show plain text|показать обычный текст)$/i,
  });
  const imageToggle = page.getByRole("button", {
    name: /^(show images|hide images|показать изображения|скрыть изображения)$/i,
  });
  await page.goto(`/org/${E2E_ORGANIZATION_ID}/mail?account=${account}&folder=${inbox}`);
  await page.getByRole("button", { name: /^Newsletter fixture\b/ }).click();
  await expect(viewer).toHaveAttribute("sandbox", "allow-same-origin");
  const heading = frame.getByRole("heading", { name: "Formatted newsletter" });
  await expect(heading).toBeVisible();
  await expect(heading).toHaveCSS("color", "rgb(255, 215, 0)");
  await expect(heading).toHaveCSS("font-size", "16px");
  await expect(heading).toHaveCSS("background-image", "none");
  expect(await frame.locator("head style").textContent()).not.toContain(remoteOrigin);
  const firstColumn = frame.getByRole("cell", { name: "First column" });
  const secondColumn = frame.getByRole("cell", { name: "Second column" });
  const desktopCopy = frame.getByText("Desktop copy", { exact: true });
  const mobileCopy = frame.getByText("Mobile copy", { exact: true });
  await expect(firstColumn).toHaveCSS("display", "block");
  expect((await secondColumn.boundingBox())!.y).toBeGreaterThan(
    (await firstColumn.boundingBox())!.y,
  );
  await expect(desktopCopy).toHaveCSS("display", "none");
  await expect(mobileCopy).toBeVisible();
  await page.setViewportSize({ width: 1080, height: 700 });
  await expect(heading).toHaveCSS("font-size", "24px");
  await expect(firstColumn).toHaveCSS("display", "table-cell");
  await expect(desktopCopy).toBeVisible();
  await expect(mobileCopy).toHaveCSS("display", "none");
  await page.setViewportSize({ width: 420, height: 700 });
  await expect(heading).toHaveCSS("font-size", "16px");
  await expect(firstColumn).toHaveCSS("display", "block");

  const canvas = frame.locator("main");
  await expect(canvas).toHaveCSS("padding", "0px");
  await expect(canvas).toHaveCSS("background-color", "rgb(0, 0, 128)");
  await expect(canvas).toHaveCSS("color", "rgb(255, 255, 255)");
  expect(await canvas.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
  expect((await viewer.boundingBox())?.width).toBeLessThan(420);
  await expect(frame.getByRole("img", { name: "Inline logo" })).toHaveJSProperty("naturalWidth", 1);
  expect(fileRequests.length).toBeGreaterThan(0);
  await expect(frame.getByRole("img", { name: "Logo text" })).toHaveJSProperty("naturalWidth", 1);
  expect(remoteRequests).toEqual([`${remoteOrigin}/logo.png`]);

  await expect(imageToggle).toHaveCount(0);

  const externalTab = page.context().waitForEvent("page");
  await frame.getByRole("link", { name: "Read details" }).press("Enter");
  const opened = await externalTab;
  await expect(opened.getByRole("heading", { name: "External destination" })).toBeVisible();
  await opened.close();
  await expect(frame.getByRole("heading", { name: "Formatted newsletter" })).toBeVisible();

  await plainText.click();
  await expect(viewer).toHaveCount(0);
  await expect(
    page.getByRole("article").getByText("Newsletter text alternative", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: /back to messages|к списку писем/i })
    .last()
    .click();
  await page.getByRole("button", { name: /^Image-only fixture\b/ }).click();
  await expect(frame.locator("td img[data-mail-image]")).toHaveJSProperty("naturalWidth", 1);
  await expect(canvas.locator(":scope > div img")).toBeVisible();
  await expect(frame.locator("td")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(frame.locator("table")).toHaveCSS("max-width", "480px");
  await expect(viewer).toHaveCSS("max-width", "none");
  await expect(imageToggle).toHaveCount(0);
  await plainText.click();
  await expect(
    page.getByText(/This email has no plain-text content|В этом письме нет текстовой версии/i),
  ).toBeVisible();
  await page
    .getByRole("button", { name: /back to messages|к списку писем/i })
    .last()
    .click();

  await page.getByRole("button", { name: /^HTML-only fixture\b/ }).click();
  await expect(frame.getByText("Selected quote", { exact: true })).toBeVisible();
  await expect(canvas).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(frame.locator("html")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(frame.getByText("Unavailable logo", { exact: true })).toBeVisible();
  await plainText.click();
  await expect(
    page.getByRole("article").getByText(/Selected quote\s+Unselected paragraph/),
  ).toBeVisible();
  await page.getByRole("button", { name: /^(show html|показать html)$/i }).click();

  await frame.locator("strong").evaluate((node) => {
    const document = node.ownerDocument;
    document.defaultView?.focus();
    const range = document.createRange();
    range.selectNodeContents(node);
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  });
  await page
    .getByRole("button", { name: /^(reply|ответить)$/i })
    .last()
    .click();
  const compose = page.getByRole("dialog");
  await expect(compose.getByText("Selected quote", { exact: true })).toBeVisible();
  await expect(compose.getByText("Unselected paragraph", { exact: true })).toHaveCount(0);
  expect([...new Set(remoteRequests)]).toEqual([
    `${remoteOrigin}/logo.png`,
    `${remoteOrigin}/image-only.png`,
    `${remoteOrigin}/only.png`,
  ]);
  for (const headers of remoteHeaders) {
    expect(headers).not.toHaveProperty("referer");
    expect(headers).not.toHaveProperty("authorization");
  }
});

test("shows mail compose field outlines only during tab navigation", async ({
  authenticatedPage: page,
}) => {
  await stubCatalog(page);
  await page.route(/\/api\/workspace\/v1\/mail\/messages\/(\?|$)/, (route) =>
    route.fulfill({ json: [] }),
  );
  await page.goto(`/org/${E2E_ORGANIZATION_ID}/mail?account=${account}&folder=${inbox}`);
  await page.getByRole("button", { name: /^(new message|написать письмо)$/i }).click();

  const compose = page.getByRole("dialog", {
    name: /^(new message|новое письмо)$/i,
  });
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
        await route.fulfill({
          status: 404,
          json: { type: "RecordNotFound" },
        });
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
    const selectedButton = selectedRow.getByRole("button", {
      name: /^mail fixture 17\b/i,
    });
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
      return {
        id: first.dataset.mailMessageId,
        offset: first.getBoundingClientRect().top - top,
      };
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
          {
            kind: "text",
            content: index === 0 ? "Other text" : "x".repeat(165) + searchTerm,
          },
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
    return route.fulfill({
      json: snapshot.filter((message) => !message.read),
      headers,
    });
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
