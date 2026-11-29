# Spec Delta

## ADDED Requirements

### Requirement: Archive operations page shows ingest outcomes and guidance

The tenant admin-web `/archive` page MUST show not only pull enablement and job rows, but also the latest archive ingest outcome, including source, job id or reuse result, message count, latest non-secret error code, and the next recommended operator action.

The page MUST distinguish at least: successful new enqueue, reused existing job, pull disabled, callback/signature failure, and SDK auth failure.

#### Scenario: Archive page shows successful enqueue

- **WHEN** an authenticated operator opens `/archive` after a successful pull or admin ingest
- **THEN** the page shows the latest success result and links that result to the visible import job list

#### Scenario: Archive page shows reuse outcome

- **WHEN** the latest archive batch reused an existing import job
- **THEN** the page explains that the batch was deduplicated/reused instead of presenting it as a silent no-op

#### Scenario: Archive page shows actionable failure guidance

- **WHEN** the latest pull or callback failed with a known archive error code
- **THEN** the page surfaces the code and a next-step hint such as checking SDK credentials, callback signature, or retrying pull
