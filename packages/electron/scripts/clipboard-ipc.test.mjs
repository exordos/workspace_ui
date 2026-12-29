import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const srcDir = path.join(__dirname, "..", "src");

const { outputFiles } = await build({
  entryPoints: [path.join(srcDir, "clipboard-ipc.ts")],
  bundle: true,
  platform: "node",
  format: "cjs",
  external: ["electron"],
  write: false,
});

function setup(clipboard) {
  const handlers = new Map();
  const electron = {
    clipboard,
    ClipboardItem: class {
      constructor(items) {
        this.items = items;
      }
    },
    ipcMain: { handle: (name, handler) => handlers.set(name, handler) },
    nativeImage: {
      createFromBuffer: (bytes) => ({
        isEmpty: () => !bytes.length,
        toPNG: () => Buffer.from("encoded PNG"),
      }),
    },
  };
  const module = {};
  new Function("require", "module", outputFiles[0].text)(() => electron, module);
  module.exports.registerClipboardHandlers();
  return (name, payload) => handlers.get("clipboard:" + name)({}, payload);
}

test("clipboard IPC waits for native text operations and handles rejection", async () => {
  const invoke = setup({
    readText: async () => "hello",
    writeText: async (text) => {
      if (text !== "hello") throw new Error("Write failed");
    },
  });
  assert.equal(await invoke("readText"), "hello");
  assert.equal(await invoke("writeText", "hello"), true);
  assert.equal(await invoke("writeText", "denied"), false);
  assert.equal(await invoke("writeText", 42), false);
  const denied = setup({
    readText: async () => {
      throw new Error("Read failed");
    },
  });
  assert.equal(await denied("readText"), null);
});

test("image IPC writes decoded PNG data and reports failed writes", async () => {
  const writes = [];
  const invoke = setup({ write: async (items) => writes.push(items) });
  assert.equal(await invoke("writeImage", new Uint8Array()), false);
  assert.equal(await invoke("writeImage", "invalid"), false);
  assert.equal(writes.length, 0);
  const bytes = new Uint8Array([1, 2]);
  assert.equal(await invoke("writeImage", bytes), true);
  const png = writes[0][0].items["image/png"];
  assert.equal(png.type, "image/png");
  assert.equal(await png.text(), "encoded PNG");
  const denied = setup({
    write: async () => {
      throw new Error("Write failed");
    },
  });
  assert.equal(await denied("writeImage", bytes), false);
});

test("preload exposes clipboard bridge methods", () => {
  const preloadSource = readFileSync(path.join(srcDir, "preload.ts"), "utf8");

  assert.match(preloadSource, /clipboard:\s*\{/);
  assert.match(
    preloadSource,
    /writeText:\s*\(text:\s*string\):\s*Promise<boolean>\s*=>\s*ipcRenderer\.invoke\("clipboard:writeText",\s*text\)/,
  );
  assert.match(
    preloadSource,
    /readText:\s*\(\):\s*Promise<string \| null>\s*=>\s*ipcRenderer\.invoke\("clipboard:readText"\)/,
  );
  assert.match(preloadSource, /textEditing:\s*\{/);
  assert.match(
    preloadSource,
    /execute:\s*\(command:\s*"cut" \| "copy" \| "paste" \| "selectAll"\):\s*void\s*=>\s*ipcRenderer\.send\("textEditing:execute",\s*command\)/,
  );
});

test("main registers clipboard IPC handlers and allows clipboard permissions", () => {
  const mainSource = readFileSync(path.join(srcDir, "main.ts"), "utf8");

  assert.match(mainSource, /registerClipboardHandlers\(\)/);
  assert.match(mainSource, /"clipboard-read"/);
  assert.match(mainSource, /"clipboard-sanitized-write"/);
  assert.match(mainSource, /setPermissionCheckHandler/);
});

test("main executes only whitelisted text editing commands on the sending web contents", () => {
  const mainSource = readFileSync(path.join(srcDir, "main.ts"), "utf8");
  const handler = mainSource.match(
    /ipcMain\.on\("textEditing:execute",\s*\(event,\s*command:\s*unknown\)\s*=>\s*\{([\s\S]*?)\n\s*\}\);/,
  );

  assert.ok(handler, "text editing IPC handler should be registered");
  assert.match(handler[1], /switch\s*\(command\)/);
  assert.match(handler[1], /case "cut":\s*event\.sender\.cut\(\);\s*break;/);
  assert.match(handler[1], /case "copy":\s*event\.sender\.copy\(\);\s*break;/);
  assert.match(handler[1], /case "paste":\s*event\.sender\.paste\(\);\s*break;/);
  assert.match(handler[1], /case "selectAll":\s*event\.sender\.selectAll\(\);\s*break;/);
  assert.doesNotMatch(handler[1], /mainWindow/);
  assert.doesNotMatch(handler[1], /event\.sender\s*\[/);
});
