# Phase 2 Commercial Loop Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把二期第一批收敛为“注册、试用/付费、首购开通、续费、订单异常兜底”的可售商业闭环。

**Architecture:** 复用现有控制面 `self-serve`、`billing`、`tenant-registry` 与平台 surface，不新建平行 commerce 服务。支付仍以 `billing_order` 为中心，但把“首购激活”和“续费续期”从同一个 paid 事件中明确分流，并给平台 admin 最小订单处置能力。

**Tech Stack:** NestJS 10、TypeScript 5、PostgreSQL 16、OpenSpec、admin-web React + antd、Jest/Vitest。

## Global Constraints

- 以 `openspec/changes/phase2-commercial-loop/` 为本批次契约来源。
- 不做 RBAC 深化、学习闭环增强、GPU/k8s 编排、全量合规与存档深化。
- 复用现有 `Controller → Service → Client/Repository` 分层，不新增绕开 `TenantService` / `BillingService` 的平行写路径。
- 平台危险操作必须保留 `reason` 审计，商业闭环中的人工兜底动作也不例外。
- 测试默认离线，不依赖真实商户；真实支付仍走现有 Native/QR 契约与 fixture。

---

## File map

| Path | Action |
|---|---|
| `openspec/changes/phase2-commercial-loop/` | 已落盘 change，作为实现契约 |
| `apps/adapter/src/platform/self-serve.controller.ts` | Modify |
| `apps/adapter/src/platform/billing.service.ts` | Modify |
| `apps/adapter/src/platform/tenant.service.ts` | Modify |
| `apps/adapter/src/platform/platform.controller.ts` 或同域订单控制器 | Modify/Create |
| `apps/adapter/src/platform/platform-audit.service.ts` | Modify |
| `apps/adapter/test/platform-billing.spec.ts` | Modify |
| `apps/adapter/test/platform-tenant.service.spec.ts` | Modify/Create |
| `apps/admin-web/src/pages/platform/RegisterPage.tsx` | Modify |
| `apps/admin-web/src/pages/platform/BillingPage.tsx` | Modify |
| `apps/admin-web/src/pages/platform/` 新订单运营页 | Create/Modify |
| `apps/admin-web/src/pages/platform/*.test.tsx` | Modify/Create |

## Task 1: 商业状态机收口（控制面后端）

**Files:**
- Modify: `apps/adapter/src/platform/self-serve.controller.ts`
- Modify: `apps/adapter/src/platform/billing.service.ts`
- Modify: `apps/adapter/src/platform/tenant.service.ts`
- Test: `apps/adapter/test/platform-billing.spec.ts`

**Produces:**
- 订单状态能区分 `awaiting_payment`、`paid`、`failed`、`expired`、`manual_review`、`refunded`
- 支付成功后明确分流：首购激活 vs 续费续期
- 客户查询接口能看到支付后但仍在开通中的状态

- [x] **Step 1:** 先写失败测试，覆盖“首购订单 paid 后触发激活而不是仅 renew”“续费订单 paid 后只续期不重建”“订单过期不再无限轮询”
- [x] **Step 2:** 运行聚焦测试，确认当前实现无法区分上述状态或后果
- [x] **Step 3:** 最小修改 `BillingService` / `TenantService`，把 paid 事件拆成 activation/renew 两个后果分支
- [x] **Step 4:** 扩订单查询返回，显式暴露支付中、已支付待开通、终态失败/过期等状态
- [x] **Step 5:** 重跑后端聚焦测试并确认通过

## Task 2: 最小人工兜底与审计

**Files:**
- Modify/Create: `apps/adapter/src/platform/` 下订单处置接口
- Modify: `apps/adapter/src/platform/platform-audit.service.ts`
- Test: `apps/adapter/test/platform-billing.spec.ts`

**Produces:**
- 平台 admin 可对订单执行 `manual_review` / `failed` / `paid` / `refunded`
- 每次人工处置必须带 `reason`
- 审计能记录 orderId / tenantId / channel / outcome / actor

- [x] **Step 1:** 写失败测试，覆盖“无 reason 拒绝”“人工 paid 只触发一次后果”“manual_review/failed/refunded 可见且被审计”
- [x] **Step 2:** 跑测试确认当前平台接口尚不满足
- [x] **Step 3:** 增加最小订单运营接口与审计写入，不扩成完整财务后台
- [x] **Step 4:** 重跑后端测试并确认审计与状态迁移都通过

## Task 3: 平台 surface 客户流与运营流

**Files:**
- Modify: `apps/admin-web/src/pages/platform/RegisterPage.tsx`
- Modify: `apps/admin-web/src/pages/platform/BillingPage.tsx`
- Create/Modify: `apps/admin-web/src/pages/platform/` 订单处置页或详情操作区
- Test: 对应 `*.test.tsx`

**Produces:**
- 注册页能表达“进入试用”或“进入支付”下一步
- Billing 页能区分 waiting / paid-but-provisioning / expired / manual_review 等状态
- 平台 admin 有最小订单处置入口；operator 不可执行人工处置

- [x] **Step 1:** 写前端失败测试，覆盖注册下一步、Billing 状态文案、admin 才可见人工处置控件
- [x] **Step 2:** 运行前端聚焦测试，确认当前 UI 只展示粗粒度状态
- [x] **Step 3:** 修改页面与 API 绑定，补足状态展示与最小处置操作
- [x] **Step 4:** 重跑前端测试并确认通过

## Task 4: 回归与交付验证

**Files:**
- Modify if needed: 测试夹具与 API 类型
- Test: `apps/adapter/test/platform-billing.spec.ts`、相关 tenant specs、平台前端 tests

**Produces:**
- 商业闭环第一批的核心路径可回归
- OpenSpec change 与实现计划一致

- [x] **Step 1:** 运行后端聚焦测试，覆盖注册、下单、支付、激活、续费、人工兜底
- [x] **Step 2:** 运行平台前端聚焦测试，覆盖 register/billing/order-ops
- [x] **Step 3:** 如有新增状态字段或 errCode，补齐前后端类型与测试夹具
- [x] **Step 4:** 记录最终验证命令与结果，准备后续实现会话使用

### Verification log (2026-11-29)

```bash
pnpm -C apps/adapter test -- platform-billing
# → 31 passed (commercial loop + operator fallback + providers)

pnpm -C apps/admin-web exec vitest run src/pages/platform/ src/role-menu.test.ts
# → 5 files, 16 passed

pnpm -C apps/adapter build
# → nest build OK
```

API 约定：`GET/POST /platform/billing/orders/:id[/transition]`；客户侧 `nextStep` / `commercialProgress`。
后续可 `openspec archive`（需用户确认）与 commit。

## Spec coverage checklist

| Spec point | Task |
|---|---|
| 注册形成商业 lead / 试用或支付下一步 | 1, 3 |
| 订单显式状态与持久化 | 1 |
| paid 首购激活 vs paid 续费续期分流 | 1 |
| 最小人工兜底 | 2, 3 |
| 客户轮询看到激活进度 | 1, 3 |
| 平台人工处置审计 | 2 |

