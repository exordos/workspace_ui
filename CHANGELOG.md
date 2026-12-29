# Changelog

All notable changes to this project will be documented in this file.
Format based on [Keep a Changelog](https://keepachangelog.com/).
Versioning follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.17.0] — 2026-12-29

### Added

- Play audio attachments in Messenger, seek and adjust playback speed.
  Keep listening as you switch chats, or select the title to return to the message.
- Leave an individual minimized call from the sidebar.
- On desktop, select **Show in folder** on a downloaded attachment to locate
  the saved file.

### Changed

- Expanded streams show topics active in the last 24 hours and at least three
  recent topics when available. Adjust both values in **Topics in streams**.
- In **Appearance**, turn off **Show muted chats at the bottom** to sort muted
  chats with the rest of the list. Notification preferences stay the same.
- Updated the desktop runtime to Electron 45, along with web dependencies,
  emoji data and development tools.

### Compatibility

- No new backend requirements or data migrations.
- Development and CI builds require Node.js 22.22.2 or newer in the 22.x
  line, 24.15.0 or newer in the 24.x line, or Node.js 26 and later.

## [0.16.2] — 2026-12-25

### Fixed

- Call toolbar hints close when you activate a button. Hover again to
  see the current action. If the hint is clipped, you can scroll it
  with the keyboard while the button keeps focus.
- Opening a quote or a message link no longer briefly shows the top of
  a cached conversation while Workspace locates the requested message.

### Compatibility

- No new backend requirements, data migrations or breaking changes.

## [0.16.1] — 2026-12-23

### Fixed

- A routine sign-in token refresh no longer disconnects a call in the same
  account and project. This also covers calls opened by link and minimized calls.
- Escape closes the invitation picker first. During a call, it minimizes the
  in-app window or asks before leaving a standalone call page.
- Messenger keeps the first characters you type while a draft is loading.

### Changed

- Switching topics reuses unchanged message previews and batches reaction
  lookups for the visible history.

### Compatibility

- No new backend requirements, data migrations or breaking changes.

## [0.16.0] — 2026-12-21

### Added

- Share a window or screen in a Workspace call. The camera and microphone
  stay independent. Viewers can switch between presenters and see the
  entire image. Stop sharing from the call or its minimized card.
- On Linux with Wayland, select a window or display through the PipeWire
  desktop portal. Under XWayland, confirm the selection in the app.

### Changed

- External meeting links open as ordinary links. Workspace no longer
  includes the embedded Jitsi client or its separate call window.

### Fixed

- Messenger refreshes the chat list after an upgrade while keeping cached
  conversations visible.

### Compatibility

