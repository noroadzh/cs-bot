# self-serve-commerce Specification

## Purpose

定义二期第一批面向客户的商业闭环，使 SaaS 控制面能够把“注册、试用、下单、支付、首购激活、续费、失败兜底”串成一条可售、可验收、可运营的主路径。

## ADDED Requirements

### Requirement: Self-serve registration creates a commercial lead

The control plane MUST provide `POST /self-serve/register` that validates the contact email, creates or reuses a tenant-owned self-serve lead, and returns a stable `tenantId` plus the next commercial step for that tenant.

Registration MUST NOT directly mark a tenant as paid or active. The response MUST distinguish whether the tenant is entering a free-trial path or must continue to payment before activation.

#### Scenario: Registration requiring payment

- **WHEN** a user registers with a plan that has no free trial
- **THEN** the response includes `tenantId`, `status`, and a next step indicating order creation/payment is required before activation

#### Scenario: Registration entering free trial

- **WHEN** a user registers with a plan that grants a free trial
- **THEN** the response includes `tenantId`, `status`, and a next step indicating trial has started

### Requirement: Order lifecycle is explicit and durable

The system MUST persist each self-serve order with an explicit lifecycle that can represent at least `created`, `awaiting_payment`, `paid`, `failed`, `expired`, `manual_review`, and `refunded`.

Orders MUST survive process restart and MUST expose enough status detail for customer polling and operator handling. Real-channel prepay orders MUST move from `created` to `awaiting_payment` once prepay artifacts are issued and MUST NOT become `paid` until settlement succeeds.

#### Scenario: Real channel order waits for settlement

- **WHEN** a user creates a real-channel order and the provider returns prepay artifacts successfully
- **THEN** the order is stored durably as `awaiting_payment` and remains unpaid until webhook or manual completion

#### Scenario: Mock order remains durable

- **WHEN** a user creates a mock order
- **THEN** the order is stored durably and can later transition to `paid` through the sandbox pay path

#### Scenario: Expired order is visible

- **WHEN** an unpaid order passes its configured payment deadline
- **THEN** the order status becomes `expired` and customer polling no longer treats it as pending

### Requirement: Paid first order activates the tenant

The system MUST distinguish first-purchase activation from renewal. When a paid order belongs to a tenant that has not yet completed initial activation, payment settlement MUST trigger the initial activation flow rather than only extending subscription dates.

If activation provisioning succeeds, the tenant enters a serving state and the customer can continue to credential handoff / billing follow-up. If activation provisioning fails after payment, the order stays paid but the tenant MUST remain visible for operator retry rather than silently succeeding.

#### Scenario: Paid first order triggers activation

- **WHEN** a paid order settles for a tenant that is not yet activated
- **THEN** the control plane starts activation/provisioning and the tenant progresses toward serving state instead of only updating expiry

#### Scenario: Paid first order with provisioning failure

- **WHEN** payment succeeds but provisioning fails
- **THEN** the order remains paid, the tenant enters a visible failed state, and operators can retry activation without asking the user to pay again

### Requirement: Paid renewal extends an already serving tenant

When a paid order belongs to a tenant that is already provisioned or otherwise serving, settlement MUST run the renewal path and MUST NOT reprovision the tenant from scratch.

#### Scenario: Paid renewal extends active tenant

- **WHEN** a renewal order settles for an active tenant
- **THEN** the tenant expiry is extended and the tenant stays active

#### Scenario: Paid renewal rescues grace tenant

- **WHEN** a renewal order settles for a tenant in `grace`
- **THEN** the tenant returns to the active serving path without rebuilding the instance

### Requirement: Minimum operator fallback exists for ambiguous or failed orders

Operators MUST have a minimal control-plane path to inspect an order and move it into a safe terminal or actionable state when automatic settlement is insufficient. Supported operator outcomes MUST include at least `manual_review`, `failed`, `paid`, and `refunded`, each requiring a non-empty reason.

This fallback MUST be used for ambiguous provider callbacks, customer-reported payment mismatches, post-payment provisioning failures, or manual business resolution.

#### Scenario: Operator marks order manual review

- **WHEN** settlement evidence is ambiguous
- **THEN** an operator can move the order to `manual_review` with a reason and customer polling reflects that state

#### Scenario: Operator completes paid order manually

- **WHEN** support confirms a payment succeeded outside automatic settlement
- **THEN** an operator can mark the order paid with a reason and the normal activation or renewal consequence runs exactly once

### Requirement: Customer polling surfaces commercial progress

`GET /self-serve/orders/:id` MUST expose enough information for the customer UI to render not only payment state, but also the post-payment activation or renewal progress that matters for the next user action.

#### Scenario: Awaiting payment is shown distinctly

- **WHEN** a customer polls an order waiting for provider settlement
- **THEN** the response indicates payment is still pending rather than a generic created state

#### Scenario: Paid but activation pending is visible

- **WHEN** a first-purchase order is paid and activation is still provisioning
- **THEN** the response indicates payment succeeded while activation is still in progress
