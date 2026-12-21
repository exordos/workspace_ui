import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

test("rebuilding drops retired window assets and preloads from the package", (t) => {
  // Keep the fixture under the workspace so the copied build script can resolve esbuild.
  const root = mkdtempSync(join(import.meta.dirname, "build-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const app = join(root, "electron");
  for (const dir of ["scripts", "src", "dist", "renderer/vendor", "../web/dist"]) {
    mkdirSync(join(app, dir), { recursive: true });
  }
  for (const file of ["build.mjs", "get-main-esbuild-define.mjs", "electron-build-flags.mjs"]) {
    copyFileSync(join(import.meta.dirname, file), join(app, "scripts", file));
  }
  const retired = ["dist/old-preload.js", "renderer/old-window.html", "renderer/vendor/old-sdk.js"];
  for (const file of [...retired, "src/main.ts", "src/preload.ts", "../web/dist/index.html"]) {
    writeFileSync(join(app, file), "");
  }

  execFileSync(process.execPath, ["scripts/build.mjs"], { cwd: app });

  for (const file of ["dist/main.js", "dist/preload.js", "renderer/index.html"]) {
    assert.ok(existsSync(join(app, file)), file);
  }
  assert.deepEqual(
    retired.filter((file) => existsSync(join(app, file))),
    [],
  );
});