- Install [Workspace Backend 5.2.0](https://github.com/exordos/workspace_backend/releases/tag/5.2.0)
  or later with [calls enabled](https://github.com/exordos/workspace_backend/blob/5.2.0/docs/calls_api.md#deployment)
  to present. Rejoin ongoing calls to refresh permissions.
  Clients without screen capture support can still view presentations.
  Screen sharing sends video only. Holding, leaving or switching calls stops it.

## [0.15.0] — 2026-12-21

### Added

- Start calls from a topic, invite people, answer on multiple devices and
  rejoin a missed call. Keep several calls open and control each one from
  the sidebar in Messenger, Mail or Calendar.
- Share reusable call links with project members or allow guests. Open links
  inside Workspace using the matching project without switching accounts.
- Invite people to meetings in their personal calendars, choose who can edit
  the meeting and add a call link.

### Changed

- Calendar displays all 24 hours, highlights today and marks the current time
  with a horizontal line.
- The left sidebars in Messenger, Mail and Calendar open at their minimum
  width and remember your adjustments on this device.

### Compatibility

- Use [Workspace Backend 5.1.0](https://github.com/exordos/workspace_backend/releases/tag/5.1.0)
  or later for [meeting participants](https://github.com/exordos/workspace_backend/blob/5.1.0/docs/en/calendar_api.md)
  and [calls](https://github.com/exordos/workspace_backend/blob/5.1.0/docs/calls_api.md).
  Calling and reusable links require media configuration on the server.

## [0.14.0] — 2026-12-20

### Changed

- Calendar shows only internal Workspace calendars. CalDAV connections and
  imported calendars are no longer available in the UI. Upgrade to Workspace
  Backend 5.0.0 to stop server-side synchronization.

## [0.13.0] — 2026-12-19

### Changed

- Remove Zulip account settings, sync controls and delivery badges. Messages already
  saved in Workspace stay in their chats after the backend upgrade. New messages
  stay in Workspace.

## [0.12.2] — 2026-12-17

### Changed

- Group inactive and muted chats in the messenger sidebar.
- Show emoji suggestions at the cursor and indicate which mentioned people can be added
  to the channel.

### Fixed

- Restore the last selected messenger folder and keep pinned chats after a reload.

## [0.12.1] — 2026-12-14

### Changed

- Place message bookmarks next to the timestamp when they fit and in the upper corner
  otherwise. Update the bookmark immediately and restore its previous state if saving fails.
- Allow resizing the folder pane in Mail.

### Fixed

- Keep HTML mail layouts stable while inline images load, and reuse cached image files.

## [0.12.0] — 2026-12-14

### Added

- Read HTML emails with responsive layout and a plain-text fallback. Allow external images
  per message and display inline images when they are available as message attachments.
- Scroll continuously between weeks in Calendar using touch or a trackpad. Keep the toolbar
  and mini-calendar in sync with the selected week.
- Show a checkmark when the Workspace server accepts an outgoing message.

### Changed

- Refresh quick reactions in place when their order changes.
- Show the active connection state in Diagnostics and retain log viewing and export.

### Fixed

- Preserve selected mentions in quoted chat replies and selected text when quoting an HTML email.
- Keep the message preview at the editor height chosen by the user.

### Requirements and compatibility

- Mail and Calendar use their existing Workspace APIs. This UI release adds no database migration.

## [0.11.1] — 2026-12-10

### Added

- Star messages for personal reference and find them in Activity.
- Connect to mailcow with a configured Mail preset and enter the organization’s mail server
  when the preset needs it.

### Changed

- Select mail or change its read status directly from the message list.
- Align panel rows in profile settings, Calendar, topic summaries, and sticker import.

### Fixed

- Anchor quick actions to the sticker itself when the message starts an author group.

### Requirements and compatibility

- Starred messages require support in the Workspace Messenger API. Mail presets are supplied
  in the build configuration. This UI release adds no database migration.

## [0.11.0] — 2026-12-07

### Added

- Open Workspace Calendar in Web and Electron with day, week, month, and agenda views.
- Create personal calendars and timed events, and edit, move, or delete events.
- Connect CalDAV accounts, view imported calendars, and create events on writable calendars.
- Receive calendar updates in real time and open event links in the matching Workspace project.

### Requirements and compatibility

- Calendar requires the Workspace Calendar API. CalDAV requires server-side sync support,
  and write options depend on the connected calendar.
- This UI release adds no database migration. Shared calendars, invitations, reminders,
  recurring events, and all-day events remain outside this release.

## [0.10.2] — 2026-12-05

### Changed

- Update the desktop runtime to Electron 43.9.1 on Linux, macOS, and Windows.
- Refresh React, Vite, and the dependencies used to build and test Workspace.

### Security

- Update the HTML sanitizer, router, and supporting packages to patched versions.

## [0.10.1] — 2026-12-05

### Fixed

- Restore saved Workspace accounts when the access token omits the project
  claim, and keep encrypted history readable after signing in again.
- Render a smoother macOS menu bar icon with an unread indicator.
- Play QuickTime attachments directly in the Electron chat preview.

## [0.10.0] — 2026-12-03

### Added

- Connect a mailbox and use native Workspace Mail in the web, desktop, and
  mobile WebView clients where the Workspace Mail API is available.
- Browse folders, search and read messages, write drafts with attachments, and
  follow pending sends in the outbox. Search also works on cached mail offline.

### Changed

- Replace the embedded mail page with the native Mail interface and retire the
  old mail embed setting.

## [0.9.15] — 2026-12-02

### Fixed

- Match chat sticker frames to image proportions when sending stickers and loading
  chat history. Keep message actions and timestamps aligned with the sticker.

- Keep the sticker picker anchored to the composer when switching tabs, and keep
  Retry visible when a sticker fails to load.

## [0.9.14] — 2026-12-01

### Added

- Preview image attachments in the media gallery before sending, and zoom
  and pan images in the viewer.
- Browse, search, favorite, and send stickers from the shared catalog.
- Show desktop app update prompts and expose opt-in inactivity sign-out.
- Enable person and channel suggestions, quoted replies, multi-select,
  forwarding, and gallery previews in encrypted conversations.

### Changed

- Scope Messenger history, drafts, reads, and live updates to the active
  Workspace session. Clear session caches at sign-out and let users restore
  an expired account from the account switcher.

### Fixed

- Restore the unread direct-message badge and focus the composer after
  keyboard chat navigation.

### Requirements and compatibility

- The sticker catalog requires Workspace Backend 3.6.0 or newer.
- The UI itself requires no backend migration.

## [0.9.13] — 2026-11-18

### Added

- Preview HEIC/HEIF attachments in the composer, chat and media viewer while
  preserving original uploads and downloads.
- Show attachment download status, progress and retry actions in chat.
- Add local chat backgrounds with global and per-conversation preferences.
- Open desktop calls in a separate window by default, with an option to keep
  embedded calls.
- Expose channel key-sharing controls and improve keyboard chat navigation.

### Fixed

- Start attachment downloads when clicking SVG icons and nested icon paths.
- Allow consecutive Linux DEB and RPM automatic updates.

### Requirements and compatibility

- Element minimum requirements are unchanged. This UI release adds no backend
  migration; channel key-sharing controls require the matching backend field.
- Chat backgrounds and the desktop call-window preference are local settings.
- Reload browser tabs or update installed clients to use the new version.

## [0.9.12] — 2026-11-12

### Added

- Create Messenger polls with multiple questions, voting, public or anonymous
  results, voter previews, optional revoting, deadlines and author controls.
- Use compatible Zulip polls interactively and open extended poll previews in
  Workspace to view their full functionality and vote.

### Fixed

- Load mixed histories containing poll payloads and bound legacy voter-preview
  requests while retaining explicit access to each option's voter list.
- Follow topic moves and update message placement in live and cached histories.

### Requirements and compatibility

- Poll creation, actions and personalized live results require Workspace backend
  3.1.0. Deploy this client before enabling the new backend's poll messages.
- Reload existing browser tabs and update installed clients to a poll-compatible
  version. UI 0.9.11 rejects history pages containing poll payloads.
- Extended Zulip previews require the connected account's `workspace_url` setting
  to contain the public Workspace origin.

## [0.9.11] — 2026-11-06

### Added

- Copy a shareable message link and open it in the browser or desktop app.
  Desktop opening can be remembered per organization in the browser for 30 days,
  with a browser fallback.
- Sort streams and topics by name while preserving pinned-chat priority.

### Fixed

- Preserve the message's organization and project through sign-in and show an
  unavailable-message state for missing or inaccessible messages.
- Clear entered credentials when changing organizations and discover login
  settings from the selected organization origin.
- Match keyboard shortcuts by physical key position across keyboard layouts,
  using US QWERTY labels and keeping keypad/international positions distinct.
- Improve horizontal scrolling in tabs, composer tools, and reaction strips,
  and refine chat details and media viewer controls.

### Requirements and compatibility

- Dependencies, server API contracts, and the durable messenger cache schema
  are unchanged. Existing message permissions still apply to shared links.
- For separate web and API hosts, set `VITE_WORKSPACE_WEB_ORIGIN` to the public
  HTTPS web origin when building both clients. Same-origin web deployments
  need no additional configuration.
- The legacy `realm` login-prefill query is no longer consumed; select or enter
  the organization instead. Message links retain their target during login.
- Existing shortcut settings remain stored; matching now follows physical
  positions. Review custom bindings when using multiple keyboard layouts.

### Migration notes

- Update `workspace_ui` to `0.9.11`; no manual data migration or cache reset is
  required. Update the desktop client to use its new message-link handling.
- Save or send protected drafts before reloading; they remain only in account memory.

## [0.9.10] — 2026-11-03

### Added

- Keep multiple quoted replies in encrypted chats using the shared reply tabs.
  Repeating Ctrl+L adds another quote while preserving the previous tab's answer during the current session.

### Fixed

- Remove only affected encrypted quotes when their source message or key changes.
- Wrap long shortcut descriptions while keeping key combinations on one line.
- Render the `:info:` emoji shortcode using the information symbol.

### Requirements and compatibility

- Deployment requirements, dependencies, server API contracts, and the durable
  messenger cache schema are unchanged.
- Decrypted quotes and replies stay in account memory. Existing encrypted-chat
  key requirements still apply; these controls do not encrypt attachment bytes.

### Migration notes

- Update `workspace_ui` to `0.9.10`; no manual migration or cache reset is required.
  Save or send protected drafts before reloading; they remain only in account memory.

## [0.9.9] — 2026-11-02

### Added

- Configure keyboard shortcuts in Settings, including Ctrl+L for quoting, with
  validation for reserved keys and conflicting bindings.
- Copy images directly from the media viewer where clipboard support is available.

### Changed

- Enable supported application shortcuts by default. Individual bindings and the
  global shortcut switch are stored per account; some navigation actions start unbound.
- Display unread counts above 1000 as whole-thousand buckets: 1001–1999 as
  `1k+`, 2000–2999 as `2k+`, and so on. Counts through 1000, drafts, and starred
  totals keep their existing display. Numeric data and read/notification behavior
  are unchanged; backend-bounded categories can remain approximate below 1000.

### Fixed

- Retain new realtime messages when loading more history expands the loaded window.
- Improve message quick actions, copy feedback, and the Settings tooltip.

### Requirements and compatibility

- Bundle `@tanstack/react-hotkeys` 0.21.0 and its `@tanstack/hotkeys` 0.23.0 dependency.
  Existing deployment and Node requirements are unchanged.
- Keyboard settings use the existing account-scoped local storage. Browser/system
  editing keys remain reserved. Mouse history navigation remains disabled.
- The durable messenger cache schema and server API contracts are unchanged.

### Migration notes

- Update `workspace_ui` to `0.9.9`; no manual migration or cache reset is required.
  Review Keyboard Shortcuts in Settings to change or disable the new defaults.
- Save or send protected drafts before reloading; they remain only in account memory.

## [0.9.8] — 2026-11-02

### Added

- Insert a global date and time from the composer; each reader sees the instant
  in their own time zone. Invalid, escaped, or zone-less values remain literal.
- Choose whether a chat click opens the general conversation or latest topic;
  the avatar retains access to the general conversation.

### Fixed

- Prepare encrypted history before mounting message rows, batch key reads, and
  reuse recent conversation windows in memory. Preserve scroll anchors as
  quotes and media expand, and invalidate plaintext when keys or ownership change.
- Show whole encrypted payloads in ordinary native chats when the required key
  is available. Reply and Edit remain unavailable for these messages.
- Recover failed image and video previews after matching file updates and offer
  a Retry action for persistent errors.
- Keep grouped author avatars visible while scrolling and hide the quick-reaction
  scrollbar.

### Requirements and compatibility

- Deployment requirements, dependencies, and the durable messenger cache schema
  are unchanged. Decrypted conversation windows are cached only in memory.
- The default chat-click action remains the general conversation. Older clients
  can show time extensions as literal Markdown.
- Existing encrypted-message and protected-fragment key requirements still apply.
  Attachment bytes remain unencrypted by these controls.

### Migration notes

- Update `workspace_ui` to `0.9.8`. No manual migration or cache reset is required.
  Save or send protected drafts before reloading; they remain only in account memory.

## [0.9.7] — 2026-10-29

### Added

- Protect selected text in ordinary native chats with encrypted spoilers. Public
  text remains readable; each protected fragment can be revealed or hidden when
  its shared chat key is available.
- Edit mixed messages and preserve encrypted fragments in quotes, forwards, and
  retries. Missing keys lock the affected fragment while keeping public text visible.

### Changed

- Drafts containing protected ranges stay in account-scoped memory instead of
  local or server draft storage. Marking an ordinary draft as protected removes
  its stored draft; these protected drafts are cleared on page reload.
- Ordinary chats show key-service events relevant to the viewing account and
  retain the existing shared-key request and grant flow.

### Requirements and compatibility

- Dependencies and messenger cache schema version 7 are unchanged. No manual
  migration or cache reset is required.
- Use this client version for encrypted-fragment controls. Protection uses the
  existing native-chat keys, message payloads, and draft revision APIs.
- Enable protection before entering private text: earlier ordinary input may
  already have reached a server draft. Attachment bytes remain unencrypted.

### Migration notes

- Update `workspace_ui` to `0.9.7`. Save or send protected drafts before reloading.

## [0.9.6] — 2026-10-27

### Added

- A macOS desktop Settings switch to disable Dock icon bouncing for incoming
  notifications while keeping banners, sound, and unread indicators enabled.
  The preference is saved per account and applies without restarting the app.

### Fixed

- Background-account notifications use the receiving account's Dock preference,
  including when the active account changes while a notification is pending.

### Requirements and compatibility

- Deployment requirements, dependencies, and the message cache schema are unchanged.
- Existing installations keep Dock bouncing enabled until the user switches it off.
  Other desktop platforms retain their existing taskbar attention behavior.

### Migration notes

- Update `workspace_ui` to `0.9.6`. No manual migration or cache reset is required.

## [0.9.5] — 2026-10-25

### Changed

- Messenger DTOs accept flat provider UUID and identity fields without requiring
  nested source metadata. Native chat creation leaves source defaults to the server.

### Fixed

- Silent user references remain clickable in messages, quotes, and forwarded
  content without adding an `@` prefix or triggering mention-only desktop alerts.

### Requirements and compatibility

- Deployment requirements and dependencies remain unchanged. The updated stream
  DTO guard accepts Workspace backend `2.1.1` responses and the flat provider
  fields used by the newer backend contract.
- The messenger cache remains at schema version 7. No cache reset is required.

### Migration notes

- Update `workspace_ui` to `0.9.5`. No manual migration is required.

## [0.9.4] — 2026-10-22

### Added

- Archive chats from the sidebar and restore them from New chat → Archive.
  Archived history remains accessible; archiving affects all participants.
- Quick reactions adapt to locally recorded emoji usage over the last seven
  days and include frequently used emoji alongside the default choices.

### Changed

- Sidebar rows, conversation headers, message actions, and quotes use updated
  layouts and cleaner chat names.

### Fixed

- Completing a topic keeps its stream in place during the current list visit;
  new active messages can move it normally.
- Older or delayed message updates no longer replace newer sidebar activity
  pointers.
- Archive and restore actions preserve notification settings and reject stale
  responses after the active account or session changes.

### Requirements and compatibility

- Requirements remain unchanged: Exordos Core `0.2.3` or newer, and Workspace
  backend `1.3.0` or newer for encrypted chats.
- The messenger cache remains at schema version 7. Dependencies are unchanged.

### Migration notes

- Update `workspace_ui` to `0.9.4`. No manual migration or cache reset is required.

## [0.9.3] — 2026-10-21

### Changed

- Realtime catch-up persists adjacent message creations in batches of up to 100,
  reducing local cache work while preserving event order.
- Cache retention and read-state updates use indexed ranges instead of
  repeatedly scanning entire conversations.

### Fixed

- Concurrent stream and topic retention no longer leaves newly evicted message
  bodies and reaction records behind.
- Late history and snapshot writes preserve previously confirmed read state.
- Session changes during cache writes prevent stale batches and their cursors
  from being committed.

### Requirements and compatibility

- Requirements remain unchanged: Exordos Core `0.2.3` or newer, and Workspace
  backend `1.3.0` or newer for encrypted chats.
- The messenger cache remains at schema version 7. Existing caches remain usable.

### Migration notes

- Update `workspace_ui` to `0.9.3`. No manual migration or cache reset is required.

## [0.9.2] — 2026-10-20

### Added

- A themed Storybook catalog for shared UI components, with English and Russian
  examples.

### Changed

- New Zulip connections synchronize all chats and full history. Account settings
  can be edited while preserving an unchanged API key and provider options.
- Realtime processing bounds pending persistence and socket backlog, recovering
  overflow through REST replay. Sidebar updates reuse previews and projections
  and defer hidden-tab rendering.
- Encryption service messages are grouped into expandable sections with status
  indicators. Key requests show descriptive device names.

### Fixed

- Conversations recover when a persisted read cursor conflicts with the
  server's unread state, and read delivery retries when focus returns.
- External-account handling accepts current registry responses and legacy
  lifecycle responses. Unlinking an account preserves imported conversations.
- Key responses for other devices no longer affect the current device's
  encryption controller. Recovered sessions clear transient ingestion errors.
- Message quick actions, reactions, and scroll position remain stable during
  interaction and service-message expansion.

### Requirements and compatibility

- Requirements remain unchanged: Exordos Core `0.2.3` or newer, and Workspace
  backend `1.3.0` or newer for encrypted chats.
- The messenger cache remains at schema version 7. No client storage schema
  migration is required.

### Migration notes

- Update `workspace_ui` to `0.9.2`. No manual client migration is required.
- New Zulip connections import all chats and full history automatically.

## [0.9.1] — 2026-10-17

### Changed

- Ordinary and encrypted sends now share the retryable outbox. Failed encrypted
  messages retain their envelope and editor state for retry without blocking new
  typing.
- Encrypted conversations now expose the same reactions, replies, copy action,
  quick actions, message editing, sidebar previews, and call controls as ordinary
  conversations where the local key is available.
- Encrypted key requests are distinguished by device, and member selections are
  preserved while searching in participant pickers.

### Fixed

- Empty streams are ordered consistently by creation time instead of appearing
  in an unstable order.
- Quick actions stay reachable around narrow message bubbles.
- Switching from an open encrypted edit to a message that cannot be decrypted
  now clears the previous plaintext editor instead of leaving it open and no
  longer tracked by key-removal cleanup.

### Requirements and compatibility

- Requirements are unchanged from `0.9.0`: Exordos Core `0.2.3` or newer.
- Encrypted chats continue to require Workspace backend `1.3.0` or newer.
- The messenger cache remains at schema version 7. No client data migration is
  required, and ordinary chats remain compatible with `0.9.0`.

### Migration notes

- Update `workspace_ui` to `0.9.1`.
- No manual migration is required.

## [0.9.0] — 2026-10-15

### Added

- Native chats can now be created with end-to-end encryption. The client
  generates and stores the initial group key before creating the chat, encrypts
  message payloads locally, and restores locally available keys after reload.
- Encrypted chats support key requests, individual and bulk grants, rejection,
  owner-initiated key rotation, historical key generations, and explicit local
  key deletion. Locked messages expose retry and key-request actions instead of
  falling back to plaintext.
- Encrypted text and attachment references use ChaCha20-Poly1305 with per-message
  derived keys. Device-to-device key grants use HPKE with X25519, HKDF-SHA256,
  and ChaCha20-Poly1305.
- The encrypted-chat panel shows the current generation, local key availability,
  pending requests, and administrative actions. Service events and message
  placeholders keep key exchange and failure states visible in the conversation.

### Changed

- Chat creation, sending, history presentation, drafts, replies, edits, forwards,
  and attachments now enforce encrypted-chat boundaries. Plain Markdown
  operations and server drafts are blocked in encrypted chats, while failed
  encrypted sends retain their editor state for retry.
- Encryption state is isolated by Workspace account, device, chat, and key
  generation. Stale asynchronous work is discarded when the active session or
  runtime changes.

### Security and limitations

- The backend stores ciphertext, stream encryption metadata, key UUIDs, and key
  exchange service messages, but not plaintext group keys or private request
  keys.
- Attachment references are encrypted with the message, but uploaded attachment
  bytes and file metadata are not end-to-end encrypted. Chat metadata,
  participants, and service messages also remain visible to the server.
- Local chat secrets are stored in the separate IndexedDB database
  `workspace-chat-secrets-v1`. This storage is not hardware-backed, keys are not
  exported or backed up automatically, and losing every local copy makes that
  key generation's history unavailable.
- Existing chats cannot be converted to encrypted mode. Key rotation protects
  future sends with a new generation but does not revoke previously granted
  keys or rewrite existing history.

### Requirements and compatibility

- Exordos Core `0.2.3` or newer remains required.
- Encrypted chats require Workspace backend `1.3.0` or newer. Deployments on an
  older backend can continue using ordinary chats but must not enable encrypted
  chat flows.
- The messenger cache remains at schema version 7. The encrypted-key database is
  created automatically, and no client data migration is required.
- Ordinary unencrypted chats remain compatible with `0.8.5`; this release does
  not convert or re-encrypt existing conversations.

### Migration notes

- Update Workspace backend to `1.3.0` or newer before enabling encrypted chats,
  then update `workspace_ui` to `0.9.0`.
- No manual database migration is required on the client. Each additional device
  must request and receive the relevant chat keys before it can decrypt history.

## [0.8.5] — 2026-10-14

### Added

- Users can edit their own first name, last name, phone number, and description
  from the profile panel. Changes are saved through IAM and reflected in the
  active Workspace session; username and email remain read-only.
- Search results in the stream sidebar can reveal all topics in a matching
  stream, while keeping the initially matched topics visible.

### Requirements and compatibility

- Requirements are unchanged from `0.8.4`: Exordos Core `0.2.3` or newer and
  Workspace backend `0.1.42` or newer.
- Workspace backend `0.1.45` or newer remains required when disabled
  topic-summary reasoning is used.
- The local messenger cache remains at schema version 7. Existing cached data
  remains compatible, and no client or server data migration is required.
- There are no breaking changes in this release.

### Migration notes

- Update `workspace_ui` to `0.8.5`.
- No manual migration is required.

## [0.8.4] — 2026-10-13

### Changed

- Successful organization logins now add the normalized organization origin to
  a local, deduplicated history. The login screen offers those organizations as
  searchable suggestions after logout without retaining credentials, paths,
  query parameters, or URL fragments.
- Login, forwarding, chat creation, topic movement, topic-summary settings,
  external-account setup, and log filters now use shared selectors with
  consistent styling, keyboard navigation, typeahead, validation, and
  accessible listbox behavior.

### Fixed

- Reply quotes remain before newly uploaded attachments, so adding a file to a
  reply no longer moves the quote below the attachment block.
- A login request that finishes after the active account or login attempt has
  changed is discarded instead of replacing the newer session.
- Selector popovers are rendered outside clipped dialog content while retaining
  focus and keyboard behavior, including the message-forwarding flow.

### Requirements and compatibility

- Requirements are unchanged from `0.8.3`: Exordos Core `0.2.3` or newer and
  Workspace backend `0.1.42` or newer.
- Workspace backend `0.1.45` or newer remains required when disabled
  topic-summary reasoning is used.
- The local messenger cache remains at schema version 7. Existing cached data
  remains compatible, and no client or server data migration is required.
- There are no breaking changes in this release.

### Migration notes

- Update `workspace_ui` to `0.8.4`.
- No manual migration is required.

## [0.8.3] — 2026-10-11

### Changed

- GitHub release builds now receive the configured default login organization
  URL, so the sign-in flow can preselect the intended organization without
  hardcoding it in the application source.

### Requirements and compatibility

- Requirements are unchanged from `0.8.2`: Exordos Core `0.2.3` or newer and
  Workspace backend `0.1.42` or newer.
- Workspace backend `0.1.45` or newer remains required when disabled
  topic-summary reasoning is used.
- The local messenger cache remains at schema version 7. Existing cached data
  remains compatible, and no client or server data migration is required.
- There are no breaking changes in this release.

### Migration notes

- Update `workspace_ui` to `0.8.3`.
- No manual migration is required.

## [0.8.2] — 2026-10-01

### Changed

- Workspace messages now reuse the shared attachment cards, while the composer
  places attachments before message text and preserves existing attachments
  when a message is edited.
- Conversation opening now keeps cached history provisional until fresh data
  selects the authoritative unread or saved position. Out-of-window positions
  are resolved with bounded requests without taking control away from a user
  who has already scrolled.
- Active documentation and contributor guidance now point to the current
  Workspace-native implementation, with a local checker for documentation
  links and concrete source imports.

### Fixed

- Reaching the bottom of a topic now clears older unread messages even when
  the newest message was already marked as read.
- Attachment cards survive anchor-based history handoffs, and ordinary video
  files are no longer confused with inline video media.
- Topic hydration no longer changes the established stream sidebar order.
- Conversation opening exposes a retry after conflicting or stale message
  windows instead of leaving the view stuck.

### Requirements and compatibility

- Requirements are unchanged from `0.8.1`: Exordos Core `0.2.3` or newer and
  Workspace backend `0.1.42` or newer.
- Workspace backend `0.1.45` or newer remains required when disabled
  topic-summary reasoning is used.
- The local messenger cache remains at schema version 7. Existing cached data
  remains compatible, and no client or server data migration is required.
- There are no breaking changes in this release.

### Migration notes

- Update `workspace_ui` to `0.8.2`.
- No manual migration is required.

## [0.8.1] — 2026-09-28

### Changed

- Avatar presence markers now use the shared avatar presentation across calls,
  message lists, mention suggestions, chat headers, sidebars, and profile views
  for consistent sizing and placement.

### Fixed

- Messenger startup now records its realtime boundary before requesting the
  fresh catalog and starts catch-up only after that snapshot is complete. This
  prevents events that arrive during bootstrap from being skipped and avoids
  reusing a cursor from a stale account or session.
- Fresh catalog refreshes now revalidate cached sidebar last messages so the
  visible previews converge with the server after startup.
- Sticky date dividers now remain inside their own day groups instead of
  crossing into messages from an adjacent day while scrolling.

### Requirements and compatibility

- Requirements are unchanged from `0.8.0`: Exordos Core `0.2.3` or newer and
  Workspace backend `0.1.42` or newer.
- Workspace backend `0.1.45` or newer remains required when disabled
  topic-summary reasoning is used.
- The local messenger cache remains at schema version 7. Existing cached data
  remains compatible, and no client or server data migration is required.
- There are no breaking changes in this release.

### Migration notes

- Update `workspace_ui` to `0.8.1`.
- No manual migration is required.

## [0.8.0] — 2026-09-23

### Added

- Forwarded messages are now stored as self-contained snapshots with the
  original author, source, timestamp, and selected text. They remain readable
  when the original message changes or becomes unavailable, while navigation
  back to the source still goes through the normal access check.

### Changed

- Outgoing messages keep a stable local identity while sending and reconcile
  cleanly with API and realtime updates, avoiding transient duplicates and
  keeping reply, edit, and other mutations active when the user changes chats.
- Closed topics now use a dedicated resolved-state divider and hide the
  composer until the topic is reopened.
- Direct-message notification controls now show only the supported modes and
  use consistent labels across the sidebar and conversation menus.
- Message composition, attachment editing, inline image placement, responsive
  navigation, and the profile and conversation drawers received a coordinated
  UI polish pass.

### Fixed

- Forwarded and quoted message content now preserves its structured rendering,
  source labels, long names, timestamps, and anchor transitions more reliably.
- Chat navigation no longer cancels in-flight message mutations or leaves
  optimistic messages with unstable render keys.

### Requirements and compatibility

- Base requirements are unchanged from `0.7.0`: Exordos Core `0.2.3` or newer
  and Workspace backend `0.1.42` or newer.
- Workspace backend `0.1.45` or newer remains required when disabled
  topic-summary reasoning is used.
- Existing `urn:quote` messages keep their current behavior, and clients that
  do not understand forward snapshots can still show their Markdown link label.
- The local messenger cache remains at schema version 7. Existing cached data
  remains compatible, and no client or server data migration is required.
- There are no breaking changes in this release.

### Migration notes

- Update `workspace_ui` to `0.8.0`.
- No manual migration is required.

## [0.7.0] — 2026-09-09

### Added

- Shared profile links now open the requested contact in the web client,
  including across sign-in and account selection, while reusing cached profile
  data when a background refresh is unavailable.

### Changed

- Mention suggestions now rank people by match quality, conversation context,
  and recent interaction, with deterministic tie-breaking and a focused result
  limit.
- Reading by scrolling now applies locally at once: message read state and the
  topic and stream badges update before the server confirms the boundary, and
  roll back if the request fails.

### Fixed

- A thread's unread badge now drops as soon as scrolling reads its last message.
  The read-boundary path used to leave topic and stream counters untouched until
  the backend counter projection arrived, so the badge could outlive the read.
- Message notifications now resolve conversation metadata from active state,
  background projections, and the persisted catalog, so quiet chats on another
  account and newly created topics are not silently skipped. Minimized Electron
  windows also use their last active conversation when deciding whether a
  notification should be shown.
- Imported provider messages with partial but otherwise valid provider metadata
  no longer make the conversation fail to load.
- macOS release signing now uses the temporary keychain password expected by
  current GitHub runners.

### Requirements and compatibility

- Base requirements are unchanged from `0.6.3`: Exordos Core `0.2.3` or newer
  and Workspace backend `0.1.42` or newer.
- Workspace backend `0.1.45` or newer remains required when disabled
  topic-summary reasoning is used.
- The local messenger cache remains at schema version 7. Existing cached data
  remains compatible, and no client or server data migration is required.
- There are no breaking changes in this release.

### Migration notes

- Update `workspace_ui` to `0.7.0`.
- No manual migration is required.

## [0.6.3] — 2026-09-03

### Changed

- Unread message bubbles now pulse while their visible read-boundary request is
  in progress, giving immediate feedback until the server applies or retries
  the request. The highlight follows the latest pending boundary in each topic
  and respects reduced-motion preferences.

### Fixed

- A message containing only `+` now renders as literal text instead of an empty
  Markdown list item.

### Requirements and compatibility

- Base requirements are unchanged from `0.6.2`: Exordos Core `0.2.3` or newer
  and Workspace backend `0.1.42` or newer.
- Workspace backend `0.1.45` or newer remains required when disabled
  topic-summary reasoning is used.
- The local messenger cache remains at schema version 7. Existing cached data
  remains compatible, and no client or server data migration is required.

### Migration notes

- Update `workspace_ui` to `0.6.3`.
- No manual migration is required.

## [0.6.2] — 2026-09-02

### Fixed

- The realtime watchdog now probes only events visible to the current user,
  avoiding unnecessary reconnects when unrelated project events advance the
  global epoch while the user's stream is healthy.
- Races between watchdog probes and newly delivered WebSocket frames no longer
  reset a healthy realtime session when a stale cursor-expiry response arrives.
- Electron desktop sharing works again in Jitsi calls through the supported
  Jitsi Electron SDK bridge, with display-capture permission restricted to an
  active secure Jitsi child frame.
- Messenger overlays keep their intended stacking order, and folder, group,
  and pin icons use tighter visual bounds for more consistent sizing.

### Requirements and compatibility

- Base requirements are unchanged from `0.6.1`: Exordos Core `0.2.3` or newer
  and Workspace backend `0.1.42` or newer.
- Workspace backend `0.1.45` or newer remains required when disabled
  topic-summary reasoning is used.
- The local messenger cache remains at schema version 7. Existing cached data
  remains compatible, and no client or server data migration is required.

### Migration notes

- Update `workspace_ui` to `0.6.2`.
- No manual migration is required.

## [0.6.1] — 2026-09-01

### Fixed

- Provider-originated messages authored by the current user now honor the
  server unread state in unread counts, the unread divider, initial positioning,
  and visible read-boundary reporting.
- Visibility observation restarts after initial chat positioning, preventing an
  unread state from returning after a provider refresh when messages arrive
  before realtime initialization completes.

### Requirements and compatibility

- Base requirements are unchanged from `0.6.0`: Exordos Core `0.2.3` or newer
  and Workspace backend `0.1.42` or newer.
- Workspace backend `0.1.45` or newer remains required when disabled
  topic-summary reasoning is used.
- The local messenger cache remains at schema version 7. Existing cached data
  remains compatible, and no client or server data migration is required.

### Migration notes

- Update `workspace_ui` to `0.6.1`.
- No manual migration is required.

## [0.6.0] — 2026-09-01

### Added

- Sidebar search now finds conversations across folders, and the Activity view
  can filter unread items while receiving live mention updates.
- The message composer supports inline image references with removal controls.
- Administrators see topic-summary settings and endpoint controls according to
  their Workspace IAM capabilities.
- Channels can be renamed from the sidebar, and multi-user provider direct
  messages support local channel names.

### Changed

- Appearance settings, connected-account management, topic-summary settings,
  and right-panel interactions have refreshed layouts and controls.
- The desktop client reduces background CPU and power usage by pausing
  nonessential animations and adapting presence, call, and scheduled-send work
  to window activity, battery state, suspend, and resume.
- Messenger action icons have been updated for clearer reply, forward, copy,
  edit, and completion controls.

### Fixed

- Unread mention counts refresh after realtime reconnects and successful read
  actions without allowing stale account work to overwrite current state.
- Manual away status is preserved by presence heartbeats, and realtime resumes
  safely after system wake.
- Desktop notifications no longer announce stale messages, order aggregates by
  processing time instead of message time, or notify for the conversation
  already visible in the focused window.
- Conversation switching keeps the message list mounted, restores known
  positions sooner, avoids replacing visible data with an older cache window,
  and reserves image layout before previews load to prevent scroll jumps.
- Provider-backed chats remain stable while stream names, notification modes,
  read state, and external operation events update concurrently.

### Requirements and compatibility

- Base requirements are unchanged from `0.5.2`: Exordos Core `0.2.3` or newer
  and Workspace backend `0.1.42` or newer.
- Topic-summary controls are capability-gated and stay unavailable when the IAM
  capability response cannot authorize them.
- Workspace backend `0.1.45` or newer remains required when disabled
  topic-summary reasoning is used.
- The local messenger cache remains at schema version 7. Existing cached data
  remains compatible, and no client or server data migration is required.

### Migration notes

- Update `workspace_ui` to `0.6.0` after the compatible Workspace backend is in
  place for the enabled provider, stream, and topic-summary features.
- No manual migration is required.

## [0.5.2] — 2026-08-28

### Fixed

- Topic lists stay visible when topic-summary reasoning is disabled: the UI now
  accepts the public `off` value in API responses, application state, cached
  topic records, and summary settings.

### Requirements and compatibility

- Base requirements are unchanged from `0.5.1`: Exordos Core `0.2.3` or newer
  and Workspace backend `0.1.42` or newer.
- Workspace backend `0.1.45` or newer is required to configure and receive the
  public `off` topic-summary reasoning value.
- The local messenger cache remains at schema version 7. Existing cached topic
  records remain compatible, and no client or server data migration is required.

### Migration notes

- Update `workspace_ui` to `0.5.2` after Workspace backend `0.1.45` or newer
  when disabled topic-summary reasoning is used.
- No manual migration is required.

## [0.5.1] — 2026-08-26

### Changed

- Failed outgoing messages now use clear danger styling and expose only
  actionable retry and remove controls.

### Fixed

- Reading the newest message in an aggregated desktop notification closes the
  aggregate instead of resurfacing an older notification, while reading an
  older entry preserves the current newest notification.
- Packaged web artifacts keep the release semantic version as the application
  version instead of replacing it with a source revision identifier.

### Requirements and compatibility

- Requirements are unchanged from `0.5.0`: Exordos Core `0.2.3` or newer and
  Workspace backend `0.1.42` or newer.
- The local messenger cache remains at schema version 7. No client or server
  data migration is required.

### Migration notes

- Update `workspace_ui` to `0.5.1`.
- No manual migration is required.

## [0.5.0] — 2026-08-25

### Added

- Authorized administrators can configure topic-summary endpoints, project
  access, model settings, and per-topic summary options in Workspace UI.
- Message multi-select supports replying to several selected messages as
  separate reply tabs, alongside forwarding and bulk message actions.
- Shared topic lists and context menus provide consistent navigation,
  notification controls, and summary settings across the messenger.

### Changed

- Blue Cold is now the default theme, and message rows, side panels, buttons,
  image presentation, and composer resizing have been polished.
- Stream and topic notification controls, topic moves, and provider-backed
  realtime projections are handled consistently across active and background
  Workspace accounts.

### Fixed

- Deleting the latest message repairs cached stream, topic, and conversation
  pointers to the nearest surviving message.
- Provider messages older than one hour no longer replay live notifications or
  other realtime UI side effects.
- Selection controls and message context interactions remain stable while
  realtime updates are processed.

### Requirements and compatibility

- Exordos Core `0.2.3` or newer.
- Workspace backend `0.1.42` or newer for topic-summary management and current
  provider topic and notification event semantics.
- The local messenger cache remains at schema version 7. No client or server
  data migration is required.

### Migration notes

- Upgrade Workspace backend to `0.1.42` or newer before updating older
  installations.
- Update `workspace_ui` to `0.5.0`.
- No manual migration is required.

## [0.4.16] — 2026-08-20

### Added

- Message quotes now render safe media thumbnails for quoted image attachments,
  including the composer reply preview and sent-message history.
- Electron text fields expose native editing actions, while message context
  menus can copy links and image content through the desktop clipboard bridge.

### Changed

- Realtime messenger events are persisted for inactive Workspace accounts, so
  switching accounts restores current conversations without waiting for a full
  reload.
- Organization login starts from the server-provided organization when one is
  available and keeps registration links aligned with the selected server.

### Fixed

- Unread badges for background Workspace accounts now update as realtime
  events arrive instead of waiting until the account becomes active.

### Requirements and compatibility

- Requirements are unchanged from `0.4.15`: Exordos Core `0.2.3` or newer and
  Workspace backend `0.1.30` or newer.
- The local messenger cache remains at schema version 7. No client or server
  data migration is required.

### Migration notes

- Update `workspace_ui` to `0.4.16`.
- No manual migration is required.

## [0.4.15] — 2026-08-20

### Changed

- The Workspace UI load balancer now has 1024 MiB of RAM to provide additional
  headroom for nginx and element update operations.

### Requirements and compatibility

- Requirements are unchanged from `0.4.14`: Exordos Core `0.2.3` or newer and
  Workspace backend `0.1.30` or newer.
- The upstream public load-balancer contract is unchanged: terminate TLS,
  preserve the client `Host`, and proxy HTTP to Workspace UI port 80.
- The local messenger cache remains at schema version 7. No client or server
  data migration is required.

### Migration notes

- Update `workspace_ui` to `0.4.15`.
- The update raises the Workspace UI load balancer's requested memory from
  512 MiB to 1024 MiB. No manual data migration is required.

## [0.4.14] — 2026-08-19

### Changed

- Loading older messages keeps the current viewport anchored and suppresses
  duplicate or stale pagination requests, preventing visible scroll jumps while
  message history is extended.
- The expanded message composer uses its available height more consistently and
  keeps editing controls aligned in tall layouts.
- The published Exordos element is host-agnostic: it accepts every non-empty
  hostname and forwards nginx's normalized host to Workspace Core, so users can
  point their own DNS name at the public load balancer without rebuilding the
  manifest or setting per-domain variables.
- The Workspace UI load balancer remains HTTP-only on port 80 and identifies the
  external scheme as HTTPS. The upstream public load balancer owns TLS
  termination and must preserve the client `Host` header.
- Playwright system-dependency installation uses the Yandex Ubuntu mirror,
  including current GitHub runner configurations that use `mirror+file` sources.

### Requirements and compatibility

- Requirements are unchanged from `0.4.13`: Exordos Core `0.2.3` or newer and
  Workspace backend `0.1.30` or newer.
- The public load balancer must terminate TLS, preserve the client `Host`, and
  proxy plain HTTP to port 80 of the load balancer exported by `workspace_ui`.
- The local messenger cache remains at schema version 7. No client or server
  data migration is required.

### Migration notes

- Update `workspace_ui` to `0.4.14`.
- Remove any deployment-specific `public_domain` or `forwarded_host` manifest
  overrides; the published element now derives the public hostname from the
  preserved request host.

## [0.4.13] — 2026-08-17

### Added

- Electron clients now show a top-bar indicator while an application update is
  available, downloading, or ready to install, with direct access to the update
  controls in the About panel.

### Changed

- The compact activity rail uses balanced full-width controls, clearer active
  states, and notification badges that remain aligned across sidebar widths.
- Stream and topic notification controls use dedicated visual indicators for
  default, muted, subscribed, unmuted, and followed states.
- Message actions are presented through the contextual message menu instead of
  a separate hover action strip, reducing visual noise around conversations.

### Requirements and compatibility

- Requirements are unchanged from `0.4.12`: Exordos Core `0.2.3` or newer and
  Workspace backend `0.1.30` or newer.
- The local messenger cache remains at schema version 7. No manual client or
  server data migration is required.

### Migration notes

- Update `workspace_ui` to `0.4.13`.
- No manual migration is required.

## [0.4.12] — 2026-08-14

### Changed

- Desktop update installation now explains that the application will restart,
  marks the install as an intentional quit before invoking Electron's updater,
  and confirms the installed version with a success notification after restart.
- Success notifications use a dedicated visual indicator and remain within the
  viewport on narrow screens.

### Fixed

- Installing a downloaded desktop update no longer triggers the hide-to-tray
  close guard or reopens the application through a concurrent second-instance
  event, allowing the updater to replace the running application reliably.

### Requirements and compatibility

- Requirements are unchanged from `0.4.11`: Exordos Core `0.2.3` or newer and
  Workspace backend `0.1.30` or newer.
- The local messenger cache remains at schema version 7. No manual client or
  server data migration is required.

### Migration notes

- Update `workspace_ui` to `0.4.12`.
- No manual migration is required.

## [0.4.11] — 2026-08-14

### Changed

- The message composer remembers whether its formatting toolbar is expanded and
  uses a more compact, consistently aligned layout with refined manual resizing
  and full-height controls.
- Pinned streams stay ahead of unpinned streams in the sidebar, and expanding a
  stream reveals active topics before completed topics with explicit staged
  controls.
- The About panel now focuses on the application version, update controls, and
  open-source licenses instead of exposing low-level runtime details.
- Release automation publishes Exordos elements only from release tags or an
  explicit manual publish, and allows enough time for the current Linux artifact
  bundle to reach the APT repository.

### Fixed

- Adding a quote while editing a message no longer exits the restored edit and
  reply session.

### Requirements and compatibility

- Requirements are unchanged from `0.4.10`: Exordos Core `0.2.3` or newer and
  Workspace backend `0.1.30` or newer.
- The local messenger cache remains at schema version 7. No manual client or
  server data migration is required.

### Migration notes

- Update `workspace_ui` to `0.4.11`.
- No manual migration is required.

## [0.4.10] — 2026-08-14

### Added

- The Electron application now provides a native Workspace download manager
  with progress tracking, cancellation, retry, file opening, and reveal-in-folder
  actions from the top-bar download center.
- Desktop builds can check GitHub Releases for application updates, download an
  available update, and install it from the application version settings.

### Changed

- Workspace file downloads use an authenticated Electron-managed transfer path
  with validated filenames, bounded redirects, collision-safe destinations, and
  synchronized renderer state.
- Editing a message now restores its existing Workspace attachments as removable
  composer items and preserves only the attachment references that remain when
  the edit is submitted.
- The legacy web force-update page and build-selection controls were removed in
  favor of the desktop updater flow.
- Electron packaging disables electron-builder's implicit CI publication, and
  Linux packaging preserves multi-target argument parsing, so the dedicated
  release job remains the only artifact publisher.
- Linux release collection now accepts the AppImage embedded blockmap instead of
  requiring a sidecar file that electron-builder does not produce.

### Requirements and compatibility

- Requirements are unchanged from `0.4.9`: Exordos Core `0.2.3` or newer and
  Workspace backend `0.1.30` or newer.
- The local messenger cache remains at schema version 7. No manual client or
  server data migration is required.
- Automatic desktop updates are available only in release packages built with
  the GitHub Releases update feed enabled.

### Migration notes

- Update `workspace_ui` to `0.4.10`.
- No manual migration is required.

## [0.4.9] — 2026-08-13

### Fixed

- Desktop notification state now applies topic read boundaries to every earlier
  lightweight message snapshot and handles exact batch-read events, preventing
  already-read messages from producing delayed or repeated Electron alerts.
- Late realtime message snapshots that are already covered by a persisted read
  boundary no longer become notification candidates.

### Requirements and compatibility

- Requirements are unchanged from `0.4.8`: Exordos Core `0.2.3` or newer and
  Workspace backend `0.1.30` or newer.
- The local messenger cache remains at schema version 7. No manual client or
  server data migration is required.

### Migration notes

- Update `workspace_ui` to `0.4.9`.
- No manual migration is required.

## [0.4.8] — 2026-08-12

### Added

- Message links, quotes, and referenced-message actions can navigate to the
  target message, load the required message window, and visibly focus the
  destination without losing the active conversation context.
- Workspace attachments are uploaded before send and expose progress, retry,
  cancellation, and removal controls in the composer.

### Changed

- The message composer has a redesigned layout with resize controls, richer
  formatting actions, improved reply and edit notices, and consistent compact
  attachment cards and file previews.
- Message-window loading, cache reconciliation, and realtime projections keep
  anchored navigation stable when messages are updated, deleted, or arrive
  while a navigation request is in progress.

### Requirements and compatibility

- Requirements are unchanged from `0.4.7`: Exordos Core `0.2.3` or newer and
  Workspace backend `0.1.30` or newer.
- Attachment uploads use the existing Workspace file and message APIs.
- The local messenger cache remains at schema version 7. No manual client or
  server data migration is required.

### Migration notes

- Update `workspace_ui` to `0.4.8`.
- No manual migration is required.

## [0.4.7] — 2026-08-07

### Added

- Mentions now has a realtime unread counter that is bootstrapped from unread
  mention messages and stays synchronized as messages are read, created,
  updated, or deleted.
- Reaction chips show participant avatars when reaction-user data is available,
  and the current user's add/remove action is reflected optimistically while
  the server request completes.
- Messenger settings can order streams and topics either by the latest message
  or with unread conversations first.

### Changed

- Activity message lists show the newest items first and paginate in the
  matching direction, while anchored message navigation and visible-message
  read boundaries keep the viewport and unread state stable as pages and
  realtime events arrive.
- The composer displays readable person names for mentions and converts them
  back to canonical Workspace user references only when sending.
- Sidebar unread ordering, notification controls, message loading, reaction
  handling, and avatar rendering have been aligned with the latest messenger
  state and realtime projections.

### Fixed

- Duplicate IAM project rows for the same UUID no longer produce repeated
  options in the login project selector.
- Debian packages now declare that they conflict with and replace the legacy
  `electron-app` package, so upgrades can transfer ownership of application
  files without a dpkg overwrite error.
- Tall messages are marked read at the correct visible boundary, and activity
  from inactive topics no longer changes the current unread state.

### Requirements and compatibility

- Requirements are unchanged from `0.4.6`: Exordos Core `0.2.3` or newer
  and Workspace backend `0.1.30` or newer.
- Reaction chips continue to show the numeric count when reaction-user details
  are unavailable.
- The local messenger cache remains at schema version 7. No manual client or
  server data migration is required.

### Migration notes

- Update `workspace_ui` to `0.4.7`.
- Existing Debian installations using the legacy `electron-app` package are
  migrated automatically by the new package metadata.

## [0.4.6] — 2026-08-06

### Added

- The topic information panel now shows AI-generated topic context when the
  backend supplies summary metadata, including pending, disabled, and
  new-message states.

### Changed

- macOS release artifacts for Apple Silicon and Intel are now Developer ID
  signed and notarized in a protected tag-only job. Release publication fails
  closed unless signatures, hardened runtime, secure timestamps, stapled
  tickets, Gatekeeper acceptance, signing team, and architectures are verified.

### Fixed

- Per-topic read boundaries are persisted across cached and realtime state, so
  previously read messages no longer reappear as unread after switching clients
  or reloading the application.
- Initial chat positioning waits for restored read state and preserves its
  viewport anchor while older or newer pages and realtime messages arrive,
  preventing stale unread dividers and unexpected scroll jumps.

### Requirements and compatibility

- Requirements are unchanged from `0.4.5`: Exordos Core `0.2.3` or newer and
  Workspace backend `0.1.30` or newer.
- Topic-summary fields remain optional; the context panel shows the available
  empty or disabled state when summary metadata is not provided.
- The local messenger cache upgrades automatically from schema version 6 to 7.
  No manual client or server data migration is required.

### Migration notes

- Update `workspace_ui` to `0.4.6`.
- macOS desktop packages now require the signed and notarized release pipeline;
  no user-side signing configuration is needed.

## [0.4.5] — 2026-08-04

### Changed

- Stream and topic unread badges now prefer active unread messages, fall back to
  a muted-color passive count, and stay hidden when both counters are zero.
- A muted stream with an explicitly active topic remains in the active sidebar
  group with normal title emphasis while retaining its muted-stream indicator.
- Fully muted streams remain in the muted group, and muted topics use passive
  badge styling in both the sidebar and channel information panel.
- Inbox, folder, organization, and workspace-session badges now use active
  unread counts only, so passive traffic does not raise attention indicators.
- Desktop notification decisions now honor explicit topic overrides and the
  effective notification mode inherited from the parent stream.

### Requirements and compatibility

- Requires Exordos Core `0.2.3` or newer.
- Requires Workspace backend `0.1.30` or newer because stream, topic, and folder
  payloads must provide separate active and passive unread counters.
- No persisted-data or client-data migration is required.

### Migration notes

- Update the Workspace backend to `0.1.30` or newer before updating
  `workspace_ui` to `0.4.5`.

No client or server data migration is required.

## [0.4.4] — 2026-08-04

### Added

- Activity now includes a dedicated Mentions view for messages that mention the
  current user.
- Favorites opens a personal self-chat for saved messages and notes.

### Changed

- Workspace message bodies have richer formatting and file-reference rendering,
  with message metadata kept next to the trailing content.
- The messenger sidebar highlights personal mentions, exposes notification modes,
  and groups muted conversations after active conversations.
- Settings, external-account controls, message actions, icons, date dividers, and
  chat-list states have been refined for more consistent navigation.

### Fixed

- Authoritative topic data and completed network bootstraps can no longer be
  replaced by stale cached names or delayed IndexedDB hydration.
- Reply composition preserves the existing draft and scroll position, then clears
  the reply context after the message is sent.

### Requirements and compatibility

- Requirements are unchanged from `0.4.3`: Exordos Core `0.2.3` or newer and
  Workspace backend `0.1.18` or newer.
- No Workspace API, persisted-data format, or client data migration changes are
  introduced by this release.

### Migration notes

- Update `workspace_ui` to `0.4.4`.

No client or server data migration is required.

## [0.4.3] — 2026-07-31

### Fixed

- The Workspace UI load balancer now owns an HTTP-only default site, so its
  internal nodes no longer expose a fallback TLS listener without a configured
  certificate. The site-specific public TLS layer continues to forward traffic
  to the Workspace load balancer on port 80.
- Message-route links render their anchor before surrounding context finishes
  loading, preventing valid deep links from appearing unavailable temporarily.
- URL-shaped URNs in message content are rendered as links.

### Requirements and compatibility

- Requirements are unchanged from `0.4.2`: Exordos Core `0.2.3` or newer and
  Workspace backend `0.1.18` or newer.
- No Workspace API, persisted-data format, or client data migration changes are
  introduced by this release.

### Migration notes

- Update `workspace_ui` to `0.4.3`.

No client or server data migration is required.

## [0.4.2] — 2026-07-29

### Fixed

- Stable `.deb` packages are now published from the internal self-hosted runner, so apt repository updates no longer depend on exposing the repository host to GitHub-hosted runners.
- Apt publication clears persistent runner workspaces before downloading artifacts and uploads only the `.deb` files selected for the current release, preventing stale packages or unrelated files from entering the release batch.
- Temporary SSH material used by apt publication is stored in the runner's per-job temporary directory and removed after the job.

### Requirements and compatibility

- Requirements are unchanged from `0.4.1`: Exordos Core `0.2.3` or newer and Workspace backend `0.1.18` or newer.
- No application, Workspace API, persisted-data, server, or client runtime changes are introduced by this release.

### Migration notes

- Update `workspace_ui` to `0.4.2`.

No client or server data migration is required.

## [0.4.1] — 2026-07-29

### Added

- Debian and Ubuntu packages are published to the shared Exordos apt repository on every release, so the desktop application updates through `apt upgrade`. Setup instructions are in `docs/apt-repository.md`.

### Requirements and compatibility

- Requirements are unchanged from `0.4.0`: Exordos Core `0.2.3` or newer and Workspace backend `0.1.18` or newer.
- No application code changes: this release only adds package publication.

### Migration notes

- Update `workspace_ui` to `0.4.1`.

No client or server data migration is required.

## [0.4.0] — 2026-07-29

### Added

- External-account synchronization settings can switch a Zulip account between
  manual chat selection and automatic connection of current and new chats
  within the administrator-defined limit. Selection mode and history depth are
  saved together with conflict handling (#255).
- Workspace-native message references render as quote cards, resolve the source
  message from the active store, durable cache, or server, and show a safe
  unavailable state when the source can no longer be loaded (#255).
- The user profile panel now exposes richer profile details and actions. The
  current user can edit supported fields and change or remove the avatar from
  the same save flow (#255).
- Channel and direct-message chats have dedicated headers. Channel headers show
  topic and member presence details, while direct-message headers show the
  partner avatar, presence, typing or custom status, profile action, and call
  action when available (#255).

### Changed

- The desktop application identifies itself as Exordos Workspace instead of
  Electron: window class, taskbar entry, Linux desktop entry, package name, and
  application-data directory now use `exordos-workspace`. Existing packaged
  profiles named `Exordos Workspace` or `electron-app` are carried over on
  first start, so accounts and sessions survive the rename. The shared
  unpackaged `Electron` profile is deliberately left untouched.
- The menu bar is hidden on Windows and Linux, where it only repeated the tray menu and the window controls. Keyboard shortcuts (copy/paste, reload, developer tools, zoom, full screen, quit) are unchanged, and the macOS menu bar is untouched.
- External-account onboarding and synchronization controls use clearer manual
  and automatic-mode descriptions, save-state feedback, and selection
  safeguards while settings are being changed (#255).
- Profile, sidebar, message metadata, quote, reply, and forward layouts were
  refined with updated icons and more consistent selected-state highlighting
  (#255).

### Fixed

- Draft deletion is persisted before the remote request, consumed drafts cannot
  be restored into the composer, and failed remote deletions remain visible
  with an explicit retry action instead of reviving sent text (#255).
- Avatar changes are included in the profile save transaction and remain
  visible after the profile is refreshed (#255).
- Reply and edit restoration preserve Workspace-native quote references instead
  of degrading them to stale rendered text (#255).

### Requirements and compatibility

- Requirements are unchanged from `0.3.0`: Exordos Core `0.2.3` or newer and
  Workspace backend `0.1.18` or newer.
- Zulip external-account synchronization requires `workspace_zulip_bridge`
  `0.0.11` or newer.
- No Workspace API, server-side persisted-data format, or server migration
  changes are introduced by this release.

### Migration notes

- Update `workspace_ui` to `0.4.0`.
- On the first packaged desktop start, an existing application-specific profile
  is moved to the `exordos-workspace` profile automatically. No manual account
  or session migration is required.

No browser, PWA, or server data migration is required.

## [0.3.0] — 2026-07-28

### Added

- External-chat setup can select or clear all available chats visible through the current search, including an indeterminate state for partial selections (#251)

### Changed

- Activity, Feed, and Inbox now use the full available content width (#251)
- External synchronization actions use shorter, clearer labels (#251)

### Fixed

- Clearing local application data preserves Workspace authentication sessions and the selected account (#251)
- Sent draft deletion retries stale-ETag conflicts when the server content still matches, preventing already-sent text from returning as a conflicted draft after navigation (#250)

### Requirements and compatibility

- Requirements are unchanged from `0.2.4`: Exordos Core `0.2.3` or newer and Workspace backend `0.1.18` or newer.
- Zulip external-account synchronization requires `workspace_zulip_bridge` `0.0.11` or newer.
- No API, persisted-data format, or server migration changes are introduced by this release.

### Migration notes

- Update `workspace_ui` to `0.3.0`.

No client or server data migration is required.

## [0.2.4] — 2026-07-27

### Fixed

- Draft deletion tombstones are persisted before the server delete begins, closing the reload window that could restore already-sent text (#245)

### Requirements and compatibility

- Requirements are unchanged from `0.2.3`: Exordos Core `0.2.3` or newer and Workspace backend `0.1.18` or newer.
- No API, persisted-data format, or migration changes are introduced by this patch release.

### Migration notes

- Update `workspace_ui` to `0.2.4`.

No client or server data migration is required.

## [0.2.3] — 2026-07-27

### Fixed

- Persisted deletion tombstones are excluded from composer restoration after reload (#243)

### Requirements and compatibility

- Requirements are unchanged from `0.2.2`: Exordos Core `0.2.3` or newer and Workspace backend `0.1.18` or newer.
- No API, persisted-data, or migration changes are introduced by this patch release.

### Migration notes

- Update `workspace_ui` to `0.2.3`.

No client or server data migration is required.

## [0.2.2] — 2026-07-27

### Added

- Zulip external-account onboarding, lifecycle management, chat selection, provider administration, realtime projection, and cached integration state (#240)
- Protected video previews in messenger conversations (#234)

### Changed

- Messenger, profile, settings, and responsive UI refinements (#231)
- Exordos element publication now uses the organization-level push configuration (#235)

### Fixed

- Redundant server draft updates are no longer emitted (#232)
- Message sort parameters are preserved across messenger requests (#233)
- Incomplete search actions remain hidden and external-account credential labels are restored (#234)
- Unread indicators stay synchronized and deferred auto-read resumes after window focus returns (#239)

### Requirements and compatibility

- Requires Exordos Core `0.2.3` or newer.
- Requires Workspace backend `0.1.18` or newer.
- Zulip external-account synchronization requires `workspace_zulip_bridge` `0.0.11` or newer.

### Migration notes

1. Update Workspace backend to `0.1.18`.
2. Update `workspace_zulip_bridge` to `0.0.11`.
3. Update `workspace_ui` to `0.2.2`.

No client or server data migration is required.

## [0.2.1] — 2026-07-22

### Added

- Independent `workspace_ui` Exordos element with its own public load balancer and versioned `workspace-ui.tar.zst` web artifact (#225)

### Changed

- Public `/api/` traffic now passes through the UI-owned load balancer to the separately deployed Workspace backend (#225)
- Workspace UI and backend can now be released and deployed independently (#225)

### Fixed

- Cold-start login routing no longer races before the authenticated server context is ready (#224)

### Migration notes

- Deploy Workspace backend `0.1.5` or newer before installing or updating `workspace_ui` `0.2.1`.
- Deploy the `workspace_ui` element separately; the backend image no longer owns the web UI artifact or public load balancer.

## [0.2.0] — 2026-07-21

### Added

- Workspace-native messenger flows for project-scoped realtime, chat lists, messages, inbox, starred messages, notifications, forwarding, media, and stream membership (#211)
- IAM project selection and one-time-password login (#217)
- Server-synchronized message drafts with a dedicated drafts view (#217)

### Changed

- Web and desktop sessions now use Workspace API authentication and messaging contracts instead of legacy Zulip credentials (#211)
- Messenger state, cache reconciliation, background projection, and desktop notifications now operate on Workspace-native data (#211)

### Fixed

- Stale realtime cursor recovery and runaway epoch watchdog requests (#217)
- Workspace realtime delivery recovery when a WebSocket errors without closing (#221)
- Multi-tab watchdog recovery when another tab advances the shared durable cursor (#222)

### Migration notes

- The client now requires Workspace API and IAM project access; the legacy Zulip credential path is no longer supported.
- Existing sessions may require project selection and authentication after upgrading.

## [0.1.13] — 2026-06-26

### Added

- Resizable chat list in the sidebar (#197)

### Changed

- Sidebar chat card layout and shared action slot (#197)

### Fixed

- Aborted requests no longer logged as errors (#197)
- Zulip emoji catalog resolution for picker reactions (#197)
- Message bubble visualization and reaction emoji sizing (#197)
- Org-scoped async sidebar writes guard (#197)

## [0.1.12] — 2026-06-23

### Added

- Zulip stream references and unknown stream route resolution (#192)
- Top overlay host for system banners (#192)

### Fixed

- Current user cache bootstrap and org-safe register flow (#192)
- Personal/channel folders and system folder unread badges sync (#192)
- Attachment download URL normalization and long link wrapping in messages (#192)

## [0.1.11] — 2026-06-18

### Added

- Edit last message shortcut with message edit policy support (#151)

### Fixed

- Unread count synchronization across inbox, sidebar, and inactive instances (#178)
- Chat read-state, media viewer, and composer UI polish (#178)

## [0.1.10] — 2026-06-16

### Added

- User status emoji metadata support (`emojiCode`, `reactionType`) (#140)

### Fixed

- Org switch race condition (#147)
- Protected media URL trust and sanitization (#146)
- Sentry replay text masking to prevent credential exposure (#124)
- Workspace sibling origin derivation hardening (#123)

## [0.1.3] — 2026-06-03

### Changed

- Default HTTP path layout when `VITE_WORKSPACE_API_PATH` (and related path env vars) are unset is now **Workspace gateway** (`/workspace/v1` for workspace API path). Vanilla Zulip: set `VITE_WORKSPACE_API_PATH=/api/v1` (see `docs/adr/008-workspace-http-path-defaults.md).
- Dependency and CI updates; greenfield client legacy cleanup

### Fixed

- Read/mark-as-read message handling and chat scroll-to-bottom behavior
- Folder chat type preservation in sidebar (#98)

## [0.1.2] — 2026-06-02

### Fixed

- Keep chat scroll position (#97)
- Embed CSRF handling (#96)

### Added

- macOS CI builds

## [0.1.1] — 2026-06-01

### Bug Fixes

- restore tail autoscroll at bottom (#92)

### Other

- Fix/release fixes (#93)
