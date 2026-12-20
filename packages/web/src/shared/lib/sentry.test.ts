import { afterEach, describe, expect, it, vi } from "vitest";

const sentryInit = vi.fn();
const setTag = vi.fn();
const addTransport = vi.fn();
const browserTracingIntegration = vi.fn(() => ({ name: "browserTracingIntegration" }));
const replayIntegration = vi.fn((options: Record<string, unknown>) => ({
  name: "replayIntegration",
  options,
}));

async function importProductionSentry() {
  vi.resetModules();
  vi.stubEnv("VITE_SENTRY_DSN", "https://public@example.invalid/1");
  vi.stubEnv("VITE_APP_VERSION", "1.2.3");

  vi.doMock("@sentry/react", () => ({
    init: sentryInit,
    setTag,
    addBreadcrumb: vi.fn(),
    setUser: vi.fn(),
    captureException: vi.fn(),
    captureMessage: vi.fn(),
    browserTracingIntegration,
    replayIntegration,
  }));

  vi.doMock("./env", () => ({
    env: {
      DEV: false,
      PROD: true,
      MODE: "production",
    },
  }));

  vi.doMock("./logger", () => ({
    addTransport,
  }));

  vi.doMock("./pwa", () => ({
    getRuntime: () => "web",
  }));

  return import("./sentry");
}

describe("initSentry", () => {
  afterEach(() => {
    vi.doUnmock("@sentry/react");
    vi.doUnmock("./env");
    vi.doUnmock("./logger");
    vi.doUnmock("./pwa");
    vi.unstubAllEnvs();
    vi.resetModules();
    sentryInit.mockClear();
    setTag.mockClear();
    addTransport.mockClear();
    browserTracingIntegration.mockClear();
    replayIntegration.mockClear();
  });

  it("keeps link invitations out of breadcrumbs, requests, traces and replay", async () => {
    const { initSentry } = await importProductionSentry();
    initSentry();
    const config = sentryInit.mock.calls[0]?.[0];
    const id = "01000000-0000-4000-8000-000000000001";
    const path = "/public/calls/links/" + id;
    const url = "https://example.org/api/workspace/v1" + path + "/actions/preview/invoke";
    for (const data of [{ url }, { from: path, to: "/login" }, { to: path }]) {
      expect(config.beforeBreadcrumb({ category: "fetch", data })).toBeNull();
    }
    expect(config.beforeSend({ request: { url: path } })).toBeNull();
    expect(config.beforeSend({ request: { url: path.replace("calls", "%63alls") } })).toBeNull();
    expect(
      config.beforeSend({ request: { headers: { Referer: encodeURIComponent(path) } } }),
    ).toBeNull();
    expect(config.beforeSendTransaction({ spans: [{ description: "GET " + url }] })).toBeNull();
    const replay = config.integrations[1].options;
    expect(replay.beforeAddRecordingEvent({ data: { payload: { description: url } } })).toBeNull();
    expect(
      config.beforeBreadcrumb({
        category: "fetch",
        data: { url: "/api/workspace/v1/calls/links/" },
      }),
    ).not.toBeNull();
  });

  it("skips Sentry startup on a direct invitation", async () => {
    const { initSentry } = await importProductionSentry();
    const previous = window.location.href;
    try {
      window.history.replaceState(
        null,
        "",
        "/public/calls/links/01000000-0000-4000-8000-000000000001",
      );
      initSentry();
      expect(sentryInit).not.toHaveBeenCalled();
    } finally {
      window.history.replaceState(null, "", previous);
    }
  });

  it("masks DOM text in production error replays", async () => {
    const { initSentry } = await importProductionSentry();

    initSentry();

    expect(replayIntegration).toHaveBeenCalledWith({
      maskAllText: true,
      blockAllMedia: true,
      beforeAddRecordingEvent: expect.any(Function),
    });
    expect(sentryInit).toHaveBeenCalledWith(
      expect.objectContaining({
        replaysOnErrorSampleRate: 1,
        replaysSessionSampleRate: 0,
      }),
    );
  });
});
