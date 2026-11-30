import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const bundle = await build({
  entryPoints: [fileURLToPath(new URL("../src/app-update-dialog.lib.ts", import.meta.url))],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
});
const moduleUrl = `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`;
const { createAppUpdateDialogFlow } = await import(moduleUrl);

function createHarness() {
  let focused = true;
  let installations = 0;
  const checks = [];
  const dialogs = [];
  const flow = createAppUpdateDialogFlow({
    check: (readyVersion) => {
      const completion = Promise.withResolvers();
      checks.push({ readyVersion, ...completion });
      return completion.promise;
    },
    install: () => installations++,
    show: (notice, signal) => {
      if (!focused) return;
      const response = Promise.withResolvers();
      dialogs.push({ notice, signal, respond: response.resolve });
      return response.promise;
    },
  });
  return {
    flow,
    checks,
    dialogs,
    setFocused: (value) => {
      focused = value;
      if (focused) flow.showPendingDialog();
    },
    installations: () => installations,
  };
}

function found(version, downloadPromise) {
  return { isUpdateAvailable: true, updateInfo: { version }, downloadPromise };
}

test("a native menu check joins a running lookup and defers feedback until activation", async () => {
  const { flow, checks, dialogs, setFocused } = createHarness();
  setFocused(false);
  const lookup = flow.checkForUpdate();
  await flow.checkForUpdate("menu");
  await flow.checkForUpdate("menu");
  assert.equal(checks.length, 1);
  checks[0].resolve({ isUpdateAvailable: false });
  await lookup;
  assert.equal(dialogs.length, 0);

  setFocused(true);
  assert.deepEqual(dialogs[0].notice, { kind: "up-to-date" });
  setFocused(true);
  assert.equal(dialogs.length, 1);
});

test("errors are surfaced for native menu checks and silent in the native UI for renderer checks", async () => {
  const { flow, checks, dialogs } = createHarness();
  const aboutLookup = flow.checkForUpdate("renderer");
  checks[0].reject(new Error("offline"));
  await aboutLookup;
  assert.equal(dialogs.length, 0);

  const menuLookup = flow.checkForUpdate("menu");
  checks[1].resolve(null);
  await menuLookup;
  assert.deepEqual(dialogs[0].notice, { kind: "error" });
});

test("the About panel can find and install an update without opening a native dialog", async () => {
  const { flow, checks, dialogs, installations } = createHarness();
  const lookup = flow.checkForUpdate("renderer");
  flow.available("2.0.0");
  checks[0].resolve(found("2.0.0"));
  await lookup;
  assert.equal(dialogs.length, 0);
  flow.installFromRenderer();
  assert.equal(installations(), 0);
  flow.ready("2.0.0");
  assert.equal(dialogs.length, 0);
  flow.installFromRenderer();
  assert.equal(installations(), 1);
});

test("the system menu can request a native offer while the About lookup is running", async () => {
  const { flow, checks, dialogs } = createHarness();
  const lookup = flow.checkForUpdate("renderer");
  await flow.checkForUpdate("menu");
  assert.equal(checks.length, 1);
  flow.available("2.0.0");
  checks[0].resolve(found("2.0.0"));
  await lookup;
  assert.deepEqual(dialogs[0].notice, { kind: "offer", version: "2.0.0", ready: false });
});

test("an early background offer waits for focus and consent waits for the matching staged version", async () => {
  const { flow, checks, dialogs, installations, setFocused } = createHarness();
  setFocused(false);
  const lookup = flow.checkForUpdate();
  flow.available("2.0.0");
  checks[0].resolve(found("2.0.0"));
  await lookup;
  assert.equal(dialogs.length, 0);

  setFocused(true);
  assert.deepEqual(dialogs[0].notice, { kind: "offer", version: "2.0.0", ready: false });
  await dialogs[0].respond(true);
  const duplicateCheck = flow.checkForUpdate();
  assert.equal(checks.length, 1);
  flow.ready("1.0.0");
  assert.equal(installations(), 0);
  flow.ready("2.0.0");
  flow.ready("2.0.0");
  flow.installFromRenderer();
  await duplicateCheck;
  assert.equal(installations(), 1);
  assert.equal(dialogs.length, 1);
});

