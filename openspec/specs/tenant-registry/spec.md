# tenant-registry Specification

## Purpose

定义多租户交付的租户元数据、生命周期状态机与实例编排（docker compose）规则，使平台运营方能够通过控制面完成租户开通、续期、暂停、恢复与销毁，而无需手工操作服务器。

## Requirements

### Requirement: Tenant creation

The system MUST provide `POST /platform/tenants` accepting a JSON body `{name, contact, plan, subscriptionExpiresAt?}` that creates a `tenant` row with status `created` and returns HTTP 201 with the full tenant row. `name` MUST be non-empty and unique among non-terminated tenants; a duplicate name MUST return HTTP 409. When `subscriptionExpiresAt` is omitted it MUST default to `now + 365 days`. Creating a tenant MUST write a `provision`-related audit entry via the `platform-audit` capability.

#### Scenario: Successful creation

- **WHEN** an operator posts `{name: "客户A", contact: "a@example.com", plan: "standard"}`
- **THEN** the system returns HTTP 201 with `{status: "created", subscriptionExpiresAt: <now+365d>}` and one `tenant` row exists

#### Scenario: Duplicate name rejected

- **WHEN** an operator posts a `name` equal to an existing non-terminated tenant
- **THEN** the system returns HTTP 409 and no row is created

#### Scenario: Missing required field

- **WHEN** an operator posts `{contact: "a@example.com"}` without `name`
- **THEN** the system returns HTTP 400 naming the missing field

### Requirement: Tenant lifecycle state machine

The system MUST enforce subscription status transitions `trialing → active → grace → suspended → terminated`, plus `created → provisioning → active`, `provisioning → provisioning_failed`, `provisioning_failed → provisioning` (retry), and offboarding transitions `active|grace|suspended → offboarding → terminated`. It MUST treat legacy `paused` as an alias of `suspended`. Illegal transitions MUST return HTTP 409 with the current status. A tenant in `offboarding` MUST reject renew, suspend, resume, and provision with HTTP 409. Terminal `terminated` MUST accept no further transitions.

#### Scenario: Full happy-path lifecycle

- **WHEN** an operator drives a tenant through provision and then terminate
- **THEN** the statuses observed are `created → provisioning → active → terminated` in order

#### Scenario: Grace to suspended

- **WHEN** a grace tenant is not renewed past the grace window
- **THEN** its status becomes `suspended`

#### Scenario: Legacy paused accepted

- **WHEN** an existing tenant has status `paused`
- **THEN** it is treated as `suspended` for transition checks

#### Scenario: Illegal transition rejected

- **WHEN** an operator calls suspend on a tenant in `created` status
- **THEN** the system returns HTTP 409 naming both the attempted action and the current status

#### Scenario: Retry after provisioning failure

- **WHEN** provision fails once (`provisioning_failed`) and the operator calls provision again
- **THEN** the tenant re-enters `provisioning` and, on success, `active`

#### Scenario: Offboarding blocks service changes

- **WHEN** an operator calls renew on a tenant in `offboarding`
- **THEN** the system returns HTTP 409 and the scheduled deletion is unchanged

### Requirement: Provisioning via docker compose

The system MUST provision a tenant instance by rendering a per-tenant compose file from a template under `PLATFORM_COMPOSE_DIR` (default `data/tenants/<tenantId>/docker-compose.yml`) and running `docker compose up -d` in that directory.

#### Scenario: Compose file is rendered per tenant

- **WHEN** provision runs for tenant `t-1`
- **THEN** `data/tenants/t-1/docker-compose.yml` exists and contains tenant-specific project name, port mapping, and volume paths

#### Scenario: Compose project name isolates tenants

- **WHEN** two tenants are provisioned
- **THEN** each `docker compose` invocation uses a distinct `-p` project name so no container or network is shared between tenants

### Requirement: Provision health probe and persistence

