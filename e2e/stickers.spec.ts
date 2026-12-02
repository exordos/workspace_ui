import {
  messageSuccess,
  messagesSuccess,
  topicsSuccess,
} from "./mocks/workspace-default-responses";
import { test, expect } from "./fixtures";
import { openStreamChatWithComposer } from "./helpers/navigate-messenger";
import { createMessengerPlacementUuid } from "../packages/web/src/applications/messenger/model/messages/messenger-message-identity.lib";
import { E2E_TOPIC_UUID } from "./mocks/workspace-default-responses";

const ID = "11111111-1111-4111-8111-111111111111";
const PEER_STICKER_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_TOPIC = "66666666-6666-4666-8666-666666666666";
const MARKDOWN = `![sticker](urn:sticker:${ID})`;
const WIDE_STICKER_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAeAAAADAAQAAAAD0dI26AAAAPUlEQVR4nO3LMQ0AAAwDoPo33VpYshd+0ofIsizLsizLsizLsizLsizLsizLsizLsizLsizLsizLsizLVwPlitWVoxJUkwAAAABJRU5ErkJggg==",
  "base64",
);
const WIDE_STICKER_FRAME = { width: 240, height: 96 };

test("Workspace sticker send and history reload @mock", async ({ authenticatedPage: page }) => {
  await useCurrentOrigin(page);
  let favorite = false;
  let failNextDownload = false;
  let downloadCount = 0;
  let peerDownloads = 0;
  let catalogGate: Promise<void> | undefined;
  let downloadGate: Promise<void> | undefined;
  let sendGate: Promise<void> | undefined;
  const [defaultTopic] = topicsSuccess();
  await page.route(/\/messenger\/stream_topics\/?(?:\?.*)?$/, (route) =>
    route.fulfill({
      json: [
        defaultTopic,
        { ...defaultTopic, uuid: OTHER_TOPIC, name: "Second topic", is_default: false },
      ],
    }),
  );
  await page.route("**/api/workspace/v1/messenger/stickers**", async (route) => {
    const url = new URL(route.request().url());
    const card = {
      id: ID,
      title: "Celebration",
      alt_text: "Sticker E2E celebration",
      emoji: [],
      tags: [],
      category: "sticker",
      media: { format: "png", url: `/api/workspace/v1/messenger/stickers/${ID}/actions/download` },
      is_favorite: favorite,
    };
    if (url.pathname.endsWith("/download")) {
      downloadCount += 1;
      if (url.pathname.endsWith(`/stickers/${PEER_STICKER_ID}/actions/download`))
        peerDownloads += 1;
      await downloadGate;
      expect(route.request().headers().authorization).toMatch(/^Bearer /);
      if (failNextDownload) {
        failNextDownload = false;
        await route.fulfill({ status: 503, body: "Temporary media outage" });
        return;
      }
      await route.fulfill({
        contentType: "image/png",
        body: WIDE_STICKER_PNG,
      });
    } else if (url.pathname.endsWith("/star/invoke")) {
      favorite = true;
      await route.fulfill({ status: 200, body: "" });
    } else if (url.pathname.endsWith("/unstar/invoke")) {
      favorite = false;
      await route.fulfill({ status: 200, body: "" });
    } else {
      await catalogGate;
      const requestedIds = url.searchParams.getAll("uuid");
      const peerCard = {
        ...card,
        id: PEER_STICKER_ID,
        alt_text: "Sticker from history",
        media: {
          ...card.media,
          url: `/api/workspace/v1/messenger/stickers/${PEER_STICKER_ID}/actions/download`,
        },
      };
      const cards =
        requestedIds.length > 0
          ? [card, peerCard].filter((entry) => requestedIds.includes(entry.id))
          : [card];
      await route.fulfill({
        json: cards,
        headers: { "X-Pagination-Limit": "50" },
      });
    }
  });
  const peerMessage = {
    ...messageSuccess(
      `![sticker](urn:sticker:${PEER_STICKER_ID})`,
      "33333333-3333-4333-8333-333333333333",
    ),
    topic_uuid: OTHER_TOPIC,
    author_uuid: "44444444-4444-4444-8444-444444444444",
    is_own: false,
  };
  let sentMessage: ReturnType<typeof messageSuccess> | null = null;
  await page.route(/\/api\/workspace\/v1\/messenger\/messages\/?(?:\?|$)/, async (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as { uuid: string; payload: { content: string } };
      await sendGate;
      sentMessage = {
        ...messageSuccess(body.payload.content),
        uuid: createMessengerPlacementUuid(E2E_TOPIC_UUID, body.uuid),
      };
      await route.fulfill({ status: 201, json: sentMessage });
    } else {
      const params = new URL(route.request().url()).searchParams;
      const read = params.get("read");
      const topic = params.get("topic_uuid");
      const messages = [...messagesSuccess(), peerMessage, ...(sentMessage ? [sentMessage] : [])];
      await route.fulfill({
        json: messages.filter(
          (message) =>
            (read == null || message.read === (read === "true")) &&
            (topic == null || message.topic_uuid === topic),
        ),
      });
    }
  });
  await openStreamChatWithComposer(page);
  await expect(
    page
      .locator("[data-workspace-message-bubble]")
      .getByText("E2E initial message", { exact: true }),
  ).toBeVisible();
  const draft = page.locator("textarea").first();
  await draft.fill("Unfinished text draft");
  const mediaButton = page.getByRole("button", { name: /^(эмодзи и стикеры|emoji and stickers)$/i });
  const stickersTab = page.getByRole("tab", { name: /стикеры|stickers/i });
  await mediaButton.click();
  const picker = page.getByTestId("composer-media-picker");
  await expect(picker.locator(".composer-emoji-picker")).toBeVisible();
  const emojiPlacement = await picker.boundingBox();
  await stickersTab.click();
  expect(await picker.boundingBox()).toEqual(emojiPlacement);
  const pickerImage = picker.locator('[data-sticker-media-status="ready"] img');
  await expect(picker.getByRole("combobox", { name: /категория|category/i })).toHaveCount(0);
  await expect(picker.getByRole("button", { name: "Sticker E2E celebration" })).toBeVisible();
  await picker.getByRole("button", { name: /добавить в избранное|add to favorites/i }).click();
  await expect(
    picker.getByRole("button", { name: /убрать из избранного|remove from favorites/i }),
  ).toBeVisible();
  await expect(pickerImage).toBeVisible();

  async function expectWarmCatalog(open: () => Promise<void>) {
    let releaseCatalog!: () => void;
    catalogGate = downloadGate = new Promise((resolve) => {
      releaseCatalog = resolve;
    });
    const refresh = page.waitForRequest((request) => {
      const url = new URL(request.url());
      return url.pathname.endsWith("/stickers/") && !url.searchParams.has("uuid");
    });
    const revalidatePreview = page.waitForRequest((request) =>
      new URL(request.url()).pathname.endsWith(`/stickers/${ID}/actions/download`),
    );
    try {
      await Promise.all([open(), refresh, revalidatePreview]);
      await expect(pickerImage).toBeVisible();
      await expect(picker.getByRole("status")).toHaveCount(0);
    } finally {
      releaseCatalog();
      catalogGate = downloadGate = undefined;
    }
  }

  await picker.getByRole("tab", { name: /^эмод[зж]и$|^emoji$/i }).click();
  await expectWarmCatalog(() => stickersTab.click());

  await expect
    .poll(() =>
      picker
        .locator("img")
        .first()
        .evaluate((node: HTMLImageElement) => node.complete && node.naturalWidth > 0),
    )
    .toBe(true);
  const image = page.locator('[data-sticker-message="true"] img');
  const downloadsBeforeSend = downloadCount;
  let releaseSend!: () => void;
  sendGate = catalogGate = new Promise((resolve) => {
    releaseSend = resolve;
  });
  try {
    const sent = page.waitForRequest(
      (request) =>
        request.method() === "POST" && /\/messages\/?$/.test(new URL(request.url()).pathname),
    );
    await picker.getByRole("button", { name: "Sticker E2E celebration" }).click();
    expect((await sent).postDataJSON()).toMatchObject({
      payload: { kind: "markdown", content: MARKDOWN },
    });
    await expect(
      page.locator('[data-outgoing-delivery-status] [data-sticker-media-status="ready"]'),
    ).toBeVisible();
    expect(downloadCount).toBe(downloadsBeforeSend);
    await expect(draft).toHaveValue("Unfinished text draft");
  } finally {
    releaseSend();
    sendGate = catalogGate = undefined;
  }
  await expect(
    page.locator('[data-outgoing-delivery-status] [data-sticker-message="true"]'),
  ).toHaveCount(0);
  await expect(image).toBeVisible();
  expect(downloadCount).toBe(downloadsBeforeSend);

  const imageBounds = await image.boundingBox();
  if (!imageBounds) throw new Error("Expected a visible sticker");
  expect(imageBounds).toMatchObject(WIDE_STICKER_FRAME);
  await image.hover();
  const bubble = page.locator("[data-workspace-message-bubble]").filter({ has: image });
  const reply = bubble.locator('[data-workspace-message-quick-action="reply"]');
  const reaction = bubble.locator('[data-workspace-message-quick-action="reaction"]');
  await expect(bubble.locator("[data-workspace-message-quick-actions]")).toHaveCSS("opacity", "1");
  const imageBottom = imageBounds.y + imageBounds.height;
  expect(await reply.boundingBox()).toMatchObject({ y: expect.closeTo(imageBounds.y - 12) });
  const reactionBounds = await reaction.boundingBox();
  if (!reactionBounds) throw new Error("Expected a visible quick reaction");
  expect(reactionBounds.y).toBeLessThan(imageBottom);
  expect(reactionBounds.y + reactionBounds.height).toBeGreaterThan(imageBottom - 12);
  const time = await bubble.locator("[data-sticker-message-meta-overlay]").boundingBox();
  if (!time) throw new Error("Expected a visible sticker timestamp");
  expect(time.y + time.height).toBeCloseTo(imageBottom - 6);

  const sidebar = page.getByRole("navigation", { name: "Chat list" });
  await sidebar.getByRole("link", { name: "General", exact: true }).hover();
  await sidebar.getByTestId("sidebar-stream-expand-chevron").click({ timeout: 5000 });
  const secondTopic = sidebar.locator(`[data-sidebar-topic-uuid="${OTHER_TOPIC}"]`);
  await secondTopic.click({ timeout: 5000 });
  await expect(page).toHaveURL(new RegExp(`/topic/${OTHER_TOPIC}$`));
  const historySticker = page.getByRole("img", { name: "Sticker from history" });
  await expect(historySticker).toBeVisible();
  const historyFrame = page
    .locator('[data-sticker-media-frame="true"]')
    .filter({ has: historySticker });
  expect(await historyFrame.boundingBox()).toMatchObject(WIDE_STICKER_FRAME);
  expect(await historySticker.boundingBox()).toEqual(await historyFrame.boundingBox());
  expect(peerDownloads).toBe(1);
  await expectWarmCatalog(() => mediaButton.click());
  await expect(stickersTab).toHaveAttribute("aria-selected", "true");
  await page.goBack();
  await expect(historySticker).toHaveCount(0);
  const historyRefresh = Promise.withResolvers<void>();
  catalogGate = historyRefresh.promise;
  try {
    const refreshing = page.waitForRequest((request) =>
      new URL(request.url()).searchParams.getAll("uuid").includes(PEER_STICKER_ID),
    );
    await secondTopic.click({ timeout: 5000 });
    await refreshing;
    await expect(historySticker).toBeVisible();
    expect(await historyFrame.boundingBox()).toMatchObject(WIDE_STICKER_FRAME);
    expect(peerDownloads).toBe(1);
  } finally {
    historyRefresh.resolve();
    catalogGate = undefined;
  }
  await page.goBack();
  failNextDownload = true;
  const lookup = Promise.withResolvers<void>();
  catalogGate = lookup.promise;
  try {
    await page.reload();
    const frame = page.locator('[data-sticker-media-frame="true"]');
    const frameSize = { width: 160, height: 160 };
    await expect(frame.getByRole("status")).toBeVisible();
    expect(await frame.boundingBox()).toMatchObject(frameSize);

    lookup.resolve();
    const retry = frame.getByRole("button", { name: /повторить|try again/i });
    await expect(retry).toBeVisible();
    expect(await frame.boundingBox()).toMatchObject(frameSize);

    await retry.click();
    const loadedImage = frame.locator('[data-sticker-media-status="ready"] img');
    await expect(loadedImage).toBeVisible();
    expect(await frame.boundingBox()).toMatchObject(WIDE_STICKER_FRAME);
    expect(await loadedImage.boundingBox()).toEqual(await frame.boundingBox());

    await mediaButton.click();
    await expect(stickersTab).toHaveAttribute("aria-selected", "true");
  } finally {
    lookup.resolve();
    catalogGate = undefined;
  }
});

