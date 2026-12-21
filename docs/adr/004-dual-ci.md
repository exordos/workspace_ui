# ADR-004: Run CI on GitHub Actions

**Original decision** March 2026
**Revised** December 2026

## Context

The original setup mirrored the same npm checks across two CI systems. The team
now uses GitHub for pull requests, builds and releases. Maintaining a second
pipeline and a separate deployment script adds another path to keep in sync.

## Decision

Use [GitHub Actions](../../.github/workflows/ci.yml) for verification and
desktop packaging. Keep reusable commands in npm scripts so developers can
run the checks locally. The [element workflow](../../.github/workflows/exordos-element.yml)
builds the web artifact separately.

## Consequences

The repository no longer provides the legacy artifact downloader. Existing
installations that ran a separate copy need to retire that job independently.
See [Project Facts](../PROJECT_FACTS.md#verification) for the current checks.
