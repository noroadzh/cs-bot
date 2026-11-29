# Design

## Context

`LearningService` already clusters on demand and persists `learning_queue`. Option C adds: (1) `@Cron` scheduler calling the same path; (2) cheap text normalization before the 4-char key.

## Goals / Non-Goals

**Goals:**
- Low-peak automatic queue fill without human click.
- Synonym/noise normalization without external models.

**Non-Goals:**
- Embedding/LLM drafts, changing `AUTO_LEARNING_ENABLED` default, multi-tenant ALS.

## Decisions

### Decision: Separate switch from auto-ingest

`LEARNING_AUTO_CLUSTER_ENABLED` defaults **false** (fail-safe); enable in `.env.template` when ops want nightly queue fill. It only controls scheduled clustering into the review queue. Auto-ingest remains `AUTO_LEARNING_ENABLED` default false. Cron no-ops when false.

### Decision: Cron at 04:10 Asia/Shanghai

Avoid colliding with miss cleanup 03:30 and import cleanup 03:40. Window days: `LEARNING_CLUSTER_DAYS` default 7.

### Decision: Normalize then 4-char key

`normalizeQuestion`: NFKC, lower, strip non-letter/digit/CJK, replace 如何|怎样 → 怎么, collapse empties. Key = normalized.slice(0, 4). Keep original questions in cluster samples.

### Decision: Scheduler owns lastRunAt

`LearningClusterScheduler` records last success; status API merges with existing `autoLearningEnabled`.

## Risks

- [Cron storms on large miss tables] → Mitigation: reuse export query window; log counts; no sync parse of import.
- [Over-merging via synonyms] → Mitigation: tiny fixed map only; operators still review.
