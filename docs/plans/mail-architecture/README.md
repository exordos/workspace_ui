# Архитектура почты Workspace

## Порядок писем в папке

Для списка и локального индекса папки используем порядок Mail API `created_at DESC, uuid ASC`. Более новые записи идут первыми. При одинаковом `created_at` сравниваем канонические Workspace UUID по возрастанию. Этот порядок определяет положение письма и при восстановлении списка из кэша, и при добавлении результатов догрузки. [Контроллер Mail API](https://github.com/exordos/workspace_backend/blob/c2a7b164ce9ff4586c9139f4e91507cc66889111/workspace/mail_api/api/controllers.py#L83) · [Индекс писем по папкам](https://github.com/exordos/workspace_backend/blob/c2a7b164ce9ff4586c9139f4e91507cc66889111/migrations/0309-Add-canonical-Mail-API-resources-09e2dd.py#L136)

`created_at` — время создания записи в Workspace. API отдаёт его в UTC с точностью до микросекунд. В кэше сохраняем строку целиком и сравниваем её лексикографически. Например, `2026-11-30T12:00:00.123452Z` идёт раньше `2026-11-30T12:00:00.123451Z` при сортировке по убыванию. JavaScript `Date` сохраняет миллисекунды, поэтому используем его для форматирования даты. [Схема ответа Mail API](https://github.com/exordos/workspace_backend/blob/c2a7b164ce9ff4586c9139f4e91507cc66889111/docs/public_workspace_api.yaml#L1045)

Для догрузки используем `X-Pagination-Marker`, полученный от сервера для той же выборки. Сортировка определяет порядок известных писем. Границы загруженного списка показывают, какие участки папки подтверждены ответами API. [Контракт пагинации](https://github.com/exordos/workspace_backend/blob/c2a7b164ce9ff4586c9139f4e91507cc66889111/docs/public_workspace_api.yaml#L7929)