After `docker compose up -d` succeeds, the system MUST probe the instance's health endpoint until it reports healthy or a configurable timeout (`PLATFORM_PROVISION_TIMEOUT_MS`, default 120s) elapses. On success the system MUST persist the assigned `instance_host`, `instance_port`, `compose_file_path`, and `db_name` onto the tenant row and set status `active`.

#### Scenario: Successful provision

- **WHEN** provision runs for a tenant and the instance health probe succeeds within the timeout
- **THEN** the tenant row carries the instance host/port and compose file path, and status becomes `active`

#### Scenario: Health probe timeout

- **WHEN** the instance does not report healthy within the configured timeout after `docker compose up -d` succeeds
- **THEN** the system runs `docker compose down` for that project, sets status `provisioning_failed` with a probe-timeout error, and no containers of that project remain running

### Requirement: Provision failure handling

On compose command failure the system MUST set status `provisioning_failed`, record the error message (the command's stderr tail) on the tenant row, and not retry automatically.

#### Scenario: Compose command fails

- **WHEN** `docker compose up -d` exits non-zero
- **THEN** status becomes `provisioning_failed` with the stderr tail stored, and the method returns without retrying automatically

#### Scenario: Provision failure is visible on detail

- **WHEN** an operator calls `GET /platform/tenants/<id>` after a failed provision
- **THEN** the response includes status `provisioning_failed` and the stored error message

### Requirement: Suspend, resume, and terminate orchestration

The system MUST implement suspend as `docker compose stop` plus status `paused`, resume as `docker compose start` plus status `active` (only from `paused`), and terminate as `docker compose down -v` plus dropping the tenant's database plus status `terminated`. Each operation MUST be idempotent at the status-machine level (repeating a terminated tenant's terminate returns HTTP 200 without re-running compose). Suspend MUST be rejected with HTTP 409 for a tenant not in `active` or `grace` status.

#### Scenario: Suspend stops the instance

- **WHEN** suspend runs for an `active` tenant
- **THEN** `docker compose stop` executes in the tenant's compose directory and status becomes `paused`

#### Scenario: Resume restarts the instance

- **WHEN** resume runs for a `paused` tenant
- **THEN** `docker compose start` executes and status becomes `active`

#### Scenario: Terminate removes everything

- **WHEN** terminate runs for a `paused` tenant
- **THEN** `docker compose down -v` executes, the tenant database is dropped, status becomes `terminated`, and a later identical terminate returns HTTP 200 without invoking compose again

#### Scenario: Suspend a non-active tenant

- **WHEN** suspend is called for a tenant in `created` status
- **THEN** the system returns HTTP 409 and no compose command runs

### Requirement: Renewal extends subscription

The system MUST provide `POST /platform/tenants/:id/renew` accepting `{days: <positive int>}` (or `{subscriptionExpiresAt}`) that extends `subscription_expires_at` by the given days and returns the updated row. Renewal is allowed from `active` or `grace` status; from `grace` it MUST move the tenant back to `active`. Renewal MUST be rejected with HTTP 409 for `paused`, `terminated`, or in-flight `provisioning` tenants. Each renewal MUST write an audit entry. Each renewal MUST also issue a replacement license bound to the tenant instance fingerprint and covering the new expiry, and make it available to the running instance through hot reload (restart is an acceptable fallback).

#### Scenario: Renew an active tenant

- **WHEN** renew with `{days: 90}` is called on an `active` tenant expiring in 10 days
- **THEN** `subscription_expires_at` moves to 100 days from now and status stays `active`

#### Scenario: Renew rescues a grace tenant

- **WHEN** renew with `{days: 30}` is called on a tenant in `grace`
- **THEN** `subscription_expires_at` extends and status becomes `active`

#### Scenario: Renewal reissues the instance license

- **WHEN** a renewal extends a tenant's subscription
- **THEN** a new license bound to that instance's fingerprint and the new expiry is issued and the instance serves with the extended expiry without being reprovisioned

