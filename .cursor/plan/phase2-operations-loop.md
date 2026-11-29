# Phase 2 Operations Loop Implementation Plan

**Goal:** 把二期运营闭环第一批收敛为「学习审核队列可持久 + 质检未关闭告警可查询 + 租户看板值班入口」。

**Contract source:** `openspec/changes/phase2-operations-loop/`

## Global constraints

- 引用 `openspec/changes/archive/2026-11-29-phase2-roadmap/` 的运营主线；不重做商业闭环/存档 SDK。
- 聚类与审核不得进入企微回调/QA 热路径（R-8）。
- 知识入库仍走 `KnowledgeService` → `FastGPTClient`。
- 日志脱敏；管道错误码风格不变。
- 新 SQL 必须同时写入 `deploy/docker-compose.yml` 与 `deploy/Dockerfile.adapter`。

## File map

| Path | Action |
|---|---|
| `apps/adapter/src/learning/026-learning-queue.sql` | Create |
| `apps/adapter/src/learning/learning.service.ts` | Modify |
| `apps/adapter/src/learning/learning.controller.ts` | Modify if summary fields needed |
| `apps/adapter/src/archive/` quality list path | Modify open-breach summary |
| `apps/adapter/test/learning*.spec.ts` or existing learning spec | Create/Modify |
| `apps/adapter/test/` quality inspection spec | Modify |
| `deploy/docker-compose.yml` / `deploy/Dockerfile.adapter` | Modify |
| `apps/admin-web/src/pages/tenant/DashboardPage.tsx` | Modify |
| `apps/admin-web/src/pages/tenant/LearningPage.tsx` | Modify if needed |
| `apps/admin-web/src/pages/tenant/QualityPage.tsx` | Modify |
| 对应 `*.test.tsx` | Modify |

## Task 1: Durable learning queue

- [x] Add `learning_queue` table and persist cluster/approve
- [x] `GET /admin/learning/queue` reads PG, not only `lastQueue`
- [x] Tests: restart, high-risk stays queued, approve + audit

## Task 2: Quality open breaches

- [x] List/summary API includes `openBreaches` without raw chat
- [x] Tests: over-threshold opens; later under-threshold clears

## Task 3: Duty UI

- [x] Dashboard counts + links; quality page summary; learning page durable reload
- [x] Vitest for empty, queued, and open-breach states

## Task 4: Verification

```bash
pnpm -C apps/adapter test -- learning quality
pnpm -C apps/admin-web exec vitest run src/pages/tenant/DashboardPage.test.tsx src/pages/tenant/LearningPage.test.tsx src/pages/tenant/QualityPage.test.tsx
openspec validate --change phase2-operations-loop
pnpm -C apps/adapter test -- deploy-migrations
```
