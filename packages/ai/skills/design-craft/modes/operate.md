# Mode: Operate (Web Apps, Dashboards, Editors & Settings)

Use this mode for product UI, dashboards, builders, settings, and modals. Familiar controls, clear task hierarchy, density matched to frequency of use, and zero marketing fluff.

## Mode Hard Bans (Automatic Fail)

Absence of AI slop is necessary, not sufficient—never ship bare-wireframe or lazy agent UI:

- **Plain-text status dumps**: Distinct states (success, warning, blocked, skipped) rendered as identical plain text with no semantic color, icons, or visual weight so a user cannot tell what passed vs. failed at a glance.
- **Split-across-a-chasm key-value rows**: Short labels pinned far-left and values pinned far-right across a wide empty void (`>300px` blank gap) with no dividers, grouping, or compact container.
- **Flat, unanchored modals & dead-end actions**: Identical-size headings, raw-looking state strings, or a blocking error telling the user to fix something elsewhere with no direct link/action while the primary CTA only retries the blocked state.
- **Unstyled field walls & lopsided dead space**: Vertical dumps of raw inputs/rows with no grouping or rhythm, huge empty voids on desktop, or stretched cards that are mostly whitespace.
- **Kill question**: *"Would a generic AI prompt produce this exact layout without seeing the rest of the product? Would a demanding designer call this lazy or unfinished?"* If yes, rework it before shipping.

## Utilitarian Layout & Craft

- **Match layout to task**:
  - Builders/editors: object-canvas-inspector layout with direct selection.
  - Dashboards: lead with the primary work surface, chart, or data table; cut decorative KPI padding.
  - Lists/tables/CRUD: scannable table or master-detail split, clear filters, `tabular-nums` on aligned numbers.
  - Forms/settings: group fields with spacing and headings instead of nested cards; pair inline validation with a predictable save/discard bar.
- **High-frequency motion**: Keyboard and frequent actions (`100+` times/day) get `0ms` or imperceptible transitions. Modals, drawers, and popovers stay crisp (`< 300ms`).
- **Actionable state cues**: Pair semantic color with icons/labels so status, blockers, validation, unsaved edits, and the next action are unmistakable.

## Mode Audit (Run in Checkpoint B)

- Bare / wireframe / lazy UI (fails squint test, plain-text status dumps with no semantic color/icons, split-across-a-chasm key-value rows across `>300px` empty void, unstyled field walls, or flat modals with dead-end retry CTAs)? `PASS/FAIL`
- Marketing fluff or decorative KPI cards displacing the primary work surface? `PASS/FAIL`
