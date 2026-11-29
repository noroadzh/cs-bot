# Tasks

## 1. Normalize + shared cluster run

- [x] 1.1 Add `normalizeQuestion` and use it in `cluster()`
- [x] 1.2 Extract `runClusterFromMisses(days)` used by controller and scheduler
- [x] 1.3 Tests: 如何/怎么 merge; punctuation noise merges

## 2. Scheduled clustering

- [x] 2.1 Config: `LEARNING_AUTO_CLUSTER_ENABLED` (default false), `LEARNING_CLUSTER_DAYS` (default 7)
- [x] 2.2 `LearningClusterScheduler` `@Cron` + status fields
- [x] 2.3 Tests: disabled no-op; enabled calls shared path

## 3. Console status

- [x] 3.1 Extend `/admin/learning/status` with autoClusterEnabled + lastAutoClusterAt
- [x] 3.2 LearningPage shows the status; Vitest covers it

## 4. Verification

- [x] 4.1 Focused adapter + admin-web tests
- [x] 4.2 `openspec validate phase2-learning-cluster-automation --type change`
