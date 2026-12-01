---
name: adversarial-review-loop
description: >-
  Lean adversarial review and remediation loop. Spawns a single subagent per round
  to exhaustively inspect, test, and directly fix all issues until a fresh pass
  gives a greenlight with no concerns.
tools: Bash, Read, Glob, Grep, Edit, Write, Task
---

# Adversarial Review & Remediation Loop

Run a flat, single-subagent review and repair loop on completed work before declaring done. Each remediation round must exhaustively find and fix all defects in one pass so the next fresh round can immediately return `GREENLIGHT`.

## Protocol

1. **Rebase Onto Base Branch Before Every Round**
   - When working in a branch or worktree off a base/landing branch (`<base>`, e.g., `dev` or `main`), rebase onto `<base>` **before** Round 1 and **before** every subsequent round so the subagent never reviews stale code or unmerged conflicts:
     - Checkpoint any uncommitted changes first (`git status --short`; commit a clean slice checkpoint per repo rules rather than discarding work).
     - Fetch if tracking a remote, or check the local `<base>` ref (`git rev-list --count HEAD..<base>`). Uncommitted edits in another worktree on `<base>` never block `git rebase <base>`.
     - If `<base>` moved ahead, run `git rebase <base>`, resolve all conflicts preserving both upstream `<base>` changes and this branch's intent, and re-run fast build, typecheck, and lint checks (plus affected UI proof recapture if UI code or specs changed) before dispatching the reviewer.
     - Skip only when already on `<base>` or `<base>` is already an ancestor of `HEAD`.

2. **Dispatch Single Review & Fix Subagent**
   - Define/use a non-orchestrating worker subagent via `define_subagent` with `EnableWriteTools: true` and `EnableSubagentTools: false` (NEVER use `TypeName: "self"`). The reviewer must not have `invoke_subagent`, `define_subagent`, `run_workflow`, or `swarm` in its tool schema. Choose a high-capability model matched to task complexity.
   - Pass exact scope pointers (user goal, post-rebase diff base/command `git diff <base>...HEAD`, and plan/spec/worktree paths if applicable) so the subagent does not waste reads discovering scope. Do not duplicate `AGENTS.md` rules.
   - Use this handoff prompt:

```text
Adversarially review the current git diff against the user goal: "<goal>" (diff base: <base>, plan: <plan-path-if-any>).

Be exhaustive in this single round. Do NOT stop after finding and fixing a few issues. Your goal is to eliminate EVERY defect now so the next fresh reviewer returns GREENLIGHT immediately.

Workflow:
1. Full-surface audit BEFORE editing:
   - Inspect every changed file and hunk end-to-end, plus direct callers, contracts, config, schemas, and tests.
   - Verify every requirement and acceptance criterion in the goal/plan against actual code and runtime behavior.
   - Audit every changed surface for: missed requirements, correctness/boundary/edge-case bugs, error handling, state/concurrency/ordering races, contract/API/schema/doc mismatches, stale callers, security/resource hazards, and missing or weak tests.
   - Compile the full list of defects across the entire diff before making edits. When you find a bug pattern, search for and include every sibling occurrence.
2. Fix everything in this round:
   - Fix all identified defects and sibling occurrences directly.
   - Add or strengthen tests covering every fix and uncovered requirement.
   - Skip style-only nitpicks without correctness, contract, or maintainability risk.
3. Verify and self-audit while context is hot:
   - Run all relevant lint, type-check, and test suites (unit/integration/system/E2E as applicable).
   - Re-inspect your updated diff for secondary regressions, missed edge cases, or leftover gaps.
   - If checks or self-audit uncover anything else, fix it and re-verify in this same round. Repeat until you find zero remaining issues yourself.

Exit conditions (only exit once your sweep is completely clean or genuinely blocked):
- Issues found and fixed: stop and report every fix (file + root cause) and all checks run.
- Unresolved issue or stakeholder ambiguity: report any completed fixes plus the exact blocker, and stop.
- Zero issues found, zero code changes made, and all relevant checks passed: report GREENLIGHT with checks run.

Important: DO NOT LOAD ANY SKILLS. DO NOT HAND OFF YOUR TASK TO A SUBAGENT. YOU _ARE_ THE SUBAGENT.
```

3. **Evaluate Subagent Report**
   - **`GREENLIGHT` (no issues or concerns remaining)**: If `<base>` moved while the subagent ran, loop back to Step 1 to rebase and re-verify before landing; otherwise stop and report that `GREENLIGHT` was achieved along with the checks run.
   - **Substantive fixes applied**: Verify the edits fix real defects, missed requirements, regressions, contract breaks, or meaningful test gaps. If they do, loop back to Step 1 (rebase onto `<base>` first) and spawn a fresh subagent for another pass over the latest diff.
   - **Diminishing returns / superfluous churn**: Stay vigilant after every round. You have full authority to stop the loop early when review subagents stop producing useful output (only cosmetic tweaks, nitpicks, speculative refactors, or low-value churn). Report explicitly that **no `GREENLIGHT` was achieved** because rounds hit diminishing returns, summarize the low-value changes made, and ask the user whether to continue.
   - **Blocker / Ambiguity**: Halt, state explicitly that **no `GREENLIGHT` was achieved**, report the blocker, and ask the user for clarification.

4. **Loop Guardrails**
   - Maximum 5 rounds.
   - Stop immediately when a fresh subagent returns `GREENLIGHT` with zero code changes.
   - **Round cap reached without `GREENLIGHT`**: Never gloss over this or imply the review passed. State explicitly and prominently that **no `GREENLIGHT` was achieved and the 5-round cap was hit**, summarize the last round's changes and remaining unverified surface, and ask the user whether to run more rounds.

## Notes

- Agents failing to respond or complete is NOT a blocker. That is YOUR problem to solve by relaunching an agent.
- Give each subagent plenty of time to complete an exhaustive pass. Mark the start time and do not ask for a report after only a few minutes. Check progress only after 10m if you have that capability.
