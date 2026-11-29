# Tasks

## 1. Freeze the commercial-loop contract

- [x] 1.1 Write the proposal for `phase2-commercial-loop` and verify it names `self-serve-commerce` plus the modified capabilities `tenant-registry`, `admin-console`, and `platform-audit`
- [x] 1.2 Add the `self-serve-commerce` spec and verify it covers registration, explicit order states, first-purchase activation, renewal, operator fallback, and customer polling
- [x] 1.3 Add delta specs for `tenant-registry`, `admin-console`, and `platform-audit` and verify each one describes the commercial-loop behavior it owns without duplicating unrelated phase-2 scope

## 2. Lock the implementation approach

- [x] 2.1 Write `design.md` for the commercial loop and verify it explains why activation and renewal share one paid-event flow but diverge in consequence
- [x] 2.2 Confirm the design leaves RBAC deepening, learning automation, GPU/k8s, and broad compliance work out of this batch and verify those exclusions are explicit

## 3. Prepare execution artifacts

- [x] 3.1 Write `.cursor/plan/phase2-commercial-loop.md` and verify it turns this change into a bounded multi-task implementation plan rooted in current `src/platform/` and platform admin-web files
- [x] 3.2 Run `openspec status --change phase2-commercial-loop` and verify proposal, specs, design, and tasks are all recognized as ready for implementation planning
- [x] 3.3 Run `openspec validate --change phase2-commercial-loop` and verify the change passes schema validation

## Workflow follow-up

- [x] Implementation from `.cursor/plan/phase2-commercial-loop.md` (Tasks 1–4) complete; verification logged in the plan.
- Archive this change only after the commercial loop implementation and verification are complete (pending user confirm).
