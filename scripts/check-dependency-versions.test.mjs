import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

const webRequire = createRequire(new URL("../packages/web/package.json", import.meta.url));

test("jest-dom registers its matchers with the web test runner", () => {
  const jestDom = createRequire(webRequire.resolve("@testing-library/jest-dom/vitest"));
  assert.equal(jestDom.resolve("vitest"), webRequire.resolve("vitest"));
});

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

test("web and Electron use the same TypeScript 7 release for type checks", () => {
  const electronRequire = createRequire(
    new URL("../packages/electron/package.json", import.meta.url),
  );
  const version = webRequire("typescript/package.json").version;
  assert.match(version, /^7\./);
  assert.equal(electronRequire("typescript/package.json").version, version);
});

test("ESLint and the architecture checker share the JavaScript compiler API", () => {
  const rootRequire = createRequire(import.meta.url);
  const lintRequire = createRequire(webRequire.resolve("typescript-eslint"));
  const parser = createRequire(lintRequire.resolve("@typescript-eslint/parser"));
  const estree = createRequire(parser.resolve("@typescript-eslint/typescript-estree"));
  const typeHelpers = createRequire(estree.resolve("ts-api-utils"));
  const compiler = rootRequire.resolve("typescript");
  assert.equal(typeof rootRequire("typescript").sys?.readFile, "function");
  assert.equal(estree.resolve("typescript"), compiler);
  assert.equal(typeHelpers.resolve("typescript"), compiler);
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
