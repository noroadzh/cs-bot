# Spec Delta

## ADDED Requirements

### Requirement: Tenant dashboard shows operations duty items

The tenant `/` dashboard MUST show current operations duty counts: pending learning-queue items and open quality breaches, each with a link to `/learning` or `/quality`. Existing hit-rate statistics MUST remain.

#### Scenario: Dashboard shows pending learning count

- **WHEN** an authenticated operator opens the tenant dashboard and the learning queue has queued clusters
- **THEN** the page displays the queued count and links to `/learning`

#### Scenario: Dashboard shows open quality breaches

- **WHEN** open quality breaches exist
- **THEN** the dashboard displays the breach count and links to `/quality`

### Requirement: Learning page uses durable queue

The tenant `/learning` page MUST load `GET /admin/learning/queue` as the source of pending reviews and MUST NOT imply the queue is empty solely because clustering has not been run in this browser session.

#### Scenario: Learning page after reload

- **WHEN** queued clusters exist in durable storage and the operator refreshes `/learning`
- **THEN** the table still lists those clusters with suggested answers and approve actions
