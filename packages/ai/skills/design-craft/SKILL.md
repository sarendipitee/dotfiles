---
name: design-craft
description: >-
  Anti-slop visual and interaction design skill for websites, landing pages,
  product UI, dashboards, documentation, and portfolios. Enforces concrete
  pre-edit planning, hard visual bans, neighbor-matching restraint, honest copy,
  and a mandatory post-screenshot ban audit. Use when designing, building,
  redesigning, simplifying, or reviewing any user interface.
---

# Design Craft

Design interfaces with restraint, clarity, and real subject-matter fit instead of AI-generated templates. Rules read once and forgotten 40 tool calls later do nothing—follow the **Two Mandatory Checkpoints** below on every UI task.

## 1. Two Mandatory Checkpoints (Never Skip)

### Checkpoint A — Pre-Edit Plan (emit before editing UI code)
Write a compact 5-line plan right before editing:
1. **Mode & scope**: `Persuade` / `Operate` / `Read` / `Experience`, and `Refine` (existing system) vs. `New`.
2. **Neighbor match** (for edits inside an existing site/app): What adjacent sections/screens actually use for surfaces, typography, spacing, and chrome. Match their restraint—do not invent a foreign mini-app inside one section.
3. **Single layout move**: One clear composition for the section/screen. Name the actual structure (e.g., "asymmetric 2-column split with unframed product capture"), never slop-poetry ("obsidian proof dossier", "instrument bezel").
4. **Copy vocabulary**: Customer-facing words only; list any internal/backend terms you are explicitly translating or cutting.
5. **Explicitly omitted**: Specific chrome you are leaving out (no eyebrows, no `01/02/03`, no pill badges, no extra bottom grid).

### Checkpoint B — Post-Screenshot Ban & Craft Audit (mandatory after rendering)
After capturing the rendered screenshot(s), **re-read Section 2 below** and explicitly check every ban item and bare-UI check (`PASS` / `FAIL`) against the actual pixels—never write vague self-praise ("strong visual hierarchy", "clean and functional", "bespoke authority"). **Passing the Hard Bans does NOT pass a bare, unstyled, or mediocre screen:**
- Eyebrows / ALL-CAPS kickers above headings? `PASS/FAIL`
- Decorative numbers (`01 / 02 / 03`)? `PASS/FAIL`
- Middle-dot metadata chains (`A · B · C`) or pill/tag soup? `PASS/FAIL`
- Accent stripe down one side of a box (`border-left` / `inset 3px 0 0`)? `PASS/FAIL`
- Fake bezel / header bar / box-in-box wrapping a screenshot? `PASS/FAIL`
- Multiple stacked patterns crammed into one section? `PASS/FAIL`
- Internal code/schema/infra jargon in customer-facing copy? `PASS/FAIL`
- Bare / wireframe / lazy UI (fails squint test, plain-text status dumps with no semantic color/icons, split-across-a-chasm key-value rows across `>300px` empty void, unstyled field walls, or flat modals with dead-end retry CTAs)? `PASS/FAIL`

**Any `FAIL` = delete or rework it and re-screenshot before replying.** If no browser is available, run the same check on your rendered JSX/HTML and mark findings as `inferred`.

## 2. Hard Bans (Zero Exceptions — Any Match Fails the Build)

