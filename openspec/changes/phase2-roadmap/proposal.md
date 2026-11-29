# Proposal: 二期路线图与立项边界

## Why

仓库已经把原先“一期/二期”的很多能力合并进 `M1-M11`，但后续推进仍缺一个统一的二期分期口径。继续按零散 gap 或临时 change 推进，会把商业闭环、运营闭环、AI/合规闭环混在一起，导致范围失控、验收口径失真。

## What Changes

- 定义二期的三条主线：商业闭环、运营闭环、AI/合规闭环。
- 明确二期第一批只立“商业闭环” change，不把支付、RBAC、学习、合规放进一个超大 change。
- 统一二期工件生产顺序：先路线图 change，再第一批可实施 change，再 `.cursor/plan/` 施工单。
- 约束命名与范围：二期不沿用未定型的 `M12/M13` 模块编号，优先复用现有 capability 边界。

## Capabilities

### New Capabilities

- （无，路线图 change 为分期与立项边界约定，非系统行为变化）

### Modified Capabilities

- （无，路线图 change 不直接改变任何主规格 requirement）

## Impact

- OpenSpec：新增一个仅用于二期分期边界的 change，供后续商业闭环、运营闭环、AI/合规闭环 change 引用。
- 计划：后续需要新增 `.cursor/plan/phase2-commercial-loop.md`，作为第一批可实施施工单。
- 管理方式：后续变更按里程碑拆分评审与归档，不再以“补若干散点能力”的方式组织二期。