#### Scenario: Renew a paused tenant rejected

- **WHEN** renew is called on a `paused` tenant
- **THEN** the system returns HTTP 409 and `subscription_expires_at` is unchanged

### Requirement: Expiry sweep to grace and pause

The system MUST run a scheduled sweep (default every hour, configurable) that moves `active` tenants whose `subscription_expires_at` has passed into `grace`, and `grace` tenants more than 7 days past expiry into `paused`. A `paused` tenant more than 30 days past expiry MUST be flagged in the sweep output for operator termination but MUST NOT be auto-terminated. Each automatic transition MUST write an audit entry with actor `system:sweep`.

#### Scenario: Active tenant expires

- **WHEN** the sweep runs and a tenant's expiry passed 1 day ago
- **THEN** the tenant status becomes `grace` and an audit entry with actor `system:sweep` exists

#### Scenario: Grace tenant past 7 days pauses

- **WHEN** the sweep runs and a `grace` tenant's expiry passed 8 days ago
- **THEN** the tenant status becomes `paused`

#### Scenario: Long-paused tenant flagged not terminated

- **WHEN** the sweep runs and a `paused` tenant's expiry passed 40 days ago
- **THEN** the tenant stays `paused` and is included in the sweep's flag list

### Requirement: Tenant listing and detail

The system MUST provide `GET /platform/tenants` returning `{total, limit, offset, rows}` ordered by `created_at` descending with `limit` (default 50, max 200), `offset`, and optional `status` filter; and `GET /platform/tenants/:id` returning the full tenant row including quota and current-day usage summary.

#### Scenario: Default listing

- **WHEN** an operator calls `GET /platform/tenants` with no parameters on 8 tenants
- **THEN** the response has `total: 8` and rows newest-first

#### Scenario: Status filter

- **WHEN** an operator calls `GET /platform/tenants?status=active` when 3 of 8 tenants are active
- **THEN** the response contains exactly those 3 rows and `total: 3`

#### Scenario: Unknown tenant id

- **WHEN** an operator calls `GET /platform/tenants/nonexistent`
- **THEN** the system returns HTTP 404

### Requirement: Provisioner interface substitution

The system MUST define provisioning, suspend, resume, and terminate behind a single provisioner interface, with the docker compose implementation as the default binding. Tests and future orchestration backends MUST be able to substitute the implementation without changing the tenant service's behavior contract.

#### Scenario: Interface-backed default

- **WHEN** the platform module initializes without an explicit provisioner binding
- **THEN** the docker compose implementation is used for all lifecycle operations

#### Scenario: Substituted provisioner in tests

- **WHEN** a test injects an in-memory provisioner and drives provision
- **THEN** the tenant status transitions identically to the docker compose path with no docker invocation

### Requirement: Subscription expiry reminders

The system MUST send reminders to the tenant and the operations channel at T-30, T-15, and T-7 days before subscription expiry.

#### Scenario: Reminder sent

- **WHEN** a tenant is 30 days from expiry
- **THEN** a T-30 reminder is sent to the tenant and ops

### Requirement: Tenant offboarding and data export

The system MUST provide `POST /platform/tenants/:id/export` producing an encrypted package of knowledge base + assets + pg_dump + config and issuing a one-time `confirmToken` bound to that tenant, and `POST /platform/tenants/:id/destroy` requiring dual sign-off plus a valid `confirmToken`. The package MUST be assembled from actual tenant data: the tenant FastGPT knowledge-base data (including documents and vectors), asset bytes, a tenant database dump, and configuration; an empty knowledge-base placeholder or asset name list alone does not satisfy this requirement. A successful destroy request MUST move the tenant to `offboarding`, set `destroy_scheduled_at` to seven days later, and return that schedule without deleting anything. A scheduled sweep MUST delete instances, data, backups, certificates, and secrets at or after `destroy_scheduled_at`, set status `terminated`, and record a deletion confirmation. Requests with fewer than two distinct approvals, or with a missing, expired, or already-used token, MUST be rejected without scheduling.

