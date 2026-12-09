---
name: adversarial-review-loop
description: >-
  Lean, evidence-gated adversarial code review and remediation loop. Spawns a
  single subagent per round to audit, test, and directly fix evidenced P0/P1
  defects, with a findings ledger and focused verification in Rounds 2–3
  (cap 3 rounds). Code diffs only.
---

# Adversarial Review & Remediation Loop

Run a flat, single-subagent, evidence-gated review and remediation loop on implemented code before declaring done. Each round exhaustively finds and fixes evidenced P0/P1 defects in one pass so the next fresh round can return `GREENLIGHT`.

## Scope Guardrail

- **Executable code diffs only — NEVER run on plans or design docs.** Markdown plans have no compiler or test exit signal; multi-round adversarial loops on plans burn tokens chasing line numbers and call sites. Use the `plan` skill for planning and reserve this loop strictly for implemented code diffs.

## Severity, Evidence & GREENLIGHT

- **P0**: Data loss, security/authz bypass, silent row drop, broken public/wire/schema contract, concurrency or state corruption bug, or broken existing E2E/system tests hiding a regression.
- **P1**: Unmet requirement or acceptance row (`A1..An`), real behavioral/edge-case defect, new/changed user-visible behavior lacking E2E/system test coverage, or a test that does not actually prove its acceptance row or fix.
- **P2**: Style, naming, minor refactors, or speculative polish.
- **Evidence rule**: Every P0/P1 finding must have concrete evidence (a failing test, concrete input/trace, or exact violated contract/plan clause). Ignore P2s and drop unevidenced claims; report P2s only in the final summary without editing code or triggering another round.
- **`GREENLIGHT`**: Zero open P0/P1 findings, zero code changes made in the verifying round, and all relevant checks pass.

## Protocol

1. **Sync / Rebase With Base (When Applicable)**
   - Work directly in the current branch/worktree.
   - If working on a branch or worktree off a base ref `<base>` that moved ahead, sync/rebase per the repository's `AGENTS.md`, resolve conflicts preserving both upstream and branch intent, and confirm fast build/typecheck/lint passes before dispatching the reviewer. Skip if already on `<base>` or `<base>` is an ancestor of `HEAD`.

2. **Round 1 — Single Review & Fix Subagent**
   - Spawn **one** fresh subagent on a model matched to task complexity.
   - Pass exact scope pointers (user goal, diff scope such as `git diff <base>...HEAD` and/or uncommitted `git diff`, and plan/spec/worktree paths if applicable) so the subagent does not waste reads discovering scope. Do not duplicate `AGENTS.md` rules.
   - Use this handoff prompt:

```text
Adversarially review the current changes against the user goal: "<goal>" (diff scope: <diff-cmd-or-files>, plan: <plan-path-if-any>, workspace: <path>).

Be exhaustive in this single round. Eliminate EVERY evidenced P0/P1 defect now so the next fresh round returns GREENLIGHT immediately.

Severity & Evidence:
- P0: Data loss, security/authz bypass, silent row drop, broken public/wire/schema contract, concurrency or state corruption, or broken existing E2E/system tests hiding a regression.
- P1: Unmet requirement or acceptance row (A1..An), real behavioral/edge-case defect, new/changed user-visible behavior lacking E2E/system coverage, or a test that does not prove its acceptance row or fix.
- P2: Style, naming, minor refactors, speculative polish — DO NOT edit for P2s.
- Every P0/P1 finding must have concrete evidence (failing test, concrete input/trace, or exact violated contract/plan clause).

Workflow:
1. Full-surface audit BEFORE editing:
   - Inspect every changed file and hunk end-to-end, plus direct callers, contracts, config, schemas, and tests.
   - Check outside the diff: grep existing E2E/UI/system test suites for any modified UI component, modal, CTA label, `data-testid`, route, or API endpoint; flag broken/un-updated existing specs and any new/changed user-visible behavior lacking E2E/system coverage as P0/P1.
   - Check: data/queries/state invariants, auth/tenant/security boundaries, public contracts/wire compatibility, concurrency/retries/error handling, and acceptance traceability (every A1..An mapped to a real passing test).
   - Compile all evidenced P0/P1 defects before editing. For each bug pattern, include sibling occurrences.
2. Fix all evidenced P0/P1 defects in this round:
   - Fix root causes and sibling occurrences directly.
   - Add or strengthen tests covering every fix and uncovered acceptance row (including affected existing E2E/UI/system specs).
3. Verify and self-audit while context is hot:
   - Run all relevant lint, type-check, and test suites (unit/integration/affected existing + new system/E2E as applicable).
   - Re-inspect your updated diff for regressions or leftover P0/P1 gaps and fix them in this same round.

Exit conditions:
- Zero evidenced P0/P1 defects found, zero code changes made, and all relevant checks passed: report `GREENLIGHT` with checks run (plus optional non-blocking P2 notes).
- P0/P1 defects found and fixed: report each fix (ID, severity, location, root cause, evidence, test proof) and exact checks run.
- Unresolved P0/P1 or stakeholder ambiguity: report completed fixes plus exact blocker, and stop.

Important: DO NOT LOAD ANY SKILLS. DO NOT SPAWN SUBAGENTS. YOU _ARE_ THE SUBAGENT.
```

