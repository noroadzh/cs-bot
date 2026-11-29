# Proposal: 二期商业闭环第一批

## Why

当前仓库已经具备自助注册、订单持久化、Native/QR 支付预下单与租户续期基础，但仍缺“客户从注册到试用/付费到开通/续费”的完整商业闭环口径。没有这条主路径，二期虽然有能力点，却还不是可售、可验收、可运营的产品批次。

## What Changes

- 定义面向客户的自助商业闭环：注册、试用、首购开通、续费、订单超时/失败/人工兜底。
- 把支付成功后的结果显式区分为“首购激活”与“续费续期”，并与租户生命周期状态机对齐。
- 为自助订单补充订单状态治理、超时失效、人工复核/人工完结等运营兜底能力。
- 在平台 surface 上补齐面向客户的注册/计费/订单详情进度，以及面向运营的最小订单处置入口。

## Capabilities

### New Capabilities

- `self-serve-commerce`: 面向客户的注册、试用、下单、支付、订单状态治理与运营兜底闭环

### Modified Capabilities

- `tenant-registry`: 支付成功后的首购激活、试用转正、续费续期与租户状态机对齐
- `admin-console`: 平台 surface 的注册/计费/订单进度展示，以及运营最小订单处置入口
- `platform-audit`: 为商业闭环补充订单创建、人工处置、超时失效、退款/关闭等审计动作

## Impact

- 控制面代码：`apps/adapter/src/platform/self-serve.controller.ts`、`billing.service.ts`、`tenant.service.ts`、计费/审计相关控制器与实体
- 平台前端：`apps/admin-web/src/pages/platform/` 下 register/billing/order 相关页面
- 数据模型：`billing_order` 以及必要的订单状态/来源/失败原因字段，必要时新增最小运营查询接口
- 非目标：RBAC 深化、学习闭环增强、GPU/k8s 编排、全量合规与会话存档深化
