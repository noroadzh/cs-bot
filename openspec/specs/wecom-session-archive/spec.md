# wecom-session-archive Specification

## Purpose

企微会话存档专用拉取/回调：凭证、cursor、验签与群消息回调隔离，产出可入 import 的规范化消息。

## Requirements

### Requirement: Isolated archive client

Session-archive HTTP/SDK IO MUST use a dedicated archive client path and MUST NOT share the group-message `WecomClient` send/callback surface. Credentials and enable flags MUST come from environment via ConfigService.

#### Scenario: Pull disabled is a no-op

- **WHEN** archive pull is disabled or SDK secrets are missing
- **THEN** scheduled pull does nothing and operator-triggered pull returns `{ errCode: 'ARCHIVE_PULL_DISABLED' }` while admin push ingest remains available

### Requirement: WeCom archive pull and callback

The system MUST support scheduled SDK pull and optional signed WeCom archive callbacks. Both MUST normalize to the same message shape as admin ingest and enqueue import jobs via the existing create path. Pull MUST be single-flight per tenant/cursor, deferrable under import backpressure (R-8), and idempotent on `msgId` / source hash.

#### Scenario: Scheduled pull enqueues import

- **WHEN** the archive pull worker runs and the SDK returns new messages
- **THEN** messages are normalized and enqueued as import jobs without synchronous full parse on the pull tick

#### Scenario: Callback verifies and enqueues

- **WHEN** a WeCom archive callback delivers a signed payload
- **THEN** the system verifies signature, maps to archive messages, and enqueues via the same path as admin ingest

#### Scenario: Duplicate msgId reuses job

- **WHEN** a batch contains message ids already ingested for the same source hash
- **THEN** the system indicates reuse and does not create a second import job for that source

#### Scenario: SDK auth failure

- **WHEN** SDK auth or decrypt fails
- **THEN** the worker does not advance the cursor and operator-triggered pull surfaces `{ errCode: 'ARCHIVE_SDK_AUTH_FAILED' }`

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
