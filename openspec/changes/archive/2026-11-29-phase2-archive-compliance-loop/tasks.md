# Tasks

## 1. Close the roadmap boundary

- [x] 1.1 Verify `phase2-roadmap` is documentation-only (`skip_specs: true`) and archive it under `openspec/changes/archive/`

## 2. Archive ingest durability and APIs

- [x] 2.1 Persist archive ingest state and latest outcome metadata in `src/archive/`, then verify focused archive service tests cover success, reuse, and known error paths
- [x] 2.2 Extend archive APIs to return durable latest outcome + linked job metadata for pull/callback/admin ingest, then verify controller/service tests cover the response contract

## 3. Import traceability and tenant operations UI

- [x] 3.1 Expose archive-originated import job metadata needed by operators, then verify the relevant import/archive tests prove new-vs-reused visibility
- [x] 3.2 Upgrade tenant `/archive` UI to show ingest outcomes, failure guidance, and job linkage, then verify Vitest covers success, reuse, and actionable failure states

## 4. Verification and close-out

- [x] 4.1 Run focused backend tests for archive/import behavior and verify they pass
- [x] 4.2 Run focused admin-web `/archive` tests and verify they pass
- [x] 4.3 Run `openspec validate --change phase2-archive-compliance-loop` and verify proposal/specs/design/tasks are ready for implementation

## Workflow follow-up

- Sync delta specs into `openspec/specs/` and archive the change only after implementation and verification complete.
