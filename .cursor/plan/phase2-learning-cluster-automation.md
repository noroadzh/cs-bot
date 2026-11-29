# Phase 2 Learning Cluster Automation Plan

**Goal:** 定时自动聚类近期未命中入持久队列，并在聚类前做轻量文本归一化（方案 C）。

**Contract:** `openspec/changes/phase2-learning-cluster-automation/`

## Constraints

- R-8：不进企微回调/QA 热路径；不抢 import 锁做全量 parse。
- 高风险仍强制人工队列；`AUTO_LEARNING_ENABLED` 语义不变。
- 无 embedding/LLM；同义词表保持极小固定集合。

## File map

| Path | Action |
|---|---|
| `apps/adapter/src/learning/learning.service.ts` | normalize + runClusterFromMisses |
| `apps/adapter/src/learning/learning-cluster.scheduler.ts` | Create |
| `apps/adapter/src/learning/learning.module.ts` | Register scheduler |
| `apps/adapter/src/learning/learning.controller.ts` | Status fields |
| `apps/adapter/src/config/config.schema.ts` | New env |
| `.env.template` | Document |
| `apps/adapter/test/learning-auto.spec.ts` | Extend |
| `apps/admin-web/.../LearningPage.tsx` + test | Status UI |

## Tasks

- [x] Normalize + shared run + tests
- [x] Cron scheduler + config + tests
- [x] Status API + LearningPage
- [x] Verify (`learning-auto.spec.ts` 10/10；LearningPage Vitest pass；openspec validate OK)
