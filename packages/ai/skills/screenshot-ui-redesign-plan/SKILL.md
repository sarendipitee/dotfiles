---
name: screenshot-ui-redesign-plan
description: >-
  Critique UI screenshots for structural UX and AI-slop defects, ground findings
  in repository code and design tokens, and write a concrete redesign plan with
  browser visual QA gates.
---

# Screenshot UI Redesign Plan

## Goal

Use screenshots as visual evidence, then inspect the real repository, design system, and backend constraints before proposing a redesign. Output what is broken (UX, structural, and AI-slop defects), what constraints exist, what layout should replace it, and how real browser screenshots will verify the result.

## Workflow

1. Inspect the screenshot first and list visible UX, layout, and AI-slop failures.
2. Locate the route, components, styles/design tokens, tests, docs, and backend handlers that own the screen.
3. Read local agent and UI guidance before proposing changes.
4. Ground every claim and scope boundary in source code, docs, tests, and observable runtime behavior.
5. Design the replacement around the screen's job and the repo's existing design system.
6. Run the Pre-Emit Anti-Slop Gate on your proposed plan before finalizing it.
7. Write or update the plan under the repository's planning-doc convention (or return a structured critique if only critique was requested).
8. Specify automated checks and real-browser screenshot acceptance gates.

Do not delegate unless the user's prompt or active instructions explicitly authorize orchestration.

## Screenshot Critique

Call out concrete visible failures. Cover at least:

- **Concept mismatch**: what the screen claims to do versus what it actually lets the user do.
- **Visual hierarchy**: what dominates, what should dominate, and whether the primary action is unmistakable.
- **Layout mechanics**: split attention, dead space, cramped or clipped controls, hidden actions, broken scroll regions, above-the-fold waste.
- **Interaction model**: whether users act directly on the target object or jump across disconnected panels and modals.
- **Copy and terminology**: product language versus implementation jargon, filler copy, or repeated labels.
- **Workflow state**: whether status, blockers, validation, unsaved edits, and the next action are obvious.
- **Accessibility**: contrast, target size, heading order, focus visibility, keyboard path, and text readability.
- **Risk and compliance signaling** (when applicable): whether safety or destructive warnings carry real meaning or act as decoration.
- **AI-slop tells**: any generic LLM visual or structural patterns present in the screenshot (see below).

Be direct. Name the offending element, the structural failure, and the concrete fix. Avoid vague phrases like "could be improved" or "feels cluttered" without naming the cause.

## Anti-Slop Audit and Guardrails

Apply this checklist both when critiquing the screenshot and when designing the replacement. Do not swap old UI defects for generic LLM-slop templates.

### Containers and Surfaces ("Card Soup")

- Avoid nested cards (more than 2 levels of framed containers). Separate internal groups with whitespace, alignment, hairline dividers, or subtle surface tint instead of boxes inside boxes.
- Avoid uniform grids of identical rounded cards (`rounded-xl`, 1px border, soft shadow) that give unrelated items equal weight. Let task priority determine container size and prominence.
- Remove decorative colored left-edge accent stripes (`border-l-4`) unless they signal an active warning or error state.
- Reject gratuitous glassmorphism (`backdrop-filter: blur`), translucent panels, glowing border halos, and blurred ambient blobs on standard product surfaces.

### Marketing Media and Photography (Marketing Sites / Showcases Only)

- Fail any stock photo, editorial image, or product screenshot dropped into a 2000s-era bordered box, padded card wrapper, or drop-shadow frame. (Does not apply to utilitarian web-app / `Operate` UI.)
- Replace boxed-in imagery with concrete editorial art direction: full-bleed or edge-to-edge bleed, Swiss/editorial asymmetric grids (`7/5`, `8/4`), broken-grid / container-breaking overlap, split-screen or staggered diptychs, scale contrast, intentional focal cropping, tonal blending into the page ground, or type-in-negative-space.

### Color, Contrast, and Theme

