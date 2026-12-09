---
name: smell-hunt
description: >-
  Autonomous bulk parallel codebase smell hunting and remediation. Partitions a
  repository into cohesive slices, delegates read-only hunters with a minimal
  prompt pointing to rubric.md, synthesizes systemic/cross-slice wins,
  delegates fresh implementers to fix worthwhile findings in verified waves, and
  closes with adversarial review.
---

# Bulk Parallel Smell Hunt

You are the **parent orchestrator**. Do not scan slices or edit code directly beyond ≤3-line wave-gate integration glue. Follow the target repository's `AGENTS.md` for workspace, branching, formatting, testing, and documentation rules.

If the user explicitly requests **report-only** or **audit-only**, stop after Phase 1 and emit the ranked report without editing code.

## Phase 1: Parallel Read-Only Hunt

1. **Pre-Flight Scope, Git State, and Conventions**
   - Determine the target root (active workspace by default, or the user's requested subdirectory/package).
   - Check `git status --porcelain`. If the tree is dirty and remediation is enabled, stop and ask the user before mixing edits with uncommitted work (or switch to report-only).
   - Locate repo convention files (root and package-level `AGENTS.md`, `CLAUDE.md`, `README.md`, architecture docs). Record their paths; do **not** copy their contents into hunter prompts.
   - Exclude generated output, build artifacts, lockfiles, vendored dependencies, snapshots, and static fixtures unless requested.

2. **Partition Into Cohesive Slices**
   - Inspect top-level packages, apps, libs, crates, or domain folders and their source file counts.
   - Build disjoint slices along natural boundaries (package, library, service, or domain).
   - Target **10–25 source files (~2k–5k LOC)** per slice:
     - Split oversized packages by subdomain or layer (e.g., `api/`, `workers/`, `ui/`).
     - Group tiny sibling packages (<5 files each) into one slice.
   - If the partition exceeds **12 slices**, run hunters in batches (≤12 concurrent); the parent (never read-only hunters) may write raw batch outputs to `/tmp/smell-hunt-<run-id>/<slice>.md` to keep context lean, and must remove that scratch directory on completion.
   - Default to source code; include tests in a slice only if the user wants test-illusion review or a package is small enough to cover both.

3. **Dispatch Parallel Read-Only Hunters**
   - Resolve the absolute path of `rubric.md` located next to this `SKILL.md`.
   - Launch one read-only code-review hunter per slice on a reasoning-capable model tier (not a cheap discovery-only agent) with nested subagents disabled.
   - Keep every hunter prompt minimal to save parent output tokens. Never inline `rubric.md` or repo conventions:

```text
Read <abs_path_to_rubric.md> and follow it strictly (override any default output format with its Required Output Format).
Repo conventions: <abs_paths_or_none>
Your slice (<slice_name>): <paths_or_globs>
```

   - Append `Extra focus: <angle>` only if the user requested a specific lens.
   - Check each hunter's `FILES_READ: <read>/<total>` and `UNREAD` lines. If a hunter times out, fails, or leaves significant files unread, split that slice into two smaller slices and re-dispatch (cap 1 retry per slice).

4. **Triage, Correlate, and Prioritize**
   - Collect all hunter reports.
   - Drop findings missing repo-relative `path:line`, concrete `Evidence`, or real impact, or matching `rubric.md`'s non-smell exclusions.
   - Correlate `CROSS_SLICE` notes and recurring defects across slices to identify **systemic patterns** (e.g., the same reinvented helper, cast pattern, or missing authz check repeated across packages).
   - For any `#10 defensive-cargo-cult`, `#11 half-finished-refactor`, or `#12 hollow-indirection` candidate touching exported or cross-boundary symbols, verify callers across the repo before approving deletion.
   - Deduplicate overlapping reports and rank by severity (`P0` > `P1` > `P2`), blast radius (systemic/cross-slice > shared library > leaf module), and confidence (`high` > `med`).

## Phase 2: Autonomous Remediation

5. **Select Remediation Scope and Baseline**
   - Default remediation scope: **evidenced `P0` and high-impact `P1` findings** plus clear internal cross-slice extractions. Leave `P2`s in the report unless trivial inside an already-modified file.
   - **Hard one-way-door ban** (report-only without explicit user approval): persisted DB schemas/migrations, public API/wire/CLI contracts, auth/billing semantics, and CI/deploy/release infrastructure.
   - **Anti-ping-pong rule** (for repeated runs): only extract (`#9`) when ≥3 sites have drifted or share a bug; never inline or re-wrap working code without a concrete defect or invariant win.
   - If Step 5 selects zero remediable findings, skip Phase 2–3 and jump directly to Step 8.
   - Record `<base_sha>` (`git rev-parse HEAD`) and run the repo's fast baseline build/typecheck/lint/test check before Wave 0 so pre-existing failures are distinguished from wave regressions.

6. **Sequence Waves and Delegate Fresh Implementers**
   - Group selected fixes into **disjoint file-ownership units** (owned-package tests are in scope even when excluded from Phase 1 slicing):
     - **Wave 0 (Systemic / Cross-Slice)**: Shared-library extractions, generic helpers, and cross-package internal contract fixes run first.
     - **Wave 1..N (Local / Leaf)**: Independent per-package or per-module fixes run in parallel with non-overlapping file ownership.
   - Spawn fresh write-capable implementers (prefer pre-registered `implementer` if available; never reuse Phase 1 hunters) with a concise brief per unit:
     - Assigned findings / cross-slice goal with exact `path:line` evidence
     - Owned file scope (report out-of-scope edits in `CROSS_SCOPE` instead of making them)
     - Require failing-first reproduction tests for `P0`/`P1` behavioral bugs and regression tests for refactors
     - Forbidden: history-mutating git commands, spawning write workers, or unrelated refactors
   - Require every implementer to return:

```text
UNIT: <name>
FILES: <changed paths>
TESTS: <test path/name -> green|red>
COMMANDS: <cmd -> exit code>
CROSS_SCOPE: <none | path + requested change>
BLOCKERS: <none | exact contradiction>
```

   - **Wave gate (orchestrator)**:
     - Inspect `git status --porcelain` and `git diff --name-only` to confirm modified and untracked files stay inside declared ownership; route `CROSS_SCOPE` items to the owning unit or next wave.
     - If parallel implementers contend on shared build caches, locks, or test DBs, run conflicting commands sequentially at the wave gate.
     - Run deterministic build/typecheck/lint/test checks directly (confirm exit codes; never rely on implementer claims alone).
     - On failure or unresponsive implementer, inspect partial edits and resume the **same** owning implementer with failing output (cap 2 retries per unit).
     - Optionally create local wave checkpoint commits when `AGENTS.md` permits.

## Phase 3: Adversarial Review and Final Report

7. **Pre-Review Runtime Checks and `adversarial-review-loop`**
   - Before invoking adversarial review, run all required repository verification gates per `AGENTS.md` (including focused system/E2E tests when runtime behavior changed, and affected-existing E2E grep when UI/API surfaces changed).
   - Build a concise **Remediation Manifest** (`ID | Severity | File | Intended Change | Test Proof`) and pass it with the full diff scope (`<base_sha>..HEAD` plus any uncommitted changes) into [`adversarial-review-loop`](../adversarial-review-loop/SKILL.md). Clean up or squash local wave checkpoint commits if `AGENTS.md` requires.
   - If the combined diff exceeds ~1,000 lines across unrelated subsystems, use `adversarial-review-loop`'s large-diff exception (2–3 read-only audit lenses feeding one fixer).
   - If `adversarial-review-loop` halts or hits its 3-round cap without `GREENLIGHT`, surface that explicitly with open ledger items.

8. **Deliver Final Report**
   - **Coverage**: slices scanned, unread/split/failed slices (if any), findings kept vs. dropped.
   - **Systemic Patterns**: cross-slice issues found and how they were resolved (or why deferred).
   - **Remediated**: fixes applied per wave, changed files, deterministic verification results, and `adversarial-review-loop` outcome (`GREENLIGHT` or explicit `no GREENLIGHT`).
   - **Deferred / Skipped**: one-way-door items, `P2`s, and skipped findings with brief rationale.