test("Sticker management dialog keeps the picker open and edits a card @mock", async ({
  authenticatedPage: page,
}) => {
  await useCurrentOrigin(page);
  const { E2E_PROJECT_ID, E2E_USER_UUID } = await import("./mocks/workspace-default-responses");
  await page.route("**/api/core/v1/iam/clients/default/actions/introspect", (route) =>
    route.fulfill({
      json: {
        user_info: { uuid: E2E_USER_UUID },
        project_id: E2E_PROJECT_ID,
        otp_verified: true,
        permissions: ["workspace.sticker_catalog.manage"],
      },
    }),
  );
  let title = "Celebration";
  let category: "gif" | "sticker" = "sticker";
  await page.route("**/api/workspace/v1/messenger/stickers**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/import_archive/invoke")) {
      await route.fulfill({
        json: {
          created: 1,
          duplicates: 1,
          items: [
            { client_id: ID, file: "media/new.png", status: "created", sticker_uuid: ID },
            {
              client_id: "22222222-2222-4222-8222-222222222222",
              file: "media/duplicate.png",
              status: "duplicate",
              sticker_uuid: ID,
            },
          ],
        },
      });
      return;
    }
    if (url.pathname.endsWith("/download")) {
      await route.fulfill({
        contentType: "image/png",
        path: "packages/web/public/pwa-192x192.png",
      });
      return;
    }
    if (route.request().method() === "PUT") {
      expect(route.request().postDataJSON()).toEqual({
        title: "Updated celebration",
        category: "gif",
      });
      title = "Updated celebration";
      category = "gif";
    }
    const card = {
      id: ID,
      title,
      alt_text: "Sticker preview",
      tags: ["happy"],
      emoji: ["🎉"],
      category,
      is_favorite: false,
      media: { format: "png", url: `/api/workspace/v1/messenger/stickers/${ID}/actions/download` },
    };
    await route.fulfill({
      json: url.pathname.endsWith(ID) ? card : [card],
      headers: { "X-Pagination-Limit": "24" },
    });
  });
  await openStreamChatWithComposer(page);
  await page.getByRole("button", { name: /^(эмодзи и стикеры|emoji and stickers)$/i }).click();
  await page.getByRole("tab", { name: /стикеры|stickers/i }).click();
  await page
    .getByRole("button", { name: /управление каталогом стикеров|manage sticker catalog/i })
    .click();
  const dialog = page.getByRole("dialog", {
    name: /управление каталогом стикеров|manage sticker catalog/i,
  });
  await expect(dialog).toBeVisible();
  await dialog.locator('input[type="file"]').setInputFiles({
    name: "stickers.zip",
    mimeType: "application/zip",
    buffer: Buffer.from("mock archive"),
  });
  await dialog.getByRole("button", { name: /импортировать архив|import archive/i }).click();
  const rows = dialog.getByRole("listitem");
  await expect(rows).toHaveCount(2);
  for (const row of await rows.all()) {
    const frame = row.locator("[data-sticker-import-thumbnail]");
    await expect(frame).toHaveCSS("width", "48px");
    await expect(frame).toHaveCSS("height", "48px");
    const thumbnail = row.locator("img");
    await expect(thumbnail).toBeVisible();
    await expect
      .poll(() =>
        thumbnail.evaluate((node: HTMLImageElement) => node.complete && node.naturalWidth > 0),
      )
      .toBe(true);
  }
  await rows
    .first()
    .getByRole("button", { name: /^редактировать$|^edit$/i })
    .click();
  await dialog.getByLabel(/^название$|^title$/i).fill("Updated celebration");
  await dialog.getByRole("combobox", { name: /категория|category/i }).click();
  await dialog.getByRole("option", { name: "GIF", exact: true }).click();
  await dialog.getByRole("button", { name: /сохранить изменения|save changes/i }).click();
  await expect(dialog.getByText(/успешно сохранено|saved successfully/i)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("composer-media-picker")).toBeVisible();
});

// The isolated Playwright server may run on a port other than the standard fixture origin.
async function useCurrentOrigin(page: import("@playwright/test").Page): Promise<void> {
  await page.evaluate(() => {
    const key = "workspace-auth-sessions";
    const sessions = JSON.parse(localStorage.getItem(key) ?? "[]") as Array<{
      organizationOrigin: string;
    }>;
    for (const session of sessions) session.organizationOrigin = window.location.origin;
    localStorage.setItem(key, JSON.stringify(sessions));
  });
}
