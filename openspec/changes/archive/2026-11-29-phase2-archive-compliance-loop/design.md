# Design

## Context

See `proposal.md` for motivation. The current code already has the core archive ingest path in `apps/adapter/src/archive/archive.service.ts` and the tenant operations page in `apps/admin-web/src/pages/tenant/ArchivePage.tsx`, but both are still biased toward transient runtime state: jobs, latest pull state, and ingest outcomes largely live in memory and are only partially visible to operators. The next batch should deepen traceability and operator guidance without changing the asynchronous ingest architecture or reopening unrelated AI UX work.

## Goals / Non-Goals

**Goals:**
- Make archive ingest outcomes durable and queryable across restart.
- Expose archive-originated import job metadata that helps operators explain reuse, dedupe, and enqueue results.
- Upgrade `/archive` into an operator-facing compliance surface that explains both current state and next steps.

**Non-Goals:**
- Rebuilding import parsing or learning review flows.
- Introducing synchronous parse/import into pull or callback handlers.
- Covering generic feedback/clarification or broader AI answer governance in this batch.

## Decisions

### Decision: Persist archive ingest state as archive-owned operational data

Persist the latest archive ingest outcome and recent job-facing metadata in the archive/control-plane path rather than relying on in-memory arrays alone.

Why:
- Operators need restart-safe state.
- Archive state is a control-plane operational concern, not tenant QA business logic.

Alternative considered:
- Keep everything in memory and only improve UI copy. Rejected because it still fails restart and cannot support reliable audit/explanation.

### Decision: Reuse import job ids and source hashes as the traceability spine

Archive ingest will keep using `ImportJobService.createFromFile`, but the returned job/reuse outcome becomes first-class metadata in archive APIs and UI.

Why:
- It avoids a parallel ingest pipeline.
- It preserves existing dedupe semantics while making them visible.

Alternative considered:
- Add a separate archive-job system disconnected from import jobs. Rejected because it would duplicate lifecycle and confuse operators.

### Decision: Extend `/archive` rather than create a new operator page

The tenant console keeps `/archive` as the single place for pull state, latest ingest outcome, and linked import jobs.

Why:
- Existing navigation and auth are already in place.
- The operator mental model stays simple: one page for archive operations.

Alternative considered:
- Split state/detail/history across multiple pages. Rejected because the batch is too small to justify new navigation.

## Risks / Trade-offs

- [Archive state schema may overlap with import metadata] → Mitigation: keep archive operational state minimal and treat import job records as the source for parsing/review lifecycle.
- [UI guidance becomes brittle if error vocabulary grows] → Mitigation: map only known archive error codes to hints and fall back to generic retry/support text.
- [Durable state may tempt synchronous processing] → Mitigation: keep API contracts centered on enqueue/result visibility, not parse completion.
