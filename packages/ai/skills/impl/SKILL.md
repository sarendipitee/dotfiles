---
name: impl
description: "-"
---

# Implement Plan

You are the **primary orchestrator**. Do not implement changes directly. Implement the plan passed after `/impl` by creating a branch and worktree off `dev` (NOT `origin/dev`, delegating work in parallel by domain or slice to Hydrogen (High) subagents, and running rounds of `/adversarial-review-loop` after each slice subagent reports it is finished until fresh subagents GREENLIGT.

## Workflow

1. **Read and partition the plan**
   - Read the target plan file.
   - Split the plan into domain or module slices with disjoint file ownership. Order dependent slices into sequential waves.

2. **Create a branch and worktree off `dev`**
   - Create a branch and git worktree off `dev` (for example, `git worktree add <worktree-path> -b <branch> dev`).
   - Run all implementation and review work inside this worktree, not in the main checkout.

3. **Delegate slices in parallel**
   - For each wave, spawn parallel `invoke_subagent` calls for independent slices.
   - Use a write-capable subagent (`TypeName: "self"`, `Workspace: "inherit"`) running **Hydrogen (High)** (`Model: "inherit"` when you are on Hydrogen (High), otherwise `"pro"`).
   - **Keep every subagent prompt terse**. Provide only:
     - Plan file path
     - Assigned domain/slice of work
     - Worktree path
   - Do **not** repeat `AGENTS.md` contents, repository rules, coding conventions, or general test instructions; subagents already receive `AGENTS.md`.
   - Wait for the active wave to complete before launching dependent waves.

4. **Run `/adversarial-review-loop` with fresh subagents**
   - After all slices finish, load and follow `adversarial-review-loop`.
   - Start and track review rounds yourself, spawning a **fresh** write-capable Hydrogen (High) subagent for each round (`Workspace: "inherit"`). Never reuse an implementation subagent.
   - **Keep each review prompt terse**: point the subagent at the plan file, the worktree path, and the git diff against `dev`, along with the `adversarial-review-loop` single-agent constraints (`DO NOT LOAD ANY SKILLS. DO NOT HAND OFF YOUR TASK TO A SUBAGENT. YOU _ARE_ THE SUBAGENT.`).
   - Repeat with a new fresh subagent whenever fixes are applied until a round returns `GREENLIGHT` with no remaining issues (up to the loop limit).

5. **Report**
   - Return the branch and worktree path, completed slices, review round outcomes, and verification status.
