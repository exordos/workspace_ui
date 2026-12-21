import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

function check(t, files) {
  const root = mkdtempSync(join(tmpdir(), "check-docs-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ["scripts", "docs", ".agents", ".cursor", ".github"]) {
    mkdirSync(join(root, dir));
  }
  copyFileSync(new URL("./check-docs.mjs", import.meta.url), join(root, "scripts/check-docs.mjs"));
  for (const [file, text] of Object.entries(files)) {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  const result = spawnSync(process.execPath, ["scripts/check-docs.mjs"], {
    cwd: root,
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  return { status: result.status, output: result.stdout + result.stderr };
}

test("resolves source paths, rule globs and duplicate Cyrillic headings outside examples", (t) => {
  const { status, output } = check(t, {
    "packages/web/src/entities/workspace-auth/session.ts": "",
    "AGENTS.md": "See `entities/workspace-auth/`.\n```md\n`entities/example/`\n```",
    ".cursorrules": "[Guide](docs/guide.md#первый-шаг-1)",
    ".agents/skills/design/SKILL.md": "[Guide](../../../docs/guide.md#%D0%BFервый-шаг)",
    ".cursor/skills/review/SKILL.md": "[Instructions](../../../AGENTS.md)",
    ".cursor/rules/auth.mdc": '---\nglobs:\n  - "packages/web/src/entities/**/*.ts"\n---',
    "docs/guide.md":
      "## Первый шаг\n[Top](#первый-шаг)\n~~~md\n[Example](missing.md)\n~~~\n## Первый шаг",
  });
  assert.equal(status, 0, output);
});

test("reports the source line and broken target for each instruction or link", (t) => {
  const { status, output } = check(t, {
    ".cursorrules": "# Start\n[Guide](docs/old.md)",
    ".cursor/skills/review/SKILL.md": "# Review\n[Policy](../../../docs/removed.md)",
    ".cursor/rules/auth.mdc":
      '---\nglobs:\n  - "packages/web/src/entities/missing/**"\n  - ""\n---',
    "AGENTS.md":
      "# Owners\nSee `entities/workspace-runtime/`.\n[Guide](docs/guide.md#gone)\nSee `.checks.yaml`.",
    "docs/guide.md": "```md\n## Example\n```\n[Jump](#example)",
  });
  assert.equal(status, 1, output);
  const lines = output.replaceAll("\\", "/").split("\n");
  for (const [location, target] of [
    [".cursorrules:2", "docs/old.md"],
    [".cursor/skills/review/SKILL.md:2", "docs/removed.md"],
    [".cursor/rules/auth.mdc:3", "packages/web/src/entities/missing/**"],
    [".cursor/rules/auth.mdc:4", '""'],
    ["AGENTS.md:2", "entities/workspace-runtime/"],
    ["AGENTS.md:3", "#gone"],
    ["AGENTS.md:4", ".checks.yaml"],
    ["docs/guide.md:4", "#example"],
  ]) {
    assert.ok(
      lines.some((line) => line.includes(location) && line.includes(target)),
      output,
    );
  }
});
