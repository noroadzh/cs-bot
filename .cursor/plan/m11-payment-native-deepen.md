# M11 Native/QR 支付深绑 Implementation Plan

- **OpenSpec**: `openspec/changes/archive/2026-11-29-m11-payment-native-deepen/`
- **状态**: 已验证归档（`openspec list` → No active changes；主规格已 sync）
- **openspec CLI**: `openspec archive m11-payment-native-deepen --yes` → synced+moved；`openspec validate --specs` → 36 passed, 0 failed

**Status:** 已归档

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. TDD per `adapter-testing`. **Do not commit unless the user explicitly asks.**

**Goal:** 用契约级微信 APIv3 Native + 支付宝 `trade.precreate` 替换占位 HMAC 预下单/webhook，离线 fixture 验收；BillingPage 展示 `code_url`/`qr_code`。

**Architecture:** 保留 `PaymentProvider`；新增可注入 HTTP 的 `wechat-native` / `alipay-native`。Webhook 路径不变，解析官方通知体。无完整凭证时仍走 mock + `POST /orders/:id/pay`。

**Tech Stack:** NestJS 控制面、`ConfigService`+zod、Node `crypto`（RSA/AES）、axios（可注入）、Jest fixture、admin-web React+antd。

**OpenSpec:** `openspec/changes/archive/2026-11-29-m11-payment-native-deepen/`（主规格：`tenant-registry` + `admin-console`）

## Global Constraints

- R-5：密钥只来自 env，zod 校验；仅有 `PAYMENT_WECHAT_API_KEY` 不得视为真实微信已配置
- 单测不连真实商户 / 外网；HTTP 客户端可注入
- 非目标：H5/JSAPI、ALS、发票、live 支付 CI 门禁
- 写权限：`platform-saas`（billing/webhook/UI）、`adapter-foundation`（config schema）；同一文件同时只一个写者
- 日志：无商户密钥、无完整 PEM；沿用 pino 封装

---

## File map

| Path | Action |
|---|---|
| `apps/adapter/src/config/config.schema.ts` | 增 Native/Alipay 字段；旧 API_KEY 保留但不算 configured |
| `apps/adapter/src/platform/billing/payment-provider.ts` | 收窄为类型/resolve/mock；或 re-export |
| `apps/adapter/src/platform/billing/wechat-native.provider.ts` | **Create** Native 预下单 + 通知验签/解密 |
| `apps/adapter/src/platform/billing/alipay-native.provider.ts` | **Create** precreate + 通知验签 |
| `apps/adapter/src/platform/billing/payment-http.ts` | **Create**（可选）可注入 fetch/axios 封装 |
| `apps/adapter/src/platform/billing.service.ts` | 接新 provider / configured 判定 |
| `apps/adapter/src/platform/self-serve-webhooks.controller.ts` | 官方 body 解析；拒真实渠道伪 HMAC |
| `apps/adapter/test/platform-billing.spec.ts` | 重写为 fixture 场景 |
| `apps/admin-web/src/pages/platform/BillingPage.tsx` | 展示 code_url/qr_code |
| `apps/admin-web/src/pages/platform/BillingPage.test.tsx` | UI 断言 |
| `.cursor/plan/design-gap-matrix.md` | 支付项备注本 change |

---

### Task 1: Env / configured 门闩（adapter-foundation）

**Files:**
- Modify: `apps/adapter/src/config/config.schema.ts`
- Modify/Test: `apps/adapter/test/platform-billing.spec.ts`（或新建 `payment-config.spec.ts`）

**Produces:**
- Schema fields: `PAYMENT_WECHAT_APP_ID`, `PAYMENT_WECHAT_SERIAL_NO`, `PAYMENT_WECHAT_PRIVATE_KEY`, `PAYMENT_WECHAT_API_V3_KEY`, `PAYMENT_WECHAT_PLATFORM_CERT`, `PAYMENT_WECHAT_NOTIFY_URL`, `PAYMENT_ALIPAY_PUBLIC_KEY`, `PAYMENT_ALIPAY_NOTIFY_URL`（均 optional default `''`）
- `WechatPaymentProvider.configured()` / Alipay 同理：全量非空才 true；仅旧 `PAYMENT_WECHAT_API_KEY` → false

- [x] **Step 1:** 写失败测试：只设 `PAYMENT_WECHAT_MCH_ID` + `PAYMENT_WECHAT_API_KEY` 时 `resolvePaymentProvider('wechat').configured()` 为 false
- [x] **Step 2:** 跑 `pnpm -C apps/adapter test -- platform-billing` → 期望 FAIL（或旧测试仍用旧 configured 规则）
- [x] **Step 3:** 扩 zod + 改 `configured()` 判定
- [x] **Step 4:** 重跑 → PASS（允许暂时拆掉依赖旧 HMAC 的用例，Task 3 再补官方路径）

---

