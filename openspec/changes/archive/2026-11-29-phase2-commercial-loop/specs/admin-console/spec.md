# admin-console Specification Delta

## ADDED Requirements

### Requirement: Commercial progress billing console

The platform (or dedicated self-serve) admin-web surface MUST treat registration, payment, and post-payment activation as one continuous customer journey.

`/register`, `/billing`, and `/billing/orders/:id` MUST surface:
- whether the tenant entered trial or requires payment
- whether an order is awaiting payment, expired, failed, refunded, or in manual review
- whether payment succeeded but activation/provisioning is still in progress

The customer UI MUST stop generic polling once an order reaches a terminal state and MUST present the next recommended action when the order needs operator follow-up or retry.

#### Scenario: Billing page shows activation pending after paid

- **WHEN** a first-purchase order is already paid but activation is still provisioning
- **THEN** the Billing UI shows payment success plus activation-in-progress rather than only `paid`

#### Scenario: Billing page stops pending poll on expired

- **WHEN** an order becomes expired
- **THEN** the UI stops treating it as an in-flight payment and surfaces a retry-or-contact-support next step

### Requirement: Platform order operations page

The platform surface MUST provide a minimal operator-facing order operations view for self-serve orders. It MUST let an authenticated platform admin inspect order state and perform the approved fallback actions (`manual_review`, `failed`, `paid`, `refunded`) with a required reason.

Operators MUST NOT see this page as a replacement for broader billing back office; it is only the minimum tooling needed to close the commercial loop.

#### Scenario: Admin opens order operations view

- **WHEN** an authenticated platform admin opens the order operations view
- **THEN** the UI loads self-serve order details and shows available fallback actions

#### Scenario: Operator cannot mutate order state

- **WHEN** an authenticated non-admin operator attempts to access order fallback controls
- **THEN** the controls are hidden or denied by the API
