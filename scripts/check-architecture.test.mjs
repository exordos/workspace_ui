import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import {
  collectArchitectureViolations,
  compareArchitectureBaseline,
  readReviewBaseline,
  retainedTests,
} from "./check-architecture.mjs";

// Use a real miniature TypeScript project so alias, index, and relative resolution are exercised.
function fixture(t, files) {
  const root = mkdtempSync(join(tmpdir(), "workspace-arch-check-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const config = join(root, "tsconfig.json");
  writeFileSync(
    config,
    JSON.stringify({
      compilerOptions: {
        module: "ESNext",
        moduleResolution: "bundler",
        verbatimModuleSyntax: true,
        paths: { "~/*": ["./src/*"] },
      },
      include: ["src"],
    }),
  );
  const write = (file, contents) => {
    const path = join(root, "src", file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, contents);
  };
  for (const [file, contents] of Object.entries(files)) write(file, contents);
  return { root, write, scan: () => collectArchitectureViolations(config) };
}

test("checks layer and private boundaries across type imports, lazy imports, and re-exports", (t) => {
  const { scan } = fixture(t, {
    "app/router.ts": 'export const route = () => import("~/applications/messenger/messenger");',
    "app/eager.ts": 'export * from "~/applications/messenger/messenger";',
    "applications/messenger/messenger.ts": 'export { screen } from "./pages";',
    "applications/messenger/pages/index.ts": 'export { screen } from "../features/screen";',
    "applications/messenger/features/screen.ts": [
      'export type Example = import("../model/messages/history/history.lib").Example;',
      'export const screen = () => import("../messenger");',
    ].join("\n"),
    "applications/messenger/model/messages/history/history.lib.ts": [
      'import type { Route } from "../../../../../app/route";',
      'export type Screen = typeof import("../../../features/screen").screen;',
      "export type Example = Route;",
    ].join("\n"),
    "app/route.ts": "export type Route = string;",
    "entities/user/sync.ts":
      'export type { Example } from "~/applications/messenger/model/messages/history/history.lib";',
    "shared/lib/up.ts": 'export type { Route } from "../../app/route";',
    "shared/lib/up.test.ts": 'export * from "../../app/eager";',
  });

  const { checked, violations } = scan();
  assert.equal(checked, 9);
  assert.deepEqual(
    violations.map(({ rule, from, line }) => [rule, from, line]),
    [
      ["application-direction", "applications/messenger/model/messages/history/history.lib.ts", 1],
      ["application-direction", "entities/user/sync.ts", 1],
      ["legacy-direction", "shared/lib/up.ts", 1],
      ["messenger-direction", "applications/messenger/model/messages/history/history.lib.ts", 2],
      ["messenger-lazy-entry", "app/eager.ts", 1],
      ["messenger-lazy-entry", "applications/messenger/features/screen.ts", 2],
      ["messenger-private", "applications/messenger/features/screen.ts", 1],
      ["messenger-private", "entities/user/sync.ts", 1],
    ],
  );
});

test("enforces established shared indexes across alias and relative imports", (t) => {
  const { scan } = fixture(t, {
    "app/consumer.ts": [
      'export { Button } from "~/shared/ui/button";',
      'export type { ButtonProps } from "~/shared/ui/button/button";',
      'export { copy } from "../shared/lib/clipboard";',
      'export { copy as bypass } from "../shared/lib/clipboard/copy";',
      'export { direct } from "../shared/lib/unindexed/direct";',
    ].join("\n"),
    "shared/lib/clipboard/index.ts": 'export { copy } from "./copy";',
    "shared/lib/clipboard/copy.ts": "export const copy = () => {};",
    "shared/lib/unindexed/direct.ts": "export const direct = true;",
    "shared/ui/button/index.ts": 'export { Button, type ButtonProps } from "./button";',
    "shared/ui/button/button.ts": [
      'export type { ButtonProps } from "./props";',
      "export const Button = () => {};",
    ].join("\n"),
    "shared/ui/button/helper.ts": 'export type { ButtonProps } from ".";',
    "shared/ui/button/props.ts": "export type ButtonProps = { disabled: boolean };",
  });

  assert.deepEqual(scan().violations, [
    {
      rule: "shared-public-entry",
      from: "app/consumer.ts",
      to: "shared/lib/clipboard/copy.ts",
      line: 4,
    },
    {
      rule: "shared-public-entry",
      from: "app/consumer.ts",
      to: "shared/ui/button/button.ts",
      line: 2,
    },
    {
      rule: "shared-public-entry",
      from: "shared/ui/button/helper.ts",
      to: "shared/ui/button/index.ts",
      line: 1,
    },
  ]);
});

test("enforces the users public entries and keeps users independent of applications", (t) => {
  const { scan } = fixture(t, {
    "app/consumer.ts": [
      'export { readUser } from "~/modules/users/users";',
      'export { updateUser } from "../modules/users/users-profile";',
      'export const loadUsersRuntime = () => import("~/modules/users/users-runtime");',
      'export { selectUser } from "~/modules/users/users-selectors";',
      'export type { User } from "../modules/users/users-types";',
      'export { store } from "~/modules/users/user.model";',
      'export type { User as PrivateUser } from "../modules/users/user.types.js";',
      'export const loadPrivate = () => import("~/modules/users/internal/users");',
      'export type { Private } from "../modules/users/private-declaration";',
      'import "../modules/users/private.test";',
    ].join("\n"),
    "app/consumer.test.ts": 'import "~/modules/users/user.model";',
    "modules/users/user.model.ts":
      'import type { User } from "./user.types"; export const store: User[] = [];',
    "modules/users/user.types.ts": "export type User = { id: string };",
    "modules/users/users.ts":
      'import { store } from "./user.model"; export const readUser = () => store[0];',
    "modules/users/users-profile.ts": "export const updateUser = () => {};",
    "modules/users/users-runtime.ts": [
      'export const loadMessenger = () => import("~/applications/messenger/model/chats/chats");',
      'export type { CalendarEvent } from "../../applications/calendar/events";',
      'import "~/applications/calendar/events.stories";',
    ].join("\n"),
    "modules/users/users-selectors.ts": "export const selectUser = () => {};",
    "modules/users/users-types.ts": 'export type { User } from "./user.types";',
    "modules/users/internal/users.ts": "export {};",
    "modules/users/private-declaration.d.ts": "export type Private = string;",
    "modules/users/private.test.ts": "export {};",
    "modules/users-extra/consumer.ts": 'import "../users/user.model";',
    "applications/calendar/events.ts": "export type CalendarEvent = { id: string };",
    "applications/calendar/events.stories.ts": "export {};",
    "applications/messenger/model/chats/chats.ts": "export {};",
    "shared/lib/excluded-target.ts": 'import "~/app/consumer.test";',
  });

  assert.deepEqual(
    scan().violations.map(({ rule, from, to, line }) => [rule, from, to, line]),
    [
      [
        "users-direction",
        "modules/users/users-runtime.ts",
        "applications/calendar/events.stories.ts",
        3,
      ],
      ["users-direction", "modules/users/users-runtime.ts", "applications/calendar/events.ts", 2],
      [
        "users-direction",
        "modules/users/users-runtime.ts",
        "applications/messenger/model/chats/chats.ts",
        1,
      ],
      ["users-public-entry", "app/consumer.ts", "modules/users/internal/users.ts", 8],
      ["users-public-entry", "app/consumer.ts", "modules/users/private-declaration.d.ts", 9],
      ["users-public-entry", "app/consumer.ts", "modules/users/private.test.ts", 10],
      ["users-public-entry", "app/consumer.ts", "modules/users/user.model.ts", 6],
      ["users-public-entry", "app/consumer.ts", "modules/users/user.types.ts", 7],
      ["users-public-entry", "modules/users-extra/consumer.ts", "modules/users/user.model.ts", 1],
    ],
  );
});

test("enforces the platform and shared dependency direction", (t) => {
  const { scan } = fixture(t, {
    "app/compose.ts": 'import "~/platform/desktop/clipboard";',
    "app/model.ts": "export {};",
    "applications/calendar/edit.ts": 'import "~/platform/desktop/clipboard";',
    "modules/users/users.ts": 'import "~/platform/desktop/clipboard";',
    "features/copy/action.ts": 'import "~/platform/desktop/clipboard";',
    "platform/desktop/clipboard.ts": [
      'import "~/shared/lib/primitive";',
      'import "./internal";',
      'import "../../app/model";',
      'export const edit = () => import("../../applications/calendar/events");',
      'export type { CachedEvent } from "~/modules/calendar/event-cache";',
      'export type Root = import("../../root").Root;',
    ].join("\n"),
    "platform/desktop/internal.ts": "export {};",
    "platform/desktop/clipboard-config.d.ts": "export type ClipboardConfig = {};",
    "platform/desktop/clipboard.test.ts": 'import "../../app/model";',
    "applications/calendar/events.ts": "export {};",
    "modules/calendar/event-cache.d.ts": "export type CachedEvent = {};",
    "root.ts": "export type Root = {};",
    "shared/lib/primitive.ts": "export {};",
    "shared/lib/wrong-way.ts": [
      'export * from "../../platform/desktop/clipboard";',
      'import type { ClipboardConfig } from "~/platform/desktop/clipboard-config";',
    ].join("\n"),
    "shared/lib/clipboard.test.ts": 'import "~/platform/desktop/clipboard";',
  });

  assert.deepEqual(scan().violations, [
    {
      rule: "platform-direction",
      from: "platform/desktop/clipboard.ts",
      to: "app/model.ts",
      line: 3,
    },
    {
      rule: "platform-direction",
      from: "platform/desktop/clipboard.ts",
      to: "applications/calendar/events.ts",
      line: 4,
    },
    {
      rule: "platform-direction",
      from: "platform/desktop/clipboard.ts",
      to: "modules/calendar/event-cache.d.ts",
      line: 5,
    },
    { rule: "platform-direction", from: "platform/desktop/clipboard.ts", to: "root.ts", line: 6 },
    {
      rule: "platform-direction",
      from: "shared/lib/wrong-way.ts",
      to: "platform/desktop/clipboard-config.d.ts",
      line: 2,
    },
    {
      rule: "platform-direction",
      from: "shared/lib/wrong-way.ts",
      to: "platform/desktop/clipboard.ts",
      line: 1,
    },
  ]);
});

test("enforces users and platform boundaries with the filesystem's path casing", (t) => {
  const { root, scan } = fixture(t, {
    "app/consumer.ts": [
      'import "~/MODULES/USERS/USER.MODEL";',
      'export { readUser } from "../MODULES/users/USERS";',
      'export type { Private } from "../../SRC/MODULES/USERS/Private";',
    ].join("\n"),
    "modules/users/private.d.ts": "export type Private = string;",
    "modules/users/user.model.ts": "export {};",
    "modules/users/users.ts": "export const readUser = () => {};",
    "modules/users/users-runtime.ts": 'import "~/APPLICATIONS/CALENDAR/EVENTS";',
    "applications/calendar/events.ts": "export {};",
    "platform/desktop/clipboard.ts": 'import "~/APP/COMPOSE";',
    "app/compose.ts": "export {};",
    "shared/lib/primitive.ts": 'import "~/PLATFORM/DESKTOP/CLIPBOARD";',
  });
  if (!existsSync(join(root, "src/MODULES/USERS/USER.MODEL.ts"))) {
    t.skip("The fixture filesystem is case-sensitive.");
    return;
  }

  assert.deepEqual(scan().violations, [
    {
      rule: "platform-direction",
      from: "platform/desktop/clipboard.ts",
      to: "app/compose.ts",
      line: 1,
    },
    {
      rule: "platform-direction",
      from: "shared/lib/primitive.ts",
      to: "platform/desktop/clipboard.ts",
      line: 1,
    },
    {
      rule: "users-direction",
      from: "modules/users/users-runtime.ts",
      to: "applications/calendar/events.ts",
      line: 1,
    },
    {
      rule: "users-public-entry",
      from: "app/consumer.ts",
      to: "modules/users/private.d.ts",
      line: 3,
    },
    {
      rule: "users-public-entry",
      from: "app/consumer.ts",
      to: "modules/users/user.model.ts",
      line: 1,
    },
  ]);
});

test("allows statement-level type and lazy back edges while recording inline-type re-exports", (t) => {
  const { write, scan } = fixture(t, {
    "shared/lib/a.ts": [
      "export const a = 1;",
      "export type T = number;",
      'export { b } from "./b";',
    ].join("\n"),
    "shared/lib/b.ts": [
      'import type { T } from "~/shared/lib/a";',
      'export type { T } from "./a";',
      'export const lazy = () => import("./a");',
      "export const b: T = 1;",
    ].join("\n"),
  });

  assert.deepEqual(scan().violations, []);
  write("shared/lib/b.ts", 'export { type T } from "./a"; export const b = 1;');
  assert.deepEqual(
    scan().violations.map(({ rule, from, to }) => [rule, from, to]),
    [
      ["static-value-cycle", "shared/lib/a.ts", "shared/lib/b.ts"],
      ["static-value-cycle", "shared/lib/b.ts", "shared/lib/a.ts"],
    ],
  );
});

test("rejects a new directed edge within an existing cycle and reports fixed exceptions", (t) => {
  const { write, scan } = fixture(t, {
    "shared/lib/a.ts": 'import "./b";',
    "shared/lib/b.ts": 'import "./c";',
    "shared/lib/c.ts": 'import "./a";',
  });
  const baseline = {
    "static-value-cycle": [
      "shared/lib/a.ts -> shared/lib/b.ts",
      "shared/lib/b.ts -> shared/lib/c.ts",
      "shared/lib/c.ts -> shared/lib/a.ts",
    ],
  };

  assert.deepEqual(compareArchitectureBaseline(scan().violations, baseline), {
    unexpected: [],
    obsolete: [],
  });
  write("shared/lib/b.ts", 'import "./c"; import "./a";');
  const added = compareArchitectureBaseline(scan().violations, baseline);
  assert.deepEqual(added.unexpected, [
    { rule: "static-value-cycle", from: "shared/lib/b.ts", to: "shared/lib/a.ts", line: 1 },
  ]);
  assert.deepEqual(added.obsolete, []);
  write("shared/lib/c.ts", "export {};");
  assert.deepEqual(compareArchitectureBaseline(scan().violations, baseline).obsolete, [
    "static-value-cycle: shared/lib/b.ts -> shared/lib/c.ts",
    "static-value-cycle: shared/lib/c.ts -> shared/lib/a.ts",
  ]);
});

test("review exceptions can shrink but cannot be added or swapped for another edge", (t) => {
  const { scan, write } = fixture(t, {
    "shared/a.ts": 'import "../features/a";',
    "features/a.ts": "export {};",
    "features/b.ts": "export {};",
  });
  const a = "shared/a.ts -> features/a.ts";
  const b = "shared/a.ts -> features/b.ts";
  const original = { "legacy-direction": [a] };
  const clean = { unexpected: [], obsolete: [] };
  assert.deepEqual(compareArchitectureBaseline(scan().violations, original, original), clean);
  assert.deepEqual(
    compareArchitectureBaseline(scan().violations, original, {}).unexpected,
    scan().violations,
  );
  write("shared/a.ts", 'import "../features/b";');
  const swapped = { "legacy-direction": [b] };
  const { violations } = scan();
  assert.deepEqual(compareArchitectureBaseline(violations, swapped, original).unexpected, [
    { rule: "legacy-direction", from: "shared/a.ts", to: "features/b.ts", line: 1 },
  ]);
  assert.deepEqual(
    compareArchitectureBaseline(violations, swapped, { "application-direction": [b] }).unexpected,
    violations,
  );
  write("shared/a.ts", "export {};");
  assert.deepEqual(compareArchitectureBaseline(scan().violations, {}, original), clean);
  assert.deepEqual(compareArchitectureBaseline([], original, original).obsolete, [
    "legacy-direction: " + a,
  ]);
});

test("missing and unavailable review bases fail closed, ordinary runs stay local", () => {
  assert.equal(readReviewBaseline({ GITHUB_EVENT_NAME: "push" }), undefined);
  assert.throws(() => readReviewBaseline({ GITHUB_EVENT_NAME: "pull_request" }), /ARCH_BASE_SHA/);
  assert.throws(
    () => readReviewBaseline({ CI_PIPELINE_SOURCE: "merge_request_event" }),
    /ARCH_BASE_SHA/,
  );
  assert.throws(() => readReviewBaseline({ ARCH_BASE_SHA: "0".repeat(40) }), /Cannot read/);
});

for (const app of ["mail", "calendar"]) {
  test(app + " keeps the model independent and limits page runtime imports to types", (t) => {
    const dir = "applications/" + app;
    const { scan } = fixture(t, {
      [dir + "/pages/page.ts"]: [
        'import "../features/view";',
        'import "../model/state";',
        'import type { Runtime } from "../runtime/session";',
        'export type Session = typeof import("../runtime/session");',
        'export const start = () => import("../runtime/start");',
        'import { type Other } from "../runtime/other";',
      ].join("\n"),
      [dir + "/runtime/session.ts"]: 'import "../model/state"; export type Runtime = string;',
      [dir + "/runtime/start.ts"]: 'export * from "../features/view";',
      [dir + "/runtime/other.ts"]: "export type Other = string;",
      [dir + "/features/view.ts"]:
        'import "../model/state"; export type { Runtime } from "../runtime/session";',
      [dir + "/model/state.ts"]: `import type { Session } from "~/${dir}/pages/page";`,
    });
    const violations = scan().violations;
    assert.ok(violations.every(({ rule }) => rule === app + "-direction"));
    assert.deepEqual(
      violations.map(({ from, line }) => [from.slice(dir.length + 1), line]),
      [
        ["features/view.ts", 1],
        ["model/state.ts", 1],
        ["pages/page.ts", 6],
        ["pages/page.ts", 5],
        ["runtime/start.ts", 1],
      ],
    );
  });
}

test("locates tests left behind by a removal without treating them as production consumers", (t) => {
  const { root, scan } = fixture(t, {
    "features/old.test.ts": "export {};",
    "features/screen.spec.tsx": 'import "./old";',
    "other/flow.test.ts": 'import "~/features/old";',
    "other/old.test.ts": "export {};",
  });
  const dir = join(root, "src");
  const files = [
    "features/old.test.ts",
    "features/screen.spec.tsx",
    "other/flow.test.ts",
    "other/old.test.ts",
  ];
  const matches = retainedTests(
    dir,
    files.map((file) => join(dir, file)),
    ["features/old.ts"],
  );
  assert.deepEqual(
    matches,
    files.slice(0, 3).map((test) => ({ module: "features/old.ts", test })),
  );
  assert.equal(scan().checked, 0);
});