### Task 2: WeChat Native provider + fixtures（platform-saas）

**Files:**
- Create: `apps/adapter/src/platform/billing/wechat-native.provider.ts`
- Modify: `payment-provider.ts` resolve 指向新类
- Test: `apps/adapter/test/platform-billing.spec.ts`

**Interfaces:**
- `createPrepay(order): { provider:'wechat', payload:{ code_url, outTradeNo } }`
- `parseAndVerifyNotify(rawBody, headers): { outTradeNo, amountCents }`（可同文件导出函数）
- Inject `httpPost(url, body, headers) => Promise<{status, data}>` for offline

- [x] **Step 1:** 失败测试：注入 stub HTTP 返回 `{ code_url: 'weixin://wxpay/bizpayurl?pr=test' }`，全量 env 下 `createPrepay` 得到 `code_url`，且不调用 markPaid
- [x] **Step 2:** 失败测试：fixture 加密 resource + 有效平台签名头 → `parseAndVerifyNotify` 得到订单金额；坏签名抛/返回 invalid
- [x] **Step 3:** 实现 RSA 签名 Authorization、AES-GCM 解密 resource（按 APIv3 文档形状；fixture 自洽即可）
- [x] **Step 4:** `pnpm -C apps/adapter test -- platform-billing` → 微信相关 PASS

---

### Task 3: Alipay precreate provider + fixtures（platform-saas）

**Files:**
- Create: `apps/adapter/src/platform/billing/alipay-native.provider.ts`
- Test: `apps/adapter/test/platform-billing.spec.ts`

**Interfaces:**
- `createPrepay` → `payload.qr_code` + `outTradeNo`
- `parseAndVerifyNotify(formFields): { outTradeNo, amountCents }`

- [x] **Step 1:** stub HTTP/签名响应含 `qr_code` 的失败测试
- [x] **Step 2:** 公钥验签成功/失败 fixture 测试
- [x] **Step 3:** 最小实现（RSA2 签名拼 query / 验签）
- [x] **Step 4:** 测试 PASS

---

### Task 4: Webhook 改写 + BillingService（platform-saas）

**Files:**
- Modify: `self-serve-webhooks.controller.ts`
- Modify: `billing.service.ts`
- Test: `platform-billing.spec.ts`

**Scenario 锚点（OpenSpec）:** Real channel prepay without immediate paid; Official notify settles idempotently; Placeholder HMAC body rejected for real channel; Invalid webhook rejected; Mock pay preserved

- [x] **Step 1:** 改测试：真实渠道配置下，旧 `{orderId,amountCents,signature}` POST **不得** markPaid
- [x] **Step 2:** 改测试：官方 notify fixture → markPaid 一次；重复通知 renew 仍 1 次；金额不符 → `PAYMENT_AMOUNT_MISMATCH`
- [x] **Step 3:** Controller 调 provider 解析；成功应答符合微信/支付宝习惯（微信 JSON SUCCESS；支付宝 `success` 字符串）
- [x] **Step 4:** mock 路径与 `POST /orders/:id/pay` 回归 PASS
- [x] **Step 5:** Run: `pnpm -C apps/adapter test -- platform-billing billing-shared` → 全绿

---

### Task 5: BillingPage UI（platform-saas）

**Files:**
- Modify: `apps/admin-web/src/pages/platform/BillingPage.tsx`
- Modify: `apps/admin-web/src/pages/platform/BillingPage.test.tsx`
- Optional: `selfServeApi.ts` 类型注明 `code_url`/`qr_code`

- [x] **Step 1:** vitest：mock createOrder 返回 `prepay.payload.code_url` → 页面可见该字符串
- [x] **Step 2:** 同理 `qr_code`；mock 模拟支付按钮仍在
- [x] **Step 3:** UI 实现（可复制文本；不必真生成二维码图片）
- [x] **Step 4:** `pnpm -C apps/admin-web exec vitest run src/pages/platform/BillingPage.test.tsx` → PASS

---

### Task 6: 收尾

- [x] 勾选 `openspec/changes/m11-payment-native-deepen/tasks.md`
- [x] 更新 `.cursor/plan/design-gap-matrix.md` M11 支付项 → 指向本 change（契约级已交付；live 联调仍非门禁）
- [x] 本 plan 状态改为「实现完成，待 verify/sync/归档」
- [x] Run: `pnpm -C apps/adapter test -- platform-billing` 与 BillingPage vitest 再确认

---

## Spec coverage checklist

| Scenario | Task |
|---|---|
| WeChat Native returns code_url | 2, 4 |
| Alipay precreate returns qr_code | 3, 4 |
| Legacy API key alone not real | 1 |
| Official notify idempotent | 4 |
| Placeholder HMAC rejected | 4 |
| Mock preserved | 4 |
| Billing shows code_url/qr_code | 5 |
| Mock simulate-pay unchanged | 5 |
