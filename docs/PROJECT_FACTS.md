# Project Facts

Use this map for navigation. Check package manifests, scripts and source files for exact versions and signatures.

## Packages and versions

| Package             | Manifest                                                            | Purpose                                    |
| ------------------- | ------------------------------------------------------------------- | ------------------------------------------ |
| `web`               | [packages/web/package.json](../packages/web/package.json)           | React SPA, Vite, Zustand, Tailwind, Vitest |
| `exordos-workspace` | [packages/electron/package.json](../packages/electron/package.json) | Electron shell and packaging               |

The release version is in [lerna.json](../lerna.json); use `npm run version:print`. Root commands and Node requirements are in [package.json](../package.json) and [.nvmrc](../.nvmrc). Do not copy dependency versions or slice counts into other documents.

## Runtime map

All paths below are relative to `packages/web/src`. Use the [scenario traces](plans/agent-workflow/scenarios.md) for callers and tests. The [Workspace session](../packages/web/src/app/workspace-session/workspace-session.lib.ts) connects the applications to session events.

| Application | Screen entry                                                                                 | Domain state and operations                                                                                                                                                                                                                                                                                                                   | Session integration                                                                                                                                                                   |
| ----------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Messenger   | [Route](../packages/web/src/applications/messenger/messenger.ts)                             | [Chats](../packages/web/src/applications/messenger/model/chats/chats.ts), [messages and delivery](../packages/web/src/applications/messenger/model/messages/messages.ts), [drafts](../packages/web/src/applications/messenger/model/drafts/composer-draft-actions.lib.ts), [crypto](../packages/web/src/applications/messenger/model/crypto/) | [Bootstrap and realtime](../packages/web/src/applications/messenger/runtime/sync/)                                                                                                    |
| Mail        | [Session page](../packages/web/src/applications/mail/pages/mail-session-page.ui.tsx)         | [Mailboxes](../packages/web/src/applications/mail/model/mailboxes/), [messages](../packages/web/src/applications/mail/model/messages/), [drafts](../packages/web/src/applications/mail/model/drafts/), [cache](../packages/web/src/applications/mail/model/cache/)                                                                            | [Mail runtime](../packages/web/src/applications/mail/runtime/mail-runtime.lib.ts)                                                                                                     |
| Calendar    | [Session page](../packages/web/src/applications/calendar/pages/calendar-session-page.ui.tsx) | [Accounts](../packages/web/src/applications/calendar/model/accounts/), [calendars](../packages/web/src/applications/calendar/model/calendars/), [events](../packages/web/src/applications/calendar/model/events/)                                                                                                                             | [Calendar runtime](../packages/web/src/applications/calendar/runtime/calendar-runtime.lib.ts), [realtime](../packages/web/src/applications/calendar/runtime/calendar-realtime.lib.ts) |

### Shell, platform and detailed entrypoints