- **Orchestrator triage & ledger**:
  - If the subagent returned `GREENLIGHT` (verified zero edits in that round and `<base>` did not move ahead) → done.
  - If fixes were applied: verify the changes address real P0/P1 defects (revert P2-only churn if any) and initialize the **Findings Ledger** (`ID | Severity | Location | Summary | Status: open/fixed/wont-fix + reason`).
- **Optional large-diff exception**: Only for very large multi-domain diffs (e.g., >1,000 changed lines spanning unrelated subsystems), the orchestrator may split Round 1's audit into 2–3 focused read-only lenses and pass their deduplicated findings to one fixer. Never fan out on small or single-domain diffs.

1. **Rounds 2–3 — Fresh Focused Verifier & Fixer**
   - Spawn **one fresh subagent** scoped to the prior round's fixed files/locations (from the Findings Ledger) plus directly impacted callers/contracts, passing the **Findings Ledger** and acceptance IDs (`A1..An`):

```text
Verify the prior round's remediation fixes against the user goal: "<goal>" (workspace: <path>, plan: <plan-path-if-any>, touched files: <files>).

Findings Ledger from prior rounds:
<ledger>

Rules:
- Audit the prior round's fixes and directly touched callers/contracts for regressions, incomplete P0/P1 fixes, and acceptance traceability (A1..An).
- Do NOT re-raise closed ledger items or revert ledger fixes without new concrete evidence.
- Ignore P2 style/naming nitpicks.
- If zero evidenced P0/P1 defects remain and all relevant checks pass, make zero edits and return `GREENLIGHT` with checks run.
- If evidenced P0/P1 defects remain, fix root causes directly, add/update tests, run relevant checks, and report each fix (ID, severity, location, root cause, evidence, test proof) plus checks run.

Important: DO NOT LOAD ANY SKILLS. DO NOT SPAWN SUBAGENTS. YOU _ARE_ THE SUBAGENT.
```

- **Evaluate report**:
  - `GREENLIGHT` (zero edits in this round, checks pass, `<base>` did not move ahead) → done. (If `<base>` moved while verifying, sync in Step 1 and re-verify.)
  - Substantive P0/P1 fixes applied → update Findings Ledger and loop to next round.

1. **Guardrails & Honest Reporting**
   - **Maximum 3 rounds.** Any edits made in Round 3 remain unverified within the cap and do not qualify as `GREENLIGHT`.
   - **Diminishing returns**: stop early if a round surfaces only P2s or unevidenced churn. State explicitly that **no `GREENLIGHT` was achieved** if open P0/P1 items remain or the last edits were unverified.
   - **Cap reached without `GREENLIGHT`**: never imply the review passed. State prominently that **no `GREENLIGHT` was achieved and the 3-round cap was hit**, report open P0/P1 items, ledger history, and unverified surfaces, and stop for user direction.
   - **Blocker / ambiguity**: halt, report **no `GREENLIGHT` achieved** plus exact blocker, and ask the user.

## Notes

- Agents failing to respond or complete is not a blocker; inspect workspace state for partial edits and relaunch (cap retries at 2).
- Give subagents adequate time to finish thorough sweeps before checking progress.
