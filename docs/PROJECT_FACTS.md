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
| Calendar    | [Session page](../packages/web/src/applications/calendar/pages/calendar-session-page.ui.tsx) | [Calendars](../packages/web/src/applications/calendar/model/calendars/), [events](../packages/web/src/applications/calendar/model/events/)                                                                                                                                                                                                    | [Calendar runtime](../packages/web/src/applications/calendar/runtime/calendar-runtime.lib.ts), [realtime](../packages/web/src/applications/calendar/runtime/calendar-realtime.lib.ts) |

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

Messenger uses Workspace UUIDs throughout. Historic message links and emoji shortcodes remain displayable without contacting a chat provider.

User references use `[Name](urn:user:UUID)`. The exact Markdown title `"silent"`, as in `[Name](urn:user:UUID "silent")`, keeps the link label without an `@` prefix in message bodies and previews. It uses the same UUID profile action and does not count as a mention in the local desktop notification fallback. Other notification reasons, such as a direct message or a followed topic, retain their existing policy.

Quote and forward content enable the same user profile links when the enclosing message exposes its UUID profile callback, including nested snapshots. Without that callback they remain text. Opening a user profile does not activate the quote's message navigation.

Global message times use the bare URN `urn:time:2026-10-13T10:02:00Z` as an explicit Markdown extension; like every other Workspace URN, it carries no surrounding delimiters. The composer clock action opens the shared DateTimePicker and inserts UTC ISO 8601 (`Z`) at the current selection. Reading also accepts ISO values with an explicit numeric offset; zone-less dates and invalid calendar values stay literal. Rendering, previews and compact summaries display the instant in the reader's local time zone and application locale. Code literals and escaped syntax stay literal. The original Markdown retains the instant through editing, quoting and forwarding. The time chip's tooltip describes the reader's zone for that date, including its daylight-saving offset. [Interactive example](../packages/web/src/applications/messenger/features/composer/message-composer-time.stories.tsx).

## Muted chat placement

In **Appearance**, **Show muted chats at the bottom** is on by default.
Turn it off to include muted chats in the main sidebar list under the selected
order (**Last message**, **Unread first** or **By name**). Pinned chats stay
above unpinned chats. Inactive chats still collapse. The switch is saved locally
per account and leaves topic ordering, unread counts and notifications unchanged.

## Topics in expanded streams

**Settings → Topics in streams** sets the activity period in hours (default 24)
and minimum number of topics (default 3). Both accept whole numbers starting
at 1. Changes apply immediately and are saved locally per account.

Expanding a stream shows every topic with a last message in the period, including
muted and completed topics. If fewer qualify, the sidebar fills the minimum
with the next most recent messages, then undated topics if needed. The selection
keeps the sidebar's existing order. More topics can still be revealed in stages,
unfinished before completed. Search results are independent of these settings.

## Backend contracts

The sidebar can show cached chats from an earlier app version while the client
refreshes streams, topics and folders. Only a complete snapshot saved by the
current version can resume from the saved event cursor without that refresh.
Partial cache writes preserve the version of the last complete snapshot.

When a topic opens, each cache or server response updates the current user's
reactions in a single batch. Unchanged reactions preserve the message index.
The sidebar reuses the previous folder's preview text for unchanged Markdown
within the same session, project and locale. Sender names and links stay current.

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

## Audio attachments

Messenger plays audio directly from `urn:file` attachments. It uses the MIME type,
falling back to the filename for generic uploads. The player requests the selected
file through the authenticated file loader and waits for its bytes before playback.
Codec support depends on the client. The download button keeps the original file
available even if decoding fails.

The [player](../packages/web/src/applications/messenger/features/timeline/workspace-message-audio.ui.tsx)
stays beside call controls in the left sidebar while browsing Messenger. When
the sidebar is hidden it appears above the chat. Select the track name to return
to its message. Playback advances through audio in that message only. Closing
the player, switching sessions, or invalidating the active file or encryption
key releases the audio. The compact player follows the minimized call layout.
Five decorative strokes next to the timer pause with playback and respect reduced
motion. **Settings → Audio player animation** hides the indicator for the current
account and stops automatic scrolling of long track titles. Only titles wider
than the player scroll. The seek bar stays available in the player and the message.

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