#### Scenario: Export package produced

- **WHEN** an operator exports a tenant
- **THEN** an encrypted package containing the tenant's actual KB data, asset bytes, a database dump, and config is produced, an audit entry is written, and a one-time confirm token is returned

#### Scenario: Export is not a placeholder

- **WHEN** the export package is decrypted
- **THEN** the KB section is non-empty when the tenant has knowledge, assets contain file content rather than names only, and the database dump can be restored

#### Scenario: Destroy requires dual sign-off

- **WHEN** destroy is requested with only one approval
- **THEN** it is rejected, the tenant keeps its status, and no deletion is scheduled

#### Scenario: Destroy schedules instead of deleting

- **WHEN** destroy is requested with two distinct approvals and a valid confirm token
- **THEN** the tenant becomes `offboarding`, `destroy_scheduled_at` is seven days later, and its containers, database, and backups still exist

#### Scenario: Repeated destroy is idempotent

- **WHEN** destroy is requested again before the scheduled time
- **THEN** the system returns HTTP 200 with the same schedule and changes nothing

#### Scenario: Sweep deletes at T+7 and records confirmation

- **WHEN** the sweep runs at or after a tenant's `destroy_scheduled_at`
- **THEN** its compose stack, database, backups, certificates, and secrets are deleted, its status becomes `terminated`, and a deletion confirmation record plus audit entry are written

#### Scenario: Token cannot be reused

- **WHEN** a confirm token that already scheduled another tenant's destroy is presented
- **THEN** the request is rejected and no second tenant is scheduled

### Requirement: Adapter usage reporting to control plane

Each adapter instance MUST report daily counters (messages in/triggered/hit/miss, tokens, active chats) to the control plane without message bodies. Failed reports MUST be buffered locally for up to 7 days and retried.

#### Scenario: Counters reported

- **WHEN** the daily reporting time is reached
- **THEN** the control plane receives the tenant's counters and no message content

#### Scenario: Control plane unavailable

- **WHEN** the report request fails
- **THEN** the payload is retained for retry for up to 7 days and QA service is unaffected

### Requirement: Tenant reporting connectivity

Provisioned tenant instances MUST receive a reachable control-plane reporting URL and token, and their network MUST allow outbound access to it. The control plane MUST accept the report through the dedicated token authentication.

#### Scenario: Report reaches control plane

- **WHEN** a tenant instance runs its daily usage report
- **THEN** the control plane receives the counters over the shared network

#### Scenario: Tenant restarts

- **WHEN** a tenant container is recreated
- **THEN** the reporting URL/token remain injected from the tenant environment

### Requirement: Subscription reminders use the tenant contact

Expiry reminders at 30, 15, and 7 days MUST be emailed to the tenant contact when it contains an email address. Operators MUST still be notified on the ops webhook. When SMTP_HOST is set, email MUST be sent over SMTP; otherwise EMAIL_WEBHOOK_URL MAY be used. A missing contact MUST skip tenant email without failing the sweep.

#### Scenario: Contact receives the reminder

- **WHEN** a tenant is due for a T-30, T-15, or T-7 reminder and contact is an email address
- **THEN** the mail notifier is called with that address

#### Scenario: Missing contact skips mail

- **WHEN** a due tenant has no email contact
- **THEN** no tenant email is sent and the ops notifier is still called

### Requirement: Self-serve registration and billing

The control plane MUST provide self-serve tenant registration (email verification MAY be placeholder), WeChat Native and Alipay precreate payment configuration via environment variables, and renew orders persisted in durable storage.