| Concern                                 | Source                                                                                                                 |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Routes                                  | [app/app.tsx](../packages/web/src/app/app.tsx)                                                                         |
| IAM sessions and current runtime        | [workspace-auth.model.ts](../packages/web/src/entities/workspace-auth/workspace-auth.model.ts)                         |
| Owner keys and request validity         | [workspace-runtime.lib.ts](../packages/web/src/platform/sessions/workspace-runtime.lib.ts)                             |
| Session startup and recovery            | [app/workspace-session](../packages/web/src/app/workspace-session/)                                                    |
| Messenger route and Favorites           | [messenger.ts](../packages/web/src/applications/messenger/messenger.ts)                                                |
| Catalogs, conversations, domain actions | [model/chats](../packages/web/src/applications/messenger/model/chats/)                                                 |
| Workspace message store                 | [message.model.ts](../packages/web/src/applications/messenger/model/messages/message.model.ts)                         |
| Users and presence                      | [modules/users](../packages/web/src/modules/users/)                                                                    |
| Clipboard access                        | [platform/desktop/clipboard.ts](../packages/web/src/platform/desktop/clipboard.ts)                                     |
| OS integration                          | [platform/desktop/os-integration.ts](../packages/web/src/platform/desktop/os-integration.ts)                           |
| System notifications                    | [platform/notifications/notifications.ts](../packages/web/src/platform/notifications/notifications.ts)                 |
| Messenger REST                          | [messenger-client.ts](../packages/web/src/shared/api/messenger-client.ts) and adjacent `messenger-*.api.ts`            |
| Common Workspace REST                   | [workspace-client.ts](../packages/web/src/shared/api/workspace-client.ts)                                              |
| IAM token requests                      | [workspace-iam-auth.ts](../packages/web/src/shared/api/workspace-iam-auth.ts)                                          |
| Realtime transport                      | [platform/realtime](../packages/web/src/platform/realtime/)                                                            |
| Shared encrypted chat sessions          | [chat-crypto-session.lib.ts](../packages/web/src/applications/messenger/model/crypto/chat-crypto-session.lib.ts)       |
| Messenger cache                         | [workspace-messenger-cache-db.ts](../packages/web/src/shared/lib/workspace-messenger-cache-db.ts)                      |
| Message rendering                       | [shared/lib/workspace-message-render](../packages/web/src/shared/lib/workspace-message-render/)                        |
| Messenger drafts                        | [composer-draft-actions.lib.ts](../packages/web/src/applications/messenger/model/drafts/composer-draft-actions.lib.ts) |
| Messenger domain sync                   | [runtime/sync](../packages/web/src/applications/messenger/runtime/sync/)                                               |
| Shell lifecycle                         | [widgets/layout](../packages/web/src/widgets/layout/)                                                                  |
| Message list                            | [features/timeline](../packages/web/src/applications/messenger/features/timeline/)                                     |

Messenger `model/messages` uses Workspace UUIDs and the Workspace API. Remaining `zulip-*` helpers serve their existing legacy integrations.

User references use `[Name](urn:user:UUID)`. The exact Markdown title `"silent"`, as in `[Name](urn:user:UUID "silent")`, keeps the link label without an `@` prefix in message bodies and previews. It uses the same UUID profile action and does not count as a mention in the local desktop notification fallback. Other notification reasons, such as a direct message or a followed topic, retain their existing policy.

Quote and forward content enable the same user profile links when the enclosing message exposes its UUID profile callback, including nested snapshots. Without that callback they remain text. Opening a user profile does not activate the quote's message navigation.

Global message times use the bare URN `urn:time:2026-10-13T10:02:00Z` as an explicit Markdown extension; like every other Workspace URN, it carries no surrounding delimiters. The composer clock action opens the shared DateTimePicker and inserts UTC ISO 8601 (`Z`) at the current selection. Reading also accepts ISO values with an explicit numeric offset; zone-less dates and invalid calendar values stay literal. Rendering, previews and compact summaries display the instant in the reader's local time zone and application locale. Code literals and escaped syntax stay literal. The original Markdown retains the instant through editing, quoting and forwarding. The time chip's tooltip describes the reader's zone for that date, including its daylight-saving offset. [Interactive example](../packages/web/src/applications/messenger/features/composer/message-composer-time.stories.tsx).

## Backend contracts

A topic lookup can return a different canonical UUID and stream after a rename,
merge or move. `workspace-conversation-opening` shares one request lifecycle for
missing topic routes and clicked topic URNs; known topics use their current catalog
stream without a request. A newer click, location change, unmount or runtime change
invalidates the previous lookup. Automatic recovery runs only on an explicit topic
route in the current runtime, preserving Favorites and staged message-anchor ownership.
Canonical route corrections replace history and retain search/hash; explicit clicks
push their destination.

When `message.updated` changes a known message's stream or topic, the message
store moves its membership only between the affected loaded conversations,
respecting pagination boundaries. The owner-scoped IndexedDB cache removes old
placement buckets and updates destination buckets. Body edits keep membership.
Live moves and replays enter existing cached windows only within their known pagination
bounds; a move without a destination window retains the message body without inventing
a window. Empty source windows clear their endpoints, and older REST responses cannot
restore moved messages to their former conversation.

Check the backend checkout and branch before drawing capability conclusions. The sibling checkout observed for this revision was on `master`.

Local paths, when the sibling checkout exists:

