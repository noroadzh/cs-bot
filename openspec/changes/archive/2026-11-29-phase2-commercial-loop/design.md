# Design

## Context

See `proposal.md` for motivation. The current control plane already has these pieces:
- `POST /self-serve/register`
- durable `billing_order`
- mock pay and real-channel Native/QR prepay
- tenant renew/provision primitives
- Billing SPA pages on the platform surface

What it does not yet define as one coherent system is the commercial state machine from registration through activation and renewal. The first batch should therefore build on current `self-serve`, `billing`, `tenant`, `admin-console`, and audit layers rather than invent a parallel subsystem.

## Goals / Non-Goals

**Goals:**
- Separate first-purchase activation from renewal in both specs and implementation plan.
- Make order lifecycle explicit enough for payment waiting, activation progress, timeout, and operator fallback.
- Keep the first batch inside current architectural boundaries: controller → service → provider/repository, with platform changes centered in `src/platform/` and platform surface pages.

**Non-Goals:**
- Rebuilding pricing, invoicing, or tax workflows.
- Deepening RBAC beyond the already delivered admin/operator split.
- Extending learning, archive, or GPU orchestration in this batch.
- Designing a full finance back office; only minimum order fallback is in scope.

## Decisions

### Decision: Use one commercial loop over existing tenant and order primitives

The batch will reuse `tenant` plus `billing_order` as the core durable entities, instead of introducing a standalone commerce service or separate registration database.

Why:
- Current code already persists tenants and orders in the control-plane database.
- The core missing behavior is orchestration and state distinction, not storage absence.
- This keeps the first batch aligned with current service boundaries.

Alternative considered:
- Create a separate commercial domain with new persistent models for leads, subscriptions, and orders. Rejected for batch 1 because it would add migration and interface surface without first proving the closed path.

### Decision: Model activation and renewal as different consequences of the same paid event

Payment settlement will stay the single durable trigger, but downstream consequences split:
- first purchase → activate/provision
- renewal → extend existing tenant

Why:
- The user-facing order path remains simple.
- The tenant lifecycle remains the source of truth for serving state.
- It matches existing `TenantService` ownership while removing today’s ambiguity around `markPaid`.

Alternative considered:
- Separate order types into completely separate APIs. Rejected because it complicates UI and settlement handling prematurely.

### Decision: Add minimal operator fallback, not a full billing back office

Operators will get the minimum ability to inspect and move orders to `manual_review`, `failed`, `paid`, or `refunded`, all with reasons and audit.

Why:
- Automatic settlement is never perfect.
- Commercial closure requires a human recovery path.
- A minimal fallback path is much smaller than a full finance admin product.

Alternative considered:
- Force all payment outcomes through provider automation only. Rejected because provisioning failures, customer disputes, and ambiguous callbacks would otherwise block revenue operations.

### Decision: Treat roadmap and executable change as separate artifacts

The roadmap change remains documentation-only, while this change carries actual spec deltas and later implementation plan.

Why:
- It keeps requirement changes tied to an executable batch.
- It avoids mixing program management with runtime behavior.

## Risks / Trade-offs

- [Commercial state model grows too wide] → Mitigation: keep batch 1 limited to registration, first purchase, renewal, timeout, and minimum operator fallback.
- [Activation and renewal logic drift apart] → Mitigation: route both through one billing consequence layer with an explicit branch on tenant activation state.
- [UI over-promises progress details not backed by APIs] → Mitigation: define customer polling and operator actions in specs before planning implementation.
- [Operator fallback becomes hidden business policy] → Mitigation: require explicit audit reason on every manual action.

## Migration Plan

1. Add spec deltas for self-serve commerce, tenant lifecycle hooks, platform UI, and audit.
2. Write a focused implementation plan in `.cursor/plan/phase2-commercial-loop.md`.
3. Implement control-plane API/state changes before UI binding so polling and fallback states are stable.
4. Roll out with mock/fixture tests first; real provider integrations continue to rely on the already-defined Native/QR path.

## Open Questions

- None for this batch. Pricing policy, tax handling, and richer finance workflows are intentionally deferred rather than left ambiguous.
