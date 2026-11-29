# admin-console Specification

## Purpose
租户运营台与 `/admin/*` 的角色分级、用量看板与 FastGPT 知识库代理页面，使运营可在不直连 FastGPT 存储的前提下完成日常运维。

## Requirements

### Requirement: Role-based console access

The tenant console (`/console` on the data plane) and platform console MUST authenticate with HTTP Basic Auth against **database** management users (`admin-identity`), not environment dual accounts. Consoles and `/admin/*` / `/platform/*` routes MUST distinguish at least `operator` and `admin` roles from `admin_user.role_code`. Operators MAY manage miss records, assets, import review, and knowledge proxy pages. Admins MAY additionally change license reload, sensitive-word/keyword reload, and user/role assignments, and MAY open user-management and full audit-log pages. Unauthenticated requests MUST receive 401 (`AUTH_UNAUTHORIZED`). The console MUST keep storing credentials in `sessionStorage` and sending `Authorization: Basic` on API requests; it MUST NOT add OAuth/SSO login routes and MUST NOT relax the IP allowlist.

#### Scenario: Operator denied license reload

- **WHEN** an operator calls `POST /admin/license/reload`
- **THEN** the response is 403 with `errCode: AUTH_FORBIDDEN`

#### Scenario: DB user login from console

- **WHEN** an operator signs in with a username/password that matches an enabled DB user
- **THEN** subsequent API calls succeed with Basic Auth and env-only legacy passwords do not

#### Scenario: Unauthorized response clears credentials

- **WHEN** an admin request returns 401
- **THEN** the stored credentials are cleared and the operator sees the login form

### Requirement: Usage dashboard

The system MUST expose `GET /admin/stats/overview` returning question volume, hit rate, refusal rate, top unanswered questions, and per-chat activity for a selectable period. The tenant console MUST render these metrics on a dashboard page. Acceptance MUST include an end-to-end check that the dashboard page loads counters from this API for at least the daily period.

#### Scenario: Overview returns aggregate counters

- **WHEN** an authenticated user calls `GET /admin/stats/overview?period=daily`
- **THEN** the response includes numeric fields for messages, hits, refusals, and a top-miss list

#### Scenario: Dashboard page binds overview API

- **WHEN** an authenticated operator opens the console dashboard
- **THEN** the page displays overview metrics sourced from `/admin/stats/overview`

### Requirement: Tenant dashboard shows operations duty items

The tenant `/` dashboard MUST show current operations duty counts: pending learning-queue items and open quality breaches, each with a link to `/learning` or `/quality`. Existing hit-rate statistics MUST remain.

#### Scenario: Dashboard shows pending learning count

- **WHEN** an authenticated operator opens the tenant dashboard and the learning queue has queued clusters
- **THEN** the page displays the queued count and links to `/learning`

#### Scenario: Dashboard shows open quality breaches

- **WHEN** open quality breaches exist
- **THEN** the dashboard displays the breach count and links to `/quality`

### Requirement: Learning page uses durable queue

The tenant `/learning` page MUST load `GET /admin/learning/queue` as the source of pending reviews and MUST NOT imply the queue is empty solely because clustering has not been run in this browser session.

#### Scenario: Learning page after reload

- **WHEN** queued clusters exist in durable storage and the operator refreshes `/learning`
- **THEN** the table still lists those clusters with suggested answers and approve actions

### Requirement: Learning page shows auto-cluster status

The tenant `/learning` page MUST show whether scheduled clustering is enabled and the timestamp of the last successful auto-cluster run when available, without requiring the operator to trigger a manual cluster first.

#### Scenario: Status visible on load

- **WHEN** an authenticated operator opens `/learning`
- **THEN** the page displays auto-cluster enabled/disabled from the learning status API

### Requirement: Knowledge proxy pages

The data plane MUST proxy FastGPT dataset/document APIs under `/admin/knowledge/*` via `FastGPTClient` only (no direct Mongo/pgvector). The tenant console MUST provide upload and collection status UI that calls these routes, and MUST support one-click miss-to-knowledge ingest that uses the same proxy path. Acceptance MUST include a joint test covering list → one-click ingest → collection status refresh.

#### Scenario: Knowledge list uses FastGPTClient

- **WHEN** an admin lists knowledge collections
- **THEN** the adapter calls FastGPT through `FastGPTClient` and returns the proxied result

#### Scenario: One-click miss ingest via proxy

- **WHEN** an operator triggers one-click ingest for an approved miss or learning suggestion
- **THEN** the adapter writes through `FastGPTClient` and the knowledge UI can refresh collection status afterward

### Requirement: Quality inspection console page

The tenant admin-web MUST provide a `/quality` page that lists recent inspections and active threshold breaches and MUST allow submitting a manual quality-check sample via the admin API.

#### Scenario: Quality page loads inspections

- **WHEN** an authenticated operator opens `/quality`
- **THEN** the page displays items from `GET /admin/archive/quality-inspections`

#### Scenario: Manual sample from UI

- **WHEN** the operator submits a sample on `/quality`
- **THEN** the UI calls `POST /admin/archive/quality-check` and refreshes the list using the returned `inspectionId` / alerts

### Requirement: Archive operations console page