`shared/lib/hotkeys` owns shortcut policy, recording and app registration through TanStack Hotkeys. Main-keyboard letter, digit and punctuation bindings are stored and displayed using US QWERTY labels. Recording derives these labels from `KeyboardEvent.code`; `useAppHotkey` converts them to TanStack physical bindings (for example `Mod+B` becomes `Mod+[KeyB]`). Keypad and international positions retain explicit physical codes so recording preserves their identity. Matching therefore follows key positions across keyboard layouts. Conflict checks compare the same physical bindings on Windows and macOS, including aliases written as shifted symbols. Existing input, modal, composition, repeat and AltGraph guards still apply. Modified primary clicks share the same settings, persistence and help. Their modifier can be Shift, Alt (Option on macOS) or platform Mod. A fixed middle click remains available when configurable shortcuts are disabled.

## Calendar meetings

The week grid covers all 24 hours. The current day has a tinted column and a
horizontal line marks the current time. Scroll to reach early and late events.

New meetings use the personal calendar by default. Choose project members in
the meeting editor to invite them. The same meeting appears in each invitee's
personal calendar. Only the organizer can change the participants, permissions
or calendar. If the organizer allows editing, participants can change the
meeting details or delete the meeting for everyone.

The meeting editor can create a call link without starting a call. Opening a
Workspace call link on the current server from meeting details, a chat message
or an HTML email uses the in-app call window. Selecting the same link again
restores the open call.

## Topic calls

The [Messenger call model](../packages/web/src/applications/messenger/model/calls/workspace-call.model.ts)
creates a new meet with a fresh UUID for each start from an ordinary topic header.
The stream header targets the default topic. On retry the client reuses its UUID.
After a conflict it checks only that UUID and topic. The server posts one card per
meet in ordinary topics. Selecting the card joins or restores that exact call.
In encrypted topics the picker explains who can join and that chat encryption
does not cover call media. It offers existing calls and a separate new-call
action only after discovery succeeds. A failed request offers a retry.

The [in-app dialog](../packages/web/src/applications/messenger/features/calls/workspace-call.ui.tsx)
starts the microphone when the first call connects. Additional calls start
with both devices off. The camera always requires an explicit action.
The [media client](../packages/web/src/applications/messenger/model/calls/workspace-call-room.lib.ts)
maps LiveKit participants to Workspace users. Meeting access stays in memory.
The signed-in shell hosts the room and remote audio independently of chat navigation.
Minimize keeps the microphone and camera in their current states. The [call indicator](../packages/web/src/applications/messenger/features/calls/workspace-call-indicator.ui.tsx)
controls that room's microphone and camera. Selecting its title, timer or message restores it.

**Share screen** opens the browser or desktop picker in a connected call,
including calls joined by link. Each selection publishes a separate LiveKit
`screen_share` video track. The microphone and camera keep their current state.
The client does not request system audio. The share button requires both
display capture support and a LiveKit permission to publish screen video.
Existing calls and older servers keep microphone, camera and viewing available.
Rejoin after the backend update to get the new permission.
The main view fits the entire image and lets viewers switch between presenters.

On Linux with Wayland, the [Electron picker](../packages/electron/src/display-capture.ts)
requests windows and displays together through the PipeWire desktop portal.
Under XWayland, confirm the source in the application menu even if there is
only one window. Other platforms that enumerate sources use the same menu.
Minimizing keeps the share live and exposes a stop button in the call card.
Stopping in the system picker, putting the call on hold, opening another call
or leaving ends the share. Resume never restarts it automatically.

