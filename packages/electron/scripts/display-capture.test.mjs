import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const page = "file:///app/renderer/index.html";
const screen = { id: "screen:0:0", name: "Screen 1" };
const windowSource = { id: "window:7:0", name: "Notes" };

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL("../src/display-capture.ts", import.meta.url))],
  bundle: true,
  platform: "node",
  format: "cjs",
  external: ["electron"],
  write: false,
});

function setup(sources, { wayland = true, ozone = "wayland", select } = {}) {
  let handler;
  let queries = 0;
  let menus = 0;
  const frame = { url: page + "#/chat" };
  const window = {
    webContents: {
      mainFrame: frame,
      isDestroyed: () => false,
      session: { setDisplayMediaRequestHandler: (value) => (handler = value) },
    },
  };
  const electron = {
    app: { getLocale: () => "en", commandLine: { getSwitchValue: () => ozone } },
    desktopCapturer: {
      getSources: async (options) => {
        queries++;
        assert.deepEqual(options.types, ["screen", "window"]);
        return sources;
      },
    },
    Menu: {
      buildFromTemplate: (items) => ({
        popup: ({ callback }) => {
          menus++;
          items.find((item) => item.label === select)?.click();
          callback();
        },
      }),
    },
  };
  const module = {};
  new Function("require", "module", "process", outputFiles[0].text)(() => electron, module, {
    platform: "linux",
    env: { XDG_SESSION_TYPE: wayland ? "wayland" : "x11" },
  });
  module.exports.registerDisplayCapture(window, page);
  return {
    frame,
    counts: () => [queries, menus],
    async request(overrides = {}) {
      const results = [];
      await handler(
        { frame, videoRequested: true, audioRequested: false, userGesture: true, ...overrides },
        (streams) => results.push(streams),
      );
      assert.equal(results.length, 1);
      return results[0];
    },
  };
}

describe("call display capture", () => {
  it("uses the PipeWire selection once without an extra menu or system audio", async () => {
    const capture = setup([windowSource]);
    assert.deepEqual(await capture.request(), { video: windowSource });
    assert.deepEqual(capture.counts(), [1, 0]);
  });

  it("requires a choice for enumerated sources, even a lone monitor", async () => {
    const capture = setup([screen, windowSource], { select: "Notes" });
    assert.deepEqual(await capture.request(), { video: windowSource });
    assert.deepEqual(capture.counts(), [1, 1]);
    assert.equal(await setup([screen]).request(), null);
    assert.equal(await setup([windowSource], { wayland: false }).request(), null);
  });

  it("requires an explicit choice for a single window under XWayland", async () => {
    const capture = setup([windowSource], { ozone: "x11" });
    assert.equal(await capture.request(), null);
    assert.deepEqual(capture.counts(), [1, 1]);
    const unnamed = { ...windowSource, name: "" };
    const chosen = setup([unnamed], { ozone: "x11", select: "Share selected screen or window" });
    assert.deepEqual(await chosen.request(), { video: unnamed });
  });

  it("denies missing selection, dismissed portal and stale frames", async () => {
    assert.equal(await setup([]).request(), null);
    assert.equal(await setup(Promise.reject(new Error("dismissed"))).request(), null);
    const pending = Promise.withResolvers();
    const capture = setup(pending.promise);
    const request = capture.request();
    assert.equal(await capture.request(), null);
    capture.frame.detached = true;
    pending.resolve([windowSource]);
    assert.equal(await request, null);
    assert.deepEqual(capture.counts(), [1, 0]);
  });

  it("never enumerates sources for an unrelated page, frame, audio or passive request", async () => {
    const capture = setup([windowSource]);
    for (const request of [
      { userGesture: false },
      { videoRequested: false },
      { audioRequested: true },
      { frame: null },
      { frame: { top: capture.frame, url: page } },
      { frame: { top: capture.frame, url: "https://example.invalid" } },
    ]) {
      assert.equal(await capture.request(request), null);
    }
    capture.frame.url = "file:///app/renderer/unrelated.html";
    assert.equal(await capture.request(), null);
    assert.deepEqual(capture.counts(), [0, 0]);
  });
});
