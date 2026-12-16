# AGENTS.md — Workspace UI

## Start here

Workspace API is the source of truth for the messenger. Read [Project Facts](docs/PROJECT_FACTS.md) for current entrypoints, backend contracts, and verification commands. Use source files and tests to verify details; archived plans and old ADR snapshots are not current implementation instructions.

- [Module map](docs/PROJECT_FACTS.md#runtime-map) and [scenario traces](docs/plans/agent-workflow/scenarios.md): find the owner, caller and focused test before changing a workflow.
- [Architecture](docs/fsd-architecture.md): ownership and imports.
- [Async safety](docs/ORG_SCOPED_ASYNC_SAFETY.md): runtime ownership and stale writes.
- [Integration guide](docs/INTEGRATION_GUIDE.md): workflow for feature changes.
- [Component catalog](docs/COMPONENT_CATALOG.md): UI selection guide, concrete imports and Storybook examples.
- [Documentation index](docs/README.md): topic-specific references.

## Scope and working tree

- For requests to review code, tests, a feature, or a technical decision, use the [Workspace review skill](.agents/skills/workspace-review/SKILL.md).
- Analysis and review requests are read-only unless the user also authorizes edits. Report findings before proposing implementation.
- Preserve unrelated changes. Inspect `git status --short` before edits and before the final report. Stage only intended paths; commit or push only when requested.
- When deleting or replacing a module, find its tests, including non-adjacent callers. Move useful behavior checks to the surviving implementation and remove obsolete tests with the old code. Review [unused files and deletion warnings](docs/PROJECT_FACTS.md#unused-files-and-deleted-modules). A test import alone does not establish application usage.
- Extend existing flows before adding stores, helpers, or files. Create only the FSD segments the task needs.
- Preserve the visible UI unless the task asks for a design change. Follow the user's latest visual requirements and report unperformed visual checks.
- Whenever a task depends on the current Workspace design or calls for a mockup change, use the [Workspace Figma Bridge skill](.agents/skills/workspace-figma-bridge/SKILL.md) to consult the live file through Figma Bridge MCP. Apply this rule as soon as the need arises, even if the user did not mention Figma.
- When creating, editing, reviewing, or implementing a Workspace Figma mockup, use the [Workspace Figma design skill](.agents/skills/workspace-figma-design/SKILL.md) to select a finished reference screen and reuse its UI-kit patterns.

## Domain and architecture

- For module design and agreed incremental refactoring, use the [Workspace module design skill](.agents/skills/workspace-module-design/SKILL.md). It links the refactoring principles and relevant scenarios. Keep business state and workflow coordination in explicit owning modules; views receive data and callbacks, with local interaction state in UI. Apply agreed boundaries within the task scope and current import policy; record open proposals as such.
- Use Workspace UUIDs and the existing DTO-to-domain adapters. Do not add hidden Zulip fallbacks, numeric ID conversions, or fabricated domain data.
- Check the backend contract before declaring a capability unsupported. If it is unsupported, expose that state explicitly.
- `applications/messenger/model` owns the catalog, messages, outgoing delivery, drafts, and chat cryptography. [Workspace auth](packages/web/src/entities/workspace-auth/) owns the active session. [Platform sessions](packages/web/src/platform/sessions/) defines request identity and validity checks.
- Inside Messenger, dependencies flow `pages -> features -> model`. Mail and Calendar also group their pages, features, models and runtime under `applications/`. The legacy tree follows `app -> pages -> widgets -> features -> entities -> shared`. Keep routes thin and compose workflows in their owning layer.
- Before defining or changing module boundaries, imports or re-exports, read the [module policy](docs/fsd-architecture.md#files-and-imports). Use established public entries outside a module and direct concrete imports inside. Optional cohesive-module indexes use explicit exports; broad category barrels are prohibited.
- Restore durable cache first where appropriate, refresh from the server, and update store and cache consistently. Scope data by runtime owner and reject stale async writes. Explain stricter loading when stale data would be unsafe.

## Code requirements

- TypeScript strict: no `any`, use type-only imports, handle missing indexed values.
- Zustand: narrow selectors and stable derived results; keep DTO adaptation outside UI rendering.
- UI text uses `~/i18n/i18n`; add keys to both locales. Use existing components, semantic theme tokens, and branding helpers.
- Before adding or replacing UI, check the component catalog, adjacent stories, source and current callers. Reuse the existing primitive or feature flow when its responsibility fits; extend its contract before creating a parallel implementation. Similar appearance alone does not justify a shared abstraction, and domain UI stays in its FSD owner.
- For new shared UI or changes to its public behavior/appearance, add or update adjacent stories for the affected states. Use the real application themes, localized labels and synthetic fixtures; stories demonstrate UI contracts, not backend capability or live integration.
- Render untrusted content through the existing sanitize/render path. Preserve keyboard access, focus handling, and accessible names.
- Use project logging helpers; never log credentials, tokens, PII, or message bodies.
- Code comments use simple English and explain non-obvious reasons.

## Verification

Use the command table in [Project Facts](docs/PROJECT_FACTS.md#verification). Run focused existing tests for relevant changed behavior, typecheck for type/API/store changes, and broader checks when scope warrants them. Add or update tests only for meaningful behavior, contracts, invariants, or plausible regressions; do not add one for every small edit. See the [Integration Guide](docs/INTEGRATION_GUIDE.md#5-verify-the-changed-behavior) for test sizing guidance. Documentation-only work needs link/consistency checks, not the app test suite. Report actual commands and any gaps; do not claim manual or platform QA from unit tests.