When WeChat Native credentials are fully configured (`PAYMENT_WECHAT_MCH_ID`, `PAYMENT_WECHAT_APP_ID`, `PAYMENT_WECHAT_SERIAL_NO`, `PAYMENT_WECHAT_PRIVATE_KEY`, `PAYMENT_WECHAT_API_V3_KEY`, `PAYMENT_WECHAT_PLATFORM_CERT` or platform public key, and `PAYMENT_WECHAT_NOTIFY_URL`), creating an order with `channel=wechat` MUST call WeChat Pay APIv3 `POST /v3/pay/transactions/native`, return the provider `code_url` as a prepay artifact, and MUST NOT mark the order paid until a verified WeChat notify succeeds. The presence of only legacy `PAYMENT_WECHAT_API_KEY` MUST NOT count as a configured real WeChat channel.

When Alipay credentials are fully configured (`PAYMENT_ALIPAY_APP_ID`, `PAYMENT_ALIPAY_PRIVATE_KEY`, `PAYMENT_ALIPAY_PUBLIC_KEY`, and `PAYMENT_ALIPAY_NOTIFY_URL`), creating an order with `channel=alipay` MUST call `alipay.trade.precreate`, return the provider `qr_code` as a prepay artifact, and MUST NOT mark the order paid until a verified Alipay notify succeeds.

Payment providers MUST keep the existing `PaymentProvider` interface, with separate injectable-HTTP `wechat-native` and `alipay-native` implementations suitable for offline fixture tests (no live merchant gate required for CI).

Webhooks MUST remain at `POST /self-serve/webhooks/wechat` and `POST /self-serve/webhooks/alipay`. For real channels they MUST parse official notify bodies: WeChat notify MUST decrypt with the APIv3 key and verify the platform signature; Alipay notify MUST verify with the Alipay public key. Placeholder HMAC bodies of the shape `{orderId,amountCents,signature}` MUST NOT be accepted as the production settlement path for a configured real channel. After verification, webhooks MUST check amount and `out_trade_no` (order id mapping), then call the existing idempotent `markPaid` → tenant renew path with billing audit. Duplicate notifications MUST NOT double-renew.

When real-channel credentials are absent or incomplete, a mock/sandbox channel MUST still allow marking an order paid via the existing `POST /orders/:id/pay` endpoint. Successful payment MUST call the existing tenant renew flow and record a billing audit entry.

#### Scenario: Paid renew extends subscription

- **WHEN** payment for a renew order succeeds (including mock/sandbox pay or verified provider webhook)
- **THEN** the control plane persists the order as paid, invokes tenant renew for the paid days, and records a billing audit entry

#### Scenario: Order durable across process restart

- **WHEN** a renew order is created
- **THEN** it is stored in the control-plane database (not only process memory) and can be loaded by id afterward

#### Scenario: Real channel prepay without immediate paid

- **WHEN** payment env is fully configured for wechat or alipay and the client creates an order with `channel=wechat` or `alipay`
- **THEN** the order stays `created`, the response includes Native/QR prepay artifacts (`code_url` or `qr_code`), and renew does not run until webhook settlement

#### Scenario: Invalid webhook rejected

- **WHEN** a provider webhook has invalid signature/decrypt failure or amount mismatch
- **THEN** order state does not change and the response uses `{ errCode: 'PAYMENT_SIGNATURE_INVALID' }` or `PAYMENT_AMOUNT_MISMATCH`

#### Scenario: WeChat Native returns code_url

- **WHEN** WeChat Native credentials are fully configured and the client creates an order with `channel=wechat`
- **THEN** the control plane requests APIv3 native prepay, the order response includes `code_url`, and the order is not marked paid

#### Scenario: Alipay precreate returns qr_code

- **WHEN** Alipay credentials are fully configured and the client creates an order with `channel=alipay`
- **THEN** the control plane requests `alipay.trade.precreate`, the order response includes `qr_code`, and the order is not marked paid

#### Scenario: Legacy WeChat API key alone is not real channel