- `../workspace_backend/docs/en/workspace_api.md`
- `../workspace_backend/docs/en/workspace_ui_realtime_integration.md`

GitHub fallback (requires repository access):

- [Workspace API](https://github.com/exordos/workspace_backend/blob/master/docs/en/workspace_api.md)
- [Realtime integration](https://github.com/exordos/workspace_backend/blob/master/docs/en/workspace_ui_realtime_integration.md)

These branch links can move. For a release or a cross-repository change, record the backend revision actually inspected. A missing local file or failed network request is not evidence that a backend capability is absent.

### Channel avatars

The stream catalog carries the optional `avatar` URN from REST and realtime.
A missing field keeps older servers read-only. An explicit `null` restores the
colored initial or protected-chat lock. The sidebar, channel header, details
and draft cards use the existing Workspace avatar loader. Direct chats keep
the partner's profile photo.

Owners and administrators of active channels can select a PNG, JPEG, GIF or
WebP up to 25 MiB in channel info. The preview stays local until confirmation.
The [avatar editor](../packages/web/src/features/workspace-avatar/avatar-editor-dialog.ui.tsx)
previews both profile and channel photos. Applying a profile photo stages it
until the user saves the profile. Confirming a channel photo saves it directly.
Protected channels provide a notice through the optional `warnings` prop.
The [stream API](../packages/web/src/shared/api/messenger-streams.api.ts)
sends multipart `file` to `avatar_upload` or empty JSON to `avatar_reset`.
The returned stream and `stream.updated` events carry the confirmed avatar.
Avatar images in protected channels are server-readable metadata available to
members without a chat key.

## HEIC attachments

The composer uploads the original HEIC/HEIF file. The chat and media viewer can
display a locally generated JPEG from a lazily loaded WebAssembly decoder.
Historical `urn:file` links with a HEIC/HEIF MIME type or filename are eligible
for preview using their existing file UUID. Workspace downloads still use the
original bytes and filename from the file API.

CI supplies the WebAssembly decoder as a build artifact. On a fresh local
checkout, [generate the decoder](../packages/web/vendor/heic/LICENSES.md) before
starting the dev server or building the app.

## Unread counter presentation

Unread counts above 1000 display as whole thousands rounded down with a plus sign: 1001–1999 as `1k+`, 2000–2999 as `2k+`, and so on in count badges, Inbox rows and stream totals, the unread message divider, and the browser window title. The scroll-to-bottom button uses the same formatted bucket in its localized accessible name. Values of 1000 or less display as received. Backend-bounded category counts can be approximate even below this display threshold. The shared formatter changes presentation only: API adapters, numeric store/cache values, aggregate calculations, badge visibility and notification/read behavior retain their existing contracts. Non-unread activity counts, including drafts and starred messages, stay exact. Topic and stream badge selection still prefers active unread and otherwise shows passive unread in gray.

See the [badge threshold story](../packages/web/src/shared/ui/badge/badge.stories.tsx) for 999, 1000, 1001, 1999, 2000 and larger aggregates in the application themes and locales.

## Keyboard shortcuts

`shared/lib/hotkeys` owns shortcut policy, recording and app registration through TanStack Hotkeys. Main-keyboard letter, digit and punctuation bindings are stored and displayed using US QWERTY labels. Recording derives these labels from `KeyboardEvent.code`; `useAppHotkey` converts them to TanStack physical bindings (for example `Mod+B` becomes `Mod+[KeyB]`). Keypad and international positions retain explicit physical codes so recording preserves their identity. Matching therefore follows key positions across keyboard layouts. Conflict checks compare the same physical bindings on Windows and macOS, including aliases written as shifted symbols. Existing input, modal, composition, repeat and AltGraph guards still apply.

## Jitsi call presentation

In Electron, calls open in a separate window by default. The desktop-only setting
**Open calls in a separate window** is stored locally for the current Workspace
profile and takes effect on the next call. Turning it off opens the in-app call
dialog. Browser and PWA calls use that same dialog. Incoming invites appear in the
main app, and each client permits one active call.

[Active call host](../packages/web/src/features/jitsi-call/jitsi-call-shell.ui.tsx) ·
[Application settings](../packages/web/src/features/settings/settings.model.ts) ·
[Electron call window](../packages/electron/src/jitsi-call-window.ts)

## Verification

Run commands from the repository root unless stated otherwise.

| Change or purpose             | Command                                                                                          |
| ----------------------------- | ------------------------------------------------------------------------------------------------ |
| Documentation                 | `npm run docs:check` and `git diff --check`                                                      |
| Browse shared UI and themes   | `npm run storybook` (local catalog on port 6006)                                                 |
| Storybook bundling            | `npm run build-storybook` (outputs `packages/web/storybook-static`)                              |
| Focused web behavior          | `npm run test --workspace=web -- src/path/to/file.test.ts` (replace the path)                    |
| Type/API/store contracts      | `npm run typecheck` (web and Electron)                                                           |
| Web import boundaries         | `npm run arch:check`                                                                             |
| All unit tests                | `npm run test` (architecture and dependency checks, web Vitest, Electron script tests)           |
| Broad web quality gate        | `npm run check` (web typecheck, lint, format, coverage; complexity report; npm audit)            |
| Electron scripts              | `npm run test --workspace=exordos-workspace`                                                     |
| User flow or route regression | Focused Playwright spec, e.g. `npm run e2e -- e2e/workspace-realtime.spec.ts --project=chromium` |

`npm run check` is not a substitute for Electron tests/typecheck, E2E, or visual QA. [GitHub CI](../.github/workflows/ci.yml) and [GitLab CI](../.gitlab-ci.yml) define what automation currently executes; not every local gate is enabled in CI.

Both CI pipelines run `npm run docs:check` before installing dependencies. This Node script checks local Markdown links (including skill references), fragments on ATX headings (`#` through `######`), and Cursor rule globs written as YAML block lists. In agent instructions it also checks explicit paths in backticks under known repository and web source directories. Use Markdown links for other paths. Fenced examples are excluded from link and path checks. Review the meaning of the instructions during development. Run `node --test scripts/check-docs.test.mjs` when changing the checker.

After changing dependencies, run `npm ci` from the root. The React renderer and its dependencies share one installation of React, React DOM, and their type packages. The root and web workspace share TypeScript 6 for tools that use the compiler API. The Electron workspace uses TypeScript 7 for its CLI type check.

Use the [component catalog](COMPONENT_CATALOG.md) to select UI before adding another implementation. Storybook configuration lives in [main.ts](../packages/web/.storybook/main.ts) and [preview.tsx](../packages/web/.storybook/preview.tsx); adjacent `*.stories.tsx` files demonstrate component states with application themes and synthetic fixtures. A static build does not run screenshot comparisons, accessibility audits or interaction tests, and does not validate backend integration. Report any browser/native visual checks separately.

### Unused files and deleted modules

Run `npm run unused:report` for a non-blocking list of web files outside the production graph. The [Knip configuration](../packages/web/knip.json) includes the app, Electron call window and Vite entrypoints. Test and story imports do not keep a file in this report's production graph. Check dynamic loading, tooling and fixtures before removing a candidate. The existing `npm run knip` still reports on the broader project.

`npm run arch:check` compares imports with the checked-out exception list. For the PR or MR check locally, run `ARCH_BASE_SHA=$(git rev-parse origin/master) npm run arch:check` using the relevant fetched base revision. Review pipelines require a readable base. Push and manual runs without a base use the local list.

When web sources are deleted, the same command warns about remaining web unit tests with the same filename stem or a direct relative or `~/` import. It scans deletions against the supplied revision or HEAD for local edits. Check indirect coverage and E2E tests separately. Port useful cases before deleting a module and its obsolete tests. Neither script deletes files.

## Git and releases

The integration branch is `master`. Inspect the active checkout with `git branch --show-current`; do not assume a permanent migration branch. Follow the user's branch/PR target when specified.

Release commands live in [version-bump.mjs](../scripts/version-bump.mjs) and [release-tag.mjs](../scripts/release-tag.mjs). Tagging/publishing is a separate action requiring authorization. See [Contributing](../CONTRIBUTING.md) and the deployment guides in the [documentation index](README.md).
