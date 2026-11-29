# platform-audit Specification Delta

## ADDED Requirements

### Requirement: Commercial loop billing order audit entries

Control-plane commercial-loop actions MUST audit more than automatic settlement. In addition to webhook/mock settlement, the audit trail MUST cover self-serve order creation, order expiry, and operator fallback actions (`manual_review`, `failed`, `paid`, `refunded`) with order id, tenant id, channel, outcome, and reason, without storing payment credentials or full account secrets.

#### Scenario: Order creation is audited

- **WHEN** a self-serve order is created
- **THEN** an audit entry records the order id, tenant id, channel, and creation outcome

#### Scenario: Operator fallback is audited

- **WHEN** an operator manually moves an order to `manual_review`, `failed`, `paid`, or `refunded`
- **THEN** an audit entry records the actor, reason, order id, tenant id, and resulting outcome

#### Scenario: Order expiry is audited

- **WHEN** an unpaid order expires by timeout handling
- **THEN** an audit entry records that expiry outcome for the affected order
