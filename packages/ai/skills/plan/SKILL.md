---
name: plan
description: >-
  Write lean, token-efficient implementation plans focused on architecture,
  one-way-door contracts, silent-consumer sweeps, TDD acceptance matrices, and
  Wave 0/parallel slice boundaries. Use whenever planning a feature, migration,
  or refactor before implementation; forbids typed call-site scavenger hunts
  and unbounded plan review loops.
---

# Lean Implementation Planning

Design irreversible decisions, contracts, and verifiable acceptance tests. Do **not** act as a human compiler—compilers and typecheckers discover typed call sites faster and for zero planning tokens. Focus planning effort exclusively on one-way doors and compiler-invisible hazards.

## Core Rules

1. **Plan one-way doors, not reversible details**
   - Lock down: schema/migrations and operational hazards (locks, backfills, reversibility), data/state invariants, authz/tenant boundaries, public/wire/API contracts, deploy/mixed-version compatibility, and explicit non-goals.
   - Leave internal helpers, file-edit recipes, and typed mechanical refactors to implementation.

2. **Cap reconnaissance reads + run a grep-driven Silent-Consumer Sweep**
   - Read only high-leverage anchors: schemas/migrations, core domain types, auth policies, wire/API contracts, and 1–2 representative code paths.
   - Grep (do not exhaustively read) for changed tables, columns, enums, and wire fields across **compiler-invisible consumers**: raw SQL/query strings, auth/policy definitions, strict serialization/JSON schemas (`additionalProperties: false`, strict decoders), background jobs, sync/export/reporting pipelines, and encryption/audit hooks.
   - Grep existing E2E/UI/system test suites for every modified UI component, modal, CTA label, `data-testid`, route, and API endpoint; record every affected existing spec so it is updated and re-run in Wave 2 alongside new specs.
   - Record each hit as one line (`subsystem | hazard | acceptance ID`). Never inventory compiler-checked typed call sites or test-fixture boilerplate.

3. **Make every requirement and silent consumer a numbered TDD test (`A1..An`)**
   - Express requirements, edge cases, failure paths, auth denials, isolation guarantees, and every silent-consumer hazard as numbered behavioral assertions (`A1..An`) with a target proof layer (`unit`, `integration`/`system`, `e2e`) and an owner slice.

4. **Structure Wave 0 (sequential) + Waves 1..N (parallel)**
   - **Wave 0 (sequential, single worker)**: land schema/migrations and core type/contract changes, resolve all compiler-surfaced mechanical call sites, and write failing acceptance tests for `A1..An`. Wave 0 must leave the workspace **compiling**, existing tests **green**, and new `A1..An` tests **red for the expected behavioral assertions** before any parallel fan-out.
   - **Waves 1..N (parallel slices)**: disjoint module/package ownership turning assigned `A1..An` rows green without weakening Wave 0 tests. Assign exactly one owner for every shared file (module indexes/barrels, lockfiles, migration sequence, generated schemas/types).

5. **Keep plans short and block on open decisions**
   - Target 1–2 pages (≤ 180 lines). Trim implementation prose if a plan grows longer.
   - Implementation must **not** begin while `Open Decisions` remain unresolved.

## Forbidden in Plans

- Line numbers (`lines 431–434`, `file.ext:19`) or file-length counts.
- Exhaustive inventories of compiler-checked typed call sites or test-fixture boilerplate.
- Copy-pasting existing code or simulating diffs.
- Running `adversarial-review-loop` or multi-round edit loops on plans.

## Plan Template

Keep every section concise and concrete; omit subsections only when genuinely N/A:

```markdown
# Plan: <Feature / Change Name>

## Goal & Non-Goals
- **Goal**: <1–3 sentences on observable outcome>
- **Non-Goals / Isolation**: <out-of-scope behavior and subsystems that must stay unaffected>

## Architecture Decisions & One-Way Doors
1. **Data, Schema & Migration Ops**: <tables, columns, nullability, constraints, state lineage, backfill/lock cost, reversibility>
2. **Auth & Security**: <for auth changes, include a `Principal | Action | Resource | Allow/Deny` matrix with explicit default-deny and cross-tenant rows>
3. **Contracts & Deploy Compatibility**: <public API/DTO/event/wire contracts, mixed-version/expand-contract rollout order, strict-schema compat>

## Silent Consumers (Compiler-Invisible)
| Subsystem | Hazard | Acceptance ID |
| --- | --- | --- |
| <raw SQL / policy / job / export / strict schema> | <silent drop, bypass, or rejection mode> | `A#` |

