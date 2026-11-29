# quality-inspection Specification

## Purpose

在线质检：持久化规则采样结果、超阈节流告警、运营可查询，与会话存档入队解耦。

## Requirements

### Requirement: Durable quality inspection records

The system MUST persist each quality inspection sample (manual admin submit, scheduled sample, or post-import sample) with rule outcomes, configured thresholds, and time window. Samples MUST NOT store raw chat question/answer text; identifiers MUST be hashed where logged.

#### Scenario: Manual sample persisted

- **WHEN** an authenticated operator submits `POST /admin/archive/quality-check` with metrics
- **THEN** a durable inspection row is stored and the response includes `inspectionId` while preserving an `alerts` array for compatibility

#### Scenario: History queryable

- **WHEN** an operator calls `GET /admin/archive/quality-inspections` with optional time/rule filters
- **THEN** the system returns paginated inspection summaries without raw conversation content

### Requirement: Threshold alerts with cooldown

When any rule exceeds its configured threshold, the system MUST emit at most one ops webhook alert per `(ruleId, window)` cooldown via the configured ops webhook. Webhook failure MUST NOT fail the inspection request.

#### Scenario: First breach alerts once

- **WHEN** a sample exceeds a threshold and cooldown has elapsed
- **THEN** one ops webhook is sent and the breach is recorded on the inspection

#### Scenario: Cooldown suppresses duplicate webhook

- **WHEN** the same rule breaches again inside the cooldown window
- **THEN** the sample is still persisted but no duplicate webhook is sent

#### Scenario: Missing webhook is non-fatal

- **WHEN** `OPS_WEBHOOK_URL` is unset or unreachable
- **THEN** inspection persistence succeeds and delivery failure is logged at WARN

### Requirement: Open quality breaches are queryable

When a quality sample exceeds a threshold, the system MUST expose an operator-queryable open-breach summary (rule id, window, latest inspection id, first-seen time) without raw conversation text. Closing or cooldown-only webhook suppression MUST NOT hide the latest persisted sample from history queries.

#### Scenario: Open breaches after threshold

- **WHEN** a sample exceeds a configured threshold
- **THEN** `GET /admin/archive/quality-inspections` or a dedicated summary field includes that rule as an open breach until a later sample for the same rule is under threshold or an operator acknowledges it

#### Scenario: No raw chat in duty summary

- **WHEN** an operator fetches open quality breaches
- **THEN** the payload contains hashed or numeric metrics and rule ids, not question or answer text
