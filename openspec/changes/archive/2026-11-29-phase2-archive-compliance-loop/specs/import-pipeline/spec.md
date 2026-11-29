# Spec Delta

## ADDED Requirements

### Requirement: Archive ingest jobs expose compliance-facing metadata

Import jobs created from session-archive ingest MUST expose enough metadata for operators to trace the compliance path of a batch, including archive source kind, whether the batch created a new job or reused an existing one, the normalized message count, and the last enqueue outcome visible from archive operations APIs/UI.

#### Scenario: Archive batch creates a new job

- **WHEN** an archive pull or callback produces a previously unseen batch
- **THEN** the resulting import job metadata identifies it as archive-originated and reports a fresh enqueue outcome

#### Scenario: Archive batch reuses an existing job

- **WHEN** a later archive ingest hits an already known source hash
- **THEN** operators can see that the batch reused an existing import job rather than assuming it was silently dropped

#### Scenario: Archive batch blocked or failed

- **WHEN** archive ingest cannot enqueue because of validation or upstream error
- **THEN** the archive-visible outcome reports the blocked/failed state without requiring operators to inspect raw logs