## Open Decisions (Must Resolve Before Impl)
- <Blocking ambiguity requiring user confirmation, or `None`>

## Acceptance Criteria & Test Matrix (TDD Spec)
| ID | Behavior / Edge Case | Observable Assertion | Proof Layer | Owner Slice |
| --- | --- | --- | --- | --- |
| `A1` | <happy path / failure / auth / silent-consumer case> | <concrete assertion> | `unit` / `system` / `e2e` | <slice> |

## Implementation Waves & Shared File Ownership
- **Wave 0 (Sequential — Single Worker)**: Land schema/migrations + core types/contracts, fix all compiler-surfaced call sites, write red acceptance tests (`A1..An`). Exit state: workspace builds green, existing tests pass, `A1..An` fail on expected assertions.
- **Wave 1 — <Slice A>** (`<disjoint module/package>`, owns `A1..Ak`): <scope + key anchors>
- **Wave 1 — <Slice B>** (`<disjoint module/package>`, owns `Ak+1..Am`): <scope + key anchors>
- **Wave 2 — <Integration / UI / E2E>** (`<disjoint ownership>`, owns `Am+1..An`, plus all affected existing E2E/UI/system specs from Silent Consumers): <scope>
- **Shared File Owners**: <barrels/indexes, lockfiles, migration numbering, generated artifacts -> single slice owner each>
```

## Plan Validation Gate (1–2 Capped Passes)

Never run `adversarial-review-loop` on a plan. Use a read-only architecture reviewer with a hard 2-pass cap:

- **Trivial / single-module plans**: 0 review passes. Resolve open decisions and start implementation.
- **Non-trivial / multi-subsystem plans**: Run **Pass 1** (mandatory).
- **Pass 2 (conditional, final)**: Run **only** if Pass 1 forced a schema, auth, deploy-compat, or wire-contract redesign. Never run a 3rd pass—apply fixes and start implementation.

### Reviewer Handoff Prompt

```text
Review this plan read-only against the user goal: "<goal>" (plan: <plan-path>).
Do NOT edit files. Spot-check load-bearing repository claims (schemas, auth guards, wire contracts) and run targeted grep/codegraph checks for missed silent consumers; do not exhaustively read typed call sites.
Report ONLY plan-blocking defects that a compiler or typechecker will NOT catch during implementation.

Audit strictly for:
1. Unmet or misread user goals/constraints and false repository premises (assumed constraints, guards, or contracts contradicted by source).
2. Schema/migration invariants, lock/backfill/data-loss hazards, and state-machine lineage bugs.
3. Auth/tenant/policy holes (including missing default-deny or cross-tenant rows) and leaks across isolated subsystems.
4. Unmapped silent consumers (raw SQL/queries, auth policies, strict wire/JSON schemas, background jobs, sync/exports/reporting, and affected existing E2E/UI/system specs driving modified components, CTAs, routes, or endpoints) lacking an acceptance row (`A1..An`).
5. Mixed-version / deploy-order incompatibilities and missing TDD or E2E/system acceptance assertions for new/changed user-visible behavior.
6. Overlapping slice ownership or unassigned shared files across parallel waves.

Explicitly IGNORE (do not report):
- Typed call sites (nullable fields, struct/DTO refactors, method signatures) the compiler will flag.
- Line numbers, file-length limits, exhaustive test-fixture lists, or internal helper layout.

Return a concise bulleted list of concrete defects (subsystem + failure mode + required contract/matrix fix), or PASS if none.
```

### Stop Rule

- **Pass 1 returns `PASS` or minor contract/matrix additions** → Patch the plan once and **stop planning**.
- **Pass 1 forces a schema/auth/compat/wire redesign** → Patch the plan, run **one** final Pass 2 on the changed contracts, apply blockers, and **stop planning**. Reserve `adversarial-review-loop` strictly for executable code diffs.
