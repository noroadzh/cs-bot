# Spec Delta

## ADDED Requirements

### Requirement: Durable learning review queue

The learning review queue MUST persist cluster key, sample questions, suggested answer, risk, and status (`queued` or `ingested`) so operators can list and approve after process restart. Clustering and ingest MUST stay off the realtime QA path (R-8). High-risk clusters MUST remain `queued` even when auto-learning is on.

#### Scenario: Queue survives restart

- **WHEN** an operator runs clustering and some clusters remain queued
- **THEN** a subsequent `GET /admin/learning/queue` after service restart still returns those queued items

#### Scenario: Approve persists ingested status

- **WHEN** an authenticated operator approves a queued cluster
- **THEN** the cluster leaves the queued list, knowledge ingest runs through the existing FastGPT proxy, and an audit row is written

#### Scenario: Cluster does not block QA

- **WHEN** clustering runs while the bot is answering a live group question
- **THEN** clustering MUST NOT run inside the inbound message pipeline and MUST NOT take the import lock away from a higher-priority live path beyond existing R-8 import deferral