- **No eyebrows / ALL-CAPS kickers above headings** (`AUDIT LEDGER`, `SECURITY`, `FEATURES`). Let the heading carry its own weight.
- **No decorative section/item numbers** (`01`, `02`, `03`, `01 / 04`) unless the content is a real ordered sequence.
- **No template micro-chrome**: No middle-dot metadata chains (`A · B · C`, `Actor · Role · Outcome`), `WORD — fragment` labels, arrows appended to every button label, pulsing `"LIVE"` dots, or decorative pill/status badges (`Fail-closed`, `NEW`, `PRO`).
- **No accent stripes down one side of a box** (`border-left: 3px`, `inset 3px 0 0`).
- **No fake bezels, tool costumes, or box-in-box framing**: Never wrap a product screenshot inside a dark rounded card with a fake top bar, status pill, or terminal/cockpit chrome. Let real product UI or photography sit cleanly on the surface.
- **No stacked multi-pattern sections or card soup**: One section = one job and one layout rhythm. Never stack a link bar + interactive tabbed box + 4-column feature grid in the same section. No uniform grids of identical icon+heading+blurb cards; no nested cards.
- **No internal engineering jargon in customer copy**: Never leak database, schema, or infra names (`PostgreSQL`, `AuditEvent`, `Cedar`, `Fail-closed`, `Correlation ID`, `RLS`) into Persuade/marketing copy unless developers are literally buying that stack.
- **No bare-wireframe or lazy agent UI** (absence of AI slop is necessary, not sufficient):
  - **Plain-text status dumps**: Distinct states (success, warning, blocked, skipped) rendered as identical plain text with no semantic color, icons, or visual weight so a user cannot tell what passed vs. failed at a glance.
  - **Split-across-a-chasm key-value rows**: Short labels pinned far-left and values pinned far-right across a wide empty void (`>300px` blank gap) with no dividers, grouping, or compact container.
  - **Flat, unanchored modals & dead-end actions**: Identical-size headings, raw-looking state strings, or a blocking error telling the user to fix something elsewhere with no direct link/action while the primary CTA only retries the blocked state.
  - **Unstyled field walls & lopsided dead space**: Vertical dumps of raw inputs/rows with no grouping or rhythm, huge empty voids on desktop, or stretched cards that are mostly whitespace.
  - **Kill question**: *"Would a generic AI prompt produce this exact layout without seeing the rest of the product? Would a demanding designer call this lazy or unfinished?"* If yes, rework it before shipping.
- **No slop-poetry rationalization**: Naming a generic dark tab-card an "obsidian instrument bezel" or "architectural control rail" does not make it bespoke. Judge only what is visible in the pixels.
- **No AI default styling**: No purple/indigo gradients, neon cyan/violet dark-mode walls, unsolicited dark mode, frosted glass/blur, glowing halos, hard zero-blur drop shadows, or emoji/Unicode glyphs as UI icons.
- **No fabricated proof**: Never invent testimonials, metrics, customer counts, logos, or unverified claims.

## 3. Modes & Existing-System Restraint

Pick one mode per screen/section; do not flatten them into one look:
- **Persuade** (landing pages, marketing): Plain customer language, one headline naming what it is and for whom, concrete facts, real product UI or real photography, varied section rhythm, one clear primary CTA.
- **Operate** (apps, dashboards, editors, settings): Familiar controls, clear task hierarchy, density matched to frequency of use, zero marketing fluff.
- **Read** (docs, guides, articles): Calm reading column (`55–75ch`), clear headings and wayfinding, nothing fighting the prose.
- **Experience** (portfolios, showcases): The work itself leads from viewport one; minimal chrome.

**Refining an existing surface (single-section or in-app edit):**
- Inspect rendered neighboring sections/screens and existing design tokens first.
- Amplify what the system already owns; match its surface, spacing, and chrome budget. Ask before introducing any new color, font, radius, or component pattern.
- **Kill question**: Would a generic AI prompt produce this same layout without seeing the rest of the site? If yes, strip the template chrome and simplify until it belongs natively to the site.

## 4. Composition, Color, Copy & Craft

- **Hierarchy & grouping**: With details blurred (squint test), the primary element, secondary element, and groups must be unmistakable. Group with proximity and whitespace first; add hairlines or subtle surface shifts only when spacing is not enough.
- **Skeleton test**: Strip the copy and decorative chrome—does the structure still carry the section? If deleting a sub-block or row makes the section clearer, delete it.
- **Typography & color**: Use 1–2 intentional typefaces (max `3–4` sizes and `2–3` weights per viewport). On new builds, choose `4–6` named colors (ground, surface, ink, primary accent, semantic); use the primary accent on `<= 4` elements per viewport. Meet `>= 4.5:1` body text and `>= 3:1` large text / UI control contrast.
- **Copy**: Say each idea once. If the heading states the point, cut the redundant intro paragraph and helper text. Name controls by outcome (`"Save changes"`, `"Delete project"`), not generic verbs (`"Submit"`).
- **Motion**: Keyboard and frequent actions (`100+` times/day) get `0ms` or imperceptible transitions. Modals, drawers, and popovers stay crisp (`< 300ms`), with exits faster than entrances. No scroll-reveal gimmicks or idle loops; honor `prefers-reduced-motion`.
- **Reality & resilience**: Check real product states (hover, focus-visible, disabled, loading, empty, error), long text / unbreakable strings, mobile (`320–390px`) + desktop (`1440px`) + `200%` zoom with zero horizontal overflow or clipped controls.
