---
name: workspace-review
description: Review Workspace UI code, diffs, PRs, features, and proposed technical decisions for correctness, architecture, UI and business logic reuse, duplication, and unnecessary complexity. Also review test suites for redundant or oversized coverage. Use for Workspace UI code review, technical decision review, or a request to check for test bloat.
---

# Workspace UI review

Review in read-only mode. Fixes require a separate request or explicit authorization in the current request.

## Establish the review scope

- Use the requested files, commits, PR, feature, or proposal. For a bare review request, start with the local staged and unstaged diff and related untracked files. If the target is still unclear, ask one focused question.
- For a PR, record the base and head SHAs used for the diff. Read the source and callers at that head and run checks from a clean checkout at the same SHA. Include the reviewed head SHA in the report and state any limits if the revision or checks are unavailable.
- Identify the intended user behavior, the feature's normal entry point, its current owner, and the affected callers. Start with [AGENTS.md](../../../AGENTS.md), [Project Facts](../../../docs/PROJECT_FACTS.md), and the relevant [scenario trace](../../../docs/plans/agent-workflow/scenarios.md).
- For a proposal, check assumptions against the existing implementation and contracts. Cite affected code and describe gaps or proposed tradeoffs accordingly.

## Review in this order

1. **Behavior and architecture.** Trace the main flow and affected existing behavior through the actual callers. Check ownership of state and operations, layer boundaries, and imports against the [architecture policy](../../../docs/fsd-architecture.md#files-and-imports). For API changes, verify the [Workspace contract](../../../docs/PROJECT_FACTS.md#backend-contracts). For changes to async writes, cache or realtime, trace the affected [runtime ownership guarantees](../../../docs/ORG_SCOPED_ASYNC_SAFETY.md).
2. **Business logic reuse.** Look outside the diff for the existing rule, operation, adapter, or model owner. Look for independent implementations of the same decision and multiple sources of truth, including duplicated rules in UI and model. Verify both callers have the same contract and reason to change together. Name the existing operation to reuse or the owner whose contract should be extended.
3. **UI reuse.** For UI changes, start with the [component catalog](../../../docs/COMPONENT_CATALOG.md) and inspect candidate source, stories, and callers. Check for duplicated layout, styling, and interaction behavior. Prefer existing primitives or local feature composition when they fit. Similar appearance alone does not establish a shared responsibility. Check that reuse preserves keyboard navigation, focus, accessible names, localization, and theme behavior where affected. Follow the Figma skills linked from project instructions when the review depends on the current design.
4. **Complexity and edge cases.** Look for extra state, effects, flags, wrappers, fallback paths, and abstractions justified only by possible future use. For each questionable branch, identify what can reach it under a supported flow, contract, or existing data, what happens without it, and whether an existing guard already covers it. Weigh impact and maintenance cost as well as frequency. Preserve required guarantees such as access control, account isolation, and protection from stale writes or data loss. Propose the smallest change that retains supported behavior. Count eliminated branches, state, or responsibilities as benefits when relevant. Moving code or reducing line count alone proves little.
5. **Verification.** Use tests and stories to check the affected behavior and run focused checks when they resolve material uncertainty. Use the [project verification commands](../../../docs/PROJECT_FACTS.md#verification). Check coverage of the affected behavior. Use the test-size checklist below for a dedicated review of test bloat when requested. State what was verified and which relevant checks remain open.

## Review test size and coverage

For a tests-only request, establish scope and report findings as usual. Use this checklist in place of the general review checklist. Read relevant production code and neighboring tests to verify what the cases protect. Follow the [project's test sizing guidance](../../../docs/INTEGRATION_GUIDE.md#5-verify-the-changed-behavior).

- Ask which meaningful behavior, contract, or plausible regression each case protects. Compare assertions and failure modes with existing coverage, including tests at other levels. Flag repeated checks, matrices of equivalent inputs, and tests for trivial implementation details. Keep cases that protect distinct risks even when their setup looks similar.
- Check whether fixtures, providers, mocks, and snapshots are proportionate to the behavior under test. Flag assertions on private calls or state when an observable outcome gives equivalent protection. Prefer the simplest test level that can reproduce the risk. Suggest merging equivalent cases, trimming setup, or moving a check only when the result is easier to maintain or diagnose.
- For each removal or consolidation, cite the affected tests and show where meaningful coverage remains. If the suite misses a material regression, point out that specific gap. Test count and line count alone do not justify adding or removing coverage.

## Report findings

Lead with findings ordered by impact. For each, cite the affected file and line or proposal section, explain the concrete scenario and consequence, and suggest the smallest feasible correction. For duplication, link both implementations. For architecture violations, point to the governing rule. Mark optional simplifications separately and state unresolved assumptions without presenting them as confirmed defects. If no actionable findings remain, say so and mention any material verification gaps.
