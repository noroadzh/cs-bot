## Why

SaaS 自助计费已有订单持久化、mock 支付与占位 HMAC 预下单/webhook；生产收款需要微信 Native（扫码）与支付宝当面付预下单（precreate）的契约级适配，否则真实商户无法结算。

## What Changes

- 保留 `PaymentProvider` 接口；拆分为可注入 HTTP 的 `wechat-native` / `alipay-native` 实现，替换占位 HMAC 预下单与伪 webhook body 作为生产路径
- 微信：APIv3 `POST /v3/pay/transactions/native` → `code_url`；异步通知解密 APIv3 key 并校验平台签名
- 支付宝：`alipay.trade.precreate` → `qr_code`；异步通知用支付宝公钥验签
- Webhook 路径仍为 `POST /self-serve/webhooks/wechat|alipay`，但解析官方通知体（非 `{orderId,amountCents,signature}` 生产路径）
- 真实渠道 env 全量配置；仅有旧 `PAYMENT_WECHAT_API_KEY` **不得**视为已配置真实微信
- 无完整凭证时保留 mock + `POST /orders/:id/pay`
- 幂等 `markPaid`；校验金额与 `out_trade_no`
- 管理面 BillingPage 展示 `code_url` / `qr_code`，保留轮询与模拟支付按钮

## Capabilities

### New Capabilities

- （无）

### Modified Capabilities

- `tenant-registry`: Self-serve billing 收紧为 Native/QR 官方预下单与验签 webhook；补充 Native QR 场景
- `admin-console`: Billing 页展示 `code_url` / `qr_code`

## Impact

- 代码：`platform/billing` providers、self-serve webhook、BillingService 接线、控制面 config zod、admin-web BillingPage
- 写权限：`platform-saas`（billing/webhook/UI）、`adapter-foundation`（env zod / shared config）
- 非目标：H5/JSAPI、单进程 ALS、发票税务、真实商户 live 支付 CI 门禁
