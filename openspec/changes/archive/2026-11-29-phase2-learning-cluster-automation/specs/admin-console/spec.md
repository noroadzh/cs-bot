# Spec Delta

## ADDED Requirements

### Requirement: Learning page shows auto-cluster status

The tenant `/learning` page MUST show whether scheduled clustering is enabled and the timestamp of the last successful auto-cluster run when available, without requiring the operator to trigger a manual cluster first.

#### Scenario: Status visible on load

- **WHEN** an authenticated operator opens `/learning`
- **THEN** the page displays auto-cluster enabled/disabled from the learning status API