The tenant admin-web MUST provide `/archive` listing archive-linked import jobs and pull state, with an action to trigger a one-shot pull when pull is enabled.

#### Scenario: Archive page loads jobs

- **WHEN** an authenticated operator opens `/archive`
- **THEN** the UI loads archive job/pull-state APIs with Basic Auth

#### Scenario: Trigger pull from UI

- **WHEN** the operator triggers pull on `/archive`
- **THEN** the UI calls the admin pull endpoint and shows async status without blocking the SPA

### Requirement: Archive operations page shows ingest outcomes and guidance

The tenant admin-web `/archive` page MUST show not only pull enablement and job rows, but also the latest archive ingest outcome, including source, job id or reuse result, message count, latest non-secret error code, and the next recommended operator action.

The page MUST distinguish at least: successful new enqueue, reused existing job, pull disabled, callback/signature failure, and SDK auth failure.

#### Scenario: Archive page shows successful enqueue

- **WHEN** an authenticated operator opens `/archive` after a successful pull or admin ingest
- **THEN** the page shows the latest success result and links that result to the visible import job list

#### Scenario: Archive page shows reuse outcome

- **WHEN** the latest archive batch reused an existing import job
- **THEN** the page explains that the batch was deduplicated/reused instead of presenting it as a silent no-op

#### Scenario: Archive page shows actionable failure guidance

- **WHEN** the latest pull or callback failed with a known archive error code
- **THEN** the page surfaces the code and a next-step hint such as checking SDK credentials, callback signature, or retrying pull

### Requirement: Self-serve billing console

The platform (or dedicated self-serve) admin-web surface MUST expose `/register`, `/billing`, and `/billing/orders/:id` calling control-plane self-serve APIs. When an order response includes WeChat Native `code_url` or Alipay `qr_code`, the Billing page MUST display that value (as text and/or scannable presentation) so the user can complete payment outside the SPA. The UI MUST keep polling order status until `paid` (or a terminal failure). Mock channel MUST offer an explicit simulate-pay action calling the existing mock pay endpoint; that button behavior MUST remain unchanged when credentials are absent. When self-serve is disabled, the UI MUST surface the API `errCode`.

#### Scenario: Register then create order

- **WHEN** a user completes register on `/register`
- **THEN** the UI shows `tenantId` and can navigate to order creation on `/billing`

#### Scenario: Mock pay from UI

- **WHEN** the order channel is mock
- **THEN** simulate-pay succeeds and the UI polls order status until `paid`

#### Scenario: Billing page shows WeChat code_url

- **WHEN** order creation returns channel wechat with a `code_url` prepay artifact
- **THEN** the Billing page displays `code_url` and continues polling without marking paid locally

#### Scenario: Billing page shows Alipay qr_code

- **WHEN** order creation returns channel alipay with a `qr_code` prepay artifact
- **THEN** the Billing page displays `qr_code` and continues polling without marking paid locally

#### Scenario: Mock simulate-pay button unchanged

- **WHEN** payment credentials are absent and the order channel is mock
- **THEN** the simulate-pay control remains available and still calls the existing mock pay endpoint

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

### Requirement: User management console pages

Both tenant and platform admin-web surfaces MUST provide a Users page that calls the corresponding user APIs (`/admin/users*` or `/platform/users*`). The page MUST allow an `admin` to list users, create users (username, password, role), update role/password, and disable users. The Users menu entry and mutating actions MUST be hidden or disabled for `operator`. Passwords MUST NOT be written to console logs.

#### Scenario: Admin opens users page

- **WHEN** an authenticated admin opens the Users page on the tenant console
- **THEN** the UI loads `GET /admin/users` and renders the user list without password fields

#### Scenario: Admin creates operator from UI

- **WHEN** an admin submits create-user on the Users page with role `operator`
- **THEN** the UI calls `POST /admin/users` (or `/platform/users` on the platform surface) and refreshes the list on success

#### Scenario: Operator cannot open users management

- **WHEN** an authenticated operator views the console navigation
- **THEN** the Users management entry is not offered (or navigations receive 403 from the API)

### Requirement: Audit log console pages

Both tenant and platform admin-web surfaces MUST provide an Audit page that calls `GET /admin/audit-logs` or `GET /platform/audit-logs` respectively. The page MUST be limited to `admin` role and MUST display request-level fields (time, username, role, method, path, status, cost, IP) without secret bodies. On the platform surface, this page is **in addition to** any existing chained mutation audit views (`/platform/audit-log`); it MUST NOT replace reason/hash-chain audit UX for dangerous mutations.

#### Scenario: Admin opens audit page

- **WHEN** an authenticated admin opens the Audit page on the tenant console
- **THEN** the UI loads `GET /admin/audit-logs` and shows recent request-level rows

#### Scenario: Platform audit page uses platform path

- **WHEN** an authenticated platform admin opens the request-level Audit page
- **THEN** the UI calls `GET /platform/audit-logs` and does not omit the separate mutation hash-chain audit flow

#### Scenario: Operator denied audit page

- **WHEN** an authenticated operator attempts to open the Audit page
- **THEN** the menu hides it or the API returns 403 and the UI surfaces the denial