- **WHEN** only `PAYMENT_WECHAT_API_KEY` is set without the Native APIv3 credential set
- **THEN** `channel=wechat` MUST NOT be treated as a configured real WeChat Native provider (mock/sandbox rules apply)

#### Scenario: Official notify settles idempotently

- **WHEN** a verified WeChat or Alipay official notify arrives twice for the same paid `out_trade_no` with matching amount
- **THEN** the first success marks paid and renews once; the duplicate does not change paid state or double-renew

#### Scenario: Mock pay preserved without credentials

- **WHEN** real WeChat/Alipay credentials are absent and the client uses mock/`POST /orders/:id/pay`
- **THEN** the order can be marked paid via the existing sandbox pay path as before

### Requirement: Shared tenancy mode

Tenant provisioning MUST accept `tenancy_mode=dedicated|shared`. Shared mode runs logical isolation keyed by `tenant_id` for miss/asset/import rows and Redis key prefixes on the data plane. Dedicated mode keeps per-tenant compose isolation. Data-plane instances MUST stamp and filter by env `TENANT_ID` (empty means unbound private deployment). New tenants MAY default to dedicated. Request-scoped multi-tenant ALS in one process is out of scope for this requirement.

#### Scenario: Shared tenant gets tenant_id isolation

- **WHEN** a data-plane instance has `TENANT_ID` set (as for a shared or dedicated provisioned tenant)
- **THEN** its miss/asset/import writes and reads are scoped to that tenant id and Redis keys use a tenant-specific prefix so they do not collide with another tenant id

### Requirement: Native QR payment notify shapes

Real-channel webhooks MUST accept official provider notify payloads rather than the legacy placeholder HMAC JSON as the production path. WeChat notify handling MUST decrypt the encrypted resource with `PAYMENT_WECHAT_API_V3_KEY` and verify the platform certificate/public-key signature headers before reading trade state. Alipay notify handling MUST verify the signature with `PAYMENT_ALIPAY_PUBLIC_KEY` before reading trade state. Providers MUST be unit-testable with offline HTTP fixtures; CI MUST NOT require a live merchant gateway.

#### Scenario: WeChat notify decrypt and platform signature

- **WHEN** a WeChat APIv3 payment notify is posted to `/self-serve/webhooks/wechat` with a valid platform signature and decryptable resource for a matching unpaid order
- **THEN** the control plane marks the order paid via idempotent `markPaid` and returns a success acknowledge shape expected by WeChat

#### Scenario: Alipay notify public-key verify

- **WHEN** an Alipay async notify is posted to `/self-serve/webhooks/alipay` with a valid Alipay public-key signature for a matching unpaid order
- **THEN** the control plane marks the order paid via idempotent `markPaid` and returns the success acknowledge string/shape expected by Alipay

#### Scenario: Placeholder HMAC body rejected for real channel

- **WHEN** a real WeChat or Alipay channel is configured and the webhook body is only the placeholder `{orderId,amountCents,signature}` HMAC shape
- **THEN** the order is not marked paid as a successful real-channel settlement

### Requirement: Self-serve first purchase follows tenant lifecycle

Self-serve first-purchase activation MUST integrate with the tenant lifecycle. A tenant created from self-serve registration MAY remain pre-activation until trial start or paid activation succeeds, but once a first paid activation order settles the tenant MUST move through the same provisioning/serving lifecycle as operator-created tenants.

#### Scenario: Self-serve paid activation follows lifecycle

- **WHEN** a first paid activation order settles for a self-serve tenant
- **THEN** the tenant progresses through provisioning to a serving state using the normal tenant lifecycle rather than a separate hidden path

### Requirement: Self-serve renewal distinguishes non-activated tenants

Renewal triggered by self-serve billing MUST distinguish "already serving tenant" from "not-yet-activated tenant". For already serving tenants, renew keeps using the existing extension path. For not-yet-activated tenants, the paid result MUST activate instead of only extending expiry metadata.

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
