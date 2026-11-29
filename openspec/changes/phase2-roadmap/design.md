# Design

## Context

See `proposal.md` for motivation. Current repo state already closes `M1-M11`, and many historical “phase 2” ideas have either been merged into current specs or delivered as archived changes. The remaining problem is not missing code structure, but missing program structure: there is no approved decomposition for the next wave of work.

This change therefore acts as a roadmap contract, not as a behavior change. It must remain spec-free (`skip_specs: true`) so later implementation changes can own the actual requirement deltas.

## Goals / Non-Goals

**Goals:**
- Define a stable phase-2 decomposition that matches the current spec/code baseline.
- Establish milestone ordering so future changes stay reviewable and archiveable.
- Identify the first executable batch and its artifact sequence.

**Non-Goals:**
- Changing runtime behavior or API contracts directly.
- Renumbering modules into `M12/M13`.
- Folding all future phase-2 work into one umbrella implementation plan.

## Decisions

### Decision: Use milestone lanes instead of new module numbers

Phase 2 will be expressed as three milestone lanes:
- Commercial loop
- Operations loop
- AI and compliance loop

Why:
- Existing specs are already organized by capability, not by “phase 2 module number”.
- New numbering would create a second classification system that conflicts with `M1-M11`.
- Milestone lanes let multiple existing capabilities evolve together without inventing fake module boundaries.

Alternative considered:
- Add formal `M12/M13` modules. Rejected because the current code/spec inventory does not use those boundaries and they would blur existing ownership.

### Decision: Keep roadmap as a documentation-only change

The roadmap change sets `skip_specs: true` and carries only proposal/design/tasks.

Why:
- No externally observable behavior changes happen in this change.
- Spec deltas should stay attached to the executable change that introduces them.

Alternative considered:
- Add synthetic roadmap specs. Rejected because they would dilute OpenSpec’s purpose as behavior contract.

### Decision: Start with the commercial loop

The first executable batch is the commercial loop: self-serve registration, trial/activation handoff, order state governance, payment-driven provision/renew, and minimum operator fallback.

Why:
- It is the shortest path to customer-visible revenue flow.
- It reuses the most mature current surface: `self-serve`, `billing`, `tenant-registry`, and platform console billing pages.
- It keeps the first batch bounded while still cutting across the full sellable path.

Alternative considered:
- Start with operations loop. Rejected because it improves internal efficiency before commercial closure.
- Start with AI/compliance loop. Rejected because it deepens value after acquisition, not before it.

## Risks / Trade-offs

- [Roadmap too abstract] → Mitigation: immediately pair this roadmap with a concrete first-batch executable change.
- [Future changes ignore milestone boundaries] → Mitigation: require later changes to cite this roadmap change in their proposal/design context.
- [Commercial loop still balloons in scope] → Mitigation: explicitly defer RBAC deepening, learning automation, and GPU/k8s work out of the first batch.
