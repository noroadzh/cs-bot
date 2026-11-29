# Phase 2 Archive Compliance Loop Implementation Plan

**Goal:** 把 AI / 合规主线的下一批收敛为“会话存档拉取/回调/手工 ingest 的可追溯闭环 + 租户 `/archive` 运营页可见性”，让运营能解释每次 archive ingest 是新入队、复用还是失败，并在进程重启后仍可追踪状态。

**Contract source:** `openspec/changes/phase2-archive-compliance-loop/`

## Global constraints

- 只做 archive ingest 与 import traceability，不扩到学习审核、ASR、反馈闭环。
- 保持 R-8：pull/callback/ingest 只做异步入队，不同步 parse/import。
- 复用现有 `ArchiveService`、`ImportJobService`、`/archive` 页面，不新起平行 archive 后台。
- 错误与日志沿用现有 errCode / logger / 脱敏规则。

## File map

| Path | Action |
|---|---|
| `apps/adapter/src/archive/archive.service.ts` | Modify |
| `apps/adapter/src/archive/archive.controller.ts` | Modify |
| `apps/adapter/src/archive/*.sql` or related persistence file | Create/Modify if needed |
| `apps/adapter/src/import/` related query/entity paths | Modify |
| `apps/adapter/test/archive-pull.spec.ts` | Modify |
| `apps/adapter/test/import-*.spec.ts` or archive-related specs | Modify |
| `apps/admin-web/src/pages/tenant/ArchivePage.tsx` | Modify |
| `apps/admin-web/src/pages/tenant/ArchivePage.test.tsx` | Modify |

## Task 1: Durable archive ingest state

- [ ] Add durable archive ingest outcome storage (source, jobId/reused, count, lastError, timestamp) and verify success/reuse/error survive service reload expectations in focused tests
- [ ] Keep pull/callback/admin ingest all writing through the same outcome path and verify controller responses expose the shared contract

## Task 2: Import traceability

- [ ] Surface archive-originated import metadata needed by operators (source kind, enqueue outcome, linked job identity) and verify archive/import tests distinguish fresh enqueue vs reused existing job
- [ ] Preserve existing idempotency semantics; verify duplicate archive payloads do not create duplicate jobs

## Task 3: Tenant `/archive` operations UI

- [ ] Extend `/archive` page to show latest ingest result, known error guidance, and linkage to visible jobs
- [ ] Verify UI behavior for: successful enqueue, reused existing job, pull disabled, and known error code states

## Task 4: Verification

- [ ] Run focused backend tests for archive/import behavior
- [ ] Run focused frontend tests for tenant archive page
- [ ] Run `openspec validate --change phase2-archive-compliance-loop`

## Verification commands

```bash
pnpm -C apps/adapter test -- archive-pull import
pnpm -C apps/admin-web exec vitest run src/pages/tenant/ArchivePage.test.tsx
openspec validate --change phase2-archive-compliance-loop
```
