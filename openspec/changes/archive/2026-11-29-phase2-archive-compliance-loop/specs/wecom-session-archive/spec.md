# Spec Delta

## ADDED Requirements

### Requirement: Archive ingest state is operator-visible

The archive pull and callback path MUST preserve operator-visible state for the most recent ingest attempts, including source (`pull`, `callback`, or `admin ingest`), whether a new import job was created or an existing job was reused, the job id when present, and the latest non-secret error code. This state MUST survive process restart.

#### Scenario: Pull success records ingest result

- **WHEN** a manual or scheduled pull enqueues archive messages
- **THEN** operators can query the latest result with source, job id, count, reuse flag, and timestamp

#### Scenario: Callback reuse remains visible

- **WHEN** a signed callback batch maps to an already ingested source hash
- **THEN** the reported archive state marks the batch as reused instead of implying a fresh import job was created

#### Scenario: Latest error remains visible

- **WHEN** SDK auth, decrypt, or callback verification fails
- **THEN** the latest archive state preserves the corresponding error code without advancing the cursor on failed pull attempts