- Reject unrequested purple/indigo-to-blue gradients, cyan/violet neon dark-mode walls, and gradient text fills.
- Preserve the repository's existing design tokens, brand colors, and light/dark polarity unless a theme change is explicitly justified. Avoid raw `#000000` or `#ffffff` extremes when the design system uses tinted neutrals.
- Enforce a disciplined palette: neutral surfaces, one primary action accent, and semantic status colors reserved for real state.
- Flag muted gray text that fails WCAG contrast on light, dark, or tinted surfaces.

### Typography, Icons, and Copy

- Use the repository's type scale to create clear separation between headings, section labels, body copy, and metadata. Require `tabular-nums` for tables, prices, counts, and aligned metrics.
- Remove redundant all-caps eyebrow labels above headings that only restate the title.
- Reject placeholder metrics, fabricated names ("Jane Doe"), filler marketing adjectives, and label restatement (icon, title, subtitle, and badge repeating the same concept).
- Keep emojis out of buttons, navigation items, and headings; use the repository's icon system. Do not stack floating rounded-square icon tiles above every heading.

### Data, Chrome, and Decoration ("Badge Soup")

- Reject decorative KPI summary rows (giant number, tiny label, meaningless delta or sparkline) that lack a timeframe, benchmark, or linked user decision.
- Curb badge inflation (`NEW`, `BETA`, `PRO`, `AI`, pill tags above every heading, pills on every row). Reserve badges for filters, counts, or actionable state changes.
- Remove pulsing or static "LIVE" status dots on non-streaming surfaces.
- Reject cookie-cutter macro-templates ("centered hero -> 3 identical feature cards -> alternating rows -> CTA" or "4 KPI cards -> 2 equal charts -> table") when the screen is a work surface.

### Motion and State Coverage

- Reject `transition: all`, bouncy or elastic easing on utilitarian controls, and hover-lift effects on non-interactive cards. Tie motion to state changes and respect `prefers-reduced-motion`.
- Reject happy-path-only designs. Account for empty, loading, error, permission-gated, dirty/unsaved, long-text overflow, and narrow-viewport states.

## Repo Grounding

Inspect the repository before writing the plan.

Use fast local search (`rg`, `rg --files`, or repository index tools) to locate:

- Visible text from the screenshot.
- Owning route, page, and component files.
- Design tokens, theme configuration, stylesheets, and shared UI primitives.
- Existing unit, integration, system, and E2E tests.
- Product, architecture, design, and compliance docs that constrain the surface.
- Backend, API, and domain files that determine what data and actions actually exist.

Read local `AGENTS.md` and UI or design-system docs before proposing changes. Reuse existing design tokens and components first. Propose a new primitive only when existing components cannot satisfy the requirement, and state why.

Separate findings into:

- Known implemented frontend and backend capability.
- Missing backend or data capability.
- Missing validation or test proof.
- Genuine product or design ambiguity that cannot be answered from the repository.

Do not leave "open questions" that can be answered by reading the repository.

## Plan Document Requirements

Place the plan where repository conventions put planning docs. Inspect existing docs directories first if unsure.

Include:

- Status, owner, and created date.
- Problem statement tied to the screenshot and route.
- Current implementation files, design tokens/components, and tests.
- "What is wrong" section with numbered structural, UX, and anti-slop failures.
- Repository findings and resolved scope.
- Design direction and token constraints (reused tokens/primitives versus deliberate additions).
- Target user flow.
- Concrete information architecture and layout specification.
- Small, executable implementation slices.
- Automated testing and browser visual QA plan.
- Resolved questions and real remaining unknowns.
- Definition of done.

Keep slices small enough to execute independently. Do not mix visual redesign with backend, validation, or workflow changes unless the dependency is explicit.

## Concrete Layout Requirements

Specify the replacement layout in detail:

