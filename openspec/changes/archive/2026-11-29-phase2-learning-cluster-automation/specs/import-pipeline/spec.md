# Spec Delta

## ADDED Requirements

### Requirement: Scheduled miss clustering

The system MUST support a configuration switch that enables a scheduled job to cluster recent miss questions into the durable learning review queue. The job MUST reuse the same clustering and enqueue path as the admin cluster API, MUST run outside the inbound QA pipeline (R-8), and MUST NOT auto-ingest high-risk clusters. When the switch is off, only manual clustering runs.

#### Scenario: Cron enqueues queued clusters

- **WHEN** auto-cluster is enabled and the schedule fires with recent unresolved misses
- **THEN** low/high-risk clusters are written to the durable queue using the shared cluster path and high-risk items remain queued

#### Scenario: Auto-cluster disabled is a no-op

- **WHEN** the auto-cluster switch is off and the schedule fires
- **THEN** the job does not mutate the learning queue

### Requirement: Light question normalization before clustering

Before computing a cluster key, the system MUST normalize each question by trimming, lowercasing, removing punctuation/whitespace noise, and applying a small fixed synonym map (for example mapping 如何/怎样 to 怎么). Clustering MUST use the normalized form for the key while preserving original sample questions for operator review.

#### Scenario: Synonym questions share a cluster

- **WHEN** misses include 「如何退款」 and 「怎么退款啊」
- **THEN** clustering places them in the same cluster key for review