test("Later suppresses the same background prompt and the menu offers the staged update again", async () => {
  const { flow, checks, dialogs, installations } = createHarness();
  flow.available("2.0.0");
  await dialogs[0].respond(false);
  flow.ready("2.0.0");
  assert.equal(installations(), 0);

  const lookup = flow.checkForUpdate();
  assert.equal(checks[0].readyVersion, "2.0.0");
  flow.available("2.0.0");
  checks[0].resolve(found("2.0.0"));
  await lookup;
  assert.equal(dialogs.length, 1);

  await flow.checkForUpdate("menu");
  assert.equal(checks.length, 1);
  assert.deepEqual(dialogs[1].notice, { kind: "offer", version: "2.0.0", ready: true });
  await dialogs[1].respond(true);
  assert.equal(installations(), 1);
});

test("a newer release invalidates a dialog for a previously staged version", async () => {
  const { flow, checks, dialogs, installations, setFocused } = createHarness();
  setFocused(false);
  flow.available("2.0.0");
  flow.ready("2.0.0");
  setFocused(true);
  const lookup = flow.checkForUpdate();

  flow.available("3.0.0");
  assert.equal(dialogs[0].signal.aborted, true);
  await dialogs[0].respond(true);
  assert.deepEqual(dialogs[1].notice, { kind: "offer", version: "3.0.0", ready: false });
  flow.ready("3.0.0");
  checks[0].resolve(found("3.0.0"));
  await lookup;
  assert.equal(installations(), 0);
  await dialogs[1].respond(true);
  assert.equal(installations(), 1);
});

test("an offline metadata refresh preserves the existing staged installer", async () => {
  const { flow, checks, dialogs, installations } = createHarness();
  flow.available("2.0.0");
  flow.ready("2.0.0");
  const lookup = flow.checkForUpdate();
  await dialogs[0].respond(true);
  assert.equal(installations(), 0);

  assert.equal(flow.failed(), true);
  checks[0].reject(new Error("offline"));
  await lookup;
  assert.equal(installations(), 1);
  assert.equal(dialogs.length, 1);
});

test("a failed background download can offer the same version again if the first dialog was aborted", async () => {
  const { flow, checks, dialogs, installations } = createHarness();
  const download = Promise.withResolvers();
  const lookup = flow.checkForUpdate();
  flow.available("2.0.0");
  checks[0].resolve(found("2.0.0", download.promise));
  await lookup;

  download.reject(new Error("download failed"));
  await Promise.resolve();
  assert.equal(dialogs[0].signal.aborted, true);
  await dialogs[0].respond(true);
  assert.equal(installations(), 0);

  const retry = flow.checkForUpdate();
  flow.available("2.0.0");
  checks[1].resolve(found("2.0.0"));
  await retry;
  assert.deepEqual(dialogs[1].notice, { kind: "offer", version: "2.0.0", ready: false });
});

test("failure after early consent prompts an error and clears authorization for a retry", async () => {
  const { flow, dialogs, installations } = createHarness();
  flow.available("2.0.0");
  await dialogs[0].respond(true);
  flow.failed();
  assert.deepEqual(dialogs[1].notice, { kind: "error" });
  await dialogs[1].respond(false);

  flow.available("2.0.0");
  flow.ready("2.0.0");
  assert.equal(installations(), 0);
  await flow.checkForUpdate("menu");
  assert.deepEqual(dialogs[2].notice, { kind: "offer", version: "2.0.0", ready: true });
  await dialogs[2].respond(true);
  assert.equal(installations(), 1);
});
