import type { WebSocketRoute } from "@playwright/test";
import { test, expect } from "./fixtures";
import { expectReadyMessageComposer } from "./helpers/message-composer";
import { e2eOrgBasePath, openStreamChatWithComposer } from "./helpers/navigate-messenger";
import { realtimeCursorStorageKey } from "./helpers/seed-auth";
import { installWorkspaceReadyRealtime } from "./helpers/workspace-ready-realtime";
import {
  E2E_STREAM_UUID,
  E2E_TOPIC_UUID,
  E2E_PROJECT_ID,
  E2E_ORGANIZATION_ID,
  E2E_USER_UUID,
  messageSuccess,
  streamsSuccess,
} from "./mocks/workspace-default-responses";

test("closing during join releases the delayed admission @mock", async ({
  authenticatedPage: page,
}) => {
  const etag = `"${crypto.randomUUID()}"`;
  const path = "/calls/meets/";
  let device = "";
  let meetId = "";
  await page.route(/\/calls\/meets\//, async (route) => {
    const request = route.request();
    if (request.method() === "GET") return route.fulfill({ json: [] });
    const endpoint = new URL(request.url()).pathname;
    if (endpoint.endsWith(path)) {
      const meet = request.postDataJSON();
      meetId = meet.uuid;
      const now = new Date().toISOString();
      return route.fulfill({
        status: 201,
        json: { ...meet, project_id: E2E_PROJECT_ID, created_at: now, updated_at: now },
      });
    }
    if (endpoint.endsWith("/actions/join/invoke")) {
      device = request.postDataJSON().device_uuid;
      await page.getByRole("button", { name: /^(закрыть звонок|close call)$/i }).click();
      return route.fulfill({
        headers: { ETag: etag },
        json: { rtc_url: "wss://rtc.invalid", access_token: "fixture" },
      });
    }
    return route.fulfill({ status: 204 });
  });
  await page.goto(`${e2eOrgBasePath()}/stream/${E2E_STREAM_UUID}/topic/${E2E_TOPIC_UUID}`);
  await expectReadyMessageComposer(page);
  const left = page.waitForRequest(/\/actions\/leave\/invoke/);
  await page
    .getByTestId("chat-page")
    .locator("header")
    .first()
    .getByRole("button", { name: /^(позвонить|call)$/i })
    .click();
  const request = await left;
  expect(new URL(request.url()).pathname).toContain(path + meetId + "/actions/leave/invoke");
  expect(request.postDataJSON().device_uuid).toBe(device);
  expect(request.headers()["if-match"]).toBe(etag);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

for (const entry of ["ordinary header", "encrypted header", "encrypted sidebar"] as const) {
  test(`${entry} starts a native topic call @mock`, async ({ authenticatedPage: page }) => {
    const encrypted = entry !== "ordinary header";
    const keyUuid = crypto.randomUUID();
    if (encrypted) {
      await page.evaluate(
        async ({ keyUuid, streamUuid }) => {
          const { useWorkspaceAuthStore } =
            await import("/src/entities/workspace-auth/workspace-auth.model.ts");
          const { ensureChatDeviceIdentity, realChatKeyStorage, realChatCryptoProvider } =
            await import("/src/applications/messenger/model/crypto/chat-crypto-resources.lib.ts");
          const runtime = useWorkspaceAuthStore.getState().getCurrentRuntimeContext();
          if (!runtime) throw new Error("Missing runtime");
          const device = await ensureChatDeviceIdentity(runtime, () => true);
          const key = await realChatCryptoProvider.createGroupKey();
          if (!key.ok) throw new Error("Key creation failed");
          await realChatKeyStorage.writeChatKey(
            { owner: runtime, deviceId: device.deviceId, streamUuid, keyUuid },
            { groupKey: key.value },
          );
        },
        { keyUuid, streamUuid: E2E_STREAM_UUID },
      );
      const stream = {
        ...streamsSuccess()[0],
        encryption: true,
        current_encryption_key_uuid: keyUuid,
      };
      await page.route(/\/messenger\/streams\/?(?:[^?]*)?(?:\?.*)?$/, async (route) => {
        if (route.request().method() !== "GET") return route.fallback();
        const path = new URL(route.request().url()).pathname.replace(/\/$/, "");
        await route.fulfill({ json: path.endsWith("/streams") ? [stream] : stream });
      });
    }
    const messages: unknown[] = [];
    const creates: Array<{ uuid: string; topic_uuid: string }> = [];
    const joins: Array<{ path: string; device: string }> = [];
    await page.route(/\/messenger\/messages\/?(?:\?.*)?$/, async (route) => {
      if (route.request().method() === "GET") return route.fulfill({ json: [] });
      if (route.request().method() !== "POST") return route.fallback();
      messages.push(route.request().postDataJSON());
      await route.fulfill({ status: 400 });
    });
    await page.route(/\/calls\/meets\/(?:[^?]*)?(?:\?.*)?$/, async (route) => {
      const request = route.request();
      if (request.method() === "GET") return route.fulfill({ json: [] });
      if (request.method() !== "POST") return route.fallback();
      const path = new URL(request.url()).pathname;
      if (path.endsWith("/meets/")) {
        const meet = request.postDataJSON();
        creates.push(meet);
        const now = new Date().toISOString();
        await route.fulfill({
          status: 201,
          json: { ...meet, project_id: E2E_PROJECT_ID, created_at: now, updated_at: now },
        });
        return;
      }
      // Stop before real media access. The native dialog should show the service error.
      joins.push({ path, device: request.postDataJSON().device_uuid });
      await route.fulfill({ status: 503, json: { message: "Media unavailable" } });
    });
    const topicPath = entry === "encrypted sidebar" ? "" : `/topic/${E2E_TOPIC_UUID}`;
    await page.goto(`${e2eOrgBasePath()}/stream/${E2E_STREAM_UUID}${topicPath}`);
    if (topicPath) await expectReadyMessageComposer(page);
    const header = page.getByTestId("chat-page").locator("header").first();
    if (entry === "encrypted sidebar") {
      await header
        .getByRole("button", { name: /информация о канале|channel info/i })
        .first()
        .click();
      const call = page
        .locator('[data-encrypted-chat-screen="info"]')
        .getByRole("button", { name: /^(позвонить|call)$/i });
      await expect(call).toBeEnabled();
      await call.click();
    } else {
      await header.getByRole("button", { name: /^(позвонить|call)$/i }).click();
    }
    if (encrypted) {
      const picker = page.getByRole("dialog");
      await expect(picker.getByText(/сквозное шифрование|end-to-end encryption/i)).toBeVisible();
      expect(creates).toHaveLength(0);
      await picker.getByRole("button", { name: /^(новый звонок|new call)$/i }).click();
    }
    await expect(
      page
        .getByRole("dialog")
        .getByText(/звонки временно недоступны|calls are temporarily unavailable/i),
    ).toBeVisible();
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    expect(creates).toHaveLength(1);
    expect(creates[0].uuid).toMatch(uuid);
    expect(creates[0].topic_uuid).toBe(E2E_TOPIC_UUID);
    expect(joins).toHaveLength(1);
    expect(joins[0].path).toContain("/calls/meets/" + creates[0].uuid + "/actions/join/invoke");
    expect(joins[0].device).toMatch(uuid);
    expect(messages).toHaveLength(0);
  });
}

test("keeps minimized call controls on an unavailable calendar link @mock", async ({
  authenticatedPage: page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/org/${E2E_ORGANIZATION_ID}/calendar?event=invalid`);
  await expect(
    page.getByText(/calendar link is unavailable|ссылка на календарь недоступна/i),
  ).toBeVisible();
  await page.evaluate(async () => {
    const { useWorkspaceCall } =
      await import("/src/applications/messenger/model/calls/workspace-call.model.ts");
    useWorkspaceCall.setState({
      minimized: true,
      call: {
        ownerKey: "fixture",
        topicUuid: null,
        meetUuid: crypto.randomUUID(),
        title: "Design meeting",
        room: {
          participants: [],
          reconnecting: false,
          audioBlocked: false,
          pending: [],
          unavailable: [],
        },
      },
    });
  });
  const calls = page.getByRole("region", { name: /current calls|текущие звонки/i });
  await expect(calls.getByText("Design meeting")).toBeVisible();
  await page
    .getByRole("region", { name: /^(calendar|календарь)$/i })
    .getByRole("button", { name: /^(close|закрыть)$/i })
    .click();
  await expect(
    page.locator("aside").getByRole("region", { name: /current calls|текущие звонки/i }),
  ).toBeVisible();
  await expect(calls).toHaveCount(1);
});

test("an incoming external meeting link stays a message and does not ring @mock", async ({
  authenticatedPage: page,
}) => {
  const peer = crypto.randomUUID();
  const stream = {
    ...streamsSuccess()[0],
    private: true,
    invite_only: true,
    direct_user_uuid: peer,
  };
  await page.route(/\/messenger\/streams\/?(?:\?.*)?$/, (route) =>
    route.fulfill({ json: [stream] }),
  );
  const sockets: WebSocketRoute[] = [];
  await installWorkspaceReadyRealtime(page, { onConnection: (socket) => sockets.push(socket) });
  await openStreamChatWithComposer(page);
  await expect(page.getByRole("feed").getByText("E2E initial message")).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        (key) => JSON.parse(localStorage.getItem(key) ?? "null")?.epochVersion,
        realtimeCursorStorageKey(),
      ),
    )
    .toBe(1);

  const url = "https://meet.jit.si/workspace-design-sync-room";
  const now = new Date().toISOString();
  const message = {
    ...messageSuccess(url, crypto.randomUUID()),
    author_uuid: peer,
    read: false,
    is_own: false,
    created_at: now,
    updated_at: now,
  };
  sockets.at(-1)!.send(
    JSON.stringify({
      schema_version: 1,
      epoch_version: 2,
      uuid: crypto.randomUUID(),
      project_id: E2E_PROJECT_ID,
      user_uuid: E2E_USER_UUID,
      object_type: "message",
      action: "created",
      payload: { kind: "message.created", ...message },
      created_at: now,
      updated_at: now,
    }),
  );

  const bubble = page.locator(`[data-message-uuid='${message.uuid}']`);
  await expect(bubble).toBeVisible();
  await expect(page.getByRole("button", { name: /^(accept|принять)$/i })).toHaveCount(0);
  await expect(bubble.getByRole("link", { name: url })).toHaveAttribute("href", url);
});
