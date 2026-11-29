# Proposal: 二期运营闭环第一批

## Why

商业闭环和会话存档合规批次已经可验收，但租户日常值班仍断在三处：学习审核队列只活在进程内存、质检告警主要靠 webhook、看板不把待办收成一条值班路径。运营闭环若不先把「未命中 → 学习队列 → 审核入库」和「质检超阈 → 值班可见」做成可重启、可查询的闭环，二期第三条主线无法作为一批交付。

## What Changes

- 学习审核队列必须持久化：聚类结果、建议答案、风险、排队状态在进程重启后仍可查询和审核。
- 运营可在不阻塞实时问答的前提下触发或查看近期未命中聚类；高风险项仍强制人工审核。
- 质检超阈除 webhook 外，须能被运营查询为「未关闭值班项」，并在租户看板/质检页可见。
- 租户运营台把看板、学习页、质检页收成值班入口：待审队列数量、最近告警、下一步操作。

## Capabilities

### New Capabilities

- （无。沿用现有 `import-pipeline`、`quality-inspection`、`admin-console`。）

### Modified Capabilities

- `import-pipeline`: 学习队列从内存态改为可持久查询；审核/自动入库仍走现有 FastGPT 代理与审计
- `quality-inspection`: 超阈告警除 webhook 外提供可查询的未关闭值班摘要
- `admin-console`: 看板展示值班待办；学习页基于持久队列；质检页突出未关闭告警

## Impact

- 后端：`apps/adapter/src/learning/*`、必要时 `src/miss/` 查询、`src/archive` 质检查询接口、新 SQL 迁移（学习队列表）
- 前端：`apps/admin-web/src/pages/tenant/DashboardPage.tsx`、`LearningPage.tsx`、`QualityPage.tsx`
- 非目标：GPU/k8s、OAuth/SSO、企微存档官方 SDK 替换、支付 live 联调、复杂 NLP 聚类、在热路径上同步聚类
