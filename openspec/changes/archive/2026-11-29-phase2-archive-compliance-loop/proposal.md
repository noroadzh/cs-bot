# Proposal

## Why

当前仓库已经具备会话存档手动 ingest、SDK pull、回调入队与 `/archive` 基础页面，但存档导入的运行状态、复用结果、失败原因与质量联动仍偏“内存态/调试态”。如果不把这条链路补成可追溯、可运营、可解释的闭环，AI/合规主线仍无法作为一批可验收能力继续推进。

## What Changes

- 把会话存档拉取/回调/手工 ingest 统一到一个可追溯的 archive ingest 闭环，明确记录来源、入队结果、复用/去重结果与最近错误。
- 强化 `import-pipeline` 对存档来源 job 的可见性，让运营能区分“新入队”“复用已有 job”“被阻塞/失败”的结果。
- 升级租户运营台 `/archive` 页面，不只展示 pull 开关和 job 列表，还要展示 ingest 结果、最近错误与下一步提示。
- 保持 R-8：存档链路仍只做异步入队，不在拉取/回调请求里同步全量 parse。

## Capabilities

### New Capabilities

- （无）

### Modified Capabilities

- `wecom-session-archive`: 拉取/回调路径新增面向运营的可追溯状态与结果可见性
- `import-pipeline`: 存档来源 job 需要暴露更清晰的 ingest/reuse/outcome 元数据
- `admin-console`: `/archive` 页需要展示存档导入状态、最近错误与操作指引

## Impact

- 后端：`apps/adapter/src/archive/*`、`apps/adapter/src/import/*`、相关测试夹具
- 前端：`apps/admin-web/src/pages/tenant/ArchivePage.tsx` 及其测试
- OpenSpec：沿用 `wecom-session-archive`、`import-pipeline`、`admin-console` 主规格，不新增平行 capability