Minimize the current call to start or join another, including one in the same topic.
On desktop, minimized calls stay together below the chat list, calendar list or
mail folders. Until resized, each left sidebar follows the minimum for the current
window. Manual changes persist separately in local storage on the client.
The minimum is the larger of 240 px and 12% of the window, capped at the
maximum. The maximum is 40% of the window, clamped to 240–720 px.
With no sidebar, compact controls sit at the bottom left, including with a drawer open.
Small touch browsers retain their compact controls above the conversation.
Calls from one topic also show the start time. All active calls play remote
audio. Opening another call preserves microphone and camera senders. A normal microphone click
enables only that room, or mutes it if it is the only one transmitting. Ctrl+click
toggles one microphone independently. Clicking a camera moves video to that room
and stops it in the previous one. Clicking the active camera turns it off. Ctrl
has no effect on camera controls. These rules apply in the sidebar and the full
call window. Hold pauses playback and stops both devices for that call,
including delayed permission grants. Resume restores only playback. Hover over
the player or a minimized call to show its close button. Keyboard focus also
reveals the button, and touch devices keep it visible. Closing a minimized
card leaves that call on this device. Other calls and
audio attachments keep playing, even when the selected call is on hold.

Messenger keeps **Call links** at the bottom of the sidebar, below the player,
minimized calls and call history. Its dialog creates standalone meetings through
[the call links client](../packages/web/src/shared/api/workspace-calls.api.ts).
Share the reusable `/public/calls/links/{link_uuid}` URL. Guest-capable preview, join and leave use `/api/workspace/v1/public/calls/`. Management and ending the call use the authenticated `/api/workspace/v1/calls/` routes. The
[public entry](../packages/web/src/pages/calls/call-link-page.ui.tsx)
previews the link with the selected session on the same origin. Only project
members receive the target project UUID. The call uses a saved session for
that project, organization and user, without changing the selected account.
Join, leave and end use the same login. Missing credentials prompt sign-in
instead of joining as another user. Devices start off for signed-in users.
For guests it checks the link policy first. Only the guest form submits a
name and optional microphone and camera choices. The guest badge comes from
the server-issued identity. No one joins merely because a preview was fetched.
Guest requests omit cookies. Each guest join returns a fresh `guest_token`.
Keep it only in the call closure and send it as a bearer on that admission's
public leave request. The separate `access_token` is for LiveKit.
Each member link join takes an increasing `join_order` from an IndexedDB key
generator shared across tabs. No rows, credentials or link identifiers need to
remain in that store. The backend rejects a delayed older join with 412 if a
newer grant is active for this member and device. Conditional leave only
releases the original grant.
A restored tab requires explicit re-entry. Closing a call leaves one device.
The owner can end that meeting or revoke the link from the sidebar.
A revoked link stops new admissions and disconnects guests.
The next join on a valid link after an end or 60 empty seconds starts a new meeting.

The link URL grants access. The UI skips analytics on invitation paths and
does not start Sentry on a direct invitation. The packaged UI load balancer
filters the stock nginx access log on its dedicated node. Apply the same
filter to external TLS proxies for both request URLs and referrers containing
`/calls/links/`. Verify the log chain with a disposable invitation before rollout.

The client keeps the join response's `ETag` in the call closure and sends
it in `If-Match` on leave. A delayed request from another tab cannot disconnect
a newer admission. Refreshing credentials within the selected login preserves
pending and connected calls, including minimized rooms and links to another
project. Leave uses the latest credentials of the admitting login. Changing
the selected account, replacing the login or losing the linked project closes
the affected calls.

Escape closes the invitation picker first. In a connected call it minimizes
the in-app dialog or asks for confirmation on a standalone call page.
The explicit close and leave buttons still leave immediately. Leaving the
conversation cancels a pending topic connection. Logout and page exit close
every room on this device. Call diagnostics record fixed reasons without
identifiers, URLs or credentials. The server closes a room after 60 consecutive
seconds without any connected devices.

### Invitations

Connected topic members can invite project users from the call controls. The
[picker](../packages/web/src/applications/messenger/features/calls/workspace-call-invite.ui.tsx)
excludes people already connected or ringing. Each invitation has a separate
UUID. The sender can cancel it from the ringing tile.

The [invitation model](../packages/web/src/applications/messenger/model/calls/workspace-call-invites.model.ts)
merges personal history and realtime events under the selected account and project.
The [incoming alert](../packages/web/src/applications/messenger/features/calls/workspace-call-incoming.ui.tsx)
uses the existing notification sound preference and stops at the server's
`ring_until`. Missed and answered calls appear in the left sidebar. The server
decides whether each invitation still allows joining.

