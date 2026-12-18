import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { build } from "vite";

test("the web worker caches media without intercepting legacy chat API requests", async (t) => {
  const root = resolve(import.meta.dirname, "../packages/web");
  const outDir = mkdtempSync(join(tmpdir(), "workspace-pwa-"));
  t.after(() => rmSync(outDir, { recursive: true, force: true }));

  // Exercise the real service worker generator without bundling the whole app.
  await build({
    root,
    logLevel: "silent",
    publicDir: false,
    build: {
      outDir,
      rollupOptions: { input: join(root, "src/shared/config/workspace-api-layout.ts") },
    },
  });
  const worker = readFileSync(join(outDir, "sw.js"), "utf8");
  assert.ok(worker.includes("uploads-cache"));
  assert.ok(!worker.includes(String.raw`\/api\/v1\/`), "legacy API routes are still cached");
});
