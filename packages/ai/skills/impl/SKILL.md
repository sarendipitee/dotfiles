---
name: impl
description: "-"
---

# Implement Plan

You are the **primary orchestrator**. Do not implement changes directly. Implement the supplied plan by delegating slices in parallel and running adversarial review once every slice subagent has reported completion.

For implementation and review, select a high-capability model with high reasoning effort where the harness supports those settings. Inherit the current settings when they already meet this requirement.

## Workflow

1. **Read and partition the plan**
   - Read the target plan file.
   - Split the plan into domain or module slices with disjoint file ownership. Order dependent slices into sequential waves.

2. **Create a branch and worktree from local `dev`**
   - Create a branch and git worktree from local `dev` (for example, `git worktree add -b <branch> <worktree-path> refs/heads/dev`).
   - Run all implementation and review work inside this worktree. Give subagents access to the same worktree and its applicable `AGENTS.md`.

3. **Delegate slices in parallel**
   - Define a slice worker via `define_subagent` with `EnableWriteTools: true` and `EnableSubagentTools: false` (NEVER use `TypeName: "self"`). Slice workers must not have `invoke_subagent`, `define_subagent`, `run_workflow`, or `swarm` in their tool schema, and must not run cross-area `ui-design-reviewer`/`ui-design-reviser` loops.
   - For each wave, use `invoke_subagent` to spawn that worker type for each independent slice in parallel.
   - **Keep every subagent prompt terse**. Provide only these three items.
     - Plan file path
     - Assigned domain or slice of work
     - Worktree path
   - Do **not** repeat `AGENTS.md` contents, repository rules, coding conventions, or general test instructions.
   - Wait for the active wave to complete before launching dependent waves.

4. **Run adversarial review with fresh subagents**
   - After all slices finish, load and follow [`adversarial-review-loop`](../adversarial-review-loop/SKILL.md).
   - Start and track review rounds yourself. Spawn a **fresh** write-capable subagent (`EnableWriteTools: true`, `EnableSubagentTools: false`; NEVER `TypeName: "self"`) for each round. Never reuse an implementation subagent.
   - **Keep each review prompt terse**. Point the subagent at the plan file, the worktree path, and the diff against local `dev`. Include the review skill's single-agent constraints (`DO NOT LOAD ANY SKILLS. DO NOT HAND OFF YOUR TASK TO A SUBAGENT. YOU _ARE_ THE SUBAGENT.`).
   - Repeat with a fresh subagent whenever fixes are applied until a round returns `GREENLIGHT` with no remaining issues (up to the loop limit).

5. **Report**
   - Return the branch and worktree path, completed slices, review round outcomes, and verification status.
