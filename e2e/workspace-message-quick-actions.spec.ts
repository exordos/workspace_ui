import type { Locator, Page } from "@playwright/test";
import { createMessengerPlacementUuid } from "../packages/web/src/applications/messenger/model/messages/messenger-message-identity.lib";
import { test, expect } from "./fixtures";
import { expectReadyMessageComposer } from "./helpers/message-composer";
import { openStreamChatWithComposer } from "./helpers/navigate-messenger";
import {
  E2E_MESSAGE_UUID,
  E2E_PROJECT_ID,
  E2E_STREAM_UUID,
  E2E_TOPIC_UUID,
  E2E_USER_UUID,
  messageSuccess,
  streamsSuccess,
} from "./mocks/workspace-default-responses";

const QUICK_ACTIONS = "[data-workspace-message-quick-actions]";
const REPLY_ACTION = "[data-workspace-message-quick-action='reply']";
const REACTION_ACTION = "[data-workspace-message-quick-action='reaction']";
const REACTION_UUID = "88888888-8888-4888-8888-888888888888";
const ENCRYPTED_KEY_UUID = "77777777-7777-4777-8777-777777777777";
const ENCRYPTED_MESSAGE_TEXT = "Readable encrypted quick actions";

async function installDecryptedMessage(page: Page): Promise<void> {
  const content = await page.evaluate(
    async ({ streamUuid, keyUuid, plaintext }) => {
      const { useWorkspaceAuthStore } =
        await import("/src/entities/workspace-auth/workspace-auth.model.ts");
      const { ensureChatDeviceIdentity, realChatKeyStorage, realChatCryptoProvider } =
        await import("/src/applications/messenger/model/crypto/chat-crypto-resources.lib.ts");
      const runtime = useWorkspaceAuthStore.getState().getCurrentRuntimeContext();
      if (runtime == null) throw new Error("Missing test runtime");
      const device = await ensureChatDeviceIdentity(runtime, () => true);
      const key = await realChatCryptoProvider.createGroupKey();
      if (!key.ok) throw new Error("Key creation failed");
      await realChatKeyStorage.writeChatKey(
        { owner: runtime, deviceId: device.deviceId, streamUuid, keyUuid },
        { groupKey: key.value },
      );
      const encrypted = await realChatCryptoProvider.encryptMessage({
        groupKey: key.value,
        plaintext: new TextEncoder().encode(plaintext),
        context: { streamUuid, keyUuid },
      });
      if (!encrypted.ok) throw new Error("Encryption failed");
      return btoa(String.fromCharCode(...encrypted.value.bytes));
    },
    {
      streamUuid: E2E_STREAM_UUID,
      keyUuid: ENCRYPTED_KEY_UUID,
      plaintext: ENCRYPTED_MESSAGE_TEXT,
    },
  );
  const stream = {
    ...streamsSuccess()[0],
    encryption: true,
    current_encryption_key_uuid: ENCRYPTED_KEY_UUID,
  };
  type EncryptedTestMessage = Omit<ReturnType<typeof messageSuccess>, "payload"> & {
    payload: Record<string, string>;
  };
  const history: EncryptedTestMessage[] = [
    {
      ...messageSuccess(""),
      payload: { kind: "e2ee", key_uuid: ENCRYPTED_KEY_UUID, content },
    },
    {
      ...messageSuccess("", PREVIOUS_MESSAGE_UUID),
      created_at: "2026-07-16T10:01:00.000Z",
      payload: { kind: "e2ee", key_uuid: ENCRYPTED_KEY_UUID, content },
    },
  ];
  await page.route(/\/messenger\/streams\/?(?:[^?]*)?(?:\?.*)?$/, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const path = new URL(route.request().url()).pathname.replace(/\/$/, "");
    await route.fulfill({ json: path.endsWith("/streams") ? [stream] : stream });
  });
  await page.route(/\/messenger\/messages\/?(?:\?.*)?$/, async (route) => {
    if (route.request().method() === "GET") {
      const unreadOnly = new URL(route.request().url()).searchParams.get("read") === "false";
      return route.fulfill({ json: unreadOnly ? [] : history });
    }
    if (route.request().method() !== "POST") return route.fallback();
    const body = route.request().postDataJSON() as {
      uuid: string;
      payload: Record<string, string>;
    };
    const created = {
      ...messageSuccess("", createMessengerPlacementUuid(E2E_TOPIC_UUID, body.uuid)),
      payload: body.payload,
    };
    history.push(created);
    await route.fulfill({ status: 201, json: created });
  });
}

async function installReactionMutationMock(page: Page): Promise<void> {
  await page.route(/\/messenger\/message_reactions\/?(?:\?.*)?$/, async (route) => {
    if (route.request().method() !== "POST") {
      await route.fallback();
      return;
    }
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        uuid: REACTION_UUID,
        project_id: E2E_PROJECT_ID,
        message_uuid: E2E_MESSAGE_UUID,
        user_uuid: E2E_USER_UUID,
        emoji_name: (route.request().postDataJSON() as { emoji_name: string }).emoji_name,
        created_at: "2026-10-15T10:00:00.000Z",
        updated_at: "2026-10-15T10:00:00.000Z",
      }),
    });
  });
}

const PREVIOUS_MESSAGE_UUID = "66666666-6666-4666-8666-666666666666";

