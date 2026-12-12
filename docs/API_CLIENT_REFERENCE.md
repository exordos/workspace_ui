# Workspace API client map

Workspace Messenger uses the Workspace/IAM contracts. Canonical backend contract locations and checkout fallbacks are maintained in [PROJECT_FACTS.md](PROJECT_FACTS.md). This document maps frontend responsibilities; it does not replace the backend endpoint specification.

## Clients and authentication

| Responsibility                                                                  | Source                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| IAM login and token operations                                                  | [workspace-iam-auth.ts](../packages/web/src/shared/api/workspace-iam-auth.ts)                                                                                                                          |
| IAM project discovery and capability introspection                              | [workspace-iam-projects.api.ts](../packages/web/src/shared/api/workspace-iam-projects.api.ts), [workspace-iam-introspection.api.ts](../packages/web/src/shared/api/workspace-iam-introspection.api.ts) |
| Workspace users, current user, services, presence, avatars and workspace events | [workspace-client.ts](../packages/web/src/shared/api/workspace-client.ts)                                                                                                                              |
| Mail accounts and folders                                                       | [Mail catalog](../packages/web/src/shared/api/mail-catalog.api.ts)                                                                                                                                     |
| Mail drafts and sending                                                         | [Drafts and sendDraft](../packages/web/src/shared/api/mail-drafts.api.ts)                                                                                                                              |
| Mail lists, search, outgoing status and message actions                         | [Messages](../packages/web/src/shared/api/mail-messages.api.ts)                                                                                                                                        |
| Calendar account connections                                                    | [CalDAV accounts](../packages/web/src/shared/api/calendar-caldav.api.ts)                                                                                                                               |
| Calendars, event ranges and event mutations                                     | [Calendar resources](../packages/web/src/shared/api/calendar-resources.api.ts)                                                                                                                         |
| Messenger entry points                                                          | [messenger-client.ts](../packages/web/src/shared/api/messenger-client.ts)                                                                                                                              |
| Transport, options, pagination parsing and API errors                           | [messenger-transport.internal.ts](../packages/web/src/shared/api/messenger-transport.internal.ts)                                                                                                      |
| REST and WebSocket bearer construction                                          | [messenger-auth.ts](../packages/web/src/shared/api/messenger-auth.ts)                                                                                                                                  |
| Runtime token/session orchestration                                             | [workspace-auth.lib.ts](../packages/web/src/entities/workspace-auth/workspace-auth.lib.ts)                                                                                                             |

The transport defaults are `/api/workspace/v1` for Workspace and `/api/workspace/v1/messenger` for Messenger. Existing runtime helpers supply the appropriate base URL, project and access-token provider. REST authenticates with `Authorization: Bearer …`; public calls omit bearer authentication. Browser WebSocket authentication uses the `bearer.…` subprotocol, not a token in the URL. Do not duplicate token refresh in a component or copy Basic Auth from legacy code.

## Domain endpoints

| Domain                                   | Concrete module                                                                                                                                                                                            |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Streams and memberships                  | [messenger-streams.api.ts](../packages/web/src/shared/api/messenger-streams.api.ts)                                                                                                                        |
| Topics                                   | [messenger-topics.api.ts](../packages/web/src/shared/api/messenger-topics.api.ts)                                                                                                                          |
| Messages and message operations          | [messenger-messages.api.ts](../packages/web/src/shared/api/messenger-messages.api.ts)                                                                                                                      |
| Folders                                  | [messenger-folders.api.ts](../packages/web/src/shared/api/messenger-folders.api.ts)                                                                                                                        |
| Drafts                                   | [messenger-drafts.api.ts](../packages/web/src/shared/api/messenger-drafts.api.ts)                                                                                                                          |
| Files and multipart upload               | [messenger-files.api.ts](../packages/web/src/shared/api/messenger-files.api.ts), [messenger-upload.internal.ts](../packages/web/src/shared/api/messenger-upload.internal.ts)                               |
| Realtime epoch, events and subscriptions | [messenger-realtime.api.ts](../packages/web/src/shared/api/messenger-realtime.api.ts)                                                                                                                      |
| External accounts and chats              | [messenger-external-accounts.api.ts](../packages/web/src/shared/api/messenger-external-accounts.api.ts), [messenger-external-chats.api.ts](../packages/web/src/shared/api/messenger-external-chats.api.ts) |
| External provider administration         | [messenger-external-provider-admin.api.ts](../packages/web/src/shared/api/messenger-external-provider-admin.api.ts)                                                                                        |
| Topic summary management                 | [messenger-topic-summary-management.api.ts](../packages/web/src/shared/api/messenger-topic-summary-management.api.ts)                                                                                      |

DTO definitions and runtime guards live in [messenger.types.ts](../packages/web/src/shared/api/messenger.types.ts) and specialized adjacent `*.types.ts` modules. Do not duplicate those interfaces here. Convert DTOs through the existing [catalog adapters](../packages/web/src/applications/messenger/model/chats/messenger-catalog-adapters.lib.ts) and [message adapter](../packages/web/src/applications/messenger/model/messages/messenger-message-adapter.lib.ts) before writing stores.

Poll message snapshots may include `poll_state.questions[].option_voter_previews`, keyed by answer UUID. The client saves these previews with the existing message snapshot and uses up to five UUIDs in the bubble. The voter dialog opens with the embedded list. When its length matches the answer count, the list is complete. Otherwise `getPollVoters` continues from the last embedded UUID using the exclusive `pageMarker`, then follows the server's pagination headers. Older snapshots without previews still use the UUID-ordered voter endpoint. Anonymous polls, hidden results, and read-only message previews do not request voter identities.

Zulip provenance can contain only `{"kind":"zulip"}`. Provider identifiers such as `source.stream_id` are optional metadata; stream identity and navigation use Workspace UUIDs. The same source validation applies to REST snapshots and realtime events.

External-account registry snapshots identify the provider at the top level and may omit legacy lifecycle settings (`kind`, `selection_mode`, `history_depth`, `default_project_id`). Parse registry settings separately from the lifecycle contract, preserve missing values in domain/cache profiles, and keep credentials out of both. Credential editing reads the latest settings before replacement so unknown provider options and an omitted API key survive. The v5 contract was checked against backend revision `83352b47cba8d086c0e4493b3b38a8b327e7edb0` (PR #194).

## Calling rules

- Use the concrete domain API module and its typed options. `workspace-client.ts` is not a generic `request()` interface, and `shared/api/client.ts` is not the entry point for new Workspace requests.
- Preserve UUID identifiers, backend pagination markers and event generation/version pairs. Do not pass UUIDs into legacy integer-only guards or infer pagination completion from an arbitrary page size.
- Capture async runtime ownership before a request; cancellation alone does not prevent every stale store/cache write. Follow [async safety](ORG_SCOPED_ASYNC_SAFETY.md).
- Keep transport errors and server authorization failures visible to the owning feature. Do not turn failures into fabricated successful domain data or automatically retry a mutation without checking its contract.
- Confirm endpoint availability in the backend contract before implementing it. A UI capability marked `unsupported` describes the current frontend path; it is not proof that every backend deployment lacks the endpoint.
- Extend the existing transport and domain modules rather than introducing a parallel fetch/token/error layer. Follow the [module boundary policy](fsd-architecture.md#files-and-imports) for imports.

For integration steps and appropriately scoped checks, see [INTEGRATION_GUIDE.md](INTEGRATION_GUIDE.md).
