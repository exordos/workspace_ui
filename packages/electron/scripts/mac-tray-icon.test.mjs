import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

let temporary;
let createMacTrayBitmap;
before(async () => {
  temporary = mkdtempSync(join(tmpdir(), "workspace-mac-tray-"));
  const outfile = join(temporary, "mac-tray.cjs");
  await build({
    entryPoints: [fileURLToPath(new URL("../src/mac-tray-icon.ts", import.meta.url))],
    outfile,
    bundle: true,
    platform: "node",
    format: "cjs",
    plugins: [
      {
        name: "electron-bitmap-only",
        setup(builder) {
          builder.onResolve({ filter: /^electron$/ }, () => ({
            path: "electron",
            namespace: "stub",
          }));
          builder.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
            contents: "export const nativeImage = {};",
          }));
        },
      },
    ],
  });
  ({ createMacTrayBitmap } = createRequire(import.meta.url)(outfile));
});
after(() => {
  if (temporary) rmSync(temporary, { recursive: true, force: true });
});

describe("macOS tray coverage", () => {
  for (const scale of [1, 2]) {
    it(`preserves antialiased edges and transparent padding at ${scale}x`, () => {
      const source = Buffer.alloc((20 * scale) ** 2 * 4, 128);
      const bitmap = createMacTrayBitmap(source, scale, false);
      const size = 22 * scale;
      assert.equal(bitmap.length, size * size * 4);
      assert.equal(bitmap[3], 0);
      assert.equal(bitmap[(scale * size + scale) * 4 + 3], 128);
      for (let i = 0; i < bitmap.length; i += 4) {
        assert.deepEqual([...bitmap.subarray(i, i + 3)], [0, 0, 0]);
      }
    });
    it(`adds a visible unread dot with a separating halo at ${scale}x`, () => {
      const source = Buffer.alloc((20 * scale) ** 2 * 4, 255);
      const normal = createMacTrayBitmap(source, scale, false);
      const unread = createMacTrayBitmap(source, scale, true);
      const size = 22 * scale;
      assert.equal(unread[(4 * scale * size + 18 * scale) * 4 + 3], 255);
      assert.notDeepEqual(unread, normal);
      assert.ok(unread.some((value, i) => i % 4 === 3 && value < normal[i]));
      assert.equal(unread[(12 * scale * size + 10 * scale) * 4 + 3], 255);
    });
  }
});
