# Spec Delta

## ADDED Requirements

### Requirement: Open quality breaches are queryable

When a quality sample exceeds a threshold, the system MUST expose an operator-queryable open-breach summary (rule id, window, latest inspection id, first-seen time) without raw conversation text. Closing or cooldown-only webhook suppression MUST NOT hide the latest persisted sample from history queries.

#### Scenario: Open breaches after threshold

- **WHEN** a sample exceeds a configured threshold
- **THEN** `GET /admin/archive/quality-inspections` or a dedicated summary field includes that rule as an open breach until a later sample for the same rule is under threshold or an operator acknowledges it

#### Scenario: No raw chat in duty summary

- **WHEN** an operator fetches open quality breaches
- **THEN** the payload contains hashed or numeric metrics and rule ids, not question or answer text
