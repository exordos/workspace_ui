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

test("the web ESLint parser and type helpers use the same TypeScript API", () => {
  const lintRequire = createRequire(webRequire.resolve("typescript-eslint"));
  const typeHelpers = createRequire(lintRequire.resolve("ts-api-utils"));
  assert.equal(typeHelpers.resolve("typescript"), webRequire.resolve("typescript"));
});
