import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

const webRequire = createRequire(new URL("../packages/web/package.json", import.meta.url));

test("the web renderer shares one React runtime and set of React types", () => {
  const { packages } = JSON.parse(readFileSync(new URL("../package-lock.json", import.meta.url)));
  for (const name of ["react", "react-dom", "@types/react", "@types/react-dom"]) {
    const suffix = `node_modules/${name}`;
    const locations = Object.keys(packages).filter(
      (path) => path === suffix || path.endsWith(`/${suffix}`),
    );
    assert.equal(locations.length, 1, `${name} resolves from ${locations.join(", ")}`);
  }
});

test("Radix menus and dialogs share focus and pointer handling", () => {
  const dropdown = createRequire(webRequire.resolve("@radix-ui/react-dropdown-menu"));
  const menu = createRequire(dropdown.resolve("@radix-ui/react-menu"));
  const dialog = createRequire(webRequire.resolve("@radix-ui/react-dialog"));
  for (const name of ["@radix-ui/react-focus-scope", "@radix-ui/react-dismissable-layer"]) {
    assert.equal(menu.resolve(name), dialog.resolve(name));
  }
});

test("the web ESLint parser and type helpers use the same TypeScript API", () => {
  const lintRequire = createRequire(webRequire.resolve("typescript-eslint"));
  const typeHelpers = createRequire(lintRequire.resolve("ts-api-utils"));
  assert.equal(typeHelpers.resolve("typescript"), webRequire.resolve("typescript"));
});

test("the licenses page lists direct dependency versions and browser links", () => {
  const licenses = JSON.parse(
    readFileSync(new URL("../packages/web/src/generated/licenses.json", import.meta.url)),
  );
  for (const { name, repository } of licenses) {
    if (repository) assert.match(repository, /^https?:\/\//i, `Invalid license link for ${name}`);
  }
  const listed = new Set(licenses.map(({ name, version }) => `${name}@${version}`));

  for (const workspace of [".", "packages/web", "packages/electron"]) {
    const { dependencies, devDependencies } = JSON.parse(
      readFileSync(new URL(`../${workspace}/package.json`, import.meta.url)),
    );
    for (const [name, version] of Object.entries({ ...dependencies, ...devDependencies })) {
      const expected = `${name}@${version}`;
      assert.ok(
        listed.has(expected),
        `Missing ${expected} in the license inventory. Run npm run licenses.`,
      );
    }
  }
});
