---
name: impl
description: >-
  Orchestrate plan implementation wave-by-wave using a sequential Wave 0
  (green build + red TDD acceptance tests), parallel slice workers with
  deterministic wave gates, and adversarial code review. Defers workspace,
  branch, worktree, build, and test conventions to each repository's AGENTS.md.
---

# Implement Plan

You are the **primary orchestrator**. Do not implement slices directly (you may apply trivial ≤ 3-line integration glue at a wave gate). Follow the target repository's `AGENTS.md` for all workspace, branching, worktree, build, formatting, and test conventions.

## Workflow

1. **Validate readiness and adopt the plan's waves**
   - Read the target plan file. If `Open Decisions` are unresolved, stop and resolve them with the user before editing code.
   - Consume the plan's defined waves, disjoint slice ownership, shared-file owners, and numbered acceptance IDs (`A1..An`) verbatim. Partition into Wave 0 + disjoint parallel waves only if the plan did not define them.
   - Prepare the target workspace/branch strictly per the repository's `AGENTS.md` (or use the active workspace if none is prescribed).

2. **Select the slice worker**
   - Use the pre-registered `implementer` agent when available (it enforces file ownership, forbids git commits, and allows only read-only `explorer`/`verifier` delegation).
   - If the harness has no pre-registered `implementer` and supports defining subagents at runtime, define a write-capable worker once with MCP tools enabled and nested write-worker spawning disabled (never clone the full orchestrator role).
   - Enforce these slice invariants (in the worker's system prompt if defined once, otherwise briefly in each task prompt):
     - Edit only your assigned slice and shared files; report cross-slice edits instead of making them.
     - Never spawn write-workers/swarms or run history-mutating git commands (`stash`, `checkout`, `reset`, `rebase`, `commit`, `add -A`).
     - Format only changed files; run only slice-scoped checks.
     - Never weaken, skip, or delete Wave 0 acceptance tests; stop and report plan/test contradictions.
     - Return the structured report format below.

3. **Run Wave 0 sequentially (single worker)**
   - Use a high-reasoning model for Wave 0 (and for contract/auth-heavy slices). Mechanical follow-up slices may use a faster model where supported.
   - Wave 0 lands schema/migrations + core type/contract changes, fixes all compiler-surfaced mechanical call sites, writes red acceptance tests for every `A1..An`, and returns the structured report (including `RED_EVIDENCE`).
   - **Wave 0 deterministic gate (orchestrator)**:
     - Inspect `git status --porcelain` and `git diff --name-only` to verify no stray or out-of-scope files exist.
     - Run the repo's build/typecheck and test commands directly, running existing tests separately from (or filtering out) new `A1..An` tests. Confirm from exit codes (never worker claims alone) that: (a) workspace compiles/typechecks green, (b) existing tests exit 0, and (c) new `A1..An` tests compile and fail on their expected behavioral assertions.
   - Create a local wave checkpoint commit (`wave-0`) following `AGENTS.md` commit rules before starting Wave 1. If pre-commit hooks reject red Wave 0 tests, bypass hooks only for the local `wave-0` checkpoint (or keep changes staged/uncommitted if `AGENTS.md` forbids WIP commits).

4. **Execute Waves 1..N in parallel with wave gates**
   - For each independent slice in the active wave, invoke the slice worker in parallel with a **terse task prompt** containing:
     - Plan file path, assigned slice name, owned acceptance IDs (`A1..An`), and workspace path
     - Step 2's slice invariants and report format (omit if already in the worker's system prompt)
   - If parallel slices share a workspace and their builds or tests contend on shared locks, caches, or test databases, use isolated workspaces where supported or run conflicting test commands sequentially at the wave gate.
   - Do **not** repeat `AGENTS.md` contents or general coding/test instructions in the task prompt.
   - Require every worker (Wave 0 and Waves 1..N) to return this structured report:

```text
SLICE: <name>
ACCEPTANCE: <A# -> test path/name -> green|red>
FILES: <changed paths>
COMMANDS: <cmd -> exit code>
RED_EVIDENCE: <Wave 0: pre-impl assertion failure | Wave 1..N: Wave 0 verified, or pre-impl failure for newly added tests>
DEVIATIONS: <none | exact plan/contract contradiction>
CROSS_SLICE: <none | path + requested change>
```

   - **Deviation protocol**: if a worker reports a plan/contract defect, stop dependent waves, patch the plan minimally (ask the user if a one-way door changes), and resume affected workers.
   - **Cross-slice protocol**: if a worker reports a non-`none` `CROSS_SLICE` request, route it to the owning slice worker (or schedule it in the next wave) before closing the wave gate; never exceed the ≤ 3-line direct-glue limit.
   - **Deterministic gate per wave (orchestrator)**: once the wave completes, verify `git status --porcelain` and `git diff --name-only` against declared slice/shared-file ownership, then run build/typecheck + the wave's acceptance tests + previously-green acceptance tests directly.
     - On failure or unresponsive worker: inspect the workspace for partial edits and resume the **same** owning worker with the failing output (keep its warm context) rather than spawning a blank replacement; cap retries at 2 per slice before escalating to the user. Apply ≤ 3-line integration glue directly if trivial.
     - On green: create a local wave checkpoint commit (`wave-N`) per `AGENTS.md` before launching the next wave.

5. **Run parallel E2E/system coverage verification, adversarial review, and final verification**
   - When the diff touches UI components, modals, routes, or API endpoints, spawn a dedicated parallel `verifier` delegate to: (a) grep existing E2E/UI/system test suites for every modified component, modal, CTA label, `data-testid`, route, and API endpoint in `git diff <base>..HEAD`, (b) verify every new/changed user-visible behavior has real E2E/system proof (not unit tests alone), and (c) execute all affected **existing + new** E2E/system specs and report exact pass/fail results.
   - After the final wave gate is green, load and follow [`adversarial-review-loop`](../adversarial-review-loop/SKILL.md) against the plan and full implementation diff.
   - If `adversarial-review-loop` halts or hits its 3-round cap without `GREENLIGHT`, stop and surface `no GREENLIGHT` with open ledger items and unverified surfaces in the final report.
   - Otherwise, run the repository's required final verification gates (lint, typecheck, unit, focused integration/system/E2E) per `AGENTS.md` and confirm exit codes directly. Never treat running only a newly added E2E/system spec as complete verification when an existing UI flow, shared component, or API endpoint changed. Squash or clean up local `wave-*` checkpoint commits if required by `AGENTS.md`.

6. **Report**
   - Return workspace/branch info, completed waves and commits, `A1..An` traceability results, both **new** and **affected existing** E2E/system specs executed, review round outcomes (explicitly stating `no GREENLIGHT` if not achieved), and deterministic verification results.