async function installNarrowMessages(
  page: Page,
  owner: "own" | "peer",
  text = "Second message with enough text to wrap onto multiple lines in a narrow chat.",
  options: {
    starred?: boolean;
    single?: boolean;
    previousMessage?: ReturnType<typeof messageSuccess>;
  } = {},
): Promise<void> {
  await page.setViewportSize({ width: 900, height: 844 });
  await page.route(/\/messenger\/messages\/?(?:\?.*)?$/, async (route) => {
    if (route.request().method() !== "GET") {
      await route.fallback();
      return;
    }
    const query = new URL(route.request().url()).searchParams;
    const messages = [
      options.previousMessage ?? messageSuccess("First short message", PREVIOUS_MESSAGE_UUID),
      {
        ...messageSuccess(text),
        starred: options.starred ?? false,
        created_at: "2026-07-16T10:01:00.000Z",
        updated_at: "2026-07-16T10:01:00.000Z",
      },
    ].map((message) =>
      owner === "own"
        ? message
        : {
            ...message,
            author_uuid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            is_own: false,
          },
    );
    const items =
      query.get("read") === "false" ? [] : options.single ? messages.slice(1) : messages;
    if (query.get("sort_dir") === "desc") items.reverse();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(items),
    });
  });
}

async function expectActionsHidden(actions: Locator): Promise<void> {
  await expect(actions).toHaveCSS("opacity", "0");
  await expect(actions).toHaveCSS("pointer-events", "none");
}

