# Documentation index

Start with [AGENTS.md](../AGENTS.md) and [Project Facts](PROJECT_FACTS.md). Read topic-specific documents as needed; do not load the entire documentation set for every task.

## Active development guidance

| Document                                          | Purpose                                                  |
| ------------------------------------------------- | -------------------------------------------------------- |
| [Project Facts](PROJECT_FACTS.md)                 | Entrypoints, backend contracts and verification commands |
| [Architecture](fsd-architecture.md)               | FSD ownership and imports                                |
| [Async safety](ORG_SCOPED_ASYNC_SAFETY.md)        | Runtime owner/generation and stale writes                |
| [Integration guide](INTEGRATION_GUIDE.md)         | Adding or changing behavior                              |
| [Store map](STORES_REFERENCE.md)                  | Domain state ownership                                   |
| [localStore](plans/local-store.md)                | Account and global UI state, defaults and migration      |
| [Component catalog](COMPONENT_CATALOG.md)         | UI selection, concrete imports, Storybook and ownership  |
| [API map](API_CLIENT_REFERENCE.md)                | Workspace transport and API entrypoints                  |
| [Security architecture](SECURITY_ARCHITECTURE.md) | Implemented boundaries and their limits                  |
| [Use cases](USE_CASES.md)                         | Product paths and explicit implementation limits         |
| [Messenger cache](WORKSPACE_MESSENGER_CACHE.md)   | Cache ownership, source map and invariants               |
| [Presence and status](PRESENCE_AND_STATUS.md)     | Manual status versus measured activity                   |
| [Power budget](POWER_BUDGET.md)                   | Background activity policy and measurement method        |

[Карта сценариев](plans/agent-workflow/scenarios.md) ведёт к текущему коду и тестам. [План развития инструкций и проверок](plans/agent-workflow/README.md) описывает следующие этапы.

## Messenger features

- [Шифрованные чаты](E2EE.md): реализованные сценарии, криптографический формат, хранение ключей и ограничения.

## Operations

- [Contributing](../CONTRIBUTING.md): setup, review and release workflow.
- [macOS signing](MACOS_SIGNING.md): signing/notarization pipeline.
- [apt repository](apt-repository.md): package publication.
- [Exordos element](exordos-element.md): web artifact and deployment contract.

Operational guides describe repository configuration. External account permissions, deployed infrastructure and historical benchmark numbers require live verification for operational decisions.

## Agent entrypoints

- [GitHub project skill](../.agents/skills/workspace-github-project/SKILL.md) handles the task board.
- Cursor rules under `.cursor/rules/` are topic-specific pointers and constraints; [AGENTS.md](../AGENTS.md) is the shared core.

## History and proposals

[Заметки об архитектуре мессенджера](plans/messenger-architecture/README.md) связывают сценарии, границы модулей и примеры вызовов.

[Архитектура почты](plans/mail-architecture/README.md) фиксирует владельцев данных, кэш, прогрев и догрузку. [Требования к почте](plans/mail-architecture/requirements.md) описывают сценарии и приёмку. [Промпт агента](plans/mail-architecture/planning-prompt.md) задаёт порядок исследования и формат плана.

[План календаря](plans/calendar-architecture/README.md) связывает готовую вёрстку, API, границы модулей и этапы реализации.

[Локальная проверка опросов](plans/message-polls-local-test-cases.md) содержит тест-кейсы и проверяемые ревизии. [Результаты по 106 кейсам](plans/message-polls-local-test-results.md) и [список проблем](plans/message-polls-local-test-issues.md) фиксируют фактическую проверку. [Ретест PR №322](plans/message-polls-pr322-retest.md) фиксирует проверку встроенных превью.

[Открытые вопросы Workspace UI](OPEN_QUESTIONS.md) — продуктовые и технические вопросы для отдельного обсуждения.

[План опросов в сообщениях](plans/message-polls.md) описывает возможности первой итерации, отложенные сценарии и проект контрактов API и хранения голосов. Это предложение для согласования, а не описание уже доступной функции. [План реализации бэкенда](plans/message-polls-backend.md) выделяет API, DM/DTO, миграции, транзакции и проверки перед передачей серверному разработчику.

[ADRs](adr/) preserve decisions and historical context. Their original versions, inventories and audit numbers are dated snapshots. Current source and active guidance supersede obsolete implementation details; revisiting a decision should be explicit.

[Archived cache plan](archive/WORKSPACE_MESSENGER_CACHE_PLAN.md) preserves the original implementation proposal, not a task queue to execute again. Draft documents describe proposals and open decisions; they do not authorize implementation or establish backend support.

## Maintenance

- Link real source files rather than duplicating signatures, counters or version tables.
- Update the owning reference when behavior or ownership changes.
- Keep historical plans outside the active instruction path and identify their replacements.
- Run `npm run docs:check` for local Markdown links and `~/` import targets in active guides, rules and skills. The checker does not verify URL reachability, anchors, symbols exported by a file, or runtime behavior.
- Verify external/backend contracts separately; a source map is not an API compatibility guarantee.
