# Workspace sticker catalog

The Messenger sticker picker uses the Workspace catalog. Its domain state lives in
[`model/stickers`](../../packages/web/src/applications/messenger/model/stickers/),
the picker and management dialog in
[`features`](../../packages/web/src/applications/messenger/features/), and REST calls in
[`messenger-stickers.api.ts`](../../packages/web/src/shared/api/messenger-stickers.api.ts).

## Backend dependency

The contract was developed against `workspace_backend` branch
`feature/stickers-zulip-v5`, including commit `2b226dcc` (hard deletion), and tracked
in [backend PR #332](https://github.com/exordos/workspace_backend/pull/332). The local
backend `origin/master` at `338465c` did not contain that commit when checked on
2026-11-27. The PR's current merge status and the deployed environment have not been
verified. Catalog functionality requires a backend deployment with the compatible
contract, migration, media storage and permissions; UI tests alone do not establish
that these are available.

## Behavior

- The composer opens emoji and stickers in a shared panel capped at 520 × 540 px.
  The last selected tab is saved for the browser origin and reused across chats and
  organizations.
- The sticker tab loads authenticated catalog pages and shows both sticker and GIF
  categories in one list with search and a favorites filter. Catalog requests and
  client state are scoped to the active Workspace runtime. The server stores
  favorites for the authenticated user.
- The picker keeps the first page and cursor for the full list and the favorites list
  when the search is empty. Reopening the picker or switching chats in the same
  runtime reuses that page immediately and refreshes it in the background.
- Selecting a sticker sends `![sticker](urn:sticker:<uuid>)` as a separate message,
  preserving the existing composer draft. The outgoing bubble reuses a loaded preview
  from the picker while checking the reference with the catalog. History resolves UUID
  references through the catalog; missing stickers are displayed as unavailable.
- Media is downloaded through the authenticated transport and loaded on demand.
  The picker and chat history share a runtime cache keyed by sticker UUID. It holds
  up to 64 cards and 32 MiB of previews in memory. A chat can display cached media
  while checking the card in the background. The picker revalidates cached media,
  and confirmed missing or inaccessible stickers lose their cached entry.
  An already displayed image can remain visible until its next check, and a
  download already in flight can repopulate the entry before then.
  Object URLs are released when no longer needed, and failed message media can be retried.
- Users with `workspace.sticker_catalog.manage` can import ZIP archives, edit metadata,
  and confirm deletion. Import has a 40 MiB client limit. Deletion is a hard delete;
  existing message references remain and become unavailable. The dialog protects
  unsaved edits and prevents dismissal while a mutation is pending.
- Runtime ownership checks and request cancellation prevent stale responses from
  another account or project from updating the current view.

## Verification and deployment considerations

The automated tests use simulated responses; they do not verify a real deployment,
IAM permissions, media storage, or browser CORS configuration. In a live environment,
verify the catalog, favorites, media, import, edit and delete flows with appropriate
accounts. For cross-origin deployments, pagination headers must be accessible to the
browser, and the gateway must allow the authenticated methods and headers in use.

Focused tests can be run from the repository root:

```sh
npm run test --workspace=web -- src/applications/messenger/model/stickers src/applications/messenger/features/sticker-picker src/applications/messenger/features/sticker-media src/applications/messenger/features/manage-stickers src/applications/messenger/features/sticker-message src/shared/api/messenger-stickers.api.test.ts
npm run typecheck
```
