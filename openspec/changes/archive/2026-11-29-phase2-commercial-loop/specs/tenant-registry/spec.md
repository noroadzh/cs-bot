# tenant-registry Specification Delta

## ADDED Requirements

### Requirement: Self-serve first purchase follows tenant lifecycle

Self-serve first-purchase activation MUST integrate with the tenant lifecycle. A tenant created from self-serve registration MAY remain pre-activation until trial start or paid activation succeeds, but once a first paid activation order settles the tenant MUST move through the same provisioning/serving lifecycle as operator-created tenants.

#### Scenario: Self-serve paid activation follows lifecycle

- **WHEN** a first paid activation order settles for a self-serve tenant
- **THEN** the tenant progresses through provisioning to a serving state using the normal tenant lifecycle rather than a separate hidden path

### Requirement: Self-serve renewal distinguishes non-activated tenants

Renewal triggered by self-serve billing MUST distinguish “already serving tenant” from “not-yet-activated tenant”. For already serving tenants, renew keeps using the existing extension path. For not-yet-activated tenants, the paid result MUST activate instead of only extending expiry metadata.

#### Scenario: Non-activated tenant does not only extend expiry

- **WHEN** a paid self-serve order belongs to a tenant that has never been activated
- **THEN** the system does not stop at expiry extension alone and instead continues into activation/provisioning

### Requirement: Self-serve order state exposes activation progress

Self-serve registration and billing MUST expose a full commercial path covering registration, optional free trial, first-purchase activation, renewal, timeout/expiry, and minimum operator fallback.

The customer-visible order state returned by self-serve APIs MUST be rich enough to distinguish:
- waiting for payment
- payment succeeded but activation still running
- payment succeeded and activation completed
- order failed / expired / manual review / refunded

#### Scenario: Order state exposes activation progress

- **WHEN** a first-purchase order is already paid but activation is still provisioning
- **THEN** customer polling can distinguish that payment succeeded while activation remains in progress

#### Scenario: Expired unpaid order no longer looks pending

- **WHEN** an unpaid self-serve order reaches the configured timeout
- **THEN** the control plane returns an expired state instead of leaving the customer in indefinite polling
