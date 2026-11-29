# Proposal: 学习聚类自动化（定时 + 轻量归一化）

## Why

运营闭环已让学习队列持久可审，但仍要人点「聚类」才会入队；归并仍是生硬的前 4 字，同义问句容易拆散。值班需要低峰自动产出待审簇，并用不引入 embedding/LLM 的归一化减少乱分簇。

## What Changes

- 增加可开关的定时聚类任务：按配置窗口拉取近期未命中，聚类后写入既有 `learning_queue`（不走 QA 热路径）。
- 聚类前对问题做轻量归一化（去标点空白、少量同义词替换），再生成簇键。
- 手动 `POST /admin/learning/cluster` 继续可用，并与定时任务共用同一套归一化与入队逻辑。
- 状态接口暴露定时开关与最近一次自动聚类结果摘要。

## Capabilities

### New Capabilities

- （无）

### Modified Capabilities

- `import-pipeline`: 定时聚类与轻量归一化；仍遵守 R-8 与高风险人工队列
- `admin-console`: 学习页展示自动聚类开关/最近运行信息（只读）

## Impact

- `apps/adapter/src/learning/*`、`config.schema` / `.env.template`
- 测试：`learning-auto.spec.ts`、LearningPage 测试
- 非目标：embedding/LLM 建议答、改 AUTO_LEARNING 默认值、支付/存档 SDK