- Desktop structure (region proportions, grid or split behavior, scroll ownership).
- Tablet and mobile behavior (stacking, drawers, sticky actions, overflow handling).
- Above-the-fold requirements at desktop and mobile viewports.
- Primary, secondary, and destructive action placement.
- What each region contains.
- What each region must not contain.
- Selection and active-object behavior (when applicable).
- Required states: empty, loading, error, dirty/unsaved, saved/submitted, disabled/blocked, and long-text truncation.

Match the layout archetype to the screen's job instead of forcing one template:

- **Builder or editor**: use an object-canvas-inspector layout (library/nav rail, dominant center canvas with direct selection, contextual inspector) unless the repo uses a stronger established pattern.
- **Workspace or analytics dashboard**: lead with the primary work surface, chart, or data table; cut decorative KPI padding and nested card frames.
- **List, table, or CRUD view**: use a scannable table or master-detail split with clear filters, inline or drawer editing, and tabular numeric alignment.
- **Form or settings view**: group fields with spacing and headings instead of nested cards, pair inline validation with a predictable save/discard bar.
- **Marketing or landing page**: use varied section rhythm grounded in real product evidence, never the default hero -> 3-card grid -> CTA template. Bleed or asymmetrically compose photos and product visuals instead of placing them in bordered or drop-shadowed boxes.

Include a compact text wireframe when it removes spatial ambiguity.

## Pre-Emit Anti-Slop Gate

Check the draft plan before saving or returning it. Fix any failure before output:

- **No swapped slop**: zero nested card soup, uniform decorative card grids, unrequested purple/neon gradients, decorative KPI rows, badge inflation, fake "LIVE" dots, icon-tile spam, or (on marketing/showcase pages) bordered/drop-shadowed image boxes.
- **Grounded tokens**: every color, font, and component maps to existing repo tokens/primitives or cites a justified exception.
- **Viewport discipline**: primary content and the primary action sit above the fold without vertical bloat.
- **Complete states**: empty, loading, error, long-text overflow, and responsive layouts are specified.
- **Root causes resolved**: every numbered failure in "What is wrong" maps to a concrete structural change, not a relabeled copy of the old UI.

## Acceptance Criteria

Require automated proof matched to scope, plus mandatory visual proof.

### Automated Proof

- Functional changes: add or update E2E/browser tests for changed user behavior and system/integration tests when hitting real runtime paths, plus repo lint, type-check, build, and format checks.
- Styling-only changes: follow repository test scope. Do not add functional tests that freeze incidental CSS values (colors, gradients, shadows, exact spacing, or animation durations) unless required by an accessibility or explicit user contract.

### Visual Proof (Mandatory Gate)

- Open the real local route in a browser, not a static mock.
- Capture a desktop screenshot at a standard width.
- Capture screenshots of key interaction and edge states (selected object, open inspector/drawer, empty or error state as relevant).
- Capture tablet and mobile screenshots, or explicitly document why responsive work is out of scope.
- Audit rendered screenshots against the Anti-Slop Audit checklist and every numbered failure in "What is wrong" (contrast, clipping, horizontal overflow, hierarchy, container restraint).
- Include screenshot paths in the final report.
- Treat visual review as a hard acceptance gate. Passing tests is not sufficient if the screenshot still shows the old failure mode or introduces AI slop.

Explicitly reject implementations that preserve the old failure mode under new labels.

## Output Style

Write the plan as an actionable engineering and design artifact, not a mood board.

Use concrete language:

- "Replace the 4-card KPI strip with a single header bar showing run status, last updated timestamp, and the primary Run action."
- "Make rows in the center table selectable so clicking a row populates the contextual right inspector."
- "Remove inner card borders from filter groups; separate groups with 16px vertical spacing and section headings."

Avoid weak language:

- "Improve the layout."
- "Make it more intuitive."
- "Use modern card styling."
- "Polish the UI."

If the user asks only for critique, answer with grounded findings (structural and anti-slop) and concrete fixes without writing a plan file. If the user asks for a reusable plan or docs artifact, write the file.