An invitation joins its exact meeting with `invite_uuid` and the current device UUID.
It does not grant chat access. A guest needs no topic, and navigating between
conversations cannot cancel the join. After connection the client checks meeting
visibility to decide whether it can offer invitations. A 404 there leaves the
guest connected. Answering on another device stops alerts without cancelling
connections already in progress.

The [room stories](../packages/web/src/applications/messenger/features/calls/workspace-call.stories.tsx)
use synthetic video. Check real microphone, camera, screen sharing, reconnection
and timeout behavior against an isolated server with a configured LiveKit endpoint.
On a second client, verify that text stays readable, the camera remains visible
and stopping from both the app and OS removes the shared image.

External meeting URLs in chat, including decrypted messages, behave like
ordinary links. Only Workspace call events trigger incoming call prompts.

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

`npm run check` is not a substitute for Electron tests/typecheck, E2E, or visual QA. [GitHub Actions](../.github/workflows/ci.yml) defines which checks run in CI.

The CI workflow runs `npm run docs:check` before installing dependencies. This Node script checks local Markdown links (including skill references), fragments on ATX headings (`#` through `######`), and Cursor rule globs written as YAML block lists. In agent instructions it also checks explicit paths in backticks under known repository and web source directories. Use Markdown links for other paths. Fenced examples are excluded from link and path checks. Review the meaning of the instructions during development. Run `node --test scripts/check-docs.test.mjs` when changing the checker.

After changing dependencies, run `npm ci` from the root, then run `npm run licenses` and commit the updated inventory for the licenses page. The React renderer and its dependencies share one installation of React, React DOM, and their type packages.

Run `npm run typecheck` to check the web app, Storybook and Electron with TypeScript 7. Both workspaces install their own `tsc`. The root keeps TypeScript 6 for the JavaScript compiler API used by ESLint and the architecture checker, and for the editor SDK. Running `npx tsc` at the repository root selects that older toolchain.

Radix menus and dialogs must resolve the same copies of `react-focus-scope` and
`react-dismissable-layer`. Separate copies can leave focus outside a dialog
opened from a menu and block clicks after it closes. Run
`node --test scripts/check-dependency-versions.test.mjs` to check the installed tree.

Use the [component catalog](COMPONENT_CATALOG.md) to select UI before adding another implementation. Storybook configuration lives in [main.ts](../packages/web/.storybook/main.ts) and [preview.tsx](../packages/web/.storybook/preview.tsx); adjacent `*.stories.tsx` files demonstrate component states with application themes and synthetic fixtures. A static build does not run screenshot comparisons, accessibility audits or interaction tests, and does not validate backend integration. Report any browser/native visual checks separately.

### Unused files and deleted modules

Run `npm run unused:report` for a non-blocking list of web files outside the production graph. The [Knip configuration](../packages/web/knip.json) includes the app and Vite entrypoints. Test and story imports do not keep a file in this report's production graph. Check dynamic loading, tooling and fixtures before removing a candidate. The existing `npm run knip` still reports on the broader project.

`npm run arch:check` compares imports with the checked-out exception list. For the PR check locally, run `ARCH_BASE_SHA=$(git rev-parse origin/master) npm run arch:check` using the relevant fetched base revision. Review pipelines require a readable base. Push and manual runs without a base use the local list.

When web sources are deleted, the same command warns about remaining web unit tests with the same filename stem or a direct relative or `~/` import. It scans deletions against the supplied revision or HEAD for local edits. Check indirect coverage and E2E tests separately. Port useful cases before deleting a module and its obsolete tests. Neither script deletes files.

## Git and releases

The integration branch is `master`. Inspect the active checkout with `git branch --show-current`; do not assume a permanent migration branch. Follow the user's branch/PR target when specified.

Release commands live in [version-bump.mjs](../scripts/version-bump.mjs) and [release-tag.mjs](../scripts/release-tag.mjs). Tagging/publishing is a separate action requiring authorization. See [Contributing](../CONTRIBUTING.md) and the deployment guides in the [documentation index](README.md).
