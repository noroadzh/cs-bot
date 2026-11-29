# Design

## Context

See `proposal.md`. Current code already has:

- `LearningService` clustering + approve + `learning_audit`
- Tenant pages `/learning`, `/quality`, dashboard stats
- Durable `quality_inspection` rows and webhook cooldown

Gaps: `lastQueue` is in-memory; clustering is a manual POST; dashboard has no duty counts; quality page is a manual sample form without an open-breach summary.

## Goals / Non-Goals

**Goals:**
- Persist the learning review queue across restart.
- Make open quality breaches queryable for operators.
- Surface both as duty items on the tenant dashboard.

**Non-Goals:**
- ML/embedding clustering, k8s GPU, OAuth, archive SDK swap, live payment.
- Running cluster inside the wecom callback / QA orchestrator (violates R-8).
- Auto-acknowledge of quality breaches without an explicit operator or under-threshold sample.

## Decisions

### Decision: Persist learning queue next to learning_audit

Add a `learning_queue` table (tenant-scoped) written on cluster/approve. `GET /admin/learning/queue` reads the table, not `lastQueue`.

Why: audit already uses PG; operators need the same durability. Memory fallback only if PG is down (same pattern as audit).

Rejected: Redis-only queue — miss/audit are already in PG and export lives there.

### Decision: Clustering remains an explicit admin action (plus optional cron later)

Batch 1 keeps `POST /admin/learning/cluster` as the producer. Do not cluster on every miss write.

Why: miss writes are on the hot-adjacent async path; prefix clustering over N days of questions is a batch job. A later cron can call the same service method.

### Decision: Open quality breaches are a derived summary, not a new lifecycle product

Compute open breaches from persisted inspections (latest sample per rule over threshold, or explicit ack column if needed). Expose on the existing inspections GET (e.g. `openBreaches` field) rather than a new microservice.

Rejected: only webhook — operators without OPS_WEBHOOK_URL currently see nothing actionable.

### Decision: Dashboard composes existing admin APIs

Dashboard fetches queue count + open-breach count (new fields or tiny summary endpoints). Do not duplicate learning/quality tables on the dashboard beyond counts and links.

## Risks / Trade-offs

- [Queue table duplicates audit] → Mitigation: queue is current work items; audit is history; approve moves one row and writes audit.
- [Cluster key collisions from 4-char prefix] → Mitigation: keep existing key algorithm in batch 1; persist `questions` JSON so operators can still see samples.
- [Quality ack semantics underspecified] → Mitigation: under-threshold later sample clears the rule; optional POST ack can wait if under-threshold is enough for tests.