test.describe("Workspace message quick actions @mock", () => {
  test("Ctrl+L adds the message under the pointer and keeps the first answer", async ({
    authenticated,
  }) => {
    await installNarrowMessages(authenticated, "peer", "Second quote");
    await openStreamChatWithComposer(authenticated);
    const row = authenticated.locator(`[data-message-uuid='${E2E_MESSAGE_UUID}']`);
    await row.locator("[data-workspace-message-bubble='true']").hover();
    const composer = await expectReadyMessageComposer(authenticated);
    await composer.fill("Draft");
    await authenticated.keyboard.press("Control+l");
    await expect(authenticated.locator("[data-composer-reply-quote='true']")).toHaveCount(0);
    await expect(composer).toHaveValue("Draft");
    await composer.fill("");
    await authenticated.keyboard.press("Control+l");
    const quote = authenticated.locator("[data-composer-reply-quote='true']");
    await expect(quote).toContainText("Second quote");
    await composer.fill("Answer to keep");
    await authenticated
      .locator(`[data-message-uuid='${PREVIOUS_MESSAGE_UUID}'] [data-workspace-message-bubble]`)
      .hover();
    await authenticated.keyboard.press("Control+l");
    await expect(quote).toContainText("First short message");
    const tabs = authenticated
      .locator('[role="tablist"]')
      .filter({ has: authenticated.getByRole("tab", { name: /ответ|reply/i }) })
      .getByRole("tab");
    await expect(tabs).toHaveCount(2);
    await tabs.first().click();
    await expect(quote).toContainText("Second quote");
    await expect(composer).toHaveValue("Answer to keep");
  });

  test("Ctrl+L quotes the selected part of a message", async ({ authenticated }) => {
    await openStreamChatWithComposer(authenticated);
    const row = authenticated.locator(`[data-message-uuid='${E2E_MESSAGE_UUID}']`);
    const bubble = row.locator("[data-workspace-message-bubble='true']");
    await bubble.focus();
    await bubble.getByText("E2E initial message", { exact: true }).evaluate((body) => {
      const range = document.createRange();
      range.setStart(body.firstChild!, 4);
      range.setEnd(body.firstChild!, 11);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
    });
    await authenticated.keyboard.press("Control+l");
    const quote = authenticated.locator("[data-composer-reply-quote='true']");
    await expect(quote).toContainText("initial");
    await expect(quote).not.toContainText("E2E initial message");
  });

  test("decrypted messages expose hover reactions and send a genuinely encrypted quick reply", async ({
    authenticatedPage: page,
  }) => {
    const draftWrites: unknown[] = [];
    await page.route(/\/messenger\/drafts\/?(?:[^?]*)?(?:\?.*)?$/, async (route) => {
      if (["POST", "PUT", "PATCH"].includes(route.request().method())) {
        draftWrites.push(route.request().postDataJSON());
      }
      await route.fallback();
    });
    await installDecryptedMessage(page);
    await installReactionMutationMock(page);
    await openStreamChatWithComposer(page);
    const row = page.locator(`[data-message-uuid='${E2E_MESSAGE_UUID}']`);
    const bubble = row.locator("[data-workspace-message-bubble='true']");
    const actions = row.locator(QUICK_ACTIONS);
    await expect(bubble).toContainText(ENCRYPTED_MESSAGE_TEXT);
    await expect(bubble).not.toHaveAttribute("data-encrypted-message-locked", "true");
    await page.mouse.move(0, 0);
    await expectActionsHidden(actions);
    await bubble.hover();
    await expect(actions).toHaveCSS("opacity", "1");
    await expect(row.locator(REPLY_ACTION)).toBeVisible();
    await row.locator(REACTION_ACTION).hover();
    const panel = row.locator("[data-workspace-message-quick-reactions='true']");
    await expect(panel).toHaveAttribute("data-expanded", "true");
    const reaction = page.waitForRequest(
      (request) => request.method() === "POST" && /\/message_reactions\/?$/.test(request.url()),
    );
    await panel.locator("[data-workspace-message-quick-reaction='👍']").click();
    expect((await reaction).postDataJSON()).toEqual({
      message_uuid: E2E_MESSAGE_UUID,
      emoji_name: "👍",
    });
    await expect(row.locator("[data-workspace-message-reaction-chip='true']")).toContainText("👍");
    await bubble.hover();
    await row.locator(REPLY_ACTION).click();
    const quote = page.locator("[data-composer-reply-quote='true']");
    await expect(quote).toBeVisible();
    const answer = "Encrypted answer from hover reply";
    const composer = await expectReadyMessageComposer(page);
    await composer.fill(`${answer} @e2e`);
    await page.getByRole("option", { name: /E2E User/ }).click();
    await expect(composer).toHaveValue(`${answer} @E2E User `);
    const second = page.locator(
      `[data-message-uuid='${PREVIOUS_MESSAGE_UUID}'] [data-workspace-message-bubble='true']`,
    );
    await second.hover();
    await page.keyboard.press("Control+l");
    const tabs = page
      .locator('[role="tablist"]')
      .filter({ has: page.getByRole("tab", { name: /ответ|reply/i }) })
      .getByRole("tab");
    await expect(tabs).toHaveCount(2);
    const secondAnswer = "Second encrypted answer";
    await composer.fill(`${secondAnswer} #gen`);
    await page.getByRole("option", { name: /^G General$/ }).click();
    const streamReference = `[General](urn:stream:${E2E_STREAM_UUID})`;
    await tabs.first().click();
    await expect(composer).toHaveValue(`${answer} @E2E User `);
    await tabs.last().click();
    await expect(composer).toHaveValue(`${secondAnswer} ${streamReference} `);
    const sent = page.waitForRequest(
      (request) => request.method() === "POST" && /\/messenger\/messages\/?$/.test(request.url()),
    );
    await page
      .getByRole("form", { name: /поле ввода сообщения|message composer/i })
      .getByRole("button")
      .last()
      .click();
    const request = await sent;
    const payload = request.postDataJSON() as {
      uuid: string;
      payload: { kind: string; key_uuid: string; content: string };
    };
    expect(payload.payload.kind).toBe("e2ee");
    expect(payload.payload.key_uuid).toBe(ENCRYPTED_KEY_UUID);
    expect(request.postData()).not.toContain(ENCRYPTED_MESSAGE_TEXT);
    expect(request.postData()).not.toContain(answer);
    expect(request.postData()).not.toContain("Second encrypted answer");
    expect(request.postData()).not.toContain("urn:quote:");
    expect(request.postData()).not.toContain("urn:user:");
    expect(request.postData()).not.toContain("urn:stream:");
    const decrypted = await page.evaluate(
      async ({ streamUuid, keyUuid, content }) => {
        const { useWorkspaceAuthStore } =
          await import("/src/entities/workspace-auth/workspace-auth.model.ts");
        const { realChatKeyStorage, realChatCryptoProvider } =
          await import("/src/applications/messenger/model/crypto/chat-crypto-resources.lib.ts");
        const runtime = useWorkspaceAuthStore.getState().getCurrentRuntimeContext();
        if (runtime == null) throw new Error("Missing test runtime");
        const device = await realChatKeyStorage.readDeviceIdentity(runtime);
        if (device == null) throw new Error("Missing test device");
        const key = await realChatKeyStorage.readChatKey({
          owner: runtime,
          deviceId: device.deviceId,
          streamUuid,
          keyUuid,
        });
        if (key?.groupKey == null) throw new Error("Missing test key");
        const result = await realChatCryptoProvider.decryptMessage({
          groupKey: key.groupKey,
          envelope: {
            bytes: Uint8Array.from(atob(content), (character) => character.charCodeAt(0)),
          },
          context: { streamUuid, keyUuid },
        });
        if (!result.ok) throw new Error("Submitted reply decryption failed");
        return new TextDecoder().decode(result.value);
      },
      {
        streamUuid: E2E_STREAM_UUID,
        keyUuid: ENCRYPTED_KEY_UUID,
        content: payload.payload.content,
      },
    );
    expect(decrypted).toContain(`urn:quote:${E2E_MESSAGE_UUID}`);
    expect(decrypted).toContain(`${answer} [E2E User](urn:user:${E2E_USER_UUID})`);
    expect(decrypted).toContain(`${secondAnswer} ${streamReference}`);
    expect(decrypted).toContain(`urn:quote:${PREVIOUS_MESSAGE_UUID}`);
    await expect(composer).toHaveValue("");
    await expect(quote).toHaveCount(0);
    const replyUuid = createMessengerPlacementUuid(E2E_TOPIC_UUID, payload.uuid);
    const savedReply = page.locator(`[data-message-uuid='${replyUuid}']`);
    await expect(savedReply).toHaveAttribute("data-message-kind", "server");
    await expect(savedReply).toContainText(answer);
    await expect(savedReply.getByRole("button", { name: "@E2E User" })).toHaveAttribute(
      "data-workspace-user-uuid",
      E2E_USER_UUID,
    );
    await expect(savedReply.locator("[data-workspace-quote='true']")).toHaveCount(2);
    await expect(savedReply.locator("[data-workspace-quote='true']").first()).toContainText(
      ENCRYPTED_MESSAGE_TEXT,
    );
    await expect(savedReply.locator("blockquote.workspace-message-quote-reference")).toHaveCount(0);

    await page.reload();
    await expect(savedReply).toContainText(answer);
    await expect(savedReply.locator("[data-workspace-quote='true']")).toHaveCount(2);
    await expect(savedReply.locator("[data-workspace-quote='true']").first()).toContainText(
      ENCRYPTED_MESSAGE_TEXT,
    );
    expect(JSON.stringify(draftWrites)).not.toContain(answer);
    expect(JSON.stringify(draftWrites)).not.toContain("Second encrypted answer");
    expect(JSON.stringify(draftWrites)).not.toContain(ENCRYPTED_MESSAGE_TEXT);
  });

  test("removing a decrypted message key replaces hover actions with the persistent key request", async ({
    authenticatedPage: page,
  }) => {
    await installDecryptedMessage(page);
    await openStreamChatWithComposer(page);
    const row = page.locator(`[data-message-uuid='${E2E_MESSAGE_UUID}']`);
    const bubble = row.locator("[data-workspace-message-bubble='true']");
    await expect(bubble).toContainText(ENCRYPTED_MESSAGE_TEXT);
    await bubble.hover();
    await expect(row.locator(REPLY_ACTION)).toBeVisible();
    await page
      .getByRole("button", { name: /^(channel info|информация о канале)$/i })
      .first()
      .click();
    await page.getByRole("button", { name: /^(settings|настройки)$/i }).click();
    await page.getByRole("button", { name: /^(encryption keys|ключи шифрования)$/i }).click();
    const drawer = page.locator("[data-encrypted-chat-screen='key']");
    await drawer
      .getByRole("button", { name: /Keys on this device \(1\)|Ключи на этом устройстве \(1\)/i })
      .click();
    await drawer.getByRole("button", { name: new RegExp(ENCRYPTED_KEY_UUID) }).click();
    const detail = page.locator("[data-encrypted-chat-screen='local-key']");
    await detail
      .getByRole("button", { name: /^(delete from this device|удалить с этого устройства)$/i })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /^(delete from this device|удалить с этого устройства)$/i })
      .click();
    await expect(bubble).toHaveAttribute("data-encrypted-message-locked", "true");
    await expect(bubble).not.toContainText(ENCRYPTED_MESSAGE_TEXT);
    await expect(row.locator(REPLY_ACTION)).toHaveCount(0);
    await expect(row.locator(REACTION_ACTION)).toHaveCount(0);
    await page.mouse.move(0, 0);
    await expect(row.locator(QUICK_ACTIONS)).toHaveCSS("opacity", "1");
    await expect(
      row.locator("[data-workspace-message-quick-action='request-message-key']"),
    ).toBeVisible();
  });

  test("reveals actions on hover and keyboard focus, and sends a reply to the message", async ({
    authenticated,
  }, testInfo) => {
    await openStreamChatWithComposer(authenticated);
    const row = authenticated.locator(`[data-message-uuid='${E2E_MESSAGE_UUID}']`);
    const bubble = row.locator("[data-workspace-message-bubble='true']");
    const actions = row.locator(QUICK_ACTIONS);
    await expect(actions).toBeAttached();
    await authenticated.mouse.move(0, 0);
    await expectActionsHidden(actions);

    await bubble.hover();
    await expect(actions).toHaveCSS("opacity", "1");
    await expect(actions.locator(REPLY_ACTION)).toBeVisible();
    await expect(actions.locator(REPLY_ACTION)).toHaveText(/ответить|reply/i);
    await expect(actions.locator(REACTION_ACTION)).toBeVisible();
    const hoverScreenshotPath = testInfo.outputPath("message-quick-actions-hover.png");
    await row.screenshot({ path: hoverScreenshotPath });
    await testInfo.attach("message-quick-actions-hover", {
      path: hoverScreenshotPath,
      contentType: "image/png",
    });

    await authenticated.mouse.move(0, 0);
    await expectActionsHidden(actions);
    await bubble.locator("[data-message-body] p").first().click();
    await authenticated.mouse.move(0, 0);
    await expect(bubble).toBeFocused();
    await expectActionsHidden(actions);

    // The same focused bubble must reveal its actions when keyboard navigation resumes.
    await authenticated.keyboard.press("Shift+Tab");
    await authenticated.keyboard.press("Tab");
    await expect(bubble).toBeFocused();
    await expect(actions).toHaveCSS("opacity", "1");
    await authenticated.keyboard.press("Tab");
    const starred = row.getByRole("button", {
      name: /добавить в избранные сообщения|add to starred messages/i,
    });
    await expect(starred).toBeFocused();
    await expect(starred).toHaveCSS("opacity", "1");
    await authenticated.keyboard.press("Tab");
    await expect(actions.locator(REPLY_ACTION)).toBeFocused();
    await expect(actions).toHaveCSS("opacity", "1");
    await authenticated.keyboard.press("Tab");
    await expect(actions.locator(REACTION_ACTION)).toBeFocused();
    const panel = row.locator("[data-workspace-message-quick-reactions='true']");
    await expect(panel).toHaveAttribute("data-expanded", "true");
    await authenticated.keyboard.press("ArrowUp");
    await authenticated.keyboard.press("Escape");
    await expect(panel).toHaveAttribute("data-expanded", "false");
    await expect(actions.locator(REACTION_ACTION)).toBeFocused();
    await expect(actions).toHaveCSS("opacity", "1");
    await authenticated.keyboard.press("Shift+Tab");
    await expect(actions.locator(REPLY_ACTION)).toBeFocused();
    await authenticated.keyboard.press("Enter");

    const quote = authenticated.locator("[data-composer-reply-quote='true']");
    await expect(quote).toContainText("E2E initial message");
    const composer = await expectReadyMessageComposer(authenticated);
    await composer.fill("Answer from the quick reply action");
    const sent = authenticated.waitForRequest(
      (request) => request.method() === "POST" && /\/messenger\/messages\/?$/.test(request.url()),
    );
    await authenticated
      .getByRole("form", { name: /поле ввода сообщения|message composer/i })
      .getByRole("button")
      .last()
      .click();
    const payload = (await sent).postDataJSON() as { payload?: { content?: string } };
    expect(payload.payload?.content).toContain(`urn:quote:${E2E_MESSAGE_UUID}`);
    expect(payload.payload?.content).toContain("Answer from the quick reply action");
    await expect(composer).toHaveValue("");
    await expect(quote).toHaveCount(0);
  });

  test("reserves the inline slot only while hovered or bookmarked", async ({
    authenticated: page,
  }) => {
    await installNarrowMessages(page, "own", "ку");
    await openStreamChatWithComposer(page);
    const bubble = page.locator(
      `[data-message-uuid='${E2E_MESSAGE_UUID}'] [data-workspace-message-bubble]`,
    );
    await page.mouse.move(0, 0);
    await expect(bubble).toHaveAttribute("data-bookmark-slot", "inline");
    const width = () => bubble.evaluate((el) => el.offsetWidth);
    const initial = await width();
    const button = bubble.locator("[data-message-starred] button");
    await expect(button).toHaveCSS("pointer-events", "none");
    await expect(bubble.locator("[data-message-starred]")).toHaveCSS("pointer-events", "none");
    for (const [starred, reject] of [
      [true, false],
      [false, true],
      [false, false],
    ] as const) {
      const response = Promise.withResolvers<void>();
      await page.route(
        /\/messenger\/messages\/[^/]+\/actions\/(?:un)?star\/invoke/,
        async (route) => {
          await response.promise;
          if (reject) {
            await route.fulfill({ status: 403, json: { detail: "Forbidden" } });
            return;
          }
          await route.fulfill({
            json: {
              ...messageSuccess("ку"),
              starred: new URL(route.request().url()).pathname.includes("/actions/star/"),
              created_at: "2026-07-16T10:01:00.000Z",
            },
          });
        },
        { times: 1 },
      );
      try {
        await bubble.hover();
        await button.click();
        await page.mouse.move(0, 0);
        await expect(button).toBeDisabled();
        await expect(button).toHaveAttribute("aria-pressed", String(starred));
        await expect.poll(width).toBe(initial + (starred ? 28 : 0));
      } finally {
        response.resolve();
      }
      const confirmed = reject ? !starred : starred;
      await expect(button).toBeEnabled();
      await expect(button).toHaveAttribute("aria-pressed", String(confirmed));
      await expect.poll(width).toBe(initial + (confirmed ? 28 : 0));
    }
  });

  test("adds the collapsed first reaction and removes it from the expanded list through the Workspace API", async ({
    authenticated,
  }) => {
    await installNarrowMessages(authenticated, "own", "ку", { starred: true });
    await installReactionMutationMock(authenticated);
    await openStreamChatWithComposer(authenticated);
    const row = authenticated.locator(`[data-message-uuid='${E2E_MESSAGE_UUID}']`);
    const bubble = row.locator("[data-workspace-message-bubble]");
    const marker = bubble.locator("[data-message-starred='true']");
    const expectInline = async () => {
      await expect(bubble).toHaveAttribute("data-bookmark-slot", "inline");
      await expect
        .poll(async () =>
          marker.evaluate((node) => {
            const time = node.parentElement?.querySelector("[data-message-time]");
            if (!time) return false;
            const mark = node.getBoundingClientRect();
            const clock = time.getBoundingClientRect();
            return mark.right <= clock.left && mark.bottom > clock.top && mark.top < clock.bottom;
          }),
        )
        .toBe(true);
    };
    await expectInline();
    const heart = row.locator(REACTION_ACTION);
    const firstGlyph = await heart.getAttribute("data-workspace-message-quick-reaction");
    if (firstGlyph == null) throw new Error("First reaction glyph is unavailable");
    await row.locator("[data-workspace-message-bubble='true']").hover();
    const added = authenticated.waitForRequest(
      (request) => request.method() === "POST" && /\/message_reactions\/?$/.test(request.url()),
    );
    await heart.click();
    expect((await added).postDataJSON()).toEqual({
      message_uuid: E2E_MESSAGE_UUID,
      emoji_name: firstGlyph,
    });
    const chip = row.locator("[data-workspace-message-reaction-chip='true']");
    await expect(chip).toHaveCount(1);
    await expect(chip).toHaveAttribute("aria-pressed", "true");
    await expect(chip).toHaveAttribute("data-workspace-message-reaction-pending", "false");
    await expect(chip).toContainText(firstGlyph);

    await expect(bubble).not.toHaveAttribute("data-bookmark-slot", "inline");
    await expect
      .poll(async () =>
        marker.evaluate((node) => {
          const bounds = node.parentElement?.getBoundingClientRect();
          if (!bounds) return false;
          const mark = node.getBoundingClientRect();
          return (
            mark.top >= bounds.top &&
            mark.top - bounds.top <= 12 &&
            mark.right <= bounds.right &&
            bounds.right - mark.right <= 12
          );
        }),
      )
      .toBe(true);

    // The reaction footer changes bubble dimensions and moves its corner action.
    await row.locator("[data-workspace-message-bubble='true']").hover();
    await heart.hover();
    await expect(row.locator("[data-workspace-message-quick-reactions='true']")).toHaveAttribute(
      "data-expanded",
      "true",
    );
    const removed = authenticated.waitForRequest(
      (request) =>
        request.method() === "DELETE" &&
        new URL(request.url()).pathname.endsWith(`/message_reactions/${REACTION_UUID}`),
    );
    await heart.click();
    await removed;
    await expect(chip).toHaveCount(0);
    await expectInline();
  });

  test("keeps Reply in place when hovering the bookmark in a wide outgoing message", async ({
    authenticated,
  }) => {
    await installNarrowMessages(authenticated, "own", "Я скажу, когда проверять можно");
    await openStreamChatWithComposer(authenticated);
    const row = authenticated.locator(`[data-message-uuid='${E2E_MESSAGE_UUID}']`);
    const bubble = row.locator("[data-workspace-message-bubble='true']");
    await expect(bubble).toHaveAttribute("data-bookmark-slot", "inline");
    expect(await bubble.evaluate((element) => element.offsetWidth)).toBeGreaterThanOrEqual(184);

    await bubble.hover();
    await bubble.locator("[data-message-starred] button").hover();
    await expect(row.locator(REPLY_ACTION).locator("..")).toHaveCSS("translate", "none");
  });

  test("preserves the intended click when Reply and the previous bookmark share a pointer path", async ({
    authenticated: page,
  }) => {
    const previousMessage = { ...messageSuccess("Да", PREVIOUS_MESSAGE_UUID), starred: true };
    await installNarrowMessages(page, "own", "ку", { previousMessage });
    await page.route(`**/messages/${PREVIOUS_MESSAGE_UUID}/actions/unstar/invoke`, (route) =>
      route.fulfill({ json: { ...previousMessage, starred: false } }),
    );
    await openStreamChatWithComposer(page);

    const previousBookmark = page.locator(
      `[data-message-uuid='${PREVIOUS_MESSAGE_UUID}'] [data-message-starred] button`,
    );
    const bubble = page.locator(
      `[data-message-uuid='${E2E_MESSAGE_UUID}'] [data-workspace-message-bubble]`,
    );
    const reply = bubble.locator(REPLY_ACTION);
    const replyRow = reply.locator("..");
    await expect(previousBookmark).toHaveAttribute("aria-pressed", "true");
    await expect(bubble).toHaveAttribute("data-bookmark-slot", "inline");
    await bubble.hover();
    await bubble.locator("[data-message-starred] button").hover();
    await expect(replyRow).toHaveCSS("translate", "0px -8px");

    const lifted = await reply.boundingBox();
    const neighbor = await previousBookmark.boundingBox();
    if (!lifted || !neighbor) throw new Error("Reply or bookmark bounds are unavailable");
    const x = neighbor.x + neighbor.width / 2;
    const liftedTargetY = lifted.y + 4;
    expect(liftedTargetY).toBeGreaterThan(neighbor.y);
    expect(liftedTargetY).toBeLessThan(neighbor.y + neighbor.height);

    await page.mouse.move(x, liftedTargetY, { steps: 4 });
    await expect(replyRow).toHaveCSS("translate", "none");
    await page.mouse.click(x, liftedTargetY);
    await expect(page.locator("[data-composer-reply-quote='true']")).toContainText("ку");
    await expect(previousBookmark).toHaveAttribute("aria-pressed", "true");

    await page.mouse.move(0, 0);
    await bubble.hover({
      position: { x: 14, y: (await bubble.evaluate((el) => el.offsetHeight)) - 5 },
    });
    await reply.hover();
    await expect(replyRow).toHaveCSS("translate", "none");
    const updatedNeighbor = await previousBookmark.boundingBox();
    if (!updatedNeighbor) throw new Error("Bookmark bounds are unavailable");
    const neighborX = updatedNeighbor.x + updatedNeighbor.width / 2;
    const neighborY = updatedNeighbor.y + updatedNeighbor.height / 2;
    await page.mouse.move(neighborX, neighborY, { steps: 8 });
    await page.mouse.click(neighborX, neighborY);
    await expect(previousBookmark).toHaveAttribute("aria-pressed", "false");
  });

  for (const owner of ["own", "peer"] as const) {
    test(`opens the ${owner} scrollable reaction capsule on hover and applies a selected emoji`, async ({
      authenticated,
    }, testInfo) => {
      await installNarrowMessages(authenticated, owner);
      await installReactionMutationMock(authenticated);
      await openStreamChatWithComposer(authenticated);
      const row = authenticated.locator(`[data-message-uuid='${E2E_MESSAGE_UUID}']`);
      const bubble = row.locator("[data-workspace-message-bubble='true']");
      await bubble.click({ button: "right" });
      const menu = authenticated.locator("[data-menu-source='context'][data-menu-open='true']");
      await expect(menu).toBeVisible();
      const expectedReactionOrder = await menu
        .locator("[data-workspace-message-quick-reaction]")
        .evaluateAll((elements) =>
          elements.map((element) => element.getAttribute("data-workspace-message-quick-reaction")),
        );
      expect(expectedReactionOrder).toHaveLength(6);
      await authenticated.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
      await bubble.hover();
      await row.locator(REACTION_ACTION).hover();
      const panel = row.locator("[data-workspace-message-quick-reactions='true']");
      await expect(panel).toBeVisible();
      await expect(panel).toHaveAttribute("data-expanded", "true");
      await expect.poll(async () => (await panel.boundingBox())?.width).toBe(40);
      const scroll = panel.locator("[data-workspace-message-quick-reaction-scroll='true']");
      const options = scroll.locator("[data-workspace-message-quick-reaction]");
      await expect(options).toHaveCount(expectedReactionOrder.length);
      await expect(panel.locator("button")).toHaveCount(expectedReactionOrder.length);
      expect(
        await options.evaluateAll((elements) =>
          elements.map((element) => element.getAttribute("data-workspace-message-quick-reaction")),
        ),
      ).toEqual(expectedReactionOrder);
      const first = options.first();
      await expect(first).toHaveAttribute("data-workspace-message-quick-action", "reaction");
      await expect(scroll.locator(REACTION_ACTION)).toHaveCount(1);
      const panelBounds = await panel.boundingBox();
      if (panelBounds == null) throw new Error("Reaction panel bounds are unavailable");
      const metrics = await scroll.evaluate((element) => {
        const style = getComputedStyle(element);
        const scrollbar = getComputedStyle(element, "::-webkit-scrollbar");
        return {
          scrollHeight: element.scrollHeight,
          clientHeight: element.clientHeight,
          scrollbarHidden: style.scrollbarWidth === "none" || scrollbar.display === "none",
        };
      });
      expect(panelBounds.height).toBeLessThanOrEqual(176);
      expect(panelBounds.width).toBeLessThanOrEqual(48);
      expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight);
      expect(metrics.scrollbarHidden).toBe(true);
      await scroll.hover();
      await authenticated.mouse.wheel(0, -600);
      await expect.poll(() => scroll.evaluate((element) => element.scrollTop)).toBeLessThan(0);
      await expect
        .poll(() =>
          first.evaluate((element) => {
            const viewport = element.closest("[data-workspace-message-quick-reaction-scroll]");
            return (
              element.getBoundingClientRect().top - (viewport?.getBoundingClientRect().bottom ?? 0)
            );
          }),
        )
        .toBeGreaterThanOrEqual(0);
      await authenticated.mouse.wheel(0, 600);
      await expect.poll(() => scroll.evaluate((element) => element.scrollTop)).toBe(0);
      await expect(first).toBeInViewport({ ratio: 1 });
      const screenshotPath = testInfo.outputPath(`message-reaction-list-${owner}.png`);
      await authenticated.screenshot({ path: screenshotPath });
      await testInfo.attach(`message-reaction-list-${owner}`, {
        path: screenshotPath,
        contentType: "image/png",
      });
      const added = authenticated.waitForRequest(
        (request) => request.method() === "POST" && /\/message_reactions\/?$/.test(request.url()),
      );
      await panel.locator("[data-workspace-message-quick-reaction='👍']").click();
      expect((await added).postDataJSON()).toEqual({
        message_uuid: E2E_MESSAGE_UUID,
        emoji_name: "👍",
      });
      const chip = row.locator("[data-workspace-message-reaction-chip='true']");
      await expect(chip).toHaveCount(1);
      await expect(chip).toHaveAttribute("aria-pressed", "true");
      await expect(chip).toHaveAttribute("data-workspace-message-reaction-pending", "false");
      await expect(chip).toContainText("👍");
    });

    test(`keeps ${owner} quick actions aligned with the bubble edges in a narrow chat`, async ({
      authenticated,
    }, testInfo) => {
      await installNarrowMessages(authenticated, owner, "ку");
      await openStreamChatWithComposer(authenticated);
      const row = authenticated.locator(`[data-message-uuid='${E2E_MESSAGE_UUID}']`);
      const bubble = row.locator("[data-workspace-message-bubble='true']");
      await authenticated.mouse.move(0, 0);
      await expect(bubble).toHaveAttribute("data-bookmark-slot", "inline");
      const size = () => bubble.evaluate((el) => [el.offsetWidth, el.offsetHeight] as const);
      const [width, height] = await size();
      // Reveal the actions without hovering the bookmark yet.
      await bubble.hover({ position: { x: 14, y: height - 5 } });
      await expect.poll(size).toEqual([width + 28, height]);
      const actions = row.locator(QUICK_ACTIONS);
      await expect(actions).toHaveCSS("opacity", "1");
      const reply = actions.locator(REPLY_ACTION);
      const reaction = actions.locator(REACTION_ACTION);
      await expect(reply).toHaveText(/ответить|reply/i);
      const narrowScreenshotPath = testInfo.outputPath("message-quick-actions-narrow.png");
      await authenticated.screenshot({ path: narrowScreenshotPath });
      await testInfo.attach("message-quick-actions-narrow", {
        path: narrowScreenshotPath,
        contentType: "image/png",
      });
      const replyBounds = await reply.boundingBox();
      const reactionBounds = await reaction.boundingBox();
      const bubbleBounds = await bubble.boundingBox();
      const mainBounds = await authenticated.locator("main").boundingBox();
      if (
        replyBounds == null ||
        reactionBounds == null ||
        bubbleBounds == null ||
        mainBounds == null
      )
        throw new Error("Message bounds are unavailable");
      for (const bounds of [replyBounds, reactionBounds]) {
        expect(bounds.x).toBeGreaterThanOrEqual(mainBounds.x);
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(mainBounds.x + mainBounds.width + 1);
      }
      expect(replyBounds.y).toBeLessThan(bubbleBounds.y);
      expect(replyBounds.y + replyBounds.height / 2).toBeCloseTo(bubbleBounds.y, 0);
      expect(reactionBounds.y + reactionBounds.height / 2).toBeGreaterThan(
        bubbleBounds.y + bubbleBounds.height / 2,
      );
      expect(reactionBounds.y).toBeLessThanOrEqual(bubbleBounds.y + bubbleBounds.height);
      expect(replyBounds.height).toBe(24);
      const accepted = bubble.locator('[data-outgoing-delivery-status="accepted"]');
      await expect(accepted).toHaveCount(owner === "own" ? 1 : 0);
      // Own messages add a 12px check and a 4px gap after the time.
      const receiptSpace = owner === "own" ? 16 : 0;
      expect(width).toBeLessThan(112 + receiptSpace);
      const textToMarkerGap = await bubble.evaluate((element) => {
        const paragraph = element.querySelector("[data-message-body] p");
        const marker = element.querySelector("[data-message-starred]");
        if (paragraph == null || marker == null)
          throw new Error("Message text or marker is missing");
        const range = document.createRange();
        range.selectNodeContents(paragraph);
        return marker.getBoundingClientRect().left - range.getBoundingClientRect().right;
      });
      expect(textToMarkerGap).toBeGreaterThanOrEqual(6);
      expect(textToMarkerGap).toBeLessThanOrEqual(12);
      const reactionCenter = reactionBounds.x + reactionBounds.width / 2;
      expect(
        owner === "own"
          ? replyBounds.x - bubbleBounds.x
          : bubbleBounds.x + bubbleBounds.width - replyBounds.x - replyBounds.width,
      ).toBeCloseTo(12, 0);
      expect(reactionCenter).toBeCloseTo(
        owner === "own" ? bubbleBounds.x - 12 : bubbleBounds.x + bubbleBounds.width + 12,
        0,
      );

      await bubble.locator("[data-message-starred] button").hover();
      const replyTop = async () => (await reply.boundingBox())?.y;
      await expect.poll(replyTop).toBe(replyBounds.y - 8);
      await reply.hover();
      await expect.poll(replyTop).toBe(replyBounds.y);

      await authenticated.mouse.move(0, 0);
      await expect.poll(size).toEqual([width, height]);
    });

    for (const [length, text] of [
      ["short", "ку"],
      ["blockquote", "> Достаточно длинная цитата\n\nОк"],
      [
        "long",
        "A long message that wraps onto several lines and keeps the message content away from the marker in the upper corner.",
      ],
      ["code", '```typescript\nconst message = "hello world";\n```'],
    ] as const) {
      for (const starred of [false, true]) {
        test(`keeps ${owner} ${length} message content clear of the ${starred ? "selected" : "hover"} marker`, async ({
          authenticated: page,
        }) => {
          // A peer's author row would keep the marker away from the quote.
          const single = length !== "blockquote";
          await installNarrowMessages(page, owner, text, { starred, single });
          await openStreamChatWithComposer(page);
          const bubble = page.locator(
            `[data-message-uuid='${E2E_MESSAGE_UUID}'] [data-workspace-message-bubble='true']`,
          );
          if (starred) await page.mouse.move(0, 0);
          else await bubble.hover();
          const marker = bubble.locator("[data-message-starred]");
          await expect(marker).toHaveAttribute("data-message-starred", String(starred));
          if (length === "short" && owner === "own") {
            await expect(bubble).toHaveAttribute("data-bookmark-slot", "inline");
          }
          const geometry = () =>
            bubble.evaluate((element) => {
              const marker = element.querySelector<HTMLElement>("[data-message-starred]");
              const paragraph = element.querySelector(
                "[data-message-body] p, [data-message-body] pre code",
              );
              const time = element.querySelector("span[data-message-meta-placement]");
              if (!marker || !paragraph || !time) throw new Error("Message content is missing");
              const range = document.createRange();
              range.selectNodeContents(paragraph);
              const markerBounds = marker.getBoundingClientRect();
              const intersects = (rect: DOMRect) =>
                rect.left < markerBounds.right &&
                rect.right > markerBounds.left &&
                rect.top < markerBounds.bottom &&
                rect.bottom > markerBounds.top;
              const author = element.querySelector("[data-peer-author-label='true']");
              return {
                bodyOverlaps: Array.from(range.getClientRects()).some(intersects),
                timeOverlaps: intersects(time.getBoundingClientRect()),
                authorOverlaps: author ? intersects(author.getBoundingClientRect()) : false,
                hasAuthor: author != null,
              };
            });
          await expect.poll(geometry).toMatchObject({
            bodyOverlaps: false,
            timeOverlaps: false,
            authorOverlaps: false,
            ...(owner === "peer" ? { hasAuthor: single } : {}),
          });
        });
      }
    }

    for (const [kind, markdown, selector] of [
      [
        "attachment",
        "[report.pdf](urn:file:33333333-3333-4333-8333-333333333333?name=report.pdf&content_type=application%2Fpdf)",
        "[data-workspace-file-kind='attachment']",
      ],
      [
        "quote",
        "[Alice](urn:quote:11111111-1111-4111-8111-111111111111)",
        "[data-workspace-quote='true']",
      ],
    ] as const) {
      test(`keeps ${owner} ${kind} clear of the star marker`, async ({ authenticated: page }) => {
        await installNarrowMessages(page, owner, markdown, { single: true });
        await openStreamChatWithComposer(page);
        const bubble = page.locator(
          `[data-message-uuid='${E2E_MESSAGE_UUID}'] [data-workspace-message-bubble='true']`,
        );
        await bubble.hover();
        const marker = bubble.locator("[data-message-starred]");
        await expect(bubble).toHaveAttribute("data-bookmark-position", /author|quote|block/);
        const content = bubble.locator(selector).first();
        await expect(content).toBeVisible();
        const markerBounds = await marker.boundingBox();
        const contentBounds = await content.boundingBox();
        if (!markerBounds || !contentBounds)
          throw new Error("Marker or content bounds are missing");
        if (kind === "quote") {
          // A bookmark may occupy header padding, but never the visible quote text.
          const overlapsText = await content.evaluate((quote, mark) => {
            const walker = document.createTreeWalker(quote, NodeFilter.SHOW_TEXT);
            const range = document.createRange();
            while (walker.nextNode()) {
              range.selectNodeContents(walker.currentNode);
              if (
                Array.from(range.getClientRects()).some(
                  (rect) =>
                    rect.left < mark.x + mark.width &&
                    rect.right > mark.x &&
                    rect.top < mark.y + mark.height &&
                    rect.bottom > mark.y,
                )
              )
                return true;
            }
            return false;
          }, markerBounds);
          expect(overlapsText).toBe(false);
          return;
        }
        const intersects =
          contentBounds.x < markerBounds.x + markerBounds.width &&
          contentBounds.x + contentBounds.width > markerBounds.x &&
          contentBounds.y < markerBounds.y + markerBounds.height &&
          contentBounds.y + contentBounds.height > markerBounds.y;
        expect(intersects).toBe(false);
      });
    }

    test(`keeps ${owner} reactions interactive during a brief pointer detour`, async ({
      authenticated: page,
    }) => {
      await installNarrowMessages(page, owner);
      await openStreamChatWithComposer(page);
      const row = page.locator(`[data-message-uuid='${E2E_MESSAGE_UUID}']`);
      const bubble = row.locator("[data-workspace-message-bubble='true']");
      const actions = row.locator(QUICK_ACTIONS);
      const reaction = row.locator(REACTION_ACTION);
      const panel = row.locator("[data-workspace-message-quick-reactions='true']");
      await page.clock.install({ time: new Date("2026-10-20T00:00:00Z") });
      await bubble.hover();
      await expect(actions).toHaveCSS("opacity", "1");
      await page.clock.pauseAt(new Date("2026-10-20T00:00:01Z"));
      await page.mouse.move(0, 0);
      await page.clock.runFor(100);
      await expect(actions).toHaveCSS("opacity", "1");
      await expect(reaction).toHaveCSS("pointer-events", "auto");
      await reaction.hover();
      await page.clock.runFor(400);
      await expect(panel).toHaveAttribute("data-expanded", "true");
      const panelBounds = await panel.boundingBox();
      if (panelBounds == null) throw new Error("Reaction panel bounds are unavailable");
      await page.mouse.move(0, 0);
      await page.clock.runFor(100);
      await expect(panel).toHaveAttribute("data-expanded", "true");
      await page.mouse.move(
        panelBounds.x + panelBounds.width / 2,
        panelBounds.y + panelBounds.height / 2,
      );
      await page.clock.runFor(250);
      await expect(actions).toHaveCSS("opacity", "1");
      await expect(panel).toHaveAttribute("data-expanded", "true");
      await page.mouse.move(0, 0);
      await page.clock.runFor(400);
      await expectActionsHidden(actions);
      await expect(panel).toHaveAttribute("data-expanded", "false");
    });
  }
});
