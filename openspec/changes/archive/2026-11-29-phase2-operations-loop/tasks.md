# Tasks

## 1. Durable learning queue

- [x] 1.1 Add `learning_queue` SQL migration under `apps/adapter/src/learning/` (or miss/) and wire it in compose/Dockerfile
- [x] 1.2 Persist cluster/approve against the table; `GET /admin/learning/queue` reads durable rows
- [x] 1.3 Focused tests: queue survives simulated restart; high-risk stays queued; approve ingest + audit

## 2. Quality open-breach summary

- [x] 2.1 Expose open breaches on quality inspection list/summary API without raw chat text
- [x] 2.2 Tests: threshold sample appears as open; later under-threshold sample clears the rule from open list

## 3. Tenant duty UI

- [x] 3.1 Learning page reloads durable queue after refresh
- [x] 3.2 Quality page shows open-breach summary
- [x] 3.3 Dashboard shows queued-learning count and open-breach count with links
- [x] 3.4 Vitest for dashboard/learning/quality duty states

## 4. Verification

- [x] 4.1 `pnpm -C apps/adapter test` focused learning/quality
- [x] 4.2 `pnpm -C apps/admin-web exec vitest run` focused tenant pages
- [x] 4.3 `openspec validate --change phase2-operations-loop`
